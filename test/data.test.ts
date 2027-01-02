import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { AccessKey, Database, Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 給 AI 助理與其他系統的查詢。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_data'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let cookie: string
let guest: string
let db: string

beforeAll(async () => {
  // 帳號是整台伺服器共用的，只清掉這個資料庫上次沒清完的，別的資料庫可能正在用自己的。
  const { rows } = await pool.query(`select rolname from pg_roles r where rolname like 'tabloom\\_key\\_%'
    and exists (select from pg_shdepend d join pg_database b on b.oid = d.dbid where d.refobjid = r.oid and b.datname = current_database())`)
  for (const r of rows) await dropRole(pool, r.rolname)
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  const started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = started.app
  const signUp = async (email: string, admin: boolean) =>
    `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(email, admin), 'correct horse battery')).token}`
  cookie = await signUp('owner@example.com', true)
  guest = await signUp('guest@example.com', false)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
})
let customers: string[]
/** 同一台伺服器上，別的資料庫也可能有金鑰的帳號。 */
let others: string[] = []
const keyRoles = async () => (await pool.query<{ name: string }>(`select rolname as name from pg_roles where rolname like 'tabloom\\_key\\_%'`)).rows.map((r) => r.name)
const leftover = async () => (await keyRoles()).filter((r) => !others.includes(r))
beforeEach(async () => {
  for (const k of await ok<AccessKey[]>('GET', at('keys'))) await ok('DELETE', at('keys', k.id))
  others = await keyRoles()
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views`)
  await ok('POST', at('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '薪資', fields: [{ name: '姓名', kind: 'text' }, { name: '金額', kind: 'number' }] })
  await ok('POST', at('tables'), { name: '訂單', fields: [
    { name: '品名', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '日期', kind: 'date' }, { name: '狀態', kind: 'select', options: ['處理中', '完成'] },
    { name: '認證', kind: 'multi', options: ['甲', '乙'] }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '協力', kind: 'links', linkTable: '客戶' }] })
  customers = []
  for (const [名稱, 電話] of [['山海', '02-1'], ['日日', '02-2']]) customers.push((await ok('POST', at('tables', '客戶', 'rows'), { values: { 名稱, 電話 } })).id)
  await ok('POST', at('tables', '薪資', 'rows'), { values: { 姓名: '王小明', 金額: '50000' } })
  const [a, b] = customers
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '螢幕', 數量: '3.84', 日期: '2026-12-01', 狀態: '完成', 認證: '甲\n乙', 客戶: a, 協力: `${a}\n${b}` } })
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '鍵盤', 數量: '12345678901234567890', 狀態: '處理中', 客戶: b } })
  await ok('PUT', at('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['電話'] })
})
afterAll(async () => {
  await ok('POST', at('keys'), { name: '移除連線時還在的', tables: ['客戶'] })
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.keys')
  await ok('DELETE', `/api/databases/${db}`)
  expect((await pool.query('select from pg_roles where rolname = any($1)', [rows.map((r) => r.username)])).rowCount).toBe(0)
  await app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
type Method = 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE'
async function call(method: Method, url: string, payload: object | undefined, headers: Record<string, string>) {
  const res = await app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, headers: res.headers, body: res.body ? res.json() : null }
}
async function ok<T = any>(method: Method, url: string, payload?: object): Promise<T> {
  const { status, body } = await call(method, url, payload, { cookie })
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const newKey = async (...tables: string[]) => (await ok<{ token: string }>('POST', at('keys'), { name: ' AI 助理 ', tables })).token
const v1 = (token: string, method: Method, path: string, payload?: object) => call(method, `/api/v1${encodeURI(path)}`, payload, { authorization: `Bearer ${token}` })
const query = async (token: string, table: string, q: object = {}) => (await v1(token, 'POST', `/tables/${table}/query`, q)).body

test('金鑰只讀得到選好的表格，由資料庫的權限決定', async () => {
  const token = await newKey('訂單')
  expect(await ok('GET', at('keys'))).toMatchObject([{ name: 'AI 助理', tables: ['訂單'], usedAt: null }])
  expect(JSON.stringify(await ok('GET', at('keys')))).not.toContain(token)
  const { rows: [saved] } = await pool.query('select username, token_hash from tabloom.keys')
  expect(saved.token_hash.toString()).not.toContain(token)

  const { body } = await v1(token, 'GET', '/tables')
  expect(body.tables.map((t: Table) => t.name)).toEqual(['訂單'])
  // 連到沒有開放的表格的欄位，以及從那裡帶出來的內容，都不出現。
  expect(body.tables[0].fields.map((f: { name: string }) => f.name)).toEqual(['id', '品名', '數量', '日期', '狀態', '認證'])
  const denied = await v1(token, 'POST', '/tables/薪資/query', {})
  expect([denied.status, denied.body.error]).toEqual([404, '沒有「薪資」這張表，或沒有開放給這把金鑰。可以查的有：訂單。'])
  expect((await v1(token, 'GET', '/tables/客戶/rows/1')).status).toBe(404)

  // 直接用那個角色也一樣，而且不能修改；之後新增的表格預設看不到。
  await ok('POST', at('tables'), { name: '新表' })
  const { rows } = await pool.query(`select relname as name, has_table_privilege($1::name, oid, 'select') as read, has_table_privilege($1::name, oid, 'insert, update, delete') as write
    from pg_class where relnamespace = $2::regnamespace and relkind = 'r' order by 1`, [saved.username, SCHEMA])
  expect(rows.filter((r) => r.read).map((r) => r.name)).toEqual(['訂單'])
  expect(rows.some((r) => r.write)).toBe(false)
  expect((await ok<AccessKey[]>('GET', at('keys')))[0]!.usedAt).not.toBeNull()

  // 改成別的表格馬上生效；兩邊都開放時，連結、配對與帶出來的內容才看得到。
  const [key] = await ok<AccessKey[]>('GET', at('keys'))
  await ok('PUT', at('keys', key!.id), { tables: ['客戶', '訂單'] })
  expect((await query(token, '訂單')).rows[0].values).toMatchObject({ 客戶: '山海', 協力: ['山海', '日日'], 電話: '02-1' })
  // 之後新增的配對也跟著看得到。
  await ok('POST', at('tables', '訂單', 'fields'), { name: '窗口', kind: 'links', linkTable: '客戶' })
  expect((await query(token, '訂單')).rows[0].values).toMatchObject({ 窗口: [] })
  await ok('PUT', at('keys', key!.id), { tables: ['客戶'] })
  expect((await v1(token, 'GET', '/tables')).body.tables.map((t: Table) => t.name)).toEqual(['客戶'])
})

test('維護的人貼的告示，用金鑰查的 AI 與系統也收得到；沒有開放的表格不說出名稱', async () => {
  const clock = { today: '2026-01-01', timeZone: 'Asia/Taipei' }
  const until = new Intl.DateTimeFormat('sv-SE', { timeZone: clock.timeZone, dateStyle: 'short' }).format(new Date(Date.now() + 86_400_000))
  const both = await newKey('訂單', '客戶'), alone = await newKey('訂單')
  expect(await query(both, '訂單')).not.toHaveProperty('notices')
  await ok('PUT', at('tables', '客戶', 'sign'), { text: '電話整理中', until, clock })
  // 帶過來的內容也受影響，所以一起說。
  expect((await query(both, '訂單')).notices).toEqual([{ table: '客戶', text: '電話整理中', until }])
  await ok('PUT', at('tables', '訂單', 'sign'), { text: '還沒定案', until, instead: '薪資', clock })
  const said = await query(alone, '訂單', { groupBy: { field: '狀態' } })
  expect(Object.keys(said).slice(0, 2)).toEqual(['summary', 'notices'])
  expect(said.notices).toEqual([{ table: '訂單', text: '還沒定案', until }])
  expect((await v1(both, 'GET', '/tables/訂單/rows/1')).body.notices).toHaveLength(2)
  expect((await v1(alone, 'GET', '/tables')).body.tables[0].notices).toEqual([{ table: '訂單', text: '還沒定案', until }])
  const { body } = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_table', arguments: { table: '訂單' } } }, { authorization: `Bearer ${alone}`, accept: 'application/json, text/event-stream' })
  expect(JSON.stringify(body)).toContain('還沒定案')
  expect(JSON.stringify(body)).not.toMatch(/薪資|owner@/)
})

test('寫在同一格的欄位與標準跟著表格一起說明；用到沒有開放的欄位時不說', async () => {
  await ok('PUT', at('tables', '訂單', 'sets'), { sets: [{ id: 'a', name: '出貨', parts: [{ field: '品名' }, { field: '數量', before: ' × ' }] }, { id: 'b', name: '', parts: [{ field: '日期' }, { field: '客戶', before: '（', after: '）' }] }] })
  await ok('PUT', at('tables', '訂單', 'marks'), { marks: [{ field: '數量', op: 'gt', value: '100', color: 7, row: false, says: '超過上限' }, { field: '客戶', op: 'empty', color: 1, row: false, says: '還沒指定' }] })
  const token = await newKey('訂單'), { body: { tables: [table] } } = await v1(token, 'GET', '/tables')
  expect(table.sets).toEqual([{ name: '出貨', fields: ['品名', '數量'], written: '品名 × 數量' }])
  expect(table.rules).toEqual([{ says: '超過上限', field: '數量', when: '數量大於「100」' }])
  expect((await query(token, '訂單')).rows[0].values).toHaveProperty('數量')
  await ok('PUT', at('tables', '訂單', 'sets'), { sets: [] })
  await ok('PUT', at('tables', '訂單', 'marks'), { marks: [] })
  const after = (await v1(token, 'GET', '/tables')).body.tables[0]
  expect([after.sets, after.rules]).toEqual([undefined, undefined])
})

test('查詢的條件、合計與分頁', async () => {
  const token = await newKey('訂單', '客戶')
  const all = await query(token, '訂單')
  expect(all).toMatchObject({ table: '訂單', total: 2, link: `http://localhost:3000/#${db}/${encodeURIComponent('訂單')}` })
  expect(all.nextOffset).toBeUndefined()
  expect(all.rows[0]).toEqual({ id: '1', link: `http://localhost:3000/#${db}/${encodeURIComponent('訂單')}?row=1`,
    values: { id: 1, 品名: '螢幕', 數量: 3.84, 日期: '2026-12-01', 狀態: '完成', 認證: ['甲', '乙'], 客戶: '山海', 協力: ['山海', '日日'], 電話: '02-1' } })
  // 太長的數字保留文字，不能失真。
  expect(all.rows[1].values).toMatchObject({ 數量: '12345678901234567890', 日期: null, 認證: [] })

  const names = async (q: object) => (await query(token, '訂單', q)).rows?.map((r: { values: Record<string, unknown> }) => r.values['品名'])
  expect(await names({ filters: [{ field: '客戶', op: 'is', value: '日日' }] })).toEqual(['鍵盤'])
  expect(await names({ filters: [{ field: '數量', op: 'gte', value: 1 }, { field: '認證', op: 'contains', value: '甲' }] })).toEqual(['螢幕'])
  expect(await names({ match: 'any', filters: [{ field: '日期', op: 'empty' }, { field: '狀態', op: 'oneOf', value: '完成' }], sorts: [{ field: '數量', desc: true }] })).toEqual(['鍵盤', '螢幕'])
  expect(await names({ search: '山海 螢幕' })).toEqual(['螢幕'])
  expect(await query(token, '訂單', { limit: 1, fields: ['品名'], totals: [{ field: '數量', op: 'max' }, { field: '數量', op: 'min' }, { field: '日期', op: 'max' }] })).toMatchObject({ total: 2, nextOffset: 1, totals: { 'max(數量)': '12345678901234567890', 'min(數量)': 3.84, 'max(日期)': '2026-12-01' }, rows: [{ values: { 品名: '螢幕' } }] })
  expect((await v1(token, 'GET', '/tables/訂單/rows/2')).body.values.品名).toBe('鍵盤')
  expect((await v1(token, 'GET', '/tables/訂單/rows/99')).status).toBe(404)
  expect((await v1(token, 'GET', '/tables/訂單/rows/x')).status).toBe(400)

  // 條件寫錯時說明有哪些可以用，不能當成沒有條件。
  const wrong = async (filter: object) => (await query(token, '訂單', { filters: [filter] })).error
  expect(await wrong({ field: '狀態', op: 'is', value: '已完成' })).toBe('「狀態」沒有「已完成」這個選項。有的選項：處理中、完成。')
  expect(await wrong({ field: '數量', op: 'gte' })).toBe('「數量」的條件 gte 要有 value。')
  expect(await wrong({ field: '數量', op: 'contains', value: '1' })).toContain('不能用 contains，可以用：is')
  expect(await wrong({ field: '顏色', op: 'is', value: '1' })).toContain('沒有「顏色」這個欄位，或沒有開放給你看。有的欄位：id、品名')
  expect(await wrong({ field: '日期', op: 'gte', value: '明天以後' })).toBe('「日期」要和日期比，「明天以後」不是正確的日期，請寫成 YYYY-MM-DD。')
  expect(await wrong({ field: '日期', op: 'lte', value: '2026-11-31' })).toContain('「2026-11-31」不是正確的日期')
  expect(await wrong({ field: '數量', op: 'gt', value: '很多' })).toContain('「很多」不是數字')
  expect(await wrong({ field: `品名" or 1=1 --`, op: 'empty' })).toContain('沒有「品名" or 1=1 --」這個欄位')
  expect((await v1(token, 'POST', '/tables/訂單/query', { sql: 'select 1' })).status).toBe(400)
})

test('說明寫在資料庫的註解裡，改類型、搬動後仍然保留', async () => {
  await ok('PUT', at('tables', '訂單', 'notes'), { table: ' 客戶下的單 ', fields: { 數量: '單位是 TB', 客戶: '付錢的那一家', 協力: '一起做的廠商' } })
  await ok('PUT', at('tables', '客戶', 'notes'), { fields: { 電話: '總機' } })
  const token = await newKey('訂單', '客戶')
  const described = async () => {
    const order = (await v1(token, 'GET', '/tables')).body.tables.find((t: Table) => t.name === '訂單')
    return { table: order.description, ...Object.fromEntries(order.fields.map((f: { name: string; description?: string }) => [f.name, f.description])) }
  }
  expect(await described()).toMatchObject({ table: '客戶下的單', 數量: '單位是 TB', 客戶: '付錢的那一家。「客戶」的欄位寫成「客戶.欄位名稱」，例如「客戶.電話」', 協力: '一起做的廠商', 電話: '總機。從「客戶」帶出的「電話」' })
  expect((await pool.query(`select obj_description('${SCHEMA}."訂單"'::regclass) as d`)).rows).toEqual([{ d: '客戶下的單' }])

  await ok('PUT', at('tables', '訂單', 'formulas'), { name: '兩倍', formula: { first: '數量', steps: [{ op: '*', number: '2' }] } })
  await ok('PUT', at('tables', '訂單', 'notes'), { fields: { 兩倍: '備援用' } })
  await ok('PUT', at('tables', '訂單', 'formulas'), { name: '三倍', was: '兩倍', formula: { first: '數量', steps: [{ op: '*', number: '3' }] } })
  await call('PATCH', at('tables', '訂單', 'fields', '客戶'), { kind: 'links' }, { cookie })
  expect(await described()).toMatchObject({ 三倍: '備援用。自動計算：數量 × 3', 客戶: '付錢的那一家' })

  // 改回自己打字、再接回去。金鑰看不到對方時不能改，否則會看到對方的名稱。
  const [key] = await ok<AccessKey[]>('GET', at('keys'))
  await ok('PUT', at('keys', key!.id), { tables: ['訂單'] })
  expect((await call('POST', at('tables', '訂單', 'fields', '客戶', 'disconnect'), {}, { cookie })).body.error).toContain('看不到「客戶」')
  await ok('PUT', at('keys', key!.id), { tables: ['訂單', '客戶'] })
  await ok('POST', at('tables', '訂單', 'fields', '客戶', 'disconnect'), {})
  expect(await described()).toMatchObject({ 客戶: '付錢的那一家' })
  await ok('POST', at('tables', '訂單', 'fields', '客戶', 'connect'), { to: '客戶', many: true })
  expect(await described()).toMatchObject({ 客戶: '付錢的那一家' })
  expect((await v1(token, 'POST', '/tables/訂單/query', { filters: [{ field: '客戶', op: 'contains', value: '山海' }] })).body.total).toBe(1)

  await ok('PUT', at('tables', '訂單', 'notes'), { table: '', fields: { 數量: '' } })
  expect(await described()).toMatchObject({ table: undefined, 數量: undefined })
  // 帶出來的內容，說明寫在原本的表。
  expect((await call('PUT', at('tables', '訂單', 'notes'), { fields: { 沒有: 'x' } }, { cookie })).status).toBe(404)
})

test('改回自己打字時，帶出來的欄位連到金鑰看不到的表格也要擋下', async () => {
  const table = (name: string, linkTable?: string) => ok('POST', at('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...(linkTable ? [{ name: `挑${linkTable}`, kind: 'link', linkTable }] : [])] })
  await table('遠'); await table('中', '遠'); await table('近', '中')
  await ok('PUT', at('tables', '近', 'fields', '挑中', 'lookups'), { fields: ['挑遠'] })
  await newKey('近', '中')
  const disconnect = () => call('POST', at('tables', '近', 'fields', '挑中', 'disconnect'), {}, { cookie })
  expect((await disconnect()).body.error).toContain('看不到「遠」')
  await ok('PUT', at('tables', '近', 'fields', '挑中', 'lookups'), { fields: [] })
  expect((await disconnect()).status).toBe(200)
})

test('只有管理者能管理金鑰；更換或刪除後舊的馬上失效', async () => {
  const token = await newKey('客戶')
  const [key] = await ok<AccessKey[]>('GET', at('keys'))
  await ok('POST', at('members'), { email: 'guest@example.com', access: 'edit' })
  for (const [method, path, body] of [['GET', at('keys')], ['POST', at('keys'), { name: 'x', tables: ['客戶'] }], ['PUT', at('keys', key!.id), { tables: ['薪資'] }],
    ['POST', at('keys', key!.id, 'token'), {}], ['DELETE', at('keys', key!.id)], ['PUT', at('tables', '客戶', 'notes'), { table: 'x' }]] as [Method, string, object?][]) {
    expect((await call(method, path, body, { cookie: guest })).status).toBe(403)
  }
  expect((await call('POST', at('keys'), { name: 'x', tables: [] }, { cookie })).status).toBe(400)
  expect((await call('POST', at('keys'), { name: 'x', tables: ['沒有'] }, { cookie })).status).toBe(404)

  // 登入狀態不能當成金鑰，金鑰也不能當成登入。
  for (const headers of [{}, { cookie }, { authorization: 'Bearer nope' }] as Record<string, string>[]) {
    const { status, headers: got } = await call('GET', '/api/v1/tables', undefined, headers)
    expect([status, got['www-authenticate']]).toEqual([401, 'Bearer'])
    expect((await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers)).status).toBe(401)
  }
  expect((await call('GET', at('tables'), undefined, { authorization: `Bearer ${token}` })).status).toBe(401)

  const renewed = (await ok<{ token: string }>('POST', at('keys', key!.id, 'token'), {})).token
  expect((await v1(token, 'GET', '/tables')).status).toBe(401)
  expect((await v1(renewed, 'GET', '/tables')).status).toBe(200)
  await ok('DELETE', at('keys', key!.id))
  expect((await v1(renewed, 'GET', '/tables')).status).toBe(401)
  expect(await leftover()).toEqual([])
})

test('分組統計，以及直接用連結對象的欄位', async () => {
  const token = await newKey('訂單', '客戶')
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '螢幕', 數量: '8.0', 日期: '2026-12-31', 狀態: '完成', 客戶: customers[0] } })
  const groups = async (q: object) => { const { total, groupCount, groups } = await query(token, '訂單', q); return [total, groupCount, groups] }
  expect(await groups({ groupBy: { field: '品名' }, totals: [{ field: '數量', op: 'sum' }] })).toEqual([3, 2, [
    { group: '鍵盤', count: 1, totals: { 'sum(數量)': '12345678901234567890' } }, { group: '螢幕', count: 2, totals: { 'sum(數量)': 11.84 } }]])
  expect(await groups({ groupBy: { field: '日期', every: 'month' } })).toEqual([3, 2, [{ group: '2026-12-01', count: 2 }, { group: null, count: 1 }]])
  expect(await groups({ groupBy: { field: '客戶', asc: true }, limit: 1 })).toEqual([3, 2, [{ group: '日日', count: 1 }]])
  expect(await query(token, '訂單', { groupBy: { field: '客戶' }, limit: 1 })).toMatchObject({ nextOffset: 1, groups: [{ group: '山海' }] })
  expect((await query(token, '訂單', { groupBy: { field: '客戶' }, offset: 9 })).error).toBe('後面沒有更多組了。')
  // 複選與連到好幾筆的，一筆算進它的每一組；總筆數仍然是幾筆資料。
  expect(await groups({ groupBy: { field: '認證' }, totals: [{ field: '數量', op: 'min' }] })).toEqual([3, 3, [
    { group: '乙', count: 1, totals: { 'min(數量)': 3.84 } }, { group: '甲', count: 1, totals: { 'min(數量)': 3.84 } }, { group: null, count: 2, totals: { 'min(數量)': 8 } }]])
  expect(await groups({ groupBy: { field: '協力' }, filters: [{ field: '品名', op: 'is', value: '螢幕' }] })).toEqual([2, 3, [{ group: '山海', count: 1 }, { group: '日日', count: 1 }, { group: null, count: 1 }]])
  expect((await query(token, '訂單', { groupBy: { field: '認證' } })).summary).toContain('分成 3 組（一筆可以同時在好幾組）')

  expect(await groups({ groupBy: { field: '客戶.電話' }, filters: [{ field: '客戶.名稱', op: 'contains', value: '山' }] })).toEqual([2, 1, [{ group: '02-1', count: 2 }]])
  expect((await query(token, '訂單', { sorts: [{ field: '客戶.電話', desc: true }], fields: ['數量', '客戶.電話'] })).rows.map((r: { values: object }) => Object.values(r.values))).toEqual([['12345678901234567890', '02-2'], [3.84, '02-1'], [8, '02-1']])
  expect((await query(token, '訂單', { filters: [{ field: '客戶.顏色', op: 'empty' }] })).error).toContain('「客戶」沒有「顏色」這個欄位')

  // 第一句說明查的是什麼、共幾筆、這次給了幾筆，助理才不會拿錯題目的結果，或把一頁當成全部。
  const said = async (q: object) => { const r = await query(token, '訂單', q); expect(Object.keys(r)[0]).toBe('summary'); return r.summary }
  expect(await said({})).toBe('「訂單」全部的資料共 3 筆。全部都列在這裡。')
  expect(await said({ limit: 2, offset: 1, filters: [{ field: '日期', op: 'gte', value: '2026-01-01' }, { field: '數量', op: 'notEmpty' }], match: 'any' })).toBe('「訂單」裡日期從這天起：「2026-01-01」，或數量不是空白的共 3 筆。這裡只列出第 2 到 3 筆，不是全部。')
  expect(await said({ filters: [{ field: '客戶.電話', op: 'is', value: '02-1' }], search: '螢幕' })).toBe('「訂單」裡客戶.電話是「02-1」，而且找得到「螢幕」的共 2 筆。全部都列在這裡。')
  expect(await said({ groupBy: { field: '客戶' }, limit: 1 })).toBe('「訂單」全部的資料共 3 筆，依「客戶」分成 2 組。這裡只列出第 1 到 1 組，不是全部。')
  expect(await said({ search: '沒有的' })).toBe('「訂單」裡找得到「沒有的」的共 0 筆。')
  expect(await said({ offset: 9 })).toBe('「訂單」全部的資料共 3 筆。這裡沒有列出任何一筆。')

  // 一筆都沒有時說出是哪個名稱對不到。
  expect(await query(token, '訂單', { filters: [{ field: '客戶', op: 'is', value: '山 海' }, { field: '狀態', op: 'is', value: '完成' }] })).toMatchObject({ total: 0, hint: '「客戶」沒有「山 海」的資料，相近的有：山海。' })
  expect((await query(token, '訂單', { filters: [{ field: '品名', op: 'is', value: '鍵盤' }, { field: '狀態', op: 'is', value: '完成' }] })).hint).toBeUndefined()

  // 看不到對方那張表時，這個寫法也用不了。
  const [key] = await ok<AccessKey[]>('GET', at('keys'))
  await ok('PUT', at('keys', key!.id), { tables: ['訂單'] })
  for (const q of [{ filters: [{ field: '客戶.電話', op: 'contains', value: '02' }] }, { groupBy: { field: '客戶.電話' } }, { fields: ['客戶.電話'] }, { sorts: [{ field: '客戶.電話' }] }, { totals: [{ field: '客戶.電話', op: 'filled' }] }]) {
    expect((await query(token, '訂單', q)).error).toContain('沒有「客戶.電話」這個欄位')
  }
})

test('算相差幾天，像欄位一樣拿來篩選、排序、分組與平均', async () => {
  const token = await newKey('訂單', '客戶')
  await ok('POST', at('tables', '訂單', 'fields'), { name: '交貨日', kind: 'date' })
  await ok('POST', at('tables', '訂單', 'fields'), { name: '開始', kind: 'datetime' })
  await ok('POST', at('tables', '訂單', 'fields'), { name: '結束', kind: 'datetime' })
  await ok('POST', at('tables', '客戶', 'fields'), { name: '簽約日', kind: 'date' })
  await ok('POST', at('tables', '客戶', 'changes'), { update: [{ id: customers[0]!, values: { 簽約日: '2026-11-21' } }] })
  await ok('POST', at('tables', '訂單', 'changes'), { update: [{ id: '1', values: { 交貨日: '2026-12-08', 開始: '2026-12-01T23:00:00+08:00', 結束: '2026-12-03T11:00:00+08:00' } }] })
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '滑鼠', 日期: '2026-12-10', 交貨日: '2026-12-08' } })
  const days = [{ name: '天數', from: '日期', to: '交貨日' }]
  const found = async (q: object) => (await query(token, '訂單', { days, fields: ['品名', '天數'], ...q })).rows.map((r: { values: object }) => Object.values(r.values))
  expect(await found({ sorts: [{ field: '天數' }] })).toEqual([['滑鼠', -2], ['螢幕', 7], ['鍵盤', null]])
  expect(await found({ filters: [{ field: '天數', op: 'gt', value: '5' }] })).toEqual([['螢幕', 7]])
  expect(await found({ filters: [{ field: '天數', op: 'empty' }] })).toEqual([['鍵盤', null]])
  const page = await query(token, '訂單', { days, totals: [{ field: '天數', op: 'avg' }, { field: '天數', op: 'max' }] })
  expect(page.totals).toEqual({ 'avg(天數)': 2.5, 'max(天數)': 7 })
  expect(page.rows[0].values).toMatchObject({ 品名: '螢幕', 天數: 7 })
  expect(page.summary).toBe('「訂單」全部的資料共 3 筆。全部都列在這裡。「天數」是從「日期」到「交貨日」相差的天數。')
  expect((await query(token, '訂單', { days, groupBy: { field: '狀態' }, totals: [{ field: '天數', op: 'avg' }] })).groups).toContainEqual({ group: '完成', count: 1, totals: { 'avg(天數)': 7 } })
  // 到固定的一天、用對方的日期、有時間的算到小數。
  expect(await found({ days: [{ name: '天數', from: '日期', to: '2026-12-31' }], sorts: [{ field: '天數' }] })).toEqual([['滑鼠', 21], ['螢幕', 30], ['鍵盤', null]])
  expect((await found({ days: [{ name: '天數', from: '客戶.簽約日', to: '日期' }] }))[0]).toEqual(['螢幕', 10])
  expect((await found({ days: [{ name: '天數', from: '開始', to: '結束' }] }))[0]).toEqual(['螢幕', 1.5])
  expect((await found({ days: [{ name: '天數', from: '開始', to: '2026-12-02T23:00:00+08:00' }] }))[0]).toEqual(['螢幕', 1])
  // 只為這次查詢加的欄位，不影響搜尋文字的結果。
  expect((await query(token, '訂單', { days: [{ name: '天數', from: '日期', to: '2026-12-31' }], search: '21' })).total).toBe(0)
  expect((await query(token, '訂單', { fields: ['客戶.簽約日'], search: '11-21' })).total).toBe(0)
  const wrong = async (d: object) => (await query(token, '訂單', { days: [{ name: '天數', from: '日期', to: '交貨日', ...d }] })).error
  expect(await wrong({ name: '數量' })).toContain('已經有「數量」這個欄位')
  expect(await wrong({ to: '品名' })).toContain('「品名」不是日期')
  expect(await wrong({ to: '開始' })).toContain('一個只有日期、一個有時間')
  expect(await wrong({ to: '2026-02-30' })).toContain('正確的日期')
  expect(await wrong({ to: `2026-02-03'::date--` })).toContain('正確的日期')
  expect(await wrong({ from: '開始', to: '2026-02-03' })).toContain('有時區的時間')
  expect(await wrong({ from: '2026-02-01', to: '2026-02-03' })).toContain('至少要有一個是日期欄位')
  expect(await wrong({ to: '出貨日' })).toContain('沒有「出貨日」這個欄位')
})

test('查從來沒有的：別張表沒有資料連過來', async () => {
  const token = await newKey('訂單', '客戶')
  await ok('POST', at('tables', '客戶', 'rows'), { values: { 名稱: '新客' } })
  const ask = (related: object[], more: object = {}) => query(token, '客戶', { related, fields: ['名稱'], ...more })
  const names = async (...q: Parameters<typeof ask>) => (await ask(...q)).rows.map((r: { values: { 名稱: string } }) => r.values.名稱)
  const none = { table: '訂單', link: '客戶', has: false }
  expect(await names([none])).toEqual(['新客'])
  expect(await names([{ ...none, has: true }])).toEqual(['山海', '日日'])
  expect(await names([{ ...none, filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }] }])).toEqual(['日日', '新客'])
  expect(await names([{ ...none, filters: [{ field: '品名', op: 'is', value: '鍵盤' }, { field: '客戶.電話', op: 'is', value: '02-1' }], match: 'any' }])).toEqual(['新客'])
  // 連到好幾筆的欄位也可以；和其他條件一定要同時符合。
  expect(await names([{ table: '訂單', link: '協力', has: true }])).toEqual(['山海', '日日'])
  expect(await names([none], { match: 'any', filters: [{ field: '名稱', op: 'is', value: '山海' }, { field: '電話', op: 'empty' }] })).toEqual(['新客'])
  expect((await ask([none], { groupBy: { field: '名稱' }, fields: undefined })).groups).toEqual([{ group: '新客', count: 1 }])
  expect((await ask([{ ...none, filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }] }])).summary).toBe('「客戶」裡在「訂單」沒有（日期從這天起：「2026-12-01」）的資料的共 2 筆。全部都列在這裡。')
  // 名稱寫錯時每一個都會變成「沒有」，所以一定要說。
  expect(await ask([{ ...none, filters: [{ field: '品名', op: 'is', value: '螢 幕' }] }])).toMatchObject({ total: 3, hint: '「品名」沒有「螢 幕」的資料，相近的有：螢幕。' })
  expect((await ask([{ table: '訂單', has: false }])).error).toBe('「訂單」有好幾個欄位連到「客戶」，請用 link 說是哪一個：客戶、協力。')
  expect((await ask([{ ...none, link: '品名' }])).error).toContain('不是連到「客戶」的欄位')
  expect((await query(token, '訂單', { related: [{ table: '客戶', has: false }] })).error).toContain('沒有連到「訂單」的欄位')
  expect((await ask([{ table: '薪資', has: false }])).error).toContain('沒有「薪資」這張表')
  expect((await ask([{ ...none, filters: [{ field: '金額', op: 'empty' }] }])).error).toContain('沒有「金額」這個欄位')
})

test('資料庫開放給所有人讀的表格，不能假裝沒有開放', async () => {
  await pool.query(`grant select on ${SCHEMA}."薪資" to public`)
  const { status, body } = await call('POST', at('keys'), { name: 'x', tables: ['客戶'] }, { cookie })
  expect([status, body.error]).toEqual([409, '資料庫另外開放了讀取「薪資」的權限，沒辦法只給選好的表格。請資料庫管理者調整。'])
  expect(await leftover()).toEqual([])
})

test('查詢太頻繁時請對方稍後再試', async () => {
  const token = await newKey('客戶')
  let last = 200
  for (let i = 0; i < 700 && last === 200; i++) last = (await v1(token, 'GET', '/tables')).status
  expect(last).toBe(429)
})

test('OpenAPI 說明不需要金鑰，也不透露有哪些表格', async () => {
  const { status, body } = await call('GET', '/api/v1/openapi.json', undefined, {})
  expect(status).toBe(200)
  expect(body.servers).toEqual([{ url: 'http://localhost:3000/api/v1' }])
  expect(Object.keys(body.paths)).toEqual(['/tables', '/tables/{table}/query', '/tables/{table}/rows/{id}', '/measures', '/measures/work', '/answers/check'])
  expect(JSON.stringify(body)).not.toContain('訂單')
  // 有些平台不接受好幾種 type 與自由取名的參數。
  const { requestBody } = body.paths['/tables/{table}/query'].post
  expect(body.openapi).toBe('3.0.3')
  expect(JSON.stringify(requestBody)).not.toMatch(/"type":\[|"additionalProperties":(true|\{)/)
})

// ---- MCP ----

/** 官方的用戶端，請求直接交給 app。 */
async function connect(token: string, mode: 'auto' | 'legacy') {
  const sent: string[] = []
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: async (_url, init) => {
      const res = await app.inject({ method: init!.method as Method, url: '/mcp', payload: init!.body as string, headers: { ...Object.fromEntries(new Headers(init!.headers)), host: 'localhost:3000' } })
      if (init?.body) sent.push(JSON.parse(init.body as string).method)
      return new Response(res.statusCode === 202 ? null : res.body, { status: res.statusCode, headers: { 'content-type': String(res.headers['content-type'] ?? '') } })
    },
  }))
  return { client, sent }
}

test.each(['auto', 'legacy'] as const)('AI 助理用 MCP 連線（%s）', async (mode) => {
  const { client, sent } = await connect(await newKey('訂單', '客戶'), mode)
  expect(sent[0]).toBe(mode === 'auto' ? 'server/discover' : 'initialize')
  expect(sent.includes('initialize')).toBe(mode === 'legacy')
  expect((await client.listTools()).tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([['list_tables', true], ['query_table', true], ['get_row', true], ['check_answer', true], ['list_measures', true], ['work_measure', true]])

  const found = await client.callTool({ name: 'query_table', arguments: { table: '訂單', filters: [{ field: '數量', op: 'lt', value: 10 }], fields: ['品名'] } })
  expect(found.structuredContent).toMatchObject({ total: 1, rows: [{ id: '1', values: { 品名: '螢幕' } }] })
  expect(JSON.parse((found.content as { text: string }[])[0]!.text)).toEqual(found.structuredContent)
  // 寫錯時把原因還給 AI，它才能改正。
  const wrong = await client.callTool({ name: 'query_table', arguments: { table: '薪資' } })
  expect(wrong).toMatchObject({ isError: true, content: [{ text: '沒有「薪資」這張表，或沒有開放給這把金鑰。可以查的有：客戶、訂單。' }] })
  expect(await client.callTool({ name: 'query_table', arguments: { table: '訂單', limit: 1000 } })).toMatchObject({ isError: true })
  await expect(client.callTool({ name: 'drop_table', arguments: {} })).rejects.toThrow('Unknown tool')
  // 沒有共用的算法時也要教它當場算，不然小的模型會叫人自己去除。
  expect((await client.callTool({ name: 'list_measures', arguments: {} })).structuredContent).toMatchObject({ measures: [], message: expect.stringContaining('work_measure 的 recipe') })
  expect(await client.callTool({ name: 'work_measure', arguments: { name: '小量的占比' } })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('work_measure 的 recipe') }] })
  const all = { table: '訂單', total: 'count' }
  expect((await client.callTool({ name: 'work_measure', arguments: { recipe: { first: { ...all, filters: [{ field: '數量', op: 'lt', value: 10 }] }, then: { op: 'over', piece: all }, percent: true } } })).structuredContent).toMatchObject({ value: expect.any(Number) })
  await client.close()
})

test('舊的用戶端報哪個版本就用哪個版本，回別的它會斷線', async () => {
  const authorization = `Bearer ${await newKey('客戶')}`
  const agreed = async (protocolVersion: string) => (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'x', version: '1' } } }, { authorization })).body.result.protocolVersion
  for (const v of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) expect(await agreed(v)).toBe(v)
  expect(await agreed('2020-01-01')).toBe('2025-11-25')
})

test('MCP 的版本與標頭不對時，照標準回覆', async () => {
  const authorization = `Bearer ${await newKey('客戶')}`
  const rpc = async (method: string, version: string | undefined, headers: Record<string, string>, params: object = {}) => {
    const { status, body } = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params: { ...params, ...(version && { _meta: { 'io.modelcontextprotocol/protocolVersion': version } }) } }, { authorization, ...headers })
    return [status, body.error?.code]
  }
  const now = '2026-07-28'
  expect(await rpc('tools/list', now, { 'mcp-protocol-version': now, 'mcp-method': 'tools/list' })).toEqual([200, undefined])
  expect(await rpc('tools/list', now, { 'mcp-method': 'tools/list' })).toEqual([400, -32020])
  expect(await rpc('tools/list', now, { 'mcp-protocol-version': now, 'mcp-method': 'ping' })).toEqual([400, -32020])
  expect(await rpc('tools/call', now, { 'mcp-protocol-version': now, 'mcp-method': 'tools/call', 'mcp-name': 'get_row' }, { name: 'list_tables' })).toEqual([400, -32020])
  expect(await rpc('tools/list', '1900-01-01', { 'mcp-protocol-version': '1900-01-01', 'mcp-method': 'tools/list' })).toEqual([400, -32022])
  expect(await rpc('resources/list', now, { 'mcp-protocol-version': now, 'mcp-method': 'resources/list' })).toEqual([404, -32601])
  expect((await call('GET', '/mcp', undefined, { authorization })).status).toBe(405)
  expect((await call('POST', '/mcp', [] as object, { authorization })).status).toBe(400)
  expect((await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization, origin: 'https://evil.example' })).status).toBe(403)
})

test('AI 附的連結打開就是那個答案：同一句話、同樣那幾筆；做不到的篩選直接指定是哪幾筆', async () => {
  const token = await newKey('訂單', '客戶')
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '滑鼠', 數量: '6', 日期: '2026-11-03', 狀態: '完成', 客戶: customers[1] } })
  const open = async (link: string, table = '訂單', as = cookie) => {
    const code = /\?answer=([\w-]+)$/.exec(link)?.[1]
    expect(code, link).toBeTruthy()
    const { status, body } = await call('POST', at('tables', table, 'answer'), { code }, { cookie: as })
    if (status !== 200) return { status, body }
    // 照畫面的做法打開：把條件放進平常的查詢。
    const page = await ok('POST', at('tables', table, 'query'), { match: body.match, filters: body.filters, sorts: body.sorts, search: body.search, ...(body.ids && { within: [{ field: 'id', op: 'oneOf', value: body.ids.join('、') || '-1' }] }), limit: 50, offset: 0 })
    return { status, body, rows: page.rows.map((r: { values: Record<string, string> }) => r.values[table === '訂單' ? '品名' : '名稱']) }
  }
  const done = { filters: [{ field: '狀態', op: 'is', value: '完成' }] }
  const sum = await query(token, '訂單', { ...done, totals: [{ field: '數量', op: 'sum' }], limit: 1 })
  expect(sum.sources[0].link).toBe(sum.link)
  expect(await open(sum.link)).toMatchObject({ rows: ['螢幕', '滑鼠'], body: { said: sum.quotes[0], total: 2, filters: done.filters } })
  expect(sum.quotes[0]).toContain('9.84')
  // 連到的那張表的內容、相差幾天、別張表有沒有。
  for (const [table, q, names] of [
    ['訂單', { filters: [{ field: '客戶.電話', op: 'is', value: '02-2' }] }, ['鍵盤', '滑鼠']],
    ['訂單', { days: [{ name: '過了', from: '日期', to: '2026-12-03' }], filters: [{ field: '過了', op: 'gt', value: '10' }] }, ['滑鼠']],
    ['客戶', { related: [{ table: '訂單', link: '客戶', has: true, filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }] }] }, ['山海']],
    ['客戶', { filters: [{ field: '電話', op: 'empty' }], related: [{ table: '訂單', link: '客戶', has: false }] }, []],
    ['訂單', { match: 'any', filters: [{ field: '品名', op: 'is', value: '螢幕' }, { field: '狀態', op: 'is', value: '處理中' }] }, ['螢幕', '鍵盤']],
    ['訂單', { search: '滑鼠' }, ['滑鼠']],
    ['訂單', { sorts: [{ field: '日期' }] }, ['滑鼠', '螢幕', '鍵盤']],
  ] as const) {
    const r = await query(token, table, q as object)
    expect((await open(r.link, table)).rows, JSON.stringify(q)).toEqual(names)
    if (!('sorts' in q)) expect(r.total).toBe(names.length)
  }
  const groups = await query(token, '訂單', { groupBy: { field: '狀態' }, totals: [{ field: '數量', op: 'max' }] })
  expect((await open(groups.link)).body).toMatchObject({ group: '狀態', groups: expect.arrayContaining([expect.stringMatching(/^是「完成」的有 2 筆，「數量」最大是 6$/)]) })
  // 核對某一組時，只打開那一組；一個月的也是。
  const check = (claim: object) => call('POST', '/api/v1/answers/check', { answer: '共 2 筆。', numbers: [{ text: '2', table: '訂單', ...claim }] }, { authorization: `Bearer ${token}` })
  const one = await check({ op: 'count', groupBy: { field: '狀態' }, group: '完成' })
  expect((await open(one.body.sources[0].link)).rows).toEqual(['螢幕', '滑鼠'])
  const month = await check({ op: 'count', groupBy: { field: '日期', every: 'month' }, group: '2026-11-01' })
  expect((await open(month.body.sources[0].link)).rows).toEqual(['滑鼠'])
  // 日期與金額存成文字時，打開也是同一句話、同樣那幾筆。
  await ok('POST', at('tables'), { name: '舊帳', fields: [{ name: '名稱', kind: 'text' }, { name: '日期', kind: 'text' }, { name: '金額', kind: 'text' }] })
  for (const [名稱, 日期, 金額] of [['甲', '115/3/5', '1,200元'], ['乙', '2026-03-20', 'NT$300'], ['丙', '2026/4/1', '50']]) await ok('POST', at('tables', '舊帳', 'rows'), { values: { 名稱, 日期, 金額 } })
  const old = await newKey('舊帳'), march = await query(old, '舊帳', { filters: [{ field: '日期', op: 'gte', value: '2026-03-01' }, { field: '日期', op: 'lt', value: '2026-04-01' }], totals: [{ field: '金額', op: 'sum' }] })
  expect(march.quotes[0]).toContain('1,500 元')
  expect(await open(march.link, '舊帳')).toMatchObject({ rows: ['甲', '乙'], body: { said: march.quotes[0], total: 2 } })
  const months = await open((await query(old, '舊帳', { groupBy: { field: '日期', every: 'month' } })).link, '舊帳')
  expect(months.body.groups).toEqual(['是 2026 年 3 月的有 2 筆', '是 2026 年 4 月的有 1 筆'])
  const inMarch = await call('POST', '/api/v1/answers/check', { answer: '共 2 筆。', numbers: [{ text: '2', table: '舊帳', op: 'count', groupBy: { field: '日期', every: 'month' }, group: '2026-03-01' }] }, { authorization: `Bearer ${old}` })
  expect((await open(inMarch.body.sources[0].link, '舊帳')).rows).toEqual(['甲', '乙'])
  await ok('DELETE', at('tables', '舊帳'))
  // 什麼條件都沒有時，就是那張表。
  expect((await query(token, '訂單')).link).not.toContain('?')
})

test('打開 AI 附的連結用的是自己的權限：看不到的欄位和沒有這一欄說得一樣，抄壞的也不出錯', async () => {
  const token = await newKey('訂單', '客戶')
  const member = await ok('POST', at('members'), { email: 'guest@example.com', access: 'view' })
  const { members } = await ok('GET', at('members')), user = members.find((m: { email: string }) => m.email === 'guest@example.com').userId
  try {
    await ok('PUT', at('members', user, 'limits', '訂單'), { match: 'all', filters: [{ field: '狀態', op: 'is', value: '完成' }], columns: { 數量: 'hide' } })
    const code = (link: string) => /\?answer=(.*)$/.exec(link)![1]!
    const open = (c: string) => call('POST', at('tables', '訂單', 'answer'), { code: c }, { cookie: guest })
    const all = await query(token, '訂單', { filters: [{ field: '狀態', op: 'notEmpty' }] })
    expect([all.total, (await open(code(all.link))).body.total]).toEqual([2, 1])
    const hidden = await query(token, '訂單', { filters: [{ field: '數量', op: 'gt', value: '1' }] })
    const never = code(hidden.link).length ? Buffer.from(Buffer.from(code(hidden.link), 'base64url').toString().replace('數量', '沒有')).toString('base64url') : ''
    const [a, b, c, d] = [await open(code(hidden.link)), await open(never), await open('壞掉'), await open(code(hidden.link).slice(0, -6))]
    expect(a.status).toBe(404)
    for (const x of [b, c, d]) expect([x.status, x.body]).toEqual([a.status, a.body])
    expect(JSON.stringify(a.body)).not.toMatch(/數量|12345/)
  } finally { await ok('DELETE', at('members', user)) }
  expect(member).toBeTruthy()
})
