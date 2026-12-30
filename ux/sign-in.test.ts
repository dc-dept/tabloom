import { createServer, type AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { HOST, launch, newWorld } from './world.ts'

// 用拋棄式的 Keycloak 走過完整的公司帳號登入。只有假帳號，不要指向真正在用的 Keycloak。
const KEYCLOAK = process.env.KEYCLOAK_URL
const REALM = 'tabloom-test'
const PASSWORD = 'made-up-password'

async function keycloak(method: string, path: string, body?: object) {
  const login = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'admin' }),
  })
  const { access_token: token } = await login.json() as { access_token: string }
  const res = await fetch(`${KEYCLOAK}/admin/realms${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  })
  if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`Keycloak ${method} ${path}：${res.status} ${await res.text()}`)
}

const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => done(port))
  })
})

const person = (username: string, emailVerified: boolean) => ({
  username, email: `${username}@example.com`, emailVerified, firstName: username, lastName: 'Test', enabled: true,
  credentials: [{ type: 'password', value: PASSWORD, temporary: false }],
})

let browser: Browser
let world: Awaited<ReturnType<typeof newWorld>>

beforeAll(async () => {
  if (!KEYCLOAK) return
  const port = await freePort()
  await keycloak('DELETE', `/${REALM}`)
  await keycloak('POST', '', {
    realm: REALM, enabled: true,
    clients: [{
      clientId: 'tabloom', secret: 'made-up-secret', publicClient: false, standardFlowEnabled: true, directAccessGrantsEnabled: false,
      redirectUris: [`http://${HOST}:${port}/api/auth/oidc/callback`],
    }],
    users: [person('amy', true), person('bob', false), person('carol', true)],
  })
  browser = await launch()
  world = await newWorld({ port, oidc: { issuer: `${KEYCLOAK}/realms/${REALM}`, clientId: 'tabloom', clientSecret: 'made-up-secret' } })
}, 60_000)
// 先關瀏覽器：它先連好、還沒用到的連線會讓伺服器等很久才關得掉。
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

const newPage = async () => (await browser.newContext({ locale: 'zh-TW' })).newPage()
async function signIn(page: Page, username: string, from = world.origin) {
  await page.goto(from)
  await page.getByText('用公司帳號登入').click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(PASSWORD)
  await page.locator('#kc-login').click()
}

test.skipIf(!KEYCLOAK)('公司帳號：第一次登入看不到資料，受邀後看得到，從連結登入會回到同一處，登出後可以換人', async () => {
  const page = await newPage()
  await signIn(page, 'amy')
  await page.getByText('還沒有人和你分享資料').waitFor()

  await world.call('POST', '/members', { email: 'amy@example.com', access: 'view' })
  await page.reload()
  await page.getByRole('region', { name: '首頁', exact: true }).waitFor()
  await page.locator('.sidebar').getByText('工作', { exact: true }).click()
  await page.getByRole('heading', { name: '工作' }).waitFor()
  const place = page.url()

  await page.getByRole('button', { name: /你的帳號與設定/ }).click()
  await page.getByText('登出', { exact: true }).click()
  await page.getByText('用公司帳號登入').waitFor()
  await signIn(page, 'carol')
  await page.locator('.side-foot').getByText('carol@example.com').waitFor()

  // 同事傳來的連結，登入後直接打開。
  const other = await newPage()
  await signIn(other, 'amy', place)
  await other.getByRole('heading', { name: '工作' }).waitFor()
  expect(other.url()).toBe(place)
}, 60_000)

test.skipIf(!KEYCLOAK)('公司帳號：email 沒有驗證過的人不能登入，可以換另一個帳號', async () => {
  const page = await newPage()
  await signIn(page, 'bob')
  await page.getByText('沒有可以確認的 email').waitFor()
  expect((await world.pool.query(`select from tabloom.users where email = 'bob@example.com'`)).rowCount).toBe(0)
  await page.getByText('換另一個公司帳號').click()
  await page.getByText('用公司帳號登入').waitFor()
  await signIn(page, 'carol')
  await page.locator('.side-foot').getByText('carol@example.com').waitFor()
}, 60_000)
