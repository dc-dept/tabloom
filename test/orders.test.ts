import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { MyOrder, Orders } from '../shared/database/registry.ts'
import type { Database } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { UserError } from '../server/errors.ts'
import { SharedDatabase, type Made, type Provisioner } from '../server/database/provision.ts'

// 一般人申請 → 系統管理員核准 → 在共用的 database 開一個 schema 交給申請的人。開的帳號不是超級使用者，和正式站一樣。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const MAKER = 'orders_maker'
const makerUrl = (password = 'maker') => { const u = new URL(TEST_URL); u.username = MAKER; u.password = password; u.search = '?sslmode=disable'; return u.href }
const hostname = new URL(TEST_URL).hostname

type App = Awaited<ReturnType<typeof createApp>>
let auto: App, manual: App, own: App
let boss: string, staff: string, other: string
/** 換掉來模擬建立失敗；平常用真的。 */
let broken: Error | null = null
const cluster = new SharedDatabase(makerUrl())
const made: Made[] = []
const provisioner: Provisioner = {
  async create(order) { if (broken) throw broken; const m = await cluster.create(order); made.push(m); return m },
  discard: (p) => cluster.discard(p),
}

const send = async (app: App, who: string, method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH', url: string, payload?: object) => {
  const res = await app.app.inject({ method, url: encodeURI(`/api${url}`), payload, headers: { host: 'localhost:3000', cookie: who } })
  return { status: res.statusCode, text: res.body }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[2]} ${args[3]}`).toEqual([200, ''])
  return JSON.parse(text)
}
const refused = async (status: number, message: RegExp, ...args: Parameters<typeof send>) => {
  const res = await send(...args)
  expect(res.text).toMatch(message)
  expect(res.status).toBe(status)
}
const noteOf = async (schema: string) => (await pool.query(`select obj_description(oid, 'pg_namespace') as note from pg_namespace where nspname = $1`, [schema])).rows[0]?.note
const waiting = async () => (await ok<Orders>(auto, boss, 'GET', '/orders')).orders
const apply = (name: string, who = staff, purpose = '記錄設備借用') => ok(auto, who, 'POST', '/orders', { dept: '總務部', name, purpose, secrecy: 'internal' })
const clear = async () => {
  for (const { nspname } of (await pool.query(`select nspname from pg_namespace where nspname ~ '^ws_'`)).rows) await pool.query(`drop schema "${nspname}" cascade`)
  await pool.query('drop database if exists orders_hand with (force)')
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^(ws_|tabloom_ofriend_)' or rolname in ('orders_reader', 'orders_full', '${MAKER}') order by rolname = '${MAKER}'`)).rows) await pool.query(`drop owned by "${rolname}" cascade; drop role "${rolname}"`)
}
const regions = async () => (await pool.query(`select (select count(*)::int from pg_namespace where nspname ~ '^ws_') as schemas, (select count(*)::int from pg_roles where rolname ~ '^ws_') as roles`)).rows[0]

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await clear()
  await pool.query(`create role ${MAKER} login createrole password 'maker'; grant create on database "${new URL(TEST_URL).pathname.slice(1)}" to ${MAKER}`)
  const options = { pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }
  own = await createApp(options)
  auto = await createApp({ ...options, ordering: true, provisioner })
  manual = await createApp({ ...options, ordering: true })
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await auto.auth.acceptInvite(await auto.auth.invite(email, admin), 'correct horse battery')).token}`
  boss = await signUp('oboss@example.com', true)
  staff = await signUp('ostaff@example.com')
  other = await signUp('ofriend@example.com')
}, 60_000)
afterAll(async () => { for (const a of [auto, manual, own]) await a.app.close(); await clear(); await pool.end() })

test('沒有開啟時照舊，自己就能加入，也不用申請', async () => {
  expect(await ok(own, staff, 'GET', '/me')).toMatchObject({ ordering: false })
  await refused(409, /不用申請/, own, staff, 'POST', '/orders', { dept: '總務部', name: '設備', purpose: '試', secrecy: null })
})

test('開啟之後，一般人不能自己填連線，也看不到別人的申請', async () => {
  expect(await ok(auto, staff, 'GET', '/me')).toMatchObject({ ordering: true })
  await refused(403, /由系統管理員配發/, auto, staff, 'POST', '/databases', { name: 'x', host: 'localhost', port: 5432, database: 'x', schema: 'public', ssl: 'disable', username: 'x', password: 'x' })
  await apply('gear')
  const [order] = await waiting()
  for (const [method, url, body] of [['GET', '/orders'], ['POST', `/orders/${order!.id}/approve`, {}], ['POST', `/orders/${order!.id}/refuse`, { reply: '' }]] as const) await refused(403, /只有管理員/, auto, staff, method, url, body)
  expect(await ok(auto, other, 'GET', '/orders/mine')).toEqual([])
  await refused(409, /處理過/, auto, other, 'DELETE', `/orders/${order!.id}`)
})

test('同一個業務再送一次是修改；沒寫用途不收；一次最多等五件', async () => {
  await apply('GEAR', staff, '記錄設備借用與保養')
  expect(await waiting()).toMatchObject([{ dept: '總務部', name: 'gear', purpose: '記錄設備借用與保養', email: 'ostaff@example.com', owns: [], alike: [] }])
  await refused(400, /用來做什麼/, auto, staff, 'POST', '/orders', { dept: '總務部', name: '採購', purpose: '  ', secrecy: null })
  await refused(400, /哪個部門/, auto, staff, 'POST', '/orders', { dept: ' ', name: '採購', purpose: '試', secrecy: null })
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => send(auto, other, 'POST', '/orders', { dept: '總務部', name: `業務${n}`, purpose: '試', secrecy: null })))
  const mine = await ok<MyOrder[]>(auto, other, 'GET', '/orders/mine')
  expect(mine).toHaveLength(5)
  await refused(429, /5 件/, auto, other, 'POST', '/orders', { dept: '總務部', name: '再一件', purpose: '試', secrecy: null })
  for (const o of mine) await ok(auto, other, 'DELETE', `/orders/${o.id}`)
})

test('核准後建立資料庫交給申請的人，兩位管理員同時按也只建立一個', async () => {
  const [order] = await waiting()
  // 預設公開：申請時寫的是公司內部可以看，核准後一開始就分享給全公司（只能看）。
  await pool.query(`insert into tabloom.groups (name, claim) values ('全公司', '*')`)
  const both = await Promise.all([1, 2].map(() => send(auto, boss, 'POST', `/orders/${order!.id}/approve`, {})))
  expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
  expect(made).toHaveLength(1)
  const [d] = await ok<Database[]>(auto, staff, 'GET', '/databases')
  expect((await pool.query(`select s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id and g.claim = '*' where s.database_id = $1`, [d!.id])).rows).toEqual([{ access: 'view' }])
  expect(d).toMatchObject({ name: 'gear', owner: true, given: true, schema: made[0]!.target.schema })
  // 名稱只有編號，部門與用途記在 tabloom；用別的工具看時有說明可以對照。
  expect(d!.schema).toMatch(/^ws_\d{4}$/)
  expect(await noteOf(d!.schema)).toBe('gear')
  expect(await ok(auto, staff, 'GET', '/orders/mine')).toEqual([])
  expect(await waiting()).toEqual([])
  expect(await ok(auto, staff, 'GET', `/databases/${d!.id}/about`)).toMatchObject({ dept: '總務部', purpose: '記錄設備借用與保養', secrecy: 'internal', manager: 'ostaff@example.com' })
  // 核准的人不是成員，一樣看不到內容；決定留在紀錄裡。
  expect(await ok(auto, boss, 'GET', '/databases')).toEqual([])
  const registry = await ok(auto, boss, 'GET', '/registry')
  expect(registry.databases).toMatchObject([{ name: 'gear', dept: '總務部', region: d!.schema, manager: 'ostaff@example.com' }])
  expect(registry.events[0]).toMatchObject({ action: 'give', name: 'gear', who: 'oboss@example.com', note: '給 ostaff@example.com' })
  // 密碼不會送到畫面。
  expect((await send(auto, staff, 'GET', '/databases')).text).not.toContain(made[0]!.credentials.password)
  // 建表、替同事開帳號、同事讀得到，都做得到。
  const at = `/databases/${d!.id}`
  await ok(auto, staff, 'POST', `${at}/tables`, { name: '設備', fields: [{ name: '品名', kind: 'text' }] })
  await ok(auto, staff, 'POST', `${at}/tables/設備/rows`, { values: { 品名: '投影機' } })
  await ok(auto, staff, 'POST', `${at}/members`, { email: 'ofriend@example.com', access: 'view' })
  expect((await ok(auto, other, 'GET', `${at}/tables`)).tables.map((t: { name: string }) => t.name)).toEqual(['設備'])
  // 密碼只有 tabloom 知道，移除連線就再也打不開。
  await refused(409, /停用/, auto, staff, 'DELETE', at)
  await ok(auto, other, 'DELETE', at)
})

test('改名、換部門都不動 schema', async () => {
  const { schema } = made[0]!.target, [d] = await ok<Database[]>(auto, staff, 'GET', '/databases'), at = `/databases/${d!.id}`
  await ok(auto, staff, 'PATCH', at, { name: "設備's 借用" })
  await ok(auto, staff, 'PUT', `${at}/about`, { dept: '行政處', purpose: '記錄設備借用與保養', secrecy: 'internal', keep: 'none', keepUntil: null, deputy: null })
  expect((await ok(auto, boss, 'GET', '/registry')).databases).toMatchObject([{ name: "設備's 借用", dept: '行政處', region: schema }])
  expect(await noteOf(schema)).toBe("設備's 借用")
  await ok(auto, staff, 'PATCH', at, { name: 'gear' })
})

test('各區互相看不到內容，負責人也不能替自己多開權限；開區的帳號讀不到內容', async () => {
  await apply('second', other)
  await ok(auto, boss, 'POST', `/orders/${(await waiting())[0]!.id}/approve`, {})
  const [first, second] = made.map((m) => m.target.schema)
  const { rows: [r] } = await pool.query(
    `select has_schema_privilege($2, $1, 'usage') as other, has_table_privilege($2, format('%I.%I', $1::text, '設備'), 'select') as rows, has_database_privilege($2, current_database(), 'create') as more,
            pg_has_role($3, $1, 'usage') as reads, pg_has_role($3, $1, 'set') as becomes, (select rolsuper or rolcreatedb from pg_roles where rolname = $1) as strong`, [first, second, MAKER])
  expect(r).toEqual({ other: false, rows: false, more: false, reads: false, becomes: false, strong: false })
  const url = new URL(TEST_URL); url.username = second!; url.password = made[1]!.credentials.password
  const client = new pg.Client({ connectionString: url.href })
  await client.connect()
  try {
    await expect(client.query(`select * from "${first}"."設備"`)).rejects.toThrow(/permission denied/)
    await expect(client.query(`grant "${first}" to current_user`)).rejects.toThrow(/permission denied/)
    await expect(client.query('select * from tabloom.members')).rejects.toThrow(/permission denied/)
  } finally { await client.end() }
})

test('編號已經有人用時換一個；裡面有東西或不是這裡開的，不會收回', async () => {
  const again = await cluster.create({ id: made[0]!.target.schema.replace(/\D/g, ''), name: "it's" })
  expect(again.target.schema).toMatch(/^ws_\d{4}_[0-9a-f]{6}$/)
  await expect(cluster.discard({ ...made[0]!.target, username: made[0]!.credentials.username })).rejects.toThrow()
  await cluster.discard({ ...again.target, host: 'elsewhere', username: again.credentials.username })
  await cluster.discard({ ...again.target, schema: 'public', username: 'public' })
  expect(await regions()).toEqual({ schemas: 3, roles: 3 })
  await cluster.discard({ ...again.target, username: again.credentials.username })
  expect(await regions()).toEqual({ schemas: 2, roles: 2 })
})

test('刪除全部資料之後，空的那一區與帳號一起收回', async () => {
  const d = (await ok<Database[]>(auto, other, 'GET', '/databases')).find((x) => x.name === 'second')!, at = `/databases/${d.id}`
  await ok(auto, other, 'POST', `${at}/tables`, { name: '用不到', fields: [{ name: '品名', kind: 'text' }] })
  await ok(auto, other, 'POST', `${at}/members`, { email: 'ostaff@example.com', access: 'edit' })
  await ok(auto, other, 'PUT', `${at}/about`, { dept: '總務部', purpose: '試', secrecy: null, keep: 'none', keepUntil: null, deputy: null })
  const later = () => pool.query(`update tabloom.databases set state_at = now() - interval '200 days', kept_at = now() - interval '200 days' where id = $1`, [d.id])
  await ok(auto, other, 'PUT', `${at}/state`, { state: 'readonly', note: '' })
  await later()
  await ok(auto, other, 'PUT', `${at}/state`, { state: 'archived', note: '' })
  await later()
  await ok(auto, other, 'DELETE', `${at}/data`, { name: 'second', tables: ['用不到'] })
  expect(await regions()).toEqual({ schemas: 1, roles: 1 })
})

test('名稱相近的先告訴管理員；不核准時說明原因，可以再申請', async () => {
  await apply('gear 二組', other)
  const [order] = await waiting()
  expect(order!.alike).toEqual([{ name: 'gear', manager: 'ostaff@example.com' }])
  await ok(auto, boss, 'POST', `/orders/${order!.id}/refuse`, { reply: '已經有了，請找 ostaff' })
  await refused(409, /處理過/, auto, boss, 'POST', `/orders/${order!.id}/approve`, {})
  expect(await ok(auto, other, 'GET', '/orders/mine')).toMatchObject([{ state: 'refused', reply: '已經有了，請找 ostaff' }])
  await ok(auto, other, 'DELETE', `/orders/${order!.id}`)
  expect(await ok(auto, other, 'GET', '/orders/mine')).toEqual([])
})

test('建立失敗時申請還在，做到一半的會收回', async () => {
  await apply('half', other)
  const [order] = await waiting(), approve = () => send(auto, boss, 'POST', `/orders/${order!.id}/approve`, {})
  broken = new UserError('資料庫服務沒有回應。', 503)
  expect(await approve()).toMatchObject({ status: 503, text: expect.stringContaining('資料庫服務沒有回應') })
  broken = null
  // 建好了，但加入不了 tabloom：連帳號一起收回。
  await pool.query(`alter table tabloom.databases add constraint no_half check (name <> 'half')`)
  expect((await approve()).status).toBeGreaterThanOrEqual(400)
  await pool.query('alter table tabloom.databases drop constraint no_half')
  expect(await regions()).toEqual({ schemas: 1, roles: 1 })
  // 帳號的權限不夠：說得出要找誰開什麼。
  const db = new URL(TEST_URL).pathname.slice(1)
  await pool.query(`revoke create on database "${db}" from ${MAKER}`)
  expect(await approve()).toMatchObject({ status: 409, text: expect.stringContaining('CREATE）') })
  await pool.query(`grant create on database "${db}" to ${MAKER}`)
  expect(await regions()).toEqual({ schemas: 1, roles: 1 })
  expect(await waiting()).toHaveLength(1)
  await expect(new SharedDatabase(makerUrl('wrong')).create({ id: '9', name: 'half' })).rejects.toThrow(/沒有配發。資料庫拒絕登入/)
})

test('沒有設定由誰建立時，管理員填連線；只能讀的帳號不收', async () => {
  const [order] = await waiting(), url = `/orders/${order!.id}/approve`
  await pool.query(`create role orders_reader login password 'r'; create role orders_full login createrole password 'f'`)
  await pool.query('create database orders_hand owner orders_full')
  const connection = { host: hostname, port: Number(new URL(TEST_URL).port || 5432), database: 'orders_hand', schema: 'public', ssl: 'disable', username: 'orders_reader', password: 'r' }
  expect(await ok(manual, boss, 'GET', '/orders')).toMatchObject({ auto: false })
  await refused(400, /填寫/, manual, boss, 'POST', url, {})
  await refused(409, /不能在「public」建立表格/, manual, boss, 'POST', url, { connection })
  await pool.query('alter role orders_full nocreaterole')
  await refused(409, /CREATEROLE/, manual, boss, 'POST', url, { connection: { ...connection, username: 'orders_full', password: 'f' } })
  await pool.query('alter role orders_full createrole')
  await ok(manual, boss, 'POST', url, { connection: { ...connection, username: 'orders_full', password: 'f' } })
  expect((await ok<Database[]>(manual, other, 'GET', '/databases')).find((d) => d.name === 'half')).toMatchObject({ owner: true, given: true })
})
