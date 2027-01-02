import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 一次勾很多筆：拖過去、Shift＋點、鍵盤，手機長按再滑；不影響格子上的框選。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

const shot = async (p: Page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${n}.png` }) }
const picked = (p: Page) => p.locator('.grid tbody .rownum input').evaluateAll((all) => all.flatMap((e, i) => ((e as HTMLInputElement).checked ? [i] : [])))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
/** 編號那一欄的中間偏右，不在勾選框上。 */
const lead = async (p: Page, r: number, dx = 34) => { const b = (await p.locator('.grid tbody tr[data-id] .rownum').nth(r).boundingBox())!; return [b.x + dx, b.y + b.height / 2] as const }
const drag = async (p: Page, from: number, ...to: number[]) => {
  await p.mouse.move(...await lead(p, from)); await p.mouse.down()
  for (const r of to) await p.mouse.move(...await lead(p, r), { steps: 4 })
}
/** 一張有 count 筆的表。 */
const people = async (world: Awaited<ReturnType<typeof newWorld>>, count: number) => {
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '名單', fields: ['姓名', '部門', '人數'], kinds: ['text', 'text', 'number'], rows: Array.from({ length: count }, (_, i) => [`同事${i + 1}`, ['業務', '研發', '行政'][i % 3], String(i + 1)]) })
}
const url = (origin: string) => `${origin}/#1/${encodeURIComponent('名單')}`

test('按住最左邊一路勾，往回拖會退回來，從勾好的開始是取消；Shift＋點一段', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 205)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.goto(url(world.origin))
    await page.locator('.grid tbody tr[data-id]').nth(20).waitFor()
    await drag(page, 1, 8)
    await expect.poll(() => picked(page)).toEqual(range(1, 8))
    await shot(page, '拖曳')
    await page.mouse.move(...await lead(page, 5), { steps: 3 }); await page.mouse.up()
    await expect.poll(() => picked(page)).toEqual(range(1, 5))
    await page.getByText('已選取 5 筆').waitFor()
    // 從「打開」上面開始拖也可以，放開時不會打開那一筆；拖到同一筆放開也不會多勾。
    await drag(page, 3, 6, 4); await page.mouse.up()
    await expect.poll(() => picked(page)).toEqual([1, 2, 5])
    expect(await page.locator('aside.panel').count()).toBe(0)
    // 不在勾選框上，點一下也勾得到。
    await page.mouse.click(...await lead(page, 9, 4))
    await expect.poll(() => picked(page)).toEqual([1, 2, 5, 9])
    await page.locator('.grid tbody .rownum input').nth(12).click({ modifiers: ['Shift'] })
    await expect.poll(() => picked(page)).toEqual([1, 2, 5, ...range(9, 12)])
    // 取消一筆，再 Shift＋點，整段一起取消。
    await page.locator('.grid tbody .rownum input').nth(9).click()
    await page.locator('.grid tbody .rownum input').nth(11).click({ modifiers: ['Shift'] })
    await expect.poll(() => picked(page)).toEqual([1, 2, 5, 12])
    // 拖到最下面停住就自動往下捲，放開就停。
    await page.getByRole('button', { name: '取消選取' }).click()
    await page.mouse.move(...await lead(page, 10)); await page.mouse.down()
    const foot = (await page.locator('.grid tfoot td.rownum').boundingBox())!
    await page.mouse.move(250, foot.y + 20, { steps: 5 })
    await expect.poll(async () => (await picked(page)).length, { timeout: 8000 }).toBeGreaterThan(40)
    await page.mouse.up()
    const n = (await picked(page)).length
    await page.waitForTimeout(300)
    expect(await picked(page)).toEqual(range(10, 9 + n))
  } finally { await world.close() }
})

test('勾到最下面看得到的那一筆就停，下面多出按鈕不會讓清單自己往下捲', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 205)
    const page = await world.open(browser)
    await page.goto(url(world.origin))
    await page.locator('.grid tbody tr[data-id]').nth(20).waitFor()
    const foot = (await page.locator('.grid tfoot td.rownum').boundingBox())!
    await page.mouse.move(...await lead(page, 5)); await page.mouse.down()
    await page.mouse.move(250, foot.y - 34, { steps: 8 })
    await shot(page, '到底'); await page.waitForTimeout(600)
    expect(await page.locator('.grid').evaluate((e) => e.scrollTop)).toBe(0)
    await page.mouse.up()
  } finally { await world.close() }
})

test('全選後取消幾筆，寫出還有幾筆沒選、含別頁；一起改之後可以復原', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 205)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.goto(url(world.origin))
    await page.getByLabel('全選').click()
    await page.getByText('全部都選了，含別頁 105 筆').waitFor()
    await drag(page, 2, 4); await page.mouse.up()
    await page.getByText('已選取 202 筆').waitFor()
    await page.getByText('3 筆沒選，含別頁 105 筆').waitFor()
    expect(await page.getByLabel('全選').evaluate((e: HTMLInputElement) => e.indeterminate)).toBe(true)
    await shot(page, '全選取消')
    await page.getByRole('button', { name: '一起修改', exact: true }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.locator('.field-choices').getByText('部門').click()
    await page.keyboard.type('總務')
    await shot(page, '一起改')
    await dialog.locator('button.primary').click()
    const count = async () => (await world.pool.query(`select count(*)::int as n from "名單" where "部門" = '總務'`)).rows[0].n
    await expect.poll(count).toBe(202)
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await expect.poll(count).toBe(0)
  } finally { await world.close() }
})

test('格子上框選照舊，也可以改成勾選；鍵盤用 Shift+↓ 再 Shift+空白鍵', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 30)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.goto(url(world.origin))
    const cell = (r: number, c: number) => page.locator(`[data-cell="${r}-${c}"]`)
    await cell(2, 1).hover(); await page.mouse.down(); await cell(6, 2).hover(); await page.mouse.up()
    expect(await page.locator('.grid td[aria-selected=true]').count()).toBe(10)
    expect(await picked(page)).toEqual([])
    const offer = page.getByRole('button', { name: '勾選這 5 筆' })
    await offer.waitFor()
    await shot(page, '框選')
    await page.keyboard.press('Control+c')
    expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')).toHaveLength(5)
    await offer.click()
    await expect.poll(() => picked(page)).toEqual(range(2, 6))
    // 鍵盤做一樣的事，再按一次取消。
    await page.getByRole('button', { name: '取消選取' }).click()
    await cell(8, 1).click()
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+Space')
    await expect.poll(() => picked(page)).toEqual(range(8, 11))
    await page.keyboard.press('Shift+Space')
    await expect.poll(() => picked(page)).toEqual([])
    // 右鍵選單也有，輸入法占用 Shift+空白鍵時用得到。
    await cell(9, 1).click({ button: 'right' })
    await page.getByRole('button', { name: '勾選這 4 筆' }).last().click()
    await expect.poll(() => picked(page)).toEqual(range(8, 11))
  } finally { await world.close() }
})

test('分組、排序後照畫面上的順序勾，跨過組名也可以；只能看的人沒有勾選', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 12)
    await world.call('POST', `/tables/名單/views`, { name: '照部門', kind: 'grid', config: { match: 'all', filters: [], sorts: [{ field: '人數', desc: true }], hidden: [], group: '部門' } })
    const { rows: [v] } = await world.pool.query(`select id::text from tabloom.views where name = '照部門'`)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.goto(`${url(world.origin)}/${v.id}`)
    await page.locator('.grid tr.group').first().waitFor()
    await drag(page, 2, 6); await page.mouse.up()
    await expect.poll(() => picked(page)).toEqual(range(2, 6))
    await shot(page, '分組')
    const reader = await world.open(browser, { as: 'view' })
    await reader.goto(url(world.origin))
    await reader.locator('.grid tbody tr[data-id]').first().waitFor()
    await drag(reader, 1, 5); await reader.mouse.up()
    expect(await reader.locator('.grid input[type=checkbox]').count()).toBe(0)
    expect(await reader.locator('.selected-rows').count()).toBe(0)
    expect(await reader.getByRole('button', { name: /^勾選這/ }).count()).toBe(0)
  } finally { await world.close() }
})

test('手機：長按一張再往下滑就一路勾，馬上滑的還是捲動', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 60)
    const page = await world.open(browser, { phone: true })
    page.setDefaultTimeout(5000)
    await page.goto(url(world.origin))
    await page.locator('.card').nth(6).waitFor()
    const cdp = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] })
    const mid = async (r: number): Promise<[number, number]> => { const b = (await page.locator('.card').nth(r).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] }
    const ticked = () => page.locator('.card-check input').evaluateAll((all) => all.flatMap((e, i) => ((e as HTMLInputElement).checked ? [i] : [])))
    const slide = async (from: number, to: number, wait: number) => {
      const [x, y] = await mid(from)
      await send('touchStart', [x, y]); await page.waitForTimeout(wait)
      for (let i = 1; i <= 6; i++) { const [, to_] = await mid(to); await send('touchMove', [x, y + (to_ - y) * i / 6]); await page.waitForTimeout(30) }
      await send('touchEnd')
    }
    await slide(4, 1, 0)
    expect(await page.locator('.selected-rows').count()).toBe(0)
    // 手指離開後畫面還會自己滑一段，電腦忙的時候滑得更久：停下來、在最上面了才按下一次，不然按到的位置已經捲走。
    await page.locator('.cards').evaluate(async (e) => { for (let still = 0; still < 20;) { await new Promise(requestAnimationFrame); if (e.scrollTop) { e.scrollTop = 0; still = 0 } else still++ } })
    expect(await page.locator('.cards').evaluate((e) => e.scrollTop)).toBe(0)
    await slide(0, 3, 500)
    await expect.poll(ticked).toEqual(range(0, 3))
    await page.getByText('已選取 4 筆').waitFor()
    expect(await page.locator('.panel').count()).toBe(0)
    await shot(page, '手機')
    await slide(3, 2, 500)
    await expect.poll(ticked).toEqual([0, 1])
  } finally { await world.close() }
})

test('五千筆的表，全選後拖過一整頁仍然順', { timeout: 120_000 }, async () => {
  const world = await newWorld()
  try {
    await people(world, 5000)
    const page = await world.open(browser)
    await page.goto(url(world.origin))
    await page.getByLabel('全選').click()
    await page.getByText('全部都選了').waitFor({ timeout: 30_000 })
    await page.evaluate(() => { const w = window as unknown as { slow: number }; w.slow = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) w.slow = Math.max(w.slow, e.duration) }).observe({ entryTypes: ['longtask'] }) })
    await drag(page, 1, 7, 3, 7); await page.mouse.up()
    await page.getByText('已選取 4,993 筆').waitFor({ timeout: 5000 })
    const slow = await page.evaluate(() => (window as unknown as { slow: number }).slow)
    if (process.env.SHOT) console.log('最久一次', slow)
    expect(slow).toBeLessThan(400)
  } finally { await world.close() }
})
