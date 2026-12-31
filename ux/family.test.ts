import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 互相關聯的表一起改：公司、名片、往來紀錄在同一頁改完，不用換表。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const SHOTS = process.env.LOOKS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
async function start(as?: 'view', phone = false, size?: { width: number; height: number }) {
  const world = await newWorld({ demo: false })
  await world.call('POST', '/templates', { template: 'cards', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
  const page = await world.open(browser, { as, phone })
  page.setDefaultTimeout(6000)
  if (size) await page.setViewportSize(size)
  await page.getByRole('button', { name: '一起改這 3 張表' }).click()
  return { page, one: async (sql: string) => (await world.pool.query(sql)).rows, stop: async () => { await page.context().close(); await world.close() } }
}

test('一家公司的地址、名片的職稱、一筆紀錄在同一頁改完；復原照改的順序', { timeout: 90_000 }, async () => {
  const { page, one, stop } = await start(undefined, false, { width: 1440, height: 860 })
  try {
    await page.getByRole('button', { name: /^山海精機/ }).click()
    await page.getByRole('heading', { name: '山海精機' }).waitFor()
    // 隔一層的往來紀錄也列得出來，別家公司的不會混進來。
    const talks = page.getByRole('region', { name: '範本-往來紀錄' }), cards = page.getByRole('region', { name: '範本-名片' })
    await talks.getByText('寄樣品').waitFor()
    expect([await cards.locator('tbody tr').count(), await talks.locator('tbody tr').count()]).toEqual([2, 1])
    expect(await page.getByRole('button', { name: '一起改這 3 張表' }).getAttribute('aria-current')).toBe('page')
    await shot(page, '一起改-電腦')

    const change = async (cell: string, value: string) => { await page.getByRole('button', { name: cell, exact: true }).click(); await page.locator('.edit-open input').fill(value); await page.keyboard.press('Enter'); await page.locator('.toast', { hasText: value }).waitFor() }
    await change('改「山海精機」的「地址」', '虛構市新路 9 號')
    await change('改「王小明」的「職稱」', '業務協理')
    await talks.getByRole('button', { name: '改「寄樣品」的「已經聯絡」' }).click()
    await expect.poll(() => one('select "已經聯絡" as v from public."範本-往來紀錄" where "聊了什麼" = \'寄樣品\'')).toEqual([{ v: true }])
    await talks.getByRole('button', { name: '＋ 新增往來紀錄' }).click()
    const panel = page.getByLabel('單筆資料')
    await panel.getByLabel('聊了什麼').fill('升職了，寄賀卡')
    await panel.getByLabel('對象').click()
    await page.locator('.choices li', { hasText: '王小明' }).click()
    await panel.getByRole('button', { name: '新增', exact: true }).click()
    await talks.getByText('升職了，寄賀卡').waitFor()
    expect(page.url()).toContain('together=')
    await shot(page, '一起改-改完')

    const undo = page.getByRole('button', { name: '↶ 復原' })
    for (let i = 0; i < 4; i++) { await undo.click(); await expect.poll(() => page.locator('.toast', { hasText: '已復原' }).count()).toBe(1); await page.getByRole('button', { name: '關閉訊息' }).click() }
    await expect.poll(() => undo.isDisabled()).toBe(true)
    expect(await one('select "地址" as a from public."範本-往來公司" where "公司名稱" = \'山海精機\'')).toEqual([{ a: '虛構市範例路 1 號' }])
    expect(await one('select "職稱" as a from public."範本-名片" where "姓名" = \'王小明\'')).toEqual([{ a: '業務經理' }])
    expect((await one('select from public."範本-往來紀錄"')).length).toBe(3)

    // 打人名也找得到他的公司。
    await page.getByRole('searchbox', { name: '找' }).fill('林雅婷')
    await expect.poll(() => page.locator('.family-list li').allInnerTexts()).toEqual([expect.stringContaining('青田學苑')])
  } finally { await stop() }
})

test('內容區變窄時，清單收成上面一格，還是找得到別家', { timeout: 60_000 }, async () => {
  const { page, stop } = await start(undefined, false, { width: 1000, height: 760 })
  try {
    await page.getByRole('button', { name: /^換一筆/ }).click()
    await page.getByRole('searchbox', { name: '找' }).fill('日日')
    await page.getByRole('button', { name: /^日日選物/ }).click()
    await page.getByRole('heading', { name: '日日選物' }).waitFor()
    await shot(page, '一起改-窄')
  } finally { await stop() }
})

test('手機：先挑公司，三張表各一個分頁，也改得了', { timeout: 60_000 }, async () => {
  const { page, one, stop } = await start(undefined, true)
  try {
    await shot(page, '一起改-手機清單')
    await page.getByRole('button', { name: /^山海精機/ }).click()
    await page.getByRole('tab', { name: /名片/ }).click()
    await shot(page, '一起改-手機')
    await page.getByRole('button', { name: '改「王小明」的「職稱」' }).click()
    await page.locator('.edit-open input').fill('協理')
    await page.keyboard.press('Enter')
    await expect.poll(() => one('select "職稱" as a from public."範本-名片" where "姓名" = \'王小明\'')).toEqual([{ a: '協理' }])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally { await stop() }
})

test('從打開的一筆也進得去，就是那一筆', { timeout: 60_000 }, async () => {
  const { page, stop } = await start(undefined, true)
  try {
    await page.getByRole('button', { name: '所有表格' }).click()
    await page.locator('.sidebar').getByRole('button', { name: '範本-往來公司', exact: true }).click()
    await page.getByText('日日選物').first().click()
    await shot(page, '一起改-入口')
    await page.getByRole('link', { name: '和「名片」「往來紀錄」一起改' }).click()
    await page.getByRole('tab', { name: /名片/ }).click()
    await page.getByText('陳大文').waitFor()
  } finally { await stop() }
})

test('只能看的人看得到整組，但沒有可以改的格子', { timeout: 60_000 }, async () => {
  const { page, stop } = await start('view', false, { width: 1440, height: 860 })
  try {
    await page.getByRole('button', { name: /^山海精機/ }).click()
    await page.getByText('寄樣品').waitFor()
    expect(await page.locator('.family .edit-cell, .family button:has-text("新增")').count()).toBe(0)
  } finally { await stop() }
})
