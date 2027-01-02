import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { typeText } from './person.ts'
import { launch, newWorld, settings } from './world.ts'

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
    await page.getByText('✓ 已存好').waitFor()
    await expect.poll(now).toEqual(['全選後', '壞2', '壞3', '壞4', '壞5'])
    await cell('壞2').click(); await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowDown'); await write('按Shift後')
    await expect.poll(now).toEqual(['全選後', '按Shift後', '壞3', '壞4', '壞5'])
    await cell('壞3').hover(); await page.mouse.down(); await cell('壞5').hover(); await page.mouse.up(); await write('拖曳後')
    await expect.poll(now).toEqual(['全選後', '按Shift後', '拖曳後', '壞4', '壞5'])
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：停在別張表時同事加了欄位，從清單點過去就看得到`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '巡檢點', fields: [{ name: '地點', kind: 'text' }] })
    await world.call('POST', '/tables/巡檢點/rows', { values: { 地點: '一樓' } })
    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    if (phone) await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.locator('.grid tbody td, .card, .cards [data-id]').first().waitFor()
    await world.call('POST', '/tables/巡檢點/fields', { name: '負責班別', kind: 'text' })
    if (phone) await page.getByRole('button', { name: /^所有表格/ }).first().click()
    await page.locator('.sidebar').getByText('巡檢點', { exact: true }).click()
    if (phone) await page.getByText('一樓').first().click()
    await page.getByText('負責班別').first().waitFor()
  } finally { await world.close() }
})

test('手機：按「改看表格」後工具收起來，看得到好幾列；按選單外面只是關掉選單', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { phone: true }); page.setDefaultTimeout(6000)
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByRole('button', { name: '其他工具' }).click()
    await page.getByRole('button', { name: '改看表格' }).click()
    await expect.poll(async () => (await page.locator('.grid').boundingBox())?.height ?? 0).toBeGreaterThan(300)
    await page.getByRole('button', { name: '表格選項' }).click()
    const add = (await page.getByRole('button', { name: /新增一筆/ }).first().boundingBox())!
    await page.touchscreen.tap(add.x + add.width / 2, add.y + add.height / 2)
    await expect.poll(() => page.locator('.popover.menu').count()).toBe(0)
    await page.waitForTimeout(400)
    expect(await page.locator('.panel, dialog[open]').count()).toBe(0)
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：只能看的人也找得到「回看某一天的樣子」`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { as: 'view', phone }); page.setDefaultTimeout(6000)
    if (phone) await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    if (process.env['UX_SHOT']) await page.screenshot({ path: `/tmp/shotz/view-${phone}.png` })
    await page.getByText('回看某一天的樣子').click()
    await page.locator('dialog[open]').getByText(/那天|某一天/).first().waitFor()
  } finally { await world.close() }
})

test('自動新增不會預設加到同一張表；沒做成的原因看得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser); page.setDefaultTimeout(6000)
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click(); await page.getByText('自動通知、自動新增').click()
    const dialog = page.locator('dialog[open]')
    await dialog.locator('.field-choices').getByText('完成').click()
    await dialog.getByLabel(/^在另一張表新增一筆/).click()
    const which = dialog.getByLabel('新增到哪張表？')
    expect(await which.inputValue()).not.toBe('工作')
    expect(await which.locator('option').last().textContent()).toBe('工作（就是這張表）')
    await dialog.getByLabel(/^在另一張表新增一筆/).click()
    await dialog.getByLabel(/^通知其他系統/).click()
    await dialog.getByLabel('對方給的網址').fill('http://10.0.0.1/x')
    await page.setViewportSize({ width: 1200, height: 520 })
    await dialog.getByRole('button', { name: '開始自動做' }).click()
    const why = dialog.getByRole('alert')
    await why.waitFor()
    await expect.poll(async () => { const b = (await why.boundingBox())!; return b.y > 0 && b.y + b.height < 470 }).toBe(true)
  } finally { await world.close() }
})

test('直接在格子裡改狀態，上面每一種有幾筆跟著變；手機的卡片寫「✓ 已歸還」，提示不蓋住清單', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '借用', fields: [{ name: '品名', kind: 'text' }, { name: '狀態', kind: 'select', options: ['借出', '歸還'] }, { name: '是否已歸還', kind: 'checkbox' }] })
    for (const i of [1, 2, 3]) await world.call('POST', '/tables/借用/rows', { values: { 品名: `筆電 ${i}`, 狀態: i === 3 ? '歸還' : '借出', 是否已歸還: i === 3 } })
    const page = await world.open(browser); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('借用', { exact: true }).click()
    const pill = (name: string) => page.locator('.pills button', { hasText: name })
    await expect.poll(() => pill('借出').innerText()).toMatch(/2/)
    await page.locator('[data-cell="0-1"]').click(); await page.keyboard.press('Enter')
    await page.locator('.choices, .editor').getByText('歸還', { exact: true }).first().click()
    await expect.poll(() => pill('借出').innerText(), { timeout: 5000 }).toMatch(/1/)
    const phone = await world.open(browser, { phone: true }); phone.setDefaultTimeout(8000)
    await phone.locator('.sidebar').getByText('借用', { exact: true }).click()
    await phone.locator('.card', { hasText: '筆電 3' }).getByText('✓ 已歸還').waitFor()
    await phone.getByRole('button', { name: '新增一筆' }).click()
    await phone.locator('.record-field[data-field="品名"] input').fill('滑鼠')
    await phone.getByRole('button', { name: '新增', exact: true }).click()
    const toast = (await phone.locator('.toast').boundingBox())!, tools = (await phone.locator('.toolbar').boundingBox())!
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-toast.png` })
    expect(toast.y).toBeGreaterThanOrEqual(tools.y + tools.height)
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：打完名稱或編號沒點清單也會選好；挑不出來時不會存成空的；搜尋跟著畫面存起來`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${phone}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '設備台帳', fields: [{ name: '名稱', kind: 'text' }, { name: '設備編號', kind: 'text' }, { name: '地點', kind: 'text' }] })
  for (const [名稱, 設備編號, 地點] of [['數位電表', 'E-01', '二樓'], ['示波器', 'E-02', '二樓'], ['烤箱', 'E-04', '三樓']]) await world.call('POST', '/tables/設備台帳/rows', { values: { 名稱, 設備編號, 地點 } })
  await world.call('POST', '/tables', { name: '外借', fields: [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備台帳' }] })
  const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
  const open = async (name: string) => { if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click(); await page.locator('.sidebar').getByText(name, { exact: true }).click(); await page.getByRole('heading', { name }).waitFor() }
  try {
    await open('外借')
    const add = async (who: string, what: string) => {
      await page.getByRole('button', { name: /新增一筆/ }).first().click()
      await page.locator('.record-field[data-field="借用人"] input').fill(who)
      await page.locator('.record-field[data-field="設備"] input[role=combobox]').fill(what)
      await page.locator('.choices li').first().waitFor(); await page.waitForTimeout(500)
      await page.locator('.panel').getByRole('button', { name: '新增', exact: true }).click()
    }
    const saved = async () => (await world.call('POST', '/tables/外借/query', { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 50 })).rows.map((r: { labels: Record<string, string> }) => r.labels.設備)
    await add('甲', '數位電表')
    await expect.poll(saved, { timeout: 5000 }).toEqual(['數位電表'])
    // 存好後視窗自己關上，忙的時候會慢一點。
    await page.locator('.panel').waitFor({ state: 'detached' })
    await add('乙', 'e-04')
    await expect.poll(saved, { timeout: 5000 }).toEqual(['數位電表', '烤箱'])
    await page.locator('.panel').waitFor({ state: 'detached' })
    await add('丙', 'E-0')
    const box = page.locator('.record-field[data-field="設備"] input[role=combobox]')
    expect(await box.evaluate((e: HTMLInputElement) => [document.activeElement === e, e.value, e.validationMessage])).toEqual([true, 'E-0', '「E-0」還沒挑好：請從清單點一個，或把字刪掉'])
    await shot('1-還沒挑好')
    expect(await saved()).toHaveLength(2)

    await page.reload(); await open('設備台帳')
    await page.locator('.search input, input[type=search]').first().fill('二樓')
    await page.getByText('烤箱').first().waitFor({ state: 'detached' })
    const id = (await world.call('POST', '/tables/設備台帳/views', { kind: 'grid', name: '二樓的', config: { match: 'all', filters: [], sorts: [{ field: '名稱', desc: false }], hidden: [], search: '二樓' } })).id
    await page.goto(page.url().replace(/#.*/, '')); await page.reload(); await open('設備台帳')
    if (phone) await page.getByRole('button', { name: /^換個畫面/ }).click()
    await page.locator('.tabs').getByText('二樓的', { exact: true }).last().click()
    await expect.poll(() => page.locator('.search input, input[type=search]').first().inputValue()).toBe('二樓')
    await page.getByText('數位電表').first().waitFor()
    expect(await page.getByText('烤箱').count()).toBe(0)
    expect(id).toBeTruthy()
    await shot('2-搜尋')
  } finally { await world.close() }
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：從「更多」就能整張表不給某個人看；首頁直接填得到表單；字調成特大也不重疊`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${phone}-${n}.png` }) }
  await world.call('POST', '/tables', { name: '設備月報', fields: [{ name: '設備', kind: 'text' }, { name: '用了幾小時', kind: 'number' }] })
  for (const n of ['a', 'b']) await world.call('POST', '/tables/設備月報/rows', { values: { 設備: n } })
  const blank = { match: 'all', filters: [], sorts: [], hidden: [] }
  await world.call('POST', '/tables/設備月報/views', { name: '每月回報', kind: 'form', config: { ...blank, form: { intro: '', fields: ['設備', '用了幾小時'], required: [] } } })
  for (const name of ['二樓的量測儀器', '還沒修好的設備', '今年新買的']) await world.call('POST', '/tables/設備月報/views', { name, kind: 'grid', config: blank })
  const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
  const reader = await world.open(browser, { as: 'view' })
  const open = async (name: string) => { if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click(); await page.locator('.sidebar').getByText(name, { exact: true }).click(); await page.getByRole('heading', { name }).waitFor() }
  try {
    await reader.locator('.side-tables').getByText('設備月報', { exact: true }).waitFor()
    await open('設備月報')
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('誰看得到', { exact: true }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.getByRole('button', { name: '整張表' }).click()
    await dialog.getByRole('group', { name: /^reader/ }).getByRole('button', { name: '看不到' }).click()
    await shot('1-誰看得到')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('已經生效').waitFor()
    await reader.reload(); await reader.locator('.sidebar').getByText('客戶', { exact: true }).waitFor()
    expect(await reader.locator('.side-tables').getByText('設備月報', { exact: true }).count()).toBe(0)
    await dialog.getByRole('button', { name: '完成' }).click()

    const large = () => page.evaluate(() => document.documentElement.style.setProperty('--fs', '1.3'))
    await large()
    if (!phone) await page.setViewportSize({ width: 1200, height: 760 })
    await open('設備月報')
    if (phone) await page.getByRole('button', { name: /^換個畫面/ }).click()
    await page.locator('.tabs').getByText('二樓的量測儀器', { exact: true }).first().click(); await page.waitForTimeout(600)
    await shot('2-特大')
    const cross = await page.evaluate(() => {
      const box = (s: string) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect())
      return [...document.querySelectorAll('.tabs button:not([data-cut])')].filter((e) => e.checkVisibility()).filter((e) => { const a = e.getBoundingClientRect(); return box('.toolbar .search, .toolbar .primary, .steps .tool').some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) }).map((e) => e.textContent)
    })
    expect(cross).toEqual([])
    expect(await page.locator('.table-head h1').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)

    if (phone) await page.getByRole('button', { name: '首頁', exact: true }).click(); else await page.locator('.sidebar').getByText('首頁', { exact: true }).click()
    await page.locator('.home-forms').getByText('每月回報').scrollIntoViewIfNeeded(); await shot('3-首頁')
    await page.locator('.home-forms').getByText('每月回報').click()
    await page.getByLabel(/用了幾小時/).waitFor()
  } finally { await world.close() }
})

test('手機：日期加幾個月先猜好，剛加的欄位卡片上看得到，用完工具自己收起來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '校正清單', fields: [['編號', 'text'], ['名稱', 'text'], ['保管', 'text'], ['地點', 'text'], ['校正週期（月）', 'number'], ['上次校正', 'date']].map(([name, kind]) => ({ name, kind })) })
    for (let i = 0; i < 12; i++) await world.call('POST', '/tables/校正清單/rows', { values: { 編號: `T-${10 + i}`, 名稱: `量具 ${i}`, 保管: '林小安', 地點: '三樓', '校正週期（月）': '12', 上次校正: `2026-0${1 + i % 9}-05` } })
    const page = await world.open(browser, { home: true, phone: true }); page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '所有表格', exact: true }).click(); await page.locator('.sidebar').getByText('校正清單').click()
    const card = page.locator('.card').first(); await card.waitFor()
    await page.getByRole('button', { name: '其他工具' }).click()
    await page.locator('.toolbar').getByRole('button', { name: '＋ 新增欄位' }).click()
    await page.locator('dialog').getByLabel('名稱').fill('下次校正')
    await page.locator('dialog').getByLabel('類型').selectOption({ label: await page.locator('dialog').getByLabel('類型').locator('option', { hasText: /^自動計算/ }).first().innerText() })
    await page.locator('dialog').getByText('上次校正 ＋ 校正週期（月）').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-next.png` })
    await page.locator('dialog').getByRole('button', { name: '新增', exact: true }).click(); await page.locator('dialog').waitFor({ state: 'detached' })
    await card.getByText('下次校正').waitFor()
    await card.locator('.card-when').getByText('上次校正').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-card.png` })
    await page.locator('.toast').click({ position: { x: 20, y: 20 } }); await page.locator('.toast').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '其他工具' }).click(); await page.getByRole('button', { name: '收起工具' }).waitFor()
    await card.click(); await page.locator('.record-field').first().waitFor()
    await page.getByRole('button', { name: '關閉' }).first().click()
    await page.getByRole('button', { name: '其他工具' }).waitFor()
  } finally { await world.close() }
})

test('篩選開著也看得到整個選單；時間軸從「到哪天結束」就能加結束日，拉右邊會變長；一次改很多筆後離開選取', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '部門工作', fields: [{ name: '名稱', kind: 'text' }, { name: '分類', kind: 'text' }, { name: '開始日', kind: 'date' }] })
    for (const [i, 名稱] of ['設備盤點', '交月報', '繳停車費'].entries()) await world.call('POST', '/tables/部門工作/rows', { values: { 名稱, 分類: '行政', 開始日: `2026-12-${29 + i}` } })
    const phone = await world.open(browser, { home: true, phone: true }); phone.setDefaultTimeout(8000)
    await phone.getByRole('button', { name: '所有表格', exact: true }).click(); await phone.locator('.sidebar').getByText('部門工作').click()
    await phone.getByRole('button', { name: '選取' }).click(); await phone.getByText(/全選這 3 筆/).click()
    await phone.getByRole('button', { name: /一起修改/ }).last().click()
    const dialog = phone.locator('dialog')
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-bulk.png` })
    await dialog.getByRole('button', { name: '分類' }).click()
    await dialog.locator('input:not([type=checkbox])').last().fill('總務'); await dialog.getByRole('button', { name: /3 筆/ }).last().click()
    await phone.getByText(/已改好 3 筆/).waitFor()
    if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-bulk2.png` })
    await phone.getByRole('button', { name: '選取' }).waitFor()
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('部門工作').click()
    await page.getByRole('button', { name: '篩選' }).click(); await page.locator('.toolbar .popover').getByRole('button', { name: '分類' }).click()
    await page.locator('.toolbar .steps').getByRole('button', { name: /下載/ }).click()
    const menu = page.locator('.toolbar .popover.menu'); await menu.waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-menu.png`, scale: 'css' })
    // 第一項要真的按得到。
    expect(await menu.evaluate((e) => { const r = e.querySelector('button')!.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })).toBe(true)
    await page.keyboard.press('Escape')
    const { id } = await world.call('POST', '/tables/部門工作/views', { kind: 'timeline', name: '時程', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始日' } })
    await page.reload(); await page.locator('.sidebar').getByText('部門工作').click(); void id
    await page.locator('.views').getByText('時程').click()
    await settings(page); await page.getByLabel('到哪天結束').selectOption({ label: '＋ 加上「結束日」，畫成好幾天' })
    await expect.poll(() => page.getByLabel('到哪天結束').inputValue()).toBe('結束日')
    await page.keyboard.press('Escape')
    const bar = page.locator('.time-bar').first(), box = (await bar.boundingBox())!
    // 一天的橫條很窄，按在右緣裡面一點點也算拉長，不是搬走。
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width + 60, box.y + box.height / 2, { steps: 8 }); await page.mouse.up()
    const first = async () => (await world.pool.query(`select "開始日"::text as a, "結束日"::text as b from public."部門工作" where "名稱" = '設備盤點'`)).rows[0]
    await expect.poll(async () => (await first()).b).not.toBeNull()
    expect((await first()).a).toBe('2026-12-29')
  } finally { await world.close() }
})

test('手機：長清單的建議在最後、最後一張表看得完、找不到時字不重疊；改開始日可以一起移完成日；按錯 Esc 不會整個關掉', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '裝修工程', fields: [{ name: '項目', kind: 'text' }, { name: '類別', kind: 'text' }, { name: '開始日', kind: 'date' }, { name: '完成日', kind: 'date' }] })
    for (let i = 0; i < 12; i++) await world.call('POST', '/tables/裝修工程/rows', { values: { 項目: `工項 ${i}`, 類別: i % 2 ? '水電' : '木作', 開始日: '2027-01-11', 完成日: '2027-01-13' } })
    const page = await world.open(browser, { home: true, phone: true }); page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '所有表格', exact: true }).click()
    const add = page.locator('.sidebar').getByRole('button', { name: '＋ 新增表格' }), foot = page.locator('.side-foot')
    await add.scrollIntoViewIfNeeded()
    expect((await add.boundingBox())!.y + (await add.boundingBox())!.height).toBeLessThanOrEqual((await foot.boundingBox())!.y + 1)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-side.png` })
    await page.locator('.sidebar').getByText('裝修工程').click()
    // 建議在清單最後，不插在資料中間。
    await page.locator('.card').first().waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-gains.png` })
    await page.locator('.cards .gains').scrollIntoViewIfNeeded()
    expect((await page.locator('.cards .gains').boundingBox())!.y).toBeGreaterThan((await page.locator('.card').last().boundingBox())!.y)
    await page.locator('.card').first().click()
    await page.locator('.record-field[data-field="開始日"] input').first().fill('2027/1/13'); await page.keyboard.press('Tab')
    await page.getByRole('button', { name: '「完成日」也延後 2 天，到 2027/01/15' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-shift.png` })
    await page.getByRole('button', { name: '儲存' }).click()
    await expect.poll(async () => (await world.pool.query(`select "完成日"::text as d from public."裝修工程" where "項目" = '工項 0'`)).rows[0].d).toBe('2027-01-15')
    await page.getByLabel('搜尋這張表').fill('沒有這種')
    await page.getByText('沒有找到「沒有這種」').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-none.png` })
    expect(await page.locator('.cards').getByRole('button', { name: '＋ 新增欄位' }).count()).toBe(0)
    const wide = await world.open(browser, { home: true }); wide.setDefaultTimeout(8000)
    await wide.locator('.sidebar').getByRole('button', { name: '＋ 新增表格' }).click(); await wide.getByText('從空白開始').click()
    await wide.locator('dialog input').first().fill('打了很多字'); await wide.keyboard.press('Escape')
    await wide.getByText('再按一次 Esc 就關掉').waitFor(); expect(await wide.locator('dialog input').first().inputValue()).toBe('打了很多字')
    await wide.keyboard.press('Escape'); await wide.locator('dialog').waitFor({ state: 'detached' })
  } finally { await world.close() }
})

test('手機改一筆：開始改了以後，下面的內容不往上跳；剛邀請的同事，人員欄位馬上挑得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '值日表', fields: [{ name: '名稱', kind: 'text' }, { name: '說明', kind: 'longtext' }, { name: '地點', kind: 'text' }, { name: '負責人', kind: 'person' }] })
    await world.call('POST', '/tables/值日表/rows', { values: { 名稱: '茶水間' } })
    const phone = await world.open(browser, { home: true, phone: true }); phone.setDefaultTimeout(8000)
    await phone.goto(`${phone.url().split('#')[0]}`); await phone.getByRole('button', { name: '所有表格', exact: true }).click(); await phone.locator('.sidebar').getByText('值日表').click()
    await phone.locator('.card').first().click()
    const last = phone.locator('.record-field[data-field="負責人"] input').first(), below = phone.getByText('誰改過這筆資料、改回原本的內容')
    await below.scrollIntoViewIfNeeded(); await below.evaluate((e) => { let p = e.parentElement; while (p) { p.scrollTop = p.scrollHeight; p = p.parentElement } })
    const before = (await last.boundingBox())!.y
    await phone.locator('.record-field[data-field="地點"] input').first().evaluate((e: HTMLInputElement) => { e.focus({ preventScroll: true }); document.execCommand('insertText', false, '三樓') })
    await phone.getByRole('button', { name: '儲存' }).waitFor(); await phone.waitForTimeout(200)
    expect(Math.abs((await last.boundingBox())!.y - before)).toBeLessThan(2)

    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('值日表').click(); await page.getByRole('grid').waitFor()
    await page.getByRole('button', { name: /邀請同事、設定權限/ }).click()
    await world.call('POST', '/members', { email: 'new.mate@example.com', access: 'edit' })
    await page.keyboard.press('Escape'); await page.locator('dialog').waitFor({ state: 'detached' })
    await page.locator('td[data-kind=person]').first().dblclick()
    await page.locator('.choices').getByText('new.mate@example.com').waitFor()
  } finally { await world.close() }
})

test('手機：搜尋框貼一串編號能直接拿去核對；整張表也能只給一位同事看其中幾筆；一選單就看得到這張表找誰', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '設備清單', fields: [{ name: '編號', kind: 'text' }, { name: '部門', kind: 'text' }] })
    for (const [i, 部門] of ['業務部', '製造部', '業務部'].entries()) await world.call('POST', '/tables/設備清單/rows', { values: { 編號: `E-0${i + 1}`, 部門 } })
    await world.call('POST', '/members', { email: 'reader@example.com', access: 'view' })
    const open = async (email?: string) => {
      const p = await world.open(browser, { home: true, phone: true, ...(email && { email }) }); p.setDefaultTimeout(8000)
      await p.getByRole('button', { name: '所有表格', exact: true }).click(); await p.locator('.sidebar').getByText('設備清單').click(); await p.locator('.card').first().waitFor()
      return p
    }
    const phone = await open(), pic = async (n: string) => { if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
    const search = phone.getByRole('button', { name: '搜尋', exact: true })
    if (await search.count()) await search.first().click()
    await phone.getByRole('searchbox').first().fill('E-01 E-03 E-09')
    await phone.getByRole('button', { name: /核對這 3 個/ }).click()
    await phone.getByText("標記 3 筆").waitFor()
    await phone.reload(); await phone.locator('.card').first().waitFor()
    await pic('表'); await phone.getByRole('button', { name: '表格選項' }).click(); await pic('更多')
    await phone.getByRole('button', { name: /誰看得到/ }).first().click()
    const whole = phone.locator('dialog').getByRole('button', { name: '整張表' }); if (await whole.count()) await whole.click()
    await phone.getByRole('button', { name: /reader@example.com 只看其中幾筆/ }).waitFor(); await pic('整張表')
    await phone.getByRole('button', { name: /reader@example.com 只看其中幾筆/ }).click()
    await phone.waitForTimeout(500); await pic('幾筆'); await phone.locator('dialog').getByRole('button', { name: '部門' }).first().click()
    await phone.waitForTimeout(400); await pic('部門')
    await phone.locator('dialog input:not([type=checkbox])').last().fill('業務部'); await phone.getByText(/看得到 2 筆/).waitFor()
    await phone.getByRole('button', { name: '儲存' }).click(); await phone.getByText('只看其中幾筆（更改）').waitFor()
  } finally { await world.close() }
})

test('連結上的表看不到了：說清楚並回到首頁，不默默打開別張表', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    const base = await page.evaluate(() => location.hash.split('/')[0]!.replace('#', '') || '1')
    await page.evaluate((to) => { location.hash = to }, `${base}/${encodeURIComponent('薪資表')}`)
    await page.getByText('找不到「薪資表」').waitFor(); await page.locator('.home').first().waitFor()
    expect(await page.evaluate(() => decodeURIComponent(location.hash))).not.toContain('薪資表')
  } finally { await world.close() }
})

test('手機：從一筆資料就能改算法；改選項的名字會先說資料一起改，也找得到顏色；更多裡有合起來看', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '採購單', fields: [{ name: '品名', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '單價', kind: 'number' }, { name: '狀態', kind: 'select', options: ['已完成', '報廢'] }] })
    await world.call('PUT', '/tables/採購單/formulas', { name: '小計', formula: { first: '數量', steps: [{ op: '*', field: '單價' }] } })
    await world.call('POST', '/tables/採購單/rows', { values: { 品名: '碳粉', 數量: 2, 單價: 100, 狀態: '報廢' } })
    const phone = await world.open(browser, { home: true, phone: true }); phone.setDefaultTimeout(8000)
    const pic = async (n: string) => { if (process.env.SHOT) await phone.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
    await phone.getByRole('button', { name: '所有表格', exact: true }).click(); await phone.locator('.sidebar').getByText('採購單').click()
    await phone.locator('.card').first().click()
    await pic('一筆')
    await phone.getByRole('button', { name: /自動計算：/ }).click(); await phone.locator('dialog').getByText('編輯欄位').waitFor(); await pic('算法')
    await phone.keyboard.press('Escape'); await phone.locator('dialog').waitFor({ state: 'detached' })
    const panel = phone.locator('.panel'); if (await panel.count()) await phone.keyboard.press('Escape')
    await phone.getByRole('button', { name: '表格選項' }).click(); await phone.getByText('修改或刪除欄位').click()
    await phone.getByRole('button', { name: '修改「狀態」' }).click()
    await phone.getByLabel('選項 2', { exact: true }).fill('淘汰'); await phone.getByText('已經填「報廢」的，會一起改成「淘汰」').waitFor(); await pic('選項')
    await phone.getByLabel('選項 2', { exact: true }).fill('報廢'); await phone.getByRole('button', { name: '改選項的顏色…' }).click(); await phone.getByText('「狀態」標籤的顏色').waitFor()
  } finally { await world.close() }
})

test('手機剛打開、表格還沒讀到時按「所有表格」的地方，讀到後還是同一個按鈕', { timeout: 60_000 }, async () => {
  const world = await newWorld({ demo: false })
  try {
    for (const name of ['設備', '會議室', '預約']) await world.call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }] })
    const page = await world.open(browser, { home: true, phone: true }), list = page.getByRole('button', { name: '所有表格' })
    let go!: () => void
    const wait = new Promise<void>((done) => { go = done })
    await page.route(/\/api\/databases\/\d+\/tables$/, async (route) => { await wait; await route.continue() })
    await page.reload(); await list.waitFor()
    const early = (await list.boundingBox())!
    go(); await page.locator('.home').waitFor()
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.textContent, [early.x + early.width / 2, early.y + early.height / 2])).toBe('所有表格')
  } finally { await world.close() }
})

test.each([100, 130])('手機：表名再長、字調到百分之 %s，上面的表名都看得完整，也不會蓋到別的', { timeout: 60_000 }, async (size) => {
  const world = await newWorld({ demo: false })
  try {
    const names = ['設備', '範本-設備清單', '範本-會議室預約', '範本-每月預算的每一格', '二樓實驗室量測儀器校驗紀錄總表']
    for (const name of names) await world.call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }] })
    const page = await world.open(browser, { home: true, phone: true }); page.setDefaultTimeout(8000)
    await world.pool.query(`update tabloom.users set display = display || $1::jsonb`, [JSON.stringify({ size })])
    // 下面那一排等表格讀到才多出首頁與最近的表，「所有表格」會移位；太早按會按到別的。
    await page.reload(); await page.locator('.home').waitFor()
    for (const name of names) {
      await page.getByRole('button', { name: '所有表格' }).tap()
      await page.locator('.sidebar').getByText(name, { exact: true }).first().tap()
      const title = page.locator('.title h1').filter({ hasText: name }); await title.waitFor()
      const at = await title.evaluate((e) => {
        const text = e.querySelector('.ellipsis') ?? e, box = e.getBoundingClientRect(), bar = document.querySelector('.toolbar')!.getBoundingClientRect()
        return { cut: text.scrollWidth - text.clientWidth > 1 || text.scrollHeight - text.clientHeight > 4, top: box.top, over: box.bottom - bar.top, next: [...e.closest('.title')!.children].filter((c) => !c.contains(e)).some((c) => { const b = c.getBoundingClientRect(); return b.width > 0 && b.left < box.right - 1 }) }
      })
      expect({ name, ...at, top: at.top >= 0, over: at.over <= 2 }).toEqual({ name, cut: false, top: true, over: true, next: false })
    }
  } finally { await world.close() }
})
