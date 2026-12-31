import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import type { AccessKey, Database, DatabaseContents } from '../shared/types.ts'

// 刪除表格後 7 天內救得回來。測試會清空這個資料庫裡的 tabloom 與 tabloom_test schema。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test', PASSWORD = 'correct horse battery'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, db: string
const cookies: Record<string, string> = {}, ids: Record<string, string> = {}

async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, who = 'owner', headers: Record<string, string> = { cookie: cookies[who]! }) {
  const res = await made.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const at = (...parts: string[]) => `/api/databases/${[db, ...parts].map(encodeURIComponent).join('/')}`
const EMPTY = { match: 'all', filters: [], sorts: [], hidden: [] }
const contents = (who?: string) => ok<DatabaseContents>('GET', at('tables'), undefined, who)
const table = async (name: string, who?: string) => (await contents(who)).tables.find((t) => t.name === name)
const rows = async (name: string, who?: string) => (await ok('POST', at('tables', name, 'query'), { search: '', filters: [], sorts: [], match: 'all', limit: 100, offset: 0 }, who)).rows.map((r: any) => r.values)
const add = async (name: string, values: object): Promise<string> => { const r = await ok('POST', at('tables', name, 'rows'), { values }); return r.id ?? r.row.id }
const roles = async () => { for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(amy|bob|cat|dan|key|app|group)_'`)).rows) await dropRole(pool, r.rolname).catch(() => {}) }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', 'amy', 'bob', 'cat', 'dan']) cookies[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), PASSWORD)).token}`
  for (const r of (await pool.query('select id::text, email from tabloom.users')).rows) ids[r.email.split('@')[0]] = r.id
}, 60_000)
beforeEach(async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await roles()
  await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('POST', at('members'), { email: 'bob@example.com', access: 'edit' })
  await ok('POST', at('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '訂單', fields: [{ name: '名稱', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '金額', kind: 'number' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '參與', kind: 'links', linkTable: '客戶' }] })
  const 甲 = await add('客戶', { 名稱: '甲' })
  await add('訂單', { 名稱: 'A', 部門: '業務', 金額: '100', 客戶: 甲, 參與: 甲 })
  await add('訂單', { 名稱: 'B', 部門: '研發', 金額: '200' })
  await ok('PUT', at('tables', '客戶', 'rollups'), { name: '訂單合計', rollup: { table: '訂單', link: '客戶', total: { op: 'sum', field: '金額' } } })
}, 60_000)
afterAll(async () => { if (db) await ok('DELETE', `/api/databases/${db}`); await roles(); await made.app.close(); await pool.end() })

test('刪除後哪裡都看不到，救回後資料、畫面、連結、規則、權限與金鑰都和原本一樣', async () => {
  await ok('PUT', at('members', ids.bob!, 'limits', '訂單'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 金額: 'hide' } })
  await ok('POST', at('tables', '訂單', 'rules'), { kind: 'unique', fields: ['名稱'] })
  const view = await ok('POST', at('tables', '訂單', 'views'), { kind: 'grid', name: '大單', config: { ...EMPTY, filters: [{ field: '金額', op: 'gt', value: '150' }] } })
  await ok('POST', at('tables', '客戶', 'views'), { kind: 'overview', name: '報告', config: { ...EMPTY, tiles: [{ table: '訂單', total: { op: 'sum', field: '金額' } }, { table: '客戶', title: '幾位' }] } })
  const { token } = await ok('POST', at('keys'), { name: '助理', tables: ['訂單', '客戶'], limits: { 訂單: { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] } } })
  const ask = (t: string) => send('POST', `/api/v1/tables/${encodeURIComponent(t)}/query`, {}, '', { authorization: `Bearer ${token}` })
  const look = async () => ({ mine: (await contents()).tables, bob: (await contents('bob')).tables, rows: await rows('訂單'), theirs: await rows('訂單', 'bob'), customers: await rows('客戶'), key: (await ask('訂單')).body.rows, keys: (await ok<AccessKey[]>('GET', at('keys'))).map(({ usedAt: _, ...k }) => k) })
  const before = await look()
  expect(before.customers[0].訂單合計).toBe('100')

  const { id } = await ok('DELETE', at('tables', '訂單'))
  const gone = await contents()
  expect(gone.gone).toEqual([{ id, name: '訂單', at: expect.any(String) }])
  const { gone: _, ...rest } = gone
  // 沒有表格、畫面、欄位或報告的一格還提到它，連換過的名稱也沒有。
  expect(rest.tables.map((t) => t.name)).toEqual(['客戶'])
  expect(JSON.stringify(rest)).not.toMatch(/訂單|已刪除/)
  expect((await contents('bob')).gone).toEqual([])
  expect(JSON.stringify(await contents('bob'))).not.toMatch(/訂單|已刪除/)
  expect((await ask('訂單')).status).toBe(404)
  expect(JSON.stringify(await ok('GET', at('keys')))).not.toMatch(/已刪除/)
  for (const path of ['members', 'accounts', 'usage', 'todo', 'recent', 'automations']) expect(JSON.stringify((await send('GET', at(path))).body), path).not.toMatch(/已刪除/)
  // 這段時間照樣能刪連到的那一筆、改權限、改金鑰。
  await ok('POST', at('tables', '客戶', 'fields'), { name: '電話', kind: 'text' })
  await ok('DELETE', at('tables', '客戶', 'fields', '電話'))
  await ok('PATCH', at('members', ids.bob!), { access: 'view' })
  await ok('PATCH', at('members', ids.bob!), { access: 'edit' })

  expect(await ok('POST', at('gone', id, 'restore'))).toEqual({ name: '訂單' })
  const after = await look()
  expect(after).toEqual(before)
  expect((await contents()).gone).toEqual([])
  expect((await table('訂單'))!.views.map((v) => v.id)).toEqual([view.id])
  expect((await send('POST', at('tables', '訂單', 'rows'), { values: { 名稱: 'A' } })).status).toBe(409)
  expect((await send('POST', at('gone', id, 'restore'))).status).toBe(404)
})

test('原本的名稱被用掉時加上數字；兩張互相有關的各自救回；還有別張連到它時先擋下', async () => {
  expect((await send('DELETE', at('tables', '客戶'))).body.error).toContain('「訂單」的「客戶」')
  const order = (await ok('DELETE', at('tables', '訂單'))).id, client = (await ok('DELETE', at('tables', '客戶'))).id
  await ok('POST', at('tables'), { name: '訂單', fields: [{ name: '名稱', kind: 'text' }] })
  expect((await contents()).tables.map((t) => t.name)).toEqual(['訂單'])
  // 還連到它的那張也在這裡，要先永久刪除那張。
  expect((await send('DELETE', at('gone', client))).body.error).toBe('「訂單」還連到這張表，請先永久刪除它。')
  expect(await ok('POST', at('gone', order, 'restore'))).toEqual({ name: '訂單 2' })
  // 連到的那張還沒救回，只是先看不到那一欄。
  expect((await table('訂單 2'))!.fields.map((f) => f.name)).toEqual(['id', '名稱', '部門', '金額'])
  await ok('POST', at('gone', client, 'restore'))
  expect((await rows('訂單 2'))[0]).toMatchObject({ 名稱: 'A', 客戶: '1' })
  expect((await rows('客戶'))[0]).toMatchObject({ 名稱: '甲', 訂單合計: '100' })
})

test('刪除的人與管理者救得回來，其他人看不到也碰不到；之後才加入的人先不給看', async () => {
  await ok('POST', at('tables'), { name: '小表', fields: [{ name: '名稱', kind: 'text' }] }, 'amy')
  await add('小表', { 名稱: '內容' })
  expect((await send('DELETE', at('tables', '小表'), undefined, 'bob')).status).toBe(403)
  const { id } = await ok('DELETE', at('tables', '小表'), undefined, 'amy')
  expect((await contents('amy')).gone).toEqual([{ id, name: '小表', at: expect.any(String) }])
  expect((await contents()).gone).toMatchObject([{ id, by: 'amy@example.com' }])
  await ok('POST', at('members'), { email: 'cat@example.com', access: 'edit' })
  for (const who of ['bob', 'cat']) {
    expect((await contents(who)).gone).toEqual([])
    expect((await send('POST', at('gone', id, 'restore'), undefined, who)).status).toBe(404)
    expect((await send('DELETE', at('gone', id), undefined, who)).status).toBe(404)
  }
  expect((await send('POST', at('gone', id, 'restore'), undefined, 'dan')).status).toBeGreaterThanOrEqual(400)
  // 管理者刪除的，能建立表格的同事也看不到。
  const other = (await ok('DELETE', at('tables', '訂單'))).id
  expect((await contents('amy')).gone.map((g) => g.id)).toEqual([id])
  expect((await send('POST', at('gone', other, 'restore'), undefined, 'amy')).status).toBe(404)
  await ok('POST', at('gone', id, 'restore'), undefined, 'amy')
  expect(await rows('小表', 'bob')).toMatchObject([{ 名稱: '內容' }])
  expect((await table('小表', 'amy'))!.can.alter).toBe(true)
  expect(await table('小表', 'cat')).toBeUndefined()
  await ok('POST', at('gone', other, 'restore'))
  expect((await contents('cat')).tables.map((t) => t.name)).toEqual(['客戶', '訂單'])
})

test('過了 7 天才真的刪除；也可以馬上永久刪除', async () => {
  const left = async () => (await pool.query(`select relname from pg_class where relnamespace = '${SCHEMA}'::regnamespace and relkind = 'r' order by 1`)).rows.map((r) => r.relname)
  await ok('DELETE', at('tables', '訂單')); await ok('DELETE', at('tables', '客戶'))
  await made.purgeTables()
  expect((await left()).length).toBe(3)
  await pool.query(`update tabloom.views set config = jsonb_set(config, '{deleted,at}', to_jsonb((now() - interval '8 days')::text)) where config ->> 'deleted' is not null and config #>> '{deleted,name}' = '客戶'`)
  // 還有別張連到它，先留著。
  await made.purgeTables()
  expect((await left()).length).toBe(3)
  await pool.query(`update tabloom.views set config = jsonb_set(config, '{deleted,at}', to_jsonb((now() - interval '9 days')::text)) where config ->> 'deleted' is not null and config #>> '{deleted,name}' = '訂單'`)
  await made.purgeTables()
  expect(await left()).toEqual([])
  expect((await contents()).gone).toEqual([])
  expect((await pool.query('select from tabloom.fields where database_id = $1', [db])).rowCount).toBe(0)

  await ok('POST', at('tables'), { name: '暫時', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('DELETE', at('gone', (await ok('DELETE', at('tables', '暫時'))).id))
  expect(await left()).toEqual([])
})

test('攤開成好幾欄的表，明細跟著刪除與救回', async () => {
  await ok('POST', at('tables'), { name: '費用', fields: [{ name: '名稱', kind: 'text' }, { name: '1月', kind: 'number' }, { name: '2月', kind: 'number' }, { name: '3月', kind: 'number' }] })
  await add('費用', { 名稱: '房租', '1月': '10', '2月': '20', '3月': '30' })
  const { columns, dated, by, values, name } = await ok('POST', at('tables', '費用', 'spread', 'suggest'), { fields: ['1月', '2月', '3月'] })
  await ok('POST', at('tables', '費用', 'spread'), { columns, dated, by, values, name })
  const before = { rows: await rows('費用'), tables: (await contents()).tables }
  const { id } = await ok('DELETE', at('tables', '費用'))
  expect((await contents()).tables.map((t) => t.name)).toEqual(['客戶', '訂單'])
  expect((await contents()).gone.map((g) => g.name)).toEqual(['費用'])
  await ok('POST', at('gone', id, 'restore'))
  expect({ rows: await rows('費用'), tables: (await contents()).tables }).toEqual(before)
  await ok('DELETE', at('gone', (await ok('DELETE', at('tables', '費用'))).id))
  expect((await contents()).tables.map((t) => t.name)).toEqual(['客戶', '訂單'])
})

/** 直接用這個帳號連進資料庫，看讀不讀得到這張表。 */
const able = async (username: string, oid: string) => (await pool.query(`select has_any_column_privilege($1::name, $2::oid, 'select, insert, update') or has_table_privilege($1::name, $2::oid, 'delete') as able`, [username, oid])).rows[0].able as boolean
const roleOf = async (who: string) => (await pool.query('select username from tabloom.members where database_id = $1 and user_id = $2', [db, ids[who]])).rows[0].username as string

test('新開的帳號、同事與群組，都從現在有的表開始；救回來的由管理者開放，原本的不變', async () => {
  const account = async (name: string) => (await ok('POST', at('accounts'), { name, access: 'edit' })).connection.username as string
  const accounts = async () => Object.fromEntries((await ok('GET', at('accounts'))).accounts.map((a: any) => [a.name, a]))
  const before = await account('舊報表')
  const { id } = await ok('DELETE', at('tables', '訂單'))
  const via = (await pool.query(`select oid::text from pg_class where relnamespace = '${SCHEMA}'::regnamespace and relkind = 'r' and relname not in ('客戶') and oid <> $1`, [id])).rows.map((r) => r.oid as string)
  expect(via.length).toBe(1)
  const after = await account('新報表')
  await ok('POST', at('members'), { email: 'cat@example.com', access: 'edit' })
  const group = await ok('POST', '/api/groups', { name: '業務一部' })
  await ok('POST', `/api/groups/${group.id}/people`, { emails: ['dan@example.com'] })
  await ok('POST', at('groups'), { group: group.id, access: 'edit' })
  const team = (await pool.query('select username from tabloom.shares where database_id = $1', [db])).rows[0].username
  const late = [after, await roleOf('cat'), team], early = [before, await roleOf('bob')]
  const now = async () => ({ late: await Promise.all(late.flatMap((u) => [id, ...via].map((t) => able(u, t)))), early: await Promise.all(early.flatMap((u) => [id, ...via].map((t) => able(u, t)))) })
  const apart = { late: Array(6).fill(false), early: Array(4).fill(true) }
  expect(await now()).toEqual(apart)

  // 改權限會重新授權，也一樣。
  const all = await accounts()
  for (const name of ['舊報表', '新報表']) for (const access of ['view', 'edit']) await ok('PATCH', at('accounts', all[name].id), { name, access })
  await ok('PATCH', at('members', ids.cat!), { access: 'view' }); await ok('PATCH', at('members', ids.cat!), { access: 'edit' })
  expect(await now()).toEqual(apart)
  expect((await accounts())['新報表'].closed).toEqual([])

  // 以前就有的權限，整理時收回。
  for (const u of late) for (const t of [id, ...via]) await pool.query(`grant select, delete on ${(await pool.query('select $1::oid::regclass::text as ref', [t])).rows[0].ref} to ${u}`)
  await pool.query(`delete from tabloom.limits where database_id = $1`, [db])
  await pool.query(`update tabloom.shares set limits = '{}' where database_id = $1`, [db])
  await pool.query(`update tabloom.views set config = config - 'closed' where database_id = $1`, [db])
  await made.tidyGone()
  expect(await now()).toEqual(apart)

  await ok('POST', at('gone', id, 'restore'))
  expect(await now()).toEqual(apart)
  expect([(await accounts())['舊報表'].closed, (await accounts())['新報表'].closed]).toEqual([[], ['訂單']])
  await ok('PATCH', at('accounts', all['新報表'].id), { name: '新報表', access: 'view' })
  expect(await now()).toEqual(apart)
  // 管理者開放之後就和別的一樣；改名也跟著。
  await ok('PATCH', at('tables', '訂單'), { name: '單子' })
  await ok('PATCH', at('accounts', all['新報表'].id), { name: '新報表', access: 'edit', open: ['單子'] })
  expect((await accounts())['新報表'].closed).toEqual([])
  expect([await able(after, id), await able(after, via[0]!)]).toEqual([true, true])
  expect(await able(late[1]!, id)).toBe(false)
  await ok('DELETE', `/api/groups/${group.id}`)
})

test('說明裡只有自己看得到的名稱', async () => {
  const small = (name: string, fields: object[] = []) => ok('POST', at('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] }, 'amy')
  await small('甲表')
  await ok('POST', at('tables'), { name: '乙表', fields: [{ name: '名稱', kind: 'text' }, { name: '甲', kind: 'link', linkTable: '甲表' }] })
  await ok('PUT', at('members', ids.amy!, 'limits', '乙表'), { match: 'all', filters: [], hidden: true })
  const UNSEEN = '還有你看不到的表連到這裡，請找管理者。'
  expect((await send('DELETE', at('tables', '甲表'), undefined, 'amy')).body.error).toBe(UNSEEN)
  const second = (await ok('DELETE', at('tables', '乙表'))).id
  expect((await send('POST', at('books', 'undo'), { tables: [{ name: '甲表', rows: 0 }] }, 'amy')).body.error).toBe(UNSEEN)
  const first = (await ok('DELETE', at('tables', '甲表'), undefined, 'amy')).id
  expect((await send('DELETE', at('gone', first), undefined, 'amy')).body.error).toBe(UNSEEN)
  expect((await send('DELETE', at('gone', first))).body.error).toBe('「乙表」還連到這張表，請先永久刪除它。')
  await ok('DELETE', at('gone', second)); await ok('DELETE', at('gone', first), undefined, 'amy')
  // 都是自己刪除的，照樣說得出是哪一張。
  await small('丙表'); await small('丁表', [{ name: '丙', kind: 'link', linkTable: '丙表' }])
  await ok('DELETE', at('tables', '丁表'), undefined, 'amy')
  expect((await send('DELETE', at('gone', (await ok('DELETE', at('tables', '丙表'), undefined, 'amy')).id), undefined, 'amy')).body.error).toContain('「丁表」')
})
