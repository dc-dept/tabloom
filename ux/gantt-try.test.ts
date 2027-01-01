import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld, settings } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(async () => { await browser.close() })

type World = Awaited<ReturnType<typeof newWorld>>
const TABLE = '範本-專案工作'
const world = async () => { const w = await newWorld(); await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }); return w }
/** 存在資料庫裡的先後，寫成「前面的 欄位 後面的」。 */
const ties = async (w: World, table = TABLE) => {
  const { rows } = await w.call('POST', `/tables/${table}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }) as { rows: { id: string; values: Record<string, string | null> }[] }
  const name = new Map(rows.map((r) => [r.id, r.values['工作內容']]))
  return rows.flatMap((r) => ['要等哪幾件', '跟著開始', '跟著做完'].flatMap((f) => (r.values[f] ? String(r.values[f]).split('\n').map((id) => `${name.get(id)} ${f} ${r.values['工作內容']}`) : []))).sort()
}
const openPlan = async (page: Page, phone = false) => {
  page.setDefaultTimeout(6000)
  if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.locator('.sidebar').getByText(TABLE, { exact: true }).click()
  await page.locator('.time-waits [data-line]').first().waitFor({ state: 'attached' }); await page.waitForTimeout(400)
}
const bar = (page: Page, name: string) => page.locator('.time-bar', { has: page.locator(`> button[aria-label^="${name}，"]`) })
const line = (page: Page, label: string) => page.locator(`.time-waits [data-line][aria-label^="${label}"]`)
const undo = async (page: Page) => { await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click() }
/** 線的兩頭畫在哪裡。 */
const ends = (page: Page, label: string) => line(page, label).evaluate((g) => { const p = g.querySelector('path')!, m = p.getScreenCTM()!, a = p.getPointAtLength(0).matrixTransform(m), b = p.getPointAtLength(p.getTotalLength()).matrixTransform(m); return [a.x, b.x] })
/** 從一件的頭或尾，拉到另一件的頭或尾。 */
const pull = async (page: Page, from: string, side: 'start' | 'end', to: string, at: 'start' | 'end', says: string) => {
  await bar(page, to).scrollIntoViewIfNeeded(); await bar(page, from).hover()
  const dot = (await bar(page, from).locator(side === 'end' ? '.time-join' : '.time-tie').boundingBox())!, box = (await bar(page, to).boundingBox())!
  await page.mouse.move(dot.x + 7, dot.y + 7); await page.mouse.down(); await page.mouse.move(dot.x + 15, dot.y + 15)
  await page.mouse.move(at === 'start' ? box.x + 4 : box.x + box.width - 4, box.y + box.height / 2, { steps: 6 })
  await expect.poll(() => page.locator('.join-says').innerText()).toBe(says)
  await page.mouse.up()
}

test('拉的是哪一端，畫出來和存下來就是哪一端；滑到線上就能刪，也能復原', { timeout: 120_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await page.setViewportSize({ width: 1300, height: 1000 }); await openPlan(page)
    const before = await ties(w), edge = async (name: string) => { const b = (await bar(page, name).boundingBox())!; return [b.x, b.x + b.width] as const }
    for (const [side, at, says, saved, label] of [
      ['end', 'start', '「選攤位」要等「訂貨架」做完', '訂貨架 要等哪幾件 選攤位', '「選攤位」要等「訂貨架」'],
      ['start', 'start', '「選攤位」跟著「訂貨架」開始', '訂貨架 跟著開始 選攤位', '「選攤位」跟著「訂貨架」開始'],
      ['end', 'end', '「選攤位」跟著「訂貨架」做完', '訂貨架 跟著做完 選攤位', '「選攤位」跟著「訂貨架」做完'],
    ] as const) {
      await pull(page, '訂貨架', side, '選攤位', at, says)
      await expect.poll(() => ties(w)).toEqual([...before, saved].sort())
      await line(page, label).waitFor({ state: 'attached' }); await page.waitForTimeout(300)
      const [a, b] = await ends(page, label), from = await edge('訂貨架'), to = await edge('選攤位')
      expect(Math.abs(a! - from[side === 'start' ? 0 : 1])).toBeLessThan(6); expect(Math.abs(b! - to[at === 'start' ? 0 : 1])).toBeLessThan(6)
      await undo(page); await expect.poll(() => ties(w)).toEqual(before); await page.waitForTimeout(300)
    }
    // 從頭拉到另一件的尾：那一件做完，才開始自己。
    await pull(page, '選攤位', 'start', '訂貨架', 'end', '「選攤位」要等「訂貨架」做完')
    await expect.poll(() => ties(w)).toContain('訂貨架 要等哪幾件 選攤位')
    await undo(page); await expect.poll(() => ties(w)).toEqual(before); await page.waitForTimeout(300)
    const at = await line(page, '「訂貨架」要等「量新倉庫尺寸」').evaluate((g) => { const p = g.querySelector('path')!, q = p.getPointAtLength(p.getTotalLength() * 0.5).matrixTransform(p.getScreenCTM()!); return { x: q.x, y: q.y } })
    await page.mouse.move(at.x, at.y - 3); await page.mouse.move(at.x, at.y, { steps: 3 })
    await page.locator('.time-cut').click()
    await expect.poll(() => ties(w)).toEqual(before.filter((t) => t !== '量新倉庫尺寸 要等哪幾件 訂貨架'))
    await undo(page); await expect.poll(() => ties(w)).toEqual(before)
  } finally { await w.close() }
})

test('一起開始的跟著延後；卡片上可以換接法', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await page.setViewportSize({ width: 1300, height: 1000 }); await openPlan(page)
    const days = async () => (await w.call('POST', `/tables/${TABLE}/query`, { match: 'all', filters: [{ field: '工作內容', op: 'is', value: '做展覽海報' }], sorts: [], search: '', limit: 10, offset: 0 }) as { rows: { values: Record<string, string> }[] }).rows[0]!.values['開始日']
    const was = await days(), b = (await bar(page, '選攤位').locator('> button').boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 80, b.y + 10, { steps: 8 }); await page.mouse.up()
    await expect.poll(days).not.toBe(was)
    await page.waitForTimeout(400); await line(page, '「做展覽海報」跟著「選攤位」開始').focus(); await page.keyboard.press('Enter')
    await page.locator('.line-how').getByRole('button', { name: '一起做完' }).click()
    await expect.poll(() => ties(w)).toContain('選攤位 跟著做完 做展覽海報')
    expect(await ties(w)).not.toContain('選攤位 跟著開始 做展覽海報')
  } finally { await w.close() }
})

test('手機：點一條按「連線」，再點後面那一件', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true, phone: true }); await openPlan(page, true)
    await bar(page, '選攤位').scrollIntoViewIfNeeded(); await bar(page, '選攤位').locator('> button').tap()
    await page.locator('.bar-picked').getByRole('button', { name: '連線' }).tap()
    await bar(page, '搬貨與盤點').locator('> button').tap()
    await expect.poll(() => ties(w)).toContain('選攤位 要等哪幾件 搬貨與盤點')
    await undo(page); await expect.poll(() => ties(w)).not.toContain('選攤位 要等哪幾件 搬貨與盤點')
    // 接不成的，原因說在按的地方旁邊，不用捲回最上面才看得到。
    await bar(page, '訂貨架').locator('> button').tap(); await page.locator('.bar-picked').getByRole('button', { name: '連線' }).tap()
    await bar(page, '量新倉庫尺寸').locator('> button').tap()
    await expect.poll(() => page.locator('.bar-said').innerText()).toContain('不能反過來再等一次')
    await page.locator('.bar-picked').getByRole('button', { name: '連線' }).tap(); expect(await page.locator('.bar-said').count()).toBe(0)
  } finally { await w.close() }
})

test('範例一打開就列出能做的每一件事，做到了自己打勾；關掉後按「能做什麼」再打開', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await page.evaluate(() => localStorage.setItem('tabloom:gantt-try', '{"done":[]}')); await page.reload(); await openPlan(page)
    const guide = page.getByRole('region', { name: '甘特圖能做的事' })
    expect(await guide.locator('li').count()).toBe(11)
    await expect.poll(() => guide.locator('header').innerText()).toContain('能做的 11 件事')
    // 第一件：改日期。圖上指著的那一條，拖了就打勾。
    const b = (await page.locator('[data-try] > button').boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 60, b.y + 10, { steps: 8 }); await page.mouse.up()
    await guide.getByRole('button', { name: '改日期、拉長或縮短，試過了' }).waitFor()
    await guide.getByRole('button', { name: '下一個' }).click()
    await expect.poll(() => guide.locator('[aria-current]').innerText()).toContain('改名稱')
    await guide.getByRole('button', { name: '看誰的工作撞在一起' }).click(); await guide.getByRole('button', { name: '換成一人一列' }).click()
    await page.locator('.time-clash').first().waitFor()
    await guide.getByRole('button', { name: '換回一件一列' }).click()
    await guide.getByRole('button', { name: '關掉' }).click(); await page.reload(); await page.locator('.time-box').waitFor()
    expect(await guide.count()).toBe(0)
    await page.getByRole('button', { name: '能做什麼' }).click(); await guide.waitFor()
  } finally { await w.close() }
})

test('表裡本來就有先後和里程碑，甘特圖一建好就看得到；關掉後不會又打開；「相關工作」不當成先後', { timeout: 90_000 }, async () => {
  const w = await newWorld()
  try {
    for (const [table, link] of [['專案時程', '要等哪幾件做完'], ['活動時程', '相關工作']] as const) {
      await w.call('POST', '/tables', { name: table, fields: [{ name: '工作內容', kind: 'text' }, { name: '開始日', kind: 'date' }, { name: '結束日', kind: 'date' }, { name: '里程碑', kind: 'checkbox' }] })
      await w.call('POST', `/tables/${table}/fields`, { name: link, kind: 'links', linkTable: table })
      const add = (values: object) => w.call('POST', `/tables/${table}/rows`, { values }) as Promise<{ id: string }>
      const a = await add({ 工作內容: '談規格', 開始日: '2027-01-04', 結束日: '2027-01-08' }); await add({ 工作內容: '畫電路圖', 開始日: '2027-01-11', 結束日: '2027-01-22', 里程碑: true, [link]: String(a.id) })
      await w.call('POST', `/tables/${table}/views`, { name: '甘特圖', kind: 'timeline', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始日', timeline: { end: '結束日' } } })
    }
    const page = await w.open(browser, { home: true }); page.setDefaultTimeout(6000)
    const show = async (table: string) => { await page.locator('.sidebar').getByText(table, { exact: true }).click(); await page.getByRole('button', { name: '甘特圖' }).first().click(); await page.locator('.time-box').waitFor(); await page.waitForTimeout(500) }
    await show('活動時程'); expect(await page.locator('.time-waits [data-line]').count()).toBe(0)
    await show('專案時程'); expect(await page.locator('.time-waits [data-line]').count()).toBe(1); expect(await page.locator('.time-bar[data-mark]').count()).toBe(1)
    await settings(page); await page.getByRole('button', { name: '標出負責人、先後、里程碑' }).click()
    await page.getByRole('checkbox', { name: '先後' }).click(); await page.getByRole('button', { name: '好了' }).click()
    await expect.poll(() => page.locator('.time-waits [data-line]').count()).toBe(0)
    await page.reload(); await page.locator('.time-box').waitFor(); await page.waitForTimeout(500); expect(await page.locator('.time-waits [data-line]').count()).toBe(0)
  } finally { await w.close() }
})
