import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// AI 提議調整欄位：打開連結就看得到每一項與影響到誰，按一下「對」才改；和自己動手改的結果一樣。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：看過影響、按一下就改好，原文留著；再打開說已經改好了', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '單價', kind: 'text' }, { name: '狀態', kind: 'select', options: ['使用中', '停用'] }] })
  for (const [品名, 單價] of [['馬達', '1200'], ['齒輪', '再議']]) await w.call('POST', '/tables/零件/rows', { values: { 品名, 單價, 狀態: '停用' } })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['零件'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/tables/零件/fields', { changes: [{ do: 'add', field: '安全庫存', kind: 'number' }, { do: 'rename', field: '品名', to: '零件名稱' }, { do: 'kind', field: '單價', kind: 'number' },
    { do: 'options', field: '狀態', options: ['打樣'], rename: [{ from: '停用', to: '停產' }] }] }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const columns = async () => (await w.pool.query(`select column_name as n from information_schema.columns where table_name = '零件' and table_schema = current_schema() order by 1`)).rows.map((r) => r.n as string)
  const before = await columns()
  try {
    const visit = () => page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    await visit()
    const dialog = page.locator('dialog', { hasText: '「我的助理」想調整「零件」的欄位' })
    await dialog.getByText('有 1 筆看不懂，例如「再議」').waitFor()
    await expect.poll(() => dialog.getByText('正在找誰在用這一欄').count()).toBe(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/asks-${device}.png` })
    expect(await columns()).toEqual(before)
    await dialog.getByRole('button', { name: '4 項都對' }).click()
    await page.getByText('「零件」的欄位改好了 4 項').waitFor()
    expect((await w.pool.query('select 零件名稱, 單價::int as 單價, 狀態, 安全庫存, "單價（原文）" from 零件 order by id')).rows).toEqual([
      { 零件名稱: '馬達', 單價: 1200, 狀態: '停產', 安全庫存: null, '單價（原文）': null }, { 零件名稱: '齒輪', 單價: null, 狀態: '停產', 安全庫存: null, '單價（原文）': '再議' }])
    await visit()
    await dialog.getByText('都已經改好了').waitFor()
    expect(await dialog.getByRole('button', { name: /對$/ }).count()).toBe(0)
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 找到刪掉的資料，按一下就救回，可以復原；再打開說已經救回', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '客戶', fields: [{ name: '名稱', kind: 'text' }] })
  const ids: string[] = []
  for (const 名稱 of ['大成', '永新', '宏達']) ids.push((await w.call('POST', '/tables/客戶/rows', { values: { 名稱 } }) as { id: string }).id)
  await w.call('POST', '/tables/客戶/changes', { remove: ids.slice(0, 2) })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['客戶'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/tables/客戶/restore', { ids: ids.slice(0, 2) }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const names = async () => (await w.pool.query('select 名稱 as n from 客戶 order by id')).rows.map((r) => r.n as string)
  try {
    const visit = () => page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    await visit()
    const dialog = page.locator('dialog', { hasText: '「我的助理」想救回「客戶」刪掉的資料' })
    await dialog.getByText('大成').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/rescue-${device}.png` })
    expect(await names()).toEqual(['宏達'])
    await dialog.getByRole('button', { name: '2 筆都對' }).click()
    await page.getByText('2 筆已經救回來了').waitFor()
    expect(await names()).toEqual(['大成', '永新', '宏達'])
    await visit()
    await dialog.getByText('已經救回，或超過 7 天了。').waitFor()
    await dialog.getByRole('button', { name: '關閉' }).click()
    await page.getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(names).toEqual(['宏達'])
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 填好邀請的畫面，按之前誰都看不到；只給看選好的那張', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  for (const name of ['零件', '薪資']) await w.call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }] })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['零件'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/share', { people: ['bob@example.com'], access: 'edit', tables: ['零件'], until: '2099-03-31' }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const people = async () => (await w.call('GET', '/members') as { members: { email: string; access: string; until: string | null; limits: { table: string; hidden?: boolean }[] }[] }).members.filter((m) => m.email === 'bob@example.com')
  try {
    await page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    const dialog = page.locator('dialog', { hasText: '「我的助理」幫你填好了' })
    await dialog.getByText('bob@example.com').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/share-${device}.png` })
    expect(await people()).toEqual([])
    await dialog.locator('button.primary').click()
    await expect.poll(async () => (await people()).map((m) => [m.access, m.until?.slice(0, 7), m.limits.map((l) => [l.table, l.hidden])])).toEqual([['edit', '2099-03', [['薪資', true]]]])
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 幫忙開放一張表給已經在用的人，打開就是選好的「誰看得到」，按儲存才生效', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '零件', fields: [{ name: '名稱', kind: 'text' }] })
  await w.colleague('bob@example.com')
  const limits = async () => (await w.call('GET', '/members') as { members: { userId: string; email: string; limits: { table: string; hidden?: boolean }[] }[] }).members.find((m) => m.email === 'bob@example.com')!
  await w.call('PUT', `/members/${(await limits()).userId}/limits/零件`, { match: 'all', filters: [], hidden: true })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['零件'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/share', { people: ['bob@example.com'], access: 'view', tables: ['零件'] }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  try {
    await page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    const dialog = page.locator('dialog', { hasText: '「我的助理」幫你選好了' })
    await dialog.getByText('bob@example.com').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/see-${device}.png` })
    expect((await limits()).limits).toMatchObject([{ table: '零件', hidden: true }])
    await dialog.getByRole('button', { name: '儲存' }).click()
    await page.locator('dialog').getByText('已經生效').waitFor()
    expect((await limits()).limits).toEqual([])
    await page.locator('dialog').getByRole('button', { name: '完成' }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 想刪兩筆，先看得到是哪兩筆、連著什麼；按一下才刪，可以復原', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '城市', kind: 'text' }] })
  await w.call('POST', '/tables', { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }] })
  const ids: string[] = []
  for (const 名稱 of ['大成', '永新', '宏達']) ids.push((await w.call('POST', '/tables/客戶/rows', { values: { 名稱, 城市: '台中' } }) as { id: string }).id)
  await w.call('POST', '/tables/訂單/rows', { values: { 單號: 'A-1', 客戶: ids[0]! } })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['客戶'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/tables/客戶/remove', { ids: ids.slice(0, 2) }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const names = async () => (await w.pool.query('select 名稱 as n from 客戶 order by id')).rows.map((r) => r.n as string)
  try {
    const visit = () => page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    await visit()
    const dialog = page.locator('dialog', { hasText: '「我的助理」想刪除「客戶」的這 2 筆' })
    await dialog.getByText('永新').waitFor()
    await dialog.getByText('有 1 筆別的資料連著').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/remove-${device}.png` })
    expect(await names()).toEqual(['大成', '永新', '宏達'])
    await dialog.getByRole('button', { name: '只刪這 2 筆' }).click()
    await page.getByText('已刪除 2 筆').waitFor()
    expect(await names()).toEqual(['宏達'])
    await visit()
    await page.getByText('這些已經刪掉了。').waitFor()
    await page.locator('dialog').getByRole('button', { name: '關閉' }).last().click()
    await page.getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(names).toEqual(['大成', '永新', '宏達'])
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 要把我的名片分享給同事，按之前沒有人看得到；按了只多他一位', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '我的名片', draft: true, fields: [{ name: '姓名', kind: 'text' }, { name: '名片圖', kind: 'image' }] })
  const [amy, bob] = [await w.colleague('amy@example.com'), await w.colleague('bob@example.com')]
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['我的名片'], write: true, create: false, days: 30 }) as { token: string }
  const { link } = await w.call('POST', '/share', { people: ['amy@example.com'], access: 'view', tables: ['我的名片'] }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const sees = async () => Promise.all([amy, bob].map(async (who) => (await who('GET', '/tables') as { tables: { name: string }[] }).tables.some((t) => t.name === '我的名片')))
  try {
    const visit = () => page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    await visit()
    const dialog = page.locator('dialog', { hasText: '「我的助理」想分享「我的名片」' })
    await dialog.getByText('amy@example.com').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/guests-${device}.png` })
    expect(await sees()).toEqual([false, false])
    await dialog.getByRole('button', { name: '分享', exact: true }).click()
    await page.getByText('「我的名片」分享給 amy@example.com 了').waitFor()
    expect(await sees()).toEqual([true, false])
    await visit()
    await dialog.getByText('他們已經看得到了').waitFor()
  } finally { await page.context().close(); await w.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 要告訴維護的人或算法的負責人，整份內容先看得到，按了才送出', { timeout: 60_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '城市', kind: 'text' }] })
  const { id } = await w.call('POST', '/tables/客戶/rows', { values: { 名稱: '大成', 城市: '台中' } }) as { id: string }
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['客戶'], write: false, create: false, days: 30 }) as { token: string }
  await w.call('POST', '/measures', { name: '客戶數', recipe: { first: { table: '客戶', total: 'count', match: 'all', filters: [] } }, unit: '', note: '', also: [] })
  const { link: doubt } = await w.call('POST', '/measures/suggest', { do: 'wrong', name: '客戶數', expected: 2, note: '少了一家新客戶' }, token) as { link: string }
  const { link } = await w.call('POST', '/tell', { about: 'wrong', table: '客戶', id, changes: [{ field: '城市', value: '台南' }], note: '上個月搬家了' }, token) as { link: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const sent = async () => (await w.pool.query('select note from tabloom.reports')).rows.map((r) => r.note as string)
  try {
    await page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    const dialog = page.locator('dialog', { hasText: '「我的助理」想告訴維護「客戶」的人' })
    for (const text of ['「大成」這一筆寫錯了', '台中 → 台南', '上個月搬家了']) await dialog.getByText(text).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tell-${device}.png` })
    expect(await sent()).toEqual([])
    await dialog.getByRole('button', { name: '送出', exact: true }).click()
    await dialog.getByText('已經告訴維護「客戶」的人').waitFor()
    expect(await sent()).toEqual(['上個月搬家了'])
    await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
    await page.evaluate((to) => { location.hash = to }, doubt.split('#')[1]!)
    const sum = page.locator('dialog', { hasText: '「我的助理」想說「客戶數」算得不對' })
    await sum.getByText('少了一家新客戶').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/doubt-${device}.png` })
    const doubts = async () => (await w.pool.query('select 1 from tabloom.measure_checks')).rowCount
    expect(await doubts()).toBe(0)
    await sum.getByRole('button', { name: '送出', exact: true }).click()
    await sum.getByText('已經告訴「客戶數」的負責人').waitFor()
    expect(await doubts()).toBe(1)
  } finally { await page.context().close(); await w.close() }
})
