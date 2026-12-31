import { mkdirSync, readFileSync } from 'node:fs'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig, type WideConfig } from '../shared/types.ts'
import { launch, newWorld } from './world.ts'

/** 一格多值：寬表的一格寫好幾欄，存回去仍是一欄一欄。瀏覽器的今天是 2026-12-28。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const views: Record<string, string> = {}, SHOT = process.env.SHOT
const slash = (first: string, ...rest: string[]) => [{ field: first }, ...rest.map((field) => ({ field, before: ' / ' }))]

beforeAll(async () => {
  [browser, world] = await Promise.all([launch(), newWorld()])
  const { call } = world
  const make = async (name: string, fields: object[], rows: Record<string, unknown>[], sets: object[], marks: object[], wide: WideConfig) => {
    await call('POST', '/tables', { name, fields })
    for (const f of ['最小', '典型', '最大', '規格上限']) if (name === '功耗測試') await call('PUT', `/tables/${name}/fields/${f}/look`, { unit: 'mW', decimals: 1 })
    for (const values of rows) await call('POST', `/tables/${name}/rows`, { values })
    if (sets.length) await call('PUT', `/tables/${name}/sets`, { sets })
    if (marks.length) await call('PUT', `/tables/${name}/marks`, { marks })
    views[name] = (await call('POST', `/tables/${name}/views`, { kind: 'wide', name: '寬表', config: { ...emptyConfig(), wide } })).id
  }
  const power = (項目: string, 電壓: string, 最小: number, 典型: number, 最大: number, 規格上限: number) => ({ 項目, 電壓, 最小, 典型, 最大, 規格上限 })
  await make('功耗測試', [{ name: '項目', kind: 'text' }, { name: '電壓', kind: 'select', options: ['3.0 V', '3.3 V', '3.6 V'] }, ...['最小', '典型', '最大', '規格上限'].map((name) => ({ name, kind: 'number' }))],
    [power('睡眠功耗', '3.0 V', 3.1, 3.4, 3.9, 5), power('睡眠功耗', '3.3 V', 3.3, 3.7, 4.4, 5), power('睡眠功耗', '3.6 V', 3.6, 4.2, 5.3, 5), power('待機功耗', '3.0 V', 41, 46.2, 52.8, 60), { 項目: '待機功耗', 電壓: '3.3 V', 最小: 43.5, 規格上限: 60 }],
    [{ id: 'range', name: '', parts: slash('最小', '典型', '最大') }], [{ field: '最大', op: 'gt', than: { field: '規格上限' }, color: 7, row: false, says: '超過規格' }],
    { rows: ['項目'], column: '電壓', cells: ['最小', '典型', '最大'], sets: ['range'] })
  await make('專案進度', [{ name: '專案', kind: 'text' }, { name: '階段', kind: 'select', options: ['設計審查', '送樣', '量產'] }, { name: '負責人', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '寄出', kind: 'checkbox' }, { name: '備註', kind: 'text' }],
    [{ 專案: '北斗', 階段: '設計審查', 負責人: '王小明', 日期: '2027-01-05', 寄出: true, 備註: '已收到' }, { 專案: '北斗', 階段: '送樣', 負責人: '林小姐', 日期: '2026-12-24' }, { 專案: '北斗', 階段: '量產', 日期: '2027-01-15' }, { 專案: '天璣', 階段: '設計審查', 負責人: '陳先生', 日期: '2027-01-06' }],
    [{ id: 'who', name: '負責', parts: slash('負責人', '日期') }, { id: 'sent', name: '寄送', parts: [{ field: '寄出' }, { field: '備註', before: ' ' }] }],
    [{ field: '日期', op: 'past', color: 7, row: false, says: '過期了' }, { field: '負責人', op: 'empty', color: 1, row: false, says: '還沒指定' }],
    { rows: ['專案'], column: '階段', cells: ['負責人', '日期', '寄出', '備註'], sets: ['who', 'sent'] })
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() })

const open = async (table: string, phone = false) => {
  const page = await world.open(browser, { phone, home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
  page.setDefaultTimeout(6000)
  await page.goto(`${world.origin}/#${[d.id, table, views[table]!].map(encodeURIComponent).join('/')}`)
  await page.locator('.wide-page td[data-part]').first().waitFor()
  return page
}
const shot = async (page: Page, name: string) => { if (SHOT) { mkdirSync(SHOT, { recursive: true }); await page.screenshot({ path: `${SHOT}/${name}.png` }) } }
const paste = (page: Page, text: string) => page.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }, text)
const power = async (item: string) => (await world.pool.query(`select 電壓 as v, 最小::float as a, 典型::float as b, 最大::float as c from 功耗測試 where 項目 = $1 order by 電壓, id`, [item])).rows.map((r) => `${r.v}:${r.a ?? '-'},${r.b ?? '-'},${r.c ?? '-'}`)
const cell = (page: Page, at: string) => page.locator(`[data-cell="${at}"]`)

test('分段打字：「/」和 Tab 到下一段，超過標準馬上變色，說法寫在上面', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試')
  try {
    // 0 是名稱，後面每三段一格。
    expect(await page.locator('.wide-key > span').allTextContents()).toEqual(['每格：最小 / 典型 / 最大（mW）', '超過規格'])
    expect((await cell(page, '0-9').locator('.bit').getAttribute('data-hue'))).toBe('7')
    expect(await page.locator('tbody tr').nth(0).locator('td[data-part]').allTextContents()).toEqual(['3.1', ' / 3.4', ' / 3.9 mW', '3.3', ' / 3.7', ' / 4.4 mW', '3.6', ' / 4.2', ' / 5.3 mW'])
    // 只填一段的，其他寫「—」；還沒有的整格空白。
    expect(await page.locator('tbody tr').nth(1).locator('td[data-part]').allTextContents()).toEqual(['41.0', ' / 46.2', ' / 52.8 mW', '43.5', ' / —', ' / —', '', '', ''])
    await shot(page, '電腦')
    await cell(page, '0-1').click()
    await page.keyboard.type('3.5/3.8'); await page.keyboard.press('Tab'); await page.keyboard.type('5.1'); await page.keyboard.press('Enter')
    await expect.poll(() => power('睡眠功耗')).toEqual(['3.0 V:3.5,3.8,5.1', '3.3 V:3.3,3.7,4.4', '3.6 V:3.6,4.2,5.3'])
    await expect.poll(() => cell(page, '0-3').locator('.bit').getAttribute('data-hue')).toBe('7')
    // 空的一格打第一段就多一筆，後面兩段寫進同一筆。
    await cell(page, '1-7').click(); await page.keyboard.type('44/49/61'); await page.keyboard.press('Enter')
    await expect.poll(() => power('待機功耗')).toEqual(['3.0 V:41,46.2,52.8', '3.3 V:43.5,-,-', '3.6 V:44,49,61'])
    for (let i = 0; i < 3; i++) { await page.locator('button', { hasText: '復原' }).first().click(); await page.waitForTimeout(400) }
    await expect.poll(async () => (await power('待機功耗')).length).toBe(2)
  } finally { await page.context().close() }
})

test('貼上：Excel 裡寫在一格的拆成每一段；分不清楚的不放，說出是哪一格', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試')
  try {
    await cell(page, '0-1').click(); await paste(page, '1/2/3\t4 ／ 5 ／ 6 mW\n7/8/\t9-9-9')
    await expect.poll(() => power('睡眠功耗')).toEqual(['3.0 V:1,2,3', '3.3 V:4,5,6', '3.6 V:3.6,4.2,5.3'])
    expect(await power('待機功耗')).toEqual(['3.0 V:7,8,-', '3.3 V:43.5,-,-'])
    await page.getByText('待機功耗・3.3 V分不出哪一段是哪一欄').waitFor()
    // 本來就一段一欄的，照原本的貼法。
    await cell(page, '0-1').click(); await paste(page, '3.1\t3.4\t3.9')
    await expect.poll(async () => (await power('睡眠功耗'))[0], { timeout: 5000 }).toBe('3.0 V:3.1,3.4,3.9')
  } finally { await page.context().close() }
})

test('正在重讀時改了一格：晚到的舊內容不能蓋掉剛寫好的', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試')
  try {
    await page.waitForLoadState('networkidle')
    // 同事改了別格，回到這個分頁時會重讀；那一次的回應先扣著，等自己改完才放。
    await page.evaluate(() => {
      const ask = window.fetch, w = window as typeof window & { late?: () => void; arrived?: boolean }
      window.fetch = async (...of) => {
        const answer = await ask(...of)
        if (!w.late && /\/wide$/.test(String(of[0]))) { await new Promise<void>((go) => { w.late = go }); setTimeout(() => { w.arrived = true }, 200) }
        return answer
      }
    })
    // 改之前還沒問過第一次的話，看不出有人改，所以改到它重讀為止。
    for (let n = 0; !await page.evaluate(() => 'late' in window); n++) {
      expect(n, '一直沒有重讀').toBeLessThan(20)
      await world.pool.query(`begin; select pg_stat_force_next_flush(); update 功耗測試 set 典型 = 46.3 where 項目 = '待機功耗' and 電壓 = '3.0 V'; commit`)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(300)
    }
    const was = (await power('睡眠功耗'))[0]!.split(':')[1]!.split(',')
    await cell(page, '0-1').click(); await paste(page, '1/2/3')
    await expect.poll(() => cell(page, '0-2').textContent()).toContain('2.0')
    await page.locator('.toast, [role=status]').filter({ hasText: '已貼上 3 格' }).first().waitFor()
    await page.waitForTimeout(300)
    await page.evaluate(() => (window as typeof window & { late: () => void }).late())
    await page.waitForFunction(() => 'arrived' in window)
    expect(await cell(page, '0-1').textContent()).toContain('1.0')
    // 馬上改回原本的，也要真的寫進去。
    await cell(page, '0-1').click(); await paste(page, was.join('\t'))
    await expect.poll(async () => (await power('睡眠功耗'))[0]).toBe(`3.0 V:${was.join(',')}`)
  } finally {
    await world.pool.query(`update 功耗測試 set 典型 = 46.2 where 項目 = '待機功耗' and 電壓 = '3.0 V'`)
    await page.context().close()
  }
})

test('同一格很快地連改兩次：剛讀回來、畫面還沒換上時改的，也存得進去', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試')
  try {
    const was = (await power('睡眠功耗'))[0]!.split(':')[1]!.split(',')
    // 寫完後讀回來的那一刻馬上再貼一次，比畫面換上新內容還早。
    await page.evaluate((text) => {
      const ask = window.fetch, w = window as typeof window & { again?: boolean }
      let written = false
      window.fetch = async (...of) => {
        const answer = await ask(...of), url = String(of[0])
        if (/wide\/changes$/.test(url)) written = true
        else if (written && !w.again && /\/wide$/.test(url)) {
          const body = await answer.json()
          answer.json = async () => {
            void (async () => {
              for (let i = 0; i < 50; i++) await null
              const d = new DataTransfer(); d.setData('text/plain', text)
              w.again = true
              document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
            })()
            return body
          }
        }
        return answer
      }
    }, was.join('\t'))
    await cell(page, '0-1').click(); await paste(page, '1/2/3')
    await page.waitForFunction(() => 'again' in window)
    await expect.poll(async () => (await power('睡眠功耗'))[0]).toBe(`3.0 V:${was.join(',')}`)
    expect(await page.getByText('剛被同事改過').count()).toBe(0)
  } finally { await page.context().close() }
})

test('人、日期、勾選寫在一起：過期的變色，沒填的寫出說法；看不到就不出現', { timeout: 40_000 }, async () => {
  const page = await open('專案進度')
  try {
    await shot(page, '不是數字')
    const row = await page.locator('tbody tr').nth(0).locator('td[data-part]').allTextContents()
    expect(row.slice(0, 6)).toEqual(['王小明', ' / 2027/01/05', '✓', ' 已收到', '林小姐', ' / 2026/12/24'])
    expect(row.slice(8, 10)).toEqual(['還沒指定', ' / 2027/01/15'])
    await cell(page, '1-5').click(); await paste(page, '林小姐/12/30')
    await expect.poll(async () => (await world.pool.query(`select 負責人 as n, to_char(日期, 'YYYY-MM-DD') as d from 專案進度 where 專案 = '天璣' and 階段 = '送樣'`)).rows).toEqual([{ n: '林小姐', d: '2026-12-30' }])
  } finally { await page.context().close() }
})

test('手機：點一格，在下面一次填好每一段，再到下一格', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試', true)
  try {
    await shot(page, '手機')
    await cell(page, '1-5').click()
    const panel = page.locator('.cell-panel')
    await panel.waitFor()
    await panel.getByLabel('典型').fill('48'); await panel.getByLabel('最大').fill('62')
    await panel.getByText('超過規格，規格上限 60.0 mW').waitFor()
    await shot(page, '手機填')
    await panel.getByText('下一格').click()
    await panel.getByRole('heading', { name: '待機功耗・3.6 V' }).waitFor()
    await panel.getByText('完成').click()
    await panel.waitFor({ state: 'detached' })
    // 設定的框在手機上也放得下。
    await page.getByText('怎麼排').click()
    await page.getByText('調整').click()
    await page.locator('dialog').getByText('先看一眼').waitFor()
    expect(await page.locator('dialog .set-parts').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await shot(page, '手機設定')
    await expect.poll(async () => (await power('待機功耗'))[1]).toBe('3.3 V:43.5,48,62')
  } finally { await page.context().close() }
})

test('下載時一段一欄，才能繼續算；印出來和畫面一樣寫在同一格', { timeout: 40_000 }, async () => {
  const page = await open('功耗測試')
  try {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByText('下載這張寬表').click()])
    const text = readFileSync(await file.path(), 'latin1')
    expect(file.suggestedFilename()).toContain('功耗測試 - 寬表')
    expect(text.length).toBeGreaterThan(1000)
    await page.getByText('提醒、下載').click()
    await page.getByText('列印', { exact: true }).click()
    if (await page.getByText('印出來').count()) await page.getByText('印出來').click()
    await page.locator('html[data-print]').waitFor({ state: 'attached' })
    const paper = page.locator('.wide-still td[data-joined]').first()
    expect((await paper.textContent())!.replaceAll(/\s+/g, ' ')).toBe('3.1 / 3.4 / 3.9 mW')
    await page.emulateMedia({ media: 'print' }); await shot(page, '印出來')
  } finally { await page.context().close() }
})

test('在「怎麼排」把並排的欄位寫在同一格，設標準與說法；拿掉以後改回並排', { timeout: 60_000 }, async () => {
  const { call } = world, table = async () => (await call('GET', '/tables')).tables.find((t: { name: string }) => t.name === '功耗測試')
  await call('PUT', '/tables/功耗測試/sets', { sets: [] }); await call('PUT', '/tables/功耗測試/marks', { marks: [] })
  const page = await world.open(browser, { home: true }), { rows: [d] } = await world.pool.query('select id::text from tabloom.databases')
  page.setDefaultTimeout(6000)
  await page.goto(`${world.origin}/#${[d.id, '功耗測試', views['功耗測試']!].map(encodeURIComponent).join('/')}`)
  try {
    await cell(page, '0-3').waitFor()
    expect(await page.locator('td[data-part]').count()).toBe(0)
    await page.getByText('怎麼排').click()
    await page.getByText('＋ 把幾欄寫在同一格').click()
    const box = page.locator('dialog', { hasText: '只是寫在一起' })
    await box.getByText('先看一眼').waitFor()
    await box.getByLabel('名稱').fill('功耗範圍')
    await box.getByText('＋ 設標準').nth(2).click()
    await box.getByText('和另一欄比').click()
    await box.getByLabel('和哪一欄比').selectOption('規格上限')
    await box.getByLabel('「最大」的標準怎麼稱呼').fill('超過規格')
    await page.waitForTimeout(200); await shot(page, '設定')
    await box.getByText('儲存').click()
    await page.locator('td[data-part]').first().waitFor()
    expect((await table()).sets[0]).toMatchObject({ name: '功耗範圍', parts: slash('最小', '典型', '最大') })
    expect((await table()).marks).toEqual([{ field: '最大', op: 'gt', than: { field: '規格上限' }, color: 7, row: false, says: '超過規格' }])
    await shot(page, '設定好了')
    await page.getByText('調整').click()
    await page.getByText('不再寫在同一格').click()
    await expect.poll(() => page.locator('td[data-part]').count()).toBe(0)
    expect((await table()).sets).toEqual([])
  } finally { await page.context().close() }
})
