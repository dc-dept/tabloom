import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 報告上的數字、統計欄：看到的數字和打開的資料要對得起來，也看得出只算哪一段時間。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })
const DEVICES = [['電腦', false], ['手機', true]] as const
// 伺服器算「今年」看的是真正的今天，所以畫面也要用真正的今天（today），不然跨年就對不上。
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }), year = Number(today.slice(0, 4))
const shot = async (page: Page, device: string, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${name}.png` }) }
const pick = async (page: Page, phone: boolean, table: string) => {
  if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.locator('.sidebar').getByText(table, { exact: true }).click()
  await page.getByRole('heading', { name: table }).first().waitFor()
}
/** 超出自己那個方塊右邊的內容。 */
const spills = (page: Page) => page.locator('.tile').evaluateAll((tiles) => tiles.flatMap((t) => {
  const edge = t.getBoundingClientRect().right
  return [...t.querySelectorAll('.goal, .goal-bar, .before, .numbers, .numbers td, .numbers th, .hint')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 1 && r.right > edge + 0.5 }).map((x) => `${x.className || x.tagName}：${x.textContent}`)
}))

test.each(DEVICES)('%s：報告的數字按下去，剛好是算進去的那幾筆，也看得到同一個合計；卡片不超出畫面', { timeout: 90_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/templates', { template: 'budget', clock: { today, timeZone: 'Asia/Taipei' } })
  const { rows: [real] } = await world.pool.query<{ n: number; sum: string; all: number }>(`select count(*) filter (where extract(year from "日期") = $1)::int as n, sum("金額") filter (where extract(year from "日期") = $1)::text as sum, count(*)::int as all from public."範本-支出紀錄"`, [year])
  expect(real!.n).toBeLessThan(real!.all)
  const money = `NT$${Number(real!.sum).toLocaleString()}`
  const { tables } = await world.call('GET', '/tables')
  const spent = tables.find((t: { name: string }) => t.name === '範本-支出紀錄'), report = spent.views.find((v: { name: string }) => v.name === '預算報告')
  const page = await world.open(browser, { phone, today: true })
  page.setDefaultTimeout(8000)
  try {
    const to = () => page.evaluate((h) => { location.hash = h }, `#1/${encodeURIComponent('範本-支出紀錄')}/${report.id}`)
    await to()
    const card = page.locator('.tile-number', { hasText: '今年已支出' })
    await card.getByText(money, { exact: true }).waitFor()
    await page.locator('.numbers').first().waitFor()
    await shot(page, device, '報告')
    expect(await spills(page)).toEqual([])
    if (process.env.SHOT) { await page.locator('.numbers').first().scrollIntoViewIfNeeded(); await shot(page, device, '對照表') }
    await card.locator('> button').click()
    const said = page.getByRole('status').filter({ hasText: `報告的「今年已支出（${year}）」就是這 ${real!.n} 筆` })
    await said.getByText(money).waitFor()
    await shot(page, device, '打開的清單')
    // 多出來的合計只在自己畫面上，沒有存給大家。
    const layout = async () => (await world.call('GET', '/tables')).tables.find((t: { name: string }) => t.name === '範本-支出紀錄').layout
    expect(await layout()).toEqual(spent.layout)
    // 拿掉條件就是全部，不再說是報告的那幾筆。
    await page.getByRole('button', { name: '拿掉這個條件' }).first().click()
    await page.getByRole('button', { name: new RegExp(`^全部\\s*${real!.all}$`) }).first().waitFor()
    expect(await said.count()).toBe(0)
    // 之後直接打開那張表，是平常的樣子。
    await to(); await card.waitFor()
    await page.evaluate((h) => { location.hash = h }, `#1/${encodeURIComponent('範本-支出紀錄')}`)
    await page.getByRole('button', { name: new RegExp(`^全部\\s*${real!.all}$`) }).first().waitFor()
    expect(await said.count()).toBe(0)
  } finally { await page.context().close(); await world.close() }
})

test('符合任何一項的檢視，加上時間以後打開的還是同樣那幾筆，下載的也是', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const rows = [['甲', `${year}-01-05`, '一樓', '100'], ['乙', `${year}-01-06`, '倉庫', '20'], ['丙', `${year}-01-07`, '二樓', '3'], ['丁', `${year - 1}-01-05`, '一樓', '4000']]
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['項目', '日期', '地點', '費用'], kinds: ['text', 'date', 'select', 'number'], rows })
  const base = { hidden: [], sorts: [] }
  const some = await world.call('POST', '/tables/報修/views', { name: '一樓或倉庫', kind: 'grid', config: { ...base, match: 'any', filters: [{ field: '地點', op: 'is', value: '一樓' }, { field: '地點', op: 'is', value: '倉庫' }] } })
  const report = await world.call('POST', '/tables/報修/views', { name: '月報', kind: 'overview', config: { ...base, match: 'all', filters: [], tiles: [{ table: '報修', view: some.id, total: { op: 'sum', field: '費用' }, during: { field: '日期', value: '今年' } }] } })
  const page = await world.open(browser, { today: true })
  page.setDefaultTimeout(8000)
  try {
    await page.evaluate((h) => { location.hash = h }, `#1/${encodeURIComponent('報修')}/${report.id}`)
    await page.locator('.tile-number').getByText('120', { exact: true }).waitFor()
    await page.locator('.tile-number > button').click()
    await page.getByRole('status').filter({ hasText: '就是這 2 筆' }).getByText('120').waitFor()
    const get = page.getByRole('button', { name: /下載這 2 筆/ })
    if (!await get.isVisible()) await page.locator('[data-use=tools]').click()
    const [sent] = await Promise.all([page.waitForRequest((r) => r.url().endsWith('/export')), get.click()])
    expect(sent.postDataJSON().within).toEqual([{ field: '日期', op: 'during', value: '今年' }])
    await page.getByRole('button', { name: '看全部資料' }).click()
    await page.getByText('共 3 筆').first().waitFor()
  } finally { await page.context().close(); await world.close() }
})

test.each(DEVICES)('%s：統計欄自己取名，改成只算今年以後，不用移過去也看得到', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '設備台帳', fields: [{ name: '設備編號', kind: 'text' }] })
  await world.call('POST', '/tables', { name: '外借紀錄', fields: [{ name: '事由', kind: 'text' }, { name: '借出日', kind: 'date' }] })
  await world.call('POST', '/tables/外借紀錄/fields', { name: '設備', kind: 'link', linkTable: '設備台帳' })
  await world.call('POST', '/tables/設備台帳/rows', { values: { 設備編號: 'EQ-1' } })
  const { rows: [row] } = await world.pool.query<{ id: number }>('select id from public."設備台帳"')
  for (const 借出日 of [`${year}-01-02`, `${year - 1}-05-02`]) await world.call('POST', '/tables/外借紀錄/rows', { values: { 事由: '展覽', 借出日, 設備: String(row!.id) } })
  await world.call('PUT', '/tables/設備台帳/rollups', { name: '借過幾次', rollup: { table: '外借紀錄', link: '設備', during: { field: '借出日', value: '今年', timeZone: 'Asia/Taipei' } } })
  const page = await world.open(browser, { phone, today: true })
  page.setDefaultTimeout(8000)
  try {
    await pick(page, phone, '設備台帳')
    const at = page.locator('main').getByText('只算今年的').first()
    await at.waitFor()
    expect(await at.evaluate((x) => x.getBoundingClientRect().right <= innerWidth && x.scrollWidth <= x.clientWidth + 1)).toBe(true)
    await shot(page, device, '統計欄')
    if (phone) { if (!await page.getByText('改看表格').first().isVisible()) await page.getByRole('button', { name: '其他工具' }).click(); await page.getByText('改看表格').filter({ visible: true }).first().click(); await page.locator('thead').getByText('只算今年的').waitFor(); await shot(page, device, '統計欄-表格') }
  } finally { await page.context().close(); await world.close() }
})

test.each(DEVICES)('%s：報告裡只算今年的圖，按標題打開也只算今年；符合任何一項的圖也一樣', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  const rows = [['甲', `${year}-01-05`, '一樓', '100'], ['乙', `${year}-01-06`, '倉庫', '20'], ['丙', `${year}-01-07`, '二樓', '3'], ['丁', `${year - 1}-01-05`, '一樓', '4000']]
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['項目', '日期', '地點', '費用'], kinds: ['text', 'date', 'select', 'number'], rows })
  const base = { hidden: [], sorts: [] }, chart = { by: '地點', chart: { shape: 'bar', total: { op: 'sum', field: '費用' } } }, during = { field: '日期', value: '今年' }
  const all = await world.call('POST', '/tables/報修/views', { name: '各地點費用', kind: 'chart', config: { ...base, match: 'all', filters: [], ...chart } })
  const some = await world.call('POST', '/tables/報修/views', { name: '兩個地點', kind: 'chart', config: { ...base, match: 'any', filters: [{ field: '地點', op: 'is', value: '一樓' }, { field: '地點', op: 'is', value: '倉庫' }], ...chart } })
  const report = await world.call('POST', '/tables/報修/views', { name: '月報', kind: 'overview', config: { ...base, match: 'all', filters: [], tiles: [{ table: '報修', view: all.id, during }, { table: '報修', view: some.id, during }] } })
  const page = await world.open(browser, { phone, today: true })
  page.setDefaultTimeout(8000)
  try {
    for (const name of ['各地點費用', '兩個地點']) {
      await page.evaluate((h) => { location.hash = h }, `#1/${encodeURIComponent('報修')}/${report.id}`)
      const tile = page.getByRole('region', { name })
      await tile.locator('[role=button][aria-label^="一樓"]').and(page.locator('[aria-label*="100"]')).waitFor()
      await tile.getByRole('button', { name, exact: true }).click()
      await page.getByRole('status').filter({ hasText: `和報告上的「${name}」一樣，只算今年（${year}）。` }).waitFor()
      expect(await page.getByText('（全部時間）').count()).toBe(0)
      await page.locator('main [role=button][aria-label^="一樓"]').and(page.locator('[aria-label*="100"]')).waitFor()
      expect(await page.locator('main [aria-label*="4,1"]').count()).toBe(0)
      await shot(page, device, `打開${name}`)
    }
    await page.getByRole('button', { name: '看全部資料' }).click()
    await page.locator('main [role=button][aria-label^="一樓"]').and(page.locator('[aria-label*="4,100"]')).waitFor()
  } finally { await page.context().close(); await world.close() }
})
