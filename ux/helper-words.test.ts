import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 建的新表說明是草稿，建好真的是；別人的修改看得出是透過 AI', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '設備清單', fields: [{ name: '編號', kind: 'text' }, { name: '地點', kind: 'text' }] })
  const add = async (編號: string) => (await world.call('POST', '/tables/設備清單/rows', { values: { 編號, 地點: '一樓' } })).id as string
  const [byAi, byHand] = [await add('EQ-1'), await add('EQ-2')]
  // 同事用自己的 AI 改一筆，自己動手改一筆。
  const mate = await world.open(browser, { as: 'edit' })
  const token = await mate.evaluate(async (row) => {
    const [db] = await (await fetch('/api/databases')).json()
    const post = async (path: string, body: object) => (await fetch(`/api/databases/${db.id}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
    await post(`tables/${encodeURIComponent('設備清單')}/changes`, { update: [{ id: row, values: { 地點: '三樓' } }] })
    return (await post('my-keys', { name: '小幫手', tables: ['設備清單'], write: true, create: false, days: 30 })).token as string
  }, byHand)
  await world.call('PATCH', '/tables/設備清單/rows', { rows: [{ id: byAi, values: [{ field: '地點', value: '二樓' }] }] }, token)
  await mate.evaluate(async () => {
    const [db] = await (await fetch('/api/databases')).json(), at = `/api/databases/${db.id}/ai-changes`
    const { waiting: [change] } = await (await fetch(at)).json()
    await fetch(`${at}/${change.id}/accept`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  })

  // 剛改的過兩秒才會通知。
  await new Promise((done) => setTimeout(done, 2500))
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(5000)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  try {
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /^要處理的/ }).click()
    // 自己負責的表，別人改了會通知；點開看得出哪一項是透過 AI 改的。
    await page.getByRole('button', { name: '看改了什麼' }).click()
    const news = page.getByRole('dialog'), line = (text: string) => news.getByRole('listitem').filter({ hasText: text })
    await line('EQ-1').getByText('透過「小幫手」').waitFor()
    expect(await line('EQ-2').textContent()).not.toContain('透過')
    await line('EQ-1').scrollIntoViewIfNeeded()
    await shot('1-別人改了什麼')
    await news.getByRole('button', { name: '關閉' }).last().click()

    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.locator('.menu').getByText('讓我的 AI 幫忙').click()
    const create = page.getByRole('checkbox', { name: /^建立新表/ })
    await page.getByText('新表先是草稿，只有你看得到').scrollIntoViewIfNeeded()
    await page.getByLabel('給哪個 AI 用').fill('我的助理')
    await create.check()
    await page.getByRole('checkbox', { name: '設備清單' }).check()
    await shot('2-建立新表的說明')
    await page.getByRole('button', { name: '建立金鑰' }).click()
    const shown = () => page.locator('dialog[open]').evaluate((d) => /tabloom_me_[\w-]{43}/.exec(`${d.innerHTML} ${[...d.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value).join(' ')}`)?.[0] ?? '')
    await expect.poll(shown).not.toBe('')
    const mine = await shown()
    await world.call('POST', '/tables', { name: '巡檢', fields: [{ name: '項目', kind: 'text' }] }, mine)
    // 和說明一樣：同事看不到。
    const seen = await mate.evaluate(async () => { const [db] = await (await fetch('/api/databases')).json(); return JSON.stringify(await (await fetch(`/api/databases/${db.id}/tables`)).json()) })
    expect(seen).not.toContain('巡檢')
  } catch (e) { await shot('沒過'); throw e } finally { await mate.context().close(); await page.context().close(); await world.close() }
})
