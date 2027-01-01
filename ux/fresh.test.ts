import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld, view } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

/** 同一個人的另一個分頁，用來代替同事。 */
const send = (page: Page, path: string, body: object) => page.evaluate(async ([p, b]) => {
  const { id } = (await (await fetch('/api/databases')).json())[0]
  const res = await fetch(`/api/databases/${id}/tables/${encodeURIComponent('工作')}/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}, [path, body] as const)

test('表格開著時，同事改的內容會自己出現；正在操作時不移動位置', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const colleague = await page.context().newPage()
    await colleague.goto(page.url())
    await page.bringToFront()
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    const names = () => page.locator('.grid tbody tr td[data-cell$="-0"]').allInnerTexts()
    const look = () => page.evaluate(() => dispatchEvent(new Event('focus')))
    await page.locator('.grid [data-cell="0-0"]').waitFor()
    await page.waitForTimeout(500)
    const { rows: before } = await send(colleague, 'query', { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 })
    const field = Object.keys(before[0].values).find((f) => f !== 'id' && typeof before[0].values[f] === 'string')!

    // 沒有在操作：不必做任何事，過一會兒就看得到。
    await send(colleague, 'changes', { update: [{ id: before[0].id, values: { [field]: '同事改的' } }] })
    await page.locator('.grid').getByText('同事改的').waitFor({ timeout: 15_000 })
    await send(colleague, 'rows', { values: { [field]: '同事新增的' } })
    await look()
    await page.locator('.grid').getByText('同事新增的').waitFor()

    // 選著一格：改掉的內容換上去，但新增與刪除要按了才更新。
    await page.locator('.grid [data-cell="1-0"]').click()
    const shown = await names()
    await send(colleague, 'changes', { update: [{ id: before[1].id, values: { [field]: '又改了' } }], remove: [before[0].id] })
    await look()
    await page.locator('.grid').getByText('又改了').waitFor()
    expect((await names()).length).toBe(shown.length)
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await page.getByRole('button', { name: '有新的內容，按這裡更新' }).click()
    await page.locator('.grid').getByText('同事改的').waitFor({ state: 'detached' })
    expect(await page.getByRole('button', { name: '有新的內容，按這裡更新' }).count()).toBe(0)

    // 打到一半的字不會被蓋掉。
    const cell = page.locator('.grid [data-cell="0-0"]')
    await cell.click(); await page.keyboard.press('Enter'); await page.keyboard.press('Control+a'); await page.keyboard.insertText('打到一半')
    await send(colleague, 'changes', { update: [{ id: before[2].id, values: { [field]: '別人改的' } }] })
    await look()
    await page.locator('.grid').getByText('別人改的').waitFor()
    await page.keyboard.press('Enter')
    await page.locator('.grid').getByText('打到一半').waitFor()

    // 再按一次左邊的同一張表也會看。
    await page.locator('.grid').evaluate((el: HTMLElement) => el.blur())
    await send(colleague, 'changes', { update: [{ id: before[2].id, values: { [field]: '最後改的' } }] })
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await page.locator('.grid').getByText('最後改的').waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('日曆、圖表與報告開著時，也會跟著更新', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const colleague = await page.context().newPage()
    await colleague.goto(page.url())
    const config = { match: 'all', filters: [], sorts: [], hidden: [] }
    const views = [
      ['calendar', { ...config, by: '提醒時間' }, (n: number) => page.getByText(`新工作 ${n}`)],
      ['chart', { ...config, by: '完成', chart: { shape: 'pie' } }, (n: number) => page.getByText(new RegExp(`共 ${n + 9} 筆|${n + 9} 筆`)).first()],
      ['overview', { ...config, tiles: [{ table: '工作' }, { table: '工作', list: true }] }, (n: number) => page.getByText(`${n + 9}`, { exact: true }).first()],
    ] as const
    for (const [i, [kind, settings, seen]] of views.entries()) {
      const { id } = await send(colleague, 'views', { kind, name: `試 ${kind}`, config: settings })
      await page.bringToFront()
      await page.reload()
      await page.locator('.sidebar').getByText('工作', { exact: true }).click()
      await view(page, `試 ${kind}`)
      await page.waitForTimeout(1500)
      expect(id).toBeTruthy()
      // 新的一筆還沒有日期，平常收著；先打開清單才看得到名稱。
      if (kind === 'calendar') await page.locator('.undated-open').click()
      await send(colleague, 'rows', { values: { 名稱: `新工作 ${i + 1}` } })
      await page.evaluate(() => dispatchEvent(new Event('focus')))
      if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT}-${kind}.png` }) }
      await seen(i + 1).waitFor()
    }
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('同事加了一筆，左邊提醒的筆數也跟著變', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const colleague = await page.context().newPage()
    await colleague.goto(page.url())
    await send(colleague, 'views', { kind: 'grid', name: '待辦', config: { match: 'all', filters: [{ field: '名稱', op: 'contains', value: '要處理' }], sorts: [], hidden: [], remind: true } })
    await page.bringToFront()
    await page.reload()
    const badge = page.locator('[data-guide=todo] .count')
    await page.locator('[data-guide=todo]').waitFor(); expect(await badge.count()).toBe(0)
    await page.waitForTimeout(800)
    // 用不會觸發「切回視窗就重算」的方式改，才測得到定期看的那一段。
    await send(colleague, 'rows', { values: { 名稱: '要處理的' } })
    await expect.poll(() => badge.innerText(), { timeout: 15_000 }).toBe('1')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('自己改的不會說有新的內容；同事改的才會', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(5000)
    const colleague = await page.context().newPage()
    await colleague.goto(page.url())
    const { rows } = await send(colleague, 'query', { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0 })
    await send(colleague, 'changes', { update: [{ id: rows[0].id, values: { 名稱: '我來改', 提醒時間: new Date().toISOString() } }] })
    await send(colleague, 'views', { kind: 'calendar', name: '每週重點', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '提醒時間' } })
    await page.bringToFront()
    await page.setViewportSize({ width: 900, height: 360 })
    await page.reload()
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await view(page, '每週重點')
    await page.waitForTimeout(1500)
    const news = page.getByRole('button', { name: '有新的內容，按這裡更新' })
    // 捲到一半算是正在看，這時才會問要不要更新。
    const scroll = () => page.evaluate(() => { for (const el of document.querySelectorAll('.content, .content > *')) el.scrollTop = 60; return [...document.querySelectorAll('.content, .content > *')].some((el) => el.scrollTop > 0) })
    expect(await scroll()).toBe(true)
    await page.getByText('我來改').first().click()
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await page.locator('.panel').getByLabel('名稱').fill('我改好了')
    await page.locator('.panel').getByRole('button', { name: '儲存' }).click()
    await page.locator('.panel').waitFor({ state: 'detached' })
    await scroll()
    for (let i = 0; i < 12; i++) { await page.waitForTimeout(1000); await page.evaluate(() => dispatchEvent(new Event('focus'))); expect(await news.count()).toBe(0) }
    await send(colleague, 'rows', { values: { 名稱: '同事加的' } })
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await news.waitFor()
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('正在讀新內容時自己改好了一格：讀到的是改之前的，不會蓋回去', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(8000)
    const colleague = await page.context().newPage()
    await colleague.goto(page.url())
    await page.bringToFront()
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await page.locator('.grid [data-cell="0-0"]').waitFor()
    await page.waitForTimeout(500)
    const { rows } = await send(colleague, 'query', { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 })
    const field = Object.keys(rows[0].values).find((f) => f !== 'id' && typeof rows[0].values[f] === 'string')!

    // 伺服器已經查好同事改完的整張表，但回覆還在路上。
    await page.evaluate(() => {
      const w = window as unknown as { release: () => void; caught?: boolean }, real = window.fetch
      const released = new Promise<void>((done) => { w.release = done })
      window.fetch = async (...args) => {
        const mine = !w.caught && String(args[0]).endsWith('/query') && JSON.parse(String(args[1]!.body)).limit >= 50
        const response = await real(...args)
        if (mine && !w.caught) { w.caught = true; await released }
        return response
      }
    })
    await page.locator('.grid [data-cell="0-0"]').click()
    await send(colleague, 'changes', { update: [{ id: rows[1].id, values: { [field]: '同事改的' } }] })
    await page.waitForFunction(() => (window as unknown as { caught?: boolean }).caught)
    await page.keyboard.press('Enter'); await page.keyboard.press('Control+a'); await page.keyboard.insertText('我剛改的')
    const saved = page.waitForResponse((r) => r.url().endsWith('/changes'))
    await page.keyboard.press('Enter')
    await saved
    await page.waitForTimeout(300)
    await page.evaluate(() => (window as unknown as { release: () => void }).release())
    await page.waitForTimeout(500)
    await page.locator('.grid').getByText('同事改的').waitFor()
    expect(await page.locator('.grid [data-cell="0-0"]').innerText()).toContain('我剛改的')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('原本的設定還沒讀到時不能先選，選好的才不會被蓋掉', { timeout: 30_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  try {
    page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('工作', { exact: true }).click()
    await page.getByRole('heading', { name: '工作' }).waitFor()
    await page.evaluate(() => {
      const real = window.fetch
      window.fetch = async (...args) => { const response = await real(...args); if (String(args[0]).endsWith('/gate')) await new Promise((done) => setTimeout(done, 1500)); return response }
    })
    await page.getByLabel('表格選項').click()
    await page.getByRole('button', { name: /^這張表有多重要/ }).click()
    await page.getByRole('radio', { name: /^重要/ }).click()
    await page.waitForTimeout(2000)
    expect(await page.getByRole('radio', { name: /^重要/ }).isChecked()).toBe(true)
  } finally {
    await page.context().close()
    await world.close()
  }
})
