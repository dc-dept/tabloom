import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 管其他系統的人在網頁申請，資料的負責人在網頁核可，本人在網頁拿金鑰；全程不需要 AI。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：申請、核可、拿金鑰、換、停用，一頁做完', { timeout: 90_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }, { name: '負責', kind: 'text' }, { name: '進度', kind: 'number' }] })
  // 重要的表才要負責的人核可。
  await world.call('PUT', '/tables/測試計畫/gate', { fields: 'all', add: true, del: true, only: null, people: [] })
  const mine = await world.open(browser, { phone, as: 'edit', email: 'rd@example.com' }), boss = await world.open(browser, { phone })
  for (const p of [mine, boss]) p.setDefaultTimeout(8000)
  const shot = async (p: typeof mine, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  const side = async (p: typeof mine) => { if (phone && !await p.locator('.sidebar').isVisible()) await p.getByRole('button', { name: '所有表格', exact: true }).click() }
  const enter = async (p: typeof mine) => { await side(p); await p.getByRole('button', { name: '資料庫選項' }).click(); await p.locator('.menu').getByText('系統對接').click(); await p.getByRole('heading', { name: '系統對接' }).waitFor() }
  try {
    await enter(mine)
    await mine.getByRole('button', { name: '申請對接' }).click()
    await mine.getByLabel('哪個系統').fill('每月看板')
    await mine.getByLabel('要用來做什麼').fill('把計畫進度放到部門的看板')
    await mine.getByRole('checkbox', { name: /^測試計畫/ }).check()
    await mine.getByRole('group', { name: '「測試計畫」看得到的欄位' }).getByLabel('負責').uncheck()
    await mine.getByText('核可，再由你來拿金鑰').waitFor()
    await shot(mine, '1-申請')
    await mine.getByRole('button', { name: '送出' }).click()
    await mine.getByText('等 me 核可').waitFor()

    // 負責的人從「要處理的」進來，看過是哪幾欄再核可。
    await boss.reload()
    await side(boss)
    await boss.locator('.sidebar').getByText('要處理的').click()
    await boss.getByText('rd 申請讓「每月看板」接進來').first().waitFor()
    await boss.locator('.todo-line', { hasText: '每月看板' }).getByRole('button').click()
    await boss.getByText('看是哪幾欄').click()
    await boss.getByText('計畫編號、進度').waitFor()
    await shot(boss, '2-核可')
    await boss.getByRole('button', { name: '核可', exact: true }).click()
    await boss.getByText('金鑰由 rd 自己來拿').waitFor()
    expect(await boss.locator('body').innerText()).not.toContain('Bearer')

    // 點通知就看到金鑰，按複製就拿到。網址裡沒有金鑰；別人打開同一個連結看不到。
    await mine.reload()
    await side(mine)
    await mine.locator('.sidebar').getByText('要處理的').click()
    await mine.locator('.todo-line', { hasText: '「每月看板」核可了' }).getByRole('button').click()
    await mine.getByRole('textbox', { name: '金鑰' }).waitFor()
    const link = mine.url()
    expect([link.includes('key-read-'), link.includes('tabloom_')]).toEqual([true, false])
    await boss.goto(link)
    await boss.reload()
    await boss.getByText('金鑰只給申請的人自己拿').waitFor()
    expect(await boss.locator('body').innerText()).not.toContain('Bearer')
    const key = async () => /Bearer (\S+)/.exec(await mine.getByRole('textbox', { name: '金鑰' }).inputValue())![1]!, first = await key()
    await mine.getByRole('button', { name: '複製', exact: true }).click()
    await mine.getByRole('button', { name: '已複製' }).waitFor()
    await shot(mine, '3-拿金鑰')
    const query = (token: string) => mine.evaluate(async (t) => { const r = await fetch('/api/v1/tables', { credentials: 'omit', headers: { authorization: `Bearer ${t}` } }); return [r.status, await r.text()] as const }, token)
    const [status, text] = await query(first)
    expect([status, text.includes('進度'), text.includes('負責')]).toEqual([200, true, false])
    await mine.getByRole('button', { name: '我存好了' }).click()
    await mine.getByLabel('管理「每月看板」').click()
    await shot(mine, '4-管理')
    await mine.getByRole('button', { name: '換「每月看板」的金鑰' }).click()
    await mine.getByRole('button', { name: /換「每月看板」的金鑰：/ }).click()
    await expect.poll(key).not.toBe(first)
    expect([(await query(first))[0], (await query(await key()))[0]]).toEqual([200, 200])

    await boss.reload()
    await boss.getByLabel('管理「每月看板」').click()
    await boss.getByRole('button', { name: '停用「每月看板」' }).click()
    await boss.getByRole('button', { name: /停用「每月看板」：/ }).click()
    await boss.getByText('已停用').waitFor()
    await shot(boss, '5-停用')
    expect((await query(first))[0]).toBe(401)
    for (const p of [mine, boss]) expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  } catch (e) { await shot(mine, '失敗-本人'); await shot(boss, '失敗-負責'); throw e } finally { await mine.context().close(); await boss.context().close(); await world.close() }
})

test('一般的表送出就看到金鑰；後來變成重要，負責的人按一下就留著', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }] })
  const mine = await world.open(browser, { as: 'edit', email: 'rd@example.com' }), boss = await world.open(browser, { phone: true })
  for (const p of [mine, boss]) p.setDefaultTimeout(8000)
  try {
    await mine.goto(`${world.origin}/#1?links=new`)
    await mine.getByLabel('哪個系統').fill('每月看板')
    await mine.getByLabel('要用來做什麼').fill('把計畫放到部門的看板')
    await mine.getByRole('checkbox', { name: /^測試計畫/ }).check()
    await mine.getByRole('button', { name: '送出' }).click()
    await mine.getByRole('textbox', { name: '金鑰' }).waitFor()
    await world.call('PUT', '/tables/測試計畫/gate', { fields: 'all', add: true, del: true, only: null, people: [] })
    await boss.goto(`${world.origin}/#1?links=list`)
    await boss.getByText('還要讓它用嗎？').waitFor()
    if (process.env.SHOT) await boss.screenshot({ path: `${process.env.SHOT}-手機-7-變成重要.png` })
    expect(await boss.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await boss.getByRole('button', { name: '留著「每月看板」' }).click()
    await boss.getByText('還要讓它用嗎？').waitFor({ state: 'detached' })
  } finally { await world.close() }
})

test('AI 準備好的申請：點連結看過、按送出，馬上看到金鑰', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }, { name: '進度', kind: 'number' }] })
  const { token } = await world.call('POST', '/my-keys', { name: '我的 AI', tables: ['測試計畫'], write: false, create: false, days: 30 }) as { token: string }
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  try {
    const link = await page.evaluate(async (t) => {
      const r = await fetch('/mcp', { method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'prepare_connection', arguments: { way: 'read', system: '每月看板', purpose: '放到部門看板', tables: [{ table: '測試計畫', fields: ['進度'] }] } } }) })
      return (await r.json()).result.structuredContent.link as string
    }, token)
    await page.evaluate((hash) => { location.hash = hash }, new URL(link).hash)
    await expect.poll(() => page.getByLabel('哪個系統').inputValue()).toBe('每月看板')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-手機-6-AI準備的.png` })
    await page.getByRole('button', { name: '送出' }).click()
    await page.getByRole('textbox', { name: '金鑰' }).waitFor()
    await page.getByRole('button', { name: '複製', exact: true }).click()
    await page.getByRole('button', { name: '已複製' }).waitFor()
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：看得到每個系統拿了什麼；大帳號不給會再給別人看的', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }] })
  for (const n of ['A1', 'A2', 'A3']) await world.call('POST', '/tables/測試計畫/rows', { values: { 計畫編號: n } })
  const { token } = await world.call('POST', '/keys', { name: '每月看板', tables: ['測試計畫'] }) as { token: string }
  await world.call('POST', '/accounts', { name: '舊的報表', access: 'view' })
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(8000)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  try {
    expect(await page.evaluate(async (t) => (await fetch(`/api/v1/tables/${encodeURIComponent('測試計畫')}/query`, { method: 'POST', credentials: 'omit', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{}' })).status, token)).toBe(200)
    await page.goto(`${world.origin}/#1?links=list`)
    await page.getByText('30 天拿了 3 筆').waitFor()
    await page.getByText('記不到它拿了什麼').waitFor()
    await page.getByLabel('管理「每月看板」').click()
    await page.getByRole('table', { name: '30 天拿了什麼' }).getByRole('row', { name: '測試計畫 1 3' }).waitFor()
    await shot('8-拿了什麼')
    await page.goto(`${world.origin}/#1?links=new`)
    await page.getByLabel('哪個系統').fill('部門報表')
    await page.getByLabel('要用來做什麼').fill('放進部門的報表')
    await page.getByRole('radio', { name: /^資料庫帳號/ }).check()
    const send = page.getByRole('button', { name: '送出' })
    expect(await send.isDisabled()).toBe(true)
    await page.getByRole('radio', { name: /^會給別人看/ }).check()
    expect(await send.isDisabled()).toBe(true)
    await page.getByRole('alert').scrollIntoViewIfNeeded()
    await shot('9-大帳號')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await page.getByRole('button', { name: /改用「查詢資料」/ }).click()
    await page.getByRole('checkbox', { name: /^測試計畫/ }).check()
    expect(await send.isEnabled()).toBe(true)
  } finally { await world.close() }
})
