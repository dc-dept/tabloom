import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 料件結構：從成品展開到最底層，改台數、反查、擋下繞一圈的，電腦與手機都做得到。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

const SHOTS = process.env.LOOKS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
async function start(as?: 'view', phone = false) {
  const world = await newWorld({ demo: false })
  await world.call('POST', '/templates', { template: 'bom', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
  const page = await world.open(browser, { as, phone })
  page.setDefaultTimeout(6000)
  return { page, world, stop: async () => { await page.context().close(); await world.close() } }
}
const ends = (page: Page) => page.getByRole('region', { name: '最底層總共要' }).locator('tbody tr').allInnerTexts().then((rows) => rows.map((r) => r.replace(/\s+/g, ' ').trim()))

test('電腦：展開到最底層，改成 50 台，反查螺栓；圈存不進去', { timeout: 90_000 }, async () => {
  const { page, world, stop } = await start()
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.side-together button', { hasText: '一層一層展開' }).click()
    await page.getByRole('heading', { name: /^增壓泵 B/ }).waitFor()
    await page.getByRole('button', { name: /^離心泵 A/ }).click()
    await page.getByRole('heading', { name: /^離心泵 A/ }).waitFor()
    await expect.poll(() => ends(page)).toEqual(expect.arrayContaining([expect.stringMatching(/^六角螺栓.*用在 2 個地方，已加在一起 12 個$/), expect.stringMatching(/^潤滑脂.* 0\.05 公斤$/)]))
    const steps = page.getByRole('region', { name: '一層一層' })
    expect(await steps.locator('tbody tr').count()).toBe(12)
    await page.getByLabel('做幾個').fill('50')
    await expect.poll(() => ends(page)).toEqual(expect.arrayContaining([expect.stringMatching(/600 個$/), expect.stringMatching(/2\.5 公斤$/)]))
    await shot(page, '料件結構-電腦')
    await steps.getByRole('button', { name: '轉子組的下一層' }).click()
    await expect.poll(() => steps.locator('tbody tr').count()).toBe(7)
    await page.reload()
    await expect.poll(() => page.getByLabel('做幾個').inputValue()).toBe('50')

    await page.getByRole('searchbox', { name: '找' }).fill('PT-901')
    await page.getByRole('button', { name: /^六角螺栓/ }).click()
    await page.getByText('下面沒有東西，它就是最底層。').waitFor()
    await page.getByRole('link', { name: '用在哪裡' }).click()
    await expect.poll(() => page.getByRole('region', { name: '最上層每一個用' }).locator('tbody tr').allInnerTexts().then((r) => r.map((x) => x.replace(/\s+/g, ' ').trim()))).toEqual(['離心泵 A PUMP-A 12 個', '增壓泵 B PUMP-B 12 個'])
    await shot(page, '料件結構-反查')

    // 從一筆料件直接過來。
    await page.getByRole('region', { name: '最上層每一個用' }).getByRole('link', { name: '離心泵 A' }).click()
    await page.getByLabel('單筆資料').getByRole('link', { name: '一層一層展開' }).click()
    await page.getByRole('heading', { name: /^離心泵 A/ }).waitFor()
    expect(await page.getByRole('link', { name: '包含哪些' }).getAttribute('aria-current')).toBe('page')

    // 別的程式直接寫進去的圈，說出是哪一圈。
    await world.pool.query(`insert into public."範本-用料表" ("項次", "上層", "用料", "用量") select '99', a.id, b.id, 1 from public."範本-料件" a, public."範本-料件" b where a."品名" = '軸承' and b."品名" = '轉子組'`)
    await page.reload()
    await page.getByText('繞一圈又用到自己，所以算不出用量').waitFor()
    await shot(page, '料件結構-繞一圈')
  } finally { await stop() }
})

test('手機：挑成品、打開一層、看合計；沒有往右溢出', { timeout: 90_000 }, async () => {
  const { page, stop } = await start('view', true)
  try {
    await page.goto(page.url().split('#')[0]! + `#${await page.evaluate(() => location.hash.slice(1).split('/')[0])}/${encodeURIComponent('範本-料件')}?bom=${encodeURIComponent('範本-用料表')}`)
    await page.getByRole('button', { name: /^離心泵 A/ }).click()
    await page.getByRole('button', { name: '轉子組的下一層' }).click()
    await page.getByRole('button', { name: '主軸組的下一層' }).click()
    await page.getByRole('region', { name: '一層一層' }).getByText('每個用 0.05').waitFor()
    await shot(page, '料件結構-手機')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '‹ 換一個' }).click()
    await page.getByRole('button', { name: /^增壓泵 B/ }).waitFor()
  } finally { await stop() }
})
