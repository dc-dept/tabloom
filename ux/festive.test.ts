import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

const DAYS: [string, string | null][] = [['2026-12-22', 'solstice'], ['2028-02-04', 'budding'], ['2026-12-25', 'christmas'], ['2026-12-31', 'newyear'], ['2027-02-06', 'spring'], ['2027-02-20', 'lantern'], ['2027-03-10', null], ['2027-06-09', 'dragon'], ['2027-09-15', 'moon'], ['2027-10-31', 'halloween']]

test.each([['電腦', false], ['手機', true]] as const)('%s：首頁跟著日子換上節慶的圖，平常沒有，也不蓋到別的東西', { timeout: 90_000 }, async (device, phone) => {
  const page = await world.open(browser, { phone, home: true })
  for (const dark of [false, true]) {
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
    for (const [day, kind] of DAYS) {
      await page.context().clock.setFixedTime(`${day}T10:00:00+08:00`)
      await page.reload()
      await page.locator('.home h1').waitFor()
      const art = page.locator('.home .festive')
      expect([day, await art.count(), await page.locator('.brand .charm:visible').count() > 0]).toEqual([day, kind ? 1 : 0, !!kind])
      expect([day, await page.locator('.brand:visible .ellipsis').first().evaluate((e) => e.scrollWidth <= e.clientWidth)], '名稱被切掉').toEqual([day, true])
      if (kind) {
        expect(await art.getAttribute('data-festival')).toBe(kind)
        const a = (await art.boundingBox())!
        for (const other of ['.home h1', '.home form', '.wish']) {
          const b = (await page.locator(other).boundingBox())!
          expect([day, other, a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1]).toEqual([day, other, false])
        }
      }
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${dark ? '深' : '淺'}-${day}.png`, animations: 'disabled' })
    }
  }
})

test('按圖換一句祝福；在「顯示方式」關掉後，換一台電腦也不會出現', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true })
  page.setDefaultTimeout(5000)
  const wish = page.locator('.wish'), first = await wish.textContent()
  await page.getByRole('button', { name: '新年的圖，按一下換一句祝福' }).click()
  expect(await wish.textContent()).not.toBe(first)
  await page.getByRole('button', { name: /你的帳號與設定/ }).click()
  await page.getByRole('button', { name: '顯示方式' }).click()
  const dialog = page.locator('dialog', { hasText: '疏密' })
  await dialog.getByText('下一個是春節，1月30日開始。').waitFor()
  if (process.env.SHOT) await dialog.screenshot({ path: `${process.env.SHOT}-dialog.png` })
  const saved = page.waitForResponse((r) => r.url().endsWith('/me/display') && r.ok())
  await dialog.getByRole('button', { name: '不要', exact: true }).click()
  await saved
  await page.locator('.festive, .charm').first().waitFor({ state: 'detached' })
  const another = await world.open(browser, { like: page, home: true })
  await another.locator('.home h1').waitFor()
  await expect.poll(() => another.locator('.festive, .charm').count()).toBe(0)
})
