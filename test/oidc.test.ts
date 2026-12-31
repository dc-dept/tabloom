import { generateKeyPairSync, createHash, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 用最小的登入服務代替 Keycloak，才能產生各種不正常的回應。
const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const { privateKey: wrongKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')

let issuer = ''
let person: Record<string, unknown> = {}
let forge: { claims?: object; key?: typeof privateKey } = {}
const codes = new Map<string, URLSearchParams>()

const provider = createServer(async (req, res) => {
  const json = (body: object, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  if (req.url === '/.well-known/openid-configuration') {
    return json({
      issuer, authorization_endpoint: `${issuer}auth`, token_endpoint: `${issuer}token`, jwks_uri: `${issuer}jwks`, end_session_endpoint: `${issuer}logout`,
      response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
    })
  }
  if (req.url === '/jwks') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] })
  let text = ''
  for await (const chunk of req) text += chunk
  const body = new URLSearchParams(text)
  const asked = codes.get(body.get('code') ?? '')
  codes.delete(body.get('code') ?? '')
  const challenge = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
  if (!asked || asked.get('code_challenge') !== challenge || asked.get('redirect_uri') !== body.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400)
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ iss: issuer, aud: 'tabloom', iat: now, exp: now + 60, nonce: asked.get('nonce'), ...person, ...forge.claims })}`
  const signature = sign('sha256', Buffer.from(unsigned), forge.key ?? privateKey).toString('base64url')
  json({ access_token: 'a', token_type: 'Bearer', expires_in: 60, id_token: `${unsigned}.${signature}` })
})

type Tabloom = Awaited<ReturnType<typeof createApp>>
let tabloom: Tabloom
let trusting: Tabloom
/** 會讀部門的。 */
let grouped: Tabloom
const PASSWORD = 'correct horse battery'
const host = 'localhost:3000'

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done))
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/`
  await pool.query('drop schema if exists tabloom cascade')
  const options = { pool, secret: 'x'.repeat(32), url: `http://${host}` }
  const oidc = { issuer, clientId: 'tabloom', clientSecret: 'secret' }
  tabloom = await createApp({ ...options, oidc })
  trusting = await createApp({ ...options, oidc: { ...oidc, trustEmail: true } })
  grouped = await createApp({ ...options, oidc: { ...oidc, groupsClaim: 'dept' } })
})
beforeEach(async () => { forge = {}; await pool.query('delete from tabloom.users; delete from tabloom.invites') })
afterAll(async () => { await tabloom.app.close(); await trusting.app.close(); await grouped.app.close(); await pool.end(); provider.close() })

const cookies = (res: { cookies: { name: string; value: string }[] }) => res.cookies.filter((c) => c.value).map((c) => `${c.name}=${c.value}`).join('; ')

async function begin(on = tabloom, to = '') {
  const res = await on.app.inject({ url: `/api/auth/oidc/login?to=${encodeURIComponent(to)}`, headers: { host } })
  const asked = new URL(res.headers.location as string).searchParams
  const code = randomBytes(8).toString('hex')
  codes.set(code, asked)
  return { cookie: cookies(res), asked, back: `/api/auth/oidc/callback?code=${code}&state=${asked.get('state')}` }
}
async function finish(back: string, cookie: string, on = tabloom) {
  const res = await on.app.inject({ url: back, headers: { host, cookie } })
  const session = res.cookies.find((c) => c.name === 'tabloom_session')
  return { to: (res.headers.location as string).replace(`http://${host}/`, ''), cookie: session ? `tabloom_session=${session.value}` : null, maxAge: session?.maxAge }
}
async function signIn(who: Record<string, unknown>, on = tabloom) {
  person = who
  const { back, cookie } = await begin(on)
  return finish(back, cookie, on)
}
const get = async (url: string, cookie: string | null) => (await tabloom.app.inject({ url, headers: { host, cookie: cookie ?? '' } })).json()
const amy = { sub: 'amy-1', email: 'Amy@example.com', email_verified: true }

test('第一次登入自動建立帳號，但看不到任何資料，也不是管理員', async () => {
  const first = await signIn(amy)
  expect(first).toMatchObject({ to: '', maxAge: 86400 })
  const { me, companySignIn } = await get('/api/me', first.cookie)
  expect(me).toMatchObject({ email: 'amy@example.com', admin: false })
  expect(companySignIn).toBe(true)
  expect(await get('/api/databases', first.cookie)).toEqual([])
  // email 改了仍然是同一個人。
  expect((await get('/api/me', (await signIn({ ...amy, email: 'amy.new@example.com' })).cookie)).me).toEqual(me)
})

test('登入後回到原本要看的地方，不會被帶到別的網站', async () => {
  person = amy
  for (const [to, expected] of [['3/%E5%AE%A2%E6%88%B6', '#3/%E5%AE%A2%E6%88%B6'], ['//evil.example', '#//evil.example']] as const) {
    const { back, cookie } = await begin(tabloom, to)
    expect((await finish(back, cookie)).to).toBe(expected)
  }
})

test('連結到同一個 email 的既有帳號，密碼仍然可以用', async () => {
  await tabloom.auth.acceptInvite(await tabloom.auth.invite('amy@example.com', true), PASSWORD)
  expect((await get('/api/me', (await signIn(amy)).cookie)).me).toMatchObject({ email: 'amy@example.com', admin: true })
  await tabloom.auth.login('amy@example.com', PASSWORD, 'ip')
  expect((await pool.query('select from tabloom.users')).rowCount).toBe(1)
})

test('沒有驗證過的 email 不能取得別人的帳號', async () => {
  await tabloom.auth.acceptInvite(await tabloom.auth.invite('amy@example.com', true), PASSWORD)
  for (const verified of [false, undefined, 'true']) {
    expect(await signIn({ ...amy, email_verified: verified })).toMatchObject({ to: '#sign-in/email', cookie: null })
  }
  expect(await signIn({ sub: 'x' })).toMatchObject({ to: '#sign-in/email', cookie: null })
  // 管理者確認過使用者不能自己改 email 時，才相信它。
  expect((await signIn({ ...amy, email_verified: false }, trusting)).cookie).not.toBeNull()
})

test('email 換人使用時，不會接手前一個人的帳號', async () => {
  await signIn(amy)
  expect(await signIn({ ...amy, sub: 'amy-2' })).toMatchObject({ to: '#sign-in/conflict', cookie: null })
  // 換了一套登入服務，才可以重新連結。
  await pool.query(`update tabloom.users set oidc_issuer = 'https://old.example.com'`)
  expect((await signIn({ ...amy, sub: 'amy-2' })).cookie).not.toBeNull()
})

test('停用的帳號不能登入，也不能重新連結', async () => {
  await tabloom.auth.acceptInvite(await tabloom.auth.invite('amy@example.com', false), PASSWORD)
  await pool.query('update tabloom.users set active = false')
  expect(await signIn(amy)).toMatchObject({ to: '#sign-in/inactive', cookie: null })
  await pool.query('update tabloom.users set active = true')
  await signIn(amy)
  await pool.query('update tabloom.users set active = false')
  expect(await signIn(amy)).toMatchObject({ to: '#sign-in/inactive', cookie: null })
})

test('不是這個瀏覽器開始的登入，或偽造的身分，都會被拒絕', async () => {
  person = amy
  const mine = await begin()
  const other = await begin()
  expect(await finish(mine.back, '')).toMatchObject({ to: '#sign-in/expired', cookie: null })
  expect(await finish(mine.back, 'tabloom_oidc=abc')).toMatchObject({ to: '#sign-in/expired', cookie: null })
  expect(await finish(mine.back, other.cookie)).toMatchObject({ to: '#sign-in/failed', cookie: null })
  for (const bad of [{ key: wrongKey }, { claims: { nonce: 'x' } }, { claims: { aud: 'other' } }, { claims: { iss: 'https://evil.example' } }, { claims: { exp: 1 } }]) {
    forge = bad
    expect(await signIn(amy)).toMatchObject({ to: '#sign-in/failed', cookie: null })
  }
  expect((await pool.query('select from tabloom.users')).rowCount).toBe(0)
})

test('取消登入與登入服務故障時說明原因，密碼登入不受影響', async () => {
  const { asked, cookie } = await begin()
  expect(await finish(`/api/auth/oidc/callback?error=access_denied&state=${asked.get('state')}`, cookie)).toMatchObject({ to: '#sign-in/cancelled' })

  const down = await createApp({ pool, secret: 'x'.repeat(32), url: `http://${host}`, oidc: { issuer: 'http://127.0.0.1:1/', clientId: 'a', clientSecret: 'b' } })
  const res = await down.app.inject({ url: '/api/auth/oidc/login', headers: { host } })
  expect(res.headers.location).toBe(`http://${host}/#sign-in/unavailable`)
  await down.auth.acceptInvite(await down.auth.invite('admin@example.com', true), PASSWORD)
  await down.auth.login('admin@example.com', PASSWORD, 'ip')
  await down.app.close()
})

test('登出時一起登出登入服務，用密碼登入的人則不必', async () => {
  person = amy
  const { back, cookie } = await begin()
  const res = await tabloom.app.inject({ url: back, headers: { host, cookie } })
  const out = await tabloom.app.inject({ method: 'POST', url: '/api/logout', payload: {}, headers: { host, cookie: cookies(res) } })
  expect(out.json()).toEqual({ next: '/api/logout/company' })
  expect((await get('/api/me', cookies(res))).me).toBeNull()
  const next = new URL((await tabloom.app.inject({ url: '/api/logout/company', headers: { host, cookie: cookies(res) } })).headers.location as string)
  expect(next.pathname).toBe('/logout')
  expect(next.searchParams.get('post_logout_redirect_uri')).toBe(`http://${host}/api/auth/oidc/callback`)
  expect(next.searchParams.get('id_token_hint')).toMatch(/^ey/)
  expect((await tabloom.app.inject({ url: '/api/auth/oidc/callback', headers: { host } })).headers.location).toBe(`http://${host}/`)

  const { token } = await tabloom.auth.acceptInvite(await tabloom.auth.invite('amy@example.com', false), PASSWORD)
  const local = await tabloom.app.inject({ method: 'POST', url: '/api/logout', payload: {}, headers: { host, cookie: `tabloom_session=${token}` } })
  expect(local.json()).toEqual({ next: null })
})

test('登入服務要用 https；沒有設定時不提供公司帳號登入', async () => {
  const options = { pool, secret: 'x'.repeat(32), url: `http://${host}` }
  await expect(createApp({ ...options, oidc: { issuer: 'http://sso.example.com', clientId: 'a', clientSecret: 'b' } })).rejects.toThrow('https')
  const plain = await createApp(options)
  expect((await plain.app.inject({ url: '/api/me', headers: { host } })).json()).toEqual({ me: null, companySignIn: false, ordering: false, voice: false, brand: { name: '', color: null, logo: null } })
  expect((await plain.app.inject({ url: '/api/auth/oidc/login', headers: { host } })).statusCode).toBe(404)
  await plain.app.close()
})

test('部門跟著每次登入更新；沒有設定要讀就不記，給的不是文字也不會出錯', async () => {
  const saved = async () => (await pool.query('select company_groups as g from tabloom.users')).rows[0].g
  await signIn({ ...amy, dept: ['業務部'] })
  expect(await saved()).toEqual([])
  await signIn({ ...amy, dept: ['業務部', ' 專案A ', '業務部', 3, null, { a: 1 }] }, grouped)
  expect(await saved()).toEqual(['業務部', '專案A'])
  await signIn({ ...amy, dept: '研發部' }, grouped)
  expect(await saved()).toEqual(['研發部'])
  // 離開所有部門時，登入服務常常整個欄位都不給。
  await signIn(amy, grouped)
  expect(await saved()).toEqual([])
})

test('放在網站的子路徑時，轉址、cookie 與給別的程式的網址都帶著路徑', async () => {
  // 前面的反向代理拿掉 /apps/tabloom 才轉過來，所以要求的路由和平常一樣。
  const home = `http://${host}/apps/tabloom/`
  const under = await createApp({ pool, secret: 'x'.repeat(32), url: home.slice(0, -1), oidc: { issuer, clientId: 'tabloom', clientSecret: 'secret' } })
  try {
    const paths = (res: { cookies: { name: string; path?: string }[] }) => Object.fromEntries(res.cookies.map((c) => [c.name, c.path]))
    person = { sub: 'sub-path', email: 'path@example.com', email_verified: true }
    const asked = await under.app.inject({ url: '/api/auth/oidc/login?to=1', headers: { host } })
    expect(paths(asked)).toEqual({ tabloom_oidc: '/apps/tabloom/api/auth/oidc/callback' })
    const query = new URL(asked.headers.location as string).searchParams
    expect(query.get('redirect_uri')).toBe(`${home}api/auth/oidc/callback`)
    codes.set('under', query)
    const back = await under.app.inject({ url: `/api/auth/oidc/callback?code=under&state=${query.get('state')}`, headers: { host, cookie: cookies(asked) } })
    expect(back.headers.location).toBe(`${home}#1`)
    expect(paths(back)).toMatchObject({ tabloom_session: '/apps/tabloom/', tabloom_company: '/apps/tabloom/api/logout' })
    // 重新整理之後還是登入的。
    expect((await under.app.inject({ url: '/api/me', headers: { host, cookie: cookies(back) } })).json().me).toMatchObject({ email: 'path@example.com' })

    const out = await under.app.inject({ method: 'POST', url: '/api/logout', payload: {}, headers: { host, cookie: cookies(back) } })
    expect(out.json()).toEqual({ next: '/apps/tabloom/api/logout/company' })
    expect(paths(out)).toEqual({ tabloom_session: '/apps/tabloom/' })
    const end = await under.app.inject({ url: '/api/logout/company', headers: { host, cookie: cookies(back) } })
    expect(new URL(end.headers.location as string).searchParams.get('post_logout_redirect_uri')).toBe(`${home}api/auth/oidc/callback`)
    expect((await under.app.inject({ url: '/api/auth/oidc/callback', headers: { host } })).headers.location).toBe(home)

    expect((await under.app.inject({ url: '/api/v1/openapi.json', headers: { host } })).json().servers).toEqual([{ url: `${home}api/v1` }])
    // 主機名稱與來源照樣檢查。
    expect((await under.app.inject({ url: '/api/me', headers: { host: 'other.example.com' } })).statusCode).toBe(403)
    expect((await under.app.inject({ method: 'POST', url: '/api/logout', payload: {}, headers: { host, origin: 'http://other.example.com' } })).statusCode).toBe(403)
  } finally { await under.app.close() }
})
