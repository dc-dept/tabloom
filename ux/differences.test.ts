import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 核對名單與用新版的檔案更新是同一個入口：先看差在哪裡，再選只核對或更新。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => {
  [browser, world] = await Promise.all([launch(), newWorld()])
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '零件', fields: ['料號', '品名', '數量'], kinds: ['text', 'text', 'number'], rows: [['A01', '螺絲', '30'], ['A02', '墊片', '12'], ['A03', '彈簧', '7'], ['A04', '螺帽', '5'], ['A05', '華司', '9'], ['A06', '插銷', '4']] })
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() })

const NEW = ['料號,品名,數量', 'A01,螺絲,30', 'A02,墊片,20', 'A03,彈簧,7', 'A04,螺帽,5', 'A09,扣環,3']
const open = async (phone = false) => {
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(8000)
  await page.goto(`${world.origin}/#1/${encodeURIComponent('零件')}`)
  await page.getByLabel('表格選項').click()
  await page.getByText('匯入、核對名單', { exact: true }).click()
  await page.getByRole('heading', { name: '匯入、核對「零件」' }).waitFor()
  return page
}
const file = (page: Page, lines: string[]) => page.locator('.paste input[type=file]').setInputFiles({ name: '零件 新版.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) })
const stored = async () => (await world.pool.query('select * from 零件 order by id')).rows
const tallies = (page: Page) => page.getByRole('region', { name: '和表格差在哪裡' }).locator('.tallies li').allInnerTexts()
const FOUR = ['3 內容一樣', '1 內容不同', '1 只在名單上', '2 只在表格裡']
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null)

test('乾淨的檔案直接在同一頁比：只核對不會改到內容，更新才寫入', { timeout: 60_000 }, async () => {
  const page = await open(), was = await stored()
  try {
    await file(page, NEW)
    await expect.poll(() => tallies(page)).toEqual(FOUR)
    await shot(page, 'write')
    await page.getByRole('button', { name: /^只核對/ }).click()
    await page.getByRole('region', { name: '內容不同的' }).getByText('墊片').waitFor()
    expect(await page.getByRole('region', { name: '內容不同的' }).locator('.edit').allInnerTexts()).toEqual(['數量 12 → 20'])
    await page.getByText('華司、插銷').waitFor()
    expect(await tallies(page)).toEqual(FOUR)
    await shot(page, 'look')
    // 要記的另外按，才會出現要寫在哪一欄。
    await page.getByRole('button', { name: '記下誰在名單上、誰不在…' }).click()
    await page.getByRole('button', { name: '標記 6 筆' }).waitFor()
    await page.getByRole('button', { name: '不用記，關閉' }).click()
    expect(await stored()).toEqual(was)
  } finally { await page.context().close() }
})

test('要整理過的檔案由匯入來比，四個數字和兩個選擇都一樣', { timeout: 60_000 }, async () => {
  const page = await open(true), was = await stored()
  try {
    await file(page, ['零件清單 十二月版,,', ...NEW])
    await page.getByRole('heading', { name: '匯入檔案到「零件」' }).waitFor()
    await page.getByRole('button', { name: '檢查', exact: true }).click()
    await expect.poll(() => tallies(page)).toEqual(FOUR)
    await shot(page, 'import-phone')
    await page.getByRole('button', { name: /^只核對/ }).click()
    await page.getByRole('region', { name: '內容不同的' }).getByText('墊片').waitFor()
    await page.getByText('華司、插銷').waitFor()
    expect(await page.locator('.merge-list input[type=checkbox]').count()).toBe(0)
    await shot(page, 'import-look')
    await page.getByRole('button', { name: '核對完了，關閉' }).click()
    expect(await stored()).toEqual(was)
    // 再放一次，這次更新。
    await file(page, ['零件清單 十二月版,,', ...NEW])
    await page.getByRole('button', { name: '檢查', exact: true }).click()
    await page.getByRole('button', { name: '更新表格', exact: true }).click()
    await expect.poll(async () => (await stored()).map((r) => `${r.料號}:${Number(r.數量)}`)).toEqual(['A01:30', 'A02:20', 'A03:7', 'A04:5', 'A05:9', 'A06:4', 'A09:3'])
  } finally { await page.context().close() }
})
