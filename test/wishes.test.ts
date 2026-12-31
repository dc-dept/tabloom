import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { platformFromEnv } from '../server/platform/platform.ts'
import { wishesFromEnv } from '../server/platform/wishes.ts'
import { versionLabel } from '../shared/platform/version.ts'

// 假的平台，加上一個假的收需求的服務；名稱都是編的，真的由 PLATFORM 與 WISHES 設定。
const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
const HOME = 'https://portal.example.com/open/tabloom/'
type Call = { headers: IncomingHttpHeaders; name: string; args: Record<string, unknown> }
let calls: Call[] = [], service = 0, valid = '', proof: string | undefined = 'proof-amy', status = 200, stream = false
let answer: (name: string) => object = () => ({})
const good = (name: string) => ({ structuredContent: name === 'put_draft' ? { kept: true, open_url: 'https://portal.example.com/open/ideas/?d=1' }
  : { wishes: [{ title: '標題太長', submitted_on: '2026-12-30', progress: '排進開發', waiting_for_you: false }, { title: '看不懂', submitted_on: '2026-12-29', progress: '等你回覆', waiting_for_you: true }], mine_url: 'https://evil.example.com/' } })

const portal = createServer(async (req, res) => {
  const json = (code: number, body: object) => { res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  let text = ''
  for await (const chunk of req) text += chunk
  if (req.url === '/redeem') return json(200, { username: JSON.parse(text).ticket, ad: { email: `${JSON.parse(text).ticket}@example.com` }, roles: [], proof })
  if (req.url === '/sso/protocol/openid-connect/token') return json(200, { access_token: valid = `service-${++service}`, expires_in: 300 })
  if (req.url === '/ideas') {
    if (req.headers.authorization !== `Bearer ${valid}`) return json(401, {})
    const { params } = JSON.parse(text)
    calls.push({ headers: req.headers, name: params.name, args: params.arguments })
    const message = { jsonrpc: '2.0', id: 1, result: answer(params.name) }
    if (!stream) return json(status, message)
    return void res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${JSON.stringify(message)}\n\n`)
  }
  json(404, {})
})

let tabloom: Awaited<ReturnType<typeof createApp>>
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await new Promise<void>((done) => portal.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${(portal.address() as AddressInfo).port}`
  const env = {
    PLATFORM: JSON.stringify({ launch: 'ticket', authority: 'SSO', clientId: 'ID', clientSecret: 'KEY', redeem: 'REDEEM', userToken: 'X-Person', requestId: 'X-Trace', errorPrefix: 'apps.', errorSource: 'apps', proof: 'proof' }),
    WISHES: JSON.stringify({ name: '點子箱', url: 'IDEAS', proofHeader: 'X-Proof', draft: 'put_draft', list: 'my_ideas' }),
    SSO: `${base}/sso`, ID: 'app', KEY: 'secret', REDEEM: `${base}/redeem`, IDEAS: `${base}/ideas`,
  }
  await pool.query('drop schema if exists tabloom cascade')
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: HOME, platform: platformFromEnv(env), wishes: wishesFromEnv(env) })
})
beforeEach(async () => { calls = []; answer = good; status = 200; stream = false; proof = 'proof-amy'; await pool.query('delete from tabloom.feedback') })
afterAll(async () => { await tabloom.app.close(); await pool.end(); portal.close() })

const send = (method: 'GET' | 'POST', url: string, payload?: object, headers: Record<string, string> = {}) => tabloom.app.inject({ method, url, ...(payload && { payload }), headers: { host: '127.0.0.1', ...headers } })
const launch = async (who = 'amy') => ({ 'x-tabloom-session': (await send('POST', '/api/auth/launch', { ticket: who })).json().token as string })
const say = (me: Record<string, string>, more: object = {}) => send('POST', '/api/feedback', { text: '標題太長', screen: 'grid', named: true, pool: true, ...more }, me)
const kept = async () => (await pool.query<{ text: string; user_id: string | null }>('select text, user_id from tabloom.feedback')).rows

// 有打包過才有版本。
const version = async () => { const { version: v } = (await send('GET', '/api/version')).json(); return versionLabel(v) }

test('用本人的身分放成草稿，附上畫面與步驟；tabloom 不另存一份', async () => {
  const built = await version()
  const res = await say(await launch(), { steps: ['screen.calendar', 'open.import'] })
  expect([res.statusCode, res.json()]).toEqual([200, { pool: { link: 'https://portal.example.com/open/ideas/?d=1' } }])
  expect(calls).toEqual([{ headers: expect.objectContaining({ 'x-proof': 'proof-amy' }), name: 'put_draft', args: { text: `標題太長\n\n（在「表格」，剛才用過：日曆、放進清單（貼上、匯入）${built ? `，tabloom ${built}` : ''}）` } }])
  expect(await kept()).toEqual([])
})

test('不留名、有截圖或沒有選那邊的，都留在 tabloom', async () => {
  const me = await launch()
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  for (const more of [{ named: false }, { shots: [png] }, { pool: false }]) expect((await say(me, more)).json()).toEqual({})
  expect(calls).toEqual([])
  expect(await kept()).toHaveLength(3)
})

test('那邊收不到時改由 tabloom 收，不會不見', async () => {
  const me = await launch()
  const broken: (() => void)[] = [() => { status = 500 }, () => { answer = () => ({ isError: true, structuredContent: { code: 'full' } }) }, () => { answer = () => ({ content: [{ type: 'text', text: '不是 JSON' }] }) }]
  for (const [i, make] of broken.entries()) {
    status = 200; answer = good; make()
    expect((await say(me)).json()).toEqual({ missed: true })
    expect(await kept()).toHaveLength(i + 1)
  }
  expect((await kept()).every((f) => f.user_id !== null)).toBe(true)
})

test('沒有拿到使用者證明就不呼叫，也不能用別人的或上一次的', async () => {
  await launch('amy')
  proof = undefined
  const ben = await launch('ben'), amy = await launch('amy')
  for (const who of [ben, amy]) expect((await say(who)).json()).toEqual({ missed: true })
  expect(calls).toEqual([])
  const progress = await send('GET', '/api/feedback/pool', undefined, amy)
  expect([progress.statusCode, progress.json().error]).toEqual([503, expect.stringContaining('從平台重新打開')])
})

test('看得到自己的進度；不是同一個平台的網址不給', async () => {
  const me = await launch()
  expect((await send('GET', '/api/feedback', undefined, me)).json()).toMatchObject({ pool: '點子箱' })
  const seen = await send('GET', '/api/feedback/pool', undefined, me)
  expect(seen.json()).toEqual({ link: null, items: [{ title: '標題太長', on: '2026-12-30', progress: '排進開發', waiting: false }, { title: '看不懂', on: '2026-12-29', progress: '等你回覆', waiting: true }] })
  expect((await send('GET', '/api/feedback/pool')).statusCode).toBe(401)
})

test('事件串流、只有文字的回答都讀得懂；服務的票過期會重拿', async () => {
  const me = await launch()
  stream = true
  expect((await say(me)).json().pool.link).toContain('/open/ideas/')
  stream = false
  answer = (name) => ({ content: [{ type: 'text', text: JSON.stringify(good(name).structuredContent) }] })
  valid = '被收回'
  expect((await say(me)).json().pool.link).toContain('/open/ideas/')
})

test('步驟只收認得的代號，加起來太長會請他縮短', async () => {
  const me = await launch()
  expect((await say(me, { steps: ['客戶資料'] })).statusCode).toBe(400)
  expect((await say(me, { text: '長'.repeat(2000), steps: [] })).json().error).toContain('太長')
})

test('設定寫錯時說得出是哪裡；沒有設定就不啟用', () => {
  expect(wishesFromEnv({})).toBeNull()
  expect(() => wishesFromEnv({ WISHES: '{' })).toThrow('不是正確的 JSON')
  expect(() => wishesFromEnv({ WISHES: '{"name":"點子箱"}' })).toThrow('少了「url」')
  expect(() => wishesFromEnv({ WISHES: JSON.stringify({ name: '點子箱', url: 'IDEAS' }), IDEAS: 'x' })).toThrow('完整的網址')
})
