import pg from 'pg'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Database, DatabaseContents, Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { lastUses } from '../server/care/idle.ts'
import { dropRole } from '../server/access/roles.ts'
import { fakeMail } from '../ux/smtp.ts'

// 沒有人用的表：先問負責的人，過了期限收進封存區，隨時拿得回來；看不出有沒有人用的不自動封存。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_idle'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, maker: string, viewer: string, db: string
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const send = async (method: Method, url: string, payload?: object, who = owner, headers: object = {}) => {
  const res = await tabloom.app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', ...(who && { cookie: who }), ...headers } })
  return { status: res.statusCode, text: res.body }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[0]} ${args[1]}`).toEqual([200, ''])
  return JSON.parse(text)
}
const refused = async (status: number, message: RegExp, ...args: Parameters<typeof send>) => {
  const res = await send(...args)
  expect(res.text, `${args[0]} ${args[1]}`).toMatch(message)
  expect(res.status).toBe(status)
}
const at = (path = '') => `/api/databases/${db}${path}`
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const look = (name: string, who = owner) => ok('POST', at(`/tables/${name}/query`), everything, who)
const decide = (name: string, to: string, who = owner) => ok('PUT', at(`/tables/${name}/idle`), { to }, who)
const contents = (who = owner) => ok<DatabaseContents>('GET', at('/tables'), undefined, who)
const table = async (name: string, who = owner) => (await contents(who)).tables.find((t) => t.name === name)!
const check = () => tabloom.idle.check()
/** 把每一張表（或某幾張）的時間往回撥，不必真的等。 */
const ago = (days: number, names: string[] | null = null, columns = ['used_at', 'kept_at']) =>
  pool.query(`update tabloom.table_use set ${columns.map((c) => `${c} = now() - make_interval(days => $2)`).join(', ')} where database_id = $1 and ($3::text[] is null or table_name = any($3))`, [db, days, names])
/** PostgreSQL 的統計最慢十秒才寫出來；等到「舊清單」改過這麼多筆。 */
const settle = (writes: number) => vi.waitFor(async () => {
  const { rows: [r] } = await pool.query(`select (n_tup_ins + n_tup_upd)::int as n from pg_stat_all_tables where schemaname = $1 and relname = '舊清單'`, [SCHEMA])
  expect(r.n).toBe(writes)
}, { timeout: 15_000, interval: 200 })
const make = async (name: string, fields: object[] = [{ name: '名稱', kind: 'text' }], who = owner) => { await ok('POST', at('/tables'), { name, fields }, who) }
const mail = await fakeMail()
const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(iowner|imaker|iviewer|app|key)_'`)).rows) await dropRole(pool, r.rolname).catch(() => {})
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', mail: mail.options })
  const signUp = async (email: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, false), 'correct horse battery')).token}`
  owner = await signUp('iowner@example.com')
  maker = await signUp('imaker@example.com')
  viewer = await signUp('iviewer@example.com')
  await pool.query(`create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', ...target })).id
  await ok('POST', at('/members'), { email: 'imaker@example.com', access: 'edit' })
  await ok('POST', at('/members'), { email: 'iviewer@example.com', access: 'view' })
  await make('客戶')
  await make('拜訪', [{ name: '事由', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }])
  await make('舊清單')
  await make('同事的表', undefined, maker)
  for (const name of ['客戶', '拜訪', '舊清單', '同事的表']) await ok('POST', at(`/tables/${name}/rows`), { values: { [name === '拜訪' ? '事由' : '名稱']: '甲' } })
  await settle(1)
  await check()
}, 60_000)
afterAll(async () => { await drop(); await tabloom.app.close(); await mail.close(); await pool.end() })

test('先問負責的人，過了期限才收起來；有人在用的、被用到的都不問', async () => {
  await ago(200)
  await look('拜訪')
  await check()
  // 拜訪有人看，所以它連到的客戶也算有人用。
  expect((await table('客戶')).idle).toBeUndefined()
  const asked = (await table('舊清單')).idle!
  expect(asked).toMatchObject({ why: [], mine: true })
  expect(Math.round((Date.parse(asked.due!) - Date.now()) / 86_400_000)).toBe(30)
  // 同事建的表問同事；資料庫的負責人看得到，但不是由他決定。只能看的人不知道。
  expect((await table('同事的表')).idle!.mine).toBe(false)
  expect((await table('同事的表', maker)).idle!.mine).toBe(true)
  expect((await table('舊清單', viewer)).idle).toBeUndefined()
  const letters = mail.mails.map((m) => [m.to, mail.textOf(m.data)])
  expect(letters.map(([to]) => String(to)).sort().join()).toMatch(/imaker@example\.com.*iowner@example\.com/)
  expect(letters.find(([to]) => String(to).includes('imaker'))![1]).toContain('同事的表')
  expect(letters.find(([to]) => String(to).includes('imaker'))![1]).not.toContain('舊清單')

  await check()
  expect(mail.mails.length).toBe(2)
  expect((await table('舊清單')).archived).toBeUndefined()
  await pool.query(`update tabloom.table_use set due_at = now() - interval '1 hour' where asked_at is not null`)
  await check()
  const gone = await table('舊清單')
  expect(gone).toMatchObject({ archived: { by: null, can: true, mine: true, ask: false }, can: { insert: false, update: false, delete: false, alter: false } })
  expect((await table('舊清單', viewer)).archived).toMatchObject({ can: false, mine: false })
})

test('封存以後只能看，說得出怎麼拿回來；拿回來就和原本一樣', async () => {
  expect((await look('舊清單', viewer)).rows).toHaveLength(1)
  await refused(409, /收進封存區了，只能看。要改請先拿回來/, 'POST', at('/tables/舊清單/rows'), { values: { 名稱: '乙' } })
  await refused(409, /收進封存區了，只能看。要改請先拿回來/, 'POST', at('/tables/舊清單/fields'), { name: '備註', kind: 'text' })
  await refused(403, /只有建立/, 'PUT', at('/tables/舊清單/idle'), { to: 'restore' }, viewer)
  await refused(403, /只有建立/, 'PUT', at('/tables/舊清單/idle'), { to: 'restore' }, maker)
  // 資料庫裡什麼都沒有變，直接連線的程式照常。
  expect((await pool.query(`insert into ${SCHEMA}.舊清單 (名稱) values ('丙') returning 1`)).rowCount).toBe(1)
  await decide('舊清單', 'restore')
  expect(await table('舊清單')).toMatchObject({ can: { insert: true, update: true, delete: true, alter: true } })
  expect((await table('舊清單')).archived).toBeUndefined()
  await ok('POST', at('/tables/舊清單/rows'), { values: { 名稱: '乙' } })
  await decide('同事的表', 'restore', maker)
})

test('有人看、有人改、AI 與別的系統查過，都不再問；負責的人自己打開來看不算', async () => {
  await settle(3)
  const ask = async () => { await check(); await ago(200); await check(); expect((await table('舊清單')).idle).toBeDefined() }
  const calm = async () => { await check(); expect((await table('舊清單')).idle).toBeUndefined() }
  await ask()
  await look('舊清單')
  await check()
  expect((await table('舊清單')).idle).toBeDefined()
  await look('舊清單', viewer)
  await calm()
  await ask()
  await ok('POST', at('/find'), { text: '丙' }, viewer)
  await calm()
  await ask()
  const { token } = await ok('POST', at('/keys'), { name: '報表', tables: ['舊清單'] })
  await ok('POST', '/api/v1/tables/舊清單/query', {}, '', { authorization: `Bearer ${token}` })
  await calm()
  // 不經過 tabloom 直接寫進資料庫的，從 PostgreSQL 的統計看得出來。
  await ask()
  await pool.query(`update ${SCHEMA}.舊清單 set 名稱 = '丁' where 名稱 = '丙'`)
  await settle(4)
  await calm()
})

test('看不出有沒有人用的只問，不自動封存', async () => {
  const view = await ok('POST', at('/tables/舊清單/views'), { kind: 'grid', name: '要追的', config: { match: 'all', filters: [{ field: '名稱', op: 'is', value: '甲' }], sorts: [], hidden: [], remind: true } })
  await check(); await ago(200); await check()
  expect((await table('舊清單')).idle).toMatchObject({ due: null, why: ['remind'] })
  await ago(1, ['舊清單'], ['asked_at'])
  await check()
  expect((await table('舊清單')).archived).toBeUndefined()
  // 不再提醒之後，也要先說哪一天會收，再等滿。
  await ok('DELETE', at(`/views/${view.id}`))
  await check()
  expect((await table('舊清單')).idle!.due).toBeTruthy()
  expect((await table('舊清單')).archived).toBeUndefined()

  // 有別的帳號直接讀得到，而且最近真的有人讀過，分不出是誰。
  const { connection } = await ok('POST', at('/accounts'), { name: '報表工具', access: 'view' })
  const direct = new pg.Client({ host: hostname, port: Number(port), database: pathname.slice(1), user: connection.username, password: connection.password })
  await direct.connect()
  await direct.query(`select * from ${SCHEMA}.舊清單`)
  await direct.end()
  await check()
  expect((await table('舊清單')).idle).toMatchObject({ due: null, why: ['direct'] })
})

test('一直留著的不問；封存很久以後才問要不要刪除，由負責的人刪', async () => {
  await decide('舊清單', 'keep')
  await ago(2000); await check()
  expect(await table('舊清單')).toMatchObject({ kept: true })
  expect((await table('舊清單')).idle).toBeUndefined()
  await decide('舊清單', 'archive')
  expect((await table('舊清單')).archived).toMatchObject({ by: 'iowner@example.com' })
  await decide('舊清單', 'free')
  await ago(100); await ago(100, ['舊清單'], ['archived_at'])
  await check()
  expect((await table('舊清單')).archived!.ask).toBe(true)
  await decide('舊清單', 'use')
  expect((await table('舊清單')).archived).toMatchObject({ ask: false })
  await refused(403, /只有建立/, 'DELETE', at('/tables/舊清單'), undefined, viewer)
  await ok('DELETE', at('/tables/舊清單'))
  expect(await table('舊清單')).toBeUndefined()
})

test('連到封存的表照樣看得到名稱；改名後跟著，同名的新表重新算', async () => {
  const id = (await look('客戶')).rows[0].id
  await decide('客戶', 'archive')
  const row = await ok('POST', at('/tables/拜訪/rows'), { values: { 事由: '乙', 客戶: id } })
  expect(row.labels).toMatchObject({ 客戶: '甲' })
  await decide('客戶', 'restore')
  await decide('客戶', 'keep')
  await ok('PATCH', at('/tables/客戶'), { name: '往來客戶' })
  expect((await table('往來客戶')).kept).toBe(true)
  await pool.query(`drop table ${SCHEMA}.往來客戶 cascade; create table ${SCHEMA}.往來客戶 (id int primary key)`)
  expect((await table('往來客戶')).kept).toBeUndefined()
})

test('用到別張表時一路算過去，明細表和寬表互相算', () => {
  const t = (name: string, fields: object[]) => ({ name, fields }) as unknown as Table
  const last = lastUses([t('甲', [{ linkTable: '乙' }]), t('乙', [{ rollup: { table: '丙' } }]), t('丙', []), t('寬', [{ cell: { table: '細' } }]), t('細', [])],
    new Map([['甲', 9], ['乙', 1], ['丙', 2], ['寬', 3], ['細', 7]]))
  expect(Object.fromEntries(last)).toEqual({ 甲: 9, 乙: 9, 丙: 9, 寬: 7, 細: 7 })
})
