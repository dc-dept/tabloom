import { mkdirSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fill, walk } from './looks.ts'
import { launch, newWorld } from './world.ts'

/** 已經知道、還沒修好的問題。修好就把那一行刪掉，不要為了通過而加新的。 */
const KNOWN: Record<string, string[]> = {
  '電腦 更多選單': ['選單還有空間卻沒有全部列出來'],
  '電腦 日曆（列印）': ['印出了選單「一次看 1 個月」', '印出了選單「畫到「截止日」」', '印出了選單「依「狀態」分顏色」'],
  '手機 更多選單': ['選單還有空間卻沒有全部列出來'],
  '手機 日曆': ['「一次看幾個月」超出畫面', '「到哪天結束」超出畫面', '「顏色」超出畫面', '「拖曳就能改日期」被擠成直的一排'],
  '手機 月報': ['「照原本的設定」超出畫面', '「NT$5,590,003」超出方塊', '「NT$1,200,002」超出方塊'],
  '手機 新增表格': ['「欄位 1」的輸入格太窄', '「欄位 2」的輸入格太窄', '「欄位 3」的輸入格太窄'],
  '手機 邀請同事、設定權限': ['「reader@example.com 看得到哪些」超出畫面', '「reader@example.com 的權限」超出畫面', '「移除 reader@example.com」超出畫面'],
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
