import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('一個畫面出錯時，選單還在，能去別的表格', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const go = (name: string) => page.locator('.sidebar').getByText(name, { exact: true }).click()
    await go('工作')
    await page.locator('.grid').waitFor()
    // 收到看不懂的內容，例如伺服器更新後，分頁還開著舊的畫面。
    const asked = `**/tables/${encodeURIComponent('專案')}/query`
    await page.route(asked, (route) => route.fulfill({ json: { rows: [{ id: '1' }], groups: [], items: 1, total: 1, totals: {} } }))
    await go('專案')
    await page.getByRole('heading', { name: '這個畫面打不開' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await go('工作')
    await page.locator('.grid').waitFor()
    expect(await page.getByText('這個畫面打不開').count()).toBe(0)
    await page.unroute(asked)
    await go('專案')
    await page.locator('.grid').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})
