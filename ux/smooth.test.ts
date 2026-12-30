import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'
import { NEWER } from './newer.ts'
/** 試用者卡住過的小地方。 */
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
test('整欄還沒有選項時，打完字就能按「改 8 筆」', { timeout: 60_000 }, async () => {
  const w = await newWorld({ me: 'lin@example.com' } as never), t = NEWER.find((x) => x.id === '新：整欄補同一個值')!
  try {
    await t.before!(w.call as never, w.pool, w.colleague as never)
    const p = await w.open(browser, { home: true }); p.setDefaultTimeout(5000)
    await p.getByText('新進名單').first().click(); await p.locator('thead input[type=checkbox]').first().check()
    await p.getByRole('button', { name: /一起修改/ }).click(); await p.locator('dialog .field-choices').getByText('部門').click()
    await p.locator('#bulk-value').pressSequentially('業務部');
    await p.getByRole('button', { name: '改 8 筆' }).click(); await p.waitForTimeout(1500);
    expect(await t.check!(w.pool, { answer: '' } as never)).toBe(null)
  } finally { await w.close() }
})
test('手機：表很多也看得到邀請同事；連結的名稱與網址分開放', { timeout: 60_000 }, async () => {
  const w = await newWorld({ me: 'lin@example.com' } as never), t = NEWER.find((x) => x.id === '新：放說明書的連結')!, o = NEWER.find((x) => x.id === '新：各線產量排成一張')!
  try {
    await t.before!(w.call as never, w.pool, w.colleague as never); await o.before!(w.call as never, w.pool, w.colleague as never)
    const p = await w.open(browser, { home: true, phone: true }); p.setDefaultTimeout(5000)
    await p.getByRole('button', { name: '所有表格', exact: true }).click();
    expect((await p.getByText('邀請同事、設定權限').boundingBox())!.y).toBeLessThan(600)
    await p.locator('.sidebar').getByText('設備', { exact: true }).click(); await p.getByText('投影機').first().click(); await p.waitForTimeout(500)
    const b = p.locator('.record-field[data-field="說明書"]')
    await b.locator('input').first().fill('https://example.com/docs/projector'); await b.getByLabel('顯示的名稱').pressSequentially('投影機說明書')
    expect(await b.locator('input').first().inputValue()).toBe('https://example.com/docs/projector')
   
    await p.getByRole('button', { name: '儲存', exact: true }).click(); await p.waitForTimeout(800)
    expect(await t.check!(w.pool, { answer: '' } as never)).toBe(null)
  } finally { await w.close() }
})
