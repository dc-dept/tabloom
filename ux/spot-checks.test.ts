import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 對方沒有照權限給人看時，負責的人從「要處理的」看到，點進去知道是哪裡，當場能停用。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：沒有照權限的系統，看得出哪裡不對', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '採購單', fields: [{ name: '單號', kind: 'text' }, { name: '進貨價', kind: 'number' }] })
  const { token } = await world.call('POST', '/keys', { name: '每月看板', tables: ['採購單'] }) as { token: string }
  await world.call('PUT', '/tables/採購單/fields/進貨價/sealed', { sealed: true })
  const p = await world.open(browser, { phone })
  p.setDefaultTimeout(8000)
  const shot = async (n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  const report = (fields: string[], count: number) => p.evaluate(async ([t, body]) => (await fetch('/api/v1/access/report', { method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: body! })).json(),
    [token, JSON.stringify({ day: new Date().toISOString().slice(0, 10), tables: [{ name: '採購單', people: 12, rows: 340, fields }], outside: [{ name: '採購單', count }] })])
  try {
    expect((await report(['單號', '進貨價'], 3) as { ok: boolean }).ok).toBe(false)
    await p.reload()
    if (phone && !await p.locator('.sidebar').isVisible()) await p.getByRole('button', { name: '所有表格', exact: true }).click()
    await p.locator('.sidebar').getByText('要處理的').click()
    await p.locator('.todo-line', { hasText: '「每月看板」沒有照權限給人看' }).getByRole('button').click()
    await p.getByText('「採購單」有 3 次給沒有權限的人看').waitFor()
    await p.getByText('「採購單」還存著機密的「進貨價」').waitFor()
    await shot('1-沒有照權限')
    await p.getByLabel('管理「每月看板」').click()
    await p.getByRole('row', { name: '採購單 12 340' }).waitFor()
    await p.getByRole('button', { name: /停用/ }).first().waitFor()
    await shot('2-給誰看')
    // 對方改好、再送一次，就不再提。
    expect(await report(['單號'], 0)).toEqual({ ok: true, problems: [] })
    await p.reload()
    await p.getByLabel('管理「每月看板」').waitFor()
    expect(await p.getByText('沒有權限的人看').count()).toBe(0)
  } finally { await world.close() }
})
