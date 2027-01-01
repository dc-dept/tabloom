import type { Browser, FrameLocator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig } from '../shared/types.ts'
import { UI, PAGE } from '../server/ai/inChat.ts'
import { launch, newWorld } from './world.ts'

// 顯示在 AI 對話裡的畫面：改前改後與可以拖的甘特圖。這裡用最小的對話軟體裝起來，工具真的送到 tabloom。
type World = Awaited<ReturnType<typeof newWorld>>
let browser: Browser, w: World, token: string
beforeAll(async () => {
  browser = await launch()
  w = await newWorld({ demo: false })
  await w.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '工程', fields: ['工作', '開始日', '結束日', '狀態'], kinds: ['text', 'date', 'date', 'text'], rows: [['打樣', '2027-01-04', '2027-01-08', '進行中'], ['<img src=x onerror=alert(1)> 開模', '2027-01-11', '2027-01-20', '還沒開始'], ['試產', '2027-01-21', '2027-01-29', '還沒開始']] })
  await w.call('POST', '/tables/工程/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '開始日', timeline: { end: '結束日' } } })
  token = (await w.call('POST', '/my-keys', { name: '我的助理', tables: ['工程'], write: true, create: false, days: 30 }) as { token: string }).token
}, 60_000)
afterAll(async () => { await browser?.close(); await w?.close() })

const rpc = async (method: string, params: object) => JSON.parse((await w.app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': { extensions: { [UI]: { mimeTypes: [PAGE.mimeType] } } } } } },
  headers: { host: new URL(w.origin).host, authorization: `Bearer ${token}`, 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, 'mcp-name': String((params as { name?: string }).name ?? (params as { uri?: string }).uri) } })).body).result
const use = (name: string, args: object) => rpc('tools/call', { name, arguments: args })

/** 畫面放進和對話軟體一樣的框：另一個來源、不能連網路。 */
async function chat(result: object, { width = 720, theme = 'light', tools = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 640 } }), page = await context.newPage(), heard: { method: string; params: any }[] = []
  page.setDefaultTimeout(8000)
  await page.exposeFunction('heard', async (method: string, params: any) => { heard.push({ method, params }); return method === 'tools/call' ? use(params.name, params.arguments) : {} })
  const { contents: [{ text }] } = await rpc('resources/read', { uri: PAGE.uri })
  const html = text.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">`)
  // 框的外面要有網址：空白頁裡放 sandbox 的框，有些版本的 Chrome 會當掉。
  await page.route('http://chat.example/', (r) => r.fulfill({ contentType: 'text/html', body: `<body style="margin:0;padding:12px;background:${theme === 'dark' ? '#0c0f10' : '#f5f5f5'}"><iframe sandbox="allow-scripts" style="width:100%;height:80px;border:1px solid #8884;border-radius:10px"></iframe>` }))
  await page.goto('http://chat.example/')
  await page.evaluate(({ html, result, theme, tools }) => {
    const frame = document.querySelector('iframe')!, post = (m: object) => frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...m }, '*')
    addEventListener('message', async ({ source, data: m }) => {
      if (source !== frame.contentWindow) return
      if (m.method === 'ui/initialize') return post({ id: m.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'test', version: '1' }, hostCapabilities: { openLinks: {}, ...(tools && { serverTools: {} }) }, hostContext: { theme } } })
      if (m.method === 'ui/notifications/initialized') return post({ method: 'ui/notifications/tool-result', params: result })
      if (m.method === 'ui/notifications/size-changed') { frame.style.height = `${m.params.height}px`; return }
      if (m.id !== undefined) post({ id: m.id, result: await (window as any).heard(m.method, m.params) })
    })
    frame.srcdoc = html
  }, { html, result, theme, tools })
  return { page, frame: page.frameLocator('iframe'), heard, close: () => context.close() }
}
const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
const bar = (f: FrameLocator, name: string) => f.getByRole('button', { name: new RegExp(`^${name}，`) })
/** 拖到往右幾天；side 是拉結束那一頭。 */
async function pull(page: Page, f: FrameLocator, name: string, days: number, side = false) {
  const b = (await bar(f, name).boundingBox())!, span = await f.locator('.bar').evaluateAll((all, n) => { const e = all.find((x) => x.getAttribute('aria-label')!.startsWith(n))!; return e.getBoundingClientRect().width }, `${name}，`)
  const long = name === '打樣' ? 5 : 9, px = span / long, x = side ? b.x + b.width - 2 : b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + px * days / 2, y); await page.mouse.move(x + px * days, y); await page.mouse.up()
}

test('改前改後看得到，按了才到 tabloom 確認；這裡沒有「對」', async () => {
  const [row] = (await use('query_table', { table: '工程', search: '打樣' })).structuredContent.rows
  const result = await use('update_rows', { table: '工程', rows: [{ id: row.id, values: [{ field: '狀態', value: '完成' }, { field: '結束日', value: '2027-01-07' }] }] })
  const { page, frame, heard, close } = await chat(result)
  await frame.getByRole('heading', { name: '要修改「工程」1 筆' }).waitFor()
  await shot(page, 'change')
  expect(await frame.getByRole('listitem').innerText()).toMatch(/打樣[^]*結束日[^]*2027-01-08[^]*2027-01-07[^]*狀態[^]*進行中[^]*完成/)
  expect(await frame.getByRole('button').allInnerTexts()).toEqual(['到 tabloom 確認'])
  await frame.getByRole('button', { name: '到 tabloom 確認' }).click()
  await expect.poll(() => heard).toEqual([{ method: 'ui/open-link', params: { url: result.structuredContent.link } }])
  await close()
})

test('拖橫條改日期，送出後變成改前改後，還沒有寫入', async () => {
  const { page, frame, heard, close } = await chat(await use('show_timeline', { table: '工程' }))
  await bar(frame, '打樣').waitFor()
  await shot(page, 'timeline')
  // 別人寫的內容只當成文字。
  expect([await frame.getByText('<img src=x', { exact: false }).count() > 0, await frame.locator('img').count()]).toEqual([true, 0])
  await pull(page, frame, '打樣', 2)
  await frame.getByText('「打樣」改成 1/6 到 1/10').waitFor()
  await frame.getByRole('button', { name: '還原' }).click()
  expect(await frame.getByRole('button', { name: '送出修改' }).count()).toBe(0)
  await pull(page, frame, '打樣', 3, true)
  await frame.getByText('「打樣」改成 1/4 到 1/11').waitFor()
  // 只用鍵盤也改得到。
  await bar(frame, '試產').focus()
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowLeft')
  await frame.getByText('「試產」改成 1/23 到 1/30').waitFor()
  await shot(page, 'dragged')
  await frame.getByRole('button', { name: '送出修改' }).click()
  await frame.getByRole('heading', { name: '要修改「工程」2 筆' }).waitFor()
  await shot(page, 'sent')
  expect(heard.find((h) => h.method === 'tools/call')!.params.arguments.rows.map((r: { values: object[] }) => r.values)).toEqual([[{ field: '結束日', value: '2027-01-11' }], [{ field: '開始日', value: '2027-01-23' }, { field: '結束日', value: '2027-01-30' }]])
  await expect.poll(() => heard.find((h) => h.method === 'ui/update-model-context')?.params.content[0].text).toMatch(/拖動了 2 件[^]*還沒有寫入/)
  const now = (await use('query_table', { table: '工程', search: '打樣' })).structuredContent.rows[0].values
  expect(now.結束日).toBe('2027-01-08')
  await close()
})

test('手機、深色，以及對話軟體不讓畫面叫工具時，都看得清楚', async () => {
  const result = await use('show_timeline', { table: '工程' })
  const phone = await chat(result, { width: 390, theme: 'dark' })
  await bar(phone.frame, '打樣').waitFor()
  await shot(phone.page, 'phone')
  expect(await phone.frame.locator('html').evaluate((e) => [getComputedStyle(e.querySelector('body')!).backgroundColor, e.scrollWidth <= e.clientWidth])).toEqual(['rgb(21, 25, 26)', true])
  await phone.close()
  const still = await chat(result, { tools: false })
  await bar(still.frame, '打樣').waitFor()
  await pull(still.page, still.frame, '打樣', 2)
  expect(await still.frame.getByRole('button', { name: '送出修改' }).count()).toBe(0)
  await still.close()
})
