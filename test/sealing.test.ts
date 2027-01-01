import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 機密的欄位：同事在 tabloom 照看，其他系統、程式、AI 與直接連資料庫的帳號都拿不到。
// 「成本」的內容都以 77 開頭，從外面拿到的任何回應裡都不能有。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_sealing', SECRET = /77\d\d/
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '機密測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

let app: Awaited<ReturnType<typeof createApp>>['app'], db = ''
const cookie: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
async function send(method: Method, path: string, payload?: object, as = 'owner') {
  const res = await app.inject({ method, url: encodeURI(path), payload, headers: { host: 'localhost:3000', ...(as.startsWith('tabloom_') ? { authorization: `Bearer ${as}` } : { cookie: cookie[as] }) } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const at = (...parts: string[]) => ['/api/databases', db, ...parts].join('/')
const seal = (field: string, sealed = true, as = 'owner', table = '訂單') => send('PUT', at('tables', table, 'fields', field, 'sealed'), { sealed }, as)
const fieldsIn = async (table = '訂單', as = 'owner') => (await ok('GET', at('tables'), undefined, as)).tables.find((t: { name: string }) => t.name === table).fields as { name: string; sealed?: string }[]
const mark = async (table = '訂單') => Object.fromEntries((await fieldsIn(table)).flatMap((f) => (f.sealed ? [[f.name, f.sealed]] : [])))
const openKey = async () => (await ok('POST', at('keys'), { name: '報表', tables: ['訂單', '客戶'] })).token as string
const ownKey = async (as = 'owner') => (await ok('POST', at('my-keys'), { name: 'AI', tables: ['訂單', '客戶'], write: true, create: false, days: 30 }, as)).token as string
type Connection = { username: string; password: string }
const connect = ({ username, password }: Connection) => { const url = new URL(TEST_URL); url.username = username; url.password = password; return createPool({ connectionString: url.href, max: 1 }) }

const clear = async () => {
  const { rows } = await pool.query<{ r: string }>(`select rolname as r from pg_roles where rolname like 'tabloom\\_%' and rolname <> 'tabloom_everyone' and has_schema_privilege(rolname, '${SCHEMA}', 'usage') and not rolsuper`).catch(() => ({ rows: [] }))
  for (const { r } of rows) await dropRole(pool, r, true)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
}
beforeAll(async () => {
  await clear()
  await pool.query('drop schema if exists tabloom cascade')
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const name of ['owner', 'ann']) cookie[name] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${name}@example.com`, name === 'owner'), 'correct horse battery')).token}`
})
beforeEach(async () => {
  await pool.query('delete from tabloom.databases')
  await clear()
  await pool.query(`create schema ${SCHEMA}; set search_path to ${SCHEMA};
    create table "客戶" (id bigint generated always as identity primary key, "名稱" text);
    create table "訂單" (id bigint generated always as identity primary key, "單號" text, "金額" numeric, "成本" numeric, "客戶" bigint references "客戶", "底價" numeric generated always as ("成本" + 1) stored, "備註" text);
    insert into "客戶" ("名稱") values ('甲'), ('乙');
    insert into "訂單" ("單號", "金額", "成本", "客戶") values ('O1', 9000, 7701, 1), ('O2', 9500, 7750, 2); reset search_path`)
  db = (await ok('POST', '/api/databases', target)).id
  await ok('POST', at('members'), { email: 'ann@example.com', access: 'edit' })
  await ok('PUT', at('tables', '訂單', 'formulas'), { name: '毛利', formula: { first: '金額', steps: [{ op: '-', field: '成本' }] } })
  await ok('PUT', at('tables', '客戶', 'rollups'), { name: '成本合計', rollup: { table: '訂單', link: '客戶', total: { op: 'sum', field: '成本' } } })
})
afterAll(async () => { await app.close(); await clear(); await pool.end() })

/** 從外面能問的都問一次，回傳全部的回應。 */
async function everything(key: string) {
  let found = 0
  const all: { status: number; body: any }[] = [], ask = async (...args: Parameters<typeof send>) => { const r = await send(...args); all.push(r); return r }
  await ask('GET', '/api/v1/tables', undefined, key)
  const q = (table: string, body: object) => ask('POST', `/api/v1/tables/${table}/query`, body, key)
  for (const table of ['訂單', '客戶']) { await q(table, { limit: 100 }); await ask('GET', `/api/v1/tables/${table}/rows/1`, undefined, key); await ask('POST', `/api/v1/tables/${table}/changes`, {}, key) }
  // 搜尋的字會照樣寫在回應裡，所以只看找到幾筆。
  for (const search of ['7702', '7750', '7799']) found += (await send('POST', '/api/v1/tables/訂單/query', { search }, key)).body.total as number
  for (const f of ['成本', '毛利', '底價']) {
    await q('訂單', { fields: ['單號', f] }); await q('訂單', { filters: [{ field: f, op: 'gt', value: '1' }] }); await q('訂單', { sorts: [{ field: f, desc: true }] })
    await q('訂單', { totals: [{ field: f, op: 'sum' }] }); await q('訂單', { groupBy: { field: '客戶' }, totals: [{ field: f, op: 'max' }] })
  }
  await q('客戶', { totals: [{ field: '成本合計', op: 'sum' }] })
  for (const [name, args] of [['list_tables', {}], ['query_table', { table: '訂單' }], ['get_row', { table: '訂單', id: '1' }], ['list_changes', { table: '訂單' }]] as const) {
    all.push(await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, key))
  }
  return { all, found, text: JSON.stringify(all) }
}

test('標成機密之後，同事照看；金鑰與本人的 AI 都拿不到，用它算出來的也拿不到', async () => {
  const keys = [await openKey(), await ownKey(), await ownKey('ann')], lists = () => ok('GET', '/api/v1/access', undefined, keys[0])
  const before = await lists()
  await ok('POST', at('measures'), { name: '總成本', unit: '', note: '', also: [], recipe: { first: { table: '訂單', total: 'sum', field: '成本', match: 'all', filters: [] } } })
  expect(await ok('POST', '/api/v1/measures/work', { name: '總成本' }, keys[1])).toMatchObject({ value: 15451 })
  await ok('POST', at('tables', '訂單', 'changes'), { update: [{ id: '1', values: { 成本: '7702' }, expect: { 成本: '7701' } }] })
  for (const key of keys) expect(await everything(key)).toMatchObject({ found: 2, text: expect.stringMatching(SECRET) })
  expect((await seal('成本')).status).toBe(200)
  expect(await mark()).toEqual({ 成本: 'own', 底價: 'made', 毛利: 'made' })
  expect(await mark('客戶')).toEqual({ 成本合計: 'made' })
  // 名單的版本會不同，對方才知道要重讀，並把存下的那一欄刪掉。
  const after = await lists(), orders = after.tables.find((t: { name: string }) => t.name === '訂單')
  expect([after.version === before.version, Object.keys(orders.fields).filter((f) => ['成本', '毛利', '底價'].includes(f))]).toEqual([false, []])
  for (const key of keys) for (const what of [{ name: '總成本' }, { recipe: { first: { table: '訂單', total: 'max', field: '毛利', match: 'all', filters: [] } } }]) expect((await send('POST', '/api/v1/measures/work', what, key)).body).not.toHaveProperty('value')
  for (const key of keys) {
    const { all, found, text } = await everything(key)
    expect([found, all.filter((r) => SECRET.test(JSON.stringify(r)))]).toEqual([0, []])
    // 毛利是 1298 與 1750，底價比成本多 1：看得到就推得回去。
    expect(text).not.toMatch(/1298|1299|1750/)
    // 說得出有這一欄沒有給，才不會以為沒有這項資料；其他欄位照舊。
    expect(all[0]!.body.tables.find((t: { name: string }) => t.name === '訂單').confidential).toEqual(['成本'])
    expect(all[1]!.body.rows.map((r: { values: object }) => Object.keys(r.values))[0]).toEqual(expect.arrayContaining(['單號', '金額']))
  }
  for (const as of ['owner', 'ann']) expect((await ok('POST', at('tables', '訂單', 'query'), { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 10 }, as)).rows.map((r: any) => Number(r.values['成本']))).toEqual([7702, 7750])
  await seal('成本', false)
  expect([await mark(), (await everything(keys[0]!)).text]).toEqual([{}, expect.stringMatching(SECRET)])
})

test('直接連資料庫的帳號：標之前開的與之後開的都讀不到那一欄，其他欄位照常；取消就恢復', async () => {
  const before = connect((await ok('POST', at('accounts'), { name: '舊報表', access: 'view' })).connection)
  const read = (p: typeof before, what: string) => p.query(`select ${what} from ${SCHEMA}."訂單" order by id`).then((r) => r.rows.length, (e: { code: string }) => e.code)
  try {
    expect(await read(before, '"成本", "底價"')).toBe(2)
    await ok('PUT', at('tables', '訂單', 'fields', '成本', 'sealed'), { sealed: true })
    const made = await ok('POST', at('accounts'), { name: '新報表', access: 'view' }), after = connect(made.connection)
    try {
      for (const p of [before, after]) expect([await read(p, '"單號", "金額"'), await read(p, '"成本"'), await read(p, '"底價"')]).toEqual([2, '42501', '42501'])
      // 改能不能修改、改欄位的名稱、加新的欄位之後，還是一樣。
      await ok('PATCH', at('accounts', made.id), { name: '新報表', access: 'edit' })
      await ok('PATCH', at('tables', '訂單', 'fields', '成本'), { name: '進貨價' })
      await ok('POST', at('tables', '訂單', 'fields'), { name: '地區', kind: 'text' })
      expect(await mark()).toMatchObject({ 進貨價: 'own' })
      for (const p of [before, after]) expect([await read(p, '"單號", "地區"'), await read(p, '"進貨價"')]).toEqual([2, '42501'])
    } finally { await after.end() }
    await ok('PUT', at('tables', '訂單', 'fields', '進貨價', 'sealed'), { sealed: false })
    expect(await read(before, '"進貨價", "底價"')).toBe(2)
  } finally { await before.end() }
})

test('程式照樣寫得進機密的欄位，但讀不回來', async () => {
  const { token } = await ok('POST', at('programs'), { name: '進貨系統', tables: [{ table: '訂單', match: ['單號'], fields: ['單號', '成本'] }], create: false, remove: false, days: 30 })
  await seal('成本')
  expect(await ok('PUT', '/api/v1/tables/訂單/rows', { rows: [{ 單號: 'O1', 成本: 7799 }] }, token)).toMatchObject({ updated: 1 })
  expect((await pool.query(`select "成本" from ${SCHEMA}."訂單" where id = 1`)).rows).toEqual([{ 成本: '7799' }])
  expect(await everything(token)).toMatchObject({ found: 0, text: expect.not.stringMatching(SECRET) })
})

test('自動化不能把機密送給其他系統；內容也不能搬到沒有標的地方', async () => {
  await seal('成本')
  const made = await send('POST', at('tables', '訂單', 'automations'), { name: '通知', config: { match: 'all', filters: [{ field: '單號', op: 'is', value: 'O1' }], zone: 'UTC', send: { fields: ['單號', '成本'] } }, url: 'https://example.com/hook' })
  expect([made.status, made.body.error]).toEqual([400, expect.stringContaining('「成本」是機密')])
  await ok('POST', at('tables', '訂單', 'changes'), { update: [{ id: '1', values: { 備註: '77元' } }, { id: '2', values: { 備註: '不明' } }] })
  await seal('備註')
  const moved = await send('POST', at('tables', '訂單', 'split'), { by: '備註', fields: [], name: '備註表' })
  expect([moved.status, moved.body.error]).toEqual([409, expect.stringContaining('機密')])
  // 換類型時另外留下的原文，也還是機密。
  await ok('PATCH', at('tables', '訂單', 'fields', '備註'), { kind: 'number', keepOriginal: true })
  expect(Object.keys(await mark()).filter((n) => n.startsWith('備註')).sort()).toEqual(['備註', '備註（原文）'])
})

test('只有負責人與管理者能標；標之前看得到會影響誰，不是管理者的只知道有幾個', async () => {
  await openKey()
  await ok('POST', at('accounts'), { name: '舊報表', access: 'view' })
  const path = at('tables', '訂單', 'fields', '成本', 'sealed')
  expect(await ok('GET', path)).toEqual({ accounts: { count: 1, names: ['舊報表'] }, keys: { count: 1, names: ['報表'] }, sends: { count: 0, names: [] }, follows: expect.arrayContaining(['底價', '毛利', '客戶的成本合計']) })
  expect([(await send('GET', path, undefined, 'ann')).status, (await seal('成本', true, 'ann')).status]).toEqual([403, 403])
  for (const [f, table] of [['id', '訂單'], ['成本合計', '客戶']] as const) expect((await seal(f, true, 'owner', table)).status).toBe(400)
  // 別的畫面設定改了，機密照舊。
  await seal('成本')
  // 一般的表誰都能把自己設成負責人：可以多標，不能取消，不然機密等於誰都能放出去。
  await ok('PUT', at('tables', '訂單', 'check'), { every: 30, who: 'ann@example.com' }, 'ann')
  expect([(await seal('單號', true, 'ann')).status, (await seal('成本', false, 'ann')).status, (await send('GET', path, undefined, 'ann')).status]).toEqual([200, 403, 403])
  await ok('PUT', at('tables', '訂單', 'fields', '成本', 'look'), { decimals: 1 })
  expect(await mark()).toMatchObject({ 成本: 'own' })
})
