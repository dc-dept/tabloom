import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(async () => { await browser.close() })

type World = Awaited<ReturnType<typeof newWorld>>
const TABLE = '範本-專案工作'
const rowsOf = async (w: World) => {
  const { rows } = await w.call('POST', `/tables/${TABLE}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }) as { rows: { id: string; values: Record<string, string | null> }[] }
  return Object.fromEntries(rows.map((r) => [r.values['工作內容']!, r.values]))
}
const shot = async (page: Page, name: string) => { if (process.env.SHOT) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) } }
/** 假的麥克風：一個一直響的音。mics 記下開過的，才查得到有沒有關。 */
type Mics = { mics?: MediaStream[] }
const fakeMic = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as Mics
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { const c = new AudioContext(), o = c.createOscillator(), d = c.createMediaStreamDestination(); o.connect(d); o.start(); w.mics = [...w.mics ?? [], d.stream]; return d.stream } })
})
/** 假的辨識服務：聽成 next.text，並記下收到的聲音與提示。 */
const fakeService = async (next: { text: string; got: string[] }) => {
  const service = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => parts.push(c)).on('end', () => { next.got.push(Buffer.concat(parts).toString()); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: next.text })) })
  })
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
  return { close: () => service.close(), voice: { url: `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`, model: 'fake' } }
}
const openPlan = async (page: Page, phone = false) => {
  page.setDefaultTimeout(6000)
  if (process.env.SHOT && !phone) await page.setViewportSize({ width: 1280, height: 1040 })
  if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.locator('.sidebar').getByText(TABLE, { exact: true }).click()
  await page.locator('.time-bar').first().waitFor({ state: 'attached' })
}

test('沒有語音服務時打一句話就改：同音字、跟著往後排的、復原、還在討論的不動', { timeout: 90_000 }, async () => {
  const w = await newWorld()
  try {
    await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await w.open(browser, { home: true }); await openPlan(page)
    const before = await rowsOf(w)
    await page.getByRole('button', { name: '打一句話改' }).click()
    const say = async (text: string) => { await page.getByLabel('打一句話改', { exact: true }).locator('input').fill(text); await page.keyboard.press('Enter') }
    await shot(page, 'open')
    const days = async (name: string) => { const r = (await rowsOf(w))[name]!; return `${r['開始日']}~${r['截止日']}` }
    for (const [text, why] of [['要不要把上線前測試延後三天', '聽起來還在討論，沒有改。'], ['中午要吃什麼', '沒有聽到要改什麼。'], ['內容準備延到二月十號', '「內容準備」的日期照底下的小項算，只能整個延後或提前。']] as const) {
      await say(text); await page.getByText(why).waitFor()
    }
    expect(await rowsOf(w)).toEqual(before)

    // 「產品」聽成「商品」、「延到」聽成「沿到」：對得到圖上的才改，等它的也往後排。
    await say('拍商品照片沿到下週五')
    await shot(page, 'try')
    await page.locator('.toast').getByText('「拍產品照片」從 12/23（三）到 1/1（五）改成 12/23（三）到 1/8（五）').waitFor()
    await shot(page, 'changed')
    expect(await Promise.all(['拍產品照片', '套用到每一頁', '上線前測試', '新官網上線'].map(days))).toEqual(['2026-12-23~2027-01-08', '2027-01-09~2027-01-20', '2027-01-21~2027-01-30', '2027-01-31~2027-01-31'])
    expect(await page.locator('.time-bar[data-fresh]').count()).toBe(4)
    // 另一種意思：整段一起移。
    await page.locator('.toast').getByRole('button', { name: '整段一起移' }).click()
    await expect.poll(() => days('拍產品照片')).toBe('2026-12-30~2027-01-08')
    expect(await days('套用到每一頁')).toBe('2027-01-09~2027-01-20')
    await say('復原'); await expect.poll(() => days('拍產品照片')).toBe('2026-12-23~2027-01-08')
    await say('復原'); await expect.poll(() => rowsOf(w)).toEqual(before); await page.waitForLoadState('networkidle')
    await page.waitForTimeout(500)

    await say('套用到每一頁狀態改成卡住了')
    await expect.poll(async () => (await rowsOf(w))['套用到每一頁']!['狀態']).toBe('卡住了')
  } finally { await w.close() }
})

test('用說的：按住才聽、放開就關掉麥克風，聽成什麼看得到；兩件都像就問；空白鍵也能按', { timeout: 90_000 }, async () => {
  const next = { text: '', got: [] as string[] }, service = await fakeService(next), w = await newWorld({ voice: service.voice })
  try {
    await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await w.open(browser, { home: true })
    await fakeMic(page); await page.reload(); await openPlan(page)
    await page.getByRole('button', { name: '用說的改' }).click()
    const hold = page.locator('.say-hold'), live = () => page.evaluate(() => ((window as unknown as Mics).mics ?? []).filter((m) => m.getTracks().some((t) => t.readyState === 'live')).length)
    await page.getByText('沒有在聽。').waitFor()
    expect(await live()).toBe(0)
    const speak = async (text: string, key = false) => {
      next.text = text
      if (key) await page.keyboard.down(' '); else { await hold.hover(); await page.mouse.down() }
      await page.getByText('正在聽，放開就改').waitFor()
      expect(await live()).toBe(1)
      await page.waitForTimeout(500)
      if (text.startsWith('上線前')) await shot(page, 'listening')
      if (key) await page.keyboard.up(' '); else await page.mouse.up()
      await page.getByText(`聽到「${text}」`).waitFor()
      expect(await live()).toBe(0)
    }
    await speak('上線前測試延後三天', true)
    await expect.poll(async () => (await rowsOf(w))['上線前測試']!['截止日']).toBe('2027-01-30')
    await speak('上線延後兩天')
    await page.getByText('是哪一件？').waitFor()
    await shot(page, 'which')
    await page.locator('.say-heard').getByRole('button', { name: '新官網上線' }).click()
    await expect.poll(async () => (await rowsOf(w))['新官網上線']!['截止日']).toBe('2027-02-02')
    // 送出去的是 WAV，提示裡有這張圖的名稱。
    expect(next.got).toHaveLength(2)
    expect(next.got[0]).toContain('RIFF'); expect(next.got[0]).toContain('拍產品照片')
  } finally { await w.close(); service.close() }
})

test('表格、開著的那一筆、表單也能用說的：紀錄寫明是用說的，表單只填進格子', { timeout: 120_000 }, async () => {
  const next = { text: '', got: [] as string[] }, service = await fakeService(next), w = await newWorld({ voice: service.voice })
  try {
    await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const bare = { match: 'all', filters: [], sorts: [], hidden: [] }
    await w.call('POST', `/tables/${TABLE}/views`, { name: '清單', kind: 'grid', config: bare })
    await w.call('POST', `/tables/${TABLE}/views`, { name: '交辦', kind: 'form', config: { ...bare, form: { intro: '', fields: ['工作內容', '狀態', '截止日'], required: ['工作內容'] } } })
    const page = await w.open(browser, { home: true })
    await fakeMic(page); await page.reload(); await openPlan(page)
    const speak = async (text: string) => {
      next.text = text
      await page.locator('.say-hold').hover(); await page.mouse.down(); await page.getByText('正在聽，放開就').waitFor(); await page.waitForTimeout(400); await page.mouse.up()
    }
    const status = async () => (await rowsOf(w))['套用到每一頁']!['狀態']
    await page.locator('.tabs').getByText('清單', { exact: true }).click(); await page.locator('.grid').waitFor()
    const was = await status()
    await page.getByRole('button', { name: '用說的改' }).click()
    await shot(page, 'grid')
    await speak('套用到每一頁狀態改成卡住了')
    await page.locator('.toast').getByText('「套用到每一頁」狀態').waitFor()
    await shot(page, 'grid-changed')
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => (a.effect as KeyframeEffect).target?.closest('tr[data-id]')).length)).toBe(1)
    expect(await status()).toBe('卡住了')
    await speak('復原'); await expect.poll(status).toBe(was)
    // 等畫面也換回來，再說下一句。
    await page.locator('.grid tr', { hasText: '套用到每一頁' }).first().getByText(was!, { exact: true }).waitFor()
    // 打字的不標；用說的才標。
    const typed = page.getByLabel('打一句話改', { exact: true })
    await typed.fill('套用到每一頁狀態改成完成'); await page.keyboard.press('Enter'); await expect.poll(status).toBe('完成')
    const line = page.locator('.grid tr', { hasText: '套用到每一頁' }).first()
    await line.hover(); await line.getByRole('button', { name: '打開「套用到每一頁」' }).click()
    await speak('狀態改成卡住了'); await expect.poll(status).toBe('卡住了')
    await page.getByRole('button', { name: '誰改過、改回' }).click()
    await page.getByText('用說的改', { exact: false }).last().waitFor()
    await shot(page, 'history')
    const { rows } = await w.pool.query<{ via: string | null }>(`select via from tabloom.history where action = 'update' order by id desc limit 4`)
    expect(rows.map((r) => r.via)).toEqual([' 用說的改', null, null, ' 用說的改'])
    await page.keyboard.press('Escape');

    await page.locator('.tabs').getByText('交辦', { exact: true }).click()
    await page.getByRole('button', { name: '用說的填' }).click()
    const before = Object.keys(await rowsOf(w)).length
    await speak('工作內容寫新聞稿，狀態卡住了，截止日下週五')
    await expect.poll(() => page.locator('[data-question=工作內容] :is(input, textarea)').first().inputValue()).toBe('新聞稿')
    await shot(page, 'form')
    expect(Object.keys(await rowsOf(w))).toHaveLength(before)
    await page.getByRole('button', { name: '送出' }).click(); await page.getByText('已送出').first().waitFor()
    expect((await rowsOf(w))['新聞稿']!['狀態']).toBe('卡住了')

    await page.locator('.tabs').getByText('清單', { exact: true }).click()
    await page.getByRole('button', { name: '新增一筆' }).click()
    const panel = page.getByLabel('單筆資料', { exact: true })
    await panel.getByRole('button', { name: '用說的填' }).click()
    await speak('工作內容訂便當，狀態進行中')
    await expect.poll(() => panel.locator('[data-field=工作內容] :is(input, textarea)').first().inputValue()).toBe('訂便當')
    await shot(page, 'new')
    await speak('復原'); await expect.poll(() => panel.locator('[data-field=工作內容] :is(input, textarea)').first().inputValue()).toBe('')
  } finally { await w.close(); service.close() }
})
