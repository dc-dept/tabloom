import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig, type WideConfig } from '../shared/types.ts'
import { fingerDrag } from './person.ts'
import { launch, newWorld } from './world.ts'

/** 寬表與排班格：格子裡改的都要正確寫回長表。瀏覽器的今天是 2026-12-28（星期一）。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const wides: Record<string, string> = {}

beforeAll(async () => {
  [browser, world] = await Promise.all([launch(), newWorld()])
  const { call } = world
  const make = async (name: string, fields: object[], rows: Record<string, unknown>[], view: string, wide: WideConfig) => {
    await call('POST', '/tables', { name, fields })
    for (const values of rows) await call('POST', `/tables/${name}/rows`, { values })
    wides[name] = (await call('POST', `/tables/${name}/views`, { kind: 'wide', name: view, config: { ...emptyConfig(), wide } })).id
  }
  await make('每日產量', [{ name: '產線', kind: 'select', options: ['一線', '二線'] }, { name: '月份', kind: 'date' }, { name: '實際', kind: 'number' }],
    [{ 產線: '一線', 月份: '2026-10-01', 實際: 95 }, { 產線: '一線', 月份: '2026-11-01', 實際: 118 }, { 產線: '二線', 月份: '2026-10-01', 實際: 70 }, { 產線: '二線', 月份: '2026-10-01', 實際: 9 }],
    '各線產量', { rows: ['產線'], column: '月份', cells: ['實際'], every: 'month', sums: true })
  await make('值班', [{ name: '值班人', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '班別', kind: 'select', options: ['早班', '晚班'] }],
    [{ 值班人: '王小明', 日期: '2026-12-28', 班別: '早班' }, { 值班人: '李小華', 日期: '2026-12-28', 班別: '晚班' }, { 值班人: '陳大文', 日期: '2026-12-29', 班別: '早班' }],
    '排班格', { rows: ['班別'], column: '日期', cells: ['值班人'], every: 'day', span: 'week', blocks: true })
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() })

const open = async (table: string, phone = false) => {
  const page = await world.open(browser, { phone, home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
  page.setDefaultTimeout(6000)
  await page.goto(`${world.origin}/#${[d.id, table, wides[table]!].map(encodeURIComponent).join('/')}`)
  await page.locator('.wide-page').waitFor()
  return page
}
const output = async () => (await world.pool.query(`select 產線 as l, to_char(月份, 'MM') as m, 實際::float as n from 每日產量 order by 產線, 月份, id`)).rows.map((r) => `${r.l}${r.m}:${r.n}`)
const duty = async () => (await world.pool.query(`select 值班人 as n, to_char(日期, 'MM-DD') as d, 班別 as s from 值班 order by 日期, 班別, id`)).rows.map((r) => `${r.d}${r.s}${r.n}`)
const spot = (page: Page, day: string, shift: string) => page.locator('.roster tbody tr', { hasText: shift }).locator('td').nth(Number(day.slice(3)) - 28)
const paste = (page: Page, text: string) => page.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }, text)

/** 存得慢：資料庫寫好了，畫面 0.6 秒後才知道。 */
const slow = (page: Page) => page.evaluate(() => { const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (String(a[0] instanceof Request ? a[0].url : a[0]).endsWith('/changes')) await new Promise((done) => setTimeout(done, 600)); return r } })

test('寬表：空格打字新增一筆、清空拿掉、從 Excel 貼一塊、一格好幾筆的不會亂蓋', { timeout: 40_000 }, async () => {
  const page = await open('每日產量'), before = await output()
  try {
    const cell = (at: string) => page.locator(`[data-cell="${at}"]`)
    await cell('1-1').waitFor()
    // 二線 11 月還沒有：打了就多一筆，復原就拿掉。
    // 存得慢時，還沒存完就按復原也要算數。
    await slow(page)
    await cell('1-2').click(); await page.keyboard.type('66'); await page.keyboard.press('Enter')
    await expect.poll(output).toEqual([...before, '二線11:66'])
    await page.keyboard.press('Control+z')
    await expect.poll(output).toEqual(before)
    await expect.poll(() => cell('1-2').textContent()).toBe('')
    // 二線 10 月有兩筆，貼上時留著不動；其他三格照貼。
    await cell('0-1').click(); await paste(page, '1\t2\n3\t4')
    await expect.poll(output).toEqual(['一線10:1', '一線11:2', '二線10:70', '二線10:9', '二線11:4'])
    await cell('0-2').click(); await page.keyboard.press('Delete')
    await expect.poll(output).toEqual(['一線10:1', '二線10:70', '二線10:9', '二線11:4'])
  } finally { await page.context().close() }
})

test('排班格：空格點一下填人，拖到別天是同一筆改日期，排兩次會說，都能復原', { timeout: 40_000 }, async () => {
  const page = await open('值班'), before = await duty()
  try {
    await slow(page)
    await spot(page, '12-29', '晚班').getByRole('button', { name: /新增/ }).click()
    await page.locator('.roster-fill input').fill('林雅婷'); await page.keyboard.press('Enter')
    await expect.poll(duty).toContain('12-29晚班林雅婷')
    await page.keyboard.press('Control+z')
    await expect.poll(duty).toEqual(before)
    await spot(page, '12-29', '晚班').locator('.roster-block').waitFor({ state: 'detached' })
    const { rows: [was] } = await world.pool.query(`select id from 值班 where 值班人 = '王小明'`)
    await spot(page, '12-28', '早班').locator('.roster-block').dragTo(spot(page, '12-30', '晚班'))
    await expect.poll(duty).toContain('12-30晚班王小明')
    expect((await world.pool.query(`select id from 值班 where 值班人 = '王小明'`)).rows).toEqual([was])
    await page.keyboard.press('Control+z')
    await expect.poll(duty).toEqual(before)
    // 等畫面也換回來再接著排，不然撞期會照還沒換回來的畫面判斷。
    await page.getByText(/^已復原：.*改回原本/).waitFor()
    await spot(page, '12-30', '晚班').locator('.roster-block').waitFor({ state: 'detached' })
    await spot(page, '12-28', '早班').locator('.roster-block').waitFor()
    // 同一格可以再加一筆，兩筆都看得到；同一天已經排過的會說。
    await spot(page, '12-28', '晚班').getByRole('button', { name: /新增/ }).click()
    await page.locator('.roster-names').getByRole('button', { name: '王小明' }).click()
    await page.getByText(/王小明這天也排在/).waitFor()
    await expect.poll(() => spot(page, '12-28', '晚班').locator('.roster-block').count()).toBe(2)
    await page.keyboard.press('Control+z')
    await expect.poll(duty).toEqual(before)
  } finally { await page.context().close() }
})

test('排班格在手機上：按住再拖換到別班，也能點開來改', { timeout: 40_000 }, async () => {
  const page = await open('值班', true)
  try {
    const from = spot(page, '12-28', '早班').locator('.roster-block'), to = spot(page, '12-28', '晚班')
    await from.waitFor(); await page.waitForTimeout(300)
    const middle = async (l: typeof from): Promise<[number, number]> => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] }
    await fingerDrag(page, await middle(from), await middle(to))
    await expect.poll(duty).toContain('12-28晚班王小明')
    await to.locator('.roster-block', { hasText: '王小明' }).click()
    await page.locator('.panel').getByLabel('值班人').waitFor()
  } finally { await page.context().close() }
})

test('只能看的人：看得到寬表與排班格，但沒有新增，也不能拖', { timeout: 40_000 }, async () => {
  const page = await world.open(browser, { as: 'view', home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
  try {
    page.setDefaultTimeout(6000)
    await page.goto(`${world.origin}/#${[d.id, '值班', wides['值班']!].map(encodeURIComponent).join('/')}`)
    await page.locator('.roster-block').first().waitFor()
    expect(await page.locator('.roster-add').count()).toBe(0)
    expect(await page.locator('.roster-block[draggable=true]').count()).toBe(0)
  } finally { await page.context().close() }
})

test('換排法：日期搬到左邊就是一天一列，換的途中不會打不開', { timeout: 40_000 }, async () => {
  const page = await open('每日產量')
  try {
    // 新的還沒讀到時畫面也要好好的。
    await page.route(/\/wide$/, async (route) => { await new Promise((done) => setTimeout(done, 600)); await route.continue() })
    await page.getByRole('button', { name: '怎麼排' }).click()
    const setup = page.locator('.wide-setup')
    await setup.getByLabel('每一列', { exact: true }).locator('select').first().selectOption('月份')
    await expect.poll(() => setup.getByLabel('多久一列').inputValue()).toBe('day')
    await page.locator('[data-cell="0-1"]').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-by-day.png` })
    expect(await page.getByText('這個畫面打不開').count()).toBe(0)
    expect(await page.locator('.wide-page thead').innerText()).toMatch(/一線[\s\S]*二線/)
    await setup.getByLabel('橫著排開').selectOption('月份')
    await expect.poll(() => setup.getByLabel('多久一欄').count()).toBe(1)
    await page.getByRole('button', { name: /一筆一塊/ }).click()
    await setup.getByLabel('每一列', { exact: true }).locator('select').first().selectOption('月份')
    await page.waitForTimeout(1500)
    expect(await page.getByText('這個畫面打不開').count()).toBe(0)
  } finally { await page.context().close() }
})

test('手機上往右看時，最左邊的名稱還在', { timeout: 40_000 }, async () => {
  const page = await open('每日產量', true)
  try {
    const lead = page.locator('.wide-page tbody td.frozen').first()
    await lead.waitFor()
    await page.locator('.grid').evaluate((g) => { const box = g.scrollWidth > g.clientWidth ? g : g.parentElement!; box.scrollLeft = 200 })
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-phone-lead.png` })
    expect((await lead.boundingBox())!.x).toBeGreaterThanOrEqual(0)
  } finally { await page.context().close() }
})

test('改成一格存一筆：剛勾完就按，也會存，而且不漏掉剛勾的那一欄', async () => {
  await world.call('POST', '/tables', { name: '場地費', fields: [{ name: '項目', kind: 'text' }, ...['1月', '2月', '3月'].map((name) => ({ name, kind: 'number' }))] })
  await world.call('POST', '/tables/場地費/rows', { values: { 項目: '租金', '1月': 10, '2月': 20, '3月': 30 } })
  const page = await world.open(browser, { home: true })
  page.setDefaultTimeout(6000)
  // 認欄位和預覽都慢半秒，手比畫面快。
  await page.route(/\/spread\/(suggest|preview)$/, async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.continue() })
  await page.locator('.sidebar').getByText('場地費', { exact: true }).click()
  await page.locator('.grid thead [data-field="1月"] button').first().click()
  await page.getByText('和別的欄位一起，改成一格存一筆').click()
  const box = page.locator('dialog[open]')
  await box.getByLabel('2月', { exact: true }).check()
  await box.getByText('另外自動存成').waitFor()
  await box.getByLabel('3月', { exact: true }).check()
  await box.locator('.primary').click()
  await box.waitFor({ state: 'detached' })
  const { rows } = await world.pool.query<{ d: Record<string, unknown> }>('select to_jsonb(d) as d from 場地費明細 d')
  expect(rows.map((r) => Object.values(r.d).map(Number).find((n) => n >= 10)).toSorted()).toEqual([10, 20, 30])
  await page.context().close()
})

test('系統自己改成一格一筆：打開就看得到說明，照樣填，按知道了就收起來，也能改回原本的樣子', { timeout: 30_000 }, async () => {
  await world.call('POST', '/import', { name: '2026 水電費', fields: ['地點', '1月', '2月', '3月'], kinds: ['text', 'number', 'number', 'text'], check: false, timeZone: 'Asia/Taipei', rows: [['一樓', '1200', '1150', ''], ['二樓', '980', '0', ''], ['倉庫', '2100', '2040', '']] })
  await world.call('POST', '/import', { name: '倉租', fields: ['地點', '1月', '2月', '3月'], kinds: ['text', 'number', 'number', 'number'], check: false, timeZone: 'Asia/Taipei', rows: [['北倉', '10', '20', '30']] })
  await world.tidyWide.sweep()
  for (const phone of [false, true]) {
    const page = await world.open(browser, { phone, home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
    page.setDefaultTimeout(6000)
    await page.goto(`${world.origin}/#${d.id}/${encodeURIComponent('倉租')}`)
    await page.getByText('看不出這幾欄是哪一年的').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask${phone ? '-phone' : ''}.png` })
    await page.goto(`${world.origin}/#${d.id}/${encodeURIComponent('2026 水電費')}`)
    const note = page.locator('.banner', { hasText: '改成一格存一筆了' })
    await note.waitFor()
    await page.getByText('2,040').or(page.getByText('2040')).first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-done${phone ? '-phone' : ''}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (phone) {
      await note.getByText('知道了').click()
      await note.waitFor({ state: 'detached' })
    } else {
      await note.getByText('改回原本的樣子').click()
      await page.locator('dialog[open]').getByText('填好的內容都會留在這幾欄').waitFor()
      await page.keyboard.press('Escape')
    }
    await page.context().close()
  }
})
