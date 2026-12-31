import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld, settings } from './world.ts'

/** 上面的說明很多、畫面又矮時，圖還是看得到。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('筆電與手機上，甘特圖不會被上面的說明擠到看不見', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.setViewportSize({ width: 1366, height: 650 })
    await page.locator('.sidebar').getByText('範本-專案工作', { exact: true }).click()
    // 圖上面的工具只有一排，現在的設定寫在按鈕上。
    const tops = await page.locator('.toolbar .shapes, .layout-set > .tool, .toolbar > .anchor > .tool').evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2) }))
    expect(tops.length).toBeGreaterThan(3); expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(6)
    expect(await page.getByRole('button', { name: /^設定/ }).innerText()).toMatch(/開始日到截止日.*狀態/)
    await settings(page); await page.getByLabel('每一列').selectOption({ label: '同一個「負責人」的事' })
    const box = page.locator('.time-box')
    await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(200)
    await page.locator('.timeline').evaluate((e) => { e.scrollTop = e.scrollHeight })
    await page.locator('.time-box').getByText('上線前測試').first().waitFor()
    expect((await box.boundingBox())!.y).toBeLessThan(420)

    const phone = await world.open(browser, { phone: true, home: true }); phone.setDefaultTimeout(8000)
    await phone.getByRole('button', { name: '所有表格', exact: true }).click()
    await phone.locator('.sidebar').getByText('範本-專案工作', { exact: true }).click()
    // 第一眼就看得到幾條，不必先往下捲。
    await expect.poll(async () => (await phone.locator('.time-box').boundingBox())!.y).toBeLessThan(530)
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-phone.png`, scale: 'css' })
  } finally { await world.close() }
})

test('電腦上打開甘特圖第一眼就看得到長條：有時間重疊、先後衝突時也一樣', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    // 前一件拉長到後一件開始之後，就有一件先後衝突。
    const { rowCount } = await world.pool.query(`update public."範本-專案工作" set 截止日 = '2027-01-20' where 工作內容 = '套用到每一頁'`)
    expect(rowCount).toBe(1)
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    /** 不捲動，真的看得到幾條。 */
    const seen = () => page.locator('.time-bar button').evaluateAll((all) => all.filter((e) => { const b = e.getBoundingClientRect(), top = document.elementFromPoint(b.left + Math.min(5, b.width / 2), b.top + b.height / 2); return !!top && e.parentElement!.contains(top) }).length)
    for (const [width, height] of [[1366, 650], [1200, 760]] as const) for (const lane of [false, true]) {
      await page.setViewportSize({ width, height }); await page.goto(world.origin); await page.reload()
      await page.locator('.sidebar').getByText('範本-專案工作', { exact: true }).click()
      if (lane) { await settings(page); await page.getByLabel('每一列').selectOption({ label: '同一個「負責人」的事' }); await settings(page); await page.keyboard.press('Escape') }
      await page.getByText(/^有 \d+ 件在前面做完之前就開始$/).waitFor()
      await expect.poll(seen, { message: `${width}×${height}${lane ? '，每一列一個負責人' : ''}` }).toBeGreaterThanOrEqual(3)
    }
    // 要留意的按了才列出來，還是找得到。
    await page.getByText(/^有 \d+ 處時間重疊$/).click()
    await page.locator('.clashes li').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gantt.png`, scale: 'css' })
  } finally { await world.close() }
})

test('手機回看某一天的整張表：金額與日期不斷成兩行，一個畫面看得到好幾筆', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '採購案', fields: [{ name: '名稱', kind: 'text' }, { name: '廠商', kind: 'text' }, { name: '狀態', kind: 'select', options: ['進行中', '規劃中'] }, { name: '預算', kind: 'number' }, { name: '截止日', kind: 'date' }, { name: '說明', kind: 'longtext' }] })
    await world.call('PUT', '/tables/採購案/fields/預算/look', { prefix: 'NT$' }); await world.call('PUT', '/tables/採購案/fields/截止日/look', { style: 'roc' })
    for (const n of [1, 2, 3, 4]) await world.call('POST', '/tables/採購案/rows', { values: { 名稱: `第 ${n} 期看板`, 廠商: '山海精機', 狀態: '進行中', 預算: 480000, 截止日: '2027-03-31', 說明: '先完成首頁和清單，其他的等廠商報價後再決定要不要一起做' } })
    await world.pool.query(`update tabloom.history set at = at - interval '7 days'`)
    const page = await world.open(browser, { phone: true, home: true }); page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('採購案', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click(); await page.getByText('回看某一天的樣子').click()
    await page.getByRole('button', { name: /^那天的整張表/ }).click()
    const cells = page.locator('.past-scroll tbody td:is([data-kind=number], [data-kind=date])')
    await cells.first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-past.png`, scale: 'css' })
    expect(await cells.evaluateAll((all) => all.map((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size }))).toEqual(Array(8).fill(1))
    const rows = await page.locator('.past-scroll tbody tr').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))
    expect(Math.max(...rows)).toBeLessThan(110)
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：匯入新版的檔案時，「會變成兩份」與「更新原有的資料」馬上看得到`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '設備清單', fields: ['編號', '名稱', '類別', '保管人', '放在哪裡'].map((name) => ({ name, kind: 'text' })) })
    for (const n of [1, 2, 3]) await world.call('POST', '/tables/設備清單/rows', { values: { 編號: `E-00${n}`, 名稱: '投影機', 類別: '會議' } })
    const page = await world.open(browser, { home: true, phone }); page.setDefaultTimeout(8000)
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('設備清單').click()
    await page.getByText('更多 ⋯').first().click()
    await page.getByText('匯入 Excel 或 CSV').click()
    await page.locator('dialog input[type=file]').setInputFiles({ name: '設備清單 新版.csv', mimeType: 'text/csv', buffer: Buffer.from('編號,名稱,類別,保管人,放在哪裡\nE-001,投影機,會議,林,3F\nE-002,示波器,量測,王,3F\nE-003,筆電,電腦,林,2F\nE-030,麥克風,會議,王,1F\n') })
    await page.getByRole('button', { name: '檢查', exact: true }).click()
    const update = page.getByRole('button', { name: '更新原有的資料' })
    await update.waitFor()
    // 真的看得到：那一點上面沒有蓋著別的東西。
    const shown = (text: string) => page.getByText(text).evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + 20, b.y + 8)) })
    await expect.poll(() => shown('檔案裡有 3 筆的「編號」已經在表格裡')).toBe(true)
    expect(await shown('更新原有的資料')).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-import-${phone}.png`, scale: 'css' })
    await update.click()
    await page.getByRole('button', { name: /^更新表格/ }).click()
    await expect.poll(async () => (await world.pool.query('select count(*)::int n from "設備清單"').catch(() => world.pool.query('select count(*)::int n from demo."設備清單"'))).rows[0].n).toBe(4)
  } finally { await world.close() }
})

test('日曆上跨週的事每一週都在同一行，接續的寫著 ↳', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '檔期', fields: ['活動', '開始', '結束'], kinds: ['text', 'date', 'date'], rows: [['甲', '2027-03-01', '2027-03-09'], ['乙', '2027-03-03', '2027-03-24'], ['丙', '2027-03-15', '2027-03-16']] })
    await world.call('POST', '/tables/檔期/views', { kind: 'calendar', name: '月曆', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始', timeline: { end: '結束' } } })
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('檔期', { exact: true }).click(); await page.locator('.views').getByText('月曆').click()
    // 這個月沒有事，會自己翻到有事的那個月。
    await page.locator('.span[title^="乙"]').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-weeks.png` })
    const at = (day: string) => page.locator(`[data-day="${day}"] .span[title^="乙"]`).evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('li')!.getBoundingClientRect().top))
    const tops = [await at('2027-03-03'), await at('2027-03-08'), await at('2027-03-15'), await at('2027-03-22')]
    expect(new Set(tops).size).toBe(1)
    expect(await page.locator('[data-day="2027-03-14"] .span[title^="乙"]').innerText()).toBe('↳ 乙')
    // 空出來的那一行，新的事會補上。
    const other = await page.locator('[data-day="2027-03-15"] .span[title^="丙"]').evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('li')!.getBoundingClientRect().top))
    expect(other).toBeLessThan(tops[0]!)
  } finally { await world.close() }
})
