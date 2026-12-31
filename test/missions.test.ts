import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Mission } from '../shared/care/missions.ts'
import type { Suspect } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_missions'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, editor: string, reader: string, limited: string, db: string

async function send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await tabloom.app.inject({ method, url: encodeURI(path.startsWith('~') ? `/api${path.slice(1)}` : `/api/databases/${db}${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function call<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(status, JSON.stringify(body)).toBe(200)
  return body
}
const now = async (cookie = owner) => (await call<Mission[]>('GET', '/missions', undefined, cookie))[0]
const set = (id: number, values: Record<string, string | null>, cookie = owner) => call('POST', '/tables/設備/changes', { update: [{ id: String(id), values }] }, cookie)
const teams = async (cookie: string) => (await call('GET', '~/sprout', undefined, cookie)).feats.teams

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await call('POST', '~/databases', { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await call('POST', '/tables', { name: '設備', fields: [{ name: '編號', kind: 'text' }, { name: '類別', kind: 'select', options: ['螢幕', '伺服器'] }, { name: '單價', kind: 'number' }, { name: '保管', kind: 'text' }] })
  await pool.query(`insert into ${SCHEMA}.設備 (編號, 類別, 單價, 保管) select 'EQ-' || lpad(i::text, 5, '0'), case when i % 2 = 0 then '螢幕' else '伺服器' end, 4000 + i * 3, case when i in (20, 21, 22, 23) then null else '倉管' end from generate_series(1, 600) i`)
  await pool.query(`update ${SCHEMA}.設備 set 單價 = 40300 where id = 10; update ${SCHEMA}.設備 set 編號 = 'eq0001l' where id = 11`)
  const join = async (name: string, access: string) => signUp((await call('POST', '/members', { email: `${name}@example.com`, access })).token)
  editor = await join('editor', 'edit'); reader = await join('reader', 'view'); limited = await join('limited', 'edit')
  const { rows: [who] } = await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'limited@example.com'`)
  await call('PUT', `/members/${who!.id}/limits/設備`, { match: 'all', filters: [{ field: '類別', op: 'is', value: '螢幕' }] })
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  for (const m of rows) await dropRole(pool, m.username)
  await tabloom.app.close(); await pool.end()
})

test('能替整張表負責的人才能開始；只有能改、看得到全部的人看得到進度', async () => {
  expect((await send('POST', '/tables/設備/mission', undefined, reader)).status).toBe(403)
  expect((await send('POST', '/tables/設備/mission', undefined, limited)).status).toBe(403)
  await call('POST', '/tables/設備/mission')
  expect((await send('POST', '/tables/設備/mission')).status).toBe(409)
  const m = (await now())!
  expect(m).toMatchObject({ table: '設備', total: 6, left: 6, done: false, mine: true, folded: false })
  expect(m.parts.map((p) => [p.kind, p.field, p.left])).toEqual(expect.arrayContaining([['blank', '保管', 4], ['number', '單價', 1], ['shape', '編號', 1]]))
  expect((await now(editor))!.left).toBe(6)
  expect(await now(reader)).toBeUndefined()
  expect(await now(limited)).toBeUndefined()
  // 存的是代號，不是內容。
  const { rows: [saved] } = await pool.query<{ items: unknown }>('select items from tabloom.missions')
  expect(JSON.stringify(saved!.items)).not.toMatch(/40300|eq0001l/)
})

test('改好的才算：換成另一個也不對的不算，改回去又變成還沒好；別人改名欄位不影響', async () => {
  await set(10, { 單價: '50300' }, editor)
  expect((await now())!.left).toBe(6)
  await set(10, { 單價: '4030' }, editor)
  expect((await now())!.left).toBe(5)
  await set(10, { 單價: '40300' }, editor)
  expect((await now())!.left).toBe(6)
  await set(10, { 單價: '4030' }, editor)
  await call('PATCH', '/tables/設備/fields/保管', { name: '保管人' })
  expect((await now())!.left).toBe(5)
  expect((await now())!.open.filter((i) => i.field === '保管人')).toHaveLength(4)
})

test('「這是對的」和「查不到」都算，查不到的維護的人仍然看得到；都不說是誰', async () => {
  const shape = (await call<Suspect[]>('POST', '/tables/設備/suspects')).find((s) => s.kind === 'shape')!
  await call('POST', '/tables/設備/settle', { keys: [shape.items[0]!.key] })
  const m = (await now())!, blank = m.open.find((i) => i.row === '20')!
  expect(m.left).toBe(4)
  await call('PUT', `/missions/${m.id}/unknown`, { key: blank.key, on: true }, editor)
  expect(await now()).toMatchObject({ left: 3, unknown: [{ row: '20' }] })
  expect((await call<Suspect[]>('POST', '/tables/設備/suspects')).some((s) => s.items.some((i) => i.ids.includes('20')))).toBe(true)
  expect((await send('PUT', `/missions/${m.id}/unknown`, { key: 'a'.repeat(43), on: true })).status).toBe(409)
  expect((await send('PUT', `/missions/${m.id}/unknown`, { key: blank.key, on: false }, limited)).status).toBe(404)
  await call('PUT', `/missions/${m.id}/unknown`, { key: blank.key, on: false })
  expect((await now())!.left).toBe(4)
  await call('PUT', `/missions/${m.id}/unknown`, { key: blank.key, on: true }, editor)
  const { rows } = await pool.query('select * from tabloom.missions')
  expect(Object.keys(rows[0]).filter((k) => /user/.test(k))).toEqual(['user_id'])
})

test('全部處理好：能修改的每一位都記一次，看過就不再出現；收起來只影響自己', async () => {
  const { id } = (await now())!
  await call('POST', `/missions/${id}/seen`, undefined, editor)
  expect((await now(editor))!.folded).toBe(true)
  expect((await now())!.folded).toBe(false)
  await set(21, { 保管人: '倉管' }); await call('POST', '/tables/設備/changes', { remove: ['22'] }); await set(23, { 保管人: '倉管' }, editor)
  expect(await now()).toMatchObject({ done: true, left: 0, total: 6, open: [], unknown: [] })
  expect(await now()).toMatchObject({ done: true, total: 6 })
  expect([await teams(owner), await teams(editor), await teams(reader), await teams(limited)]).toEqual([1, 1, 0, 0])
  expect(await now(editor)).toBeUndefined()
  await call('POST', `/missions/${id}/seen`)
  expect(await now()).toBeUndefined()
})

test('太少就不必請大家；開始的人可以結束', async () => {
  expect((await send('POST', '/tables/設備/mission')).status).toBe(400)
  await pool.query(`update ${SCHEMA}.設備 set 保管人 = null where id between 30 and 33`)
  await call('POST', '/tables/設備/mission')
  const { id } = (await now())!
  expect((await send('DELETE', `/missions/${id}`, undefined, reader)).status).toBe(404)
  await call('DELETE', `/missions/${id}`)
  expect(await now()).toBeUndefined()
})
