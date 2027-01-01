import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 驗收留下的幾件小事：刪掉的畫面放得回來、交接找得到、提醒一按就做完、貼上的清單指出重複、自己的名稱不猜成從別張表挑。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
const shot = async (page: Page, phone: boolean, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${phone ? '手機' : '電腦'}-${name}.png` }) }
const day = (n: number) => new Date(Date.UTC(2026, 11, 28 + n)).toISOString().slice(0, 10)

test.each([['電腦', false], ['手機', true]] as const)('%s：提醒一按就做完、刪掉的畫面放得回來、從選單就能交接', { timeout: 90_000 }, async (_, phone) => {
  const world = await newWorld({ demo: false })
  await world.call('POST', '/tables', { name: '借用', fields: [{ name: '品名', kind: 'text' }, { name: '借用人', kind: 'text' }, { name: '應歸還日', kind: 'date' }, { name: '狀態', kind: 'select', options: ['借出中', '已歸還'] }] })
  for (const [品名, 借用人, n, 狀態] of [['投影機', '小明', -2, '借出中'], ['相機', '小明', 1, '借出中'], ['筆電', '小華', -3, '已歸還']] as const) await world.call('POST', '/tables/借用/rows', { values: { 品名, 借用人, 應歸還日: day(n), 狀態 } })
  await world.call('POST', '/tables/借用/views', { name: '該還的', config: { match: 'all', filters: [{ field: '應歸還日', op: 'within', value: '7' }], sorts: [], hidden: [], remind: true } })
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(8000)
  const menu = async (name: RegExp) => { await page.getByRole('button', { name: '表格選項' }).click(); await page.getByRole('button', { name }).click() }
  const go = async (name: string | RegExp) => { if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click(); await page.locator('.sidebar').getByRole('button', { name }).first().click() }
  try {
    // 已經歸還的不算；按一下就改好，數字跟著減，也能復原。
    await go(/^要處理的/)
    const card = page.locator('.todo-card', { hasText: '該還的' })
    await card.getByText('借用，2 筆').waitFor()
    expect(await card.getByText('筆電').count()).toBe(0)
    await shot(page, phone, '1-要處理的')
    await card.getByRole('button', { name: '「投影機」已歸還' }).click()
    await card.getByText('借用，1 筆').waitFor()
    expect((await world.pool.query('select 狀態 from 借用 where 品名 = $1', ['投影機'])).rows).toEqual([{ 狀態: '已歸還' }])
    await page.locator('.todo-done').getByRole('button', { name: '復原' }).click()
    await card.getByText('借用，2 筆').waitFor()

    // 刪掉的畫面：重新整理以後「復原」不見了，還是放得回來。
    await page.goto(`${world.origin}/#${(await world.pool.query('select id::text from tabloom.databases')).rows[0].id}/${encodeURIComponent('借用')}/${(await world.pool.query(`select id::text from tabloom.views where name = '該還的'`)).rows[0].id}`)
    await menu(/^刪除這個畫面/)
    await page.getByRole('button', { name: '刪除這個畫面' }).last().click()
    await page.getByText('已刪除畫面「該還的」').or(page.getByText('不再提醒「該還的」了')).first().waitFor()
    await page.reload()
    await menu(/^最近刪除的畫面/)
    await page.getByRole('button', { name: '放回「該還的」' }).waitFor()
    await shot(page, phone, '2-刪除的畫面')
    await page.getByRole('button', { name: '放回「該還的」' }).click()
    await page.getByText('「該還的」放回來了').waitFor()
    expect((await world.pool.query(`select config ->> 'remind' as remind from tabloom.views where name = '該還的'`)).rows).toEqual([{ remind: 'true' }])

    // 交接：先選誰，再看這個人在哪些表，選接手的人。
    await menu(/^交接給別人/)
    await page.getByText('這張表 2 筆').waitFor()
    await shot(page, phone, '3-交接誰的')
    await page.getByRole('button', { name: '交接「小明」負責的' }).click()
    await page.getByRole('heading', { name: '把「小明」負責的交給別人' }).waitFor()
    await page.getByText('一共換 2 筆').waitFor()
    await shot(page, phone, '4-交給誰')
    await page.locator('dialog').getByText('小華', { exact: true }).click()
    await page.getByRole('button', { name: '換 2 筆' }).click()
    await expect.poll(async () => (await world.pool.query('select 借用人 from 借用 group by 1')).rows).toEqual([{ 借用人: '小華' }])
  } finally { await page.context().close(); await world.close() }
})

test('貼上沒有編號的短清單，也指出兩種寫法與重複的；自己的名稱不猜成從別張表挑', { timeout: 60_000 }, async () => {
  const world = await newWorld({ demo: false })
  await world.call('POST', '/tables', { name: '設備', fields: [{ name: '名稱', kind: 'text' }] })
  await world.call('POST', '/tables/設備/rows', { values: { 名稱: '投影機' } })
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    await page.evaluate((t) => navigator.clipboard.writeText(t), '品名\t放在哪裡\n冷氣\t3樓\n冰箱\t三樓\n電扇\t二樓\n電扇\t二樓')
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '貼上資料' }).click()
    await page.keyboard.press('Control+v')
    const asked = page.getByRole('region', { name: '看起來重複的內容' })
    await asked.getByText(/當成同一個放在哪裡/).waitFor()
    await page.getByLabel('新表的名稱').fill('家電')
    await page.getByRole('button', { name: '建立並放入 4 筆' }).waitFor()
    await shot(page, false, '5-貼上')
    await asked.getByText(/有 1 筆和前面的一模一樣（電扇）/).click()
    await page.getByRole('button', { name: '建立並放入 3 筆' }).click()
    await page.getByRole('heading', { name: '家電' }).waitFor()
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByText('從空白開始').click()
    await page.getByLabel('欄位 1', { exact: true }).fill('設備名稱')
    const kind = page.getByLabel('欄位 1 的類型')
    await expect.poll(() => kind.inputValue()).toBe('link')
    await page.getByLabel('表格名稱').fill('實驗室設備')
    await expect.poll(() => kind.inputValue()).toBe('text')
    await shot(page, false, '6-新表')
  } finally { await page.context().close(); await world.close() }
})
