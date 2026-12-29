import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { platformFromEnv, type PlatformOptions } from '../server/platform.ts'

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
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: options })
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
  expect(JSON.parse(content!.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))))).toEqual({ launch: 'ticket', home: HOME })
  expect(body).toContain('src="./assets/')
})

test('用平台的票登入，負責人就是系統管理員；票只能用一次', async () => {
  const res = await launch(amy)
  expect([res.statusCode, res.json().me]).toEqual([200, { id: expect.any(String), email: 'amy@example.com', admin: true }])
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

test('平台的 AI 只能用本人勾選過的表格與動作', async () => {
  const me = as(await launch(amy))
  const ask = async (token: string, name = 'list_tables', args: object = {}) => (await rpc('tools/call', { name, arguments: args }, { 'x-person': token })).json().result
  people.set('amy', { active: true, preferred_username: 'amy', iss: 'https://sso.example.com' })
  expect((await ask('amy')).structuredContent.userMessage).toContain('讓我的 AI 幫忙')

  const { id } = (await send('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }, me)).json()
  const key = await send('POST', `/api/databases/${id}/my-keys`, { name: '助理', tables: ['open'], write: false, create: false, days: 30 }, me)
  expect(key.statusCode).toBe(200)
  const seen = await ask('amy')
  expect(seen.isError).toBeUndefined()
  expect(seen.structuredContent.tables.map((t: { name: string }) => t.name)).toEqual(['open'])
  expect((await ask('amy', 'query_table', { table: 'open' })).structuredContent.rows[0].link).toMatch(HOME)
  expect((await ask('amy', 'query_table', { table: 'closed' })).isError).toBe(true)
  expect((await ask('amy', 'add_rows', { table: 'open', rows: [{ values: { id: 2, name: '不行' } }] })).structuredContent.code).toBe('apps.tabloom.NOT_ALLOWED')
  // 同樣的規則也用在 HTTP。
  expect((await send('GET', '/api/v1/tables', undefined, { 'x-person': 'amy' })).statusCode).toBe(200)
  expect((await send('GET', '/api/v1/tables')).statusCode).toBe(401)

  // 失效、別的登入服務發的、不是真人、沒用過 tabloom 的，都不行。
  people.set('gone', { active: false, preferred_username: 'amy' })
  people.set('other', { active: true, preferred_username: 'amy', iss: 'https://other.example.com' })
  people.set('robot', { active: true, preferred_username: 'service-account-x', iss: 'https://sso.example.com' })
  people.set('new', { active: true, preferred_username: 'newcomer', iss: 'https://sso.example.com' })
  for (const token of ['gone', 'other', 'robot']) expect((await ask(token)).structuredContent.code, token).toBe('apps.tabloom.NOT_SIGNED_IN')
  expect((await ask('new')).structuredContent.userMessage).toContain('還沒有用過 tabloom')
  // 平台不會把金鑰轉過來；直接送來的也不收。
  const direct = await send('GET', '/api/v1/tables', undefined, { authorization: `Bearer ${key.json().token}` })
  expect(direct.statusCode).toBe(401)
})

test('邀請同事時不產生設定密碼的連結', async () => {
  const me = as(await launch(amy))
  const { id } = (await send('GET', '/api/databases', undefined, me)).json()[0]
  const res = await send('POST', `/api/databases/${id}/members`, { email: 'cat@example.com' }, me)
  expect([res.statusCode, res.json().token]).toEqual([200, null])
  expect((await launch({ username: 'cat', ad: { email: 'cat@example.com' } })).json().me.email).toBe('cat@example.com')
})

test('設定少了什麼會說清楚', () => {
  expect(platformFromEnv({})).toBeNull()
  expect(() => platformFromEnv({ PLATFORM: '{' })).toThrow('不是正確的 JSON')
  expect(() => platformFromEnv({ PLATFORM: '{"launch":"t"}' })).toThrow('少了「userToken」')
  const names = JSON.stringify({ launch: 't', userToken: 'a', requestId: 'b', errorPrefix: 'c', errorSource: 'd', authority: 'A', clientId: 'B', clientSecret: 'C', redeem: 'D' })
  expect(() => platformFromEnv({ PLATFORM: names })).toThrow('環境變數 A')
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
