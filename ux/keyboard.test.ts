import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { typeText } from './person.ts'
import { launch, newWorld } from './world.ts'

// 只用鍵盤的人：從打開一張表到改完，全部不碰滑鼠。焦點掉到畫面外時，按什麼都沒有反應。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser?.close())

/** 現在停在哪裡。 */
const at = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  return e === document.body ? '沒有' : e.matches('.grid') ? '表格' : (e.getAttribute('aria-label') ?? e.closest('label')?.firstChild?.textContent ?? e.textContent ?? '').trim()
})
const cell = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('td.selected')?.dataset.cell)
/** 停在這顆按鈕上再按，和一路按 Tab 過來一樣。 */
const push = async (page: Page, name: string | RegExp) => { await page.getByRole('button', { name, exact: typeof name === 'string' }).first().focus(); await page.keyboard.press('Enter') }
const openTable = async (page: Page, name: string) => { await push(page, name); await page.locator('.grid:focus').waitFor() }

test('用鍵盤打開一張表就停在表格上；視窗與選單按 Esc 關掉，回到原本的地方', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(5000)
    await page.keyboard.press('Tab')
    await openTable(page, '專案')
    await page.keyboard.press('ArrowDown')
    expect(await cell(page)).toBe('1-0')
    // 從表格打開的視窗，關掉後接著按方向鍵還是在原本那一格。
    for (const key of ['Control+h', 'Control+p']) {
      await page.keyboard.press(key); await page.locator('dialog[open]').waitFor()
      await page.keyboard.press('Tab'); await page.keyboard.press('Escape')
      await expect.poll(() => at(page), { message: key }).toBe('表格')
    }
    await page.keyboard.press('ArrowRight')
    expect(await cell(page)).toBe('1-1')
    // 選單裡停過別的項目，關掉後回到打開它的那一顆。
    for (const name of ['篩選', '排序', '隱藏欄位', '表格選項', '資料庫選項']) {
      await push(page, name); await page.locator('.popover').waitFor()
      await page.keyboard.press('Tab'); await page.keyboard.press('Escape')
      await expect.poll(() => at(page), { message: name }).toBe(name)
    }
    // 選單 → 視窗 → 關掉，那一項已經不在了，回到打開選單的地方。
    await page.locator('th[data-field="狀態"] button').first().focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => !!document.activeElement!.closest('.popover'))).toBe(true)
    await page.locator('.popover button', { hasText: '改名稱、類型或選項' }).focus(); await page.keyboard.press('Enter')
    await page.locator('dialog[open]').waitFor(); await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.activeElement!.closest('th')?.dataset.field)).toBe('狀態')
    // 挑了以後同一個選單換成別的內容，焦點留在選單裡。
    await push(page, '排序'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => !!document.activeElement!.closest('.popover'))).toBe(true)
    // 說明排在最後面，打開就停在找說明的那一格。
    await page.keyboard.press('Escape'); await push(page, '怎麼用')
    await expect.poll(() => at(page)).toBe('找說明')
    await page.keyboard.press('Escape')
    await expect.poll(() => at(page)).toBe('怎麼用')
  } finally { await world.close() }
})

test('鍵盤也打得開右鍵選單與單筆資料，改完、刪掉後接著往下走', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(5000)
    await page.keyboard.press('Tab')
    await openTable(page, '客戶')
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space')
    await expect.poll(() => page.evaluate(() => !!document.activeElement!.closest('.panel input'))).toBe(true)
    await page.keyboard.press('Control+a'); await typeText(page, '日日選物店'); await page.keyboard.press('Enter')
    await page.locator('.panel').waitFor({ state: 'detached' })
    await expect.poll(() => at(page)).toBe('表格')
    await expect.poll(() => page.locator('[data-cell="1-0"]').innerText()).toContain('日日選物店')
    // 用滑鼠打開的，不搶走焦點。
    await page.locator('[data-cell="2-0"]').click(); await page.getByLabel('打開「安和診所」').click(); await page.locator('.panel').waitFor()
    expect(await page.evaluate(() => !!document.activeElement!.closest('.panel form'))).toBe(false)
    await page.locator('.panel').getByLabel('關閉').click()

    await page.locator('.grid').focus(); await page.keyboard.press('Control+ArrowUp')
    await typeText(page, '要刪的'); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowUp')
    for (const key of ['ContextMenu', 'Shift+F10']) {
      await page.keyboard.press(key)
      await expect.poll(() => at(page), { message: key }).toBe('打開這筆')
      await page.keyboard.press('Escape')
      await expect.poll(() => at(page), { message: key }).toBe('表格')
    }
    await page.keyboard.press('ContextMenu')
    await page.locator('.popover button', { hasText: '刪除這筆' }).focus(); await page.keyboard.press('Enter')
    const sure = page.locator('dialog[open] .danger')
    if (await sure.waitFor({ timeout: 1500 }).then(() => true, () => false)) { await sure.focus(); await page.keyboard.press('Enter') }
    await page.getByText('要刪的', { exact: true }).waitFor({ state: 'detached' })
    await expect.poll(() => at(page)).toBe('表格')
    // 那一筆不在了，方向鍵從附近繼續。
    await page.keyboard.press('ArrowDown')
    expect(await cell(page)).toBe('0-0')
  } finally { await world.close() }
})

test('匯入時按過的按鈕會暫時不能按，好了以後焦點還在，按兩次 Enter 就匯入完，停在新的表上', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(5000)
    await page.keyboard.press('Tab')
    await push(page, '＋ 新增表格')
    await page.locator('.popover button', { hasText: '匯入 Excel 或 CSV' }).focus(); await page.keyboard.press('Enter')
    await page.locator('dialog[open] input[type=file]').setInputFiles({ name: '名單.csv', mimeType: 'text/csv', buffer: Buffer.from('姓名,部門\n小明,業務\n小華,工程\n') })
    await page.getByRole('button', { name: '檢查', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => at(page)).toBe('匯入 2 筆')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: '名單' }).waitFor()
    await expect.poll(() => at(page)).toBe('表格')
  } finally { await world.close() }
})
