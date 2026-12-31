import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Browser, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { fileRef } from '../shared/row/files.ts'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

/** 產品清單，每一筆附上規格書。內容都是編的。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
beforeEach(async () => {
  world = await newWorld()
  await world.call('POST', '/tables', { name: '產品', fields: [{ name: '型號', kind: 'text' }, { name: '規格書', kind: 'file' }, { name: '庫存', kind: 'number' }] })
  for (const 型號 of ['A1', 'B2', 'C3']) await world.call('POST', '/tables/產品/rows', { values: { 型號, 庫存: 3 } })
}, 60_000)
afterEach(() => world.close(), 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/file-${name}.png` }) }
const file = (name: string, text: string, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(text) })
const query = async () => (await world.call('POST', '/tables/產品/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })).rows as { id: string; values: Record<string, string | null> }[]
const names = async () => (await query()).map((r) => (r.values.規格書 ?? '').split('\n').map((v) => v.slice(78)).join('、'))
const upload = async (text: string, name: string) => fileRef({ hash: (await world.call('POST', '/files', { data: Buffer.from(text).toString('base64') })).hash, name })
const put = async (r: number, value: string) => world.call('POST', '/tables/產品/changes', { update: [{ id: (await query())[r]!.id, values: { 規格書: value } }] })
const go = async (page: Page) => {
  page.setDefaultTimeout(8000)
  const menu = page.getByRole('button', { name: '所有表格', exact: true })
  if (await menu.isVisible() && !await page.locator('.sidebar[data-open=true]').count()) await menu.click()
  await page.locator('.sidebar').getByText('產品', { exact: true }).click()
  await page.getByRole('heading', { name: '產品' }).waitFor()
}
const cell = (page: Page, r: number, c: number) => page.locator(`[data-cell="${r}-${c}"]`)
const FILE = 1
/** 點下去，回傳存到電腦的檔名與內容。 */
const download = async (page: Page, click: () => Promise<void>) => {
  const [got] = await Promise.all([page.waitForEvent('download'), click()])
  return [got.suggestedFilename(), readFileSync(await got.path(), 'utf8')]
}

test('選檔案、拖進來都能放附件，一次好幾個；點檔名下載，不會在瀏覽器裡打開', { timeout: 60_000 }, async () => {
  const page = await world.open(browser)
  await go(page)
  await cell(page, 0, FILE).click()
  // 空的格子按「選檔案」，就直接選。
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cell(page, 0, FILE).getByText('選檔案').click()])
  await shot(page, 'edit')
  await chooser.setFiles([file('A1 規格書.pdf', '%PDF 規格'), file('保固.docx', '保固一年', 'application/msword')])
  await cell(page, 0, FILE).getByText('保固.docx').waitFor()
  await expect.poll(async () => (await names())[0]).toBe('A1 規格書.pdf、保固.docx')
  expect(await download(page, () => cell(page, 0, FILE).getByText('A1 規格書.pdf').click())).toEqual(['A1 規格書.pdf', '%PDF 規格'])

  const drop = async (r: number, c: number, name: string, size = 5) => {
    const data = await page.evaluateHandle(([n, s]) => { const at = new DataTransfer(); at.items.add(new File([new Uint8Array(s).fill(65)], n)); return at }, [name, size] as const)
    for (const event of ['dragover', 'drop']) await cell(page, r, c).dispatchEvent(event, { dataTransfer: data })
  }
  // 接在原本的後面，不會蓋掉。
  await drop(0, FILE, '出貨檢查.xlsx')
  await cell(page, 0, FILE).getByText('出貨檢查.xlsx').waitFor()
  await expect.poll(async () => (await names())[0]).toBe('A1 規格書.pdf、保固.docx、出貨檢查.xlsx')
  // 網頁檔裡的程式不會執行，只會存下來。
  await drop(1, FILE, '說明.html')
  await cell(page, 1, FILE).getByText('說明.html').waitFor()
  const pages = page.context().pages().length
  expect((await download(page, () => cell(page, 1, FILE).getByText('說明.html').click()))[0]).toBe('說明.html')
  expect(page.context().pages().length).toBe(pages)
  // 放錯地方、太大、空的，都說得出為什麼。
  await drop(1, 0, 'a.pdf')
  await page.getByText('「型號」不是附件欄位').waitFor()
  await drop(1, FILE, '大.zip', 20 * 1024 * 1024 + 1)
  await page.getByText('一個檔案最多 20 MB').waitFor()
  await drop(1, FILE, '空.txt', 0)
  await page.getByText('「空.txt」是空的').waitFor()
  expect((await names())[1]).toBe('說明.html')
  await shot(page, 'grid')

  // 拿掉一個，再復原。
  await cell(page, 0, 0).click(); await page.keyboard.press('ArrowRight')
  await cell(page, 0, FILE).locator('.arrow').click()
  await page.getByRole('button', { name: '拿掉「保固.docx」' }).click()
  await expect.poll(async () => (await names())[0]).toBe('A1 規格書.pdf、出貨檢查.xlsx')
  await page.getByRole('button', { name: '復原' }).first().click()
  await expect.poll(async () => (await names())[0]).toBe('A1 規格書.pdf、保固.docx、出貨檢查.xlsx')
  // 用檔名搜尋。
  await page.getByPlaceholder('搜尋這張表').fill('出貨檢查')
  await page.getByText('共 1 筆').waitFor()
})

test('下載不了時說出來；只能看的人能下載，不能改', { timeout: 40_000 }, async () => {
  await put(0, await upload('不見了', '不見了.pdf'))
  await world.pool.query('delete from tabloom.files where hash = $1', [createHash('sha256').update('不見了').digest('hex')])
  await put(1, await upload('內容', 'B2.pdf'))
  const page = await world.open(browser, { as: 'view' })
  await go(page)
  await cell(page, 0, FILE).getByText('不見了.pdf').click()
  await cell(page, 0, FILE).getByText('下載不了').waitFor()
  expect(await download(page, () => cell(page, 1, FILE).getByText('B2.pdf').click())).toEqual(['B2.pdf', '內容'])
  expect(await cell(page, 1, FILE).locator('.arrow').count()).toBe(0)
  await cell(page, 1, 0).click()
  await page.locator('.panel output').getByText('B2.pdf').waitFor()
  expect(await page.locator('.panel .files-input').count()).toBe(0)
})

test('手機上能下載，也能上傳；很長的檔名不會撐破畫面', { timeout: 40_000 }, async () => {
  await put(0, await upload('長', `${'很長的規格書名稱'.repeat(12)}.pdf`))
  const page = await world.open(browser, { phone: true })
  await go(page)
  await page.locator('.cards .attachment').first().waitFor()
  expect(await problems(page)).toEqual([])
  await shot(page, 'phone')
  expect((await download(page, () => page.locator('.cards .attachment').first().tap()))[1]).toBe('長')
  await page.locator('.card').nth(1).tap()
  await page.locator('.panel').getByText('選檔案').waitFor()
  await page.locator('.panel .files-input input[type=file]').setInputFiles(file('現場.pdf', '現場'))
  await page.locator('.panel .files-input').getByText('現場.pdf').waitFor()
  expect(await problems(page)).toEqual([])
  await shot(page, 'phone-panel')
  await page.locator('.panel').getByRole('button', { name: '儲存', exact: true }).tap()
  await expect.poll(async () => (await names())[1]).toBe('現場.pdf')
})
