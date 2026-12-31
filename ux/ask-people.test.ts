import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('請每個人確認：列出還沒回覆的人與剩幾筆，複製得到提醒的話；手機上本人看得到每一欄', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  const shot = async (page: { screenshot: (o: object) => Promise<unknown> }, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
  try {
    const cols = ['地點', '備註', '編號', '廠牌', '型號', '用途', '樓層', '部門', '保固', '狀況', '配件', '最後一欄']
    await world.call('POST', '/tables', { name: '保管', fields: [{ name: '名稱', kind: 'text' }, { name: '保管人 email', kind: 'text' }, ...cols.map((name) => ({ name, kind: 'text' }))] })
    for (const [名稱, who] of [['投影機', 'reader@example.com'], ['相機', 'reader@example.com'], ['腳架', 'amy@example.com'], ['白板']]) await world.call('POST', '/tables/保管/rows', { values: { 名稱, ...(who && { '保管人 email': who }), 最後一欄: '看得到' } })
    await world.addMember('view', 'amy@example.com')
    await world.call('PUT', '/tables/保管/ask', { field: '保管人 email', message: '請看一下' })

    const reader = await world.open(browser, { as: 'view', phone: true })
    reader.setDefaultTimeout(8000)
    await reader.locator('.sidebar').getByText('保管', { exact: true }).click()
    const mine = reader.getByRole('dialog')
    await mine.locator('.my-row').waitFor()
    // 只有整個視窗會捲，清單自己不會在中間被切斷。
    expect(await mine.locator('.my-row').evaluate((d) => d.scrollHeight <= d.clientHeight + 1)).toBe(true)
    await shot(reader, 'mine')
    await mine.getByRole('button', { name: '有要改的' }).click()
    await mine.getByLabel('地點', { exact: true }).fill('三樓')
    await mine.getByRole('button', { name: '送出' }).click()

    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('保管', { exact: true }).click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.locator('.menu').getByText('請每個人確認自己的資料').click()
    const people = page.getByRole('list', { name: '還沒回覆的人' }).getByRole('listitem')
    await people.first().waitFor()
    expect((await people.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).toSorted()).toEqual(['amy 腳架 還有 1 筆', 'reader 相機 還有 1 筆'])
    await page.getByText('reader 說的').waitFor()
    await page.getByText('沒有人可以問的（1 筆）').waitFor()
    await shot(page, 'progress')
    await page.getByRole('button', { name: /^複製提醒的話/ }).click()
    const text = await page.evaluate(() => navigator.clipboard.readText())
    expect(text).toContain('・reader，還有 1 筆')
    expect(text.split('\n').at(-1)).toMatch(/^http.*#/)
  } finally { await world.close() }
})
