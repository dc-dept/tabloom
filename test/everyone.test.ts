import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { EVERYONE, EVERYONE_NAME } from '../shared/account/groups.ts'
import type { Database, DatabaseContents, Members, PeopleGroups } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 「全公司」：用公司帳號登入的人預設看得到，只能看；另外在別的群組的人照那個群組；移除過的人看不到。人與部門都是編造的。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_everyone'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '公開資料', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth']
let owner: string, outsider: string, db: string, whole: string
const ids: Record<string, string> = {}, cookies: Record<string, string> = {}

async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const roles = async () => (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_group_'`)).rows.map((r) => r.rolname as string)
/** 用公司帳號登入一次。 */
const login = async (name: string) => {
  await auth.loginWith({ issuer: 'https://sso.example.com', subject: name, email: `${name}@example.com` })
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
  cookies[name] = `tabloom_session=${(await auth.startSession(ids[name]!)).token}`
}
const seen = async (who: string) => {
  const list = await ok<Database[]>('GET', '/api/databases', undefined, who)
  if (!list.some((d) => d.id === db)) return null
  return (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.map((t) => t.name).toSorted()
}
const write = (who: string) => send('POST', url('tables', '公告', 'rows'), { values: { 名稱: '新的' } }, who)
const shareOf = async (group: string) => (await pool.query('select id::text from tabloom.shares where group_id = $1 and database_id = $2', [group, db])).rows[0].id as string

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade`)
  for (const r of await roles()) await dropRole(pool, r)
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
  owner = await signUp('owner', true)
  // 用 email 邀請、沒有公司帳號的外部人員。
  outsider = await signUp('outsider')
  for (const name of ['amy', 'ben', 'cat']) await login(name)
  await pool.query(`create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '薪資', fields: [{ name: '名稱', kind: 'text' }] })
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await app.close(); await pool.end() })

test('全公司只有一個，成員是用公司帳號登入、還在用的人，外部人員不算', async () => {
  whole = (await ok('POST', '/api/groups', { name: '', claim: EVERYONE })).id
  expect((await send('POST', '/api/groups', { name: '再一個', claim: EVERYONE })).body.error).toContain('只能有一個')
  const { groups } = await ok<PeopleGroups>('GET', '/api/groups')
  expect(groups).toMatchObject([{ name: EVERYONE_NAME, claim: EVERYONE, size: 3 }])
  expect((await ok<{ email: string }[]>('GET', `/api/groups/${whole}/people`)).map((p) => p.email)).toEqual(['amy@example.com', 'ben@example.com', 'cat@example.com'])
  // 成員跟著登入，不能自己加人。
  expect((await send('POST', `/api/groups/${whole}/people`, { emails: ['outsider@example.com'] })).status).toBe(409)
})

test('分享給全公司：每個人都看得到、只能看；收起來的表看不到；不能設成可以改', async () => {
  expect(await seen(cookies.amy!)).toBeNull()
  expect((await send('POST', url('groups'), { group: whole, access: 'edit', hidden: [] })).body.error).toContain('只能設成可以看')
  await ok('POST', url('groups'), { group: whole, access: 'view', hidden: ['薪資'] })
  for (const who of ['amy', 'ben', 'cat']) expect(await seen(cookies[who]!)).toEqual(['公告'])
  expect(await seen(outsider)).toBeNull()
  expect((await write(cookies.amy!)).status).toBe(403)
  expect((await send('PATCH', url('groups', await shareOf(whole)), { access: 'edit' })).body.error).toContain('只能設成可以看')
  // 之後才第一次登入的人也算。
  await login('dan')
  expect(await seen(cookies.dan!)).toEqual(['公告'])
  const { groups } = await ok<Members>('GET', url('members'))
  expect(groups).toMatchObject([{ name: EVERYONE_NAME, everyone: true, company: true, access: 'view' }])
})

test('另外在別的群組的人照那個群組：擋得住一個部門，也能讓一個部門修改', async () => {
  const blocked = (await ok('POST', '/api/groups', { name: '外包窗口' })).id, editors = (await ok('POST', '/api/groups', { name: '公告小組' })).id
  await ok('POST', `/api/groups/${blocked}/people`, { emails: ['ben@example.com'] })
  await ok('POST', `/api/groups/${editors}/people`, { emails: ['cat@example.com'] })
  await ok('POST', url('groups'), { group: blocked, access: 'view', hidden: ['公告', '薪資'] })
  await ok('POST', url('groups'), { group: editors, access: 'edit', hidden: ['薪資'] })
  expect(await seen(cookies.ben!)).toEqual([])
  expect((await write(cookies.cat!)).status).toBe(200)
  expect(await seen(cookies.amy!)).toEqual(['公告'])
  // 離開那個群組，就回到全公司的。
  await ok('DELETE', `/api/groups/${blocked}/people/${ids.ben}`)
  expect(await seen(cookies.ben!)).toEqual(['公告'])
})

test('移除過的人就算在全公司裡也看不到；帳號停用的人不算在內', async () => {
  await ok('DELETE', url('members', ids.amy!))
  expect(await seen(cookies.amy!)).toBeNull()
  await login('eve')
  expect(await seen(cookies.eve!)).toEqual(['公告'])
  await pool.query('update tabloom.users set active = false where id = $1', [ids.eve])
  expect((await ok<{ email: string }[]>('GET', `/api/groups/${whole}/people`)).map((p) => p.email)).not.toContain('eve@example.com')
  expect((await ok<PeopleGroups>('GET', '/api/groups')).groups.find((g) => g.claim === EVERYONE)!.size).toBe(4)
})

test('全公司不是部門：不能改成跟著某個部門', async () => {
  expect((await send('POST', '/api/org/follow', { group: whole, claim: '/業務部' })).body.error).toContain('全公司')
})

test('預設公開：新的空資料庫建立時就給全公司看；已經有表的不分享；沒勾就不分享', async () => {
  const fresh = async (schema: string, more: object) => ok<Database & { everyone?: string }>('POST', '/api/databases', { ...target, name: schema, schema, ...more })
  const shared = async (id: string) => (await pool.query(`select s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id and g.claim = '*' where s.database_id = $1`, [id])).rows
  await pool.query('drop schema if exists tabloom_everyone_new cascade; create schema tabloom_everyone_new')
  const made: string[] = []
  try {
    const a = await fresh('tabloom_everyone_new', { everyone: true }); made.push(a.id)
    expect(a.everyone).toBe('shared')
    expect(await shared(a.id)).toEqual([{ access: 'view' }])
    // 用公司帳號登入的人看得到這個資料庫；新建的表先是草稿，他看不到。
    await ok('POST', `/api/databases/${a.id}/tables`, { name: '準備中', fields: [{ name: '名稱', kind: 'text' }], draft: true })
    expect((await ok<Database[]>('GET', '/api/databases', undefined, cookies.amy)).some((d) => d.id === a.id)).toBe(true)
    expect((await ok<DatabaseContents>('GET', `/api/databases/${a.id}/tables`, undefined, cookies.amy)).tables).toEqual([])
    expect((await ok<Database[]>('GET', '/api/databases', undefined, outsider)).some((d) => d.id === a.id)).toBe(false)
    // 同一個地方已經有表了：先不分享，說出原因。
    const b = await fresh('tabloom_everyone_new', { everyone: true }); made.push(b.id)
    expect(b.everyone).toBe('tables')
    expect(await shared(b.id)).toEqual([])
    const c = await fresh(SCHEMA, {}); made.push(c.id)
    expect(c.everyone).toBeUndefined()
    expect(await shared(c.id)).toEqual([])
  } finally {
    for (const id of made) await ok('DELETE', `/api/databases/${id}`)
    await pool.query('drop schema if exists tabloom_everyone_new cascade')
  }
})
