import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig } from '../shared/types.ts'
import { launch, newWorld, view } from './world.ts'

// 圖上哪些能改、哪些只能看，以及建議加上的欄位。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const zone = { check: false, timeZone: 'Asia/Taipei' }
type World = Awaited<ReturnType<typeof newWorld>>
const shot = async (page: Awaited<ReturnType<World['open']>>, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
const go = async (page: Awaited<ReturnType<World['open']>>, table: string, name: string) => {
  await page.locator('.sidebar').getByText(table, { exact: true }).click()
  await view(page, name)
}

test('甘特圖標出拖著改、點開改與只能看的欄位；建議的欄位按一下就加上並用在圖上', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { ...zone, name: '工程', fields: ['工作', '開始日'], kinds: ['text', 'date'], rows: [['打樣', '2027-01-04'], ['開模', '2027-01-06']] })
  await world.call('POST', '/tables/工程/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '開始日', timeline: {} } })
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    await go(page, '工程', '時程')
    const marks = page.getByRole('group', { name: '哪些能改' }), set = (how: string) => marks.locator(`[data-how=${how}] .need`).allTextContents()
    // 平常收著，也說得出還能加幾欄；展開以後記得。
    await marks.getByRole('button', { name: '哪些能改，還能加 3 欄' }).click()
    await marks.locator('[data-how=drag]').waitFor()
    await shot(page, 'timeline-before')
    expect((await set('drag')).join()).toContain('開始日')
    expect((await set('open')).join()).toContain('工作')
    // 沒有結束日、負責人、狀態，都說得出來。
    const more = marks.getByRole('group', { name: '建議加上' })
    expect(await more.locator('.need').count()).toBe(3)
    await more.getByRole('button', { name: /^加上結束日/ }).click()
    await expect.poll(() => page.getByLabel('到哪天結束').inputValue()).toBe('結束日')
    await more.getByRole('button', { name: /^加上狀態/ }).click()
    await expect.poll(() => page.locator('label', { hasText: /^顏色/ }).locator('select').inputValue()).toBe('狀態')
    await more.getByRole('button', { name: /^加上負責人/ }).click()
    await more.waitFor({ state: 'detached' })
    await expect.poll(async () => (await set('drag')).length).toBe(2)
    expect((await set('open')).join()).toMatch(/負責人/)
    const { rows } = await world.pool.query(`select column_name as n from information_schema.columns where table_name = '工程'`)
    expect(rows.map((r) => r.n)).toEqual(expect.arrayContaining(['結束日', '負責人', '狀態']))
    await shot(page, 'timeline-after')
    await page.reload()
    await marks.locator('.need').first().waitFor()
    // 收起來以後，重新打開還是收著。
    await page.getByRole('button', { name: '哪些能改' }).click()
    await expect.poll(() => marks.locator('.need').count()).toBe(0)
    await page.reload()
    await page.locator('.time-bar').first().waitFor()
    expect(await marks.locator('.need').count()).toBe(0)
  } finally { await page.context().close(); await world.close() }
})

test('圖表：算出來的欄位標成只能看，改資料時能拖的才有握把；看板與日曆也標得出來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { ...zone, name: '採購', fields: ['品項', '日期', '部門', '狀態', '數量', '單價'], kinds: ['text', 'date', 'select', 'select', 'number', 'number'],
    rows: [['筆電', '2026-10-05', '資訊', '待處理', '2', '30000'], ['螢幕', '2026-11-05', '資訊', '進行中', '4', '5000'], ['椅子', '2026-11-08', '總務', '進行中', '6', '3000'], ['碎紙機', '2026-12-08', '總務', '待處理', '1', '9000']] })
  await world.call('PUT', '/tables/採購/formulas', { name: '總價', formula: { first: '數量', steps: [{ op: '*', field: '單價' }] } })
  const add = (kind: string, name: string, config: object) => world.call('POST', '/tables/採購/views', { kind, name, config: { ...emptyConfig(), ...config } })
  await add('chart', '每月數量', { by: '日期', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '數量' } } })
  await add('chart', '各部門總價', { by: '部門', chart: { shape: 'bar', total: { op: 'sum', field: '總價' } } })
  await add('kanban', '進度', { by: '狀態' })
  await add('calendar', '採購日曆', { by: '日期' })
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  const marks = page.getByRole('group', { name: '哪些能改' }), set = async (how: string) => (await marks.locator(`[data-how=${how}] .need`).allTextContents()).join()
  try {
    await go(page, '採購', '每月數量')
    await marks.getByRole('button', { name: '哪些能改' }).click()
    await marks.getByText('按「改資料」就能改').waitFor()
    await shot(page, 'chart')
    await page.getByRole('button', { name: '改資料' }).click()
    // 十月與十二月各一筆，拖得動；十一月是兩筆加起來的，沒有握把。
    await expect.poll(() => page.locator('.pull-grip').count()).toBe(2)
    expect(await set('drag')).toContain('數量')
    await page.getByText('沒有握把的是好幾筆加起來的').waitFor()
    await shot(page, 'chart-edit')
    await go(page, '採購', '各部門總價')
    await expect.poll(() => set('fixed')).toContain('總價')
    await shot(page, 'chart-fixed')
    await go(page, '採購', '進度')
    await expect.poll(() => set('drag')).toContain('狀態')
    expect(await set('fixed')).toContain('總價')
    await shot(page, 'kanban')
    await go(page, '採購', '採購日曆')
    await expect.poll(() => set('drag')).toContain('日期')
    await shot(page, 'calendar')
  } finally { await page.context().close(); await world.close() }
})

test('手機上按「哪些能改」才列出來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { ...zone, name: '工程', fields: ['工作', '開始日', '結束日', '負責人', '狀態'], kinds: ['text', 'date', 'date', 'select', 'select'], rows: [['打樣', '2027-01-04', '2027-01-08', '林小姐', '進行中'], ['開模', '2027-01-06', '2027-01-15', '陳先生', '待處理']] })
  await world.call('POST', '/tables/工程/views', { kind: 'timeline', name: '時程', config: { ...emptyConfig(), by: '開始日', timeline: { end: '結束日', color: '狀態' } } })
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  try {
    await page.getByText('工程', { exact: true }).first().click()
    await view(page, '時程')
    await page.locator('.time-bar').first().waitFor()
    await shot(page, 'phone')
    const marks = page.getByRole('group', { name: '哪些能改' })
    expect(await marks.locator('.need').count()).toBe(0)
    await marks.getByRole('button', { name: '哪些能改' }).click()
    await marks.locator('[data-how=drag] .need').first().waitFor()
    await shot(page, 'phone-open')
  } finally { await page.context().close(); await world.close() }
})

test('只能看的同事看得到「你只能看」，沒有握把也沒有建議；新增時間軸時可以一起加上常用的欄位', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { ...zone, name: '工程', fields: ['工作', '開始日'], kinds: ['text', 'date'], rows: [['打樣', '2027-01-04']] })
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    await page.locator('.sidebar').getByText('工程', { exact: true }).click()
    await page.getByRole('button', { name: /圖表、日曆/ }).click()
    await page.locator('.layouts button', { hasText: '時間軸' }).click()
    const extras = page.getByRole('group', { name: '建議一起加上的欄位' })
    await extras.getByRole('checkbox', { name: /結束日/ }).check()
    await extras.getByRole('checkbox', { name: /負責人/ }).check()
    await extras.getByRole('checkbox', { name: /狀態/ }).check()
    await shot(page, 'new-view')
    await page.getByRole('button', { name: '建立時間軸' }).click()
    await page.locator('.time-bar').first().waitFor()
    const { rows } = await world.pool.query(`select column_name as n from information_schema.columns where table_name = '工程'`)
    expect(rows.map((r) => r.n)).toEqual(expect.arrayContaining(['結束日', '負責人', '狀態']))
    expect((await world.pool.query(`select config->'timeline' as t from tabloom.views where kind = 'timeline'`)).rows[0].t).toMatchObject({ end: '結束日', color: '狀態' })
    const guest = await world.open(browser, { as: 'view' })
    guest.setDefaultTimeout(8000)
    await go(guest, '工程', '時間軸')
    const marks = guest.getByRole('group', { name: '哪些能改' })
    await marks.getByText('你只能看').waitFor()
    expect(await marks.locator('.need').count()).toBe(0)
    expect(await guest.locator('.time-bar[data-can], .time-grip').count()).toBe(0)
    await shot(guest, 'view-only')
  } finally { await page.context().close(); await world.close() }
})
