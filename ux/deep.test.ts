import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 刪除之前說清楚：看不到的系統會備份、跟著刪除的會一起回來、備份不了的刪了就沒了。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}：刪除前看得懂哪些會備份、哪些刪了就沒了`, { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${phone ? '手機' : '電腦'}-${name}.png` }) }
  const ask = async (page: Page, name: string) => {
    await (phone ? page.locator('.cards').getByText(name, { exact: true }).first() : page.getByLabel(`打開「${name}」`)).click()
    await page.getByRole('button', { name: /^刪除這筆/ }).click()
    const dialog = page.locator('dialog', { hasText: `刪除「${name}」？` })
    await dialog.waitFor()
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0)
    return dialog
  }
  const go = async (page: Page, table: string) => { await page.evaluate((h) => { location.hash = h }, `#1/${encodeURIComponent(table)}`); await page.getByRole('heading', { name: table, exact: true }).first().waitFor() }
  const links = async () => (await world.pool.query('select p.名稱 as name, c.名稱 as client from 專案 p left join 客戶 c on c.id = p.客戶 order by p.id')).rows
  let page = await world.open(browser, { phone, as: 'edit' })
  try {
    page.setDefaultTimeout(8000)
    // 同事只看得到一個專案，客戶還有別的專案連著。
    const { members } = await world.call('GET', '/members'), me = members.find((m: { email: string }) => m.email === 'reader@example.com').userId
    await world.call('PUT', `/members/${me}/limits/專案`, { match: 'all', filters: [{ field: '名稱', op: 'is', value: '產線看板' }] })
    await page.reload(); await go(page, '客戶')
    const before = await links()
    let dialog = await ask(page, '山海精機')
    await dialog.getByText('還有你看不到的資料連著這一筆，系統會一起備份').waitFor()
    await shot(page, '看不到的會備份')
    await dialog.getByRole('button', { name: '只刪這一筆' }).click()
    await page.getByText('已刪除「山海精機」').waitFor()
    expect(await links()).not.toEqual(before)
    await page.getByRole('button', { name: '復原', exact: true }).first().click()
    await expect.poll(links).toEqual(before)
    await page.context().close()

    // 接進來的舊資料庫：跟著刪除的。
    const { rows: [r] } = await world.pool.query(`select relowner::regrole::text as owner from pg_class where oid = '客戶'::regclass`)
    await world.pool.query(`create table public.合約 (id int primary key, 名稱 text, 客戶 bigint not null references 客戶 on delete cascade); insert into public.合約 select 1, '年度保養', id from 客戶 where 名稱 = '山海精機'; alter table public.合約 owner to ${r.owner}`)
    page = await world.open(browser, { phone }); page.setDefaultTimeout(8000)
    await go(page, '客戶')
    dialog = await ask(page, '山海精機')
    await dialog.getByText('有 1 筆連著這一筆，會跟著刪除；救回時也一起回來。').waitFor()
    await shot(page, '跟著刪除')
    await dialog.getByRole('button', { name: '取消' }).click()

    // 備份不了的。
    await world.pool.query(`create function tell() returns trigger language plpgsql as 'begin return null; end'; create trigger tell after delete on public.合約 for each row execute function tell()`)
    await page.reload(); await go(page, '客戶')
    if (await page.getByRole('button', { name: /^刪除這筆/ }).count()) { await page.keyboard.press('Escape') }
    dialog = await ask(page, '山海精機')
    await dialog.getByText('刪了就沒了，救不回來。').waitFor()
    await shot(page, '刪了就沒了')
    await dialog.getByRole('button', { name: '還是要刪除' }).waitFor()
  } finally { await page.context().close(); await world.close() }
})
