import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Database, Here, Other } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 誰在哪一格：只有看得到那一格的人才知道。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_presence'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}, at: Record<string, string> = {}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, who = 'owner') {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who] } })
  return { status: res.statusCode, body: JSON.parse(res.body) }
}
async function ok(...args: Parameters<typeof send>) {
  const { status, body } = await send(...args)
  expect([status, status === 200 ? '' : body.error]).toEqual([200, ''])
  return body
}
const here = (who: string, where: Partial<Here> = {}): Promise<{ data: string; shape: string; others: Other[] }> =>
  ok('POST', url('fresh'), { tables: ['訂單'], here: { tab: 'a', table: '訂單', ...where } }, who)
const seenBy = async (who: string, where?: Partial<Here>) => (await here(who, where)).others
const email = (who: string) => `${who}@example.com`

const drop = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(ann|bob|low|hid|group)_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  const tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = tabloom.app
  for (const who of ['owner', 'ann', 'bob', 'low', 'hid', 'out']) {
    await tabloom.auth.acceptInvite(await tabloom.auth.invite(email(who), who === 'owner'), 'correct horse battery')
    const { rows: [u] } = await pool.query('select id::text from tabloom.users where email = $1', [email(who)])
    ids[who] = u.id
    cookie[who] = `tabloom_session=${(await tabloom.auth.startSession(u.id)).token}`
  }
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }) as Database).id
  await ok('POST', url('tables'), { name: '訂單', fields: [{ name: '名稱', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '金額', kind: 'number' }, { name: '成本', kind: 'number' }] })
  for (const [名稱, 部門] of [['A', '業務'], ['B', '研發']]) at[名稱!] = (await ok('POST', url('tables', '訂單', 'rows'), { values: { 名稱, 部門, 金額: '1', 成本: '1' } })).id
  for (const who of ['ann', 'bob', 'low', 'hid']) await ok('POST', url('members'), { email: email(who), access: 'edit' })
  await ok('PUT', url('members', ids.low!, 'limits', '訂單'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  await ok('PUT', url('members', ids.hid!, 'limits', '訂單'), { match: 'all', filters: [], columns: { 金額: 'mask', 成本: 'hide' } })
}, 60_000)
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await app.close(); await drop(); await pool.end() })

test('看得到同事在哪一格、是不是正在編輯；換了地方就跟著換，離開就不見', async () => {
  expect(await seenBy('ann')).toEqual([])
  await here('bob', { row: at.A, field: '名稱' })
  expect(await seenBy('ann')).toEqual([{ who: email('bob'), row: at.A, field: '名稱' }])
  await here('bob', { row: at.B, field: '金額', editing: true })
  expect(await seenBy('ann')).toEqual([{ who: email('bob'), row: at.B, field: '金額', editing: true }])
  // 自己的另一個分頁不算同事。
  expect(await seenBy('bob', { tab: 'b' })).toEqual([{ who: email('ann') }])
  await here('bob', { tab: 'b', table: undefined })
  await here('bob', { table: undefined })
  expect(await seenBy('ann')).toEqual([])
  await here('ann', { table: undefined })
})

test('離開以後，路上晚到的舊消息不會又把他加回來', async () => {
  await here('bob', { tab: 'late', turn: 1 })
  expect(await seenBy('ann')).toEqual([{ who: email('bob') }])
  await here('bob', { tab: 'late', turn: 3, table: undefined })
  await here('bob', { tab: 'late', turn: 2, row: at.A, field: '名稱', editing: true })
  expect(await seenBy('ann')).toEqual([])
  await here('bob', { tab: 'late', turn: 4 })
  expect(await seenBy('ann')).toEqual([{ who: email('bob') }])
  await here('bob', { tab: 'late', turn: 5, table: undefined })
  await here('ann', { table: undefined })
})

test('看不到的那一筆、那一欄，只說他也在看這張表', async () => {
  const who = email('bob')
  await here('bob', { row: at.A, field: '名稱', editing: true })
  for (const reader of ['ann', 'low', 'hid']) expect(await seenBy(reader, { tab: reader })).toContainEqual({ who, row: at.A, field: '名稱', editing: true })
  await here('bob', { row: at.B, field: '名稱', editing: true })
  expect(await seenBy('low')).toContainEqual({ who })
  expect(JSON.stringify(await seenBy('low'))).not.toContain(`"row":"${at.B}"`)
  for (const field of ['金額', '成本']) {
    await here('bob', { row: at.A, field, editing: true })
    expect(await seenBy('hid')).toContainEqual({ who })
    expect(JSON.stringify(await seenBy('hid'))).not.toContain(field)
    expect(await seenBy('low')).toContainEqual({ who, row: at.A, field, editing: true })
  }
  // 送來亂寫的編號，也不影響別人。
  await here('bob', { row: `x'"`, field: '名稱' })
  expect(await seenBy('low')).toContainEqual({ who })
})

test('改了權限馬上算數；不是成員的人問不到', async () => {
  const who = email('bob')
  await here('bob', { row: at.A, field: '名稱' })
  expect(await seenBy('ann')).toContainEqual({ who, row: at.A, field: '名稱' })
  await ok('PUT', url('members', ids.ann!, 'limits', '訂單'), { match: 'all', filters: [], columns: { 名稱: 'hide' } })
  expect(await seenBy('ann')).toContainEqual({ who })
  await ok('PUT', url('members', ids.ann!, 'limits', '訂單'), { match: 'all', filters: [], hidden: true })
  expect(await seenBy('ann')).toEqual([])
  const { status } = await send('POST', url('fresh'), { tables: ['訂單'], here: { tab: 'a', table: '訂單' } }, 'out')
  expect(status).toBe(404)
  // 看不到這張表的人說自己在這裡，也只是一個名字。
  expect((await seenBy('bob')).filter((o) => o.row)).toEqual([])
})

test('透過群組使用的人也看得到同事在哪；群組的限制一改、換了人，馬上算數', async () => {
  const who = email('bob')
  const { id: group } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${group}/people`, { emails: [email('out')] })
  await ok('POST', url('groups'), { group, access: 'view' })
  const { rows: [{ id: share }] } = await pool.query('select id::text from tabloom.shares where group_id = $1', [group])
  await here('bob', { row: at.B, field: '名稱' })
  expect(await seenBy('out')).toContainEqual({ who, row: at.B, field: '名稱' })
  await here('out', { row: at.A, field: '名稱' })
  expect(await seenBy('bob', { row: at.B, field: '名稱' })).toContainEqual({ who: email('out'), row: at.A, field: '名稱' })
  await ok('PUT', url('members', `group:${share}`, 'limits', '訂單'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  expect(await seenBy('out')).toContainEqual({ who })
  await ok('DELETE', `/api/groups/${group}/people/${ids.out}`)
  expect((await send('POST', url('fresh'), { tables: ['訂單'], here: { tab: 'a', table: '訂單' } }, 'out')).status).toBe(404)
})

test('同事一存好，下一次問就知道改過了', async () => {
  const rename = (名稱: string) => ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.A, values: { 名稱 } }] })
  // 前面剛改過權限，先讓記號更新。
  await rename('A1')
  const before = await here('bob')
  await rename('A2')
  const after = await here('bob')
  expect([after.data === before.data, after.shape === before.shape]).toEqual([false, true])
})
