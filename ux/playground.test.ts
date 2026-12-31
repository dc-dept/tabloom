import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { STORY } from '../server/demoStory.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
const SHOTS = process.env.SHOTS_DIR

test('測試區：第一次登入就看得到示範資料與說明；管理員看清楚會清掉什麼再重建', async () => {
  const world = await newWorld({ playground: true })
  try {
    for (const phone of [false, true]) {
      // guest 有帳號，但沒有人邀請。
      const guest = await world.open(browser, { as: 'guest', phone, home: true })
      await guest.getByText('隨意玩，玩壞也沒關係').waitFor()
      expect(await guest.getByText('現在沒有你能看的資料').count()).toBe(0)
      expect(await guest.getByRole('button', { name: '現在重建' }).count()).toBe(0)
      if (SHOTS) await guest.screenshot({ path: `${SHOTS}/guest-${phone ? 'phone' : 'desktop'}.png` })
      await guest.close()
    }
    await world.call('POST', '/tables', { name: '亂玩的' })
    for (const phone of [false, true]) {
      const page = await world.open(browser, { phone, home: true })
      await page.getByRole('button', { name: '現在重建' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText(`會清掉 ${STORY.length + (phone ? 0 : 1)} 張表`).waitFor()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/reset-${phone ? 'phone' : 'desktop'}.png` })
      await dialog.getByRole('button', { name: '清掉並重建' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect(await page.getByText('亂玩的').count()).toBe(0)
      await page.getByText('隨意玩，玩壞也沒關係').waitFor()
      expect(await page.locator('.banner.error').count()).toBe(0)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${phone ? 'phone' : 'desktop'}.png` })
      await page.close()
    }
  } finally { await world.close() }
}, 90_000)
