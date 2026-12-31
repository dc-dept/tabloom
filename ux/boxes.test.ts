import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { fill } from './looks.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld(); await fill(world) })
afterAll(async () => { await browser.close(); await world.close() })

/** 一行放得下的短話（約 32 個中文字以內）卻折成兩行以上的，就是框太窄。 */
const folded = (page: Page) => page.evaluate(() => {
  const seen = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 4
  const box = [...document.querySelectorAll('dialog[open], .popover, .help')].filter(seen).at(-1)!
  return [...box.querySelectorAll('*')].filter((e) => {
    if (!seen(e) || e.closest('svg, select, textarea') || getComputedStyle(e).display === 'inline') return false
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) return false
    if ([...e.querySelectorAll('*')].some((c) => /^(block|grid|flex|list-item|table)/.test(getComputedStyle(c).display) || c.tagName === 'BR')) return false
    const text = (e as HTMLElement).innerText.trim()
    if (text.includes('\n') || [...text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.55), 0) > (box.matches('.popover, .help') ? 24 : 32)) return false
    const range = document.createRange(); range.selectNodeContents(e)
    const tops: number[] = []
    for (const r of range.getClientRects()) if (r.width > 1 && !tops.some((t) => Math.abs(t - r.top) < 8)) tops.push(r.top)
    return tops.length > 1
  }).map((e) => (e as HTMLElement).innerText.trim())
})

test('電腦上常用的選單、視窗與說明夠寬，短句一行放完', async () => {
  const page = await world.open(browser)
  await page.setViewportSize({ width: 1440, height: 900 })
  const found: string[] = []
  const look = async (name: string) => { found.push(...(await folded(page)).map((t) => `${name}：${t}`)) }
  const more = page.locator('.sidebar').getByRole('button', { name: /選項|更多/ }).first()
  await more.click(); await page.locator('.popover.menu').waitFor(); await look('資料庫選單'); await page.keyboard.press('Escape')
  await page.locator('.sidebar').getByText('新增表格').first().click(); await page.locator('.popover.menu').waitFor(); await look('新增表格'); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '怎麼用' }).first().click(); await page.locator('.help summary').first().waitFor(); await look('怎麼用')
  await page.locator('.help').getByRole('button', { name: '關閉' }).first().click()
  await page.locator('.sidebar').getByText('專案', { exact: true }).first().click()
  for (const item of ['負責人與定期確認', '大家在用你的資料', '修改要先經過同意', '草稿或正式', '別人改了通知我', '刪除表格']) {
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.locator('.popover.menu button').filter({ hasText: item }).first().click()
    await page.locator('dialog[open] h2').first().waitFor(); await look(item)
    await page.keyboard.press('Escape'); await page.locator('dialog[open]').waitFor({ state: 'detached' })
  }
  expect(found).toEqual([])
}, 60_000)
