import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { HOST, launch } from './world.ts'

// 假的應用程式平台：把 tabloom 放在 /apps/tabloom/ 底下，用外面的頁面 /open/tabloom/ 包起來，每次打開給一張新的票。
const DATABASE = process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux'
const INNER = '/apps/tabloom', OUTER = '/open/tabloom/'
const tickets = new Map<string, object>()
let who = 'amy', inner = 0
const strays: string[] = []

const portal = createServer((req, res) => {
  const url = req.url!
  const json = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  if (url === '/sso/protocol/openid-connect/token') return json(200, { access_token: 'service', expires_in: 300 })
  if (url === '/redeem') {
    let text = ''
    req.on('data', (c) => { text += c }).on('end', () => {
      const { ticket } = JSON.parse(text) as { ticket: string }
      const person = tickets.get(ticket)
      tickets.delete(ticket)
      json(person ? 200 : 410, person ?? {})
    })
    return
  }
  if (url === OUTER) {
    const ticket = randomUUID()
    tickets.set(ticket, { username: who, ad: { email: `${who}@example.com` }, roles: who === 'amy' ? ['owner'] : [] })
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>平台</title><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe></iframe>
      <script>document.querySelector('iframe').src = '${INNER}/?ticket=${ticket}' + location.hash</script>`)
    return
  }
  if (!url.startsWith(`${INNER}/`)) { if (url !== '/favicon.ico') strays.push(url); return json(404, {}) }
  req.pipe(request({ host: '127.0.0.1', port: inner, method: req.method, path: url.slice(INNER.length), headers: { ...req.headers, host: `127.0.0.1:${inner}` } }, (answer) => {
    res.writeHead(answer.statusCode!, answer.headers)
    answer.pipe(res)
  }))
})

const PLATFORM = (port: number | string) => ({
  launch: 'ticket', authority: `http://127.0.0.1:${port}/sso`, clientId: 'app', clientSecret: 'secret', redeem: `http://127.0.0.1:${port}/redeem`,
  userToken: 'x-person', requestId: 'x-trace', errorPrefix: 'apps.tabloom.', errorSource: 'apps',
})

let browser: Browser
let home = ''
let tabloom: Awaited<ReturnType<typeof createApp>>
const pool = createPool({ connectionString: DATABASE })
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade; drop schema if exists public cascade; create schema public')
  await pool.query(`create table "設備" (id int generated always as identity primary key, "名稱" text); insert into "設備" ("名稱") values ('投影機'), ('筆電');
    create table "廠商" (id int generated always as identity primary key, "名稱" text, "聯絡人" text, "電話" text, "備註" text);
    insert into "廠商" ("名稱", "聯絡人", "電話") select '示範廠商 ' || i, '業務部王小明與陳小華', '02-0000-0000' from generate_series(1, 40) i`)
  await new Promise<void>((done) => portal.listen(0, '127.0.0.1', done))
  const { port } = portal.address() as AddressInfo
  home = `http://${HOST}:${port}${OUTER}`
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: home, platform: PLATFORM(port) })
  // 新手導覽另外測，這裡當作都看過了。
  await pool.query(`alter table tabloom.users alter column display set default '{"toured":[]}'`)
  await tabloom.app.listen({ port: 0, host: '127.0.0.1' })
  inner = (tabloom.app.server.address() as AddressInfo).port
  browser = await launch()
}, 60_000)
afterAll(async () => { await browser?.close(); portal.closeAllConnections(); portal.close(); await tabloom?.app.close(); await pool.end() })

test('放在平台底下：打開就登入，重新整理還在同一張表，瀏覽器裡不留下登入與內容', async () => {
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1200, height: 760 } })
  await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
  const page = await context.newPage()
  page.on('pageerror', (e) => console.error(e.stack))
  const app = page.frameLocator('iframe')
  await page.goto(home)
  await app.locator('.side-foot').getByText('amy@example.com').waitFor()
  expect(await app.getByText('登出', { exact: true }).count()).toBe(0)
  expect(page.frames()[1]!.url()).not.toContain('ticket')

  // 用畫面自己的登入代碼建立資料庫的連線，比較快。
  const { rows: [amy] } = await pool.query<{ id: string }>('select id::text from tabloom.users')
  const { token } = await tabloom.auth.startSession(amy!.id)
  const to = new URL(DATABASE)
  const made = await tabloom.app.inject({ method: 'POST', url: '/api/databases', headers: { 'x-tabloom-session': token },
    payload: { name: '公司資料', host: to.hostname, port: Number(to.port || 5432), database: to.pathname.slice(1), schema: 'public', ssl: 'disable', username: to.username, password: to.password } })
  expect(made.statusCode).toBe(200)
  const { id } = made.json()

  // 別人傳來的連結，直接到那一張表。
  await page.goto(`${home}#${id}/${encodeURIComponent('設備')}`)
  await page.reload()
  await app.getByRole('grid').getByText('投影機').waitFor()
  await app.getByText('筆電').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('平板')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await pool.query('select from "設備" where "名稱" = \'平板\'')).rowCount).toBe(1)

  // 開放給 AI 時不必複製金鑰。
  await app.getByRole('button', { name: /你的帳號與設定/ }).click()
  await app.getByText('讓我的 AI 幫忙').first().click()
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ai.png` })
  await app.getByRole('button', { name: '開放給 AI' }).waitFor()
  // 平台的 AI 只能查詢，不出現不會生效的勾選。
  await app.getByText('再替你告訴維護的人').waitFor()
  expect(await app.getByText('新增與修改資料').count()).toBe(0)

  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))
  expect(kept).not.toMatch(/平板|投影機|session/)
  expect(strays).toEqual([])
  await context.close()
}, 60_000)

test('有新版時按更新：不跳出外框、不必重新登入，填到一半的還在', async () => {
  const { rows: [amy] } = await pool.query<{ id: string }>("select id::text from tabloom.users where email = 'amy@example.com'")
  const { rows: [db] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
  expect(amy && db).toBeTruthy()
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1200, height: 760 } })
  await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
  const page = await context.newPage(), app = page.frameLocator('iframe')
  page.setDefaultTimeout(8000)
  await page.goto(`${home}#${db!.id}/${encodeURIComponent('設備')}`)
  await app.getByRole('grid').getByText('投影機').click()
  await page.keyboard.press('Space')
  await app.locator('.panel').getByLabel('名稱').fill('更新前打的')
  await page.route('**/api/version', (route) => route.fulfill({ json: { version: { id: 'abcdef012345', at: '2027-01-05T01:30:00.000Z', commit: '' } } }))
  await page.frames()[1]!.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await app.getByText('網站有新版').waitFor({ timeout: 20_000 })
  await page.unroute('**/api/version')
  const born = () => Promise.all([page.evaluate(() => performance.timeOrigin), page.frames()[1]!.evaluate(() => performance.timeOrigin)]).catch(() => null)
  const [outer, frame] = (await born())!, issued = tickets.size
  await app.locator('.new-version').getByRole('button', { name: '更新' }).click()
  await expect.poll(async () => (await born())?.[1] ?? frame).not.toBe(frame)
  await app.locator('.side-foot').getByText('amy@example.com').waitFor()
  await app.getByRole('button', { name: '繼續填' }).click()
  await expect.poll(() => app.locator('.panel').getByLabel('名稱').inputValue()).toBe('更新前打的')
  expect((await born())![0]).toBe(outer)
  expect(tickets.size).toBe(issued)
  // 帶過去的登入馬上清掉，哪裡都不留。
  const left = () => JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }, document.cookie, location.href])
  expect(await page.frames()[1]!.evaluate(left)).not.toMatch(/carried|session|更新前打的/)
  await context.close()
}, 60_000)

test('平台右下角的浮動按鈕蓋不到「儲存」與說明的最後一行；大螢幕上內容不被切掉，也不用左右捲', async () => {
  who = 'amy'
  const CORNER = 140
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1440, height: 760 } })
  await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
  const page = await context.newPage(); page.setDefaultTimeout(8000)
  const app = page.frameLocator('iframe')
  const { rows: [db] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
  await page.goto(`${home}#${db!.id}/${encodeURIComponent('廠商')}`)
  const grid = app.getByRole('grid')
  await grid.getByText('示範廠商 1', { exact: true }).waitFor()

  // 捲到底時，最後一筆在按鈕上面。
  await app.locator('.grid').evaluate((e) => { e.scrollTop = e.scrollHeight })
  const last = (await grid.getByText('示範廠商 40', { exact: true }).boundingBox())!
  expect(last.y + last.height).toBeLessThan(760 - CORNER + 40)
  await app.locator('.grid').evaluate((e) => { e.scrollTop = 0 })

  await grid.locator('tbody tr').first().hover()
  await app.getByRole('button', { name: /打開/ }).first().click()
  const save = (await app.locator('aside.panel').getByRole('button', { name: '儲存', exact: true }).boundingBox())!
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/save.png` })
  expect(save.y + save.height).toBeLessThanOrEqual(760 - CORNER + 40)

  await page.setViewportSize({ width: 2560, height: 1300 })
  await page.reload()
  await grid.getByText('示範廠商 1', { exact: true }).waitFor()
  await app.getByRole('button', { name: '怎麼用' }).filter({ visible: true }).first().click()
  const help = app.locator('aside.help')
  await help.evaluate((e) => { e.scrollTop = e.scrollHeight })
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/help.png` })
  const end = (await help.locator(':scope > :last-child').boundingBox())!
  expect(end.y + end.height).toBeLessThanOrEqual(1300 - CORNER + 1)
  await expect.poll(() => app.locator('.grid').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  expect(await grid.getByText('業務部王小明與陳小華').first().evaluate((e) => [e, ...e.querySelectorAll('*'), e.closest('td')!].some((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1))).toBe(false)
  await context.close()
}, 60_000)

test('票已經用過時請他重新打開，不出現密碼欄位', async () => {
  who = 'ben'
  const page = await browser.newPage()
  await page.goto(new URL(`${INNER}/?ticket=used`, home).href)
  await page.getByText('已經用過或過期').waitFor()
  expect(await page.locator('input').count()).toBe(0)
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/expired.png` })
  // 直接打開、沒有票時也一樣。
  await page.goto(new URL(`${INNER}/`, home).href)
  await page.getByText('請重新打開 tabloom').waitFor()
  await page.goto(home)
  await page.frameLocator('iframe').getByText('ben@example.com').first().waitFor()
  await page.close()
}, 60_000)

test('平台有回答問題的助手時只留一個問的地方：看不到問問看，說明教人去問它', async () => {
  const expert = '資料小幫手', before = inner
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: home, platform: { ...PLATFORM(new URL(home).port), expert } })
  await made.app.listen({ port: 0, host: '127.0.0.1' })
  inner = (made.app.server.address() as AddressInfo).port
  who = 'amy'
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1200, height: 760 } })
  await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
  const page = await context.newPage(), app = page.frameLocator('iframe')
  const { rows: [db] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
  try {
    await page.goto(`${home}#${db!.id}/${encodeURIComponent('設備')}`)
    await app.getByRole('grid').getByText('筆電').or(app.getByRole('grid').getByText('平板')).first().waitFor()
    await app.getByRole('button', { name: '找所有表格' }).click()
    await app.getByRole('searchbox').or(app.getByRole('textbox')).first().fill('投影機')
    await app.getByText('投影機').first().waitFor()
    expect(await app.getByText(/問問看|用一句話問/).count()).toBe(0)
    await page.goto(`${home}#${db!.id}/${encodeURIComponent('設備')}`); await page.reload()
    await app.getByRole('grid').waitFor()
    await app.locator('.help-button:visible').first().click()
    const guide = app.locator('.help details', { hasText: '用一句話問' }).first()
    await guide.locator('summary').click()
    await guide.getByText(`問「${expert}」`).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/expert.png` })
    expect(await app.locator('.help').textContent()).not.toContain('問問看')
    await guide.getByRole('button', { name: '選哪些表給它查' }).click()
    await app.getByRole('heading', { name: '讓我的 AI 幫忙' }).waitFor()
  } finally { inner = before; await context.close(); await made.app.close() }
}, 60_000)

test('AI 看得到的和本人一樣時：不取名字、不勾表格，只有一個開關；以前選過的先照舊', async () => {
  const before = inner
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: home, platform: { ...PLATFORM(new URL(home).port), expert: '資料小幫手', sameAccess: true } })
  await made.app.listen({ port: 0, host: '127.0.0.1' })
  inner = (made.app.server.address() as AddressInfo).port
  who = 'amy'
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1200, height: 760 } })
  await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
  const page = await context.newPage(), app = page.frameLocator('iframe')
  const { rows: [db] } = await pool.query<{ id: string; owner: string }>('select id::text, owner_id::text as owner from tabloom.databases')
  const state = async () => (await pool.query(`select display ->> 'ai' as ai from tabloom.users where id = $1`, [db!.owner])).rows[0].ai
  const open = async () => {
    await page.goto(`${home}#${db!.id}/${encodeURIComponent('設備')}`); await page.reload()
    await app.getByRole('grid').waitFor()
    await app.getByRole('button', { name: /你的帳號與設定/ }).click()
    await app.getByText('讓我的 AI 幫忙').first().click()
    await app.getByRole('heading', { name: '讓我的 AI 幫忙' }).waitFor()
  }
  const on = app.getByRole('checkbox', { name: '讓「資料小幫手」替我查資料' })
  try {
    await open()
    await expect.poll(() => on.isChecked()).toBe(true)
    await app.getByText('它看得到的和你一樣').waitFor()
    expect(await app.getByText(/給哪個 AI 用|可以用哪些表格/).count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/same.png` })
    await on.click()
    await app.getByText('現在關著').waitFor()
    expect(await state()).toBe('off')
    await on.click()
    await expect.poll(state).toBe('same')

    await pool.query(`update tabloom.users set display = display - 'ai'`)
    await pool.query(`insert into tabloom.member_keys (database_id, user_id, name, token_hash, tables, expires_at) values ($1, $2, 'x', 'x', array['public."設備"'::regclass::oid::bigint], now() + interval '9 days')`, [db!.id, db!.owner])
    await open()
    await app.getByText('你以前只開放了').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/before.png` })
    await app.getByRole('button', { name: '改成和我看到的一樣' }).click()
    await expect.poll(state).toBe('same')
  } finally { inner = before; await context.close(); await made.app.close() }
}, 60_000)
