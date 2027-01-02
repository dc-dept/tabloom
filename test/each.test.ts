import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Database, Members } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 分享給整個群組、每個人只看自己的：大家共用一個資料庫帳號，靠連線上說的是誰分開。人與內容都是編造的。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_each'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '活動', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
const MINE = { match: 'all', filters: [{ field: '本人', op: 'isMe' }] }

let tabloom: Awaited<ReturnType<typeof createApp>>, owner: string, amy: string, ben: string, db: string, share: string, role: string
const send = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) => {
  const res = await tabloom.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error], args.slice(0, 2).join(' ')).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const ALL = { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }
const names = async (who: string, table = '報名') => (await ok('POST', url('tables', table, 'query'), ALL, who)).rows.map((r: any) => r.values.姓名 ?? r.values.項目).toSorted()
const idOf = async (name: string) => (await pool.query(`select id::text from ${SCHEMA}."報名" where "姓名" = $1`, [name])).rows[0]?.id as string
const add = (values: object, who: string) => send('POST', url('tables', '報名', 'rows'), { values }, who)
const dropRoles = async () => { for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|dan|boss)_'`)).rows) await dropRole(pool, r.rolname) }

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await dropRoles()
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (name: string, admin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
  owner = await signUp('owner', true); amy = await signUp('amy'); ben = await signUp('ben')
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('tables'), { name: '報名', fields: [{ name: '姓名', kind: 'text' }, { name: '本人', kind: 'person' }] })
  await ok('POST', url('tables'), { name: '攜伴', fields: [{ name: '項目', kind: 'text' }, { name: '報名', kind: 'link', linkTable: '報名' }] })
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['amy@example.com', 'ben@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'edit' })
  for (const [name, who] of [['小安', 'amy'], ['小本', 'ben'], ['沒填', null]] as const) await ok('POST', url('tables', '報名', 'rows'), { values: { 姓名: name, 本人: who && `${who}@example.com` } })
  share = `group:${(await ok<Members>('GET', url('members'))).groups[0]!.id}`
  role = (await pool.query(`select username from tabloom.shares`)).rows[0].username
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await dropRoles(); await tabloom.app.close(); await pool.end() })

test('一次設好整個群組，每個人只看得到自己的；管理者看得到全部', async () => {
  expect(await names(amy)).toEqual(['小安', '小本', '沒填'])
  expect(await ok('POST', url('members', share, 'limits', '報名', 'preview'), MINE)).toEqual({ total: 3, visible: 2 })
  await ok('PUT', url('members', share, 'limits', '報名'), MINE)
  // 同時問，也不會看到對方的。
  const seen = await Promise.all(Array.from({ length: 20 }, (_, i) => names(i % 2 ? ben : amy)))
  seen.forEach((s, i) => expect(s).toEqual([i % 2 ? '小本' : '小安']))
  expect(await names(owner)).toEqual(['小安', '小本', '沒填'])
  // 下載也一樣。
  const csv = await send('POST', url('tables', '報名', 'export'), { match: 'all', filters: [], sorts: [], search: '', fields: ['姓名'], timeZone: 'Asia/Taipei' }, ben)
  expect(csv.body.trim().split('\r\n').slice(1)).toEqual(['小本'])
})

test('新增時自動填自己，不能填成別人，也改不到、刪不到別人的', async () => {
  await ok('POST', url('tables', '報名', 'rows'), { values: { 姓名: '小安的第二筆' } }, amy)
  expect((await pool.query(`select "本人" from ${SCHEMA}."報名" where "姓名" = '小安的第二筆'`)).rows).toEqual([{ 本人: 'amy@example.com' }])
  expect((await add({ 姓名: '冒名', 本人: 'ben@example.com' }, amy)).status).not.toBe(200)
  const hers = await idOf('小安的第二筆'), his = await idOf('小本')
  expect((await send('POST', url('tables', '報名', 'changes'), { remove: [his] }, amy)).status).not.toBe(200)
  expect((await send('POST', url('tables', '報名', 'changes'), { update: [{ id: his, values: { 姓名: '被改' } }] }, amy)).status).not.toBe(200)
  expect(await idOf('小本')).toBe(his)
  expect((await send('POST', url('tables', '報名', 'changes'), { update: [{ id: hers, values: { 本人: 'ben@example.com' } }] }, amy)).status).not.toBe(200)
  // 有他看不到的資料連著時，刪除與復原由管理者的連線代做，仍然認得出是他。
  await ok('PUT', url('members', share, 'limits', '攜伴'), { match: 'all', filters: [], hidden: true })
  await ok('POST', url('tables', '攜伴', 'rows'), { values: { 項目: '家人', 報名: hers } })
  expect((await send('POST', url('tables', '報名', 'changes'), { remove: [his] }, amy)).status).not.toBe(200)
  await ok('POST', url('tables', '報名', 'changes'), { remove: [hers] }, amy)
  expect(await names(amy)).toEqual(['小安'])
  await ok('POST', url('tables', '報名', 'changes'), { restore: (await ok<{ id: string }[]>('GET', url('tables', '報名', 'trash'), undefined, amy)).map((r) => r.id) }, amy)
  expect(await names(amy)).toEqual(['小安', '小安的第二筆'])
})

test('資料庫自己擋：沒有說是誰時一筆都看不到，說了也只有那個人的', async () => {
  const tx = await pool.connect()
  try {
    await tx.query(`begin; grant "${role}" to current_user with inherit false, set true; set local role "${role}"`)
    const count = async () => (await tx.query(`select count(*)::int as n from ${SCHEMA}."報名" where "姓名" in ('小本', '沒填')`)).rows[0].n
    expect(await count()).toBe(0)
    await tx.query(`set local tabloom.me = ''`)
    expect(await count()).toBe(0)
    await tx.query(`set local tabloom.me = 'BEN@example.com'`)
    expect(await count()).toBe(1)
  } finally { await tx.query('rollback'); tx.release() }
})

test('留言挑得到的人，一個一個看他看不看得到這一筆', async () => {
  const people = async (name: string) => (await ok<{ email: string }[] | { people: { email: string }[] }>('GET', url('tables', '報名', 'rows', await idOf(name), 'readers')))
  expect(JSON.stringify(await people('小本'))).toContain('ben@')
  expect(JSON.stringify(await people('小本'))).not.toContain('amy@')
})

test('同時在另一個限制比較多的群組：仍然照「只看自己的」那一組，不會因此看到別人的', async () => {
  const { id } = await ok('POST', '/api/groups', { name: '活動組' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['ben@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'edit', hidden: ['攜伴'] })
  try { expect(await names(ben)).toEqual(['小本']) } finally {
    const { rows: [s] } = await pool.query('select id::text from tabloom.shares where group_id = $1', [id])
    await ok('DELETE', url('groups', s.id))
    await ok('DELETE', `/api/groups/${id}`)
  }
  expect(await names(ben)).toEqual(['小本'])
})

test('改回每個人都看得到全部，馬上就看得到', async () => {
  await ok('PUT', url('members', share, 'limits', '報名'), { match: 'all', filters: [] })
  expect(await names(ben)).toContain('小安')
})
