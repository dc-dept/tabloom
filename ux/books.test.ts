import type { Browser, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { book, purchasing } from './books.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
beforeEach(async () => { world = await newWorld() }, 60_000)
afterEach(() => world.close(), 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/books-${name}.png` }) }
const given = (files: Record<string, Buffer>) => Object.entries(files).map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer }))
const start = async (page: Page) => {
  page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: '＋ 新增表格' }).last().click()
  await page.getByText('匯入 Excel 或 CSV', { exact: true }).last().click()
}
const names = async () => ((await world.call('GET', '/tables')).tables as { name: string }[]).map((t) => t.name)

test('少一個檔案時說得出是哪一個，加進來就連得起來；搬完離開，還能整批改回', { timeout: 60_000 }, async () => {
  const page = await world.open(browser), before = await names(), { '零件主檔.xlsx': parts, ...rest } = purchasing()
  await start(page)
  await page.locator('dialog input[type=file]').setInputFiles(given(rest))
  await page.getByText('還少一個檔案：零件主檔.xlsx。').waitFor()
  await shot(page, 'missing')
  await page.locator('.add-file input').setInputFiles(given({ '零件主檔.xlsx': parts! }))
  await page.getByText(/^看全部怎麼搬/).click()
  await page.getByLabel('零件到採購明細：查品名、單價').waitFor()
  expect(await page.getByText('還少一個檔案').count()).toBe(0)
  // 還沒選以哪一份為準，不能搬。
  expect(await page.getByRole('button', { name: '先選以哪一份為準' }).isDisabled()).toBe(true)
  await page.getByRole('button', { name: '用「廠商通訊錄」' }).click()
  await page.getByRole('button', { name: '搬 3 張表、2 個畫面' }).click()
  await page.getByRole('button', { name: '打開「採購明細」' }).click()
  await page.getByRole('heading', { name: '採購明細' }).waitFor()
  expect((await names()).toSorted()).toEqual([...before, '零件', '採購明細', '廠商通訊錄'].toSorted())
  await start(page)
  await page.getByText('上次搬進來 3 張表').waitFor()
  await shot(page, 'last')
  await page.getByRole('button', { name: '整批改回' }).click()
  await expect.poll(async () => (await names()).toSorted()).toEqual(before.toSorted())
})

test('手機上選一個檔案，也能把裡面的工作表一起搬；查不到的補進名單', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { phone: true })
  await start(page)
  await page.locator('dialog input[type=file]').setInputFiles(given({ '領料.xlsx': book({ sheets: [{ name: '零件', rows: [['料號', '品名'], ['A', '墊片'], ['B', '螺絲'], ['C', '軸承']] },
    { name: '領料', rows: [['單號', '料號', '品名'], ...['A', 'C', 'Z'].map((p, i) => [`R${i + 1}`, p, { f: `IFERROR(VLOOKUP(B${i + 2},零件!A:B,2,0),"")`, v: ['墊片', '軸承', ''][i]! }])] }] }) }))
  await page.getByRole('button', { name: '2 張一起搬，先看關聯' }).click()
  await page.getByText('「領料」有 1 個料號在「零件」找不到').waitFor()
  await shot(page, 'phone')
  await page.getByRole('button', { name: '加進「零件」' }).click()
  await page.locator('.book-box', { hasText: '領料.xlsx' }).last().click()
  await page.getByRole('region', { name: '「領料」會怎麼搬' }).getByText('從「零件」挑', { exact: true }).waitFor()
  await page.getByRole('button', { name: '搬 2 張表' }).click()
  await page.getByText('搬好了').waitFor()
  const { rows } = await world.call('POST', '/tables/零件/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })
  expect(rows.map((r: { values: Record<string, string> }) => r.values.料號)).toEqual(['A', 'B', 'C', 'Z'])
})
