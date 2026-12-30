import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { typeText } from './person.ts'
import { launch, newWorld } from './world.ts'

/** 照畫面做，存進去的要是對的。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：庫存範本登記領用 3，剩下的從 7 變成 4`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'stock', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, phone }); page.setDefaultTimeout(8000)
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('範本-進出紀錄', { exact: true }).click()
    await page.getByRole('button', { name: '新增一筆' }).first().click()
    const field = (name: string) => page.locator(`.record-field[data-field="${name}"]`)
    await field('品項').getByRole('combobox').first().click()
    await field('品項').getByText(/防靜電手套/).first().click()
    await field('領用').getByText(/防靜電手套.*現在剩 7/).waitFor()
    expect(await page.getByText('領用（扣掉）').count()).toBe(0)
    await field('領用').locator('input').fill('3')
    await field('領用').getByText(/存好後剩 4/).waitFor()
    expect(await page.getByText(/現在剩/).count()).toBe(1)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-stock-${phone}.png`, scale: 'css' })
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await expect.poll(async () => (await world.call('POST', '/tables/範本-庫存品項/query', { match: 'all', filters: [], sorts: [], search: '防靜電手套', limit: 1, offset: 0 }) as { rows: { values: Record<string, unknown> }[] }).rows[0]!.values['剩多少']).satisfy((n: unknown) => Number(n) === 4)
  } finally { await world.close() }
})

test('打的是編號也對得到；一筆都對不到時不替他選不相干的表', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    const text = (...names: string[]) => names.map((name) => ({ name, kind: 'text' }))
    await world.call('POST', '/tables', { name: '設備台帳', fields: text('名稱', '設備編號', '地點') })
    for (const [i, 名稱] of ['投影機', '示波器', '筆電'].entries()) await world.call('POST', '/tables/設備台帳/rows', { values: { 名稱, 設備編號: `E-0${i + 1}`, 地點: '3F' } })
    await world.call('POST', '/tables', { name: '外借紀錄', fields: text('外借單', '設備', '設備台') })
    for (const [i, 設備] of ['E-01', 'e-02', 'E-01', '筆電'].entries()) await world.call('POST', '/tables/外借紀錄/rows', { values: { 外借單: `L-${i}`, 設備, 設備台: `甲${i}` } })
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('外借紀錄').click()
    const connect = async (name: string) => { await page.locator('.grid thead').getByRole('button', { name, exact: true }).click(); await page.getByText('改成從另一張表挑選').click() }
    // 名稱很像，但內容一筆都對不到：要自己選，按不下去。
    await connect('設備台')
    const from = page.getByLabel('從哪張表挑選')
    await expect.poll(async () => (await from.locator('option').allInnerTexts())[0]).toBe('請選擇')
    expect(await from.inputValue()).toBe('')
    expect(await page.getByRole('button', { name: '改成用挑的', exact: true }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: '取消' }).click()
    await connect('設備')
    await page.getByText('4 筆全部對到').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-code.png`, scale: 'css' })
    await page.getByRole('button', { name: '改成用挑的', exact: true }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    const rows = async (t: string) => (await world.call('POST', `/tables/${t}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }) as { rows: { id: string; labels?: Record<string, string>; values: Record<string, unknown> }[] }).rows
    expect(await rows('設備台帳')).toHaveLength(3)
    expect((await rows('外借紀錄')).map((r) => String(r.values['設備'])).sort()).toEqual(['1', '1', '2', '3'])
  } finally { await world.close() }
})

test('選了一塊再打字：Ctrl+A、拖曳、按 Shift 都寫在原本那一格，不會改到別筆', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '報修', fields: ['單號', '故障', '備註'].map((name) => ({ name, kind: 'text' })) })
    for (const n of [1, 2, 3, 4, 5]) await world.call('POST', '/tables/報修/rows', { values: { 單號: `R-${n}`, 故障: `壞${n}`, 備註: '原本' } })
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(6000)
    await page.locator('.sidebar').getByText('報修').click()
    const cell = (text: string) => page.getByRole('gridcell', { name: text, exact: true })
    const now = async () => (await world.pool.query<{ v: string }>('select "故障" as v from "報修" order by "單號"').catch(() => world.pool.query<{ v: string }>('select "故障" as v from demo."報修" order by "單號"'))).rows.map((r) => r.v)
    const write = async (text: string) => { await typeText(page, text); await page.keyboard.press('Enter'); await cell(text).waitFor() }
    await cell('壞1').click(); await page.keyboard.press('ControlOrMeta+a'); await write('全選後')
    await expect.poll(now).toEqual(['全選後', '壞2', '壞3', '壞4', '壞5'])
    await cell('壞2').click(); await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowDown'); await write('按Shift後')
    await expect.poll(now).toEqual(['全選後', '按Shift後', '壞3', '壞4', '壞5'])
    await cell('壞3').hover(); await page.mouse.down(); await cell('壞5').hover(); await page.mouse.up(); await write('拖曳後')
    await expect.poll(now).toEqual(['全選後', '按Shift後', '拖曳後', '壞4', '壞5'])
  } finally { await world.close() }
})
