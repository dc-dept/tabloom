import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 上面的說明很多、畫面又矮時，圖還是看得到。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('筆電與手機上，甘特圖不會被上面的說明擠到看不見', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.setViewportSize({ width: 1366, height: 650 })
    await page.locator('.sidebar').getByText('範本-專案工作', { exact: true }).click()
    await page.getByLabel('每一列').selectOption({ label: '同一個「負責人」的事' })
    const box = page.locator('.time-box')
    await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(200)
    await page.locator('.timeline').evaluate((e) => { e.scrollTop = e.scrollHeight })
    await page.locator('.time-box').getByText('上線前測試').first().waitFor()
    expect((await box.boundingBox())!.y).toBeLessThan(420)

    const phone = await world.open(browser, { phone: true, home: true }); phone.setDefaultTimeout(8000)
    await phone.getByRole('button', { name: '所有表格', exact: true }).click()
    await phone.locator('.sidebar').getByText('範本-專案工作', { exact: true }).click()
    // 第一眼就看得到幾條，不必先往下捲。
    await expect.poll(async () => (await phone.locator('.time-box').boundingBox())!.y).toBeLessThan(530)
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-phone.png`, scale: 'css' })
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：匯入新版的檔案時，「會變成兩份」與「更新原有的資料」馬上看得到`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '設備清單', fields: ['編號', '名稱', '類別', '保管人', '放在哪裡'].map((name) => ({ name, kind: 'text' })) })
    for (const n of [1, 2, 3]) await world.call('POST', '/tables/設備清單/rows', { values: { 編號: `E-00${n}`, 名稱: '投影機', 類別: '會議' } })
    const page = await world.open(browser, { home: true, phone }); page.setDefaultTimeout(8000)
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('設備清單').click()
    await page.getByText('更多 ⋯').first().click()
    await page.getByText('匯入 Excel 或 CSV').click()
    await page.locator('dialog input[type=file]').setInputFiles({ name: '設備清單 新版.csv', mimeType: 'text/csv', buffer: Buffer.from('編號,名稱,類別,保管人,放在哪裡\nE-001,投影機,會議,林,3F\nE-002,示波器,量測,王,3F\nE-003,筆電,電腦,林,2F\nE-030,麥克風,會議,王,1F\n') })
    await page.getByRole('button', { name: '檢查', exact: true }).click()
    const update = page.getByRole('button', { name: '更新原有的資料' })
    await update.waitFor()
    // 真的看得到：那一點上面沒有蓋著別的東西。
    const shown = (text: string) => page.getByText(text).evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + 20, b.y + 8)) })
    await expect.poll(() => shown('檔案裡有 3 筆的「編號」已經在表格裡')).toBe(true)
    expect(await shown('更新原有的資料')).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-import-${phone}.png`, scale: 'css' })
    await update.click()
    await page.getByRole('button', { name: /^更新表格/ }).click()
    await expect.poll(async () => (await world.pool.query('select count(*)::int n from "設備清單"').catch(() => world.pool.query('select count(*)::int n from demo."設備清單"'))).rows[0].n).toBe(4)
  } finally { await world.close() }
})
