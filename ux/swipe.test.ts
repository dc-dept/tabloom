import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig, type WideConfig } from '../shared/types.ts'
import { launch, newWorld } from './world.ts'

/** 手機上往右滑：看得出是哪一筆、輸入格不被蓋住、右邊還有欄時看得出來。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const views: Record<string, string> = {}

beforeAll(async () => {
  [browser, world] = await Promise.all([launch(), newWorld()])
  const { call } = world, lines = ['A 線組裝', 'B 線組裝', 'C 線組裝', 'D 線組裝', 'E 線組裝', 'F 線組裝', 'G 線組裝', 'H 線組裝']
  await call('POST', '/tables', { name: '產量', fields: [{ name: '產線', kind: 'select', options: lines }, { name: '日期', kind: 'date' }, { name: '班別', kind: 'select', options: ['早班', '晚班'] }, { name: '實際', kind: 'number' }, { name: '備註', kind: 'text' }] })
  for (const 產線 of lines.slice(0, 3)) for (const day of [26, 27, 28]) await call('POST', '/tables/產量/rows', { values: { 產線, 日期: `2026-12-${day}`, 班別: 產線 === lines[0] ? '早班' : '晚班', 實際: 100 + day, 備註: '正常' } })
  await call('POST', '/tables', { name: '同事', fields: [{ name: '工號', kind: 'text' }, { name: '姓名', kind: 'text' }, { name: '部門', kind: 'text' }, { name: '分機', kind: 'text' }, { name: '座位', kind: 'text' }] })
  for (const [i, 姓名] of ['王小明', '李小華', '陳大文'].entries()) await call('POST', '/tables/同事/rows', { values: { 工號: `E00${i}`, 姓名, 部門: '品保', 分機: `10${i}`, 座位: `${i} 樓` } })
  const make = async (name: string, wide: WideConfig) => { views[name] = (await call('POST', '/tables/產量/views', { kind: 'wide', name, config: { ...emptyConfig(), wide } })).id }
  await make('每天', { rows: ['產線'], column: '日期', cells: ['實際'], every: 'day', span: 'month' })
  await make('每班', { rows: ['產線', '班別'], column: '日期', cells: ['實際'], every: 'day', span: 'month' })
  await make('各線', { rows: ['日期'], column: '產線', cells: ['實際'], every: 'day', sums: true })
  await make('排班', { rows: ['班別'], column: '日期', cells: ['產線'], every: 'day', span: 'week', blocks: true })
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() })

const open = async (table: string, view?: string) => {
  const page = await world.open(browser, { phone: true, home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
  page.setDefaultTimeout(6000)
  await page.goto(`${world.origin}/#${[d.id, table, ...(view ? [views[view]!] : [])].map(encodeURIComponent).join('/')}`)
  return page
}
/** 真的看得到：四個角往內一點，最上面的都是它自己。 */
const seen = (at: Locator) => at.evaluate((el) => {
  const b = el.getBoundingClientRect()
  return ([[b.left + 4, b.top + 4], [b.right - 4, b.top + 4], [b.left + 4, b.bottom - 4], [b.right - 4, b.bottom - 4]] as const).every(([x, y]) => { const top = document.elementFromPoint(x, y); return !!top && (el.contains(top) || top.contains(el) && top.tagName === 'TD') })
})
const swipe = async (page: Page, box: string, left: number) => { await page.locator(box).evaluate((e, x) => { e.scrollLeft = x }, left); await page.waitForTimeout(300) }
/** 右邊有沒有那道淡影。 */
const hinted = (page: Page, box: string) => page.locator(box).evaluate((e) => getComputedStyle(e.parentElement!, '::after').backgroundImage.includes('gradient'))

test('寬表往右滑到月底，產線和班別都留在左邊；點格子時也不會被它們蓋住', { timeout: 40_000 }, async () => {
  for (const [view, leads] of [['每天', 1], ['每班', 2]] as const) {
    const page = await open('產量', view)
    try {
      await page.locator('[data-cell="1-2"]').waitFor()
      await swipe(page, '.grid', 900)
      for (let c = 0; c < leads; c++) for (const r of [0, 1, 2]) expect(await seen(page.locator(`[data-cell="${r}-${c}"]`)), `${view} 第 ${r} 列第 ${c} 欄`).toBe(true)
      // 從右邊用方向鍵往左走，走到的那一格都看得到。
      await page.locator('[data-cell="1-14"]').click(); await page.keyboard.press('Escape')
      for (let c = 13; c >= 9; c--) { await page.keyboard.press('ArrowLeft'); await expect.poll(() => seen(page.locator(`[data-cell="1-${c}"]`)), { message: `${view} 走到第 ${c} 欄` }).toBe(true) }
    } finally { await page.context().close() }
  }
})

test('排班格選單比剩下的地方高時，輸入格還是看得到；往右滑也不會從左緣漏出字', { timeout: 40_000 }, async () => {
  const page = await open('產量', '排班')
  try {
    await page.locator('.roster-block').first().waitFor()
    for (const left of [0, 150]) {
      await swipe(page, '.roster', left)
      await page.locator('.roster tbody tr').first().locator('.roster-add').nth(2).click()
      await page.locator('.roster-fill .choices').waitFor(); await page.waitForTimeout(300)
      expect(await seen(page.locator('.roster-fill input'))).toBe(true)
      await page.keyboard.press('Escape'); await page.locator('.roster-fill').waitFor({ state: 'detached' })
    }
    const lead = (await page.locator('.roster tbody th').first().boundingBox())!, box = (await page.locator('.roster').boundingBox())!
    expect(lead.x - box.x).toBeLessThan(2)
  } finally { await page.context().close() }
})

test('一般表格改看表格後往右滑，看得出是哪一筆：第一欄，或工號後面的姓名', { timeout: 40_000 }, async () => {
  for (const [table, c] of [['產量', 0], ['同事', 1]] as const) {
    const page = await open(table)
    try {
      await page.getByRole('button', { name: '其他工具' }).click()
      await page.getByText('改看表格').filter({ visible: true }).first().click()
      await page.locator('[data-cell="0-0"]').waitFor()
      await swipe(page, '.grid', 230)
      expect(await page.locator('.grid').evaluate((e) => e.scrollLeft)).toBeGreaterThan(60)
      for (const r of [0, 1, 2]) expect(await seen(page.locator(`[data-cell="${r}-${c}"]`)), `${table} 第 ${r} 列`).toBe(true)
    } finally { await page.context().close() }
  }
})

test('右邊還有欄時邊緣有淡影，滑到底就收掉', { timeout: 40_000 }, async () => {
  for (const [view, box] of [['各線', '.grid'], ['排班', '.roster']] as const) {
    const page = await open('產量', view)
    try {
      await page.locator(view === '各線' ? '[data-cell="0-1"]' : '.roster-block').first().waitFor()
      await expect.poll(() => hinted(page, box), { message: view }).toBe(true)
      await swipe(page, box, 5000)
      await expect.poll(() => hinted(page, box), { message: view }).toBe(false)
    } finally { await page.context().close() }
  }
})
