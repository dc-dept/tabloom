import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser } from 'playwright-core'
import { launch, newWorld } from './world.ts'

// 「怎麼用」每一則都能按「帶我看」，在畫面上一步一步圈出來；只看，不會改到資料。
/** 不適合帶著看的，以及為什麼；其他每一則都要有。 */
const TEXT_ONLY: Record<string, string> = {
  找不到要的資料: '要先找不到，那個按鈕才會出現',
  '收到連結，請我填資料': '要有人先傳連結過來',
  '收到連結，請我確認自己的資料': '要有人先傳連結過來',
  '改了卻寫著「等同意」': '要先有送出的修改才看得到',
  '同事說打不開、想要能看': '要看的是同事的畫面',
  用鍵盤填得更快: '就是一張按鍵表',
  '填錯資料庫時，搬到對的那一個': '有兩個以上的資料庫才有這個選項',
  檢查誰還能用這些資料: '入口就是這一則裡的按鈕',
}

/** 示範資料或這個人沒有，所以沒有「帶我看」。 */
const MISSING: Record<string, string> = { '值日、輪班：接著往下排': '示範資料沒有輪班的表', '草稿、正式和測試區差在哪': '改不了結構的人沒有那個選項' }

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
const SHOTS = process.env.TOUR_SHOTS

for (const [as, phone] of [[undefined, false], [undefined, true], ['edit', false], ['view', false], ['view', true]] as const) test(`${as === 'view' ? '只能看的同事' : as ? '可以改的同事' : '管理者'}${phone ? '，手機' : ''}：每一則都帶得到，圈得到東西`, { timeout: 420_000 }, async () => {
  const world = await newWorld(), page = await world.open(browser, { as, phone }), wrong: string[] = []
  try {
    page.setDefaultTimeout(15_000)
    page.on('console', (m) => { if (m.text().startsWith('TOUR SKIP')) wrong.push(m.text()) })
    const rows = async () => (await world.pool.query(`select (select count(*) from tabloom.views) + (select count(*) from tabloom.history) as n`)).rows[0].n
    const before = await rows(), tour = page.locator('.tour')
    const help = async () => {
      if (await page.locator('.help-more').isVisible()) await page.locator('.help-more').click()
      else if (!await page.locator('.help').isVisible()) await page.locator('.help-button:visible').last().click()
    }
    await page.goto(`${world.origin}/#1/${encodeURIComponent('專案')}`)
    await page.locator('.grid, .cards').first().waitFor()
    await help()
    const titles = await page.locator('.help .guide summary').allInnerTexts()
    expect(titles.length).toBeGreaterThan(8)
    for (const [i, title] of titles.entries()) {
      await help()
      const go = page.getByRole('button', { name: `帶我看「${title}」`, exact: true })
      if (!await go.count()) { if (!(title in TEXT_ONLY || title in MISSING && (title.startsWith('值日') || as))) wrong.push(`「${title}」沒有「帶我看」`); continue }
      await go.click()
      for (let n = 1; ; n++) {
        await page.locator('.tour[aria-busy=false]').waitFor()
        await page.waitForTimeout(260)
        const heading = await tour.getByRole('heading').innerText(), ring = (await page.locator('.tour-ring').boundingBox())!, card = (await page.locator('.tour-card').boundingBox())!, size = page.viewportSize()!
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${as ?? 'owner'}${phone ? '-phone' : ''}-${String(i).padStart(2, '0')}-${n}.png` })
        if (ring.width <= 20 || ring.height <= 14) wrong.push(`「${title}」第 ${n} 步「${heading}」沒有圈到東西`)
        if (heading === '按這裡') wrong.push(`「${title}」第 ${n} 步說不出要按什麼`)
        if (card.x < 0 || card.y < 0 || card.x + card.width > size.width || card.y + card.height > size.height) wrong.push(`「${title}」第 ${n} 步的說明超出畫面`)
        const end = tour.getByRole('button', { name: '知道了' })
        if (await end.count()) { await end.click(); await tour.waitFor({ state: 'detached' }); if (n > 4) wrong.push(`「${title}」有 ${n} 步，太長了`); break }
        const at = (await tour.locator('.tour-foot .hint').innerText())
        await tour.getByRole('button', { name: '下一步' }).click()
        await expect.poll(async () => await page.locator('.tour[aria-busy=false]').count() ? tour.locator('.tour-foot .hint').innerText() : at, { timeout: 15_000, message: `「${title}」停在第 ${n} 步` }).not.toBe(at)
      }
      await expect.poll(() => page.locator('dialog[open], .popover, .panel').count(), { message: `「${title}」看完還開著東西` }).toBe(0)
      await expect.poll(() => decodeURIComponent(page.url())).toContain('#1/專案')
    }
    expect(wrong).toEqual([])
    expect(await rows()).toBe(before)
    // 帶看不算走完章節，也不會改掉停在哪裡。
    expect((await world.pool.query(`select count(*)::int as n from tabloom.users where display ? 'tour' and display->'tour'->>'at' is not null`)).rows[0].n).toBe(0)
  } finally { await page.context().close(); await world.close() }
})
