import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
const home = (page: Page) => page.locator('.sidebar').getByRole('button', { name: '首頁', exact: true }).click()
const todo = (page: Page) => page.locator('[data-guide=todo]').first().click()

/** 左邊、首頁與「要處理的」寫的件數。 */
async function counts(page: Page) {
  await home(page)
  const all = page.getByRole('button', { name: /^看全部要處理的/ })
  await all.waitFor()
  const onHome = Number(/\d+/.exec(await all.innerText())![0]), left = Number(await page.locator('[data-guide=todo] .count').innerText())
  await todo(page)
  const head = page.locator('.todo [role=status]', { hasText: '件要做' })
  await head.waitFor()
  return [onHome, left, Number(/(\d+) 件要做/.exec(await head.innerText())![1])]
}

test('沒送到其他系統：還在試時照實說；不再試時首頁和「要處理的」都告訴管理者，處理完就消失', { timeout: 90_000 }, async () => {
  let answer = 500
  const world = await newWorld({ sendHook: async () => answer })
  try {
    await world.call('POST', '/tables', { name: '出貨', fields: [{ name: '名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: ['準備', '完成'] }] })
    await world.call('POST', '/tables/出貨/automations', { name: '通知倉庫', url: 'https://hook.example.com/in', config: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '完成' }], send: { fields: ['名稱'] }, zone: 'Asia/Taipei' } })
    await world.call('POST', '/tables/出貨/rows', { values: { 名稱: '甲', 狀態: '完成' } })
    await world.hooks.settled()

    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('出貨', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.locator('.menu').getByText('自動通知、自動新增').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('有 1 筆還沒送到其他系統，會再試。對方沒有接受（500）。').waitFor()
    expect(await dialog.getByText('送出 1 筆').count()).toBe(0)
    expect(await dialog.getByText('沒有要做的').count()).toBe(0)
    await shot(page, 'trying')
    await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()

    // 試過都沒送到。
    await world.pool.query('update tabloom.hook_sends set tries = 9, next_at = now()')
    await world.hooks.tick()
    await world.hooks.settled()
    await page.reload()
    await home(page)
    const text = '「通知倉庫」有 1 筆沒有送到其他系統'
    await page.locator('.home-duties').getByText(text).waitFor()
    await shot(page, 'home')
    const [onHome, left, onTodo] = await counts(page)
    expect([left, onTodo]).toEqual([onHome, onHome])
    const line = page.locator('.todo-line', { hasText: text })
    await line.getByRole('button').click()
    answer = 200
    await dialog.getByRole('button', { name: '重送沒送到的' }).waitFor()
    await shot(page, 'resend')
    await dialog.getByRole('button', { name: '重送沒送到的' }).click()
    await dialog.getByText('正在重送').waitFor()
    await world.hooks.settled()
    await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
    await line.waitFor({ state: 'detached' })
  } finally { await world.close() }
})

test('同事說少了一筆、別人又加了到期的事：首頁、左邊與「要處理的」是同一個數字', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '借用', fields: [{ name: '名稱', kind: 'text' }, { name: '歸還日', kind: 'date' }] })
    await world.call('POST', '/tables/借用/views', { kind: 'grid', name: '快到期', config: { match: 'all', filters: [{ field: '歸還日', op: 'within', value: '7' }], sorts: [], hidden: [], remind: true } })
    await world.call('POST', '/tables/借用/rows', { values: { 名稱: '相機', 歸還日: '2026-12-29' } })
    // 負責的表別人一改就會自動通知，機器慢時剛好在比對前送到，會多算一件；這裡不測通知，先關掉。
    await world.call('PUT', '/watches', { table: '借用', row: null, timeZone: 'Asia/Taipei' })
    const { watches: [watch] } = await world.call('GET', '/watches') as { watches: { id: string }[] }
    await world.call('DELETE', `/watches/${watch!.id}`)
    const colleague = await world.colleague('amy@example.com')
    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    const [before, ...same] = await counts(page)
    expect(same).toEqual([before, before])

    await colleague('POST', '/missing', { table: null, note: '舊投影機' })
    await home(page)
    await page.locator('.home-duties').getByText('同事找不到 1 筆資料').waitFor()
    await shot(page, 'missing')
    expect(await counts(page)).toEqual([before! + 1, before! + 1, before! + 1])

    // 別人剛改過一次之後，左邊最多一分鐘才重算；打開首頁時要跟著一起算。
    await colleague('POST', '/tables/借用/rows', { values: { 名稱: '腳架', 歸還日: '2026-12-29' } })
    await expect.poll(() => page.locator('[data-guide=todo] .count').innerText(), { timeout: 20_000 }).toBe(String(before! + 2))
    await colleague('POST', '/tables/借用/rows', { values: { 名稱: '螢幕', 歸還日: '2026-12-29' } })
    await home(page)
    await page.locator('.home').getByText('螢幕', { exact: true }).waitFor()
    await expect.poll(() => page.locator('[data-guide=todo] .count').innerText(), { timeout: 5000 }).toBe(String(before! + 3))
    expect(await counts(page)).toEqual([before! + 3, before! + 3, before! + 3])

    // 手機的首頁也一樣。
    const phone = await world.open(browser, { phone: true, like: page, home: true })
    await phone.locator('.home-duties').getByText('同事找不到 1 筆資料').waitFor()
    const all = phone.getByRole('button', { name: /^看全部要處理的/ })
    await expect.poll(async () => /\d+/.exec(await all.innerText())![0]).toBe(String(before! + 3))
    await shot(phone, 'phone')
  } finally { await world.close() }
})

test('只能看的人：「要處理的」不說看過 0 張表，訂閱的視窗說會出現在哪裡', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables/工作/views', { kind: 'grid', name: '要看的', config: { match: 'all', filters: [], sorts: [], hidden: [], remind: true } })
    const page = await world.open(browser, { as: 'view' })
    page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.locator('.menu').getByText('別人改了通知我').click()
    await page.getByRole('dialog').getByRole('button', { name: '別人改了就通知我' }).click()
    await page.getByRole('dialog').getByText(/「要處理的」/).first().waitFor()
    expect(await page.getByRole('dialog').getByText('「提醒」').count()).toBe(0)
    await page.getByRole('dialog').getByRole('button', { name: '關閉', exact: true }).last().click()
    const [onHome, left, onTodo] = await counts(page)
    expect([left, onTodo]).toEqual([onHome, onHome])
    await shot(page, 'viewer')
    expect(await page.locator('.todo header').innerText()).not.toContain('0 張表')
  } finally { await world.close() }
})

test('只能看的人打開後，左邊的表格不會往下跳', { timeout: 50_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables/工作/views', { kind: 'grid', name: '要看的', config: { match: 'all', filters: [], sorts: [], hidden: [], remind: true } })
    const page = await world.open(browser, { as: 'view', home: true })
    await page.addInitScript(() => {
      const seen: number[] = []; (window as never as { seen: number[] }).seen = seen
      const look = () => { const y = document.querySelector('.side-tables li button')?.getBoundingClientRect().top; if (y !== undefined && y !== seen.at(-1)) seen.push(y); requestAnimationFrame(look) }
      look()
    })
    await page.reload(); await page.locator('.home').waitFor(); await page.waitForTimeout(2000)
    const seen = await page.evaluate(() => (window as never as { seen: number[] }).seen)
    expect(seen, seen.join('、')).toHaveLength(1)
  } finally { await world.close() }
})
