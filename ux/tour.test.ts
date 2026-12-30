import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { launch, newWorld } from './world.ts'

// 第一次進來時一步一步圈出畫面的導覽。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
beforeEach(async () => { world = await newWorld() })
afterEach(() => world.close())

const SHOTS = process.env.TOUR_SHOTS
/** 一路按「下一步」走完，記下每一步；圈起來的要在畫面裡，說明不能蓋住它。 */
async function walk(page: Page, name: string) {
  const tour = page.getByRole('dialog', { name: '認識畫面' }), titles: string[] = []
  for (;;) {
    await tour.waitFor()
    // 等圈和說明移到定位。
    await page.waitForTimeout(350)
    titles.push(await tour.getByRole('heading').innerText())
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${titles.length}.png` })
    const [ring, card, size] = [(await page.locator('.tour-ring').boundingBox())!, (await page.locator('.tour-card').boundingBox())!, page.viewportSize()!]
    expect(ring.width > 20 && ring.height > 20, `「${titles.at(-1)}」沒有圈到東西`).toBe(true)
    expect(card.x >= 0 && card.y >= 0 && card.x + card.width <= size.width && card.y + card.height <= size.height, `「${titles.at(-1)}」的說明超出畫面`).toBe(true)
    const apart = card.x >= ring.x + ring.width || ring.x >= card.x + card.width || card.y >= ring.y + ring.height || ring.y >= card.y + card.height
    expect(apart, `「${titles.at(-1)}」的說明蓋住圈起來的地方`).toBe(true)
    const done = tour.getByRole('button', { name: '知道了' })
    if (await done.count()) { await done.click(); await tour.waitFor({ state: 'detached' }); return titles }
    await tour.getByRole('button', { name: '下一步' }).click()
  }
}
const toured = async (email: string) => (await world.pool.query(`select display->'toured' as t from tabloom.users where email = $1`, [email])).rows[0].t

test('第一次進來自動帶一遍，走完回到首頁、不再出現；從「怎麼用」可以重看', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true })
  page.setDefaultTimeout(5000)
  expect(await walk(page, 'owner')).toEqual(['這裡是所有的表格', '不知道在哪張表，就按這裡', '一列就是一筆', '這張表和哪些表有關', '只看需要的那幾筆', '同一份資料，換個樣子看', '放進自己的清單', '忘了就按「怎麼用」'])
  await page.locator('.home').waitFor()
  await expect.poll(() => toured('me@example.com')).toBe(true)
  await page.reload(); await page.locator('.home').waitFor(); await page.waitForTimeout(600)
  expect(await page.locator('.tour').count()).toBe(0)
  await page.locator('.help-button:visible').click()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/help.png` })
  await page.getByRole('button', { name: /^帶我認識畫面/ }).click()
  await page.locator('.tour').waitFor()
  // 鍵盤也能前後走；Esc 就離開，回到原本的地方。
  await page.keyboard.press('ArrowRight'); await page.getByText('2 / 8').waitFor()
  await page.keyboard.press('ArrowLeft'); await page.getByText('1 / 8').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.home').waitFor()
})

test('手機上帶一遍：只圈看得到的，說明不超出畫面', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true, phone: true })
  page.setDefaultTimeout(5000)
  expect(await walk(page, 'phone')).toEqual(['所有的表格都在這裡', '一張卡片就是一筆', '這張表和哪些表有關', '只看需要的那幾筆', '同一份資料，換個樣子看', '忘了就按「怎麼用」'])
  await page.locator('.home').waitFor()
})

test('只能看的同事不會看到做不到的；跳過也算看過，上次停的畫面不受影響', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { as: 'view', home: true, tour: true })
  page.setDefaultTimeout(5000)
  const tour = page.locator('.tour')
  await tour.getByText('跳過也沒關係').waitFor()
  await tour.getByRole('button', { name: '下一步' }).click(); await tour.getByRole('button', { name: '下一步' }).click()
  await tour.getByRole('heading', { name: '一列就是一筆' }).waitFor()
  expect(await tour.innerText()).not.toContain('打字')
  await tour.getByRole('button', { name: '跳過' }).click()
  await page.locator('.home').waitFor()
  await expect.poll(() => toured('reader@example.com')).toBe(true)
  // 導覽打開的表不算是他自己看過的。
  expect((await world.pool.query(`select count(*)::int as n from tabloom.prefs where key like 'view:%'`)).rows[0].n).toBe(0)
})

test('從連結打開某一筆的人先不打擾，回到首頁才帶；中途按上一頁就停', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true })
  page.setDefaultTimeout(5000)
  await world.pool.query(`update tabloom.users set display = '{}'`)
  await page.goto('about:blank')
  await page.goto(`${world.origin}/#1/${encodeURIComponent('專案')}?row=1`)
  await page.locator('.panel').waitFor(); await page.waitForTimeout(600)
  expect(await page.locator('.tour').count()).toBe(0)
  await page.locator('.sidebar').getByText('首頁', { exact: true }).click()
  await page.locator('.tour').waitFor()
  await page.goBack()
  await page.locator('.tour').waitFor({ state: 'detached' })
})
