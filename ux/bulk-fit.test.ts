import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 一次填好幾筆的畫面：要看的東西真的在畫面裡，不是被擠掉或在右邊外面。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

const zone = { check: false, timeZone: 'Asia/Taipei' }
const clock = { today: '2026-12-28', timeZone: 'Asia/Taipei' }
const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
/** 左右都沒有超出畫面，也沒有被外面那一格切掉。 */
const whole = (l: Locator) => l.evaluateAll((all) => all.length > 0 && all.every((e) => {
  const r = e.getBoundingClientRect()
  if (r.width < 1 || r.height < 1 || r.left < -1 || r.right > innerWidth + 1) return false
  for (let p = e.parentElement; p; p = p.parentElement) {
    const b = p.getBoundingClientRect()
    if (getComputedStyle(p).overflowX !== 'visible' && (r.left < b.left - 1 || r.right > b.right + 1)) return false
  }
  return true
}))

test('手機：選取時告示和範例先收起來，清單占大部分畫面，勾選後也是，不選了就回來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'budget', clock })
    const page = await world.open(browser, { phone: true })
    page.setDefaultTimeout(5000)
    await page.goto(`${world.origin}/#1/${encodeURIComponent('範本-預算項目')}`)
    await page.locator('.card').first().waitFor()
    await page.locator('.samples').waitFor()
    await page.getByRole('button', { name: '其他工具' }).click()
    await page.getByRole('button', { name: '選取', exact: true }).click()
    await page.getByLabel(/^選取「/).first().waitFor()
    // 工具還開著就先收起來，這裡只看告示、範例與下面那一列占多少。
    const close = page.getByRole('button', { name: '收起工具' })
    if (await close.isVisible()) await close.click()
    // 清單看得到的高度，占整個畫面幾成。
    const share = () => page.locator('.cards').evaluate((e) => {
      const r = e.getBoundingClientRect(), foot = document.querySelector('.status')!.getBoundingClientRect()
      return (Math.min(r.bottom, foot.top > r.top ? foot.top : innerHeight) - r.top) / innerHeight
    })
    await shot(page, '手機-選取')
    expect(await share()).toBeGreaterThan(0.5)
    await page.getByLabel(/^選取「/).first().check()
    await page.getByLabel(/^選取「/).nth(1).check()
    await page.getByText('已選取 2 筆').waitFor()
    await shot(page, '手機-勾了兩筆')
    expect(await share()).toBeGreaterThan(0.5)
    // 收起來的，不選了就回來。
    await page.getByRole('button', { name: '取消選取' }).click()
    await page.locator('.samples').waitFor(); await page.locator('.care-line').waitFor()
    expect(await page.getByLabel(/^選取「/).count()).toBe(0)
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：接著往下排時，值班人和班別都在視窗裡，不必往右捲', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'rooms', clock })
    const page = await world.open(browser, { phone })
    page.setDefaultTimeout(5000)
    await page.goto(`${world.origin}/#1/${encodeURIComponent('範本-值班表')}`)
    await page.getByLabel('表格選項').click()
    await page.getByText('照順序接著往下排', { exact: true }).click()
    const list = page.locator('.series')
    await list.waitFor()
    await shot(page, `${device}-接著往下排`)
    for (const name of ['值班人', '班別']) expect(await whole(list.getByLabel(new RegExp(` 的${name}$`))), name).toBe(true)
    expect(await list.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    // 對調照樣能按，換的是同一欄的下一次。
    const who = list.getByLabel(/ 的值班人$/), before = await who.evaluateAll((all) => all.map((e) => (e as HTMLSelectElement).value))
    const swap = list.getByRole('button', { name: /和下一次對調$/ })
    expect(await whole(swap)).toBe(true)
    await swap.first().click()
    const after = await who.evaluateAll((all) => all.map((e) => (e as HTMLSelectElement).value))
    expect(after).not.toEqual(before)
    expect(after.toSorted()).toEqual(before.toSorted())
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：照名單換發時，勾選框緊跟著文字，預覽看得到會改的車號與有效期限', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  try {
    await world.call('POST', '/import', { ...zone, name: '停車證', fields: ['證號', '姓名', '部門', '車號', '有效期限', '狀態'], kinds: ['text', 'text', 'select', 'text', 'date', 'select'], rows: [
      ['P001', '王小明', '行政', 'ABC-1234', '2026-12-31', '使用中'], ['P002', '李小華', '行政', 'DEF-5678', '2026-12-31', '使用中'], ['P003', '陳大文', '研發', 'GHI-9012', '2026-12-31', '使用中'],
      ['P004', '林雅婷', '業務', 'JKL-3456', '2026-12-31', '使用中'], ['P005', '張志偉', '研發', 'MNO-7890', '2026-12-31', '使用中'],
    ] })
    const page = await world.open(browser, { phone })
    page.setDefaultTimeout(5000)
    await page.goto(`${world.origin}/#1/${encodeURIComponent('停車證')}`)
    await page.getByLabel('表格選項').click()
    await page.getByText('拿一份名單來核對', { exact: true }).click()
    await page.locator('.paste textarea').fill('證號\t姓名\t車號\t有效期限\nP001\t王小明\tABC-1234\t2027-12-31\nP002\t李小華\tDEF-5678\t2027-12-31\nP003\t陳大文\tGHI-9999\t2027-12-31\nP005\t張志偉\tMNO-7890\t2027-12-31\nP006\t周美玲\tNEW-5555\t2027-12-31')
    await page.getByText('新增或更新資料').click()
    const box = page.getByRole('checkbox', { name: /「狀態」填「使用中」/ })
    await box.scrollIntoViewIfNeeded()
    await shot(page, `${device}-勾選框`)
    expect(await whole(box)).toBe(true)
    // 勾選框到第一個字的距離。
    expect(await box.evaluate((e) => {
      const text = document.createRange()
      text.selectNodeContents(e.parentElement!); text.setStartAfter(e)
      return text.getClientRects()[0]!.left - e.getBoundingClientRect().right
    })).toBeLessThan(16)
    const plans = page.locator('.plans')
    await plans.scrollIntoViewIfNeeded()
    await plans.evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await shot(page, `${device}-預覽`)
    // 改的那一筆，新舊都看得到。
    const changed = plans.locator('tr', { hasText: '陳大文' })
    for (const what of [changed.getByLabel('車號：GHI-9999'), changed.getByText('GHI-9012'), plans.getByLabel(/^有效期限：/)]) expect(await whole(what), String(what)).toBe(true)
    // 字也沒有被自己的格子切掉。
    expect(await plans.locator('td input').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.getAttribute('aria-label')))).toEqual([])
    if (phone) for (const name of ['車號', '有效期限']) expect(await changed.locator(`[data-name="${name}"]`).evaluate((e) => getComputedStyle(e, '::before').content)).toContain(name)
    expect(await plans.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    await page.getByRole('button', { name: /^新增 1 筆、修改 4 筆/ }).click()
    await expect.poll(async () => (await world.pool.query<{ n: string }>(`select "證號" || ' ' || "車號" || ' ' || "狀態" as n from public."停車證" where "有效期限" = '2027-12-31' order by 1`)).rows.map((r) => r.n)).toEqual(['P001 ABC-1234 使用中', 'P002 DEF-5678 使用中', 'P003 GHI-9999 使用中', 'P005 MNO-7890 使用中', 'P006 NEW-5555 使用中'])
  } finally { await world.close() }
})
