import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { typeText } from './person.ts'
import { launch, newWorld } from './world.ts'

/** 存進去的、復原的、加總的，都直接到資料庫核對；只看畫面會漏掉悄悄存錯的內容。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const query = async <T extends object>(sql: string) => (await world.pool.query<T>(sql)).rows
const everything = async () => JSON.stringify([await query('select * from "請購" order by id'), await query('select * from "廠商" order by id')])
const cell = (page: Page, row: number, column: number) => page.locator(`[data-cell="${row}-${column}"]`)
const open = async (page: Page, table: string) => {
  await page.locator('.sidebar').getByText(table, { exact: true }).click()
  await page.getByRole('heading', { name: table, exact: true }).waitFor()
  await cell(page, 0, 0).waitFor()
}
/** 改一格，等到存完。 */
const put = async (page: Page, row: number, column: number, text: string, saved: () => Promise<boolean>) => {
  await cell(page, row, column).click()
  await typeText(page, text)
  await page.keyboard.press('Enter')
  await expect.poll(saved, { timeout: 5000 }).toBe(true)
}

const 廠商: string[] = []
/** 管理者與一位可以改的同事。 */
let me: Page, other: Page
beforeAll(async () => {
  browser = await launch(); world = await newWorld()
  const { call } = world
  const table = async (name: string, fields: object[]) => { await call('POST', '/tables', { name }); for (const f of fields) await call('POST', `/tables/${name}/fields`, f) }
  await table('廠商', [{ name: '電話', kind: 'text' }])
  for (const 名稱 of ['示範電子', '範例文具', '測試家具']) 廠商.push((await call('POST', '/tables/廠商/rows', { values: { 名稱, 電話: '02-0000-0000' } })).id)
  await table('請購', [
    { name: '備註', kind: 'text' }, { name: '金額', kind: 'number' }, { name: '狀態', kind: 'select', options: ['申請', '核准', '結案'] },
    { name: '標籤', kind: 'multi', options: ['急件', '年度'] }, { name: '廠商', kind: 'link', linkTable: '廠商' }, { name: '日期', kind: 'date' },
  ])
  for (let i = 0; i < 30; i++) {
    await call('POST', '/tables/請購/rows', { values: { 名稱: `請購${i}`, 備註: `備註${i}`, 金額: i % 7 ? i * 137.5 : null, 狀態: ['申請', '核准', '結案', null][i % 4], 標籤: i % 2 ? '急件\n年度' : null, 廠商: 廠商[i % 3], 日期: `2026-12-${String(i + 1).padStart(2, '0')}` } })
  }
  await call('PUT', '/tables/廠商/rollups', { name: '總金額', rollup: { table: '請購', link: '廠商', total: { op: 'sum', field: '金額' } } })
  await call('PUT', '/tables/請購/layout', { totals: { 金額: 'sum' } })
  const all = { match: 'all', filters: [], sorts: [], hidden: [] }
  await call('POST', '/tables/請購/views', { kind: 'chart', name: '各狀態', config: { ...all, by: '狀態', chart: { shape: 'bar', total: { op: 'sum', field: '金額' } } } })
  await call('POST', '/tables/請購/views', { kind: 'overview', name: '月報', config: { ...all, tiles: [{ table: '請購', total: { op: 'sum', field: '金額' } }] } })
  me = await world.open(browser); other = await world.open(browser, { as: 'edit' })
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

test('改錯、清掉、貼上、往下填、刪除以後按復原，資料庫和原本完全一樣', { timeout: 60_000 }, async () => {
  const page = me
  await open(page, '請購')
  const select = async (from: [number, number], to: [number, number]) => { await cell(page, ...from).click(); await cell(page, ...to).click({ modifiers: ['Shift'] }) }
  const steps: Record<string, () => Promise<unknown>> = {
    清掉一塊: async () => { await select([0, 1], [3, 6]); await page.keyboard.press('Delete') },
    貼上蓋過: async () => { await page.evaluate(() => navigator.clipboard.writeText('甲\t一\t1\n乙\t二\t2\n丙\t三\t3')); await cell(page, 1, 0).click(); await page.keyboard.press('Control+v') },
    往下填: async () => { await select([0, 2], [5, 2]); await page.keyboard.press('Control+d') },
    刪除三筆: async () => { for (const i of [0, 1, 2]) await page.locator('.grid tbody input[type=checkbox]').nth(i).check(); await page.getByRole('button', { name: /^刪除/ }).click() },
  }
  for (const [name, run] of Object.entries(steps)) {
    const before = await everything()
    await run()
    const undo = page.locator('.toast').getByRole('button', { name: '復原', exact: true })
    await undo.waitFor()
    expect(await everything(), `${name}應該要有改到`).not.toBe(before)
    await undo.click()
    await page.locator('.toast').getByText('已復原').waitFor()
    expect(await everything(), `${name}以後復原`).toBe(before)
    await page.locator('.toast').getByRole('button', { name: '關閉' }).or(page.locator('.toast .icon')).first().click()
  }
})

test('兩個人同時改同一筆的不同欄位，兩邊都留著', { timeout: 30_000 }, async () => {
  await me.reload()
  await open(me, '請購'); await open(other, '請購')
  const now = async () => (await query<{ 備註: string; 金額: string }>(`select "備註", "金額"::text from "請購" where "名稱" = '請購4'`))[0]!
  await put(me, 4, 1, '我改的', async () => (await now()).備註 === '我改的')
  await put(other, 4, 2, '4321', async () => (await now()).金額 === '4321')
  expect(await now()).toEqual({ 備註: '我改的', 金額: '4321' })
})

test('表格、圖表、報告、統計與問問看的數字，都和資料庫算出來的一樣；只看部分資料的人也是', { timeout: 60_000 }, async () => {
  const { members } = await world.call('GET', '/members') as { members: { userId: string; email: string }[] }
  await world.call('PUT', `/members/${members.find((m) => m.email === 'reader@example.com')!.userId}/limits/請購`, { match: 'all', filters: [{ field: '廠商', op: 'is', value: '示範電子' }] })
  for (const [page, where] of [[me, 'true'], [other, `"廠商" = ${廠商[0]}`]] as const) {
    await page.reload()
    const [sum] = await query<{ n: number; money: string }>(`select count(*)::int as n, sum("金額")::float8::text as money from "請購" where ${where}`)
    const states = await query<{ money: string }>(`select sum("金額")::float8::text as money from "請購" where ${where} group by "狀態"`)
    const comma = (v: string) => Number(v).toLocaleString('en-US')
    const shows = async (text: string) => { await page.locator('body').getByText(text).filter({ visible: true }).first().waitFor({ timeout: 5000 }) }
    await open(page, '請購')
    await shows(`共 ${sum!.n} 筆`); await shows(comma(sum!.money))
    await page.getByText('各狀態', { exact: true }).first().click()
    for (const s of states) await shows(comma(s.money))
    await page.getByText('月報', { exact: true }).first().click()
    await shows(comma(sum!.money))
    await open(page, '廠商')
    const [one] = await query<{ money: string }>(`select sum("金額")::float8::text as money from "請購" where "廠商" = ${廠商[0]}`)
    await shows(comma(one!.money))
    await page.locator('.sidebar').getByText('問問看', { exact: true }).click()
    await page.getByRole('textbox').first().fill('請購的金額總共多少')
    await page.keyboard.press('Enter')
    await shows(comma(sum!.money))
  }
})
