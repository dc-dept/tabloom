import { mkdirSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fill, walk } from './looks.ts'
import { words } from './words.ts'
import { launch, newWorld } from './world.ts'

/** 每個畫面平常露出的說明最多幾個字。超過時改用數字、標籤、範例或「ⓘ」，不要調高這個數字。 */
const WORDS = 45

/** 已經知道、還沒修好的問題。修好就把那一行刪掉，不要為了通過而加新的。 */
const KNOWN: Record<string, string[]> = {}

// 指定資料夾時，每個畫面也存成圖片，讓 compare-looks.ts 和 main 比對。
const SHOTS = process.env.LOOKS_DIR

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  browser = await launch(); world = await newWorld(); await fill(world)
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

test.each([['電腦', false], ['寬螢幕', 'wide'], ['手機', true]] as const)('%s：功能放在一起時，沒有東西被切掉、超出方塊或印出選單', { timeout: 90_000 }, async (device, phone) => {
  const wrong: Record<string, string[]> = {}
  await walk(world, browser, phone, async (name, found, page) => {
    const screen = `${device} ${name}`, fresh = found.filter((f) => !KNOWN[screen]?.includes(f))
    if (!name.endsWith('（列印）')) {
      const said = await words(page)
      if (said.total > WORDS) fresh.push(`說明有 ${said.total} 個字，超過 ${WORDS}：${said.longest.join('｜')}`)
    }
    if (fresh.length) wrong[screen] = fresh
    if (SHOTS && !name.endsWith('（列印）')) await page.screenshot({ path: `${SHOTS}/${screen}.png`, animations: 'disabled', caret: 'hide' })
  })
  expect(wrong).toEqual({})
})
