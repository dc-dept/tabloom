import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('從首頁點甘特圖就能試；換成自己的之後名稱拿掉「範本-」，按復原範例就回來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { home: true })
  try {
    page.setDefaultTimeout(8000)
    const front = page.getByRole('region', { name: '範例' })
    await front.getByRole('button', { name: '甘特圖' }).click()
    await page.getByRole('button', { name: '建立範本來試' }).click()
    await page.getByRole('heading', { name: '範本-專案工作' }).waitFor()
    await page.locator('.timeline').getByText('新官網上線').first().waitFor()
    // 不在某個畫面上的功能，換到全部資料來試，說明也留著。
    await page.getByRole('group', { name: '試試看' }).getByRole('button', { name: '留言與提到同事' }).click()
    await page.getByText('打開「拍產品照片」').waitFor()
    // 建立過的，從首頁直接打開，不會再建一組。
    await page.getByRole('button', { name: '首頁', exact: true }).click()
    await front.getByRole('button', { name: '看板' }).click()
    await page.locator('.kanban').waitFor()
    expect((await world.pool.query(`select from pg_tables where schemaname = 'public' and tablename = '範本-專案工作 2'`)).rowCount).toBe(0)

    await page.getByRole('button', { name: '換成自己的' }).click()
    await page.getByRole('button', { name: '清掉範例' }).click()
    await page.getByRole('heading', { name: '專案工作', exact: true }).waitFor()
    const rows = async () => (await world.pool.query('select from public."專案工作"')).rowCount
    expect(await rows()).toBe(0)
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await page.getByRole('group', { name: '試試看' }).waitFor()
    expect(await rows()).toBe(13)
  } finally {
    await page.context().close()
    await world.close()
  }
})
