import type { Browser, Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig } from '../shared/types.ts'
import { fingerDrag } from './person.ts'
import { launch, newWorld, view, settings } from './world.ts'

// 圖上哪些能改、哪些只能看，以及建議加上的欄位。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const middle = async (l: Locator): Promise<[number, number]> => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] }
const zone = { check: false, timeZone: 'Asia/Taipei' }
type World = Awaited<ReturnType<typeof newWorld>>
const shot = async (page: Awaited<ReturnType<World['open']>>, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
/** 電腦上收在最下面那一排，按別的地方就收起來；要看時再打開。 */
const unfold = async (page: Awaited<ReturnType<World['open']>>) => { const b = page.getByRole('group', { name: '哪些能改' }).getByRole('button', { name: /^哪些能改/ }); if (await b.getAttribute('aria-expanded') !== 'true') await b.click() }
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
    // 平常收著，也說得出還能加幾欄；打開後列在上方，不蓋住圖的工具。
    await marks.getByRole('button', { name: '哪些能改，還能加 3 欄' }).click()
    await marks.locator('[data-how=drag]').waitFor()
    await shot(page, 'timeline-before')
    expect((await set('drag')).join()).toContain('開始日')
    expect((await set('open')).join()).toContain('工作')
    // 沒有結束日、負責人、狀態，都說得出來。
    const more = marks.getByRole('group', { name: '建議加上' })
    expect(await more.locator('.need').count()).toBe(3)
    await more.getByRole('button', { name: /^加上結束日/ }).click()
    await settings(page); await expect.poll(() => page.getByLabel('到哪天結束').inputValue()).toBe('結束日')
    await page.keyboard.press('Escape'); await unfold(page); await more.getByRole('button', { name: /^加上狀態/ }).click(); await settings(page)
    await expect.poll(() => page.locator('label', { hasText: /^顏色/ }).locator('select').inputValue()).toBe('狀態')
    await page.keyboard.press('Escape'); await unfold(page); await more.getByRole('button', { name: /^加上負責人/ }).click()
    await more.waitFor({ state: 'detached' })
    await expect.poll(async () => (await set('drag')).length).toBe(2)
    expect((await set('open')).join()).toMatch(/負責人/)
    const { rows } = await world.pool.query(`select column_name as n from information_schema.columns where table_name = '工程'`)
    expect(rows.map((r) => r.n)).toEqual(expect.arrayContaining(['結束日', '負責人', '狀態']))
    await shot(page, 'timeline-after')
    // 收起來以後，重新打開還是收著。
    await page.keyboard.press('Escape')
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
    await unfold(page)
    // 十月與十二月各一筆，拖得動；十一月是兩筆加起來的，沒有握把。
    await expect.poll(() => page.locator('.pull-grip').count()).toBe(2)
    expect(await set('drag')).toContain('數量')
    await page.getByText('沒有握把的是好幾筆加起來的').waitFor()
    await shot(page, 'chart-edit')
    await go(page, '採購', '各部門總價'); await unfold(page)
    await expect.poll(() => set('fixed')).toContain('總價')
    await shot(page, 'chart-fixed')
    await go(page, '採購', '進度'); await unfold(page)
    await expect.poll(() => set('drag')).toContain('狀態')
    expect(await set('fixed')).toContain('總價')
    await shot(page, 'kanban')
    await go(page, '採購', '採購日曆'); await unfold(page)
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
    expect(await marks.isVisible()).toBe(false)
    await page.getByRole('button', { name: '其他工具' }).click()
    expect(await marks.locator('.need').count()).toBe(0)
    await marks.getByRole('button', { name: '哪些能改' }).click()
    // 按了要一直看得到，不能閃一下就跟著工具收起來。
    await page.waitForTimeout(400)
    expect(await marks.locator('[data-how=drag] .need').first().isVisible()).toBe(true)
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

test('手機的圖表：「改資料」就在圖的上方；按住長條可以拖，直接滑是捲動', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/import', { ...zone, name: '採購', fields: ['品項', '日期', '部門', '數量'], kinds: ['text', 'date', 'select', 'number'],
    rows: [['筆電', '2026-10-05', '資訊', '40'], ['螢幕', '2026-11-05', '資訊', '20'], ['椅子', '2026-11-08', '總務', '20'], ['碎紙機', '2026-12-08', '法務', '20']] })
  const add = (name: string, by: string, shape: string) => world.call('POST', '/tables/採購/views', { kind: 'chart', name, config: { ...emptyConfig(), by, chart: { shape, every: 'month', total: { op: 'sum', field: '數量' } } } })
  await add('直的', '日期', 'column'); await add('橫的', '日期', 'bar'); await add('線', '日期', 'line'); await add('圓的', '部門', 'pie')
  const amount = async (item: string) => Number((await world.pool.query('select "數量" as n from public."採購" where "品項" = $1', [item])).rows[0].n)
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  const marks = page.getByRole('group', { name: '哪些能改' }), edit = marks.getByRole('button', { name: '改資料', exact: true })
  // 換到別張圖時，有時還在改。
  const editing = async () => { await page.waitForTimeout(500); if (await edit.count()) await edit.click() }
  const bar = (n: number) => page.locator('.chart [data-pull] g[role=button]').nth(n).locator('.fill')
  try {
    await page.getByText('採購', { exact: true }).first().click()
    await view(page, '直的')
    // 說明寫「按改資料」，按鈕不必先打開「調整」就看得到。
    await marks.getByRole('button', { name: '哪些能改' }).click()
    await marks.getByText('按「改資料」就能改').waitFor()
    expect(await edit.count()).toBe(1)
    await shot(page, 'phone-chart')
    // 還沒按「改資料」，按住也拖不動。
    const still = await middle(page.locator('.chart .fill').first())
    await fingerDrag(page, still, [still[0], still[1] - 40])
    expect(await amount('筆電')).toBe(40)
    if (await page.getByRole('button', { name: '關閉' }).count()) await page.getByRole('button', { name: '關閉' }).click()
    await edit.click()
    await marks.getByText('按住，再拖長條改').waitFor()
    await page.getByText('按住長條再上下拖').waitFor()
    await bar(0).scrollIntoViewIfNeeded()
    await shot(page, 'phone-chart-edit')
    // 手指直接往上滑是捲動，數字不變。
    // 往下捲時上面的工具會先收起來，所以看長條有沒有跟著手指往上，不看捲動的數字。
    const a = await middle(bar(0))
    await fingerDrag(page, a, [a[0], a[1] - 90], { hold: 0 })
    await page.waitForTimeout(400)
    expect((await middle(bar(0)))[1]).toBeLessThan(a[1] - 40)
    expect(await page.locator('.held').count()).toBe(0)
    expect(await amount('筆電')).toBe(40)
    // 按住再放開，什麼都沒改；從長條的中間開始拖，也不會先跳到手指的位置。
    const b = await middle(bar(0))
    await fingerDrag(page, b, b)
    await page.waitForTimeout(200)
    expect(await amount('筆電')).toBe(40)
    await fingerDrag(page, b, [b[0], b[1] - 30], { before: async () => {
      await page.locator('.held', { hasText: '2026/10' }).waitFor()
      await shot(page, 'phone-chart-held')
    } })
    await page.getByText(/已把「2026\/10」的「數量」改成/).waitFor()
    const up = await amount('筆電')
    expect(up).toBeGreaterThan(40); expect(up).toBeLessThan(60)
    // 好幾筆加起來的拖不動。
    const c = await middle(bar(1))
    await fingerDrag(page, c, [c[0], c[1] - 30])
    expect(await page.locator('.held').count()).toBe(0)
    expect([await amount('螢幕'), await amount('椅子')]).toEqual([20, 20])
    if (await page.getByRole('button', { name: '關閉' }).count()) await page.getByRole('button', { name: '關閉' }).click()
    // 點一下照樣打開來打數字；拖到底是 0。
    await bar(2).tap()
    await page.getByRole('button', { name: '關閉' }).click()
    const d = await middle(bar(2))
    await fingerDrag(page, d, [d[0], d[1] + 150])
    await expect.poll(() => amount('碎紙機')).toBe(0)
    for (const [name, words, n, move] of [['橫的', '按住長條再左右拖', 0, [-40, 0]], ['線', '按住圓點再上下拖', 0, [0, 40]]] as const) {
      const before = await amount('筆電')
      await view(page, name)
      await editing()
      await shot(page, `phone-${name}0`)
      await page.getByText(words).waitFor()
      await bar(n).scrollIntoViewIfNeeded()
      const from = await middle(bar(n))
      await fingerDrag(page, from, [from[0] + move[0], from[1] + move[1]], { before: () => shot(page, `phone-${name}`) })
      await expect.poll(() => amount('筆電')).toBeLessThan(before)
      await page.waitForTimeout(300)
    }
    // 圓餅拖不動，就不寫能拖。
    await view(page, '圓的')
    await editing()
    await shot(page, 'phone-pie')
    await page.getByText('點一塊，在旁邊改那幾筆').waitFor()
    expect(await marks.locator('[data-how=drag]').count() + await page.locator('.pull-grip').count()).toBe(0)
  } finally { await page.context().close(); await world.close() }
})
