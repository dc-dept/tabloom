import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 匯入時，一格寫了好幾個值的欄位建議分開存。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { [browser, world] = await Promise.all([launch(), newWorld()]) }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() })

const pick = async (name: string, lines: string[], phone = false) => {
  const page = await world.open(browser, { phone, home: true })
  page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: '新增表格' }).first().click()
  await page.getByText('匯入 Excel 或 CSV').first().click()
  await page.locator('input[type=file]').first().setInputFiles({ name: `${name}.csv`, mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) })
  return page
}
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.locator('.split-cells').first().screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null)
const store = async (page: Page) => {
  await page.getByRole('button', { name: '檢查', exact: true }).click()
  await page.getByRole('button', { name: /^匯入 \d+ 筆/ }).click()
  await page.locator('.dialog').waitFor({ state: 'detached' })
}

test('寬表的每一格有兩個數字：攤成一筆一筆，單位寫在後面', { timeout: 40_000 }, async () => {
  const page = await pick('測速', ['寫入/讀取速度（MB/s）,,,', '溫度,128GB,256GB,512GB', '-10°C,91/93,176/188,345/362', '25°C,96/98,186/195,360/380', '70°C,88/91,170/181,331/352', '85°C,82/86,158/170,N/A'])
  try {
    const ask = page.locator('.split-cells')
    await ask.getByText('存進來會是 12 筆').waitFor()
    await shot(page, 'wide')
    await store(page)
    const { rows } = await world.pool.query('select 容量 as c, 寫入::float as w, 讀取::float as r, 原本內容 as o from 測速 order by id')
    expect(rows).toHaveLength(12)
    expect(rows[1]).toEqual({ c: '256GB', w: 176, r: 188, o: '176/188' })
    expect(rows[11]).toEqual({ c: '512GB', w: null, r: null, o: 'N/A' })
    // 匯入完先看到的，和原本的 Excel 一樣：左邊是溫度、上面是容量，一格兩個數字。
    await page.getByText('/ 188 MB/s').or(page.getByText('188 MB/s')).first().waitFor()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wide-after.png` })
    await page.locator('.wide-page').waitFor()
    for (const name of ['128GB', '256GB', '512GB', '-10', '85']) await page.locator('.wide-page').getByText(name).first().waitFor()
  } finally { await page.context().close() }
})

test('看不出是日期還是兩個值：先問，選了才能匯入', { timeout: 40_000 }, async () => {
  const page = await pick('抽測', ['樣品,結果', 'S-01,9/12', 'S-02,8/11', 'S-03,7/10'], true)
  try {
    const ask = page.locator('.split-cells'), check = page.getByRole('button', { name: '檢查', exact: true })
    await ask.waitFor()
    expect(await check.isDisabled()).toBe(true)
    await ask.getByRole('radio', { name: /^兩個值/ }).check()
    await page.getByText('每一欄都取好名字，才能匯入。').waitFor()
    await ask.getByLabel('「9」的欄位名稱').fill('合格')
    await ask.getByLabel('「12」的欄位名稱').fill('合格')
    await page.getByText('有兩欄都叫「合格」，請改一個。').waitFor()
    await ask.getByLabel('「12」的欄位名稱').fill('總數')
    await shot(page, 'ask-phone')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await store(page)
    expect((await world.pool.query('select 合格::float as a, 總數::float as b from 抽測 order by id')).rows[0]).toEqual({ a: 9, b: 12 })
  } finally { await page.context().close() }
})

test('狀態和原因寫在一起；照原樣就不動；日期不問', { timeout: 60_000 }, async () => {
  const lines = ['規格,審查結果,交貨日期', '寫入速度,退回/缺高溫報告,2026/9/12', '啟動時間,通過,2026/9/13', '睡眠功耗,退回/超過上限,2026/9/14']
  let page = await pick('審查', lines)
  try {
    const ask = page.locator('.split-cells')
    await ask.waitFor()
    expect(await ask.count()).toBe(1)
    await ask.getByText('有 1 格只寫「通過」').waitFor()
    await shot(page, 'reason')
    await store(page)
    expect((await world.pool.query('select 狀態 as a, 原因 as b from 審查 order by id')).rows).toEqual([{ a: '退回', b: '缺高溫報告' }, { a: '通過', b: null }, { a: '退回', b: '超過上限' }])
  } finally { await page.context().close() }
  page = await pick('照舊', lines)
  try {
    await page.locator('.split-cells').getByRole('radio', { name: /^照 Excel 原樣/ }).check()
    await store(page)
    expect((await world.pool.query('select 審查結果 as a from 照舊 order by id')).rows[0]).toEqual({ a: '退回/缺高溫報告' })
  } finally { await page.context().close() }
})

/** 打開「貼上資料」，那頁也收檔案。 */
const pasteView = async (phone = false, home = true) => {
  const page = await world.open(browser, { phone, home })
  page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: '新增表格' }).first().click()
  await page.getByText('貼上資料', { exact: true }).first().click()
  await page.locator('.paste .file-pick').waitFor()
  return page
}
const csv = (name: string, lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) })

test('「貼上資料」也能選檔案或拖檔案：接到匯入，建新表或加進現有的表', { timeout: 60_000 }, async () => {
  const page = await pasteView(true)
  try {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/paste-phone.png` })
    await page.locator('.paste input[type=file]').setInputFiles(csv('倉庫盤點.csv', ['品名,數量', '螺絲,30', '墊片,12']))
    await store(page)
    // 匯入完直接看到新表，不會停在貼上那一頁。
    await page.locator('.paste').waitFor({ state: 'detached' })
    expect((await world.pool.query('select 品名 as a, 數量::float as b from 倉庫盤點 order by id')).rows).toEqual([{ a: '螺絲', b: 30 }, { a: '墊片', b: 12 }])
  } finally { await page.context().close() }
  // 用拖的；從那張表打開時，欄位一樣就直接放進去。
  const again = await world.open(browser, { home: true })
  again.setDefaultTimeout(8000)
  try {
    await again.getByRole('button', { name: /倉庫盤點/ }).or(again.getByRole('link', { name: /倉庫盤點/ })).first().click()
    await again.getByRole('heading', { name: '倉庫盤點' }).waitFor()
    await again.getByRole('button', { name: '新增表格' }).first().click()
    await again.getByText('貼上資料', { exact: true }).first().click()
    if (process.env.SHOTS) await again.screenshot({ path: `${process.env.SHOTS}/paste-desktop.png` })
    const drop = (name: string, text: string) => again.evaluate(([n, t]) => {
      const d = new DataTransfer(); d.items.add(new File([t!], n!)); const at = document.querySelector('.paste')!
      for (const type of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { dataTransfer: d, bubbles: true, cancelable: true }))
    }, [name, text])
    await drop('照片.png', 'x')
    await again.getByText('這裡只收 Excel 或 CSV 檔。').waitFor()
    await drop('十二月.csv', '品名,數量\n彈簧,7')
    expect(await again.getByLabel('放進哪張表').inputValue()).toBe('倉庫盤點')
    await store(again)
    await expect.poll(async () => (await world.pool.query('select 品名 as a from 倉庫盤點 order by id')).rows.map((r) => r.a)).toEqual(['螺絲', '墊片', '彈簧'])
  } finally { await again.context().close() }
})
