import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }

test('填錯資料庫：選表、核對、搬過去，看過不對還能全部退回；手機也一樣', { timeout: 120_000 }, async () => {
  const me = await world.open(browser)
  me.setDefaultTimeout(8000)
  const tables: { name: string }[] = (await world.call('GET', '/tables')).tables, name = '採購單'
  const vendor = tables.find((t) => t.name !== name)!.name
  await world.call('POST', '/tables', { name, fields: [{ name: '單號', kind: 'text' }, { name: '對象', kind: 'link', linkTable: vendor }] })
  const { rows } = await world.call('POST', `/tables/${vendor}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 5, offset: 0 })
  for (const [i, r] of rows.slice(0, 2).entries()) await world.call('POST', `/tables/${name}/rows`, { values: { 單號: `PO-${i + 1}`, 對象: r.id } })
  const menu = async (page: Page) => {
    await page.getByRole('button', { name: '表格選項' }).click()
    return page.locator('.menu').getByRole('button', { name: /搬到另一個資料庫/ })
  }
  await me.reload()
  await me.locator('.side-tables').getByText(name, { exact: true }).click()
  // 只有一個資料庫時，沒有地方可以搬。
  expect(await (await menu(me)).count()).toBe(0)
  await me.keyboard.press('Escape')

  await world.pool.query('drop schema if exists formal cascade; create schema formal')
  const to = new URL(world.url), from = decodeURIComponent(new URL(me.url()).hash.slice(1)).split('/')[0]!
  const error = await me.evaluate(async (body) => (await (await fetch('/api/databases', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json()).error,
    JSON.stringify({ name: '正式資料庫', host: to.hostname, port: Number(to.port || 5432), database: to.pathname.slice(1), schema: 'formal', ssl: 'disable', username: to.username, password: to.password }))
  expect(error).toBeUndefined()

  for (const phone of [false, true]) {
    const page = phone ? await world.open(browser, { phone: true }) : me, dialog = page.locator('dialog'), at = phone ? 'phone' : 'desk'
    page.setDefaultTimeout(8000)
    if (phone) await page.goto(`${world.origin}/#${encodeURIComponent(from)}/${encodeURIComponent(name)}`)
    await page.reload()
    await page.getByRole('heading', { name }).waitFor()
    await (await menu(page)).click()
    await dialog.getByRole('checkbox', { name: new RegExp(vendor) }).waitFor()
    expect(await dialog.getByRole('checkbox', { name: new RegExp(vendor) }).isDisabled()).toBe(true)
    await shot(page, `${at}-1`)
    await dialog.getByRole('button', { name: '先核對' }).click()
    await dialog.getByText('核對好了，還沒有搬').waitFor()
    await shot(page, `${at}-2`)
    await dialog.getByRole('button', { name: /^開始搬/ }).click()
    await dialog.getByText('搬好了，筆數都對').waitFor()
    await shot(page, `${at}-3`)
    if (!phone) {
      await dialog.getByRole('button', { name: '全部退回' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect((await world.pool.query(`select from pg_tables where schemaname = 'formal'`)).rows).toHaveLength(0)
      expect(await page.getByText('已搬到「正式資料庫」').count()).toBe(0)
    } else {
      await dialog.getByRole('button', { name: '打開搬好的表' }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.getByRole('heading', { name }).waitFor()
      await page.locator('.stage-tag').getByText('草稿').waitFor()
      await shot(page, `${at}-4`)
    }
  }
  // 原本那份還在，貼著告示。
  await me.reload()
  await me.getByText('已搬到「正式資料庫」，請到那邊填').first().waitFor()
  await shot(me, 'desk-5')
})
