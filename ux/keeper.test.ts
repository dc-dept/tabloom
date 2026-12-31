import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { KEEPER } from './keeper.ts'
import { Person } from './person.ts'
import { launch, newWorld } from './world.ts'

// 維護一張表的人最容易做錯的三件事：以為藏好了、手機上按到別格、一格一格填。
let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(async () => { await browser.close() })
const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }

async function keep(id: string, run: (page: Page) => Promise<string | void>) {
  const task = KEEPER.find((t) => t.id === `維護者：${id}`)!, world = await newWorld({ me: 'lin@example.com' })
  try {
    await task.before?.(world.call, world.pool, world.colleague)
    const page = await world.open(browser, task), person = new Person(page)
    page.setDefaultTimeout(6000)
    person.answer = await run(page) ?? ''
    expect(await task.check(world.pool, person)).toBeNull()
  } finally { await world.close() }
}

test('先按了隱藏的人，旁邊就是不給誰看，並畫出對方看到的樣子', { timeout: 60_000 }, () => keep('這一欄不能給她看', async (page) => {
  await page.locator('.sidebar').getByText('人員資料', { exact: true }).click()
  await page.locator('.grid thead').getByText('薪級', { exact: true }).click()
  await shot(page, 'menu')
  await page.getByText('隱藏這一欄（只是畫面不列出）').click()
  await shot(page, 'hide')
  await page.getByRole('button', { name: '「薪級」不給某些人看' }).click()
  const dialog = page.locator('dialog[open]')
  await dialog.locator('.seen-as').waitFor()
  await shot(page, 'who')
  await dialog.getByRole('group', { name: /^mei/ }).getByRole('button', { name: '看不到' }).click()
  await dialog.locator('.seen-as td[data-as=hide]').waitFor()
  await shot(page, 'who2')
  await dialog.getByRole('button', { name: '儲存' }).click()
  await dialog.getByText('已經生效').waitFor()
  await shot(page, 'who3')
  // 從欄位的選單直接打開同一個視窗，記得剛才的設定；從同事那邊看也一樣。
  await dialog.getByRole('button', { name: '完成' }).click()
  await page.getByText('邀請同事、設定權限').click()
  await page.getByRole('button', { name: /^已經在用的人/ }).click()
  await page.getByLabel('mei@example.com 看得到哪些資料').click()
  await expect.poll(() => page.getByLabel('「薪級」看不看得到').inputValue()).toBe('hide')
  await page.locator('.seen-as td[data-as=hide]').waitFor()
  await shot(page, 'limits')
}))

test('手機上打開下一筆時，每一格都在原來的位置', { timeout: 60_000 }, () => keep('站著用手機改', async (page) => {
  const panel = page.locator('.panel'), at = async () => (await panel.getByRole('group', { name: '狀態' }).boundingBox())!.y
  // 滑出來的動畫停了才量。
  const top = async () => { for (let last = await at(); ; ) { await page.waitForTimeout(120); const now = await at(); if (now === last) return now; last = now } }
  await page.locator('.sidebar').getByText('AED 清單', { exact: true }).click()
  await page.locator('.card', { hasText: 'AED-11' }).click()
  const was = await top()
  await panel.getByRole('button', { name: '正常', exact: true }).click()
  await panel.getByRole('button', { name: '今天' }).click()
  await panel.getByRole('button', { name: '儲存', exact: true }).click()
  await panel.waitFor({ state: 'detached' })
  await page.locator('.card', { hasText: 'AED-17' }).click()
  await panel.getByRole('button', { name: /照剛才那筆填/ }).waitFor()
  await panel.getByRole('button', { name: /照剛才那筆填/ }).click({ trial: true })
  await shot(page, 'phone')
  expect(await top()).toBe(was)
  await panel.getByRole('button', { name: '＋ 別的…' }).click()
  await panel.getByLabel('「狀態」的新選項').fill('要換電池')
  await shot(page, 'new-option')
  expect(await top()).toBe(was)
  await panel.getByRole('button', { name: '加上' }).click()
  await panel.getByRole('button', { name: '要換電池', pressed: true }).waitFor()
  await panel.getByRole('button', { name: '今天' }).click()
  await panel.getByRole('button', { name: '儲存', exact: true }).click()
  await panel.waitFor({ state: 'detached' })
  return '05、23'
}))

test('加完一欄就能依部門一組按一下，整欄填好，也能一次復原', { timeout: 60_000 }, () => keep('主管要多一欄', async (page) => {
  const db = page.locator('dialog[open]')
  await page.locator('.sidebar').getByText('分機表', { exact: true }).click()
  await page.getByText('＋ 新增欄位').first().click()
  await db.getByLabel('名稱').fill('辦公區')
  await shot(page, 'field')
  await db.getByRole('button', { name: '只有幾種答案，用選的' }).click()
  await shot(page, 'field2')
  for (const [i, o] of ['A 棟', 'B 棟'].entries()) { await db.getByPlaceholder(/選項/).nth(i).fill(o); await page.keyboard.press('Enter') }
  await db.locator('.actions .primary').click()
  await page.getByRole('button', { name: '一次填好「辦公區」' }).waitFor()
  await shot(page, 'added')
  const fill = async () => {
    for (const d of ['資訊部', '採購部', '業務部', '品保部', '總務部']) await db.getByRole('group', { name: d }).getByRole('button', { name: ['資訊部', '採購部'].includes(d) ? 'B 棟' : 'A 棟' }).click()
    await shot(page, 'fill')
    await db.getByRole('button', { name: '填好 50 筆' }).click()
    await page.getByText('已填好 50 筆的「辦公區」').waitFor()
  }
  await page.getByRole('button', { name: '一次填好「辦公區」' }).click()
  await fill()
  await shot(page, 'filled')
  await page.locator('.toast').getByRole('button', { name: '復原' }).click()
  await page.getByText(/已復原/).waitFor()
  // 訊息不見了，從欄位的選單也打得開。
  await page.locator('.grid thead').getByText('辦公區', { exact: true }).click()
  await page.getByText('這一欄一起修改').click()
  await fill()
}))
