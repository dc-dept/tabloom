import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

test('不急的只有一個小點，念得出是什麼，看過就不見；等人處理的有數字', { timeout: 60_000 }, async () => {
  const amy = await world.open(browser, { as: 'view' }); amy.setDefaultTimeout(6000)
  await world.pool.query(`insert into tabloom.feedback (user_id, text, reply, replied_at, state) select id, '字想再大一點', '可以調了', now(), 'done' from tabloom.users where email = 'reader@example.com'`)
  await amy.reload()
  const account = amy.getByRole('button', { name: /你的帳號與設定.*有新回覆/ })
  await account.waitFor()
  expect(await account.locator('.news-dot').innerText()).toBe('')
  await account.click()
  // 打開選單，找得到是哪一項。
  const item = amy.locator('.menu button', { hasText: '給意見' }); await item.getByLabel('有新回覆').waitFor(); await item.click()
  await amy.getByText('可以調了').waitFor()
  await expect.poll(() => amy.locator('.news-dot').count()).toBe(0)
  await amy.close()

  // 還沒回覆的意見要管理員處理：外面有數字，選單裡那一項也有。
  await world.pool.query(`insert into tabloom.feedback (user_id, text) select id, '想要列印' from tabloom.users where email = 'reader@example.com'`)
  const boss = await world.open(browser); boss.setDefaultTimeout(6000)
  const mine = boss.getByRole('button', { name: /你的帳號與設定.*1 則意見還沒回覆/ }); await mine.waitFor()
  expect(await mine.locator('.count').innerText()).toBe('1')
  await mine.click()
  expect(await boss.locator('.menu button', { hasText: '大家的意見' }).locator('.count').innerText()).toBe('1')
  await boss.close()
})
