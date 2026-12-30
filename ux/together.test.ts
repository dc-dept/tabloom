import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const SHOT = process.env.SHOT

test('看得到同事正在編輯哪一格，存好馬上出現；離開就不見', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    const me = await world.open(browser), her = await world.open(browser, { as: 'edit' })
    for (const page of [me, her]) {
      page.setDefaultTimeout(8000)
      await page.locator('.sidebar').getByText('工作', { exact: true }).click()
      await page.locator('.grid [data-cell="2-0"]').waitFor()
    }
    await me.locator('.peers').waitFor()

    // 只選到：框起來。開始打字：寫出名字。
    await her.locator('.grid [data-cell="2-0"]').click()
    const cell = me.locator('.grid [data-cell="2-0"]')
    await cell.locator('.peer-cell').waitFor()
    expect(await cell.locator('.peer-cell > span').isVisible()).toBe(false)
    await her.keyboard.press('Enter')
    await cell.getByText('正在編輯').waitFor()
    if (SHOT) await me.screenshot({ path: `${SHOT}-cell.png` })

    // 存好以後，不用做任何事，兩秒左右就看得到；她的游標也移到下一格。
    await her.keyboard.press('Control+a'); await her.keyboard.insertText('她剛改好的')
    const start = Date.now()
    await her.keyboard.press('Enter')
    await cell.getByText('她剛改好的').waitFor()
    expect(Date.now() - start).toBeLessThan(4000)
    await cell.locator('.peer-cell').waitFor({ state: 'detached' })

    // 在右邊打開一筆來改，也看得到是哪一欄。
    await her.locator('.grid [data-cell="1-0"]').hover()
    await her.locator('tr:has([data-cell="1-0"]) .rownum button').click()
    await her.locator('.panel').getByLabel('名稱').click()
    await me.locator('.grid [data-cell="1-0"]').getByText('正在編輯').waitFor()
    await me.locator('.grid [data-cell="1-0"]').hover()
    await me.locator('tr:has([data-cell="1-0"]) .rownum button').click()
    await me.locator('.panel .peer-note').waitFor()
    if (SHOT) await me.screenshot({ path: `${SHOT}-panel.png` })

    // 手機上的卡片也寫出來。
    const phone = await world.open(browser, { phone: true })
    phone.setDefaultTimeout(8000)
    const list = phone.locator('.sidebar[data-open="true"]')
    if (!await list.count()) await phone.getByRole('button', { name: '所有表格', exact: true }).click()
    await list.getByText('工作', { exact: true }).click()
    await phone.locator('.card .peer-note').first().waitFor()
    if (SHOT) await phone.screenshot({ path: `${SHOT}-phone.png` })
    await phone.context().close()

    await her.goto('about:blank')
    // 伺服器忙的時候，畫面最久 10 秒才問一次。
    await me.locator('.peers').waitFor({ state: 'detached', timeout: 15_000 })
    expect(await me.locator('.peer-cell, .peer-note').count()).toBe(0)
  } finally {
    await world.close()
  }
})

test('正在編輯時換頁或關掉，說了離開就不再說還在編輯；按上一頁回來會再說', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const her = await world.open(browser, { as: 'edit' })
    her.setDefaultTimeout(8000)
    await her.locator('.sidebar').getByText('工作', { exact: true }).click()
    await her.locator('.grid [data-cell="1-0"]').hover()
    await her.locator('tr:has([data-cell="1-0"]) .rownum button').click()
    const said: { table?: string; editing?: boolean }[] = []
    her.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/fresh')) said.push(JSON.parse(r.postData()!).here) })
    await her.locator('.panel').getByLabel('名稱').click()
    await expect.poll(() => said.at(-1)?.editing).toBe(true)
    said.length = 0
    // 換頁時瀏覽器的順序：先 pagehide，再變成看不見。
    await her.evaluate(() => {
      dispatchEvent(new PageTransitionEvent('pagehide'))
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await her.waitForTimeout(3000)
    expect(said.length).toBeGreaterThan(0)
    expect(said.filter((s) => s.table)).toEqual([])
    await her.evaluate(() => { delete (document as { hidden?: boolean }).hidden; dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
    await expect.poll(() => said.at(-1)?.editing).toBe(true)
  } finally { await world.close() }
})

test('訂閱的表和那一筆被別人改了，左邊的提醒會說；看過就不再出現', { timeout: 120_000 }, async () => {
  const world = await newWorld()
  try {
    const me = await world.open(browser), her = await world.open(browser, { as: 'view' }), phone = await world.open(browser, { like: her, phone: true })
    for (const page of [me, her, phone]) page.setDefaultTimeout(8000)
    const shot = async (page: typeof me, name: string) => { if (SHOT) await page.screenshot({ path: `${SHOT}-watch-${name}.png` }) }

    // 可以改的人從「更多」訂閱；只能看的人直接看得到「改了通知我」。
    await me.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await me.getByRole('button', { name: '表格選項' }).click()
    await shot(me, 'menu')
    await me.getByText('訂閱這張表', { exact: true }).click()
    await me.getByRole('button', { name: '別人改了就通知我' }).waitFor()
    await shot(me, 'dialog')
    await me.getByRole('dialog').getByRole('button', { name: '關閉' }).last().click()

    await her.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await shot(her, 'viewer')
    await her.getByRole('button', { name: '改了通知我', exact: true }).click()
    await her.getByRole('button', { name: '別人改了就通知我' }).click()
    await her.getByText('✓ 已訂閱這張表').waitFor()
    await shot(her, 'on')
    await her.getByRole('dialog').getByRole('button', { name: '關閉' }).last().click()
    // 只關心一筆。
    await her.locator('.sidebar').getByText('工作', { exact: true }).click()
    await her.locator('.grid [data-cell="1-0"]').hover()
    await her.locator('tr:has([data-cell="1-0"]) .rownum button').click()
    await her.getByRole('button', { name: '這筆改了通知我' }).click()
    await her.getByRole('button', { name: '✓ 改了會通知我' }).waitFor()
    await shot(her, 'row')

    const rows = async (table: string) => (await world.call('POST', `/tables/${table}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 })).rows as { id: string; values: Record<string, unknown> }[]
    const clients = await rows('客戶'), works = await rows('工作'), field = Object.keys(clients[0]!.values).find((k) => /聯絡/.test(k))!
    await world.call('POST', '/tables/客戶/changes', { update: clients.slice(0, 3).map((r) => ({ id: r.id, values: { [field]: '改過了' } })) })
    await world.call('POST', '/tables/工作/changes', { update: works.map((r) => ({ id: r.id, values: { 名稱: `${String(r.values.名稱)}（改）` } })) })
    await new Promise((done) => setTimeout(done, 2500))

    await her.reload()
    const told = her.getByRole('button', { name: /「客戶」.*修改 3 筆/ }).first()
    await told.waitFor()
    // 「工作」改了很多筆，但她只訂了一筆，所以只有一則。
    expect(await her.locator('.sidebar').getByText(/（改）」改了「名稱」/).count()).toBe(1)
    await shot(her, 'told')
    await told.click()
    await her.getByRole('dialog').getByText('改過了').first().waitFor()
    await shot(her, 'what')
    await her.getByRole('dialog').getByRole('button', { name: '關閉' }).last().click()
    await told.waitFor({ state: 'detached' })

    await phone.reload()
    await phone.locator('.home, .grid, .cards').first().waitFor()
    await shot(phone, 'phone')
    await phone.getByRole('button', { name: '所有表格', exact: true }).click()
    await phone.locator('.sidebar[data-open="true"]').getByText('客戶', { exact: true }).click()
    await phone.getByRole('button', { name: '✓ 已訂閱', exact: true }).waitFor()
    await shot(phone, 'phone-table')
    await phone.getByRole('button', { name: '✓ 已訂閱', exact: true }).click()
    await phone.getByText('你還訂閱了').waitFor()
    await shot(phone, 'phone-dialog')
  } finally {
    await world.close()
  }
})
