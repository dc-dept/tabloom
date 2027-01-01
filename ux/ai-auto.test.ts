import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 讓 AI 直接寫入：本人在網頁上自己打開；寫好馬上看得到改了什麼，說對就不再提醒，不對按一下改回去。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：自己打開直接寫入，寫好會告訴我，說對或改回去', { timeout: 90_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '庫存', kind: 'number' }] })
  const { id } = await w.call('POST', '/tables/零件/rows', { values: { 品名: '馬達', 庫存: '10' } }) as { id: string }
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['零件'], write: true, create: false, days: 30 }) as { token: string }
  const write = (庫存: string) => w.call('PATCH', '/tables/零件/rows', { rows: [{ id, values: [{ field: '庫存', value: 庫存 }] }] }, token) as Promise<{ state: string }>
  const now = async () => (await w.pool.query('select 庫存::int as n from 零件')).rows[0].n
  const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/auto-${name}-${device}.png` }) }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(12_000)
  const reload = async () => { await page.reload(); await page.getByText('零件', { exact: true }).first().waitFor({ state: 'attached' }) }
  try {
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.locator('.menu').getByText('讓我的 AI 幫忙').click()
    const keys = page.getByRole('dialog')
    await keys.getByRole('button', { name: '更改「我的助理」可以做什麼' }).click()
    const auto = keys.getByLabel(/一般的表直接寫入/)
    expect(await auto.isChecked()).toBe(false)
    await auto.check()
    await auto.scrollIntoViewIfNeeded()
    await shot('1-switch')
    await keys.getByRole('button', { name: '儲存' }).click()
    await keys.getByText('一般的表直接寫入').first().waitFor()

    expect((await write('25')).state).toBe('done')
    expect(await now()).toBe(25)
    await reload()
    await page.getByText('已經生效：「我的助理」在「零件」修改了 1 筆').first().waitFor()
    await shot('2-notice')
    await page.getByRole('button', { name: '看改了什麼' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /改回去/ }).first().waitFor()
    await shot('3-review')
    await dialog.getByRole('button', { name: '對', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await expect.poll(() => page.getByText('已經生效').count()).toBe(0)
    expect(await now()).toBe(25)

    await write('99')
    await reload()
    await page.getByRole('button', { name: '看改了什麼' }).first().click()
    await dialog.getByRole('button', { name: /改回去/ }).first().click()
    await expect.poll(now).toBe(25)
  } finally { await page.context().close(); await w.close() }
})
