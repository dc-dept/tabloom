import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Registry } from '../shared/database/registry.ts'
import { NEVER, type Database } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 平台總覽的三個指標：有人管、有人用、問題有解決。只有整體的數量，看不出是誰、是哪張表。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_success'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let tabloom: Awaited<ReturnType<typeof createApp>>, owner: string, admin: string, db: string
const staff: string[] = []

const send = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, cookie = owner, headers: object = {}) => {
  const res = await tabloom.app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', cookie, ...headers } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${method} ${url}`).toEqual([200, ''])
  return res.json()
}
const at = (path: string) => `/api/databases/${db}${path}`
const signUp = async (email: string, isAdmin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, isAdmin), 'correct horse battery')).token}`
const success = async () => (await send('GET', '/api/registry', undefined, admin) as Registry).success
const care = async () => { await send('POST', '/api/registry/check', undefined, admin); return (await success()).care }
const dropRoles = async () => { for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(s\\d|maker)_'`)).rows) await dropRole(pool, r.rolname) }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await dropRoles()
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  owner = await signUp('owner@example.com'); admin = await signUp('admin@example.com', true)
  for (let i = 0; i < 5; i++) staff.push(await signUp(`s${i}@example.com`))
  db = (await send('POST', '/api/databases', { name: '名冊', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }) as Database).id
  for (const name of ['密甲', '密乙', '密丙', '密丁']) await send('POST', at('/tables'), { name, fields: [{ name: '姓名', kind: 'text' }] })
  for (let i = 0; i < 5; i++) await send('POST', at('/members'), { email: `s${i}@example.com`, access: 'edit' })
  await send('POST', at('/tables/密甲/rows'), { values: { 姓名: '王' } })
}, 60_000)
afterAll(async () => { await send('DELETE', `/api/databases/${db}`).catch(() => {}); await pool.query(`drop schema ${SCHEMA} cascade`); await dropRoles(); await tabloom.app.close(); await pool.end() })

test('有人管：最近確認過才算；過期的、範例、說好不用確認的分開看；負責人停用就是沒有人管', async () => {
  expect((await success()).care).toBeNull()
  expect(await care()).toEqual({ all: 4, sure: 0, alone: 0 })
  await send('PUT', at('/tables/密甲/check'), { every: 30, who: 'owner@example.com' })
  await send('PUT', at('/tables/密乙/check'), { every: 30, who: 's1@example.com' })
  await send('PUT', at('/tables/密丙/check'), { every: NEVER, who: 'owner@example.com' })
  expect(await care()).toEqual({ all: 3, sure: 1, alone: 0 })
  await send('POST', at('/tables/密乙/check'), {}, staff[1])
  expect(await care()).toEqual({ all: 3, sure: 2, alone: 0 })
  await pool.query(`update tabloom.checks set at = now() - interval '31 days' where table_name = '密甲'`)
  await pool.query(`insert into tabloom.views (database_id, table_name, kind, name, config) values ($1, '密丁', 'base', '', '{"sample": {}}') on conflict (database_id, table_name) where kind = 'base' do update set config = '{"sample": {}}'`, [db])
  expect(await care()).toEqual({ all: 2, sure: 1, alone: 0 })
  // 管理者停用後，另外有人負責的那張還有人管。
  await pool.query(`update tabloom.users set active = false where email = 'owner@example.com'`)
  expect(await care()).toEqual({ all: 2, sure: 1, alone: 1 })
  await pool.query(`update tabloom.users set active = true where email = 'owner@example.com'`)
  await pool.query(`delete from tabloom.views where table_name = '密丁'`)
  const { rows: [saved] } = await pool.query('select facts -> $1 as care from tabloom.sizes', ['care'])
  expect(Object.keys(saved.care).sort()).toEqual(['all', 'alone', 'sure'])
})

test('有人用：這週回來的人，用 AI 查也算；剛加入的不算，不到 5 位不說；只存每週的人數', async () => {
  await pool.query('delete from tabloom.weekly; update tabloom.members set used_on = null')
  expect((await success()).weeks).toEqual([])
  const week = async () => (await success()).weeks.at(-1)!.people
  for (const who of staff.slice(0, 4)) await send('GET', at('/tables'), undefined, who)
  expect(await week()).toBeNull()
  expect((await pool.query('select people from tabloom.weekly')).rows).toEqual([{ people: 0 }])
  await pool.query(`update tabloom.users set created_at = now() - interval '20 days'`)
  await send('GET', at('/tables'), undefined, staff[0])
  expect(await week()).toBeNull()
  // 第五位只用 AI 查，沒有打開過畫面。
  const { token } = await send('POST', at('/my-keys'), { name: 'AI', tables: ['密甲'], write: false, create: false, days: 30 }, staff[4])
  await success()
  await pool.query(`update tabloom.members set used_on = null where user_id = (select id from tabloom.users where email = 's4@example.com')`)
  await pool.query('delete from tabloom.weekly')
  await send('GET', '/api/v1/tables', undefined, '', { authorization: `Bearer ${token}` })
  expect(await week()).toBe(5)
  // 每個資料庫的人數也一樣：剛好 5 位才說，少一位就不說。
  const weekly = async (n: number) => {
    await pool.query(`update tabloom.members set used_on = case when user_id in (select id from tabloom.users where email = any($1)) then current_date end`, [Array.from({ length: n }, (_, i) => `s${i}@example.com`)])
    return ((await send('GET', '/api/registry', undefined, admin)) as Registry).databases[0]!.weekly
  }
  expect([await weekly(0), await weekly(4), await weekly(5)]).toEqual([null, null, 5])
  // 有人離開，已經算過的不會變少；中間沒有人用的那一週也看得到。
  await pool.query(`update tabloom.members set used_on = null where user_id = (select id from tabloom.users where email = 's4@example.com')`)
  await send('GET', at('/tables'), undefined, staff[0])
  await pool.query(`insert into tabloom.weekly values (date_trunc('week', current_date)::date - 14, 12)`)
  expect((await success()).weeks.map((w) => w.people)).toEqual([12, null, 5])
  const { rows } = await pool.query(`select column_name as c from information_schema.columns where table_schema = 'tabloom' and table_name = 'weekly' order by 1`)
  expect(rows.map((r) => r.c)).toEqual(['people', 'week'])
})

test('問題有解決：從說有錯到改好；不用改的、範本編造的不算，還沒處理的另外說', async () => {
  expect((await success()).fixes).toEqual({ took: [0, 0, 0, 0], half: null, waiting: 0, oldest: null })
  const add = (ago: number, done: number | null, how: string | null, by: string | null = 's0@example.com') => pool.query(
    `insert into tabloom.reports (database_id, table_name, row_id, user_id, note, at, done_at, how) values ($1, '密甲', '1', (select id from tabloom.users where email = $2), '密', now() - make_interval(hours => $3), now() - make_interval(hours => $4), $5)`, [db, by, ago * 24, done === null ? null : done * 24, how])
  await add(3, 2.5, 'applied'); await add(4, 2, 'done'); await add(20, 10, 'done')
  await add(2, 1, 'kept'); await add(90, 1, 'applied', null); await add(90, 60, 'done')
  await add(6, null, null); await add(50, null, null, null)
  const { fixes } = await success()
  expect(fixes).toMatchObject({ took: [1, 1, 0, 1], waiting: 1, oldest: 6 })
  expect(fixes.half).toBeCloseTo(2)
  // 從畫面說、從畫面改好，也算得到。
  await send('POST', at('/tables/密甲/reports'), { row: '1', note: '密' }, staff[0])
  const id = (await send('GET', at('/reports'))).at(-1).id
  await send('POST', at(`/reports/${id}/done`), {})
  expect((await success()).fixes.took).toEqual([2, 1, 0, 1])
})

test('封存的、刪除後還留著幾天的表不算，上面等著處理的也不算', async () => {
  const before = (await care())!
  await send('POST', at('/tables/密甲/reports'), { row: '1', note: '密' }, staff[1])
  const { waiting } = (await success()).fixes
  await pool.query(`insert into tabloom.table_use (database_id, table_name, table_oid, archived_at) select $1, '密甲', $2::regclass::oid, now() on conflict (database_id, table_name) do update set archived_at = now()`, [db, `${SCHEMA}."密甲"`])
  expect((await care())!.all).toBe(before.all - 1)
  expect((await success()).fixes.waiting).toBe(waiting - 2)
  await pool.query('update tabloom.table_use set archived_at = null')
  expect((await care())!.all).toBe(before.all)
  await send('DELETE', at('/tables/密甲'))
  expect((await care())!.all).toBe(before.all - 1)
  expect((await success()).fixes.waiting).toBe(waiting - 2)
})

test('只有系統管理員看得到，而且沒有表名與 email', async () => {
  expect((await tabloom.app.inject({ method: 'GET', url: '/api/registry', headers: { host: 'localhost:3000', cookie: owner } })).statusCode).toBe(403)
  expect(JSON.stringify(await success())).not.toMatch(/密|@/)
})
