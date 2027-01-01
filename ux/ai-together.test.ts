import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 「新客戶日昇機電，再加一張他的訂單」：打開連結、按一次「對」就好。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：新客戶和他的訂單看一次、按一次，兩筆一起寫入；按「改回去」一起拿掉', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
  await w.call('POST', '/tables', { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '金額', kind: 'number' }] })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['客戶', '訂單'], write: true, create: false, days: 30 }) as { token: string }
  const v = (values: Record<string, string>) => ({ values: Object.entries(values).map(([field, value]) => ({ field, value })), source: '新客戶日昇機電，再加一張他的訂單 SO-046，32,000 元' })
  const { link } = await w.call('POST', '/tables/訂單/rows', { first: [{ table: '客戶', rows: [v({ 名稱: '日昇機電' })] }], rows: [v({ 單號: 'SO-046', 客戶: '日昇機電', 金額: '32000' })] }, token) as { link: string }
  const count = async () => (await w.pool.query('select (select count(*) from 客戶)::int as c, (select count(*) from 訂單 o join 客戶 c on c.id = o.客戶)::int as o')).rows[0]
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const open = async () => { await page.evaluate((to) => { location.hash = '' ; location.hash = to! }, link.split('#')[1]!); await dialog.getByRole('heading', { name: /^(先新增|一起新增了)「客戶」1 筆/ }).waitFor() }
  const dialog = page.getByRole('dialog')
  try {
    await open()
    await dialog.getByRole('heading', { name: '再新增「訂單」1 筆' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/together-${device}.png` })
    expect(await count()).toEqual({ c: 0, o: 0 })
    await dialog.getByRole('button', { name: '對', exact: true }).click()
    await page.getByText('也在「客戶」新增了 1 筆').waitFor()
    expect(await count()).toEqual({ c: 1, o: 1 })
    await open()
    await dialog.getByRole('button', { name: '改回去', exact: true }).click()
    await expect.poll(count).toEqual({ c: 0, o: 0 })
  } finally { await page.context().close(); await w.close() }
})

test('會議紀錄的時程：誰要等誰和工作一起看、按一次就連好', { timeout: 60_000 }, async () => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '時程', fields: [{ name: '工作', kind: 'text' }, { name: '要等哪幾件', kind: 'links', linkTable: '時程' }] })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['時程'], write: true, create: false, days: 30 }) as { token: string }
  const v = (values: Record<string, string>) => ({ values: Object.entries(values).map(([field, value]) => ({ field, value })) })
  const { link } = await w.call('POST', '/tables/時程/rows', { rows: [v({ 工作: '談規格' }), v({ 工作: '畫電路圖', 要等哪幾件: '談規格' }), v({ 工作: '打樣', 要等哪幾件: '談規格、畫電路圖' })] }, token) as { link: string }
  const page = await w.open(browser, { home: true }), dialog = page.getByRole('dialog')
  page.setDefaultTimeout(12_000)
  try {
    await page.evaluate((to) => { location.hash = to! }, link.split('#')[1]!)
    await dialog.getByText('談規格、畫電路圖').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/together-peers.png` })
    // 連在一起的要一起決定，所以只有一個「對」。
    expect(await dialog.getByRole('button', { name: /^對/ }).count()).toBe(1)
    await dialog.getByRole('button', { name: '對', exact: true }).click()
    await page.getByText('新增了 3 筆').waitFor()
    await page.getByRole('row').filter({ hasText: '打樣' }).getByText('畫電路圖').waitFor()
  } finally { await page.context().close(); await w.close() }
})
