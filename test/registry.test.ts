import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { About, Registry } from '../shared/database/registry.ts'
import type { Database, DatabaseContents, View } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { questionOf, speedOf } from '../server/database/registry.ts'
import { dropRole } from '../server/access/roles.ts'
import { POLICY } from '../shared/database/registry.ts'

// 使用中 → 停用 → 封存 → 刪除，以及只有系統管理員看得到的平台總覽。內容一律含有「密」，總覽裡不能出現。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_registry'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, member: string, admin: string, viewer: string, stranger: string, db: string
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
const move = (state: string, note = '', objections = 0) => ok('PUT', at('/state'), { state, note, objections })
const about = (who = owner) => ok<About>('GET', at('/about'), undefined, who)
const registry = async () => ok<Registry>('GET', '/api/registry', undefined, admin)
const row = async () => (await registry()).databases.find((d) => d.id === db)!
/** 把時間往回撥，不必真的等。 */
const ago = (column: string, days: number) => pool.query(`update tabloom.databases set ${column} = now() - make_interval(days => $2) where id = $1`, [db, days])
const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade; drop schema if exists ${SCHEMA}_2 cascade`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(rowner|rmember|rviewer|app|key)_'`)).rows) await dropRole(pool, r.rolname).catch(() => {})
}
const INFO = { dept: '品保部', purpose: '記錄測試結果', secrecy: 'internal', keep: 'none', keepUntil: null, deputy: null }

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (email: string, isAdmin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, isAdmin), 'correct horse battery')).token}`
  owner = await signUp('rowner@example.com')
  member = await signUp('rmember@example.com')
  viewer = await signUp('rviewer@example.com')
  admin = await signUp('radmin@example.com', true)
  stranger = await signUp('rstranger@example.com')
  await pool.query(`create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試紀錄', ...target })).id
  await ok('POST', at('/members'), { email: 'rmember@example.com', access: 'edit' })
  await ok('POST', at('/members'), { email: 'rviewer@example.com', access: 'view' })
  await ok('POST', at('/tables'), { name: '密表', fields: [{ name: '密欄', kind: 'text' }] })
  await ok('POST', at('/tables/密表/rows'), { values: { 密欄: '密內容' } })
}, 60_000)
afterAll(async () => { await drop(); await tabloom.app.close(); await pool.end() })

test('負責人填寫資料，成員看得到由誰負責，其他人什麼都看不到', async () => {
  const id = (await about()).owner!.people.find((p) => p.email === 'rmember@example.com')!.id
  await refused(403, /只有負責人/, 'PUT', at('/about'), INFO, member)
  await refused(400, /哪一天/, 'PUT', at('/about'), { ...INFO, keep: 'until' })
  const mine = (await pool.query(`select owner_id::text as id from tabloom.databases where id = $1`, [db])).rows[0].id
  await refused(400, /另一位/, 'PUT', at('/about'), { ...INFO, deputy: mine })
  const outsider = (await pool.query(`select id::text from tabloom.users where email = 'rstranger@example.com'`)).rows[0].id
  await refused(409, /成員/, 'PUT', at('/about'), { ...INFO, deputy: outsider })
  await ok('PUT', at('/about'), { ...INFO, keep: 'until', keepUntil: '2030-12-31', deputy: id })
  const seen = await about(viewer)
  expect(seen).toMatchObject({ manager: 'rowner@example.com', deputyEmail: 'rmember@example.com', purpose: '記錄測試結果', keepUntil: '2030-12-31', state: 'active', can: { edit: false, keep: false } })
  expect(seen.owner).toBeUndefined()
  expect((await about(member)).can).toEqual({ edit: false, keep: true, take: false })
  for (const path of ['/about', '/data']) await refused(404, /不是它的成員/, 'GET', at(path), undefined, stranger)
  // 系統管理員不是成員，一樣打不開。
  await refused(404, /不是它的成員/, 'GET', at('/about'), undefined, admin)
  await refused(404, /不是它的成員/, 'GET', at('/tables'), undefined, admin)
})

test('平台總覽只有系統管理員看得到，而且看不到表格名稱與內容', async () => {
  for (const who of [owner, member, stranger]) for (const [method, url, body] of [['GET', '/api/registry'], ['POST', '/api/registry/check'], ['PUT', '/api/registry/policy', POLICY], ['POST', '/api/registry/drill', { note: '' }]] as const) {
    expect((await send(method, url, body, who)).status, url).toBe(403)
  }
  await ok('POST', at('/tables/密表/export'), { match: 'all', filters: [], sorts: [], search: '', hidden: [] }).catch(() => {})
  await pool.query(`analyze ${SCHEMA}."密表"`)
  await ok('POST', '/api/registry/check', undefined, admin)
  const { text } = await send('GET', '/api/registry', undefined, admin)
  expect(text.replaceAll('機密等級', '')).not.toContain('密')
  const all = JSON.parse(text) as Registry, d = all.databases[0]!
  expect(d).toMatchObject({ name: '測試紀錄', manager: 'rowner@example.com', deputy: 'rmember@example.com', state: 'active', tables: 1, rows: 1, members: 3, question: null })
  expect(d.size).toBeGreaterThan(0)
  expect(d.usedAt).toBeTruthy()
  expect(d.changedAt).toBeTruthy()
  expect(d.weekly).toBeNull()
  expect(all.servers[0]!.max).toBeGreaterThan(0)
  expect(all.health.speeds.find((s) => s.kind === 'write')!.n).toBeGreaterThan(0)
  expect(all.events.map((e) => e.action)).toEqual(expect.arrayContaining(['add', 'about']))
  // 圖片與附件存在 tabloom 裡，另外算。
  expect(d.stored).toBe(0)
  await pool.query(`insert into tabloom.files (database_id, hash, data) values ($1, 'x', $2)`, [db, Buffer.alloc(5000)])
  await pool.query(`insert into tabloom.images (database_id, hash, data, thumb) values ($1, 'x', $2, $3)`, [db, Buffer.alloc(3000), Buffer.alloc(200)])
  expect((await row()).stored).toBe(8200)
  expect((await about()).owner!.stored).toBe(8200)
  // 負責人自己看得到哪張表最大。
  expect((await about()).owner!.largest[0]!.name).toBe('密表')
})

test('連不上時說得出原因，恢復後就不再提醒', async () => {
  const { rows: [was] } = await pool.query('select port from tabloom.databases where id = $1', [db])
  // 換掉設定裡的連接埠，並重新開一個 tabloom，才不會沿用已經開好的連線。
  await pool.query('update tabloom.databases set port = 1 where id = $1', [db])
  const second = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  try {
    await second.registrar.check()
    expect((await row()).risks.find((r) => r.code === 'down')!.text).toMatch(/連/)
  } finally { await pool.query('update tabloom.databases set port = $2 where id = $1', [db, was.port]); await second.app.close() }
  await tabloom.registrar.check()
  expect((await row()).risks.map((r) => r.code)).not.toContain('down')
})

test('不經過 tabloom 的寫入會被發現；自己人用 tabloom 改的不算', async () => {
  const settle = () => pool.query('select pg_stat_force_next_flush()').catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1200)))
  await ok('POST', at('/tables/密表/rows'), { values: { 密欄: '密二' } })
  await settle()
  await tabloom.registrar.check()
  expect((await about()).owner!.outsideAt).toBeNull()
  await tabloom.registrar.flush()
  await ago('used_at', 1)
  const other = new pg.Client({ connectionString: TEST_URL })
  await other.connect()
  await other.query(`insert into ${SCHEMA}."密表" ("密欄") values ('密外')`)
  await other.end()
  await settle()
  // 前一次檢查的時間要在最近一次有人使用之後。
  await tabloom.registrar.check()
  const d = await row()
  expect(d.risks.map((r) => r.code)).toContain('outside')
  await pool.query('update tabloom.databases set outside_at = null where id = $1', [db])
})

test('太久沒人用時只問負責人與代理人，確認後不再問，也不會自己停用', async () => {
  await tabloom.registrar.flush()
  await ago('used_at', 200); await ago('kept_at', 200)
  const ask = (who: string) => ok<{ question: string }[]>('GET', '/api/questions', undefined, who)
  expect((await ask(owner)).map((q) => q.question)).toEqual(['idle'])
  expect((await ask(member)).map((q) => q.question)).toEqual(['idle'])
  expect(await ask(viewer)).toEqual([])
  expect((await row()).state).toBe('active')
  await refused(403, /負責人或代理人/, 'POST', at('/kept'), undefined, viewer)
  await ok('POST', at('/kept'), undefined, member)
  expect(await ask(owner)).toEqual([])
})

test('代理人與成員離開之後，看不到也擋不住這個資料庫的事', async () => {
  const id = async (email: string) => (await pool.query('select id::text from tabloom.users where email = $1', [email])).rows[0].id
  await tabloom.registrar.flush()
  await ago('used_at', 200); await ago('kept_at', 200)
  await pool.query('update tabloom.users set active = false where email = $1', ['rmember@example.com'])
  expect((await row()).risks.map((r) => r.code)).toContain('noDeputy')
  await pool.query('update tabloom.users set active = true where email = $1', ['rmember@example.com'])
  await ok('DELETE', at(`/members/${await id('rmember@example.com')}`))
  expect(await ok('GET', '/api/questions', undefined, member)).toEqual([])
  await ok('POST', at('/members'), { email: 'rmember@example.com', access: 'edit' })
  await ok('POST', at('/kept'))

  await move('readonly')
  await ok('PUT', at('/objection'), { note: '還要用' }, viewer)
  await ok('DELETE', at(`/members/${await id('rviewer@example.com')}`))
  expect((await about()).owner!.objections).toEqual([])
  await ok('POST', at('/members'), { email: 'rviewer@example.com', access: 'view' })
  await move('active')
})

test('用自己帳號的成員直接連線時擋不住，負責人看得到是誰', async () => {
  const role = 'tabloom_rmember_own'
  await dropRole(pool, role).catch(() => {})
  await pool.query(`create role ${role} login password 'own'; grant usage on schema ${SCHEMA} to ${role}`)
  await ok('POST', at('/members'), { email: 'rstranger@example.com' })
  expect((await about()).owner!.own).toEqual([])
  await ok('PUT', at('/credentials'), { username: role, password: 'own' }, stranger)
  expect((await about()).owner!.own).toEqual(['rstranger@example.com'])
  await ok('DELETE', at(`/members/${(await pool.query(`select id::text from tabloom.users where email = 'rstranger@example.com'`)).rows[0].id}`))
  await dropRole(pool, role)
})

test('同時停用與新增帳號時，不會留下還能寫入的帳號', async () => {
  for (let i = 0; i < 6; i++) {
    const adding = new Promise((r) => setTimeout(r, i * 3)).then(() => send('POST', at('/accounts'), { name: `同時${i}`, access: 'edit' }))
    await new Promise((r) => setTimeout(r, i * 5))
    await move('readonly')
    const added = await adding
    expect([200, 409]).toContain(added.status)
    if (added.status === 200) {
      const { username, password } = JSON.parse(added.text).connection
      const c = new pg.Client({ host: hostname, port: Number(port), database: pathname.slice(1), user: username, password })
      await c.connect()
      await expect(c.query(`insert into ${SCHEMA}."密表" ("密欄") values ('x')`)).rejects.toThrow(/permission denied/)
      await c.end()
    }
    await move('active')
  }
  for (const a of (await ok('GET', at('/accounts'))).accounts) await ok('DELETE', at(`/accounts/${a.id}`))
})

test('停用中也能換人負責；代理人接手後不再是代理人', async () => {
  const id = async (email: string) => (await pool.query('select id::text from tabloom.users where email = $1', [email])).rows[0].id
  const next = await id('rmember@example.com'), me = await id('rowner@example.com')
  expect((await about()).deputy).toBe(next)
  await move('readonly')
  expect(await ok('PUT', at('/owner'), { user: next })).toEqual({ kept: true, leftover: [] })
  expect(await about(member)).toMatchObject({ manager: 'rmember@example.com', deputy: null, state: 'readonly', can: { edit: true } })
  expect((await about(member)).owner!.events[0]).toMatchObject({ action: 'hand', who: 'rowner@example.com', note: '交給 rmember@example.com' })
  expect((await send('PUT', at('/state'), { state: 'active', note: '' })).status).toBe(409)
  expect((await about()).state).toBe('readonly')
  await refused(409, /已經停用/, 'POST', at('/tables/密表/rows'), { values: { 密欄: 'x' } })
  await ok('PUT', at('/owner'), { user: me }, member)
  await move('active')
  await ok('PATCH', at(`/members/${next}`), { access: 'edit' })
  await ok('PUT', at('/about'), { ...INFO, keep: 'until', keepUntil: '2030-12-31', deputy: next })
})

test('負責人的帳號停用後，只有代理人能接手，原本的負責人要重新邀請', async () => {
  const id = async (email: string) => (await pool.query('select id::text from tabloom.users where email = $1', [email])).rows[0].id as string
  const me = await id('rowner@example.com'), next = await id('rmember@example.com')
  const take = (who: string) => ['POST', at('/owner/take'), undefined, who] as const
  await refused(409, /還在使用/, ...take(member))
  expect((await about(member)).can.take).toBe(false)
  for (const who of [viewer, owner]) await refused(403, /只有代理人/, ...take(who))

  await ok('PATCH', `/api/users/${me}`, { active: false }, admin)
  expect((await row()).risks.map((r) => r.code)).toContain('ownerGone')
  for (const who of [viewer, admin, stranger]) await refused(403, /只有代理人/, ...take(who))
  expect((await about(viewer)).can.take).toBe(false)
  expect((await about(member)).can.take).toBe(true)
  expect(await ok('GET', '/api/questions', undefined, member)).toEqual([expect.objectContaining({ id: db, question: 'take', manager: 'rowner@example.com' })])

  // 代理人的使用期限到了、已經不是成員時，都不能接手。
  await pool.query(`update tabloom.databases set deputy_id = $2 where id = $1`, [db, await id('rstranger@example.com')])
  expect((await send(...take(stranger))).status).toBe(404)
  await pool.query(`update tabloom.databases set deputy_id = $2 where id = $1`, [db, next])
  expect((await pool.query('select owner_id::text as id from tabloom.databases where id = $1', [db])).rows[0].id).toBe(me)

  // 交接到一半時代理人的帳號也停用了，就不換人；不然沒有人能管理。
  const tx = await pool.connect()
  await tx.query('begin'); await tx.query('select from tabloom.databases where id = $1 for update', [db])
  const late = send(...take(member))
  const stuck = async () => (await pool.query(`select from pg_stat_activity where wait_event_type = 'Lock' and query like '%from tabloom.databases where id = $1 and owner_id%'`)).rowCount
  while (!await stuck()) await new Promise((done) => setTimeout(done, 20))
  await pool.query('update tabloom.users set active = false where id = $1', [next])
  await tx.query('commit'); tx.release()
  expect(await late).toMatchObject({ status: 409, text: expect.stringContaining('剛才停用了') })
  await pool.query('update tabloom.users set active = true where id = $1', [next])
  expect((await row()).manager).toBe('rowner@example.com')

  // 停用中也能接手；連按兩次只算一次。
  await pool.query(`update tabloom.databases set state = 'readonly' where id = $1`, [db])
  // 離開的人不會多出一個還能用的資料庫帳號。
  const ownerRoles = async () => (await pool.query(`select count(*)::int as n from pg_roles where rolname like 'tabloom_rowner_%'`)).rows[0].n, before = await ownerRoles()
  const twice = await Promise.all([send(...take(member)), send(...take(member))])
  expect(twice.filter((r) => r.status === 200)).toHaveLength(1)
  await pool.query(`update tabloom.databases set state = 'active' where id = $1`, [db])
  const now = await about(member)
  expect(now).toMatchObject({ manager: 'rmember@example.com', deputy: null, can: { edit: true, take: false } })
  expect(now.owner!.events.filter((e) => e.note.includes('由代理人接手'))).toHaveLength(1)
  await ok('POST', at('/tables/密表/rows'), { values: { 密欄: '接手後' } }, member)
  expect(await ownerRoles()).toBe(before)

  // 帳號恢復之後，什麼都打不開，也拿不回去。
  await ok('PATCH', `/api/users/${me}`, { active: true }, admin)
  owner = `tabloom_session=${(await tabloom.auth.login('rowner@example.com', 'correct horse battery', '127.0.0.1')).token}`
  await refused(404, /不是它的成員/, 'GET', at('/about'))
  await refused(404, /不是它的成員/, 'PUT', at('/credentials'), { username, password })
  await refused(403, /只有代理人/, ...take(owner))

  // 請他回來，後面的測試照原本的負責人繼續。
  await ok('POST', at('/members'), { email: 'rowner@example.com', access: 'edit' }, member)
  await ok('PUT', at('/owner'), { user: me }, member)
  await ok('PATCH', at(`/members/${next}`), { access: 'edit' })
  await ok('PUT', at('/about'), { ...INFO, keep: 'until', keepUntil: '2030-12-31', deputy: next })
})

test('天數可以調整，範圍外的不收', async () => {
  await refused(400, /天數/, 'PUT', '/api/registry/policy', { ...POLICY, idle: 1 }, admin)
  await ok('PUT', '/api/registry/policy', { ...POLICY, readonly: 14 }, admin)
  expect((await registry()).policy.readonly).toBe(14)
  await ok('PUT', '/api/registry/policy', POLICY, admin)
  expect((await registry()).events[0]).toMatchObject({ action: 'policy', who: 'radmin@example.com' })
  await ok('POST', '/api/registry/drill', { note: '還原到測試機' }, admin)
  expect((await registry()).backup.drill).toBeTruthy()
})

let app: { host: string; username: string; password: string }, key: string, formId: string
const direct = async (sql: string) => {
  const c = new pg.Client({ host: hostname, port: Number(port), database: pathname.slice(1), user: app.username, password: app.password })
  c.on('error', () => {})
  await c.connect()
  try { return (await c.query(sql)).rows } finally { await c.end().catch(() => {}) }
}

test('停用之後每一條路都只能看：畫面、直接連線的程式、金鑰、開放填寫的表單', async () => {
  app = (await ok('POST', at('/accounts'), { name: '同步', access: 'edit' })).connection
  key = (await ok('POST', at('/my-keys'), { name: '助理', tables: ['密表'], write: true, create: true, days: 30 }, member)).token
  formId = (await ok<View>('POST', at('/tables/密表/views'), { kind: 'form', name: '填', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['密欄'], required: [] } } })).id
  await ok('PUT', at(`/views/${formId}/anyone`), { anyone: true })
  await direct(`insert into "密表" ("密欄") values ('密程式')`)
  await ok('POST', at('/tables/密表/rows'), { values: { 密欄: '密成員' } }, member)

  await refused(403, /只有負責人/, 'PUT', at('/state'), { state: 'readonly', note: '' }, member)
  await refused(404, /不是它的成員/, 'PUT', at('/state'), { state: 'readonly', note: '' }, admin)
  await refused(409, /先停用/, 'PUT', at('/state'), { state: 'archived', note: '' })
  expect(await move('readonly', '換到新系統了')).toEqual({ left: [] })
  expect((await about(viewer)).state).toBe('readonly')

  const { tables } = await ok<DatabaseContents>('GET', at('/tables'), undefined, member)
  expect(tables[0]!.can).toMatchObject({ insert: false, update: false, delete: false })
  const id = (await pool.query(`select min(id)::text as id from ${SCHEMA}."密表"`)).rows[0].id
  const tries: [Method, string, object?][] = [
    ['POST', '/tables', { name: '新表' }], ['PATCH', '/tables/密表', { name: '改名' }], ['DELETE', '/tables/密表'],
    ['POST', '/tables/密表/rows', { values: { 密欄: 'x' } }], ['POST', '/tables/密表/changes', { update: [{ id, values: { 密欄: 'x' } }] }], ['POST', '/tables/密表/changes', { remove: [id] }],
    ['POST', '/tables/密表/fields', { name: 'x', kind: 'text' }], ['PATCH', '/tables/密表/fields/密欄', { name: 'x' }], ['DELETE', '/tables/密表/fields/密欄'],
    ['POST', '/files', { data: 'eA==' }],
  ]
  const before = (await pool.query(`select * from ${SCHEMA}."密表" order by id`)).rows
  for (const who of [owner, member]) for (const [method, path, body] of tries) await refused(409, /已經停用/, method, at(path), body, who)
  await refused(409, /表單已經停用/, 'POST', at(`/forms/${formId}`), { values: { 密欄: 'x' } }, stranger)
  await expect(direct(`insert into "密表" ("密欄") values ('x')`)).rejects.toThrow(/permission denied/)
  expect(await direct('select count(*)::int as n from "密表"')).toEqual([{ n: before.length }])
  const write = await send('POST', '/api/v1/tables/密表/rows', { rows: [{ values: [{ field: '密欄', value: 'x' }] }] }, '', { authorization: `Bearer ${key}` })
  expect(write.status).toBeGreaterThanOrEqual(400)
  expect((await pool.query(`select * from ${SCHEMA}."密表" order by id`)).rows).toEqual(before)
  await refused(409, /已經停用/, 'POST', at('/accounts'), { name: 'x', access: 'view' })
  // 還是看得到，也下載得到。
  expect((await ok('POST', at('/tables/密表/query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }, viewer)).rows).toHaveLength(before.length)
})

test('停用期間還要用的人可以說，負責人看過才能封存', async () => {
  await refused(409, /滿 30 天/, 'PUT', at('/state'), { state: 'archived', note: '' })
  await ok('PUT', at('/objection'), { note: '月報還要查' }, viewer)
  expect((await about(viewer)).mine).toBe('月報還要查')
  expect((await about(member)).owner).toBeUndefined()
  await ago('state_at', 31)
  expect((await about()).owner).toMatchObject({ question: 'objected', objections: [{ email: 'rviewer@example.com', note: '月報還要查' }] })
  await refused(409, /還要用/, 'PUT', at('/state'), { state: 'archived', note: '', objections: 0 })
  await ok('PUT', at('/objection'), { note: '' }, viewer)
  expect((await about()).owner!.question).toBe('archive')
})

test('恢復使用後，每個人與程式都回到原本的權限', async () => {
  expect(await move('active')).toEqual({ left: [] })
  await ok('POST', at('/tables/密表/rows'), { values: { 密欄: '密恢復' } }, member)
  await direct(`insert into "密表" ("密欄") values ('密程式')`)
  await refused(403, /./, 'POST', at('/tables/密表/rows'), { values: { 密欄: 'x' } }, viewer)
  expect((await about()).owner!.question).toBeNull()
})

test('封存之後誰都打不開，負責人可以取回', async () => {
  await move('readonly'); await ago('state_at', 31); await move('archived')
  for (const who of [owner, member, viewer]) await refused(409, /封存.*rowner@example.com/, 'GET', at('/tables'), undefined, who)
  expect((await about(viewer)).state).toBe('archived')
  await expect(direct('select 1')).rejects.toThrow(/not permitted to log in/)
  expect((await send('GET', '/api/v1/tables', undefined, '', { authorization: `Bearer ${key}` })).status).toBe(409)
  expect((await send('GET', at(`/forms/${formId}`), undefined, stranger)).status).toBeGreaterThanOrEqual(400)
  // 封存後仍然能收回一個人的權限。
  await ok('DELETE', at(`/members/${(await pool.query(`select id::text from tabloom.users where email = 'rviewer@example.com'`)).rows[0].id}`))
  await move('readonly')
  expect((await direct('select count(*)::int as n from "密表"'))[0].n).toBeGreaterThan(0)
  await ago('state_at', 31); await move('archived')
})

test('刪除要過了期限、名稱與張數都對、沒有別的程式在用，才會真的刪除', async () => {
  const count = async () => (await pool.query(`select count(*)::int as n from pg_tables where schemaname = $1`, [SCHEMA])).rows[0].n
  const remove = (name = '測試紀錄', tables = ['密表'], who = owner) => ['DELETE', at('/data'), { name, tables }, who] as const
  expect((await ok('GET', at('/data'))).tables).toEqual(['密表'])
  await refused(403, /./, 'GET', at('/data'), undefined, member)
  await refused(403, /./, ...remove('測試紀錄', ['密表'], member))
  await refused(404, /不是它的成員/, ...remove('測試紀錄', ['密表'], admin))
  await refused(409, /保存到 2030-12-31/, ...remove())
  await ok('PUT', at('/about'), { ...INFO, keep: 'forever' })
  await refused(409, /長期保留/, ...remove())
  await ok('PUT', at('/about'), { ...INFO, keep: null })
  await refused(409, /還沒有填/, ...remove())
  await ok('PUT', at('/about'), INFO)
  await ago('state_at', 91)
  // 封存之後才放寬保存規定，不能馬上就刪。
  await refused(409, /改過要保留多久/, ...remove())
  await ago('kept_at', 89)
  await refused(409, /90 天/, ...remove())
  await ago('kept_at', 91)
  await refused(400, /名稱不一樣/, ...remove('測試'))
  await refused(409, /和你剛才看到的不一樣/, ...remove('測試紀錄', ['別的表']))

  await pool.query(`create view ${SCHEMA}.v as select * from ${SCHEMA}."密表"`)
  await refused(409, /別的程式用到/, ...remove())
  await pool.query(`drop view ${SCHEMA}.v`)

  // 主機名稱不同，其實是同一台。
  const host = hostname === 'localhost' ? '127.0.0.1' : hostname
  const twin = await ok<Database>('POST', '/api/databases', { name: '同一份', ...target, host }, stranger)
  await refused(409, /另一個名稱/, ...remove())
  await ok('DELETE', `/api/databases/${twin.id}`, undefined, stranger)

  // 設定過要先經過同意的：刪除之後，擋修改用的函式也不留下。
  await pool.query(`insert into tabloom.gates select id, '密表', '{"fields":"all","add":true,"del":true,"only":null,"people":[]}' from tabloom.databases where name = '測試紀錄'`)
  await pool.query(`create function ${SCHEMA}.tabloom_gate() returns trigger language plpgsql as 'begin return null; end'`)

  // 剛寫進去就刪除：PostgreSQL 還沒把這一筆數進去，也要擋得住。
  const late = new pg.Client({ connectionString: TEST_URL })
  await late.connect()
  await late.query(`insert into ${SCHEMA}."密表" ("密欄") values ('密最後')`)
  await refused(409, /封存之後還有別的程式寫入/, ...remove())
  await late.end()
  expect(await count()).toBe(1)
  const again = async () => { await move('readonly'); await ago('state_at', 31); await move('archived'); await ago('state_at', 91) }
  await again()

  // 封存以前就開始、封存之後才寫完的交易。
  const early = new pg.Client({ connectionString: TEST_URL })
  await early.connect()
  await early.query('begin; select pg_current_xact_id()')
  await again()
  await early.query(`insert into ${SCHEMA}."密表" ("密欄") values ('密早'); commit`)
  await early.end()
  await refused(409, /封存之後還有別的程式寫入/, ...remove())
  await again()

  // 表名一樣，其實換過一張。
  await pool.query(`alter table ${SCHEMA}."密表" rename to "密舊"; create table ${SCHEMA}."密表" (id int); drop table ${SCHEMA}."密舊"`)
  await refused(409, /新增或換過表格/, ...remove())
  await again()

  // 分割表的一部分放在別的 schema：刪除上層時會一起消失，所以不刪。
  await pool.query(`create schema ${SCHEMA}_2; create table ${SCHEMA}."密分" (id int) partition by list (id); create table ${SCHEMA}_2.part partition of ${SCHEMA}."密分" for values in (1)`)
  await again()
  await refused(409, /放在別的地方/, ...remove('測試紀錄', ['密表', '密分']))
  expect((await pool.query(`select to_regclass('${SCHEMA}_2.part') is not null as x`)).rows[0].x).toBe(true)
  await pool.query(`drop table ${SCHEMA}."密分"; drop schema ${SCHEMA}_2`)
  await again()

  // 負責人以外的帳號建立的表，一張都不刪。
  await pool.query(`create role tabloom_registry_other nologin; create table ${SCHEMA}.other (id int); alter table ${SCHEMA}.other owner to tabloom_registry_other`)
  // 測試用的帳號是超級使用者，什麼都能刪，所以這裡只確認表格不同時不會動手。
  await refused(409, /和你剛才看到的不一樣/, ...remove())
  await pool.query(`drop table ${SCHEMA}.other; drop role tabloom_registry_other`)

  // 同時取回與刪除：只有一邊成功，取回成功時資料一定還在。
  for (let i = 0; i < 8; i++) {
    const deleting = send(...remove())
    await new Promise((r) => setTimeout(r, i * 4))
    const back = await send('PUT', at('/state'), { state: 'readonly', note: '' }), gone = await deleting
    expect([back.status, gone.status].filter((s) => s === 200), `${back.text} ${gone.text}`).toHaveLength(1)
    expect(await count()).toBe(gone.status === 200 ? 0 : 1)
    if (gone.status === 200) { expect(JSON.parse(gone.text)).toEqual({ leftover: [] }); expect([404, 409]).toContain(back.status); break }
    await ago('state_at', 31); await move('archived'); await ago('state_at', 91)
  }
  // 每一輪都是取回先到時，最後再刪一次。
  if (await count()) expect(await ok(...remove())).toEqual({ leftover: [] })
  expect(await count()).toBe(0)
  expect((await pool.query(`select from pg_namespace where nspname = $1`, [SCHEMA])).rowCount).toBe(1)
  expect((await pool.query(`select from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1`, [SCHEMA])).rowCount).toBe(0)
  expect(await ok('GET', '/api/databases')).toEqual([])
  const { events } = await registry()
  expect(events[0]).toMatchObject({ name: '測試紀錄', action: 'delete', who: 'rowner@example.com' })
  expect(events[0]!.note).toMatch(/1 張表/)
})

test('移除連線時留下資料在哪裡', async () => {
  const gone = await ok<Database>('POST', '/api/databases', { name: '不再用', ...target })
  await ok('DELETE', `/api/databases/${gone.id}`)
  expect((await registry()).events[0]).toMatchObject({ action: 'remove', name: '不再用', note: expect.stringContaining(SCHEMA) })
})

test('什麼時候要問負責人', () => {
  const now = Date.parse('2026-12-29T00:00:00Z'), day = (n: number) => new Date(now - n * 86_400_000).toISOString()
  const d = { state: 'active' as const, stateAt: day(400), keep: 'none' as const, keepUntil: null, keptAt: day(400), usedAt: day(1), outsideAt: null, objections: 0 }
  const ask = (x: object) => questionOf({ ...d, ...x }, POLICY, now)
  expect(ask({})).toBeNull()
  expect(ask({ usedAt: day(180) })).toBe('idle')
  expect(ask({ usedAt: null })).toBe('idle')
  expect(ask({ usedAt: null, keptAt: day(10) })).toBeNull()
  // 還有別的程式在寫，就不是沒人用。
  expect(ask({ usedAt: null, outsideAt: day(3) })).toBeNull()
  expect(ask({ keep: 'until', keepUntil: '2026-12-29' })).toBeNull()
  expect(ask({ keep: 'until', keepUntil: '2026-12-27' })).toBe('expired')
  expect(ask({ keep: 'until', keepUntil: '2026-12-20', keptAt: day(1) })).toBeNull()
  expect(ask({ state: 'readonly', stateAt: day(29) })).toBeNull()
  expect(ask({ state: 'readonly', stateAt: day(30) })).toBe('archive')
  expect(ask({ state: 'archived', stateAt: day(90), keep: 'forever' })).toBeNull()
  expect(ask({ state: 'archived', stateAt: day(90) })).toBe('delete')
})

test('快慢用最慢的 5% 來看', () => {
  expect(speedOf('read', { n: 100, failed: 1, buckets: [90, 4, 3, 2, 1, 0] })).toEqual({ kind: 'read', n: 100, failed: 1, quick: 97, p95: 1000 })
  expect(speedOf('read', { n: 1, failed: 0, buckets: [0, 0, 0, 0, 0, 1] }).p95).toBeNull()
})
