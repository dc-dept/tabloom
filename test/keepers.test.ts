import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Sees } from '../shared/access/sharing.ts'
import type { AccessTodo, Review } from '../shared/account/org.ts'
import type { Database, DatabaseContents, Member } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 表的負責人自己決定：分享、同意申請、調了部門的人要不要留、給全公司的表單與通知。人與資料都是編造的。
// 薪資是管理者的，amy 看不到；客戶是 amy 建立的，連到薪資的那一欄她也看不到。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_keepers'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '業務資料', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], created: Created
let db: string, owner: string
const who: Record<string, string> = {}, ids: Record<string, string> = {}
const PEOPLE = ['amy', 'ben', 'cat', 'dan']
const posts: string[] = []

async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner, to = app) {
  const res = await to.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const contents = (cookie: string) => ok<DatabaseContents>('GET', url('tables'), undefined, cookie)
const seen = async (name: string) => (await contents(who[name]!)).tables.map((t) => t.name).toSorted()
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const names = async (name: string, table = '客戶') => (await ok('POST', url('tables', table, 'query'), all, who[name])).rows.map((r: any) => r.values.名稱)
const limit = (by: string, name: string, table: string, to: object) => send('PUT', url('members', ids[name] ?? name, 'limits', table), { match: 'all', filters: [], ...to }, by === 'owner' ? owner : who[by])
const sees = (by: string) => ok<Sees>('GET', url('sees'), undefined, by === 'owner' ? owner : who[by])
const ask = (by: string, table: string, note = '想用來對帳') => send('POST', url('sees'), { table, note }, who[by])
const answer = (by: string, table: string, name: string, more: object = {}) => send('POST', url('sees', 'answer'), { table, user: ids[name], to: ids[name], ok: true, ...more }, by === 'owner' ? owner : who[by])
const still = (by: string, table: string, name: string, keep: boolean) => send('POST', url('sees', 'still'), { table, user: ids[name], keep }, by === 'owner' ? owner : who[by])
const hide = async (table: string, ...list: string[]) => { for (const n of list) expect((await limit('owner', n, table, { hidden: true })).body).toEqual({}) }
const people = (by: string, table: string) => send('GET', url('tables', table, 'people'), undefined, by === 'owner' ? owner : who[by])

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', post: async (_url, body) => { posts.push(JSON.stringify(body)); return { status: 202 } } })
  ;({ app, auth } = created)
  const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
  owner = await signUp('owner', true)
  for (const n of PEOPLE) who[n] = await signUp(n)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
})
beforeEach(async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|${PEOPLE.join('|')})_'`)).rows) await dropRole(pool, rolname)
  await pool.query(`create schema ${SCHEMA}; delete from tabloom.groups; truncate tabloom.access_events`)
  posts.length = 0
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('tables'), { name: '薪資', fields: [{ name: '名稱', kind: 'text' }] })
  for (const [n, access] of [['amy', 'edit'], ['ben', 'view'], ['cat', 'edit'], ['dan', 'view']] as const) await ok('POST', url('members'), { email: `${n}@example.com`, access, hidden: ['薪資'] })
  await ok('POST', url('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'text' }] }, who.amy)
  for (const [名稱, 等級] of [['甲', '一般'], ['乙', '重要']]) await ok('POST', url('tables', '客戶', 'rows'), { values: { 名稱, 等級 } }, who.amy)
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await app.close(); await pool.end() })

test('負責人分享自己的表：整張、幾欄、幾筆，馬上生效；別人的表不行', async () => {
  expect((await contents(who.amy!)).tables.map((t) => [t.name, t.shares])).toEqual([['客戶', true]])
  expect((await contents(who.cat!)).tables.map((t) => [t.name, t.shares])).toEqual([['客戶', undefined]])
  const { members } = (await people('amy', '客戶')).body as { members: Member[] }
  expect(members.map((m) => [m.email, m.access, m.limits])).toEqual([['ben@example.com', 'view', []], ['cat@example.com', 'edit', []], ['dan@example.com', 'view', []]])
  expect((await limit('amy', 'ben', '客戶', { hidden: true })).status).toBe(200)
  expect(await seen('ben')).toEqual([])
  expect((await limit('amy', 'ben', '客戶', { filters: [{ field: '等級', op: 'contains', value: '重要' }] })).status).toBe(200)
  expect(await names('ben')).toEqual(['乙'])
  expect((await send('POST', url('members', ids.ben!, 'limits', '客戶', 'preview'), { match: 'all', filters: [{ field: '等級', op: 'contains', value: '重要' }] }, who.amy)).body).toEqual({ total: 2, visible: 1 })
  expect((await limit('amy', 'ben', '客戶', { columns: { 等級: 'hide' } })).status).toBe(200)
  expect((await contents(who.ben!)).tables[0]!.fields.map((f) => f.name)).not.toContain('等級')
  // 紀錄上寫是誰改的。
  const [event] = await ok('GET', url('access-events'))
  expect([event.what, event.person, event.by]).toEqual(['limit', 'ben@example.com', 'amy@example.com'])
})

test('不能超過自己看得到的：別人的表、自己、看不到的欄位與條件都擋下來', async () => {
  for (const by of ['cat', 'ben']) {
    expect((await limit(by, 'dan', '客戶', { hidden: true })).status).toBe(403)
    expect((await people(by, '客戶')).status).toBe(403)
  }
  expect((await limit('amy', 'ben', '薪資', {})).status).toBe(404)
  expect((await limit('amy', 'amy', '薪資', {})).status).toBe(404)
  expect((await limit('amy', 'amy', '客戶', { hidden: true })).status).toBe(409)
  expect((await people('amy', '薪資')).status).toBe(404)
  await hide('客戶', 'ben')
  // amy 自己的範圍被縮小之後，就不再能決定給誰看。
  await pool.query(`insert into tabloom.limits values ($1, $2, '客戶', '{"match":"all","filters":[],"columns":{"等級":"hide"}}')`, [db, ids.amy])
  expect((await limit('amy', 'ben', '客戶', {})).status).toBe(403)
  expect(await seen('ben')).toEqual([])
})

test('負責人看不到的連結欄位：不會因為分享而打開，管理者用它設定的範圍也動不了', async () => {
  await ok('POST', url('tables', '客戶', 'fields'), { name: '薪等', kind: 'link', linkTable: '薪資' })
  const mine = (await contents(who.amy!)).tables[0]!
  await hide('客戶', 'ben')
  expect((await limit('amy', 'ben', '客戶', {})).status).toBe(200)
  const names = (await contents(who.ben!)).tables[0]!.fields.map((f) => f.name)
  expect(names.filter((n) => !mine.fields.some((f) => f.name === n))).toEqual([])
  expect(mine.fields.map((f) => f.name)).not.toContain('薪等')
  expect((await limit('amy', 'ben', '客戶', { columns: { 薪等: 'hide' } })).body.error).toContain('沒有「薪等」')
  const { rows: [r] } = await pool.query(`select has_column_privilege((select username from tabloom.members where database_id = $1 and user_id = $2)::name, '${SCHEMA}.客戶'::regclass, attnum, 'select') as open from pg_attribute where attrelid = '${SCHEMA}.客戶'::regclass and attname = '薪等'`, [db, ids.ben])
  expect(r!.open).toBe(false)
})

test('把自己設成負責人的人不能分享；換人負責之後，原本的也不行', async () => {
  // 客戶是 amy 的：cat 自己接手照顧內容，不等於可以決定給誰看。
  await ok('PUT', url('tables', '客戶', 'check'), { every: 30, who: 'cat@example.com' }, who.cat)
  expect((await limit('cat', 'ben', '客戶', { hidden: true })).status).toBe(403)
  expect((await limit('amy', 'ben', '客戶', { hidden: true })).status).toBe(403)
  expect((await contents(who.cat!)).tables[0]!.shares).toBeUndefined()
  // 管理者交給他的才算。
  await ok('PUT', url('leaving'), { items: [{ table: '客戶', to: 'cat@example.com' }] })
  expect((await limit('cat', 'ben', '客戶', { hidden: true })).status).toBe(200)
  expect((await limit('amy', 'ben', '客戶', {})).status).toBe(403)
})

test('一個設定就能關掉直接分享，申請仍然由負責人同意', async () => {
  const off = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', keepersShare: false })
  try {
    const at = (method: 'GET' | 'PUT' | 'POST', path: string, body?: object, cookie = who.amy!) => send(method, path, body, cookie, off.app)
    expect((await at('GET', url('tables'))).body.tables[0].shares).toBeUndefined()
    expect((await at('GET', url('tables', '客戶', 'people'))).status).toBe(403)
    expect((await at('PUT', url('members', ids.ben!, 'limits', '客戶'), { match: 'all', filters: [], hidden: true })).status).toBe(403)
    expect((await at('PUT', url('members', ids.ben!, 'limits', '客戶'), { match: 'all', filters: [], hidden: true }, owner)).status).toBe(200)
    expect((await at('POST', url('sees'), { table: '客戶', note: '' }, who.ben)).status).toBe(200)
    expect((await at('POST', url('sees', 'answer'), { table: '客戶', user: ids.ben, to: ids.ben, ok: true })).status).toBe(200)
    expect(await seen('ben')).toEqual(['客戶'])
  } finally { await off.app.close() }
})

test('申請看一張表：問負責人，不問管理者；同意就看得到，拒絕說得出原因', async () => {
  await hide('客戶', 'ben', 'dan')
  expect((await ask('ben', '客戶')).status).toBe(200)
  expect((await ask('ben', '客戶')).status).toBe(200)
  expect((await ask('dan', '客戶')).status).toBe(200)
  expect(await sees('ben')).toMatchObject({ asked: [], mine: [{ table: '客戶', state: 'waiting' }] })
  expect((await sees('amy')).asked).toMatchObject([{ table: '客戶', email: 'ben@example.com', note: '想用來對帳', access: 'view', to: ids.ben, group: null }, { email: 'dan@example.com' }])
  expect((await sees('owner')).asked).toEqual([])
  expect((await sees('cat')).asked).toEqual([])
  // 不是負責人的、申請的人自己，都不能同意。
  for (const by of ['cat', 'dan']) expect((await answer(by, '客戶', 'ben')).status).toBeGreaterThanOrEqual(403)
  expect((await answer('ben', '客戶', 'ben')).status).toBe(404)
  expect((await answer('amy', '客戶', 'ben', { limit: { match: 'all', filters: [{ field: '等級', op: 'contains', value: '重要' }] } })).status).toBe(200)
  expect(await names('ben')).toEqual(['乙'])
  expect((await answer('amy', '客戶', 'ben')).status).toBe(409)
  expect((await answer('amy', '客戶', 'dan', { ok: false, reply: '這是內部用的' })).status).toBe(200)
  expect((await sees('dan')).mine).toEqual([{ table: '客戶', state: 'refused', reply: '這是內部用的', by: 'amy@example.com' }])
  expect(await seen('dan')).toEqual([])
  expect(await sees('ben')).toEqual({ asked: [], still: [], mine: [] })
})

test('沒有負責人的表問管理者；負責人三天沒回答，管理者也看得到；草稿和沒有這張表說一樣的話', async () => {
  expect((await ask('ben', '薪資')).status).toBe(200)
  expect((await sees('owner')).asked).toMatchObject([{ table: '薪資' }])
  expect((await sees('amy')).asked).toEqual([])
  await hide('客戶', 'dan')
  await ask('dan', '客戶')
  expect((await sees('owner')).asked).toHaveLength(1)
  await pool.query(`update tabloom.prefs set at = now() - interval '4 days' where key like 'see:%'`)
  expect((await sees('owner')).asked).toHaveLength(2)
  expect((await sees('amy')).asked).toHaveLength(1)
  expect((await answer('owner', '客戶', 'dan')).status).toBe(200)
  await ok('POST', url('tables'), { name: '密草案', draft: true }, who.amy)
  const [hidden, none] = [await ask('ben', '密草案'), await ask('ben', '密沒有')]
  expect([hidden.status, hidden.body.error.replace('密草案', 'X')]).toEqual([none.status, none.body.error.replace('密沒有', 'X')])
})

test('透過群組進來的人申請：開放給整個群組，負責人看得到是哪一組', async () => {
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('DELETE', url('members', ids.dan!))
  await pool.query('delete from tabloom.blocked')
  await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'view', hidden: ['薪資', '客戶'] })
  expect((await ask('dan', '客戶')).status).toBe(200)
  const [one] = (await sees('amy')).asked
  expect(one).toMatchObject({ email: 'dan@example.com', group: { name: '業務部', size: 1 } })
  expect(one!.to).toMatch(/^group:/)
  expect((await answer('amy', '客戶', 'dan')).status).toBe(409)
  expect((await answer('amy', '客戶', 'dan', { to: one!.to })).status).toBe(200)
  expect(await seen('dan')).toEqual(['客戶'])
})

/** cat 和 dan 透過同一個群組進來，共用一個資料庫帳號；合約是 cat 建立的。 */
const grouped = async () => {
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  for (const n of ['cat', 'dan']) await ok('DELETE', url('members', ids[n]!))
  await pool.query('delete from tabloom.blocked')
  await ok('POST', `/api/groups/${id}/people`, { emails: ['cat@example.com', 'dan@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'edit', hidden: ['薪資'] })
  await ok('POST', url('tables'), { name: '合約', fields: [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'text' }, { name: '對象', kind: 'links', linkTable: '客戶' }] }, who.cat)
  const { rows: [s] } = await pool.query('select id::text, username from tabloom.shares where group_id = $1', [id])
  return { to: `group:${s.id}`, role: s.username as string }
}

test('負責人是透過群組進來的：一樣能分享、回答申請，同組的人不行，也不能改自己那一組', async () => {
  const { to } = await grouped()
  expect((await contents(who.cat!)).tables.map((t) => [t.name, t.shares])).toEqual([['合約', true], ['客戶', undefined]])
  expect((await contents(who.dan!)).tables.filter((t) => t.shares)).toEqual([])
  expect((await people('cat', '合約')).body.members.map((m: Member) => m.email)).toEqual(['amy@example.com', 'ben@example.com'])
  expect((await people('dan', '合約')).status).toBe(403)
  expect((await limit('cat', 'ben', '合約', { hidden: true })).status).toBe(200)
  expect((await ask('ben', '合約')).status).toBe(200)
  expect((await sees('dan')).asked).toEqual([])
  expect((await answer('dan', '合約', 'ben')).status).toBe(403)
  expect((await sees('cat')).asked).toMatchObject([{ email: 'ben@example.com', table: '合約' }])
  expect((await answer('cat', '合約', 'ben')).status).toBe(200)
  expect(await seen('ben')).toEqual(['合約', '客戶'])
  expect((await limit('cat', to, '合約', { hidden: true })).status).toBe(409)
  expect((await limit('dan', 'ben', '合約', { hidden: true })).status).toBe(403)
  expect((await limit('cat', 'ben', '客戶', { hidden: true })).status).toBe(403)
})

test('負責人是透過群組進來的：能設成重要、按同意；整組共用的帳號照樣擋，同組的人繞不過', async () => {
  const { role } = await grouped()
  const gate = (by: string, table = '合約') => send('PUT', url('tables', table, 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] }, who[by])
  expect([(await gate('dan')).status, (await gate('cat', '客戶')).status]).toEqual([403, 403])
  await ok('POST', url('tables', '合約', 'rows'), { values: { 名稱: '第一份', 等級: '一般' } }, who.cat)
  const { rows: [{ id }] } = await ok('POST', url('tables', '合約', 'query'), all, who.cat)
  expect((await gate('cat')).body).toEqual({})
  const change = (by: string, body: object) => ok('POST', url('tables', '合約', 'changes'), body, who[by])
  const set = (by: string, 等級: string) => change(by, { update: [{ id, values: { 等級 } }] })
  const value = async () => (await pool.query(`select "等級" from ${SCHEMA}."合約" where id = $1`, [id])).rows[0]?.等級
  const waiting = async (by: string) => (await ok('GET', url('proposals'), undefined, who[by])).list.filter((p: any) => p.state === 'waiting')
  const decide = (by: string, p: any) => send('POST', url('proposals', 'decide'), { items: [{ id: p.id, version: p.version }], ok: true }, who[by])
  // 直接用群組的帳號連線，連「已經同意」也自己寫上去。
  const direct = async (table = '合約') => {
    const c = await pool.connect()
    try {
      const { rows: [t] } = await c.query(`select tgname from pg_trigger where tgrelid = $1::regclass and tgname ~ '^tabloom_gate' and tgname !~ '_all$'`, [`${SCHEMA}."${table}"`])
      await c.query(`begin; set session authorization "${role}"`)
      await c.query(`select set_config('tabloom.agreed', $1, true), set_config('tabloom.acting', $2, true)`, [t.tgname, role])
      return await c.query(`update ${SCHEMA}."${table}" set "等級" = 'direct'`).then(() => 'ok', (e) => e.code)
    } finally { await c.query('rollback; reset session authorization'); c.release() }
  }
  expect((await set('dan', '重要')).proposed).toBe(1)
  const [p] = await waiting('cat')
  expect(p).toMatchObject({ by: 'dan@example.com', approve: true, mine: false })
  expect([(await decide('dan', p)).status, (await decide('ben', p)).status, await value(), await direct()]).toEqual([404, 404, '一般', 'TB001'])
  expect((await decide('cat', p)).body).toEqual({ done: 1, left: [] })
  expect([await value(), await direct()]).toEqual(['重要', 'TB001'])
  // 紀錄寫的是改的人與同意的人。
  const [log] = await ok('GET', url('tables', '合約', 'rows', id, 'history'), undefined, who.cat)
  expect(log).toMatchObject({ by: 'dan@example.com', via: expect.stringContaining('cat@example.com') })
  // 分開存的內容（連到好幾筆）跟著同一張表的同意。
  const { rows: [to] } = await ok('POST', url('tables', '客戶', 'query'), all, who.cat)
  expect((await change('dan', { update: [{ id, values: { 對象: to.id } }] })).proposed).toBe(1)
  expect((await decide('cat', (await waiting('cat'))[0])).body).toEqual({ done: 1, left: [] })
  expect((await ok('POST', url('tables', '合約', 'query'), all, who.cat)).rows[0].values.對象).toBe(to.id)
  // 他自己改的也停下來，因為帳號分不出是誰；由他自己按一次，不用等管理者。
  expect((await set('cat', '很重要')).proposed).toBe(1)
  const [own] = await waiting('cat')
  expect(own).toMatchObject({ approve: true, mine: true })
  expect((await decide('dan', own)).status).toBe(404)
  expect((await decide('cat', own)).body).toEqual({ done: 1, left: [] })
  expect(await value()).toBe('很重要')
  // 新增與刪除。
  expect((await ok('POST', url('tables', '合約', 'rows'), { values: { 名稱: '第二份' } }, who.dan)).proposed).toBe(1)
  expect((await decide('cat', (await waiting('cat'))[0])).body.done).toBe(1)
  expect(await names('cat', '合約')).toEqual(['第一份', '第二份'])
  expect((await change('dan', { remove: [id] })).proposed).toBe(1)
  expect((await decide('cat', (await waiting('cat'))[0])).body).toEqual({ done: 1, left: [] })
  expect(await value()).toBeUndefined()
  // 別人負責的重要的表，他不能同意；群組看不到全部之後，他也不能再同意。
  expect((await gate('amy', '客戶')).body).toEqual({})
  const { rows: [row] } = await ok('POST', url('tables', '客戶', 'query'), all, who.cat)
  await ok('POST', url('tables', '客戶', 'changes'), { update: [{ id: row.id, values: { 等級: '改' } }] }, who.dan)
  const [other] = await waiting('amy')
  expect([(await decide('cat', other)).status, await direct('客戶')]).toEqual([404, 'TB001'])
})

test('負責人是透過群組進來的：救得回別人刪的；群組只看得到幾筆或有欄位看不到時，看不到也救不回', async () => {
  const { to } = await grouped(), trash = (by: string) => ok('GET', url('tables', '合約', 'trash'), undefined, who[by])
  for (const 名稱 of ['甲約', '乙約']) await ok('POST', url('tables', '合約', 'rows'), { values: { 名稱, 等級: '一般' } }, who.cat)
  const { rows } = await ok('POST', url('tables', '合約', 'query'), all, who.cat)
  await ok('POST', url('tables', '合約', 'changes'), { remove: rows.map((r: any) => r.id) }, who.amy)
  // 同組的 dan 不是負責人，看不到 amy 刪的。
  expect(await trash('dan')).toEqual([])
  const kept = await trash('cat')
  expect(kept).toHaveLength(2)
  expect((await ok('POST', url('tables', '合約', 'changes'), { restore: [kept[0].id] }, who.cat)).rows).toHaveLength(1)
  for (const less of [{ filters: [{ field: '名稱', op: 'is', value: '甲約' }] }, { columns: { 等級: 'hide' } }, { columns: { 等級: 'mask' } }]) {
    await ok('PUT', url('members', to, 'limits', '合約'), { match: 'all', filters: [], ...less })
    // 限制之後由管理者負責；就算「負責人」還寫著他，也一樣。
    await pool.query(`insert into tabloom.checks (database_id, table_name, every, user_id) values ($1, '合約', 30, $2) on conflict (database_id, table_name) do update set user_id = excluded.user_id`, [db, ids.cat])
    expect([less, await trash('cat')]).toEqual([less, []])
    expect((await send('POST', url('tables', '合約', 'changes'), { restore: [kept[1].id] }, who.cat)).status).toBe(404)
  }
})

test('群組裡的負責人同意時，只放行那一張表：連帶動到別張重要的表仍然擋', async () => {
  const { role } = await grouped()
  for (const t of ['合約', '客戶']) await ok('PUT', url('tables', t, 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] })
  await ok('PUT', url('tables', '合約', 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] }, who.cat)
  const c = await pool.connect()
  const run = async (sql: string) => { await c.query('savepoint s'); return c.query(sql).then(() => 'ok', async (e) => { await c.query('rollback to s'); return e.code }) }
  try {
    const { rows: [t] } = await c.query(`select tgname from pg_trigger where tgrelid = '${SCHEMA}."合約"'::regclass and tgname ~ '^tabloom_gate' and tgname !~ '_all$'`)
    await c.query('begin')
    await c.query(`select set_config('tabloom.agreed', $1, true), set_config('tabloom.acting', $2, true)`, [t.tgname, role])
    await c.query(`set local role "${role}"`)
    expect([await run(`insert into ${SCHEMA}."合約" ("名稱") values ('x')`), await run(`update ${SCHEMA}."客戶" set "等級" = 'x'`), await run(`select * from ${SCHEMA}."薪資"`)]).toEqual(['ok', 'TB001', '42501'])
  } finally { await c.query('rollback'); c.release() }
})

test('分開存的明細不能單獨分享；寬表只給看幾筆時，明細也只有那幾筆', async () => {
  const months = ['1月', '2月']
  await ok('POST', url('tables'), { name: '用量', fields: [{ name: '名稱', kind: 'text' }, ...months.map((name) => ({ name, kind: 'number' }))] }, who.amy)
  for (const [n, a] of [['甲', 11], ['乙', 7788]] as const) await ok('POST', url('tables', '用量', 'rows'), { values: { 名稱: n, '1月': a, '2月': a } }, who.amy)
  const plan = (await ok('POST', url('tables', '用量', 'spread', 'suggest'), { fields: months }, who.amy)) as Record<string, any>
  await ok('POST', url('tables', '用量', 'spread'), { columns: plan.columns, dated: plan.dated, by: plan.by, values: plan.values, name: '用量明細' }, who.amy)
  const wide = (await contents(who.amy!)).tables.find((t) => t.name === '用量')!, detail = wide.fields.find((f) => f.cell)!.cell!.table
  for (const to of [{}, { hidden: true }, { filters: [{ field: wide.fields.find((f) => !f.primaryKey)!.name, op: 'is', value: '甲' }] }]) expect((await limit('amy', 'ben', detail, to)).status).not.toBe(200)
  expect((await limit('amy', 'ben', '用量', { filters: [{ field: '名稱', op: 'is', value: '甲' }] })).body).toEqual({})
  for (const t of ['用量', detail]) {
    const { status, body } = await send('POST', url('tables', t, 'query'), all, who.ben)
    expect([t, status === 200 && body.rows.length > 0, JSON.stringify(body).includes('7788')]).toEqual([t, true, false])
  }
})

// ---- 調了部門 ----

const move = async (name: string) => { await pool.query(`update tabloom.members set asked_at = now(), asked_why = 'moved', asked_mail = null where database_id = $1 and user_id = $2`, [db, ids[name]]) }
const overdue = () => pool.query(`update tabloom.members set asked_at = now() - interval '15 days' where asked_at is not null; update tabloom.access_events set at = now() - interval '14 days' where what = 'still'`)
const review = () => ok<Review>('GET', url('review'))
const todo = () => ok<AccessTodo>('GET', '/api/access/todo')

test('調了部門：每張表問負責人；都說要留就不必再問，管理者沒有要做的', async () => {
  await move('ben')
  expect((await sees('amy')).still).toMatchObject([{ table: '客戶', email: 'ben@example.com', why: 'moved', part: false }])
  expect((await todo()).reviews).toEqual([])
  expect((await review()).people).toMatchObject([{ email: 'ben@example.com', tables: { kept: 0, asked: 1, yours: [] } }])
  for (const by of ['cat', 'ben']) expect((await still(by, '客戶', 'ben', true)).status).toBe(403)
  expect((await still('amy', '客戶', 'ben', true)).status).toBe(200)
  expect((await still('amy', '客戶', 'ben', true)).status).toBe(409)
  expect(await sees('amy')).toEqual({ asked: [], still: [], mine: [] })
  expect((await review()).people).toEqual([])
  await overdue()
  expect(await seen('ben')).toEqual(['客戶'])
})

test('期限到了：只留負責人說過要留的表，沒有人說的都收回；一張都沒有就移除', async () => {
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '商機', fields: [{ name: '名稱', kind: 'text' }] }, who.cat)
  await move('ben'); await move('dan')
  // 公告沒有負責人，所以管理者還有事。
  expect((await todo()).reviews).toMatchObject([{ id: db, count: 2 }])
  expect((await review()).people[0]).toMatchObject({ tables: { kept: 0, asked: 2, yours: ['公告'] } })
  expect((await still('amy', '客戶', 'ben', true)).status).toBe(200)
  expect((await still('cat', '商機', 'ben', false)).status).toBe(200)
  expect(await seen('ben')).toEqual(['公告', '客戶'])
  await overdue()
  // 還沒整理之前就進不來。
  expect((await send('GET', url('tables'), undefined, who.ben)).status).toBe(404)
  expect((await ok<Database[]>('GET', '/api/databases', undefined, who.ben)).map((d) => d.id)).toEqual([db])
  expect(await seen('ben')).toEqual(['客戶'])
  expect(await ok<Database[]>('GET', '/api/databases', undefined, who.dan)).toEqual([])
  expect((await send('GET', url('tables'), undefined, who.dan)).status).toBe(404)
})

test('負責人說過要留的表刪掉了，期限到了照樣移除', async () => {
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '名稱', kind: 'text' }] })
  await move('ben')
  await ok('POST', url('sees', 'still'), { table: '客戶', user: ids.ben, keep: true }, who.amy)
  await hide('客戶', 'ben')
  await overdue()
  expect(await ok<Database[]>('GET', '/api/databases', undefined, who.ben)).toEqual([])
})

test('自己也負責表的人調部門，仍然由管理者確認', async () => {
  await move('amy')
  expect((await todo()).reviews).toMatchObject([{ count: 1 }])
  expect((await review()).people[0]!.tables).toBeUndefined()
})

// ---- 表單與 Teams ----

const config = { match: 'all', filters: [], sorts: [], hidden: [] }
const makeView = async (by: string, more: object) => (await ok('POST', url('tables', '客戶', 'views'), { name: '畫面', config, ...more }, by === 'owner' ? owner : who[by])).id as string
const HOOK = 'https://a.logic.azure.com/x'
const toTeams = (by: string, id: string) => ok('PUT', url('views', id, 'teams'), { url: HOOK, hour: 8, timeZone: 'Asia/Taipei' }, by === 'owner' ? owner : who[by])
const tryTeams = (by: string, id: string) => send('PUT', url('views', id, 'teams'), { url: HOOK, hour: 8, timeZone: 'Asia/Taipei' }, who[by])
const patch = (by: string, id: string, body: object) => send('PATCH', url('views', id), body, who[by])
// 2027-01-04 是星期一。
const nextDays = (n: number) => new Date(Date.parse('2027-01-04T02:00:00Z') + n * 86_400_000)

test('全公司都看得到的表：負責人自己開放表單、送到 Teams；有一個人看不到就要管理者', async () => {
  const form = await makeView('amy', { kind: 'form', config: { ...config, form: { intro: '', fields: ['名稱'], required: [] } } }), due = await makeView('amy', { config: { ...config, remind: true } })
  const open = (by: string, anyone = true) => send('PUT', url('views', form, 'anyone'), { anyone }, who[by])
  for (const by of ['ben', 'cat']) { expect((await open(by)).status).toBe(403); expect((await tryTeams(by, due)).status).toBe(403) }
  expect(await open('amy')).toEqual({ status: 200, body: {} })
  await toTeams('amy', due)
  expect(posts).toHaveLength(1)
  // 畫面上不會多出內部的記號。
  expect(JSON.stringify(await contents(who.amy!))).not.toContain('"keeper"')
  expect((await send('GET', url('forms', form), undefined, who.dan)).status).toBe(200)
  // 負責人自己加的題目，就是他同意的；改提醒的條件也可以。
  expect((await patch('amy', form, { config: { ...config, form: { intro: '', fields: ['名稱', '等級'], required: [] } } })).status).toBe(200)
  expect((await send('GET', url('forms', form), undefined, who.dan)).body.questions).toHaveLength(2)
  expect((await patch('amy', due, { name: '要聯絡的' })).status).toBe(200)
  expect((await patch('cat', due, { name: '別的' })).status).toBe(403)

  // 之後有人只看得到一部分：送出前會發現，先停下來；表單也是。
  await hide('客戶', 'dan')
  await created.teams.tick(nextDays(1))
  expect(posts).toHaveLength(1)
  expect((await ok('GET', url('views', due, 'teams'))).notice.error).toContain('不是每個人都看得到')
  expect((await send('GET', url('forms', form), undefined, who.cat)).status).toBe(409)
  expect((await patch('amy', due, { name: '又改' })).status).toBe(403)
  await open('amy', false)
  expect((await open('amy')).status).toBe(403)
  expect((await tryTeams('amy', due)).body.error).toContain('請資料庫的管理者設定')
  // 管理者仍然可以，而且是他決定的，不會再停。
  await toTeams('owner', due)
  await created.teams.tick(nextDays(2))
  expect(posts).toHaveLength(3)
})

test('連到別人看不到的表、或還有人沒加入：不能由負責人送到 Teams', async () => {
  const due = await makeView('amy', { config: { ...config, remind: true } })
  await ok('POST', url('tables', '客戶', 'fields'), { name: '薪等', kind: 'link', linkTable: '薪資' })
  const { status, body } = await tryTeams('amy', due)
  expect([status, body.error]).toEqual([403, '它連到的資料不是每個人都看得到，所以這一項要請資料庫的管理者設定。'])
  await ok('DELETE', url('tables', '客戶', 'fields', '薪等'))
  await toTeams('amy', due)
  await ok('DELETE', url('members', ids.dan!))
  expect((await tryTeams('amy', due)).status).toBe(403)
  await created.teams.tick(nextDays(1))
  expect(posts).toHaveLength(1)
})

test('報告定時送到頻道：自己的表可以挑管理者加過的頻道；放了別人的表就要管理者', async () => {
  const channel = (await ok('POST', url('channels'), { name: '業務', url: HOOK })).id
  const report = await makeView('amy', { kind: 'overview', config: { ...config, tiles: [{ table: '客戶', list: true }] } })
  const plan = { every: 'week', day: 1, hour: 8, span: null, detail: false, channel, people: [], timeZone: 'Asia/Taipei' }
  const set = (by: string) => send('PUT', url('deliveries', report), plan, who[by])
  expect((await set('cat')).status).toBe(403)
  expect(await set('amy')).toEqual({ status: 200, body: {} })
  for (const [method, path, body] of [['POST', url('channels'), { name: '偷加', url: HOOK }], ['DELETE', url('channels', channel), undefined], ['PATCH', url('channels', channel), { name: '改' }], ['GET', url('deliveries', 'weekly'), undefined]] as const) expect((await send(method, path, body, who.amy)).status).toBe(403)
  await ok('POST', url('tables'), { name: '商機', fields: [{ name: '名稱', kind: 'text' }] }, who.cat)
  expect((await patch('amy', report, { config: { ...config, tiles: [{ table: '客戶', list: true }, { table: '商機', list: true }] } })).status).toBe(403)
  expect((await patch('amy', report, { config: { ...config, tiles: [{ table: '客戶', list: true, title: '最近的' }] } })).status).toBe(200)
  const before = posts.length
  await created.deliveries.tick(nextDays(7))
  expect(posts).toHaveLength(before + 1)
  await hide('客戶', 'dan')
  await created.deliveries.tick(nextDays(14))
  expect(posts).toHaveLength(before + 1)
  expect((await ok('GET', url('deliveries', report))).saved.error).toContain('不是每個人都看得到')
})
