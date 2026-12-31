import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { HOST, launch } from './world.ts'

// 平台上有專門收需求的服務時：給意見先放成那邊的草稿，本人打開看過才送出。平台與服務都是假的。
const pool = createPool({ connectionString: process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux' })
const got: string[] = []
let home = ''
const portal = createServer(async (req, res) => {
  const json = (body: object) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  let text = ''
  for await (const chunk of req) text += chunk
  if (req.url === '/redeem') return json({ username: 'amy', ad: { email: 'amy@example.com' }, roles: ['owner'], proof: 'p' })
  if (req.url === '/sso/protocol/openid-connect/token') return json({ access_token: 's', expires_in: 300 })
  if (req.url?.startsWith('/ideas/')) return void res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>draft</h1>')
  // 瀏覽器會自己要 favicon。
  if (req.url !== '/mcp') return void res.writeHead(404).end()
  const { params } = JSON.parse(text)
  if (params.name === 'put') got.push(params.arguments.text)
  json({ jsonrpc: '2.0', id: 1, result: { structuredContent: params.name === 'put' ? { kept: true, open_url: `${home}ideas/?d=1` } : { wishes: [{ title: '月曆看不到長標題', submitted_on: '2026-12-30', progress: '排進開發', waiting_for_you: false }], mine_url: `${home}ideas/mine` } } })
})

let browser: Browser, tabloom: Awaited<ReturnType<typeof createApp>>
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await new Promise<void>((done) => portal.listen(0, '127.0.0.1', done))
  const { port } = portal.address() as AddressInfo, base = `http://127.0.0.1:${port}`
  home = `http://${HOST}:${port}/`
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: home,
    platform: { launch: 'ticket', authority: `${base}/sso`, clientId: 'a', clientSecret: 'b', redeem: `${base}/redeem`, userToken: 'x-person', requestId: 'x-trace', errorPrefix: 'apps.', errorSource: 'apps', proof: 'proof' },
    wishes: { name: '點子箱', url: `${base}/mcp`, proofHeader: 'x-proof', draft: 'put', list: 'mine' } })
  await pool.query(`alter table tabloom.users alter column display set default '{"toured":[]}'`)
  await tabloom.app.listen({ port: 0, host: '127.0.0.1' })
  browser = await launch()
}, 60_000)
afterAll(async () => { await browser?.close(); portal.closeAllConnections(); portal.close(); await tabloom?.app.close(); await pool.end() })

for (const [size, viewport] of [['電腦', { width: 1200, height: 760 }], ['手機', { width: 375, height: 740 }]] as const) {
  test(`${size}：送出前看得到附上什麼、會放到哪裡；放好後打開那一份，也看得到進度`, { timeout: 60_000 }, async () => {
    got.length = 0
    const context = await browser.newContext({ locale: 'zh-TW', viewport, deviceScaleFactor: 2 }), page = await context.newPage()
    await context.addInitScript(() => localStorage.setItem('tabloom:welcomed', '1'))
    page.setDefaultTimeout(8000)
    const shot = (name: string) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${size}-${name}.png` })
    await page.goto(`http://${HOST}:${(tabloom.app.server.address() as AddressInfo).port}/?ticket=t#feedback`)
    const dialog = page.locator('dialog[open]')
    await dialog.getByRole('textbox', { name: /哪裡不好用/ }).waitFor()
    // 打開就能直接打字，不必等圖截好。
    if (size === '電腦') await page.keyboard.type('標題太長看不到後面')
    // 畫面可能有資料，只留在 tabloom；不附圖的才放過去。
    await dialog.getByText('不會放到「點子箱」').waitFor()
    await dialog.getByRole('button', { name: '不附這張圖' }).click()
    if (size === '手機') await dialog.getByRole('textbox', { name: /哪裡不好用/ }).fill('標題太長看不到後面')
    const line = (await dialog.locator('.feedback-context').textContent())!
    expect(line).toMatch(/tabloom \d{4}-\d\d-\d\d/)
    await dialog.getByText('會先放到「點子箱」').waitFor()
    await shot('1-寫')
    await dialog.getByRole('button', { name: '許願新功能' }).click(); await dialog.getByText('會先放到「點子箱」').waitFor()
    await dialog.getByRole('button', { name: '畫面有問題' }).click()
    // 不附 email 就不會放過去。
    await dialog.getByLabel(/附上我的 email/).uncheck()
    await dialog.getByText('不會放到「點子箱」').waitFor()
    await dialog.getByLabel(/附上我的 email/).check()
    await dialog.getByRole('button', { name: '下一步', exact: true }).click()
    await page.getByText('還沒有送出').waitFor()
    await shot('2-放好了')
    // 送過去的就是畫面上看到的那一句。
    expect(got).toEqual([`標題太長看不到後面\n\n${line}`])
    const [draft] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: '打開看過再送出' }).click()])
    expect(draft.url()).toBe(`${home}ideas/?d=1`)
    await draft.close()
    await page.evaluate(() => { location.hash = '#feedback' })
    await page.getByRole('button', { name: /我提過的/ }).click()
    await page.getByText('排進開發').waitFor()
    await shot('3-進度')
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    expect(wide).toBe(false)
    await context.close()
  })
}
