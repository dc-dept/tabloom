import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// AI 想改資料時：看得到改哪一格、前後差多少、依據，點一下就決定；跳到表格時只有那幾格有顏色。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const LETTER = '12 月營收更正為 1,000,000，11 月是 905,000。'
async function sales() {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '產品銷售', fields: [{ name: '月份', kind: 'text' }, { name: '營收', kind: 'number' }, { name: '結算日', kind: 'date' }, { name: '備註', kind: 'text' }] })
  const ids: string[] = []
  for (const [月份, 營收] of [['10 月', '700000'], ['11 月', '900000'], ['12 月', '800000'], ['1 月', '650000']]) ids.push((await w.call('POST', '/tables/產品銷售/rows', { values: { 月份, 營收, 結算日: '2026-12-25' } }) as { id: string }).id)
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['產品銷售'], write: true, create: false, days: 30 }) as { token: string }
  const change = async (rows: object[]) => (await w.call('PATCH', '/tables/產品銷售/rows', { rows }, token) as { link: string }).link.split('#')[1]!
  const cell = (id: string, field: string, value: string, more = {}) => ({ id, values: [{ field, value }], ...more })
  const now = async () => (await w.pool.query('select 營收::int as n from 產品銷售 order by id')).rows.map((r) => r.n as number)
  return { w, ids, change, cell, now }
}

test.each([['電腦', false], ['手機', true]] as const)('%s：改一格時打開連結、看過前後差多少、按一下「對」就好', { timeout: 60_000 }, async (device, phone) => {
  const { w, ids, change, cell, now } = await sales()
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  try {
    const link = await change([cell(ids[2]!, '營收', '1000000', { source: LETTER })])
    await page.evaluate((to) => { location.hash = to }, link)
    const dialog = page.locator('dialog', { hasText: '「我的助理」想改「產品銷售」1 筆' })
    await dialog.getByText('還沒改').waitFor()
    const line = dialog.locator('.ai-list li')
    expect((await line.innerText()).replace(/\s+/g, ' ')).toMatch(/12 月.*營收.*800,000.*1,000,000.*多 200,000.*依據：/)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/one-${device}.png` })
    expect((await now())[2]).toBe(800000)
    await dialog.getByRole('button', { name: '對', exact: true }).click()
    await page.getByText('改好了 1 筆').waitFor()
    expect((await now())[2]).toBe(1000000)
  } finally { await page.context().close(); await w.close() }
})

test('好幾筆：差最多的在最上面，有疑問的要自己按；跳到那一格只有要改的有顏色，回來還在；決定過的改得回去', { timeout: 90_000 }, async () => {
  const { w, ids, change, cell, now } = await sales()
  const page = await w.open(browser, { home: true })
  page.setDefaultTimeout(12_000)
  try {
    await change([cell(ids[0]!, '營收', '710000', { doubt: '原文寫得含糊' }), cell(ids[1]!, '營收', '905000'), cell(ids[2]!, '營收', '1000000'), cell(ids[3]!, '營收', '640000')])
    await page.locator('.sidebar').getByText('產品銷售', { exact: true }).click()
    await page.locator('.tip').getByRole('button', { name: '看過再決定' }).click()
    const dialog = page.getByRole('dialog'), names = () => dialog.locator('.ai-where a').allTextContents()
    await dialog.getByText('有 1 筆要你一筆一筆看').waitFor()
    expect(await names()).toEqual(['10 月', '12 月', '1 月', '11 月'])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/many.png` })

    await dialog.getByRole('link', { name: '12 月' }).click()
    await dialog.waitFor({ state: 'detached' })
    const marked = page.locator('td:has(> .waiting[data-ai])')
    await expect.poll(() => marked.allInnerTexts()).toHaveLength(4)
    expect(await marked.nth(2).innerText()).toContain('AI 想改成：1,000,000')
    const plain = await page.locator('td[data-cell="0-0"]').evaluate((e) => getComputedStyle(e).backgroundColor)
    expect(await marked.evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundColor))).not.toContain(plain)
    await page.waitForTimeout(300)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/cell.png` })
    expect(await now()).toEqual([700000, 900000, 800000, 650000])

    if (await page.locator('.panel').count()) await page.locator('.panel').getByRole('button', { name: '關閉' }).first().click()
    await page.locator('.tip').getByRole('button', { name: '看過再決定' }).click()
    await dialog.getByRole('button', { name: '不要改：1 月' }).click()
    await dialog.getByText('沒有改', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '對：11 月' }).click()
    await dialog.getByRole('button', { name: '改回去：11 月' }).waitFor()
    expect(await now()).toEqual([700000, 905000, 800000, 650000])
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/part.png` })
    await dialog.getByRole('button', { name: '改回去：11 月' }).click()
    await dialog.getByText('已改回去').waitFor()
    // 沒有疑問的一起按；有疑問的還留著。
    await dialog.getByRole('button', { name: '其他 1 筆都對' }).click()
    await dialog.getByRole('button', { name: '改回去：12 月' }).waitFor()
    expect(await now()).toEqual([700000, 900000, 1000000, 650000])
    await dialog.getByRole('button', { name: '對：10 月' }).click()
    await page.getByText('改好了 2 筆，2 筆沒有改').waitFor()
    await page.locator('.toast').getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(now).toEqual([700000, 900000, 800000, 650000])
  } finally { await page.context().close(); await w.close() }
})

test('已經改好的：看得到改了什麼，按「改回去」就回到原本', { timeout: 60_000 }, async () => {
  const { w, ids, change, cell, now } = await sales()
  const id = /ai=(\d+)/.exec(await change([cell(ids[1]!, '營收', '905000'), cell(ids[2]!, '結算日', '2026-12-30')]))![1]
  await w.call('POST', `/ai-changes/${id}/accept`, {})
  const page = await w.open(browser, { home: true })
  page.setDefaultTimeout(12_000)
  try {
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.locator('.menu').getByText('我的 AI 做了什麼').click()
    await page.getByRole('button', { name: /^看改了什麼/ }).click()
    const dialog = page.locator('dialog', { hasText: '「我的助理」改了「產品銷售」2 筆' })
    await dialog.getByText('已經改好了').waitFor()
    await dialog.getByText('晚 5 天').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/done.png` })
    await dialog.getByRole('button', { name: '改回去：11 月' }).click()
    await dialog.getByText('已改回去').waitFor()
    expect((await now())[1]).toBe(900000)
    await dialog.getByRole('button', { name: '對', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await w.pool.query(`select 結算日::text as d from 產品銷售 where 月份 = '12 月'`)).rows[0].d).toBe('2026-12-30')
  } finally { await page.context().close(); await w.close() }
})
