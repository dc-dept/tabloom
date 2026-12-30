import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 開著畫面的時候被移出：不必等他自己重新整理，畫面上的內容就要收掉。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('被移出的同事，正開著的表格與首頁都會自己收掉', { timeout: 120_000 }, async () => {
  const world = await newWorld()
  try {
    const table = await world.open(browser, { as: 'view', email: 'a@example.com' }), home = await world.open(browser, { as: 'view', email: 'b@example.com', home: true, phone: true })
    await table.locator('.grid tbody td').first().waitFor()
    await home.locator('.home').waitFor()
    const { rows } = await world.pool.query<{ id: string }>(`select id::text from tabloom.users where email in ('a@example.com', 'b@example.com')`)
    expect(rows).toHaveLength(2)
    for (const r of rows) await world.call('DELETE', `/members/${r.id}`)
    await expect.poll(() => table.locator('.grid').count(), { timeout: 15_000 }).toBe(0)
    await table.getByText('你還不能看這份資料').waitFor()
    await expect.poll(() => home.locator('.home').count(), { timeout: 20_000 }).toBe(0)
  } finally { await world.close() }
})
