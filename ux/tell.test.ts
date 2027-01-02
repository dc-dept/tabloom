import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：同事用 AI 查到有錯、查不到的，維護的人在「要處理的」看得到並處理', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '公司設備', fields: [{ name: '設備編號', kind: 'text' }, { name: '保管人', kind: 'text' }] })
  const { id } = await world.call('POST', '/tables/公司設備/rows', { values: { 設備編號: 'EQ-101', 保管人: '王小明' } })
  const now = async () => (await world.pool.query<{ who: string }>('select "保管人" as who from public."公司設備"')).rows[0]!.who
  const seer = await world.open(browser, { as: 'view', phone })
  // 只能看的同事替自己的 AI 開的金鑰；畫面上按的在其他測試。
  const token = await seer.evaluate(async () => {
    const [db] = await (await fetch('/api/databases')).json()
    const res = await fetch(`/api/databases/${db.id}/my-keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'AI', tables: ['公司設備'], write: false, create: false, days: 30 }) })
    return (await res.json()).token as string
  })
  // AI 只拿得到連結，本人按了才送；看內容的那個視窗在 ai-asks.test.ts。
  for (const said of [{ about: 'wrong', table: '公司設備', id, changes: [{ field: '保管人', value: '林美華' }] }, { about: 'missing', table: '公司設備', note: '每台設備的保固到哪一天' }, { about: 'missing', note: '公務車的借用紀錄' }]) {
    const { link } = await world.call('POST', '/tell', said, token) as { link: string }
    await seer.evaluate(async (ask) => {
      const [db] = await (await fetch('/api/databases')).json()
      const res = await fetch(`/api/databases/${db.id}/ai-asks/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ask }) })
      if (!res.ok) throw new Error(await res.text())
    }, new URLSearchParams(link.split('?')[1]).get('change'))
  }
  expect(await now()).toBe('王小明')

  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(5000)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  try {
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /^要處理的/ }).click()
    const wrong = page.locator('.asked'), line = (text: string) => page.locator('.todo-line', { hasText: text })
    await wrong.getByText('reader 透過 AI 說').waitFor()
    await line('保固').getByRole('link', { name: '「公司設備」' }).waitFor()
    await line('公務車').getByText('只有你看得到').waitFor()
    expect(await line('保固').textContent()).not.toContain('reader')
    await wrong.scrollIntoViewIfNeeded()
    await shot('1-要處理的')
    await wrong.getByRole('button', { name: '照這樣改' }).click()
    await expect.poll(now).toBe('林美華')
    // 等這句話出來再按下一個；太早按，晚到的這句會蓋掉下一句。
    await page.getByText(/^已照.*改好/).waitFor()
    await line('保固').getByRole('button', { name: '不用再列' }).click()
    await page.getByText('不再列出「每台設備的保固到哪一天」').waitFor()
    await expect.poll(() => line('保固').count()).toBe(0)
    await shot('2-不用再列')
    await page.getByRole('button', { name: '復原' }).click()
    await line('保固').waitFor()
  } finally { await seer.context().close(); await page.context().close(); await world.close() }
})
