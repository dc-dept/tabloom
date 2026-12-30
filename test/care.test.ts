import { afterAll, beforeAll, expect, test } from 'vitest'
import { isQuiet, NEVER, sureEvery, type DatabaseContents } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, maker: string, reader: string, db: string

async function call<T = any>(cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, status = 200): Promise<T> {
  const res = await tabloom.app.inject({ method, url: encodeURI(`/api/databases/${db}${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.statusCode, res.body).toBe(status)
  return res.body ? res.json() : null as T
}
const make = (cookie: string, name: string) => call(cookie, 'POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }] })
const add = (cookie: string, table: string) => call(cookie, 'POST', `/tables/${table}/rows`, { values: { 名稱: 'x' } })
const quiet = async (cookie: string) => (await call<{ table: string }[]>(cookie, 'GET', '/quiet')).map((q) => q.table)
/** 幾天前各改過一次。 */
const edited = async (table: string, days: number[]) => {
  await pool.query('delete from tabloom.history where table_oid = $1::regclass', [`${SCHEMA}."${table}"`])
  await pool.query(`insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload, at)
    select $1, owner_id, $2::regclass::oid, '1', 'update', '', now() - make_interval(days => d) from tabloom.databases, unnest($3::int[]) d where id = $1`, [db, `${SCHEMA}."${table}"`, days])
}

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, admin), 'correct horse battery')).token}`
  owner = await signUp('owner@example.com', true); maker = await signUp('maker@example.com'); reader = await signUp('reader@example.com')
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  const made = await tabloom.app.inject({ method: 'POST', url: '/api/databases', headers: { host: 'localhost:3000', cookie: owner }, payload: { name: '測試', host, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, username, password, ssl: 'disable' } })
  db = made.json().id
  for (const name of ['常改的', '剛建好的', '同事的']) if (name !== '同事的') await make(owner, name)
})
afterAll(async () => { await tabloom.app.close(); await pool.end() })

test('平常多久改一次，決定停多久才問；很少改或集中改過幾天的不問', () => {
  expect(isQuiet({ weeks: 20, span: 140, days: 59 })).toBe(false)
  expect(isQuiet({ weeks: 20, span: 140, days: 60 })).toBe(true)
  expect(isQuiet({ weeks: 6, span: 150, days: 80 })).toBe(false)
  expect(isQuiet({ weeks: 6, span: 150, days: 90 })).toBe(true)
  expect(isQuiet({ weeks: 2, span: 9, days: 300 })).toBe(false)
  expect(sureEvery({ weeks: 20, span: 140, days: 60 })).toBe(90)
})

test('只有自己一個人用時不問；有同事在看才問負責的人', async () => {
  await edited('常改的', [70, 77, 84, 91, 98]); await edited('剛建好的', [200, 201, 202])
  expect(await quiet(owner)).toEqual([])
  await call(owner, 'POST', '/members', { email: 'maker@example.com', access: 'create' })
  await call(owner, 'POST', '/members', { email: 'reader@example.com', access: 'view' })
  expect(await quiet(owner)).toEqual(['常改的'])
  expect(await quiet(maker)).toEqual([])
  expect(await quiet(reader)).toEqual([])
})

test('誰負責：建立的同事，其他的是管理者；約定過的照約定', async () => {
  await make(maker, '同事的')
  expect(await call(reader, 'GET', '/tables/同事的/care')).toMatchObject({ who: 'maker@example.com', mine: false, at: null })
  await add(owner, '同事的')
  expect(await call(maker, 'GET', '/tables/同事的/care')).toMatchObject({ who: 'maker@example.com', mine: true, at: expect.any(String) })
  expect(await call(reader, 'GET', '/tables/常改的/care')).toMatchObject({ who: 'owner@example.com', mine: false })
  await edited('同事的', [70, 77, 84, 91, 98])
  expect(await quiet(maker)).toEqual(['同事的'])
  await call(owner, 'PUT', '/tables/同事的/check', { every: 90, who: 'owner@example.com' })
  expect(await call(reader, 'GET', '/tables/同事的/care')).toMatchObject({ who: 'owner@example.com' })
  expect(await quiet(maker)).toEqual([])
})

test('回答過就不再問；說很少改的不會變成要確認', async () => {
  await call(owner, 'PUT', '/tables/常改的/check', { every: NEVER, who: 'owner@example.com' })
  expect(await quiet(owner)).toEqual([])
  expect((await call<DatabaseContents>(owner, 'GET', '/tables')).tables.find((t) => t.name === '常改的')!.check).toMatchObject({ every: NEVER, at: null, by: null })
  // 之後改成要確認，由自己負責就從今天算起。
  await call(owner, 'PUT', '/tables/常改的/check', { every: 90, who: 'owner@example.com' })
  expect((await call<DatabaseContents>(owner, 'GET', '/tables')).tables.find((t) => t.name === '常改的')!.check).toMatchObject({ every: 90, by: 'owner@example.com', at: expect.any(String) })
})

test('只看得到一部分的人不知道什麼時候改過；其他程式會直接寫入時不問', async () => {
  const { members } = await call(owner, 'GET', '/members')
  const { userId } = members.find((m: { email: string }) => m.email === 'reader@example.com')
  await call(owner, 'PUT', `/members/${userId}/limits/剛建好的`, { match: 'all', filters: [{ field: '名稱', op: 'is', value: 'x' }] })
  expect(await call(reader, 'GET', '/tables/剛建好的/care')).toEqual({ who: 'owner@example.com', mine: false, at: null, outside: false })
  await edited('剛建好的', [70, 77, 84, 91, 98])
  expect(await quiet(owner)).toEqual(['剛建好的'])
  await call(owner, 'POST', '/accounts', { name: '報表', access: 'edit' })
  expect(await quiet(owner)).toEqual([])
  expect(await call(owner, 'GET', '/tables/剛建好的/care')).toMatchObject({ outside: true })
})
