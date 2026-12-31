import { createServer, type AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { HOST, launch, newWorld } from './world.ts'

// 用拋棄式的 Keycloak 走過完整的公司帳號登入。只有假帳號，不要指向真正在用的 Keycloak。
const KEYCLOAK = process.env.KEYCLOAK_URL
const REALM = 'tabloom-test'
const PASSWORD = 'made-up-password'

async function keycloak<T = void>(method: string, path: string, body?: object): Promise<T> {
  const login = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'admin' }),
  })
  const { access_token: token } = await login.json() as { access_token: string }
  const res = await fetch(`${KEYCLOAK}/admin/realms${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  })
  if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`Keycloak ${method} ${path}：${res.status} ${await res.text()}`)
  return (res.headers.get('content-type')?.includes('json') ? await res.json() : undefined) as T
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
      clientId: 'tabloom', secret: 'made-up-secret', publicClient: false, standardFlowEnabled: true, directAccessGrantsEnabled: false, serviceAccountsEnabled: true,
      redirectUris: [`http://${HOST}:${port}/api/auth/oidc/callback`],
    }],
    users: [person('amy', true), person('bob', false), person('carol', true), { ...person('yj.chen', true), firstName: '怡君', lastName: '陳' }, { ...person('gone', true), enabled: false }],
  })
  browser = await launch()
  const company = { issuer: `${KEYCLOAK}/realms/${REALM}`, clientId: 'tabloom', clientSecret: 'made-up-secret' }
  world = await newWorld({ port, oidc: company, directory: company })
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
  await page.getByText('現在沒有你能看的資料').waitFor()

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

test.skipIf(!KEYCLOAK)('查同事：沒給權限時說得出來；給了 view-users 以後，沒登入過的人也用姓名找得到，停用的不列', async () => {
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  type Found = { people: { email: string; name: string | null }[]; directory: string }
  const ask = (path: string, body?: object) => page.evaluate(async ([path, body]) => (await fetch(path as string, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json(), [path, body] as const) as Promise<Found>
  const find = (q: string) => ask('/api/people/search', { q }), book = async () => (await ask('/api/people/book')).directory
  try {
    expect(await book()).toBe('denied')
    const one = async (path: string) => (await keycloak<{ id: string }[]>('GET', path))[0]!
    const client = await one(`/${REALM}/clients?clientId=tabloom`), manage = await one(`/${REALM}/clients?clientId=realm-management`)
    const robot = await keycloak<{ id: string }>('GET', `/${REALM}/clients/${client.id}/service-account-user`)
    const role = await keycloak<object>('GET', `/${REALM}/clients/${manage.id}/roles/view-users`)
    await keycloak('POST', `/${REALM}/users/${robot.id}/role-mappings/clients/${manage.id}`, [role])
    // 26.8.2 起，票要帶著這個範圍才進得了管理用的 API；更早的版本沒有這個範圍，也不用設。
    const scope = (await keycloak<{ id: string; name: string }[]>('GET', `/${REALM}/client-scopes`)).find((s) => s.name === 'kc-admin-api')
    if (scope) await keycloak('PUT', `/${REALM}/clients/${client.id}/default-client-scopes/${scope.id}`)
    // 舊的票還不知道多了權限；重新拿一張。
    await expect.poll(book, { timeout: 90_000, interval: 3000 }).toBe('on')
    for (const q of ['陳怡君', '怡君', 'yj.ch']) expect((await find(q)).people.map((p) => [p.email, p.name]), q).toEqual([['yj.chen@example.com', '陳怡君']])
    expect((await find('gone')).people).toEqual([])
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    await page.getByLabel('分享給誰').pressSequentially('怡君')
    await page.getByRole('option').getByText('yj.chen@example.com').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-directory.png` })
  } finally { await page.context().close() }
}, 120_000)
