import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

/** 沒有人動的時候，畫面也不能自己一直動。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('表名旁邊的畫面分頁，在任何寬度都量完就停，正在看的看得到名稱', { timeout: 150_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('POST', '/tables', { name: '設備清單', fields: ['編號', '名稱', '類別'].map((name) => ({ name, kind: 'text' })) })
    const add = (name: string, mine?: boolean) => world.call('POST', '/tables/設備清單/views', { kind: 'grid', name, config: { match: 'all', filters: [], sorts: [], hidden: [] }, ...(mine && { mine: true }) })
    await add('快到期的設備清單')
    const page = await world.open(browser, { home: true }); page.setDefaultTimeout(8000)
    await page.locator('.sidebar').getByText('設備清單').click()
    const restless: string[] = [], sweep = async (what: string) => {
      for (let width = 1000; width <= 1920; width += 10) {
        await page.setViewportSize({ width, height: 760 })
        await page.waitForTimeout(60)
        const moves = () => page.evaluate(() => new Promise<number>((done) => {
          let n = 0
          const watch = new MutationObserver((m) => { n += m.length })
          watch.observe(document.querySelector('.table-head')!, { subtree: true, attributes: true, childList: true })
          setTimeout(() => { watch.disconnect(); done(n) }, 120)
        }))
        // 換寬度時本來就會重排一次，電腦慢時會剛好落在量的時間裡；再量還在動的，才是停不下來。
        let n = await moves()
        for (let again = 0; n > 8 && again < 3; again++) n = await moves()
        if (n > 8) restless.push(`${what} ${width}：${n}`)
        const cut = await page.locator('.views > [aria-current] .name').evaluate((e) => e.getBoundingClientRect().width < 20)
        if (cut) restless.push(`${what} ${width}：看不到名稱`)
      }
    }
    await page.locator('.views').getByText('快到期的設備清單').first().click()
    await sweep('一個畫面')
    await add('我自己看的會議類', true); await add('每週盤點'); await page.reload()
    await page.locator('.more-tabs, .views').getByText('我自己看的會議類').first().click()
    await sweep('三個畫面')
    expect(restless).toEqual([])
    if (process.env.SHOT) { await page.setViewportSize({ width: 1200, height: 760 }); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOT}-tabs.png`, scale: 'css' }) }
  } finally { await world.close() }
})
