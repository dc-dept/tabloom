import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 拿範本反覆練習：在甘特圖上改錯了復原得回來，玩亂了一次回到範本原樣。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const spans = async (p: Page) => (await p.locator('.time-bar button').evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')))).join('｜')
const lines = (p: Page) => p.locator('.time-waits path').count()
async function gantt(phone = false) {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/templates', { template: 'projects', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
  const { tables } = await w.call('GET', '/tables') as { tables: { name: string; views: { id: string; name: string }[] }[] }
  const t = tables.find((x) => x.name.endsWith('專案工作'))!, p = await w.open(browser, { home: true, phone })
  p.setDefaultTimeout(8000)
  await p.evaluate((to) => { location.hash = to }, ['1', t.name, t.views.find((v) => v.name === '甘特圖')!.id].map(encodeURIComponent).join('/'))
  await p.locator('.time-bar').first().waitFor()
  return { w, p, table: t.name }
}
const middle = async (at: Locator) => { const b = (await at.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
async function drag(p: Page, from: Locator, to: Locator | number) {
  await from.scrollIntoViewIfNeeded(); await p.waitForTimeout(200)
  const a = await middle(from), b = typeof to === 'number' ? { x: a.x + to, y: a.y } : await middle(to)
  await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(b.x, b.y, { steps: 8 }); await p.mouse.up()
}

test('甘特圖上搬日期、拉長、拉一條線，按鈕、Ctrl+Z 和訊息上的復原都有效，也看得出來', { timeout: 90_000 }, async () => {
  const { w, p } = await gantt()
  try {
    // 倒數兩件在畫面上緊接著，拉線不用捲。
    const bar = p.locator('.time-bar').nth(-2), last = p.locator('.time-bar').nth(-1)
    const undo = { '按鈕': () => p.getByRole('button', { name: '↶ 復原' }).click(), 'Ctrl+Z': () => p.keyboard.press('Control+z'), '訊息': () => p.locator('.toast').getByRole('button', { name: '復原', exact: true }).click() }
    const ways: [string, () => Promise<void>, () => Promise<string | number>][] = [
      ['搬日期', () => drag(p, bar, 90), () => spans(p)],
      ['拉長', () => drag(p, bar.locator('.time-grip[data-side=end]'), 60), () => spans(p)],
      ['拉線', () => drag(p, p.locator('.time-join').nth(-2), last), () => lines(p)],
    ]
    for (const [what, go, look] of ways) for (const [how, back] of Object.entries(undo)) {
      const before = await look()
      await go()
      await expect.poll(look, { message: `${what}之後` }).not.toBe(before)
      await p.locator('.toast').getByRole('button', { name: '復原', exact: true }).waitFor()
      await back()
      await expect.poll(look, { message: `${what}，用${how}復原` }).toBe(before)
      await p.locator('.toast').getByText(/^已復原/).waitFor()
    }
  } finally { await w.close() }
})

test('玩亂了按「回到範本原樣」：先說清楚會清掉什麼，換好停在同一個畫面，按錯一次就回來', { timeout: 90_000 }, async () => {
  const { w, p, table } = await gantt()
  try {
    const start = await spans(p)
    await drag(p, p.locator('.time-bar').nth(-2), 90)
    await expect.poll(() => spans(p)).not.toBe(start)
    const messy = await spans(p)
    await p.getByRole('button', { name: '回到範本原樣' }).click()
    const box = p.locator('dialog[open]')
    await box.getByText('不會留下改過的 1 筆').waitFor()
    await box.getByRole('button', { name: '回到範本原樣' }).click()
    await p.getByText('已經回到範本原樣').waitFor()
    await expect.poll(() => spans(p)).toBe(start)
    // 先收起新的，換回原本的；再按一次，復原更早的那一步。
    await p.keyboard.press('Control+z')
    await p.getByText(`已復原：「${table}」回到範本原樣之前的內容`).waitFor()
    await expect.poll(() => spans(p)).toBe(messy)
    await p.keyboard.press('Control+z')
    await expect.poll(() => spans(p)).toBe(start)
    expect(await p.getByText('最近刪除的表格').count()).toBe(0)
  } finally { await w.close() }
})

test('手機上也按得到，放了很多自己的資料時要多勾一下', { timeout: 60_000 }, async () => {
  const { w, p, table } = await gantt(true)
  try {
    for (let i = 0; i < 10; i++) await w.call('POST', `/tables/${table}/rows`, { values: { 工作內容: `真的工作 ${i + 1}` } })
    await p.reload(); await p.locator('.time-bar').first().waitFor()
    await p.getByRole('button', { name: '回到範本原樣' }).tap()
    const box = p.locator('dialog[open]'), go = box.getByRole('button', { name: '回到範本原樣' })
    await box.getByText('不會留下自己加的 10 筆').waitFor()
    expect(await go.isDisabled()).toBe(true)
    await box.getByLabel('這 10 筆不是真的要用的資料，可以清掉').tap()
    await go.tap()
    await p.getByText('已經回到範本原樣').waitFor()
    await p.locator('.toast').getByRole('button', { name: '復原', exact: true }).tap()
    await p.getByText(/^已復原/).waitFor()
    expect((await w.pool.query(`select count(*)::int as n from public.${JSON.stringify(table)} where "工作內容" like '真的工作%'`)).rows[0].n).toBe(10)
  } finally { await w.close() }
})
