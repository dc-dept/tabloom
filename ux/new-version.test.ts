import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const NEWER = { id: 'abcdef012345', at: '2027-01-05T01:30:00.000Z', commit: 'abc1234' }
const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }) }
/** 換了新版：伺服器回答的版本和開著的這一頁不一樣。同事切回這個分頁時會馬上問。 */
const release = async (page: Page) => {
  await page.route('**/api/version', (route) => route.fulfill({ json: { version: NEWER } }))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}
const loads = (page: Page) => page.evaluate(() => performance.timeOrigin)

test('有新版時說一聲，按了才更新；填到一半的留著，沒存的先提醒', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    const bar = page.locator('.new-version'), first = await loads(page)
    // 平常看得到是哪一版，不出現提示。
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    expect(await page.locator('.menu-version').textContent()).toMatch(/^版本 20\d\d\/\d+\/\d+ \d\d:\d\d/)
    await shot(page, 'menu')
    await page.keyboard.press('Escape')
    expect(await bar.count()).toBe(0)

    await release(page)
    // 換版本的那幾秒，新舊兩份可能輪流回答，所以隔十秒再確認一次。
    await bar.getByText('網站有新版').waitFor({ timeout: 20_000 })
    await shot(page, 'desktop')
    expect(await loads(page)).toBe(first)

    // 問問看打到一半的不會留著，先提醒，不更新。
    await page.getByRole('button', { name: '問問看' }).click()
    const question = page.locator('main form input, main form textarea').first()
    await question.fill('哪些專案延後')
    await bar.getByRole('button', { name: '更新' }).click()
    await bar.getByText('還有打到一半的內容').waitFor()
    await shot(page, 'typing')
    expect(await question.inputValue()).toBe('哪些專案延後')
    await question.fill('')

    // 單筆資料填到一半的，更新之後接著填。
    await page.locator('.side-tables li button').first().click()
    await page.locator('.grid').waitFor()
    await page.locator('.grid [role=gridcell], .grid td').filter({ hasText: '山海精機' }).first().click()
    await page.keyboard.press('Space')
    await page.locator('.panel').getByLabel('聯絡人').fill('更新前打的')
    const at = page.url()
    await page.unroute('**/api/version')
    await bar.getByRole('button', { name: /更新/ }).click()
    await expect.poll(() => loads(page).catch(() => first)).not.toBe(first)
    await page.locator('.grid').waitFor()
    expect(page.url().split('/').slice(0, 5)).toEqual(at.split('/').slice(0, 5))
    await page.getByRole('button', { name: '繼續填' }).click()
    await expect.poll(() => page.locator('.panel').getByLabel('聯絡人').inputValue()).toBe('更新前打的')
    await shot(page, 'after')
    expect(await bar.count()).toBe(0)
  } finally { await world.close() }
})

test('舊的一頁送出新版看不懂的內容時，說要更新，不說格式', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { phone: true, home: true })
  page.setDefaultTimeout(8000)
  try {
    await page.route('**/api/version', (route) => route.fulfill({ json: { version: NEWER } }))
    await page.route('**/query', (route) => route.fulfill({ status: 400, json: { error: '請求格式不正確：body must NOT have additional properties' } }))
    await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.side-tables li button').first().click()
    await page.getByText('tabloom 剛換了新版').waitFor()
    await page.locator('.new-version').getByText('網站有新版').waitFor()
    await shot(page, 'phone')
    expect(await page.getByText('additional properties').count()).toBe(0)
  } finally { await world.close() }
})

test('換版本的那幾秒打開，程式檔載入不到時會自己再試，不是整頁空白', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    let missed = 0
    await page.route('**/assets/*.js', (route) => (missed++ < 2 ? route.fulfill({ status: 404, body: '' }) : route.continue()))
    await page.reload()
    await page.getByText('正在換成新版').waitFor()
    await page.locator('.grid').waitFor({ timeout: 20_000 })
    expect(missed).toBe(3)
  } finally { await world.close() }
})

test('重新啟動的幾秒內換到別張表，好了以後自己讀出來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  page.setDefaultTimeout(8000)
  try {
    await page.route('**/query', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502</h1>' }))
    await page.locator('.side-tables').getByText('專案', { exact: true }).click()
    await page.getByText('連不上伺服器').waitFor()
    await page.unroute('**/query')
    await page.getByText('連不上伺服器').waitFor({ state: 'detached' })
    await page.locator('.grid').getByText('山海精機').first().waitFor()
  } finally { await world.close() }
})
