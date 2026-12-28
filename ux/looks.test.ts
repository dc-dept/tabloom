import { mkdirSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fill, walk } from './looks.ts'
import { launch, newWorld } from './world.ts'

/** 已經知道、還沒修好的問題。修好就把那一行刪掉，不要為了通過而加新的。 */
const KNOWN: Record<string, string[]> = {
  '手機 月報': ['「NT$5,590,003」超出方塊', '「NT$1,200,002」超出方塊'],
}

// 指定資料夾時，每個畫面也存成圖片，讓 compare-looks.ts 和 main 比對。
const SHOTS = process.env.LOOKS_DIR

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  browser = await launch(); world = await newWorld(); await fill(world)
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

test.each([['電腦', false], ['手機', true]] as const)('%s：功能放在一起時，沒有東西被切掉、超出方塊或印出選單', { timeout: 90_000 }, async (device, phone) => {
  const wrong: Record<string, string[]> = {}
  await walk(world, browser, phone, async (name, found, page) => {
    const screen = `${device} ${name}`, fresh = found.filter((f) => !KNOWN[screen]?.includes(f))
    if (fresh.length) wrong[screen] = fresh
    if (SHOTS && !name.endsWith('（列印）')) await page.screenshot({ path: `${SHOTS}/${screen}.png`, animations: 'disabled', caret: 'hide' })
  })
  expect(wrong).toEqual({})
})
