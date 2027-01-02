import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { STORY } from '../server/learn/demoStory.ts'
import { platformFromEnv, type PlatformOptions } from '../server/platform/platform.ts'
import { assistantFromEnv } from '../server/config.ts'
import { setUpTrial } from '../server/learn/trial.ts'
import { PLAIN } from '../shared/account/theme.ts'

// 用最小的平台代替真的平台；這裡的名稱都是編的，真的名稱由 PLATFORM 設定。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const SCHEMA = 'platform_test', HOME = 'https://portal.example.com/open/tabloom/'

const tickets = new Map<string, object>(), people = new Map<string, object>()
let services = 0, validService = ''
const portal = createServer(async (req, res) => {
  const json = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  let text = ''
  for await (const chunk of req) text += chunk
  if (req.url === '/redeem') {
    if (req.headers.authorization !== `Bearer ${validService}`) return json(401, {})
    const { ticket } = JSON.parse(text) as { ticket: string }
    const person = tickets.get(ticket)
    tickets.delete(ticket)
    return person ? json(200, person) : json(410, {})
  }
  const form = new URLSearchParams(text)
  if (form.get('client_id') !== 'app' || form.get('client_secret') !== 'app-secret') return json(401, {})
  if (req.url === '/sso/protocol/openid-connect/token') return json(200, { access_token: validService = `service-${++services}`, expires_in: 300 })
  if (req.url === '/sso/protocol/openid-connect/token/introspect') return json(200, people.get(form.get('token')!) ?? { active: false })
  json(404, {})
})

let options: PlatformOptions
let tabloom: Awaited<ReturnType<typeof createApp>>
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await new Promise<void>((done) => portal.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${(portal.address() as AddressInfo).port}`
  options = platformFromEnv({
    PLATFORM: JSON.stringify({ launch: 'ticket', authority: 'SSO_URL', clientId: 'APP_ID', clientSecret: 'APP_SECRET', issuer: 'SSO_NAME', redeem: 'REDEEM_URL', userToken: 'X-Person', requestId: 'X-Trace', errorPrefix: 'apps.tabloom.', errorSource: 'apps' }),
    SSO_URL: `${base}/sso`, APP_ID: 'app', APP_SECRET: 'app-secret', SSO_NAME: 'https://sso.example.com', REDEEM_URL: `${base}/redeem`,
  })!
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA};
    create table ${SCHEMA}.open (id int primary key, name text); insert into ${SCHEMA}.open values (1, '看得到');
    create table ${SCHEMA}.closed (id int primary key, name text); insert into ${SCHEMA}.closed values (1, '看不到')`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: options, assistant: { name: '助手' } })
})
afterAll(async () => { await tabloom.app.close(); await pool.query(`drop schema if exists ${SCHEMA} cascade`); await pool.end(); portal.close() })

// 平台送來的主機名稱是內部的，Origin 是平台自己的網址。
const FROM = { host: '127.0.0.1:41234', 'x-forwarded-host': 'portal.example.com', 'x-forwarded-prefix': '/apps/tabloom', 'x-trace': 'abc123' }
const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, headers: Record<string, string> = {}) =>
  tabloom.app.inject({ method, url, ...(payload && { payload }), headers: { ...FROM, origin: 'https://portal.example.com', ...headers } })
const launch = async (person: object) => { tickets.set('t', person); return send('POST', '/api/auth/launch', { ticket: 't' }) }
const amy = { username: 'Amy', ad: { displayName: '王小美', mail: 'Amy@example.com' }, roles: ['owner'] }
const as = (res: { json: () => { token: string } }) => ({ 'x-tabloom-session': res.json().token })
const rpc = (method: string, params: object = {}, headers = {}) => send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, headers)

test('不用登入就能確認有沒有在執行，也不看主機名稱', async () => {
  expect((await send('GET', '/health')).statusCode).toBe(200)
})

test('網頁寫明票在哪個參數與給人打開的網址', async () => {
  const { statusCode, body } = await send('GET', `/?ticket=${encodeURIComponent('<x>')}`)
  if (statusCode === 404) return // 還沒有執行 npm run build
  const [, content] = /name="tabloom-platform" content="([^"]*)"/.exec(body)!
  expect(JSON.parse(content!.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))))).toEqual({ launch: 'ticket', home: HOME, backup: false })
  expect(body).toContain('src="./assets/')
})

test('用平台的票登入，負責人就是系統管理員；票只能用一次', async () => {
  const res = await launch(amy)
  expect([res.statusCode, res.json().me]).toEqual([200, { id: expect.any(String), display: PLAIN, email: 'amy@example.com', admin: true, owner: true }])
  expect(res.headers['set-cookie']).toBeUndefined()
  expect((await send('GET', '/api/me', undefined, as(res))).json().me.email).toBe('amy@example.com')
  const again = await send('POST', '/api/auth/launch', { ticket: 't' })
  expect([again.statusCode, again.json().error]).toEqual([403, expect.stringContaining('已經用過或過期')])
})

test('別的應用程式帶著使用者的 cookie 來，也當成沒登入', async () => {
  const { token } = (await launch(amy)).json()
  expect((await send('GET', '/api/databases', undefined, { cookie: `tabloom_session=${token}` })).statusCode).toBe(401)
})

test('一般同事不是管理員；沒有 email 或已停用的進不來', async () => {
  const ben = await launch({ username: 'ben', ad: { email: 'ben@example.com' }, roles: [] })
  expect(ben.json().me.admin).toBe(false)
  expect((await launch({ username: 'nobody', ad: {} })).json().error).toContain('沒有 email')
  const boss = as(await launch(amy))
  await send('PATCH', `/api/users/${ben.json().me.id}`, { active: false }, boss)
  expect((await launch({ username: 'ben', ad: { email: 'ben@example.com' } })).json().error).toContain('已經停用')
  expect((await send('GET', '/api/me', undefined, as(ben))).json().me).toBeNull()
})

test('不能再用密碼或邀請連結進來', async () => {
  for (const [url, body] of [['/api/login', { email: 'amy@example.com', password: 'x' }], ['/api/invite/check', { token: 'x' }], ['/api/invite/accept', { token: 'x', password: 'correct horse battery' }]] as const) {
    expect((await send('POST', url, body)).statusCode).toBe(404)
  }
})

test('服務的票被平台收回時，自己重拿一張', async () => {
  await launch(amy)
  validService = '被收回'
  expect((await launch(amy)).statusCode).toBe(200)
})

test('錯誤都帶平台要的欄位，編號原樣帶回', async () => {
  const missing = await send('GET', '/api/v1/no-such')
  expect([missing.statusCode, missing.json()]).toEqual([404, { error: expect.any(String), code: 'apps.tabloom.NOT_FOUND', source: 'apps', action: 'fix_input', userMessage: expect.any(String), requestId: 'abc123' }])
  expect((await send('GET', '/api/databases')).json()).toMatchObject({ code: 'apps.tabloom.NOT_SIGNED_IN', action: 'relaunch', requestId: 'abc123' })
  expect((await send('POST', '/api/auth/launch', {})).json()).toMatchObject({ code: 'apps.tabloom.BAD_REQUEST', action: 'fix_input' })
})

test('平台不帶使用者也看得到有哪些 AI 工具，每個都說明得完整', async () => {
  expect((await rpc('initialize', { protocolVersion: '2025-06-18' })).json().result.serverInfo.name).toBe('tabloom')
  const { tools } = (await rpc('tools/list')).json().result
  expect(tools.length).toBeGreaterThan(3)
  for (const { name, description, annotations, inputSchema } of tools) {
    expect(description.trim().toLowerCase(), name).not.toBe(name)
    expect(annotations.readOnlyHint || typeof annotations.destructiveHint === 'boolean', name).toBe(true)
    expect(Object.entries<{ type?: unknown; description?: string }>(inputSchema.properties ?? {}).filter(([, p]) => !p.type || !p.description).map(([key]) => key), name).toEqual([])
  }
  const spec = (await send('GET', '/api/v1/openapi.json')).json()
  for (const methods of Object.values<Record<string, { summary?: string }>>(spec.paths)) for (const o of Object.values(methods)) expect(o.summary).toBeTruthy()
  expect(spec.servers).toEqual([{ url: '/api/v1' }])
  expect(spec.components.securitySchemes.key).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-person' })
})

test('叫不存在的工具回協定的錯誤，認不出是誰則是工具失敗', async () => {
  const unknown = (await rpc('tools/call', { name: 'nope', arguments: {} })).json()
  expect(unknown.error).toMatchObject({ code: -32602, data: { code: 'apps.tabloom.UNKNOWN_TOOL', source: 'apps', action: 'fix_input', requestId: 'abc123', userMessage: expect.any(String) } })
  const { result } = (await rpc('tools/call', { name: 'list_tables', arguments: {} })).json()
  expect(result).toMatchObject({ isError: true, structuredContent: { code: 'apps.tabloom.NOT_SIGNED_IN', userMessage: expect.stringContaining('認不出你是誰') } })
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
})

test('平台上的其他程式帶著使用者的身分，就能替他送意見', async () => {
  people.set('amy', { active: true, preferred_username: 'amy', iss: 'https://sso.example.com' })
  const me = as(await launch(amy)), body = { text: '找不到按鈕' }
  const sent = await send('POST', '/api/v1/feedback', body, { 'x-person': 'amy' })
  expect(sent.statusCode).toBe(200)
  expect((await send('GET', '/api/feedback', undefined, me)).json().mine.map((f: { id: string; text: string }) => [f.id, f.text])).toEqual([[sent.json().id, '找不到按鈕']])
  expect((await send('GET', `/api/v1/feedback/${sent.json().id}`, undefined, { 'x-person': 'amy' })).json().state).toBe('new')
  expect((await send('POST', '/api/v1/feedback', body)).statusCode).toBe(401)
  expect((await send('POST', '/api/v1/feedback', body, { authorization: 'Bearer tabloom_in_x' })).statusCode).toBe(401)
  await pool.query('delete from tabloom.feedback')
})

test('平台的 AI 只能用本人勾選過的表格與動作', async () => {
  const me = as(await launch(amy))
  const ask = async (token: string, name = 'list_tables', args: object = {}) => (await rpc('tools/call', { name, arguments: args }, { 'x-person': token })).json().result
  people.set('amy', { active: true, preferred_username: 'amy', iss: 'https://sso.example.com' })
  // 還沒開放不是出錯，說明怎麼開放；真的要查才算失敗。
  const closed = async (token: string) => {
    const seen = await ask(token)
    expect(seen.isError).toBeUndefined()
    expect(seen.structuredContent.tables).toEqual([])
    expect((await ask(token, 'query_table', { table: 'open' })).structuredContent.code).toBe('apps.tabloom.NOT_ALLOWED')
    return seen.structuredContent.message as string
  }
  expect(await closed('amy')).toContain('讓我的 AI 幫忙')

  const { id } = (await send('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }, me)).json()
  const key = await send('POST', `/api/databases/${id}/my-keys`, { name: '助理', tables: ['open'], write: false, create: false, days: 30 }, me)
  expect(key.statusCode).toBe(200)
  const seen = await ask('amy')
  expect(seen.isError).toBeUndefined()
  expect(seen.structuredContent.tables.map((t: { name: string }) => t.name)).toEqual(['open'])
  expect((await ask('amy', 'query_table', { table: 'open' })).structuredContent.rows[0].link).toMatch(HOME)
  // 平台會替工具補占位的參數；沒有內容的不理會，有內容的要說是哪一個，不能當成沒看到。
  const filler = { extra_unreliable_p1: '{}' }
  expect((await ask('amy', 'list_tables', filler)).structuredContent.tables.map((t: { name: string }) => t.name)).toEqual(['open'])
  expect((await ask('amy', 'list_tables', { question: '有哪些表格' })).isError).toBeUndefined()
  expect((await ask('amy', 'query_table', { table: 'open', ...filler })).structuredContent.rows).toHaveLength(1)
  expect((await ask('amy', 'query_table', { table: 'open', onlyMine: true })).structuredContent.userMessage).toContain('不能寫「onlyMine」')
  expect((await ask('amy', 'query_table', { table: 'closed' })).isError).toBe(true)
  expect((await ask('amy', 'add_rows', { table: 'open', rows: [{ values: { id: 2, name: '不行' } }] })).structuredContent.code).toBe('apps.tabloom.NOT_ALLOWED')
  // 同樣的規則也用在 HTTP。
  expect((await send('GET', '/api/v1/tables', undefined, { 'x-person': 'amy' })).statusCode).toBe(200)
  expect((await send('GET', '/api/v1/tables')).statusCode).toBe(401)

  // 沒有勾選的不能做；平台不帶使用者來看時，列出全部的工具。
  const names = async (headers = {}) => (await rpc('tools/list', {}, headers)).json().result.tools.map((t: { name: string }) => t.name)
  const can = ['list_tables', 'query_table', 'get_row', 'list_changes', 'check_answer', 'tell_keeper', 'connect_guide', 'prepare_connection', 'find_files', 'open_file', 'list_measures', 'work_measure', 'suggest_measure', 'use_skill', 'write_skill']
  const more = ['add_rows', 'update_rows', 'create_table', 'change_fields', 'remove_rows', 'restore_rows', 'share_with', 'list_doubts', 'suggest_fixes']
  expect([(await names()).toSorted(), await names({ 'x-person': 'amy' })]).toEqual([[...can, ...more].toSorted(), can])
  const count = async () => (await pool.query(`select (select count(*)::int from ${SCHEMA}.open) as rows, (select count(*)::int from tabloom.key_changes) as changes`)).rows[0]
  const was = await count()
  for (const [name, args] of [['add_rows', { table: 'open', rows: [{ values: [{ field: 'name', value: '不行' }] }] }], ['update_rows', { table: 'open', rows: [{ id: '1', values: [{ field: 'name', value: '不行' }] }] }],
    ['create_table', { name: '新表', fields: [{ name: 'x', kind: 'text' }] }], ['list_doubts', {}], ['suggest_fixes', { table: 'open', suggestions: [{ item: 'x', do: 'ask', basis: 'x' }] }]] as const) {
    expect((await ask('amy', name, args)).structuredContent, name).toMatchObject({ code: 'apps.tabloom.NOT_ALLOWED', userMessage: expect.stringContaining('本人還沒有開放') })
  }
  for (const [method, path, body] of [['POST', '/tables/open/rows', { rows: [{ values: [{ field: 'name', value: 'x' }] }] }], ['PATCH', '/tables/open/rows', { rows: [{ id: '1', values: [{ field: 'name', value: 'x' }] }] }], ['POST', '/tables', { name: '新表', fields: [{ name: 'x', kind: 'text' }] }]] as const) {
    expect((await send(method, `/api/v1${path}`, body, { 'x-person': 'amy' })).statusCode, path).toBe(403)
  }
  expect(await count()).toEqual(was)
  expect(Object.keys((await send('GET', '/api/v1/openapi.json?can=write,create')).json().paths['/tables'])).toEqual(['get', 'post'])
  const told = await ask('amy', 'tell_keeper', { about: 'wrong', table: 'open', id: '1', changes: [{ field: 'name', value: '對的' }] })
  expect(told.isError).toBeUndefined()
  // AI 只拿得到連結，本人按了才送。
  expect((await send('GET', `/api/databases/${id}/reports`, undefined, me)).json()).toEqual([])
  expect((await send('POST', `/api/databases/${id}/ai-asks/send`, { ask: new URLSearchParams(told.structuredContent.link.split('?')[1]).get('change') }, me)).statusCode).toBe(200)
  expect((await send('GET', `/api/databases/${id}/reports`, undefined, me)).json()).toMatchObject([{ table: 'open', row: '1', ai: true }])
  expect((await pool.query(`select name from ${SCHEMA}.open where id = 1`)).rows[0].name).toBe('看得到')

  // 本人勾選以後可以送出修改，但要他按「對」才會寫入；沒有平台身分的網頁登入才能按。
  await send('POST', `/api/databases/${id}/my-keys`, { name: '助理', tables: ['open'], write: true, create: false, days: 30 }, me)
  expect(await names({ 'x-person': 'amy' })).toContain('update_rows')
  const sent = (await ask('amy', 'update_rows', { table: 'open', rows: [{ id: '1', values: [{ field: 'name', value: '改好' }] }] })).structuredContent
  const nameNow = async () => (await pool.query(`select name from ${SCHEMA}.open where id = 1`)).rows[0].name
  expect([sent.state, await nameNow()]).toEqual(['waiting', '看得到'])
  const change = `/api/databases/${id}/ai-changes/${/ai=(\d+)/.exec(sent.link)![1]}/accept`
  expect((await send('POST', change, {}, { 'x-person': 'amy' })).statusCode).toBe(401)
  expect((await send('POST', change, {}, me)).json().done).toBe(1)
  expect(await nameNow()).toBe('改好')
  expect((await ask('amy', 'update_rows', { table: 'closed', rows: [{ id: '1', values: [{ field: 'name', value: '改好' }] }] })).isError).toBe(true)
  expect((await ask('amy', 'create_table', { name: '新表', fields: [{ name: 'x', kind: 'text' }] })).structuredContent.code).toBe('apps.tabloom.NOT_ALLOWED')

  // 失效、別的登入服務發的、不是真人、沒用過 tabloom 的，都不行。
  people.set('gone', { active: false, preferred_username: 'amy' })
  people.set('other', { active: true, preferred_username: 'amy', iss: 'https://other.example.com' })
  people.set('robot', { active: true, preferred_username: 'service-account-x', iss: 'https://sso.example.com' })
  people.set('new', { active: true, preferred_username: 'newcomer', iss: 'https://sso.example.com' })
  for (const token of ['gone', 'other', 'robot']) expect((await ask(token)).structuredContent.code, token).toBe('apps.tabloom.NOT_SIGNED_IN')
  expect(await closed('new')).toContain('還沒有用過 tabloom')
  // 平台不會把金鑰轉過來；直接送來的也不收。
  expect(key.json()).toEqual({})
  await pool.query(`insert into tabloom.member_keys (database_id, user_id, name, token_hash, tables, expires_at) select database_id, user_id, 'x', sha256('tabloom_me_x'), tables, expires_at from tabloom.member_keys`)
  expect((await send('GET', '/api/v1/tables', undefined, { authorization: 'Bearer tabloom_me_x' })).statusCode).toBe(401)

  // 重新開放就取代以前的；到期或刪除後，不會退回以前比較大的範圍。
  const mine = `/api/databases/${id}/my-keys`
  await send('POST', mine, { name: '大', tables: ['open', 'closed'], write: true, create: false, days: 365 }, me)
  await send('POST', mine, { name: '小', tables: ['open'], write: false, create: false, days: 30 }, me)
  expect((await send('GET', mine, undefined, me)).json().keys.map((k: { name: string }) => k.name)).toEqual(['小'])
  expect((await pool.query('select from tabloom.member_keys where can_write or can_create')).rowCount).toBe(0)
  await pool.query('update tabloom.member_keys set expires_at = now()')
  expect(await closed('amy')).toContain('讓我的 AI 幫忙')
})

test('邀請同事時不產生設定密碼的連結', async () => {
  const me = as(await launch(amy))
  const { id } = (await send('GET', '/api/databases', undefined, me)).json()[0]
  const res = await send('POST', `/api/databases/${id}/members`, { email: 'cat@example.com' }, me)
  expect([res.statusCode, res.json().token]).toEqual([200, null])
  expect((await launch({ username: 'cat', ad: { email: 'cat@example.com' } })).json().me.email).toBe('cat@example.com')
})

test('負責人換人後，再登入就不是管理員；指定的管理員不受影響', async () => {
  const eve = { username: 'eve', ad: { email: 'eve@example.com' } }
  const before = await launch({ ...eve, roles: ['owner'] })
  expect((await send('GET', '/api/users', undefined, as(before))).statusCode).toBe(200)
  const after = await launch({ ...eve, roles: [] })
  expect([after.json().me.admin, (await send('GET', '/api/users', undefined, as(after))).statusCode]).toEqual([false, 403])
  expect((await send('GET', '/api/users', undefined, { 'x-tabloom-session': `owner.${as(after)['x-tabloom-session']}` })).statusCode).toBe(401)
  await tabloom.auth.invite('fay@example.com', true)
  expect((await launch({ username: 'fay', ad: { email: 'fay@example.com' }, roles: [] })).json().me.admin).toBe(true)
})

test('帳號重新發給別人時，不會接手前一個人的', async () => {
  // 登入服務沒有給編號：email 不同就擋下，開放給 AI 的也一起停。
  const amyNow = as(await launch(amy))
  await pool.query(`update tabloom.member_keys set expires_at = now() + interval '1 day'`)
  const blocked = await launch({ username: 'amy', ad: { email: 'newperson@example.com' }, roles: [] })
  expect([blocked.statusCode, blocked.json().error]).toEqual([403, expect.stringContaining('不能確定是同一個人')])
  expect((await send('GET', '/api/databases', undefined, amyNow)).statusCode).toBe(401)
  expect((await rpc('tools/call', { name: 'list_tables', arguments: {} }, { 'x-person': 'amy' })).json().result.structuredContent.tables).toEqual([])
  expect((await launch({ username: 'amy', ad: {} })).statusCode).toBe(403)

  // 有編號：同一個帳號、不同編號就是另一個人。
  const zoe = (sub: string, email: string) => {
    people.set(sub, { active: true, preferred_username: 'zoe', iss: 'https://sso.example.com', sub })
    return launch({ username: 'zoe', ad: { email }, access_token: sub })
  }
  const old = (await zoe('id-1', 'zoe@example.com')).json().me
  expect((await zoe('id-1', 'zoe.new@example.com')).json().me).toEqual(old)
  expect((await zoe('id-2', 'zoe2@example.com')).json().me.id).not.toBe(old.id)
  expect((await zoe('id-3', 'zoe@example.com')).json().error).toContain('另一個公司帳號')
  expect((await rpc('tools/call', { name: 'list_tables', arguments: {} }, { 'x-person': 'id-3' })).json().result.structuredContent.message).toContain('還沒有用過')
  // 平台說的帳號和票不是同一個人。
  expect((await launch({ username: 'ben', ad: { email: 'ben@example.com' }, access_token: 'id-1' })).statusCode).toBe(403)
})

test('只有 UPN 時不能用來連結帳號', async () => {
  expect((await launch({ username: 'upn', ad: { userPrincipalName: 'fay@example.com' } })).json().error).toContain('沒有 email')
})

test('平台的 AI 助手讀得到設定，不用登入', async () => {
  const seen = await send('GET', '/assistant.json')
  expect(seen.json()).toEqual({ name: '助手' })
  expect(assistantFromEnv({})).toBeNull()
  expect(() => assistantFromEnv({ ASSISTANT: '{' })).toThrow('ASSISTANT')
})

test('平台有回答問題的助手時，網頁寫明叫什麼；沒有設定就不提', async () => {
  const about = async (expert?: string) => {
    const made = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: { ...options, ...(expert && { expert }) } })
    const { body } = await made.app.inject({ url: '/', headers: FROM })
    await made.app.close()
    return JSON.parse(/name="tabloom-platform" content="([^"]*)"/.exec(body)![1]!.replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c))))
  }
  expect(await about('資料「小」幫手 <1>')).toMatchObject({ expert: '資料「小」幫手 <1>' })
  expect(await about()).not.toHaveProperty('expert')
})

test('設定少了什麼會說清楚', () => {
  expect(platformFromEnv({})).toBeNull()
  expect(() => platformFromEnv({ PLATFORM: '{' })).toThrow('不是正確的 JSON')
  expect(() => platformFromEnv({ PLATFORM: '{"launch":"t"}' })).toThrow('少了「userToken」')
  const names = JSON.stringify({ launch: 't', userToken: 'a', requestId: 'b', errorPrefix: 'c', errorSource: 'd', authority: 'A', clientId: 'B', clientSecret: 'C', redeem: 'D' })
  expect(() => platformFromEnv({ PLATFORM: names })).toThrow('環境變數 A')
  const url = 'https://a.example.com', given = { A: url, B: 'b', C: 'c', D: url }
  expect(platformFromEnv({ PLATFORM: names, ...given })).toMatchObject({ authority: url })
  expect(() => platformFromEnv({ PLATFORM: names.replace('{', '{"issuer":"E",'), ...given })).toThrow('環境變數 E')
})

test('沒有設定平台時和以前一樣', async () => {
  const plain = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  try {
    const get = (url: string, headers: Record<string, string> = {}) => plain.app.inject({ url, headers: { host: 'localhost:3000', ...headers } })
    expect((await get('/health')).statusCode).toBe(404)
    expect((await get('/api/me', { host: '127.0.0.1:1' })).statusCode).toBe(403)
    expect((await get('/api/databases')).json()).toEqual({ error: '請先登入。' })
    expect((await get('/api/v1/tables', { 'x-person': 'amy' })).statusCode).toBe(401)
    const { token } = await plain.auth.acceptInvite(await plain.auth.invite('dan@example.com', true), 'correct horse battery')
    expect((await get('/api/databases', { 'x-tabloom-session': token })).statusCode).toBe(401)
    expect((await get('/api/databases', { cookie: `tabloom_session=${token}` })).statusCode).toBe(200)
    expect((await get('/')).body).not.toContain('tabloom-platform')
  } finally { await plain.app.close() }
})

test('平台有給部門時才讀；有沒有設定，都看得到給了哪些欄位的名稱', async () => {
  const gus = { username: 'gus', ad: { email: 'gus@example.com', department: ' 業務部 ', title: '不能露出的內容' }, roles: ['owner'] }
  const plain = await launch(gus)
  const { rows: [none] } = await pool.query(`select company_at from tabloom.users where email = 'gus@example.com'`)
  expect(none.company_at).toBeNull()
  const news = (await send('GET', '/api/org', undefined, as(plain))).json()
  expect(news.source).toMatchObject({ reads: null, latest: null, fields: expect.arrayContaining(['ad.department', 'username']) })
  expect(JSON.stringify(news)).not.toContain('不能露出的內容')
  const other = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: { ...options, groups: 'ad.department' } })
  try {
    tickets.set('g', gus)
    expect((await other.app.inject({ method: 'POST', url: '/api/auth/launch', payload: { ticket: 'g' }, headers: { ...FROM, origin: 'https://portal.example.com' } })).statusCode).toBe(200)
    expect((await pool.query(`select company_groups from tabloom.users where email = 'gus@example.com'`)).rows).toEqual([{ company_groups: ['業務部'] }])
  } finally { await other.app.close() }
  expect(() => platformFromEnv({ PLATFORM: JSON.stringify({ launch: 'ticket', authority: 'A', clientId: 'A', clientSecret: 'A', redeem: 'A', userToken: 'X', requestId: 'X', errorPrefix: 'a', errorSource: 'a', groups: 'ad department' }), A: 'https://sso.example.com' })).toThrow('groups')
})

test('試用站：負責人第一次從平台打開就有示範資料；移除連線、清空資料庫，再打開就換成新的', async () => {
  await pool.query('delete from tabloom.databases; update tabloom.users set admin = false; drop schema if exists public cascade; create schema public')
  const other = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: options, playground: null })
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, headers = {}) => other.app.inject({ method, url: encodeURI(url), ...(payload && { payload }), headers: { ...FROM, origin: 'https://portal.example.com', ...headers } })
  const open = async (person: object) => { tickets.set('d', person); return as(await call('POST', '/api/auth/launch', { ticket: 'd' })) }
  const list = async (who: object) => (await call('GET', '/api/databases', undefined, who)).json() as { id: string; name: string }[]
  const names = async (who: object, id: string) => (await call('GET', `/api/databases/${id}/tables`, undefined, who)).json().tables.map((t: { name: string }) => t.name).sort()
  const story = STORY.map((t) => t.name).sort()
  try {
    await setUpTrial(other, pool, HOME, TEST_URL)
    // 一般同事先打開，不會替他建立。
    expect(await list(await open({ username: 'kim', ad: { email: 'kim@example.com' }, roles: [] }))).toEqual([])
    const nina = { username: 'nina', ad: { mail: 'nina@example.com' }, roles: ['owner'] }, who = await open(nina), [first, ...more] = await list(who)
    expect(more).toEqual([])
    expect(await names(who, first!.id)).toEqual(story)
    // 只移除連線，表格還在，再打開不會多放。
    await call('POST', `/api/databases/${first!.id}/tables`, { name: '舊的' }, who)
    await call('DELETE', `/api/databases/${first!.id}`, undefined, who)
    const kept = (await list(await open(nina)))[0]!
    expect(await names(who, kept.id)).toEqual([...story, '舊的'].sort())
    await call('DELETE', `/api/databases/${kept.id}`, undefined, who)
    await pool.query('drop schema public cascade; create schema public')
    const again = (await list(await open(nina)))[0]!
    expect(await names(who, again.id)).toEqual(story)
  } finally {
    await other.app.close()
    await pool.query('drop schema if exists public cascade; create schema public')
  }
}, 60_000)
