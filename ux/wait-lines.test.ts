import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fingerDrag } from './person.ts'
import { launch, newWorld, settings } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(async () => { await browser.close() })

type World = Awaited<ReturnType<typeof newWorld>>
const TABLE = '範本-專案工作'
const world = async () => { const w = await newWorld(); await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }); return w }
/** 資料庫裡每一件在等誰，寫成「前面的→後面的」。 */
const pairs = async (w: World) => {
  const { rows } = await w.call('POST', `/tables/${TABLE}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }) as { rows: { id: string; values: Record<string, string | null> }[] }
  const name = new Map(rows.map((r) => [r.id, r.values['工作內容']]))
  return rows.flatMap((r) => (r.values['要等哪幾件'] ? String(r.values['要等哪幾件']).split('\n').map((id) => `${name.get(id)}→${r.values['工作內容']}`) : [])).sort()
}
const openPlan = async (page: Page, phone = false) => {
  page.setDefaultTimeout(6000)
  if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.locator('.sidebar').getByText(TABLE, { exact: true }).click()
  await page.locator('.time-waits [data-line]').first().waitFor({ state: 'attached' })
}
const shot = async (page: Page, name: string) => { if (process.env.SHOT) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) } }
const line = (page: Page, from: string, to: string) => page.locator(`.time-waits [data-line][aria-label^="「${to}」要等「${from}」"]`)
const card = (page: Page) => page.locator('.line-card')
/** 這條線上真的點得到的位置：捲到看得見，而且最近的就是它（或和它疊在一起）。沒有就是 null。 */
/** 手機往回捲時上面的工具會再出現，把圖往下推；沒看到就等它停好，再捲一次，和人一樣。 */
const spot = async (page: Page, from: string, to: string) => {
  for (let i = 0; ; i++) { const at = await look(page, from, to); if (at || i === 2) return at }
}
const look = async (page: Page, from: string, to: string) => {
  const l = line(page, from, to)
  await l.evaluate((g) => { const p = g.querySelector('path')!, q = p.getPointAtLength(p.getTotalLength() * 0.6), box = g.closest('.time-box')!; box.scrollIntoView({ block: 'end' }); box.scrollLeft = q.x - box.clientWidth * 0.6; box.scrollTop = q.y - box.clientHeight / 2; if (innerWidth < 700) g.scrollIntoView({ block: 'center', inline: 'nearest' }) })
  await page.waitForTimeout(150)
  return l.evaluate((g) => {
    const p = g.querySelector('path')!, m = p.getScreenCTM()!, n = p.getTotalLength(), box = g.closest('.time-box')!.getBoundingClientRect()
    for (let i = n * 0.75; i > 0; i -= 2) {
      const q = p.getPointAtLength(i).matrixTransform(m), e = document.elementFromPoint(q.x, q.y)
      // 手機上很窄的橫條，旁邊一點也算點那一條。
      const bar = e?.closest('.time-row')?.querySelector('[data-bar]')?.getBoundingClientRect()
      if (innerWidth < 700 && bar && bar.width < 24 && q.x > bar.left - 11 && q.x < bar.right + 7) continue
      if (q.y > box.top + 50 && e?.closest('.time-grid') && !e.closest('.time-bar > button, .time-grip, .time-label, .time-head')) return { x: q.x, y: q.y }
    }
    return null
  })
}
const pick = async (page: Page, from: string, to: string, tap = false) => {
  const at = await spot(page, from, to)
  expect(at, `${from}→${to} 找不到點得到的地方`).not.toBeNull()
  if (tap) await page.touchscreen.tap(at!.x, at!.y); else await page.mouse.click(at!.x, at!.y)
  await card(page).waitFor()
  // 疊在一起的，從清單挑。
  const many = card(page).getByRole('button', { name: `${from} → ${to}`, exact: true })
  if (await many.count()) { await shot(page, `many${tap ? '-phone' : ''}`); await many.click() }
  await page.getByRole('form', { name: `「${to}」要等「${from}」` }).waitFor()
}

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：範本甘特圖上的每一條線都點得到；改接、對調、刪掉，都能復原`, { timeout: 120_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true, phone }); await openPlan(page, phone)
    const before = await pairs(w)
    expect(before.length).toBe(8)
    for (const zoom of phone ? ['全部', '週'] : ['月', '週', '季', '全部']) {
      await page.locator('.shapes').getByRole('button', { name: zoom, exact: true }).click()
      for (const pair of before) { const [a, b] = pair.split('→') as [string, string]; await pick(page, a, b, phone); await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'detached' }) }
    }
    await page.locator('.shapes').getByRole('button', { name: phone ? '全部' : '月', exact: true }).click()
    const undo = async () => { await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click(); await expect.poll(() => pairs(w)).toEqual(before) }

    // 用選的改接
    await pick(page, '訂貨架', '搬貨與盤點', phone)
    await shot(page, `picked${phone ? '-phone' : ''}`)
    const other = await card(page).getByLabel('先做').locator('option', { hasText: '選攤位' }).getAttribute('value')
    await card(page).getByLabel('先做').selectOption(other!)
    await card(page).getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => pairs(w)).toContain('選攤位→搬貨與盤點')
    expect(await pairs(w)).not.toContain('訂貨架→搬貨與盤點')
    await undo()
    // 手機上也能用手指拖線的一頭
    if (phone) {
      await pick(page, '訂貨架', '搬貨與盤點', true)
      const a = (await page.locator('.time-end[data-side=from]').boundingBox())!, b = (await page.locator('.time-row', { has: page.locator('.time-label').getByText('選攤位', { exact: true }) }).boundingBox())!
      await fingerDrag(page, [a.x + a.width / 2, a.y + a.height / 2], [a.x + 30, b.y + b.height / 2])
      await expect.poll(() => pairs(w)).toContain('選攤位→搬貨與盤點')
      await undo()
      // 線貼著另一件很窄的橫條經過：點在線上是線，點在橫條上是那一件。
      const by = line(page, '訂貨架', '搬貨與盤點'), beside = page.locator('.time-row', { has: page.locator('.time-label').getByText('選攤位', { exact: true }) })
      await by.evaluate((g) => g.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200)
      const row = (await beside.boundingBox())!
      const x = await by.evaluate((g) => { const p = g.querySelector('path')!; return p.getPointAtLength(p.getTotalLength() * 0.4).matrixTransform(p.getScreenCTM()!).x })
      await page.touchscreen.tap(x, row.y + 4); await page.getByRole('form', { name: '「搬貨與盤點」要等「訂貨架」' }).waitFor()
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'detached' })
      // 關掉以後還停在原本看的地方，不會跳回最上面。
      await page.waitForTimeout(200); expect(Math.abs((await beside.boundingBox())!.y - row.y)).toBeLessThan(150)
      const bar = (await beside.locator('.time-bar').boundingBox())!
      await page.touchscreen.tap(bar.x + bar.width / 2, bar.y + bar.height / 2); await page.getByRole('button', { name: '改內容', exact: true }).tap(); await page.getByRole('form', { name: '改「選攤位」' }).getByRole('button', { name: '關閉' }).click()
    }
    // 改接後面那一頭：兩筆一起改，一次復原；同時等好幾件的，其他的留著。
    await pick(page, '拍產品照片', '套用到每一頁', phone)
    await card(page).getByLabel('做完才開始').selectOption((await card(page).getByLabel('做完才開始').locator('option', { hasText: '搬貨與盤點' }).getAttribute('value'))!)
    await card(page).getByRole('button', { name: '儲存' }).click()
    await expect.poll(() => pairs(w)).toEqual([...before.filter((p) => p !== '拍產品照片→套用到每一頁'), '拍產品照片→搬貨與盤點'].sort())
    await undo()
    // 對調
    await pick(page, '量新倉庫尺寸', '訂貨架', phone)
    await card(page).getByRole('button', { name: '前後對調' }).click()
    await expect.poll(() => pairs(w)).toContain('訂貨架→量新倉庫尺寸')
    await undo()
    // 會繞成一圈的擋下，說出原因
    await pick(page, '套用到每一頁', '上線前測試', phone)
    await card(page).getByLabel('先做').selectOption((await card(page).getByLabel('先做').locator('option', { hasText: '新官網上線' }).getAttribute('value'))!)
    await card(page).getByRole('button', { name: '儲存' }).click()
    await card(page).getByText(/不能反過來再等一次/).waitFor()
    await page.keyboard.press('Escape')
    // 刪掉
    await pick(page, '上線前測試', '新官網上線', phone)
    await card(page).getByRole('button', { name: '刪掉這條線' }).click()
    await expect.poll(() => pairs(w)).toEqual(before.filter((p) => p !== '上線前測試→新官網上線'))
    await undo()
    await line(page, '上線前測試', '新官網上線').waitFor({ state: 'attached' })
    // 復原後不會自己又打開。
    expect(await card(page).count()).toBe(0)
  } finally { await w.close() }
})

test('電腦：拖線的兩端就能改接，拉到畫面外會跟著捲；沒接到會說', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await openPlan(page)
    const before = await pairs(w), end = (side: string) => page.locator(`.time-end[data-side=${side}]`)
    const mid = async (l: import('playwright-core').Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
    const label = (name: string) => page.locator('.time-row', { has: page.locator('.time-label').getByText(name, { exact: true }) })
    await page.setViewportSize({ width: 1200, height: 1000 })
    await pick(page, '訂貨架', '搬貨與盤點')
    // 放在那一列、靠近尾巴的地方就算，不必對準橫條。
    const from = await mid(end('from')), to = (await page.locator('.time-bar', { has: page.locator('> button[aria-label^="選攤位，"]') }).boundingBox())!
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x, from.y + 8, { steps: 3 }); await page.mouse.move(to.x + to.width + 12, to.y + to.height / 2, { steps: 6 })
    await shot(page, 'drag')
    await page.mouse.up()
    await expect.poll(() => pairs(w)).toContain('選攤位→搬貨與盤點')
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click(); await expect.poll(() => pairs(w)).toEqual(before)
    // 目標在畫面外：拉到下面的邊緣停住，圖會自己捲。
    await page.setViewportSize({ width: 1200, height: 860 })
    await pick(page, '整理舊網站內容', '拍產品照片')
    const box = page.locator('.time-box'), top = await box.evaluate((e) => e.scrollTop), start = await mid(end('to')), edge = (await box.boundingBox())!
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x, edge.y + edge.height - 6, { steps: 6 })
    await expect.poll(() => box.evaluate((e) => e.scrollTop + e.clientHeight >= e.scrollHeight - 2)).toBe(true)
    expect(await box.evaluate((e) => e.scrollTop)).toBeGreaterThan(top)
    const far = (await label('選攤位').boundingBox())!
    await page.mouse.move(start.x, far.y + far.height / 2, { steps: 3 }); await page.mouse.up()
    await expect.poll(() => pairs(w)).toContain('整理舊網站內容→選攤位')
    await page.locator('.toast').getByText(/「選攤位」要等「整理舊網站內容」做完/).waitFor()
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click(); await expect.poll(() => pairs(w)).toEqual(before)
    // 放在沒有事情的地方
    await pick(page, '訂貨架', '搬貨與盤點')
    const a = await mid(end('to')), head = (await page.locator('.time-head').boundingBox())!
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x, a.y - 40); await page.mouse.move(a.x, head.y + 10); await page.mouse.up()
    await page.getByText(/沒有接到任何一件/).waitFor()
    expect(await pairs(w)).toEqual(before)
  } finally { await w.close() }
})

test('只用鍵盤：走到線、換一條、打開、刪掉、復原', { timeout: 60_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await openPlan(page)
    const before = await pairs(w), now = () => page.evaluate(() => document.activeElement?.getAttribute('data-line'))
    // 從最後一件的橫條再按 Tab 就到線上，而且只停一次。
    await page.locator('.time-bar > button').last().focus()
    for (let i = 0; i < 4 && !await now(); i++) await page.keyboard.press('Tab')
    const first = await now()
    expect(first).toBeTruthy()
    await page.keyboard.press('ArrowDown')
    const second = await now()
    expect(second).not.toBe(first)
    await shot(page, 'keys')
    await page.keyboard.press('Enter'); await card(page).waitFor()
    await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'detached' })
    await expect.poll(now).toBe(second)
    await page.keyboard.press('Delete')
    await expect.poll(async () => (await pairs(w)).length).toBe(before.length - 1)
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click(); await expect.poll(() => pairs(w)).toEqual(before)
  } finally { await w.close() }
})

test('依負責人排成一列、線很短時也點得到；只能看的人點了知道是什麼意思，但不能改', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await openPlan(page)
    const before = await pairs(w)
    await settings(page); await page.getByLabel('每一列').selectOption({ label: '同一個「負責人」的事' }); await page.keyboard.press('Escape')
    await page.getByLabel('每一列').waitFor({ state: 'detached' })
    for (const pair of before) { const [a, b] = pair.split('→') as [string, string]; await pick(page, a, b); await page.keyboard.press('Escape') }
    await shot(page, 'lanes')
    const guest = await w.open(browser, { home: true, as: 'view' }); await openPlan(guest)
    await pick(guest, '量新倉庫尺寸', '訂貨架')
    await card(guest).getByText('「量新倉庫尺寸」做完，才開始「訂貨架」。').waitFor()
    await shot(guest, 'view')
    expect(await card(guest).getByRole('button').count()).toBe(1)
    expect(await guest.locator('.time-end').count()).toBe(0)
    await guest.keyboard.press('Delete'); await guest.waitForTimeout(300)
    expect(await pairs(w)).toEqual(before)
  } finally { await w.close() }
})

test('同事剛改過先後時，先換成最新的再讓人決定，不會蓋掉', { timeout: 60_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await openPlan(page)
    await pick(page, '拍產品照片', '套用到每一頁')
    const { rows } = await w.call('POST', `/tables/${TABLE}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }) as { rows: { id: string; values: Record<string, string> }[] }
    const row = (n: string) => rows.find((r) => r.values['工作內容'] === n)!
    await w.call('POST', `/tables/${TABLE}/changes`, { update: [{ id: row('套用到每一頁').id, values: { 要等哪幾件: `${row('套用到每一頁').values['要等哪幾件']}\n${row('選攤位').id}` } }] })
    await card(page).getByRole('button', { name: '刪掉這條線' }).click()
    await page.getByText(/還沒改。同事剛改了/).waitFor()
    expect(await pairs(w)).toContain('選攤位→套用到每一頁')
    await card(page).getByRole('button', { name: '刪掉這條線' }).click()
    await expect.poll(() => pairs(w)).not.toContain('拍產品照片→套用到每一頁')
    expect(await pairs(w)).toContain('選攤位→套用到每一頁')
  } finally { await w.close() }
})

test('網路慢時，剛復原就馬上再改：照最新的改，不會說成同事改的', { timeout: 90_000 }, async () => {
  const w = await world()
  try {
    const page = await w.open(browser, { home: true }); await openPlan(page); await page.setViewportSize({ width: 1200, height: 1000 })
    const before = await pairs(w)
    await pick(page, '訂貨架', '搬貨與盤點'); await card(page).getByRole('button', { name: '刪掉這條線' }).click()
    await expect.poll(() => pairs(w)).not.toContain('訂貨架→搬貨與盤點')
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).waitFor(); await page.waitForTimeout(500)
    // 從現在起每個要求都慢一點；復原還沒回來，就刪掉另一條接在同一件上的線。
    await page.route(/\/api\//, async (r) => { await new Promise((d) => setTimeout(d, 600)); await r.continue().catch(() => {}) })
    await line(page, '量新倉庫尺寸', '訂貨架').focus()
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click()
    await line(page, '量新倉庫尺寸', '訂貨架').focus(); await page.keyboard.press('Delete')
    await expect.poll(() => pairs(w)).toEqual(before.filter((p) => p !== '量新倉庫尺寸→訂貨架'))
    expect(await page.getByText(/還沒改/).count()).toBe(0)
  } finally { await w.close() }
})
