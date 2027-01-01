import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 從欄位的選單標成機密：先看到會影響誰，標完欄名旁邊看得出來，正在用的金鑰馬上拿不到那一欄。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：標成機密、看影響、取消', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '採購單', fields: [{ name: '單號', kind: 'text' }, { name: '售價', kind: 'number' }, { name: '進貨價', kind: 'number' }] })
  await world.call('PUT', '/tables/採購單/formulas', { name: '毛利', formula: { first: '售價', steps: [{ op: '-', field: '進貨價' }] } })
  await world.call('POST', '/tables/採購單/rows', { values: { 單號: 'P-1', 售價: 100, 進貨價: 60 } })
  const { token } = await world.call('POST', '/keys', { name: '每月看板', tables: ['採購單'] }) as { token: string }
  await world.call('POST', '/accounts', { name: '舊報表', access: 'view' })
  const p = await world.open(browser, { phone })
  p.setDefaultTimeout(8000)
  const shot = async (n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  const given = () => p.evaluate(async (t) => { const r = await fetch('/api/v1/tables/採購單/query', { method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{}' }); return Object.keys((await r.json()).rows[0].values) }, token)
  // 手機是一張一張的卡片，從「表格選項」的欄位清單進去。
  const list = async () => { await p.getByRole('button', { name: '表格選項' }).click(); await p.getByText('修改或刪除欄位').click() }
  const menu = async (item: string) => {
    if (phone) { await list(); await p.getByRole('button', { name: '修改「進貨價」', exact: true }).click(); return p.getByRole('button', { name: item }).click() }
    await p.getByRole('columnheader', { name: '進貨價' }).getByRole('button').first().click(); await p.getByRole('button', { name: item }).click()
  }
  /** 標了幾欄。 */
  const marked = async () => { if (phone) await list(); const marks = p.locator(phone ? 'dialog .sealed' : '.grid thead .sealed'); await marks.first().waitFor(); const n = await marks.count(); await shot('2-標好了'); if (phone) await p.keyboard.press('Escape'); return n }
  try {
    if (phone && !await p.locator('.sidebar').isVisible()) await p.getByRole('button', { name: '所有表格', exact: true }).click()
    await p.locator('.sidebar').getByText('採購單', { exact: true }).click()
    expect(await given()).toEqual(expect.arrayContaining(['進貨價', '毛利']))
    await menu('標成機密')
    const box = p.getByRole('dialog')
    for (const text of ['金鑰「每月看板」', '帳號「舊報表」', '「毛利」用到這一欄']) await box.getByText(text).waitFor()
    await shot('1-標之前')
    await box.getByRole('button', { name: '標成機密' }).click()
    await p.getByText('其他系統與 AI 拿不到').waitFor()
    expect(await marked()).toBe(2)
    expect(await p.locator('main').innerText()).toContain('60')
    const left = await given()
    expect([left.includes('售價'), left.includes('進貨價'), left.includes('毛利')]).toEqual([true, false, false])
    await menu('取消機密')
    await box.getByRole('button', { name: '不再是機密' }).click()
    await p.getByText('不是機密了').waitFor()
    expect([await given(), await p.locator('.grid thead .sealed').count()]).toEqual([expect.arrayContaining(['進貨價', '毛利']), 0])
  } finally { await world.close() }
})
