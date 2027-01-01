import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 數字的算法：從空白頁做出有效工時，改算法、自己的說法、說數字不對，問問看也用同一個數字。資料都是編的。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const day = { filters: [], match: 'all' as const }
beforeAll(async () => {
  browser = await launch(); world = await newWorld({ demo: false })
  for (const [name, states, rows] of [
    ['投入', ['已確認', '取消'], [[980, '2026-10-12', '已確認', '北區'], [1_105, '2026-11-09', '已確認', '南區'], [840, '2026-11-20', '取消', '北區'], [640, '2026-12-03', '已確認', '北區'], [600, '2026-12-18', '已確認', '南區'], [55, null, '已確認', '南區']]],
    ['重做', ['已結案', '處理中'], [[35, '2026-10-20', '已結案', '北區'], [60, '2026-12-21', '已結案', '南區'], [18, '2026-12-22', '處理中', '北區']]],
  ] as const) {
    await world.call('POST', '/tables', { name, fields: [{ name: '單號', kind: 'text' }, { name: '工時', kind: 'number' }, { name: '日期', kind: 'date' }, { name: '狀態', kind: 'select', options: states }, { name: '區域', kind: 'select', options: ['北區', '南區'] }] })
    for (const [i, [工時, 日期, 狀態, 區域]] of rows.entries()) await world.call('POST', `/tables/${name}/rows`, { values: { 單號: `${name === '投入' ? 'S' : 'R'}-${i + 1}`, 工時, 日期, 狀態, 區域 } })
  }
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOT) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) } }
const side = (page: Page) => page.locator('.sidebar').getByRole('button', { name: '數字的算法' })
const number = (page: Page) => page.locator('.measure-number')

test('不會寫程式的人做得出有效工時、改得了算法，問問看說的是同一個數字', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, {})
  page.setDefaultTimeout(6000)
  await side(page).click()
  await page.getByRole('heading', { name: '還沒有共用的算法' }).waitFor()
  await shot(page, 'empty')
  await page.getByRole('button', { name: '新增算法' }).click()
  const box = page.getByRole('dialog')
  await box.getByLabel('這個數字叫什麼').fill('有效工時')
  await box.getByLabel('哪張表').selectOption('投入')
  await box.getByRole('button', { name: '＋ 只算符合條件的' }).click()
  await box.getByRole('button', { name: '狀態', exact: true }).click()
  await box.getByText('已確認', { exact: true }).click()
  await box.getByLabel('再怎麼算').selectOption('減掉另一個數字')
  await box.getByLabel('單位').fill('小時')
  await box.getByLabel('大家也叫它').fill('投入時數、實際工時')
  await box.locator('.measure-preview strong').getByText('3,267 小時').waitFor()
  await shot(page, 'new')
  await box.getByRole('button', { name: '開始用' }).click()
  await box.waitFor({ state: 'detached' })
  await expect.poll(() => number(page).textContent()).toBe('3,267 小時')
  // 點月份就看那個月。
  await page.getByRole('button', { name: '2026 年 12 月' }).click()
  await expect.poll(() => number(page).textContent()).toBe('1,162 小時')
  await page.getByText('「投入」有 1 筆沒有填「日期」，沒有算進去').waitFor()
  await shot(page, 'one')
  await page.getByLabel('分開看').selectOption('區域')
  await page.getByRole('row', { name: /北區 640 18 622 小時/ }).waitFor()

  // 先記下一題正確答案：還在處理的重做不該扣。
  await page.getByRole('button', { name: '這個數字不對' }).click()
  await box.getByLabel('應該是多少').fill('1,180 小時')
  await box.getByLabel('哪裡不對').fill('還在處理的重做不該扣')
  await box.getByRole('button', { name: '記下來' }).click()
  await page.getByText('記下了，改算法時會重測這一題').waitFor()
  await page.getByRole('button', { name: '改算法' }).click()
  await box.getByRole('group', { name: '減掉' }).getByRole('button', { name: '＋ 只算符合條件的' }).click()
  await box.getByRole('group', { name: '減掉' }).getByRole('button', { name: '狀態', exact: true }).click()
  await box.getByText('已結案', { exact: true }).click()
  await box.getByText('1 題都對').waitFor()
  await box.getByLabel('為什麼要改').fill('還在處理的先不扣')
  await shot(page, 'edit')
  await box.getByRole('button', { name: '換成這個算法' }).click()
  await expect.poll(() => number(page).textContent()).toBe('1,180 小時')
  await page.getByText('第 2 版').waitFor()

  // 自己的說法：只算北區。
  await page.getByRole('button', { name: '新增說法' }).click()
  await box.getByLabel('我的說法').fill('我們的成績')
  await box.getByRole('button', { name: /只算其中一部分/ }).click()
  await box.getByRole('button', { name: '區域', exact: true }).click()
  await box.getByText('北區', { exact: true }).click()
  await box.getByRole('button', { name: '儲存' }).click()
  await page.getByText('我們的成績').waitFor()

  // 問問看照同一份算。
  await page.locator('.sidebar').getByRole('button', { name: '問問看' }).click()
  const ask = async (text: string) => { await page.getByLabel('想問什麼').fill(text); await page.getByRole('button', { name: '問', exact: true }).click() }
  await ask('這個月的實際工時多少')
  await expect.poll(() => page.locator('.ask-number').textContent()).toBe('1,180 小時')
  await ask('這個月我們的成績多少')
  await expect.poll(() => page.locator('.ask-number').textContent()).toBe('640 小時')
  await shot(page, 'ask')
  await page.getByRole('link', { name: '看怎麼算的' }).click()
  await number(page).waitFor()
})

test('同事提出修改：要處理的看得到，比過前後再決定；手機也放得下', { timeout: 60_000 }, async () => {
  const kay = await world.colleague('kay@example.com'), { measures: [m] } = await world.call('GET', '/measures')
  const late = { ...m.recipe, then: { op: 'minus', piece: { table: '重做', total: 'sum', field: '工時', date: '日期', ...day } } }
  await kay('PUT', `/measures/${m.id}`, { base: m.n, why: '主管說要先扣', recipe: late, unit: '小時', note: '不含加班', also: m.also })
  const page = await world.open(browser, {})
  page.setDefaultTimeout(6000)
  await page.getByRole('button', { name: /要處理的/ }).first().click()
  await page.locator('.todo-line', { hasText: '「有效工時」的算法有 1 件等你決定' }).getByRole('button', { name: '去看看' }).click()
  await page.getByRole('heading', { name: 'kay提出修改' }).waitFor()
  await page.getByText('有 1 題原本對，改了變錯').first().waitFor().catch(async (e) => { await shot(page, 'bad'); throw e })
  await shot(page, 'change')
  const phone = await world.open(browser, { phone: true })
  phone.setDefaultTimeout(6000)
  await phone.goto(page.url())
  await phone.getByRole('heading', { name: 'kay提出修改' }).waitFor()
  await shot(phone, 'phone')
  await phone.getByRole('button', { name: '‹ 所有算法' }).click()
  await phone.getByRole('button', { name: /有效工時/ }).waitFor()
  await shot(phone, 'phone-list')
  await page.getByRole('button', { name: '反對，留舊的' }).click()
  await page.getByLabel('為什麼不換').fill('處理中的還沒確定')
  await page.getByRole('button', { name: '反對，留舊的' }).click()
  await page.getByText('留著舊的算法，kay 看得到原因').waitFor()
  expect((await world.call('GET', `/measures/${m.id}`)).change).toBeNull()
})
