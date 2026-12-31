import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

const side = async (page: Page, phone: boolean) => { if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click() }
const go = async (page: Page, phone: boolean, table: string) => {
  await side(page, phone)
  await page.locator('.side-tables').getByText(table, { exact: true }).click()
  await page.locator('.table-head').getByRole('heading', { name: table }).waitFor()
}

test.each([['電腦', false], ['手機', true]] as const)('%s：說少了的那一筆補好以後，要處理的自己消失，說的人也知道', { timeout: 120_000 }, async (device, phone) => {
  const world = await newWorld()
  const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '往來客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
  await world.call('POST', '/tables/往來客戶/rows', { values: { 名稱: '林美華' } })
  const seer = await world.open(browser, { as: 'view', phone }), page = await world.open(browser, { phone })
  seer.setDefaultTimeout(6000); page.setDefaultTimeout(6000)
  try {
    await go(seer, phone, '往來客戶')
    await seer.locator('.search input, input[type=search]').first().fill('周杰倫')
    await seer.getByRole('button', { name: '找不到要的？告訴負責的人' }).click()
    await seer.getByRole('button', { name: '告訴維護的人', exact: true }).click()
    await seer.getByText('已經告訴維護「往來客戶」的人').waitFor()
    expect(await seer.locator('.arrived').count()).toBe(0)

    await page.reload()
    await side(page, phone)
    await page.getByRole('button', { name: /^要處理的/ }).click()
    const line = page.locator('.todo-line', { hasText: '周杰倫' })
    await line.getByRole('link', { name: '「往來客戶」' }).click()
    await page.locator('.table-head').getByRole('heading', { name: '往來客戶' }).waitFor()
    await page.getByRole('button', { name: /新增一筆|^＋ 新增$/ }).first().click()
    await page.getByLabel('名稱', { exact: true }).fill('周杰倫')
    await page.getByRole('button', { name: /^(新增|儲存|存好)/ }).last().click()
    await page.getByText('周杰倫').first().waitFor()
    await side(page, phone)
    await page.getByRole('button', { name: /^要處理的/ }).click()
    await page.locator('.todo').first().waitFor()
    await line.waitFor({ state: 'detached' })
    await page.reload()
    await page.locator('.todo').first().waitFor()
    await page.waitForLoadState('networkidle')
    expect(await line.count()).toBe(0)
    await shot(page, '1-要處理的')

    // 說的人再打開時。
    await seer.reload()
    const news = seer.locator('.arrived')
    await news.getByText('你說少了的「周杰倫」，現在「往來客戶」裡找得到了').waitFor()
    await shot(seer, '2-說的人')
    await news.getByRole('button', { name: '打開看' }).click()
    await news.waitFor({ state: 'detached' })
    await seer.locator('.grid, .cards').getByText('周杰倫').first().waitFor()
    expect(await seer.getByText('林美華').count()).toBe(0)
    await shot(seer, '3-打開看')
    // 看過就不再說。
    await seer.reload()
    await seer.locator('.grid, .cards').first().waitFor()
    await seer.waitForLoadState('networkidle')
    expect(await news.count()).toBe(0)
  } finally { await seer.context().close(); await page.context().close(); await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：打開 AI 附的來源連結，就是答案用到的那幾筆，數字對得上', { timeout: 120_000 }, async (device, phone) => {
  const world = await newWorld()
  const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '各部門專案', fields: [{ name: '名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: ['進行中', '已完成'] }, { name: '預算', kind: 'number' }] })
  for (const [名稱, 狀態, 預算] of [['產線設備', '已完成', '500000'], ['會員系統', '進行中', '320000'], ['預約流程', '進行中', '150000'], ['保養紀錄', '已完成', '210000']]) await world.call('POST', '/tables/各部門專案/rows', { values: { 名稱, 狀態, 預算 } })
  await world.call('POST', '/tables', { name: '專案會議', fields: [{ name: '主題', kind: 'text' }, { name: '專案', kind: 'link', linkTable: '各部門專案' }] })
  const { token } = await world.call('POST', '/my-keys', { name: 'AI', tables: ['各部門專案', '專案會議'], write: false, create: false, days: 30 })
  const ask = (q: object) => world.call('POST', '/tables/各部門專案/query', q, token)
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(6000)
  const open = async (link: string) => { await page.goto('about:blank'); await page.goto(`${world.origin}/${new URL(link).hash}`) }
  const strip = page.locator('.answered'), body = page.locator('.grid, .cards').first()
  /** 打開時先有整張表，答案回來才換成那幾筆，所以要等換好。 */
  const gone = (rows: Locator) => expect.poll(() => rows.count(), { timeout: 5000 }).toBe(0)
  try {
    const sum = await ask({ filters: [{ field: '狀態', op: 'is', value: '進行中' }], totals: [{ field: '預算', op: 'sum' }] })
    await open(sum.sources[0].link)
    await strip.getByText('共 2 筆，「預算」合計是 470,000').waitFor()
    await body.getByText('預約流程').waitFor()
    await gone(body.getByText(/產線設備|保養紀錄/))
    await shot(page, '4-合計')
    await strip.getByRole('button', { name: '看全部資料' }).click()
    await body.getByText('產線設備').waitFor()
    expect(await strip.count()).toBe(0)

    await open((await ask({ groupBy: { field: '狀態' }, totals: [{ field: '預算', op: 'sum' }] })).link)
    await strip.getByText('是「進行中」的有 2 筆，「預算」合計是 470,000').waitFor()
    await shot(page, '5-分組')

    // 畫面上的篩選做不到的條件。
    await open((await ask({ related: [{ table: '專案會議', has: false }], filters: [{ field: '預算', op: 'gt', value: '300000' }] })).link)
    await strip.getByText('共 2 筆').waitFor()
    await body.getByText('產線設備').waitFor()
    await gone(body.getByText(/預約流程|保養紀錄/))
    await shot(page, '6-別張表')

    await open(sum.link.slice(0, -5))
    await page.getByText('沒辦法照原來的條件打開').waitFor()
    await shot(page, '7-抄壞了')
  } finally { await page.context().close(); await world.close() }
})
