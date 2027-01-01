import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser } from 'playwright-core'
import { office } from './guides.ts'
import { launch, newWorld } from './world.ts'

// 「全公司」：系統管理員建立一次，管理者把資料庫分享給它，每個用公司帳號登入的人都看得到、只能看。
let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

test('建立「全公司」再分享：寫清楚是誰、只能看，不能選可以改；電腦與手機都做得完', { timeout: 90_000 }, async () => {
  for (const phone of [false, true]) {
    const world = await newWorld({ oidc: { issuer: 'https://sso.tabloom.example', clientId: 'x', clientSecret: 'x' } })
    try {
      await office!(world.call, world.pool)
      const page = await world.open(browser, { phone }); page.setDefaultTimeout(5000)
      const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
      await page.getByRole('button', { name: /你的帳號與設定/ }).click()
      await page.getByRole('button', { name: /^群組/ }).click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '群組' }) })
      await dialog.getByLabel('成員從哪裡來').selectOption({ label: '全公司：每個用公司帳號登入的人' })
      await dialog.getByText(/只能看；用 email 另外邀請的外部人員不算/).waitFor()
      await shot('new')
      await dialog.getByRole('button', { name: '建立' }).click()
      await dialog.getByText('每個用公司帳號登入的人，只能看').waitFor()
      // 只能有一個，建立之後就不再出現這個選項。
      expect(await dialog.locator('option', { hasText: '全公司：' }).count()).toBe(0)
      await shot('made')
      await dialog.getByRole('button', { name: '關閉' }).click()
      await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
      await page.getByRole('button', { name: '整個部門或群組' }).click()
      await page.locator('option', { hasText: '全公司（' }).waitFor({ state: 'attached' })
      const pick = page.getByLabel('哪一個群組')
      await pick.selectOption(await pick.locator('option', { hasText: '全公司（' }).getAttribute('value'))
      await page.getByText(/每個用公司帳號登入的人都看得到，只能看/).waitFor()
      expect(await page.getByLabel('他們可以做什麼').locator('option[value=edit]').evaluate((o: HTMLOptionElement) => o.disabled)).toBe(true)
      await shot('share')
      await page.getByRole('button', { name: '分享給整個群組' }).click()
      await page.getByText('群組「全公司」').waitFor()
      expect(await page.getByLabel('群組「全公司」的權限').locator('option[value=edit]').evaluate((o: HTMLOptionElement) => o.disabled)).toBe(true)
      await shot('shared')
      const { rows } = await world.pool.query(`select s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id where g.claim = '*'`)
      expect(rows).toEqual([{ access: 'view' }])
    } finally { await world.close() }
  }
})
