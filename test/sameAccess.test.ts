import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { platformFromEnv, type PlatformOptions } from '../server/platform/platform.ts'
import { dropRole } from '../server/access/roles.ts'

// 平台的 AI 看得到的和本人一樣：每一種限制都要和本人打開時相同，收回時馬上跟著變。
// 不該看到的內容與名稱一律含有「密」，出現任何一個就是外洩。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const ONE = 'same_one', TWO = 'same_two', HOME = 'https://portal.example.com/open/tabloom/'
const people = new Map<string, object>()
const sso = createServer(async (req, res) => {
  let text = ''
  for await (const chunk of req) text += chunk
  const json = (body: object) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  if (req.url!.endsWith('/introspect')) return json(people.get(new URLSearchParams(text).get('token')!) ?? { active: false })
  json({ access_token: 'service', expires_in: 300 })
})
let options: PlatformOptions, tabloom: Awaited<ReturnType<typeof createApp>>
let one = '', two = ''
const ids: Record<string, string> = {}, session: Record<string, string> = {}
const FROM = { host: '127.0.0.1:41234', origin: 'https://portal.example.com' }
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const as = async (who: string, method: Method, url: string, payload?: object) => {
  const res = await tabloom.app.inject({ method, url: encodeURI(url), ...(payload && { payload }), headers: { ...FROM, 'x-tabloom-session': session[who]! } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${who} ${method} ${url}`).toEqual([200, ''])
  return res.json()
}
const ai = async (who: string, name = 'list_tables', args: object = {}) => {
  const res = await tabloom.app.inject({ method: 'POST', url: '/mcp', headers: { ...FROM, 'x-person': who }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
  return { text: res.body, bad: !!res.json().result.isError, ...res.json().result.structuredContent }
}
const seen = async (who: string) => (await ai(who)).tables.map((t: { name: string; database?: string }) => `${t.database ? `${t.database}/` : ''}${t.name}`).toSorted()
const rows = async (who: string, args: object) => (await ai(who, 'query_table', args)).rows?.map((r: { values: Record<string, unknown> }) => r.values.名稱).toSorted()

const person = async (who: string) => {
  const { rows: [u] } = await pool.query<{ id: string }>(`insert into tabloom.users (email, password_hash, oidc_issuer, oidc_subject) values ($1, 'x', $2, $3) returning id::text`, [`${who}@example.com`, options.authority, `id-${who}`])
  ids[who] = u!.id
  session[who] = (await tabloom.auth.startSession(u!.id)).token
  people.set(who, { active: true, preferred_username: who, sub: `id-${who}` })
}
const dropRoles = async () => {
  const { rows: found } = await pool.query<{ r: string }>(`select username as r from tabloom.members where access is not null and username is not null`).catch(() => ({ rows: [] }))
  for (const { r } of found) await dropRole(pool, r).catch(() => {})
}
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await new Promise<void>((done) => sso.listen(0, '127.0.0.1', done))
  options = platformFromEnv({ PLATFORM: JSON.stringify({ launch: 't', authority: 'A', clientId: 'B', clientSecret: 'B', redeem: 'A', userToken: 'X-Person', requestId: 'X-Trace', errorPrefix: 'x.', errorSource: 'x', sameAccess: true }), A: `http://127.0.0.1:${(sso.address() as AddressInfo).port}`, B: 'app' })!
  await dropRoles()
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${ONE} cascade; drop schema if exists ${TWO} cascade; create schema ${ONE}; create schema ${TWO};
    create table ${ONE}."訂單" (id int primary key, "名稱" text, "部門" text, "密備註" text); insert into ${ONE}."訂單" values (1, '業務單', '業務', '密一'), (2, '密單', '研發', '密二');
    create table ${ONE}."密薪資" (id int primary key, "名稱" text); insert into ${ONE}."密薪資" values (1, '密');
    create table ${ONE}."客戶" (id int primary key, "名稱" text); insert into ${ONE}."客戶" values (1, '甲');
    create table ${TWO}."客戶" (id int primary key, "名稱" text); insert into ${TWO}."客戶" values (1, '乙');
    create table ${TWO}."設備" (id int primary key, "名稱" text); insert into ${TWO}."設備" values (1, '投影機')`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: options })
  for (const who of ['owner', 'part', 'full', 'none']) await person(who)
  const target = { host: hostname, port: Number(port || 5432), database: pathname.slice(1), ssl: 'disable', username, password }
  one = (await as('owner', 'POST', '/api/databases', { name: '業務', schema: ONE, ...target })).id
  two = (await as('owner', 'POST', '/api/databases', { name: '總務', schema: TWO, ...target })).id
  for (const who of ['part', 'full']) await as('owner', 'POST', `/api/databases/${one}/members`, { email: `${who}@example.com`, access: 'edit' })
  const limit = (table: string, body: object) => as('owner', 'PUT', `/api/databases/${one}/members/${ids.part}/limits/${table}`, { match: 'all', filters: [], ...body })
  await limit('訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 密備註: 'hide' } })
  await limit('密薪資', { hidden: true })
}, 60_000)
beforeEach(async () => { await pool.query(`update tabloom.users set display = '{}'; delete from tabloom.member_keys; delete from tabloom.prefs`) })
afterAll(async () => { await dropRoles(); await tabloom.app.close(); await pool.query(`drop schema if exists ${ONE} cascade; drop schema if exists ${TWO} cascade`); await pool.end(); sso.close() })

const key = (who: string, tables: string[], days = 30) => pool.query(`insert into tabloom.member_keys (database_id, user_id, name, token_hash, tables, can_write, can_create, expires_at)
  values ($1, $2, 'x', sha256(random()::text::bytea), (select array_agg(x::regclass::oid::bigint) from unnest($3::text[]) x), true, true, now() + make_interval(days => $4))`, [one, ids[who], tables.map((t) => `${ONE}."${t}"`), days])

test('沒有選過的人直接查得到，和自己打開時一樣：哪張表、哪幾筆、哪幾欄', async () => {
  expect(await seen('full')).toEqual(['客戶', '密薪資', '訂單'])
  expect(await rows('full', { table: '訂單' })).toEqual(['密單', '業務單'])
  expect(await seen('part')).toEqual(['客戶', '訂單'])
  expect(await rows('part', { table: '訂單' })).toEqual(['業務單'])
  expect(await seen('none')).toEqual([])
  for (const [name, args] of [['list_tables', {}], ['query_table', { table: '訂單' }], ['query_table', { table: '訂單', groupBy: '部門' }], ['get_row', { table: '訂單', id: '1' }], ['get_row', { table: '訂單', id: '2' }], ['list_changes', { table: '訂單', from: '2020-01-01T00:00:00Z' }],
    ['query_table', { table: '薪資' }], ['tell_keeper', { about: 'wrong', table: '訂單', id: '2', note: 'x' }], ['check_answer', { answer: '共 2 筆', numbers: [{ text: '2 筆', table: '訂單' }] }]] as const) expect((await ai('part', name, args)).text, name).not.toContain('密')
  // 猜到名稱時，和沒有這張表說的一樣。
  const guess = async (table: string) => (await ai('part', 'query_table', { table })).userMessage.replaceAll(table, 'X')
  expect(await guess('密薪資')).toBe(await guess('沒有這張'))
})

test('權限改變、離開資料庫、停用帳號，下一次查就跟著變', async () => {
  expect(await seen('full')).toContain('客戶')
  await as('owner', 'PUT', `/api/databases/${one}/members/${ids.full}/limits/客戶`, { match: 'all', filters: [], hidden: true })
  expect(await seen('full')).not.toContain('客戶')
  expect((await ai('full', 'query_table', { table: '客戶' })).bad).toBe(true)
  await as('owner', 'DELETE', `/api/databases/${one}/members/${ids.full}`)
  expect(await seen('full')).toEqual([])
  expect((await ai('full', 'query_table', { table: '訂單' })).bad).toBe(true)
  await as('owner', 'POST', `/api/databases/${one}/members`, { email: 'full@example.com', access: 'edit' })
  await pool.query('update tabloom.users set active = false where id = $1', [ids.part])
  expect(await seen('part')).toEqual([])
  await pool.query('update tabloom.users set active = true where id = $1', [ids.part])
  // 期限到了，不必等每天的整理。
  await pool.query(`update tabloom.members set until = now() - interval '1 minute' where user_id = $1`, [ids.part])
  expect(await seen('part')).toEqual([])
  await as('owner', 'POST', `/api/databases/${one}/members`, { email: 'part@example.com', access: 'edit' })
  // 沿用以前的限制。
  expect((await ai('part')).text).not.toContain('密薪資')
  await as('owner', 'PUT', `/api/databases/${one}/members/${ids.full}/limits/客戶`, { match: 'all', filters: [] })
})

test('草稿和本人看到的一樣，沒有被邀請的人不知道有這張表', async () => {
  await as('owner', 'POST', `/api/databases/${one}/tables`, { name: '密草稿', draft: true, fields: [{ name: '編號', kind: 'text' }] })
  const same = async (who: string) => (await as(who, 'GET', `/api/databases/${one}/tables`)).tables.map((t: { name: string }) => t.name).toSorted()
  for (const who of ['part', 'full']) expect([who, await seen(who), await seen(who)]).toEqual([who, await same(who), expect.not.arrayContaining(['密草稿'])])
  expect(await seen('owner')).toContain('業務/密草稿')
  await as('owner', 'DELETE', `/api/databases/${one}/tables/密草稿`)
  expect(await seen('owner')).not.toContain('業務/密草稿')
})

const change = (who: string, sent: { link: string }, what = '') => { const [, db, id] = /#(\d+).*ai=(\d+)/.exec(sent.link)!; return as(who, what ? 'POST' : 'GET', `/api/databases/${db}/ai-changes/${id}${what && `/${what}`}`, what ? {} : undefined) }
const edit = (id: string, value: string, field = '名稱') => ({ id, values: [{ field, value }] })

test('替本人改資料：先列給他看，按了才寫入；紀錄寫著是 AI 改的，也改得回去', async () => {
  const sent = await ai('full', 'update_rows', { table: '訂單', rows: [edit('1', '新名稱')] })
  const now = async () => (await pool.query(`select "名稱" as n from ${ONE}."訂單" where id = 1`)).rows[0].n
  expect([sent.state, await now()]).toEqual(['waiting', '業務單'])
  // 沒有金鑰的人，畫面也要一直問，才會看到等他決定的。
  expect(await as('full', 'GET', `/api/databases/${one}/ai-changes`)).toMatchObject({ active: true, waiting: [{ key: '平台的 AI', table: '訂單', rows: 1 }] })
  expect((await as('owner', 'GET', `/api/databases/${one}/ai-changes`)).waiting).toEqual([])
  expect((await change('full', sent)).rows).toMatchObject([{ id: '1', name: '業務單', edits: [{ field: '名稱', before: '業務單', after: '新名稱' }] }])
  await change('full', sent, 'accept')
  expect(await now()).toBe('新名稱')
  expect((await as('full', 'GET', `/api/databases/${one}/tables/訂單/rows/1/history`))[0]).toMatchObject({ via: '平台的 AI' })
  await change('full', sent, 'undo')
  expect(await now()).toBe('業務單')
})

test('AI 改得到的不超過本人：看不到的那幾筆、藏起來的欄位、只能看的人都不行，說法不透露', async () => {
  for (const args of [{ table: '訂單', rows: [edit('2', 'x')] }, { table: '訂單', rows: [edit('1', 'x', '密備註')] }, { table: '密薪資', rows: [edit('1', 'x')] }]) {
    const r = await ai('part', 'update_rows', args)
    expect([r.bad, r.userMessage.replaceAll(/密備註|密薪資/g, '')]).toEqual([true, expect.not.stringContaining('密')])
  }
  await as('owner', 'PATCH', `/api/databases/${one}/members/${ids.full}`, { access: 'view' })
  expect((await ai('full', 'update_rows', { table: '訂單', rows: [edit('1', 'x')] })).userMessage).toContain('不能修改')
  await as('owner', 'PATCH', `/api/databases/${one}/members/${ids.full}`, { access: 'edit' })
  expect((await pool.query(`select from tabloom.key_changes where state = 'waiting'`)).rowCount).toBe(0)
})

test('好幾個資料庫時寫得到對的那一個；建的表先是草稿，只有自己看得到', async () => {
  const added = await ai('owner', 'add_rows', { table: '設備', rows: [{ values: [{ field: 'id', value: '9' }, { field: '名稱', value: '筆電' }] }] })
  await change('owner', added, 'accept')
  expect((await pool.query(`select "名稱" as n from ${TWO}."設備" where id = 9`)).rows).toEqual([{ n: '筆電' }])
  const table = { name: '密新表', fields: [{ name: '項目', kind: 'text' }] }
  expect((await ai('owner', 'create_table', table)).userMessage).toContain('請寫 database')
  expect((await ai('owner', 'create_table', { ...table, database: '業務' })).message).toContain('草稿')
  expect([await seen('owner'), await seen('full')]).toEqual([expect.arrayContaining(['業務/密新表']), expect.not.arrayContaining(['密新表'])])
  await as('owner', 'DELETE', `/api/databases/${one}/tables/密新表`)
  await pool.query(`delete from ${TWO}."設備" where id = 9`)
})

test('關掉 AI 時，它送來還沒決定的也一起收掉', async () => {
  const sent = await ai('full', 'update_rows', { table: '客戶', rows: [edit('1', '丙')] })
  await as('full', 'PUT', '/api/me/ai', { on: false })
  expect((await as('full', 'GET', `/api/databases/${one}/ai-changes`))).toMatchObject({ active: false, waiting: [] })
  expect((await ai('full', 'update_rows', { table: '客戶', rows: [edit('1', '丙')] })).bad).toBe(true)
  expect([sent.state, (await pool.query(`select "名稱" as n from ${ONE}."客戶"`)).rows[0].n]).toEqual(['waiting', '甲'])
})

test('平台沒有開放直接寫入時打不開；開放以後本人自己打開，一般的表馬上寫入', async () => {
  const before = (await pool.query(`select "名稱" as n from ${ONE}."客戶"`)).rows[0].n
  const change = (to = '直接寫的') => ai('full', 'update_rows', { table: '客戶', rows: [edit('1', to)] })
  expect((await as('full', 'GET', '/api/me/ai'))).toMatchObject({ canAuto: false, auto: false })
  await expect(as('full', 'PUT', '/api/me/ai', { on: true, auto: true })).rejects.toThrow('403')
  const open = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: { ...options, autoWrite: true } }), mine = tabloom
  try {
    tabloom = open
    expect((await change()).state).toBe('waiting')
    await as('full', 'PUT', '/api/me/ai', { on: true, auto: true })
    expect((await change()).state).toBe('done')
    expect((await pool.query(`select "名稱" as n from ${ONE}."客戶"`)).rows[0].n).toBe('直接寫的')
    await as('full', 'PUT', '/api/me/ai', { on: true, auto: false })
    expect((await change('關掉以後')).state).toBe('waiting')
  } finally { tabloom = mine; await open.app.close(); await as('full', 'PUT', '/api/me/ai', { on: false }); await as('full', 'PUT', '/api/me/ai', { on: true }); await pool.query(`update ${ONE}."客戶" set "名稱" = $1 where id = 1`, [before]) }
})

test('一個開關整個關掉；關掉之後以前選過的也不能用', async () => {
  await key('full', ['客戶'])
  await as('full', 'PUT', '/api/me/ai', { on: false })
  const off = await ai('full')
  expect([off.tables, off.message]).toEqual([[], expect.stringContaining('關著')])
  expect((await ai('full', 'query_table', { table: '客戶' })).bad).toBe(true)
  expect((await as('full', 'GET', '/api/me/ai')).state).toBe('off')
  // 改顯示方式不會又打開，畫面拿到的設定裡也沒有它。
  await as('full', 'PUT', '/api/me/display', { mode: 'dark', size: 100, density: 'normal', theme: null })
  expect((await as('full', 'GET', '/api/me')).me.display).not.toHaveProperty('ai')
  expect(await seen('full')).toEqual([])
  await as('full', 'PUT', '/api/me/ai', { on: true })
  expect(await seen('full')).toContain('密薪資')
})

test('以前選過、到期或刪掉的，在本人改之前照舊，不會自己變大', async () => {
  await key('full', ['客戶'])
  expect(await seen('full')).toEqual(['客戶'])
  expect((await ai('full')).text).not.toContain('密')
  expect((await ai('full', 'query_table', { table: '訂單' })).bad).toBe(true)
  expect(await as('full', 'GET', '/api/me/ai')).toMatchObject({ state: 'before', chosen: { database: '業務', tables: ['客戶'] } })
  await pool.query('update tabloom.member_keys set expires_at = now()')
  expect(await seen('full')).toEqual([])
  // 用過之後刪掉的。
  await key('full', ['客戶'])
  expect(await rows('full', { table: '客戶' })).toEqual(['甲'])
  await pool.query('delete from tabloom.member_keys')
  expect(await seen('full')).toEqual([])
  expect(await as('full', 'GET', '/api/me/ai')).toMatchObject({ state: 'before', chosen: null, recent: [{ database: '業務', table: '客戶' }] })
  await as('full', 'PUT', '/api/me/ai', { on: true })
  expect(await seen('full')).toHaveLength(3)
  // 沒選過的人查過之後，不會被當成以前選過。
  await rows('part', { table: '客戶' })
  expect(await seen('part')).toContain('訂單')
})

// 這一項要重新啟動 tabloom 好幾次，檢查的機器忙的時候會超過 20 秒。
test('只勾過、AI 還沒查過的，不管金鑰怎麼不見，都不會變成看得到全部', { timeout: 60_000 }, async () => {
  const { sameAccess: _, ...before } = options
  /** 還沒打開這個設定的時候；帳號會重建，所以每次重新連線。 */
  const earlier = async <T>(run: (app: typeof tabloom.app) => Promise<T>) => {
    const old = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: before })
    try { return await run(old.app) } finally { await old.app.close() }
  }
  const pick = () => earlier(async (app) => {
    await pool.query(`update tabloom.users set display = '{}' where id = $1`, [ids.full])
    const res = await app.inject({ method: 'POST', url: `/api/databases/${one}/my-keys`, payload: { name: 'x', tables: ['客戶'], write: false, create: false, days: 30 }, headers: { ...FROM, 'x-tabloom-session': session.full! } })
    expect(res.statusCode).toBe(200)
  })
  const back = () => as('owner', 'POST', `/api/databases/${one}/members`, { email: 'full@example.com', access: 'edit' })
  await pick()
  const { id } = (await as('full', 'GET', `/api/databases/${one}/my-keys`)).keys[0]
  await as('full', 'DELETE', `/api/databases/${one}/my-keys/${id}`)
  expect(await seen('full')).toEqual([])
  await pick()
  await as('owner', 'DELETE', `/api/databases/${one}/members/${ids.full}`); await back()
  expect(await seen('full')).toEqual([])
  await pick()
  await pool.query('update tabloom.users set admin = true where id = $1', [ids.owner])
  for (const active of [false, true]) await as('owner', 'PATCH', `/api/users/${ids.full}`, { active })
  session.full = (await tabloom.auth.startSession(ids.full!)).token
  expect(await seen('full')).toEqual([])
  // 更新之前就開的金鑰沒有記號，啟動時補上。
  await pool.query(`update tabloom.users set display = '{}'`)
  await key('full', ['客戶'])
  await (await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: options })).app.close()
  await pool.query('delete from tabloom.member_keys')
  expect(await seen('full')).toEqual([])
  // 關掉的人，設定改回要勾選時也還是關著；自己再勾一次才打開。
  await key('full', ['客戶'])
  await as('full', 'PUT', '/api/me/ai', { on: false })
  const list = () => earlier(async (app) => (await app.inject({ url: '/api/v1/tables', headers: { ...FROM, 'x-person': 'full' } })).statusCode)
  expect(await list()).toBe(403)
  await pick()
  expect(await list()).toBe(200)
})

test('以前選過的人寫別的資料庫時說查不到，不拿原來那一個的回答', async () => {
  await key('owner', ['客戶'])
  expect(await rows('owner', { table: '客戶', database: '業務' })).toEqual(['甲'])
  expect((await ai('owner', 'query_table', { table: '客戶', database: '總務' })).userMessage).toContain('沒有「總務」')
  const http = async (database: string) => (await tabloom.app.inject({ url: encodeURI(`/api/v1/tables/客戶/rows/1?database=${database}`), headers: { ...FROM, 'x-person': 'owner' } })).statusCode
  expect([await http('業務'), await http('總務')]).toEqual([200, 404])
})

test('別人的練習表：每一個工具都當作沒有', async () => {
  await as('full', 'POST', `/api/databases/${one}/practice`, { level: 2, clock: { today: '2026-12-31', timeZone: 'Asia/Taipei' } })
  expect((await seen('full')).join()).toContain('練習')
  for (const args of [{ about: 'wrong', table: '沒有這張', id: '1', note: 'x' }, { about: 'missing', table: '練習-場地', note: '電話' }, { about: 'filled', table: '沒有這張', set: 'x', filled: [{ id: '1', values: [{ field: 'x', value: 'x' }] }] }]) {
    const said = await ai('part', 'tell_keeper', args)
    expect(said.bad).toBe(true)
    expect(said.userMessage.replace(args.table, '')).not.toContain('練習')
  }
  await as('full', 'DELETE', `/api/databases/${one}/practice`)
})

test('不能確定是同一個人而擋下登入時，AI 也一起關掉', async () => {
  expect(await seen('full')).toContain('客戶')
  await expect(tabloom.auth.loginWith({ issuer: options.authority, subject: 'id-full', email: 'other@example.com' }, { sameEmail: true })).rejects.toThrow()
  expect(await seen('full')).toEqual([])
  session.full = (await tabloom.auth.startSession(ids.full!)).token
  // 編號就是帳號時，和沒有編號一樣。
  await pool.query(`update tabloom.users set oidc_subject = 'plain', display = '{}' where id = $1`, [ids.full])
  people.set('plain', { active: true, preferred_username: 'Plain', sub: 'plain' })
  expect(await seen('plain')).toEqual([])
  await pool.query(`update tabloom.users set oidc_subject = 'id-full' where id = $1`, [ids.full])
})

test('AI 最近查過的表，之後看不到的不列出名稱', async () => {
  await rows('full', { table: '密薪資' })
  expect((await as('full', 'GET', '/api/me/ai')).recent.map((r: { table: string }) => r.table)).toEqual(['密薪資'])
  await as('owner', 'PUT', `/api/databases/${one}/members/${ids.full}/limits/密薪資`, { match: 'all', filters: [], hidden: true })
  expect((await as('full', 'GET', '/api/me/ai')).recent).toEqual([])
})

test('好幾個資料庫：都查得到，同名的要說是哪一個', async () => {
  expect(await seen('owner')).toEqual(['業務/客戶', '業務/密薪資', '業務/訂單', '總務/客戶', '總務/設備'].toSorted())
  expect(await rows('owner', { table: '設備' })).toEqual(['投影機'])
  expect((await ai('owner', 'query_table', { table: '客戶' })).userMessage).toContain('「業務」、「總務」')
  expect(await rows('owner', { table: '客戶', database: '總務' })).toEqual(['乙'])
  expect((await ai('owner', 'tell_keeper', { about: 'missing', note: '廠商的傳真' })).userMessage).toContain('database')
  expect((await ai('owner', 'check_answer', { answer: '設備共 1 筆', numbers: [{ text: '1 筆', table: '設備' }] })).problems ?? []).toEqual([])
  // 別人的資料庫，不論寫名稱或代號，都和沒有一樣。
  const guess = async (database: string) => (await ai('part', 'query_table', { table: '設備', database })).userMessage.replaceAll(database, 'X')
  expect(await guess('總務')).toBe(await guess('沒有這個'))
  expect(await guess(two)).toBe(await guess('999'))
  const http = (url: string) => tabloom.app.inject({ url: encodeURI(url), headers: { ...FROM, 'x-person': 'owner' } })
  expect((await http('/api/v1/tables')).json().tables).toHaveLength(5)
  expect((await http('/api/v1/tables/客戶/rows/1?database=總務')).json().values.名稱).toBe('乙')
  await as('owner', 'PUT', '/api/me/ai', { on: true })
  await pool.query(`update tabloom.databases set state = 'archived' where id = $1`, [two])
  expect(await seen('owner')).toEqual(['客戶', '密薪資', '訂單'].toSorted())
  await pool.query(`update tabloom.databases set state = 'active' where id = $1`, [two])
})

test('登入服務只給帳號時不照本人的權限開放；認不出的人也不行', async () => {
  await pool.query(`update tabloom.users set oidc_subject = 'full' where id = $1`, [ids.full])
  people.set('byname', { active: true, preferred_username: 'full' })
  expect((await ai('byname')).tables).toEqual([])
  expect((await ai('byname', 'query_table', { table: '客戶' })).bad).toBe(true)
  await pool.query(`update tabloom.users set oidc_subject = 'id-full' where id = $1`, [ids.full])
  expect((await ai('nobody')).code).toBe('x.NOT_SIGNED_IN')
})

test('不用再勾表格；沒有設定時行為照舊', async () => {
  const post = await tabloom.app.inject({ method: 'POST', url: `/api/databases/${one}/my-keys`, payload: { name: 'x', tables: ['客戶'], write: false, create: false, days: 30 }, headers: { ...FROM, 'x-tabloom-session': session.owner! } })
  expect(post.statusCode).toBe(409)
  await as('owner', 'PUT', '/api/me/ai', { on: false })
  const { sameAccess: _, ...before } = options, old = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: before })
  try {
    const list = async (who: string) => (await old.app.inject({ method: 'POST', url: '/mcp', headers: { ...FROM, 'x-person': who }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tables', arguments: {} } } })).json().result.structuredContent
    expect((await list('part')).tables).toEqual([])
    expect((await old.app.inject({ url: '/api/me/ai', headers: { ...FROM, 'x-tabloom-session': session.owner! } })).statusCode).toBe(404)
  } finally { await old.app.close() }
  expect(() => platformFromEnv({ PLATFORM: JSON.stringify({ launch: 't', authority: 'A', clientId: 'A', clientSecret: 'A', redeem: 'A', userToken: 'X', requestId: 'X', errorPrefix: 'a', errorSource: 'a', sameAccess: 'yes' }), A: 'https://sso.example.com' })).toThrow('sameAccess')
})

test('每個用得到表格的工具都能寫是哪一個資料庫', async () => {
  const { tools } = (await tabloom.app.inject({ method: 'POST', url: '/mcp', headers: FROM, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).json().result
  expect(tools.filter((t: { inputSchema: { properties?: object } }) => !('database' in (t.inputSchema.properties ?? {}))).map((t: { name: string }) => t.name)).toEqual(['list_tables', 'list_measures'])
  const { paths } = (await tabloom.app.inject({ url: '/api/v1/openapi.json', headers: FROM })).json()
  expect(JSON.stringify(paths['/tables/{table}/query'])).toContain('"name":"database"')
})

test('打開 AI 整理意見後，平台看得到這個工具，只有打開的那一位用得了', async () => {
  const tools = async () => (await tabloom.app.inject({ method: 'POST', url: '/mcp', headers: FROM, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).json().result.tools as { name: string; inputSchema: { properties: object } }[]
  const listed = async () => (await tools()).find((t) => t.name === 'sort_feedback')
  expect(await listed()).toBeUndefined()
  await pool.query(`insert into tabloom.feedback_sorter (user_id, until) values ($1, now() + interval '1 day')`, [ids.owner])
  try {
    expect(Object.keys((await listed())!.inputSchema.properties)).toEqual(['todos'])
    // owner 看得到兩個資料庫，也不必說是哪一個；沒有資料庫的管理員一樣能整理。
    expect(await ai('owner', 'sort_feedback')).toMatchObject({ bad: false, waiting: [] })
    expect((await ai('full', 'sort_feedback')).bad).toBe(true)
    await pool.query('update tabloom.feedback_sorter set user_id = $1', [ids.none])
    expect([(await ai('none', 'sort_feedback')).bad, (await ai('owner', 'sort_feedback')).bad]).toEqual([false, true])
  } finally { await pool.query('delete from tabloom.feedback_sorter') }
})
