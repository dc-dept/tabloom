import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 從對話傳檔案與圖片：打開 AI 給的上傳連結、放進去、AI 讀完送回來、看過按「對」，之後每一筆都查得到是從哪一份來的。內容都是編的。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test.each([['電腦', false], ['手機', true]] as const)('%s：傳照片與 Excel，AI 整理好，確認時看得到圖與出處', { timeout: 90_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '庫存', kind: 'number' }] })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['零件'], write: true, create: false, days: 30 }) as { token: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(6_000)
  const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/originals-${name}-${device}.png` }) }
  try {
    const { upload } = await w.call('POST', '/files/find', {}, token) as { upload: string }
    await page.evaluate((to) => { location.hash = to }, upload.split('#')[1]!)
    const files = page.locator('dialog', { has: page.getByRole('heading', { name: '檔案', exact: true }) })
    await files.getByText('還沒有傳過檔案').waitFor()
    await files.locator('input[type=file]').setInputFiles([{ name: '葉輪.png', mimeType: 'image/png', buffer: PNG }, { name: '零件清單.csv', mimeType: 'text/csv', buffer: Buffer.from('品名,庫存\n葉輪,4\n軸封,12\n') }])
    await files.getByRole('button', { name: '下載「零件清單.csv」' }).waitFor()
    await files.getByRole('button', { name: '零件清單.csv', exact: true }).click()
    await files.getByText('葉輪 | 4').waitFor()
    await shot('files')
    expect(await problems(page)).toEqual([])

    // AI 這一邊：找到剛傳的、讀內容、送出要新增的。
    const { files: all } = await w.call('POST', '/files/find', {}, token) as { files: { file: string; name: string }[] }
    const id = (name: string) => all.find((f) => f.name === name)!.file
    expect((await w.call('POST', '/files/open', { file: id('零件清單.csv') }, token) as { text: string }).text).toContain('軸封 | 12')
    const { link } = await w.call('POST', '/tables/零件/rows', { file: id('零件清單.csv'), rows: [{ values: [{ field: '品名', value: '葉輪' }, { field: '庫存', value: '4' }, { field: '照片', value: `檔案:${id('葉輪.png')}` }], source: '葉輪 | 4' }] }, token) as { link: string }
    await page.evaluate((to) => { location.hash = to }, link.split('#')[1]!)
    const review = page.locator('dialog', { hasText: '想新增' })
    await review.getByText('還沒新增').waitFor()
    await review.getByRole('img', { name: '葉輪.png' }).waitFor()
    await review.getByRole('button', { name: '下載「零件清單.csv」' }).waitFor()
    await shot('review')
    await review.getByRole('button', { name: '對', exact: true }).click()
    await page.getByText('新增了 1 筆').waitFor()

    // 打開那一筆，看得到是從哪些檔案來的。
    const { rows } = await w.call('POST', '/tables/零件/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }) as { rows: { id: string }[] }
    await page.evaluate((to) => { location.hash = to }, `${upload.split('#')[1]!.split('?')[0]}/${encodeURIComponent('零件')}?row=${rows[0]!.id}`)
    const from = page.locator('.from-files')
    await from.getByText('零件清單.csv').waitFor()
    await from.scrollIntoViewIfNeeded()
    expect((await from.innerText()).replace(/\s+/g, ' ')).toMatch(/從這些檔案來的.*葉輪 \| 4/)
    await shot('from')
  } finally { await page.context().close(); await w.close() }
})

test('從「檔案」把 Excel 放進表格；匯入後原檔留著，清掉之前說清楚會怎樣', { timeout: 90_000 }, async () => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'text' }] })
  const page = await w.open(browser, { home: true })
  page.setDefaultTimeout(6_000)
  try {
    await page.locator('.sidebar').getByRole('button', { name: '檔案', exact: true }).click()
    const files = page.locator('dialog', { has: page.getByRole('heading', { name: '檔案', exact: true }) })
    await files.locator('input[type=file]').setInputFiles([{ name: '新客戶.csv', mimeType: 'text/csv', buffer: Buffer.from('公司,電話\n山海工業,02-0000-0001\n日日企業,02-0000-0002\n') }])
    await files.getByRole('button', { name: '把「新客戶.csv」放進表格' }).click()
    const to = page.locator('dialog', { hasText: '匯入 Excel 或 CSV' })
    await to.getByLabel('表格名稱').waitFor()
    await to.getByRole('button', { name: /檢查/ }).click()
    await to.getByRole('button', { name: /^匯入/ }).click()
    await page.getByText('已匯入 2 筆').waitFor()
    await page.locator('.sidebar').getByRole('button', { name: '檔案', exact: true }).click()
    await files.getByText('放進了「新客戶」').waitFor()
    await files.getByLabel('找檔案裡的內容').fill('日日企業')
    await files.getByText('02-0000-0002').waitFor()
    await files.getByLabel('找檔案裡的內容').fill('')
    await files.getByRole('button', { name: '清掉「新客戶.csv」' }).click()
    await files.getByText('資料都還在，只是之後不能再打開這份原檔').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/originals-clear.png` })
  } finally { await page.context().close(); await w.close() }
})
