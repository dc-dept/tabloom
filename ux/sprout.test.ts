import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createPool } from '../server/db.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('絨絨獸：先試戴再換，首頁跟著變，也能收起來再帶回來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  const pool = createPool({ connectionString: process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux' })
  try {
    page.setDefaultTimeout(5000)
    await pool.query(`insert into tabloom.sunshine select id, '2026-01-01', 'care', 20, '{}' from tabloom.users`)
    await page.reload()
    await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click()
    const card = page.locator('.sprout-card')
    await card.waitFor()
    // 不能蓋到搜尋。
    const [a, b] = [await card.boundingBox(), await page.locator('.home form').boundingBox()]
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y)
    const before = await card.locator('svg').innerHTML()
    await card.click()
    await page.getByRole('button', { name: /草帽/ }).click()
    await page.getByRole('button', { name: '用 30 點換「草帽」' }).click()
    await page.getByRole('button', { name: /草帽 ?戴著/ }).waitFor()
    // 不夠的說還差多少，任務才有的說要做什麼。
    await page.getByRole('button', { name: /巫師帽/ }).click()
    await page.getByText(/還差 \d+ 點/).waitFor()
    await page.getByRole('button', { name: /皇冠/ }).click()
    await page.getByText('要完成任務「大家都在用」').waitFor()
    // 圖鑑：還沒推出的只有影子，也不能先換。
    await page.getByRole('button', { name: '圖鑑', exact: true }).click()
    const horse = page.getByRole('button', { name: /馬帽/ })
    expect(await horse.isDisabled()).toBe(true)
    expect(await horse.locator('[data-ahead]').count()).toBe(1)
    // 看得到每一階，還沒長到的說還差多少。
    await page.getByRole('button', { name: '長大', exact: true }).click()
    expect(await page.locator('.sprout-grow li').count()).toBe(6)
    expect(await page.locator('.sprout-grow li[data-now]').innerText()).toContain('織出第一格')
    expect(await page.locator('.sprout-grow [data-ahead]').count()).toBe(4)
    await page.getByRole('button', { name: '完成', exact: true }).click()
    expect(await card.locator('svg').innerHTML()).not.toBe(before)
    await card.click()
    await page.getByRole('button', { name: '收起絨絨獸' }).click()
    await page.getByRole('button', { name: '再帶回來' }).waitFor()
    expect(await card.count()).toBe(0)
    await page.getByRole('button', { name: '再帶回來' }).click()
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await card.waitFor()
  } finally { await pool.end(); await world.close() }
})
