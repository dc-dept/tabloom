import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { STORY } from '../server/learn/demoStory.ts'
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

test('只在按了才重建的測試區：說明寫著可能會重設，按之前看得到還有誰改過', async () => {
  const world = await newWorld({ playground: 'manual' })
  try {
    const guest = await world.open(browser, { as: 'guest', home: true })
    await guest.getByText('測試中，資料可能會重設').waitFor()
    expect(await guest.getByLabel('資料庫', { exact: true }).locator('option').allTextContents()).toEqual(['示範資料庫（示範，可重設）'])
    await guest.evaluate(async () => {
      const read = async (path: string) => (await fetch(`/api${path}`)).json()
      const [d] = await read('/databases')
      const res = await fetch(`/api/databases/${d.id}/tables/${encodeURIComponent('客戶')}/rows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { 客戶: '同事加的' } }) })
      if (!res.ok) throw new Error(await res.text())
    })
    await guest.close()
    for (const phone of [false, true]) {
      const page = await world.open(browser, { phone, home: true })
      await page.getByRole('button', { name: '現在重建' }).click()
      await page.getByRole('dialog').getByText('還有 1 位同事在這裡改過資料').waitFor()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/manual-${phone ? 'phone' : 'desktop'}.png` })
      await page.close()
    }
  } finally { await world.close() }
}, 90_000)
