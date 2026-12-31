import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
const shot = (name: string) => (process.env.SHOT ? { path: `${process.env.SHOT}-${name}.png` } : null)

test('表名旁邊寫著誰負責、多久前更新；停下來的表問一次負責的人，說很少改就不再問', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.addMember('view', 'someone@example.com')
    // 示範資料的「工作」以前每週都有人改，最近 70 天沒有。
    const { rows: [t] } = await world.pool.query<{ oid: string }>(`select '"工作"'::regclass::oid::text as oid`)
    await world.pool.query('delete from tabloom.history where table_oid = $1', [t!.oid])
    await world.pool.query(`insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload, at)
      select id, owner_id, $1, '1', 'update', '', now() - make_interval(days => 70 + 7 * n) from tabloom.databases, generate_series(0, 9) n`, [t!.oid])

    for (const phone of [false, true]) {
      const page = await world.open(browser, { phone })
      page.setDefaultTimeout(8000)
      if (!phone) { await page.locator('[data-guide=todo]').click(); await page.getByText('「工作」以前常常更新，現在 70 天沒有人改了').waitFor() }
      await page.locator('.sidebar').getByText('工作', { exact: true }).click()
      await page.locator('.checked-on').getByText('2 個月前更新').waitFor()
      await page.getByText('現在 70 天沒有人改了').waitFor()
      await page.locator('.grid td, .cards').first().waitFor()
      const s = shot(phone ? 'phone' : 'desktop')
      if (s) await page.screenshot(s)
      if (!phone) continue
      await page.getByRole('button', { name: '很少改，不用再問' }).click()
      await page.getByText('現在 70 天沒有人改了').waitFor({ state: 'detached' })
      await page.locator('.checked-on').click()
      await page.getByRole('dialog').getByLabel('誰負責').waitFor()
      expect(await page.getByRole('dialog').getByLabel(/^多久提醒.*確認一次/).inputValue()).toBe('36500')
      const d = shot('dialog')
      if (d) await page.screenshot(d)
    }

    // 來查的人看得到要問誰，但不會被問，也改不了。
    const reader = await world.open(browser, { as: 'view' })
    await reader.locator('.sidebar').getByText('工作', { exact: true }).click()
    await reader.locator('.checked-on').getByText('me 負責').waitFor()
    // 不能改的人按了，看得到要找誰，不是改負責人的視窗。
    await reader.locator('.checked-on').click(); await reader.getByText('有問題找誰').waitFor(); expect(await reader.locator('dialog').count()).toBe(0)
    await reader.keyboard.press('Escape')
    const r = shot('reader')
    if (r) await reader.screenshot(r)
  } finally { await world.close() }
})
