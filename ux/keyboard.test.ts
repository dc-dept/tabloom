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
    for (const name of ['篩選', '排序', '分組', '表格選項', '資料庫選項']) {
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
    await expect.poll(() => page.locator('[data-cell="1-0"]').innerText(), { timeout: 5000 }).toContain('日日選物店')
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
    // 欄名的選單也打得開，排序完還停在表格上。
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(() => page.evaluate(() => !!document.activeElement!.closest('.popover'))).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => at(page)).toBe('表格')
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

test('和 Excel 一樣的快速鍵：打完按方向鍵就存、F2 在字裡面移、Ctrl+Enter 填滿、Ctrl+; 填今天、Home 與 PageDown', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.pool.query(`insert into "客戶" ("名稱") select '示範' || i from generate_series(1, 60) i`)
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(5000)
    const text = (at: string) => page.locator(`[data-cell="${at}"]`).innerText(), press = async (...keys: string[]) => { for (const k of keys) await page.keyboard.press(k) }
    const column = async (name: string) => (await page.locator('th[data-field]').evaluateAll((all) => all.map((h) => (h as HTMLElement).dataset.field))).indexOf(name)
    await press('Tab')
    await openTable(page, '專案')

    // 直接打字（中文也一樣），方向鍵存好再移過去。
    await press('ArrowDown'); await typeText(page, '新名稱'); await press('ArrowDown')
    expect(await cell(page)).toBe('2-0')
    await expect.poll(() => text('1-0')).toContain('新名稱')
    await typeText(page, '往上'); await press('ArrowUp')
    expect(await cell(page)).toBe('1-0')
    await expect.poll(() => text('2-0')).toContain('往上')

    // 用 F2 或 Enter 進去的，方向鍵在字裡面移；打到一半按 F2 也換成這樣。
    for (const key of ['F2', 'Enter']) {
      await press(key, 'End', 'ArrowLeft', 'ArrowDown')
      expect(await page.locator('.editor input').count(), key).toBe(1)
      await press('Escape')
      expect(await cell(page)).toBe('1-0')
    }
    await page.keyboard.type('AC'); await press('F2', 'ArrowLeft'); await page.keyboard.type('B'); await press('Enter')
    await expect.poll(() => text('1-0')).toContain('ABC')

    // 注音還沒選完字時，方向鍵是在選字。
    await press('ArrowUp')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229, code: 'KeyA' })
    await page.locator('.editor input').waitFor()
    await cdp.send('Input.imeSetComposition', { text: 'ㄅ', selectionStart: 1, selectionEnd: 1 })
    await page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, isComposing: true })))
    expect(await page.locator('.editor input').count()).toBe(1)
    await cdp.send('Input.insertText', { text: '不' }); await press('Escape')
    expect(await page.locator('.editor').count()).toBe(0)

    // 選三格，打一次全部填上；復原一次就全部回來。
    const budget = await column('預算'), before = await text(`2-${budget}`)
    await press('Control+Home'); for (let i = 0; i < budget; i++) await press('ArrowRight')
    await press('Shift+ArrowDown', 'Shift+ArrowDown'); await page.keyboard.type('777'); await press('Control+Enter')
    for (const r of [0, 1, 2]) await expect.poll(() => text(`${r}-${budget}`)).toContain('777')
    await expect.poll(() => at(page)).toBe('表格')
    await press('Control+z')
    await expect.poll(() => text(`2-${budget}`)).toBe(before)

    // 今天；不是日期的說明原因。清單用 Alt+↓ 打開。
    const due = await column('截止日'), state = await column('狀態')
    await press('Control+Home'); for (let i = 0; i < due; i++) await press('ArrowRight')
    await press('Control+;')
    await expect.poll(async () => (await world.pool.query(`select count(*)::int as n from "專案" where "截止日" = $1`, [await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` })])).rows[0].n).toBe(1)
    await press('Control+Home', 'Control+;')
    await page.getByText('不是日期').waitFor()
    for (let i = 0; i < state; i++) await press('ArrowRight')
    await press('Alt+ArrowDown'); await page.locator('.editor [role=combobox][aria-expanded=true]').waitFor(); await press('Escape')

    await press('End'); expect((await cell(page))!.startsWith('0-') && !(await cell(page))!.endsWith('-0')).toBe(true)
    await press('Home'); expect(await cell(page)).toBe('0-0')
    // 習慣按 Ctrl+S 的人看得到已經存好了；打到一半按就存起來。
    await press('Control+s'); await page.getByText('都已經存好了').waitFor()
    await typeText(page, '存檔'); await press('Control+s')
    await expect.poll(() => text('0-0')).toContain('存檔')

    await page.locator('.side-list').getByText('客戶', { exact: true }).click(); await page.getByText('示範20', { exact: true }).waitFor()
    await page.locator('.grid').focus(); await press('Control+Home', 'PageDown')
    const row = Number((await cell(page))!.split('-')[0])
    expect(row).toBeGreaterThan(5)
    await press('PageUp'); expect(await cell(page)).toBe('0-0')
    await press('Control+End'); expect(Number((await cell(page))!.split('-')[0])).toBeGreaterThan(row)
    await press('Control+Home')

    // 選單裡按上下換一項；說明裡找得到這些按鍵。
    await push(page, '表格選項'); await press('Tab')
    const first = await at(page); await press('ArrowDown'); expect(await at(page)).not.toBe(first)
    await press('ArrowUp'); expect(await at(page)).toBe(first)
    await press('Escape'); await push(page, '怎麼用'); await page.locator('.help-find').fill('快速鍵')
    await page.locator('.help kbd', { hasText: 'Ctrl+Enter' }).waitFor()
    if (process.env.SHOT) await page.locator('.help').screenshot({ path: `${process.env.SHOT}/help-keys.png` })
  } finally { await world.close() }
})

test('電腦忙的時候，用鍵盤打開表格也一定先選好第一格，第一次按方向鍵就往下走', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(15_000)
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 12 })
    await page.keyboard.press('Tab')
    for (let i = 0; i < 12; i++) {
      const name = ['專案', '客戶', '工作'][i % 3]!
      await page.locator('.side-list button', { hasText: name }).first().focus(); await page.keyboard.press('Enter')
      await page.locator('h1').getByText(name, { exact: true }).waitFor()
      await page.locator('.grid:focus').waitFor(); await page.waitForTimeout(300)
      expect(await cell(page), `第 ${i + 1} 次打開`).toBe('0-0')
    }
  } finally { await world.close() }
})

test('用滑鼠點到最右邊的空白，接著打字不會改到別的格子', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true })
    page.setDefaultTimeout(5000)
    await page.locator('.sidebar').getByRole('button', { name: '專案', exact: true }).click()
    const body = page.locator('.grid tbody'), blank = body.locator('tr').nth(2).locator('td.add'), before = await body.innerText()
    // 還沒選過任何一格，和選過別的格子以後，都一樣。
    for (const first of [undefined, '1-0']) {
      if (first) await body.locator(`[data-cell="${first}"]`).click()
      await blank.click()
      await page.keyboard.press('7'); await page.keyboard.press('Enter'); await page.keyboard.press('Delete')
      await page.waitForTimeout(300)
      expect(await body.locator('td.selected').count()).toBe(0)
      expect(await body.innerText()).toBe(before)
    }
    // 按方向鍵就接得回來。
    await page.keyboard.press('ArrowDown')
    expect(await cell(page)).toBeTruthy()
  } finally { await world.close() }
})
