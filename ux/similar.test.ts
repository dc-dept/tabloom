import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
const load = (name: string, fields: string[], rows: string[][], more = {}) => world.call('POST', '/import', { name, fields, kinds: fields.map((f) => (/日/.test(f) ? 'date' : 'text')), rows, check: false, timeZone: 'Asia/Taipei', ...more })
beforeAll(async () => {
  browser = await launch(); world = await newWorld()
  await load('設備清冊', ['品名', '財產編號', '類別', '保管人', '放置地點', '購入日期'], [['投影機 A', 'EQ-001', '影音', '林小姐', '3 樓櫃子', '2024/3/1'], ['示波器', 'EQ-002', '量測', '陳先生', '實驗室', '2023/8/15'], ['標籤機', 'EQ-003', '文具', '黃小姐', '2 樓櫃子', '2025/1/9'], ['相機', 'EQ-004', '影音', '林小姐', '1 樓', '2025/2/9']])
  await load('薪資調整', ['姓名', '工號', '調整金額'], [['密甲', '密9001', '密7777']])
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const start = async (page: Page, how: string) => { page.setDefaultTimeout(8000); await page.getByRole('button', { name: /新增表格/ }).first().click(); await page.getByText(how, { exact: true }).click() }
const note = (page: Page) => page.getByRole('status', { name: '已經有類似的表' })

test('從空白開始：打完名稱就看到那張表的樣子，可以直接去用，也可以不理它', { timeout: 60_000 }, async () => {
  const page = await world.open(browser), dialog = page.locator('dialog')
  await start(page, '從空白開始')
  await dialog.getByLabel('表格名稱').fill('儀器清單')
  await note(page).getByText('已經有「設備清冊」').waitFor()
  await note(page).getByRole('cell', { name: '示波器' }).or(note(page).getByRole('cell', { name: '投影機 A' })).first().waitFor()
  await shot(page, '1-new')
  await dialog.getByLabel('欄位 1', { exact: true }).fill('儀器名稱'); await dialog.getByLabel('欄位 2', { exact: true }).fill('保管人')
  await expect.poll(() => note(page).locator('th[data-same]').allInnerTexts()).toEqual(['品名', '保管人'])
  await shot(page, '2-fields')
  // 不擋：關掉或不理它都能建。
  await note(page).getByRole('button', { name: /不是同一種/ }).click()
  expect(await note(page).count()).toBe(0)
  await dialog.getByLabel('表格名稱').fill('設備')
  expect(await dialog.getByRole('button', { name: '建立表格' }).isEnabled()).toBe(true)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' }).catch(() => page.reload())

  await start(page, '從空白開始')
  await dialog.getByLabel('表格名稱').fill('活動報名')
  await page.waitForTimeout(900)
  expect(await note(page).count()).toBe(0)
  await dialog.getByLabel('表格名稱').fill('2026 設備一覽表')
  await note(page).getByRole('button', { name: '去用「設備清冊」' }).click()
  await page.getByRole('heading', { name: '設備清冊' }).waitFor()
  expect(await dialog.count()).toBe(0)
})

test('匯入、貼上、範本：都會先看到，可以直接放進那張表', { timeout: 90_000 }, async () => {
  const page = await world.open(browser), dialog = page.locator('dialog')
  await start(page, '匯入 Excel 或 CSV')
  await page.locator('input[type=file]').setInputFiles({ name: '桌上的東西.csv', mimeType: 'text/csv', buffer: Buffer.from('東西,號碼,誰保管\n投影機 A,EQ-001,林小姐\n示波器,EQ-002,陳先生\n標籤機,EQ-003,黃小姐\n冰箱,EQ-009,黃小姐') })
  await note(page).getByText('4 筆裡有 3 筆已經在裡面').waitFor()
  await shot(page, '3-import')
  await note(page).getByRole('button', { name: '放進「設備清冊」' }).click()
  await dialog.getByRole('heading', { name: '匯入檔案到「設備清冊」' }).waitFor()
  await page.keyboard.press('Escape'); await page.reload()

  await page.evaluate(() => navigator.clipboard.writeText('器材\t負責人\n幕布\t林小姐\n白板\t陳先生'))
  await start(page, '貼上資料'); await page.keyboard.press('Control+v')
  await page.getByLabel('新表的名稱').fill('設備').catch(() => {})
  await page.waitForTimeout(1000)
  await shot(page, '4-paste')
  await page.reload()

  await start(page, '從範本開始')
  await dialog.getByPlaceholder(/例如：借東西/).fill('設備')
  await page.waitForTimeout(1200)
  await shot(page, '5-template')
  await dialog.getByText('已經有「設備清冊」').waitFor()
})

test('沒有權限的表：看得到有這張、哪幾欄相近、找誰，看不到內容；搜尋也一樣', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { as: 'edit' })
  const { members } = await world.call('GET', '/members')
  const me = members.find((m: { email: string }) => m.email === 'reader@example.com').userId
  await world.call('PUT', `/members/${me}/limits/薪資調整`, { match: 'all', filters: [], hidden: true })
  await page.reload(); page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: /找所有表格|搜尋所有表格|找資料/ }).first().click()
  await page.getByLabel('在所有表格裡找').fill('薪資')
  await page.getByText('已經有「薪資調整」').waitFor()
  await page.getByText('me@example.com').first().waitFor()
  await shot(page, '6-find')
  expect(await page.locator('.find').innerText()).not.toContain('密')
  await world.call('PATCH', `/members/${me}`, { access: 'edit' })
  await page.reload(); await start(page, '從空白開始')
  await page.locator('dialog').getByLabel('表格名稱').fill('調薪')
  for (const [i, f] of ['姓名', '工號', '調整金額'].entries()) await page.locator('dialog').getByLabel(`欄位 ${i + 1}`, { exact: true }).fill(f)
  await note(page).getByText('你還看不到內容').waitFor()
  expect(await note(page).locator('.same-fields span').allInnerTexts()).toEqual(['姓名', '工號', '調整金額'])
  await shot(page, '7-locked')
  await note(page).getByRole('button', { name: '複製要傳給負責人的話' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('開放「薪資調整」給我看')
})

test('手機上也看得到', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: /新增表格/ }).first().tap(); await page.getByText('從空白開始', { exact: true }).tap()
  await page.locator('dialog').getByLabel('表格名稱').fill('設備清單')
  await note(page).getByText('已經有「設備清冊」').waitFor()
  await page.waitForTimeout(500)
  await shot(page, '8-phone')
})

test('範本：每一張表都看，建立過一次之後還是會提醒；看不到的表也算', { timeout: 90_000 }, async () => {
  const page = await world.open(browser), dialog = page.locator('dialog')
  const pick = async () => { await start(page, '從範本開始'); await dialog.getByPlaceholder(/例如：借東西/).fill('專案進度'); await dialog.getByRole('button', { name: '專案進度' }).click() }
  await pick()
  await note(page).getByText('已經有「專案」').waitFor()
  await shot(page, '9-template-new')
  await dialog.getByRole('button', { name: '用這個範本' }).click()
  await dialog.waitFor({ state: 'detached', timeout: 20_000 })
  await page.reload(); await pick()
  await dialog.getByText('已經建立過').waitFor()
  await note(page).getByText('已經有「專案」').waitFor()
  // 範本自己建的那幾張不算。
  expect(await note(page).innerText()).not.toContain('範本-')
  await shot(page, '10-template-again')

  const other = await world.open(browser, { as: 'edit', email: 'maker@example.com' })
  // 範本的第二張表和他看不到的表像，一樣要說，但只說表名、相近的欄位和負責人。
  await load('拜訪登記', ['客戶', '拜訪日期', '談了什麼'], [['密客戶', '2026/1/2', '密內容']])
  const { members } = await world.call('GET', '/members')
  const me = members.find((m: { email: string }) => m.email === 'maker@example.com').userId
  await world.call('PUT', `/members/${me}/limits/拜訪登記`, { match: 'all', filters: [], hidden: true })
  await other.reload()
  await start(other, '從範本開始')
  await other.locator('dialog').getByPlaceholder(/例如：借東西/).fill('客戶與商機')
  await other.locator('dialog').getByRole('button', { name: '客戶與商機' }).click()
  await note(other).getByText('已經有「拜訪登記」').waitFor()
  await shot(other, '11-template-locked')
  await other.setViewportSize({ width: 390, height: 780 })
  await note(other).getByText('已經有「拜訪登記」').waitFor()
  await shot(other, '13-template-phone')
  expect(await note(other).locator('.locked').innerText()).not.toContain('密')
})

test('設定完全不給看時，先說清楚對方建類似的表會知道有這張', { timeout: 60_000 }, async () => {
  const page = await world.open(browser); page.setDefaultTimeout(8000)
  await page.getByRole('button', { name: /邀請同事、設定權限/ }).click()
  await page.getByRole('button', { name: /^已經在用的人/ }).click()
  await page.getByRole('button', { name: /看得到|限制|哪些資料/ }).first().click()
  await page.getByLabel('哪一張表').selectOption('薪資調整')
  await page.getByLabel('完全不給看這張表').check()
  await page.getByText('但要建類似的表時會知道有「薪資調整」').waitFor()
  await shot(page, '12-hide')
})
