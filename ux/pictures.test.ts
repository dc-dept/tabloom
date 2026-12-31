import type { Browser, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { problems } from './looks.ts'
import { photo } from './photo.ts'
import { launch, newWorld } from './world.ts'
import { line, xlsx } from './xlsx.ts'

/** 車子規格表：每一筆要放一張照片。內容都是編的。 */
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
beforeEach(async () => { world = await newWorld() }, 60_000)
afterEach(() => world.close(), 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer })
const makeTable = async (cars: string[] = ['小貨車', '休旅車', '轎車']) => {
  await world.call('POST', '/tables', { name: '車子規格', fields: [{ name: '車型', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '排氣量', kind: 'number' }] })
  for (const [i, 車型] of cars.entries()) await world.call('POST', '/tables/車子規格/rows', { values: { 車型, 排氣量: 1800 + i * 200 } })
}
const upload = async (n: number): Promise<string> => (await world.call('POST', '/images', { data: photo(n).toString('base64') })).value
const saved = async (): Promise<(string | null)[]> => (await world.call('POST', '/tables/車子規格/query', { match: 'all', filters: [], sorts: [], search: '', limit: 500, offset: 0 })).rows.map((r: { values: Record<string, string | null> }) => r.values.照片)
const go = async (page: Page) => {
  const menu = page.getByRole('button', { name: '所有表格', exact: true })
  if (await menu.isVisible() && !await page.locator('.sidebar[data-open=true]').count()) await menu.click()
  await page.locator('.sidebar').getByText('車子規格', { exact: true }).click()
  await page.getByRole('heading', { name: '車子規格' }).waitFor()
}
const cell = (page: Page, r: number, c: number) => page.locator(`[data-cell="${r}-${c}"]`)
const drawn = (page: Page, within: string) => page.locator(`${within} img`).evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length)
/** 照片在第幾欄；第一欄是車型。 */
const PHOTO = 1

test('選檔案、貼上、拖進來都能放圖片，點一下放大，復原與拿掉', { timeout: 60_000 }, async () => {
  await makeTable()
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  await go(page)
  // 選檔案：手機拍的照片會先縮小。
  await cell(page, 0, PHOTO).click()
  await cell(page, 0, PHOTO).locator('.arrow').click()
  await page.locator('.picture-input').waitFor()
  await shot(page, 'edit')
  const big = photo(1, 2600, 1700, true)
  expect(big.length).toBeGreaterThan(2 * 1024 * 1024)
  await page.locator('.picture-input input[type=file]').setInputFiles(file('IMG_1.png', big))
  await cell(page, 0, PHOTO).locator('img').waitFor()
  await expect.poll(async () => (await saved())[0]).toMatch(/^tabloom:image\//)
  const stored = (await world.pool.query('select octet_length(data) as big, octet_length(thumb) as small from tabloom.images')).rows[0]
  expect(stored.big).toBeLessThan(2 * 1024 * 1024)
  expect(stored.small).toBeLessThan(200 * 1024)

  // 貼上：剪貼簿裡只有圖片。
  await cell(page, 1, PHOTO).click()
  await page.evaluate(async (bytes) => {
    const at = new DataTransfer()
    at.items.add(new File([new Uint8Array(bytes)], 'image.png', { type: 'image/png' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: at, bubbles: true, cancelable: true }))
  }, [...photo(2)])
  await cell(page, 1, PHOTO).locator('img').waitFor()

  // 從桌面拖進來。
  const drop = async (r: number, c: number, name: string, type: string, bytes: Buffer) => {
    const data = await page.evaluateHandle(([b, n, t]) => { const at = new DataTransfer(); at.items.add(new File([new Uint8Array(b as number[])], n as string, { type: t as string })); return at }, [[...bytes], name, type] as const)
    for (const event of ['dragover', 'drop']) await cell(page, r, c).dispatchEvent(event, { dataTransfer: data })
  }
  await drop(2, PHOTO, 'a.png', 'image/png', photo(3))
  await cell(page, 2, PHOTO).locator('img').waitFor()
  expect(new Set(await saved()).size).toBe(3)
  // 放錯地方、放錯東西，都說得出為什麼。
  await drop(2, 0, 'a.png', 'image/png', photo(4))
  await page.getByText('「車型」不是圖片欄位').waitFor()
  await drop(2, PHOTO, 'a.pdf', 'application/pdf', Buffer.from('x'))
  await page.getByText('這一欄放的是圖片，這個檔案不是').waitFor()
  await drop(2, PHOTO, 'a.png', 'image/png', Buffer.from('壞掉的圖'))
  await page.getByText('這不是看得懂的圖片').waitFor()
  await shot(page, 'grid')

  // 點一下放大。
  await cell(page, 0, PHOTO).locator('.thumb').click()
  await page.getByRole('heading', { name: '小貨車：照片' }).waitFor()
  await expect.poll(() => drawn(page, 'dialog[open]')).toBe(1)
  await shot(page, 'big')
  await page.getByRole('button', { name: '關閉', exact: true }).click()

  // 複製到別格還是同一張；清掉可以復原。
  await cell(page, 0, 0).click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+v')
  await expect.poll(async () => { const [a, b] = await saved(); return a === b }).toBe(true)
  // 存檔的回應晚一點到：還沒收到就按復原，也要還原剛清掉的，不是更早的那一步。
  await page.evaluate(() => { const real = window.fetch; window.fetch = async (...a) => { const res = await real(...a); if (String(a[0] instanceof Request ? a[0].url : a[0]).endsWith('/changes')) await new Promise((done) => setTimeout(done, 400)); return res } })
  await page.keyboard.press('Delete')
  await expect.poll(async () => (await saved())[1]).toBeNull()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await saved())[1]).toMatch(/^tabloom:image\//)

  // 打開整筆：看得到、換得掉、拿得掉。
  await cell(page, 2, 0).click()
  await page.keyboard.press('Space')
  await page.locator('.panel .picture-input img').waitFor()
  await shot(page, 'panel')
  await page.locator('.panel').getByRole('button', { name: '拿掉' }).click()
  await page.locator('.panel').getByRole('button', { name: '儲存' }).click()
  await expect.poll(async () => (await saved())[2]).toBeNull()
})

test('圖片打不開時說清楚，不影響其他格', { timeout: 40_000 }, async () => {
  await makeTable()
  const ref = await upload(1), { rows } = await world.call('POST', '/tables/車子規格/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })
  const lost = await upload(77), values = [ref, lost, 'https://gone.tabloom.example/a.jpg']
  await world.call('POST', '/tables/車子規格/changes', { update: rows.map((r: { id: string }, i: number) => ({ id: r.id, values: { 照片: values[i] } })) })
  await world.pool.query('delete from tabloom.images where hash = $1', [lost.split('/')[1]])
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  await page.route('https://gone.tabloom.example/**', (route) => route.fulfill({ status: 404, body: '' }))
  await go(page)
  await cell(page, 0, PHOTO).locator('img').waitFor()
  await expect.poll(() => page.locator('.grid').getByText('圖片打不開').count()).toBe(2)
  await shot(page, 'broken')
  // 打不開的那一格還是能換一張。
  await cell(page, 1, PHOTO).click()
  await cell(page, 1, PHOTO).locator('.arrow').click()
  await page.locator('.picture-input input[type=file]').setInputFiles(file('a.png', photo(5)))
  await expect.poll(async () => (await saved())[1]).not.toBe(values[1])
  // 上傳失敗時說原因，格子的內容不變。
  await page.route('**/images', async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.abort() })
  await cell(page, 2, PHOTO).click()
  await cell(page, 2, PHOTO).locator('.arrow').click()
  await page.locator('.picture-input input[type=file]').setInputFiles(file('a.png', photo(6)))
  await page.locator('.picture-input .error').waitFor()
  expect((await saved())[2]).toBe(values[2])
  // 傳到一半就去改別格：那一格不會被關掉，失敗了也會說。
  await page.locator('.picture-input input[type=file]').setInputFiles(file('a.png', photo(6)))
  await cell(page, 0, 0).dblclick()
  await page.getByText('的圖片沒有放進去').waitFor()
  await expect.poll(() => cell(page, 0, 0).locator('.editor').count()).toBe(1)
})

test('只能看的人看得到、放得大，不能改', { timeout: 40_000 }, async () => {
  await makeTable(['小貨車'])
  const { rows: [r] } = await world.call('POST', '/tables/車子規格/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })
  await world.call('POST', '/tables/車子規格/changes', { update: [{ id: r.id, values: { 照片: await upload(1) } }] })
  const page = await world.open(browser, { as: 'view' })
  page.setDefaultTimeout(8000)
  await go(page)
  await cell(page, 0, PHOTO).locator('img').waitFor()
  expect(await cell(page, 0, PHOTO).locator('.arrow').count()).toBe(0)
  await cell(page, 0, PHOTO).locator('.thumb').click()
  await expect.poll(() => drawn(page, 'dialog[open]')).toBe(1)
  await page.getByRole('button', { name: '關閉', exact: true }).click()
  await cell(page, 0, 0).click()
  await page.locator('.panel output img').waitFor()
  expect(await page.locator('.panel .picture-input').count()).toBe(0)
})

test('手機上看得到、放得大，也能拍照上傳', { timeout: 60_000 }, async () => {
  await makeTable()
  const { rows: [r] } = await world.call('POST', '/tables/車子規格/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })
  await world.call('POST', '/tables/車子規格/changes', { update: [{ id: r.id, values: { 照片: await upload(1) } }] })
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  await go(page)
  await page.locator('.cards img').first().waitFor()
  expect(await problems(page)).toEqual([])
  await shot(page, 'phone')
  await page.locator('.cards .thumb').first().tap()
  await expect.poll(() => drawn(page, 'dialog[open]')).toBe(1)
  expect(await problems(page)).toEqual([])
  await shot(page, 'phone-big')
  await page.getByRole('button', { name: '關閉', exact: true }).tap()
  await page.locator('.card').nth(1).tap()
  await page.locator('.panel').getByText('拍照或選圖片').waitFor()
  expect(await problems(page)).toEqual([])
  await page.locator('.panel .picture-input input[type=file]').setInputFiles(file('IMG.png', photo(7, 3000, 2000, true)))
  await page.locator('.panel .picture-input img').waitFor()
  await shot(page, 'phone-panel')
  await page.locator('.panel').getByRole('button', { name: '儲存' }).tap()
  await expect.poll(async () => (await saved())[1]).toMatch(/^tabloom:image\//)
})

test('三百張照片：捲到才讀，一次不會全部下載', { timeout: 90_000 }, async () => {
  await world.call('POST', '/tables', { name: '車子規格', fields: [{ name: '車型', kind: 'text' }, { name: '照片', kind: 'image' }] })
  const refs = await Promise.all(Array.from({ length: 300 }, (_, i) => upload(i)))
  await world.call('POST', '/tables/車子規格/import', { fields: ['車型', '照片'], rows: refs.map((r, i) => [`車 ${i + 1}`, r]), check: false, acceptLoss: 0, timeZone: 'Asia/Taipei' })
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  let read = 0
  page.on('request', (r) => { if (r.url().endsWith('/images/read')) read += r.postDataJSON().images.length })
  await go(page)
  await cell(page, 0, PHOTO).locator('img').waitFor()
  await page.waitForTimeout(800)
  expect(read).toBeGreaterThan(5)
  expect(read).toBeLessThan(40)
  const first = read
  await page.locator('.grid').evaluate((g) => { g.scrollTop = 3000 })
  await expect.poll(() => read).toBeGreaterThan(first + 5)
  await shot(page, 'many')
  expect(read).toBeLessThan(80)
  // 捲回來不用再讀一次。
  await page.waitForTimeout(500)
  const before = read
  await page.locator('.grid').evaluate((g) => { g.scrollTop = 0 })
  await page.waitForTimeout(500)
  expect(read).toBe(before)
})

test('從 Excel 匯入車子規格表，照片跟著進來；同一份再匯入一次不會變', { timeout: 90_000 }, async () => {
  const cars = ['小貨車', '休旅車', '轎車', '跑車', '電動車'], book = (n: number) => xlsx([{
    name: '規格', rows: [line('車輛規格總表'), line('車型', '照片', '排氣量', '座位'), ...cars.slice(0, n).map((c, i) => line(c, '', 1600 + i * 200, 5))].join(''),
    pictures: [{ data: photo(90), from: [0, 3], to: [0, 3] }, ...cars.slice(0, n).map((_, i) => ({ data: photo(i, i ? 240 : 2400, i ? 160 : 1600, !i), from: [i + 2, 1] as [number, number], to: [i + 2, 1] as [number, number] }))],
  }])
  const page = await world.open(browser)
  page.setDefaultTimeout(15_000)
  const pick = async (n: number) => {
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '匯入 Excel 或 CSV' }).click()
    await page.locator('dialog input[type=file]').setInputFiles({ name: '車子規格.xlsx', mimeType: 'application/octet-stream', buffer: book(n) })
  }
  await pick(4)
  await page.getByText('有 4 張圖片，會一起放進「照片」').waitFor()
  await expect.poll(() => drawn(page, '.read-preview')).toBe(4)
  await shot(page, 'import')
  await page.getByRole('button', { name: '檢查', exact: true }).click()
  await page.getByRole('button', { name: '匯入 4 筆' }).click()
  await page.getByRole('heading', { name: '車子規格' }).waitFor()
  await expect.poll(() => drawn(page, '.grid')).toBe(4)
  await shot(page, 'imported')
  const first = await saved()
  expect(new Set(first).size).toBe(4)
  expect((await world.pool.query('select count(*)::int as n from tabloom.images')).rows[0].n).toBe(4)

  // 下個月多了一台車：只有新的那一筆。
  await pick(5)
  await page.getByRole('button', { name: '放進「車子規格」' }).click()
  await page.getByRole('button', { name: '檢查', exact: true }).click()
  await page.getByRole('button', { name: '更新原有的資料' }).click()
  await page.locator('.tallies').getByText('1 只在名單上').waitFor()
  await shot(page, 'merge')
  await page.getByRole('button', { name: '更新表格' }).click()
  await expect.poll(async () => (await saved()).length).toBe(5)
  expect((await saved()).slice(0, 4)).toEqual(first)
})

test('等同意的照片與附件，要同意的人先看得到再決定', { timeout: 60_000 }, async () => {
  await makeTable()
  await world.call('POST', '/tables/車子規格/fields', { name: '規格書', kind: 'file' })
  const member = await world.open(browser, { as: 'edit' }), owner = await world.open(browser)
  for (const p of [member, owner]) p.setDefaultTimeout(8000)
  await world.call('PUT', '/tables/車子規格/gate', { fields: 'all', add: true, del: true, only: null, people: [] })
  await member.reload()
  await go(member)
  for (const [c, name, body] of [[PHOTO, '小貨車.png', photo(3)], [3, '小貨車規格.pdf', Buffer.from('編的規格書')]] as const) {
    await cell(member, 0, c).click(); await member.keyboard.press('Enter')
    await cell(member, 0, c).locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: body })
    await cell(member, 0, c).getByText('等同意').waitFor()
    if (c === PHOTO) await member.keyboard.press('Escape')
  }
  await owner.reload()
  await owner.locator('.find-button', { hasText: '要處理的' }).click()
  const list = owner.getByRole('region', { name: '等你同意的' })
  await list.locator('.asked').waitFor()
  await expect.poll(() => drawn(owner, '.asked')).toBe(1)
  await shot(owner, 'asked')
  await list.locator('.asked img').click()
  await expect.poll(() => drawn(owner, 'dialog')).toBe(1)
  await owner.keyboard.press('Escape')
  const [download] = await Promise.all([owner.waitForEvent('download'), list.getByText('小貨車規格.pdf').click()])
  expect(download.suggestedFilename()).toBe('小貨車規格.pdf')
  await list.getByRole('button', { name: '同意', exact: true }).click()
  await expect.poll(async () => (await saved())[0]).toMatch(/^tabloom:image\//)
})
