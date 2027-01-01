import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import type { Link, LinkNews } from '../shared/ai/integration.ts'

// 拿了名單的系統每天回報看的情況：照名單的沒有事，沒有照的、沒有回報的要讓負責的人知道。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_spots'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '回報測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

let app: Awaited<ReturnType<typeof createApp>>['app'], db = '', key = ''
const cookie: Record<string, string> = {}
async function send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, as = 'owner') {
  const res = await app.inject({ method, url: encodeURI(path), payload, headers: { host: 'localhost:3000', ...(as.startsWith('tabloom_') ? { authorization: `Bearer ${as}` } : { cookie: cookie[as] }) } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const at = (...parts: string[]) => ['/api/databases', db, ...parts].join('/')
const today = () => new Date().toISOString().slice(0, 10)
const report = (more: object = {}, as = key) => send('POST', '/api/v1/access/report', { day: today(), tables: [{ name: '訂單', people: 2, rows: 5, fields: ['單號', '成本'] }], outside: [], ...more }, as)
const spot = async (as = 'owner') => (await ok<{ links: Link[] }>('GET', at('integrations'), undefined, as)).links.find((l) => l.kind === 'read')?.spot
const news = async (as = 'owner') => (await ok<LinkNews[]>('GET', at('integrations', 'news'), undefined, as)).map((n) => n.why)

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
    create table "訂單" (id bigint generated always as identity primary key, "單號" text, "成本" numeric);
    create table "薪資" (id bigint generated always as identity primary key, "月薪" numeric); reset search_path`)
  db = (await ok('POST', '/api/databases', target)).id
  await ok('POST', at('members'), { email: 'ann@example.com', access: 'view' })
  key = (await ok('POST', at('keys'), { name: '報表', tables: ['訂單'] })).token
})
afterAll(async () => { await app.close(); await clear(); await pool.end() })

test('照名單的回報沒有事；給名單外的人看、存著機密或沒有開放的，馬上告訴對方與負責的人', async () => {
  expect(await spot()).toBeNull()
  expect((await report()).body).toEqual({ ok: true, problems: [] })
  expect([await spot(), await news()]).toEqual([{ day: today(), tables: [{ name: '訂單', people: 2, rows: 5 }], found: [], late: false, hiddenFound: 0 }, []])

  await ok('PUT', at('tables', '訂單', 'fields', '成本', 'sealed'), { sealed: true })
  const { body } = await report({ tables: [{ name: '訂單', people: 2, rows: 5, fields: ['單號', '成本', '利潤'] }, { name: '薪資', people: 0, rows: 0, fields: ['月薪'] }], outside: [{ name: '訂單', count: 3 }, { name: '薪資', count: 0 }] })
  expect(body.ok).toBe(false)
  expect(body.problems).toEqual([expect.stringContaining('3 次'), expect.stringContaining('機密的「成本」'), expect.stringContaining('沒有開放的「利潤」'), expect.stringContaining('「薪資」沒有開放')])
  expect((await spot())!.found.map((f) => f.why)).toEqual(['outside', 'sealed', 'field', 'table'])
  expect(await news()).toEqual(['astray'])
  // 改好再送一次，提醒就不見。
  await report({ tables: [{ name: '訂單', people: 2, rows: 5, fields: ['單號'] }] })
  expect(await news()).toEqual([])
})

test('拿了名單卻兩天沒有回報，要提醒；沒有拿名單的、已經停用的不提醒', async () => {
  await ok('POST', '/api/v1/tables/訂單/query', {}, key)
  expect(await spot()).toBeNull()
  await ok('POST', '/api/v1/tables/訂單/query', { lists: true }, key)
  expect([(await spot())!.late, await news()]).toEqual([false, []])
  await pool.query(`insert into tabloom.spot_checks (database_id, key_id, day, listed) select database_id, key_id, day - 3, true from tabloom.spot_checks`)
  expect([await spot(), await news()]).toEqual([{ day: null, tables: [], found: [], late: true, hiddenFound: 0 }, ['silent']])
  await report()
  expect([(await spot())!.late, await news()]).toEqual([false, []])
  await pool.query(`update tabloom.spot_checks set report = null`)
  await pool.query(`update tabloom.keys set paused_at = now()`)
  expect(await news()).toEqual(['paused'])
})

test('只有查詢金鑰能回報；日期與內容亂寫的不收；不收誰看了什麼', async () => {
  const own = (await ok('POST', at('my-keys'), { name: 'AI', tables: ['訂單'], write: false, create: false, days: 30 })).token
  expect((await report({}, own)).status).toBe(403)
  const table = { name: '訂單', people: 1, rows: 1, fields: [] }
  for (const more of [{ day: '2001-01-01' }, { day: '2999-01-01' }, { tables: [table, table] }, { tables: [{ ...table, people: -1 }] }, { viewers: ['ann@example.com'] }, { tables: [{ ...table, who: ['ann'] }] }]) expect((await report(more)).status).toBe(400)
  expect(await spot()).toBeNull()
})
