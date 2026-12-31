import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

for (const phone of [false, true]) {
  test(`${phone ? '手機' : '電腦'}：同意公開後，同事在「大家提的」看得到並按我也想要，做出來時感謝他`, { timeout: 90_000 }, async () => {
    const size = phone ? '手機' : '電腦', what = phone ? '看板可以分排' : '每月自動寄清單'
    const amy = await world.open(browser, { as: 'view', email: phone ? 'amy@example.com' : 'ben@example.com', phone, home: true }), me = await world.open(browser, { home: true })
    for (const p of [amy, me]) p.setDefaultTimeout(8000)
    const look = (p: typeof amy, name: string) => process.env.SHOT && p.screenshot({ path: `${process.env.SHOT}/${size}-${name}.png` })
    const opened = async (p: typeof amy, tab: string | RegExp) => { await p.reload(); await p.evaluate(() => { location.hash = '#feedback' }); await p.getByRole('button', { name: tab }).click() }
    const reply = async (tab: RegExp, state: string) => {
      await me.reload(); await me.getByRole('button', { name: /你的帳號與設定/ }).click(); await me.locator('.menu button', { hasText: '大家的意見' }).click()
      await me.getByRole('button', { name: tab }).click(); await me.getByLabel(new RegExp(`選這一則：許願新功能：${what}`)).check()
      const title = me.getByLabel(/給大家看的標題/); if (state === '會改') { await title.fill(what); await look(me, '1-寫標題') } else expect(await title.count()).toBe(0)
      await me.getByRole('button', { name: `回覆「${state}」` }).click(); await me.getByText('已回覆 1 則').waitFor()
    }
    await opened(amy, '許願新功能'); await amy.getByLabel('想完成什麼事？').fill(what)
    expect(await amy.getByLabel('整理好之後，讓大家看到').isChecked()).toBe(true); await look(amy, '2-許願')
    await amy.getByRole('button', { name: '送出願望' }).click(); await amy.getByText('收到了，謝謝').waitFor()
    await reply(/^還沒回覆/, '會改')

    await opened(me, '大家提的'); await me.locator('.fb-ideas li', { hasText: what }).getByRole('button', { name: /我也想要/ }).click()
    await me.getByText('我也想要 ✓').waitFor(); await look(me, '3-大家提的')
    await reply(/^會改/, '改好了')
    await opened(amy, '大家提的'); await amy.locator('.fb-ideas li', { hasText: what }).getByText(/感謝/).waitFor()
    await amy.getByText('件上線').first().waitFor(); await amy.getByText('謝謝這些人').scrollIntoViewIfNeeded(); await look(amy, '4-感謝')
    expect(await amy.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    // 改變主意就看不到了。
    await opened(amy, /我提過的/); await amy.locator('.feedback-list li', { hasText: what }).getByRole('button', { name: '不要公開' }).click()
    await amy.getByRole('button', { name: '讓大家看到' }).first().waitFor()
    await opened(me, '大家提的'); await me.locator('.fb-ideas, .hint').first().waitFor()
    expect(await me.locator('.fb-ideas li', { hasText: what }).count()).toBe(0)
    await amy.context().close(); await me.context().close()
  })
}
