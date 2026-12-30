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
