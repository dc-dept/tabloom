import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 左側欄可以拖寬、收起；跟著帳號記住，按得到的地方收起來也都還在。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('左側欄拖寬後記得；拖到底就收起，只剩圖示；按兩下剛好放得下最長的名稱', { timeout: 60_000 }, async () => {
  const world = await newWorld(), long = '第三季各分公司辦公設備盤點與報廢申請表'
  await world.call('POST', '/tables', { name: long, fields: [{ name: '名稱', kind: 'text' }] })
  const page = await world.open(browser)
  page.setDefaultTimeout(6000); await page.setViewportSize({ width: 1366, height: 768 })
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
  const wide = () => page.locator('.sidebar').evaluate((el) => Math.round(el.getBoundingClientRect().width))
  const grip = page.getByRole('separator', { name: '左側欄的寬度' })
  const pull = async (to: number) => { const b = (await grip.boundingBox())!; await page.mouse.move(b.x + 5, 400); await page.mouse.down(); await page.mouse.move(to, 400, { steps: 6 }); await page.mouse.up() }
  const saved = () => world.pool.query('select display from tabloom.users where display is not null').then((r) => r.rows.map((x) => [x.display.side, x.display.sideShut]))
  try {
    await page.locator('.sidebar').getByText('專案', { exact: true }).first().click()
    await page.locator('.grid').waitFor()
    const usual = await wide()
    await pull(340); expect(await wide()).toBe(340); await shot('拖寬')
    await expect.poll(saved).toContainEqual([340, false])
    await page.reload(); await page.locator('.grid').waitFor()
    expect(await wide()).toBe(340)
    // 收起來以後，首頁、要處理的、找所有表格與邀請都還按得到，滑過去看得到名稱。
    await pull(60); expect(await wide()).toBeLessThan(60); await shot('收起')
    await expect.poll(saved).toContainEqual([340, true])
    for (const name of ['首頁', '找所有表格', '問問看', '邀請同事、設定權限']) expect(await page.locator('.sidebar').getByRole('button', { name }).isVisible(), name).toBe(true)
    await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click(); await page.locator('.home').waitFor(); await shot('首頁')
    await page.getByRole('button', { name: '打開左側欄' }).click(); expect(await wide()).toBe(340)
    await pull(200); await grip.dblclick()
    const name = page.locator('.side-tables .ellipsis', { hasText: long }).last()
    await expect.poll(() => name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    expect(await wide()).toBeGreaterThan(usual)
    // 鍵盤也做得到。
    await page.keyboard.press('Control+\\'); expect(await wide()).toBeLessThan(60)
    await page.keyboard.press('Control+\\'); expect(await wide()).toBeGreaterThan(usual); await shot('剛好')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally { await page.context().close(); await world.close() }
})

test('手機沒有寬窄可以調，清單照樣整頁打開', { timeout: 40_000 }, async () => {
  const world = await newWorld(), page = await world.open(browser, { phone: true })
  try {
    expect(await page.getByRole('separator', { name: '左側欄的寬度' }).isVisible()).toBe(false)
    expect(await page.getByRole('button', { name: '隱藏左側欄' }).isVisible()).toBe(false)
  } finally { await page.context().close(); await world.close() }
})
