import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser } from 'playwright-core'
import { launch, newWorld } from './world.ts'

// 一張名單分享給整個群組，按一下就設成每個人只看自己的。
let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：在「誰看得到」按一下，整個群組每個人只看得到自己的那一筆', { timeout: 90_000 }, async (_, phone) => {
  const world = await newWorld({ demo: false })
  try {
    const { call, pool } = world, shot = (name: string) => (process.env.UX_SHOT ? page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) : null)
    await call('POST', '/tables', { name: '活動名單', fields: [{ name: '姓名', kind: 'text' }, { name: '本人', kind: 'person' }, { name: '餐點', kind: 'text' }] })
    await world.open(browser, { as: 'edit', email: 'hugo@example.com' })
    const { rows: [g] } = await pool.query<{ id: string }>(`insert into tabloom.groups (name) values ('業務部') returning id::text`)
    for (const [email, name] of [['hugo@example.com', '阿豪'], ['', '還沒填']]) await call('POST', '/tables/活動名單/rows', { values: { 姓名: name, 本人: email || null, 餐點: '素食' } })
    // 從個別邀請改成透過群組。
    await pool.query(`delete from tabloom.members where user_id = (select id from tabloom.users where email = 'hugo@example.com')`)
    await pool.query(`insert into tabloom.group_members select $1, id from tabloom.users where email = 'hugo@example.com'`, [g!.id])
    await call('POST', '/groups', { group: g!.id, access: 'edit', hidden: [] })
    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    // 手機只有一張表時直接打開。
    if (!phone) await page.locator('.side-tables').getByText('活動名單').click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('誰看得到', { exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '整張表' }).click()
    await dialog.getByRole('button', { name: /群組「業務部」 只看其中幾筆/ }).click()
    await shot('ask')
    await page.getByRole('button', { name: '每個人只看自己的（照「本人」）' }).click()
    await page.getByText(/每個人只看得到自己的，還有 1 筆/).waitFor()
    await shot('each')
    await page.getByRole('button', { name: '儲存' }).click()
    await page.getByText('只看其中幾筆（更改）').waitFor()
    const { rows: [s] } = await pool.query(`select limits from tabloom.shares`)
    expect(s.limits).toEqual({ 活動名單: { match: 'all', filters: [{ field: '本人', op: 'isMe' }] } })
  } finally { await world.close() }
})
