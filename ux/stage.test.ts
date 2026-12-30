import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

/** 設了 SHOTS 就留下畫面，改樣子時才看得到。 */
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const listed = async (page: Page) => { await page.reload(); await page.locator('.side-tables li').first().waitFor(); return page.locator('.side-tables li > button:first-child').allInnerTexts() }

test('新表先是草稿，同事看不到；邀請、變成正式、改回草稿，都從表名旁邊按', { timeout: 90_000 }, async () => {
  const me = await world.open(browser), other = await world.open(browser, { as: 'edit' })
  for (const p of [me, other]) p.setDefaultTimeout(6000)
  const dialog = me.locator('dialog'), tag = me.locator('.table-head .stage-tag')
  expect(await tag.innerText()).toBe('正式')
  // 用的人看到的本來就是正式的，不用多寫。
  expect(await other.locator('.stage-tag').count()).toBe(0)
  await shot(me, '1-live')

  await me.getByRole('button', { name: /新增表格/ }).first().click()
  await me.getByText('自己設計欄位').or(me.getByText('從空白開始')).or(me.getByRole('button', { name: '空白的表格' })).first().click().catch(() => {})
  await dialog.getByLabel('表格名稱').fill('明年預算')
  await dialog.getByLabel('欄位 1', { exact: true }).fill('項目')
  expect(await dialog.getByRole('radio', { name: /草稿/ }).isChecked()).toBe(true)
  await shot(me, '2-new')
  await dialog.getByRole('button', { name: '建立表格' }).click()
  await me.getByRole('heading', { name: '明年預算' }).waitFor()
  expect(await tag.innerText()).toBe('草稿')
  await shot(me, '3-draft')
  expect(await listed(other)).not.toContainEqual(expect.stringContaining('明年預算'))

  // 先請一個人看，還是草稿。
  await tag.click()
  await dialog.getByText('現在是草稿').waitFor()
  await dialog.getByRole('checkbox', { name: /reader@/ }).check()
  await shot(me, '4-dialog')
  await dialog.getByRole('button', { name: '先存名單，還是草稿' }).click()
  await dialog.waitFor({ state: 'detached' })
  expect(await listed(other)).toContainEqual(expect.stringMatching(/明年預算\s*草稿/))
  await other.locator('.side-tables').getByText('明年預算').click()
  await other.locator('span.stage-tag').getByText('草稿').waitFor()
  await shot(other, '5-guest')

  await tag.click()
  await dialog.getByRole('button', { name: '變成正式' }).click()
  await dialog.waitFor({ state: 'detached' })
  await me.locator('.table-head').getByRole('button', { name: '這張表現在是正式' }).waitFor()
  expect(await listed(other)).toContain('明年預算')

  // 已經有人看得到，要先說會影響誰，看過才能改回去。
  await tag.click()
  await dialog.getByRole('button', { name: '改回草稿…' }).click()
  await dialog.getByText('reader@example.com 會看不到這張表').waitFor()
  const go = dialog.getByRole('button', { name: '改回草稿', exact: true })
  expect(await go.isDisabled()).toBe(true)
  await shot(me, '6-back')
  await dialog.getByLabel('我知道會影響這些').check()
  await go.click()
  await dialog.waitFor({ state: 'detached' })
  expect(await tag.innerText()).toBe('草稿')
  expect(await listed(other)).not.toContainEqual(expect.stringContaining('明年預算'))
})

test('手機上也看得到、換得了', { timeout: 60_000 }, async () => {
  await world.call('POST', '/tables', { name: '手機草稿', fields: [{ name: '名稱', kind: 'text' }], draft: true })
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(6000)
  await page.getByText('手機草稿').first().tap()
  await page.getByRole('button', { name: '這張表現在是草稿' }).tap()
  await page.locator('dialog').getByRole('button', { name: '變成正式' }).waitFor()
  await shot(page, '7-phone')
  await page.locator('dialog').getByRole('button', { name: '變成正式' }).tap()
  await page.getByRole('button', { name: '這張表現在是正式' }).waitFor()
  await shot(page, '8-phone-live')
})
