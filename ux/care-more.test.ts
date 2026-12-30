import { readFile } from 'node:fs/promises'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openXlsx } from '../shared/xlsx.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

const go = async (page: Page, phone: boolean, table: string) => {
  if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.locator('.side-tables').getByText(table, { exact: true }).click()
  await page.locator('.table-head').getByRole('heading', { name: table }).waitFor()
}

test.each([['電腦', false], ['手機', true]] as const)('%s：只看得到一部分的人，看得出數字不是全部；找不到時按一下告訴維護的人；下載的檔案寫著來源', { timeout: 120_000 }, async (device, phone) => {
  const world = await newWorld()
  const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '地區', fields: [{ name: '名稱', kind: 'text' }] })
  const north = (await world.call('POST', '/tables/地區/rows', { values: { 名稱: '北區' } })).id
  await world.call('POST', '/tables', { name: '出貨', fields: [{ name: '單號', kind: 'text' }, { name: '倉庫', kind: 'select', options: ['台北', '高雄'] }, { name: '數量', kind: 'number' }, { name: '地區', kind: 'link', linkTable: '地區' }] })
  for (const [單號, 倉庫, 數量] of [['S-1', '台北', '3'], ['S-2', '台北', '4'], ['S-3', '高雄', '90']]) await world.call('POST', '/tables/出貨/rows', { values: { 單號, 倉庫, 數量, 地區: north } })
  await world.call('PUT', '/tables/地區/rollups', { name: '出貨數量', rollup: { table: '出貨', link: '地區', total: { op: 'sum', field: '數量' } } })
  const blank = { match: 'all', filters: [], sorts: [], hidden: [] }
  const { id: chart } = await world.call('POST', '/tables/出貨/views', { name: '各倉庫數量', kind: 'chart', config: { ...blank, by: '倉庫', chart: { shape: 'bar', total: { op: 'sum', field: '數量' } } } })
  await world.call('POST', '/tables/出貨/views', { name: '月報', kind: 'overview', config: { ...blank, tiles: [{ table: '出貨', total: { op: 'sum', field: '數量' } }, { table: '出貨', view: chart }, { table: '地區', list: true }] } })
  const seer = await world.open(browser, { as: 'view', phone }), page = await world.open(browser, { phone })
  seer.setDefaultTimeout(6000); page.setDefaultTimeout(6000)
  /** 上次看的畫面會記著，所以每次都說要看哪一個。 */
  const look = async (p: Page, name: string) => { if (phone) await p.getByRole('button', { name: /^換個畫面/ }).click(); await p.locator('.tabs').getByText(name, { exact: true }).last().click() }
  try {
    const { members } = await world.call('GET', '/members')
    await world.call('PUT', `/members/${members.find((m: { email: string }) => m.email.startsWith('reader')).userId}/limits/出貨`, { match: 'all', filters: [{ field: '倉庫', op: 'is', value: '台北' }] })
    await seer.reload()

    await go(seer, phone, '出貨')
    await look(seer, '月報')
    await seer.locator('.tile-number').getByText('只算你看得到的 2 筆').waitFor()
    await seer.locator('.tile', { hasText: '各倉庫數量' }).getByText('只算你看得到的 2 筆').waitFor()
    await seer.locator('.tile-list').getByText('「出貨數量」只算你看得到的資料').waitFor()
    await shot(seer, '1-報告')
    await go(seer, phone, '地區')
    await seer.getByText('「出貨數量」只算你看得到的資料').first().waitFor()
    await shot(seer, '2-統計')
    // 看得到全部的人不用多看這些。
    await go(page, phone, '地區')
    await page.getByText('北區').first().waitFor()
    expect(await page.getByText('只算你看得到').count()).toBe(0)

    // 找不到：S-3 其實有，畫面說的是「在你看得到的部分」。
    await go(seer, phone, '出貨')
    await look(seer, '全部資料')
    if (phone && !await seer.locator('.search input, input[type=search]').first().isVisible()) await seer.getByRole('button', { name: /搜尋/ }).first().click()
    await seer.locator('.search input, input[type=search]').first().fill('S-3')
    await seer.getByText('在你看得到的部分，沒有找到「S-3」').waitFor()
    await shot(seer, '3-沒找到')
    await seer.getByRole('button', { name: '告訴維護的人少了這筆' }).click()
    await seer.getByLabel('少了什麼').fill('S-3 的出貨單')
    await shot(seer, '4-告訴')
    await seer.getByRole('button', { name: '告訴維護的人', exact: true }).click()
    await seer.getByText('已經告訴維護「出貨」的人，沒有寫是你說的').waitFor()
    await shot(seer, '5-說好了')
    await page.reload()
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /^要處理的/ }).click()
    const line = page.locator('.todo-line', { hasText: 'S-3 的出貨單' })
    await line.getByText('有同事找不到').waitFor()
    expect(await line.textContent()).not.toContain('reader')
    await shot(page, '6-要處理的')

    // 下載的檔案。
    await go(seer, phone, '地區')
    await seer.getByText('「出貨數量」只算你看得到的資料').first().waitFor()
    await (phone ? seer.getByRole('button', { name: '其他工具' }) : seer.locator('[data-use=tools]')).click()
    await shot(seer, '10-工具')
    const [file] = await Promise.all([seer.waitForEvent('download'), (phone ? seer.getByRole('button', { name: /下載 Excel 檔/ }) : seer.locator('[data-use=download]')).click()])
    const sheets = await openXlsx(new Uint8Array(await readFile(await file.path())))
    expect(sheets.map((s) => s.name)[1]).toBe('來源')
    const from = Object.fromEntries((await sheets[1]!.read()).rows.slice(1).map((r) => [`${r[0]} ${r[1]}`, r[1]]))
    expect(Object.keys(from).join('\n')).toMatch(/負責的人 me@example\.com[\s\S]*「出貨數量」只算下載的人看得到的資料[\s\S]*最新的內容 http/)
  } finally { await seer.context().close(); await page.context().close(); await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：放了一週的草稿，按提醒就問要不要變成正式；打開連結不會自己公開', { timeout: 120_000 }, async (device, phone) => {
  const world = await newWorld()
  const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '明年預算', fields: [{ name: '項目', kind: 'text' }], draft: true })
  const old = (days: number) => world.pool.query(`update tabloom.drafts set at = now() - make_interval(days => $1::int, mins => 1), since = null`, [days])
  const drafts = async () => (await world.pool.query('select from tabloom.drafts')).rowCount
  await old(8)
  const page = await world.open(browser, { phone, home: true })
  page.setDefaultTimeout(6000)
  try {
    const ask = page.getByRole('button', { name: /「明年預算」/ }).filter({ hasText: /天|草稿/ }).first(), dialog = page.locator('dialog')
    await ask.waitFor()
    await shot(page, '7-提醒')
    await ask.click()
    await dialog.getByText('放了 8 天，大家都還看不到').waitFor()
    await shot(page, '8-決定')
    expect(await drafts()).toBe(1)
    await dialog.getByRole('button', { name: '還在準備，兩週後再問' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect(await drafts()).toBe(1)
    await old(22)
    // 信裡的連結。
    const { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
    await page.goto('about:blank')
    await page.goto(`${world.origin}/#${d.id}/${encodeURIComponent('明年預算')}?stage=1`)
    await dialog.getByText('放了 22 天，大家都還看不到').waitFor()
    expect(await drafts()).toBe(1)
    await dialog.getByRole('button', { name: '交給別人負責' }).click()
    await dialog.getByText('明年預算').waitFor()
    await shot(page, '9-交給別人')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await page.goto('about:blank')
    await page.goto(`${world.origin}/#${d.id}/${encodeURIComponent('明年預算')}?stage=1`)
    await dialog.getByRole('button', { name: '變成正式' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect(await drafts()).toBe(0)
    await page.reload()
    await page.getByRole('button', { name: '這張表現在是正式' }).waitFor()
    expect(await dialog.count()).toBe(0)
  } finally { await page.context().close(); await world.close() }
})
