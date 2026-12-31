import { afterAll, beforeAll, expect, test } from 'vitest'
import { tell, type ReadersPage } from '../shared/care/readers.ts'
import type { Database } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 維護的人看得到自己的表大概有多少人在看，但看不出是誰。

const people = (read: number, not: number, teams: string[] = []) => [...Array(read).fill({ read: true, teams }), ...Array(not).fill({ read: false, teams })]

test('人數只說級距；不到 5 位、或剛好每個人都看過時不說出來', () => {
  const said = (read: number, not: number) => tell('t', people(read, not)).people
  expect([said(0, 20), said(4, 20), said(5, 20), said(9, 20), said(10, 20), said(57, 1)]).toEqual([null, null, 5, 5, 10, 50])
  expect([said(5, 0), said(5, 1), said(10, 0), said(11, 0)]).toEqual([null, 5, 5, 10])
})

test('部門要有 5 位打開得了、3 位打開過才寫；總人數太少時一個部門都不寫', () => {
  const from = (...able: ReturnType<typeof people>[]) => tell('t', able.flat()).from
  expect(from(people(3, 2, ['業務']), people(6, 0, ['資訊']), people(2, 9, ['總務']), people(4, 0, ['法務']))).toEqual(['資訊', '業務'])
  expect(from(people(4, 9, ['業務']))).toEqual([])
})

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_readers'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '名冊', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
let tabloom: Awaited<ReturnType<typeof createApp>>, owner: string, db: string
const staff: string[] = []

const send = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, cookie = owner) => {
  const res = await tabloom.app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', cookie } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${method} ${url}`).toEqual([200, ''])
  return res.json()
}
const signUp = async (email: string, admin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, admin), 'correct horse battery')).token}`
const look = (who: string, table = '分機') => send('PUT', `/api/databases/${db}/tables/${table}/last`, { view: null }, who)
const readers = (who = owner): Promise<ReadersPage> => send('GET', `/api/databases/${db}/readers`, undefined, who)
const dropRoles = async () => { for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|editor)_'`)).rows) await dropRole(pool, r.rolname) }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await dropRoles()
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  owner = await signUp('owner@example.com', true)
  for (let i = 0; i < 7; i++) staff.push(await signUp(`s${i}@example.com`))
  db = (await send('POST', '/api/databases', target) as Database).id
  for (const name of ['分機', '薪資']) await send('POST', `/api/databases/${db}/tables`, { name, fields: [{ name: '姓名', kind: 'text' }] })
  const { id } = await send('POST', '/api/groups', { name: '業務部' })
  await send('POST', `/api/groups/${id}/people`, { emails: staff.map((_, i) => `s${i}@example.com`) })
  await send('POST', `/api/databases/${db}/groups`, { group: id, access: 'view', hidden: ['薪資'] })
})
afterAll(async () => { await send('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await dropRoles(); await tabloom.app.close(); await pool.end() })

test('從大家上次打開的時間算，只算最近的，也不算自己；送出的內容裡沒有是誰與確切人數', async () => {
  await look(owner)
  for (const who of staff.slice(0, 4)) await look(who)
  expect((await readers()).tables).toEqual([{ table: '分機', people: null, from: [] }, { table: '薪資', people: null, from: [] }])
  await look(staff[4]!); await look(staff[4]!); await look(staff[5]!)
  expect(await readers()).toEqual({ tables: [{ table: '分機', people: 5, from: ['業務部'] }, { table: '薪資', people: null, from: [] }], teams: true })

  // 很久沒打開的不算；離職的也不算。
  await pool.query(`update tabloom.prefs set at = now() - interval '31 days' where user_id = (select id from tabloom.users where email = 's0@example.com')`)
  expect((await readers()).tables[0]!.people).toBe(5)
  await pool.query(`update tabloom.users set active = false where email = 's1@example.com'`)
  expect((await readers()).tables[0]!.people).toBeNull()
  await pool.query(`update tabloom.users set active = true where email = 's1@example.com'`)
})

test('只來查資料的人看不到；能維護的同事只看得到自己維護得了的表，連看不到的表名也不出現', async () => {
  expect((await readers(staff[2])).tables).toEqual([])
  const { token } = await send('POST', `/api/databases/${db}/members`, { email: 'editor@example.com', access: 'edit', hidden: ['薪資'] })
  const editor = `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  expect((await readers(editor)).tables).toEqual([{ table: '分機', people: 5, from: ['業務部'] }])
})
