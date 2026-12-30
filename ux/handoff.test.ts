import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())
const shot = async (page: { screenshot: (o: object) => Promise<unknown> }, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }

test('負責的人離開：管理者選由誰接，接手的人打開就知道，也看得懂這張表', { timeout: 120_000 }, async () => {
  const world = await newWorld()
  try {
    const heir = await world.open(browser, { as: 'edit' })
    await world.addMember('edit', 'leaver@example.com')
    const { rows: [t] } = await world.pool.query<{ oid: string }>(`select '"工作"'::regclass::oid::text as oid`)
    const ids = new Map((await world.pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows.map((u) => [u.email, u.id]))
    await world.pool.query('delete from tabloom.history where table_oid = $1', [t!.oid])
    // 每個星期一改幾次，半年都這樣。
    for (const [who, n] of [['leaver@example.com', 3], ['reader@example.com', 2]] as const) await world.pool.query(`insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload, at)
      select id, $2, $1, '1', 'update', '', date_trunc('week', now()) + interval '9 hours' - make_interval(weeks => w) from tabloom.databases, generate_series(1, 24) w, generate_series(1, $3::int + w % 3)`, [t!.oid, ids.get(who), n])
    await world.pool.query(`insert into tabloom.checks (database_id, table_name, user_id, every) select id, '工作', $1, 90 from tabloom.databases`, [ids.get('leaver@example.com')])

    const boss = await world.open(browser)
    boss.setDefaultTimeout(8000)
    // 停用之前先說他負責什麼。
    await boss.getByRole('button', { name: /你的帳號與設定/ }).click()
    await boss.getByRole('button', { name: '使用者', exact: true }).click()
    await boss.getByRole('button', { name: '停用 leaver@example.com' }).click()
    await boss.getByText('負責的 1 張表先由管理者接手').waitFor()
    await shot(boss, 'deactivate')
    await boss.getByRole('button', { name: '停用', exact: true }).click()
    await boss.getByRole('button', { name: '啟用 leaver@example.com' }).waitFor()
    await boss.reload()
    await boss.getByRole('button', { name: /「工作」由誰負責？/ }).first().waitFor()
    await shot(boss, 'home')
    await boss.getByRole('button', { name: /「工作」由誰負責？/ }).first().click()
    const pick = boss.getByLabel('「工作」由誰負責')
    expect(await pick.inputValue()).toBe('reader@example.com')
    await shot(boss, 'heirs')
    if (process.env.SHOT) { await boss.emulateMedia({ colorScheme: 'dark' }); await shot(boss, 'heirs-dark'); await boss.emulateMedia({ colorScheme: 'light' }) }
    await boss.getByRole('button', { name: '1 張表換人負責' }).click()
    await boss.getByRole('button', { name: /「工作」由誰負責？/ }).first().waitFor({ state: 'detached' })

    for (const phone of [false, true]) {
      const page = phone ? await world.open(browser, { phone, like: heir }) : heir
      page.setDefaultTimeout(8000)
      if (!phone) {
        await page.reload()
        await page.getByRole('button', { name: /「工作」交給你負責/ }).first().click()
        await page.getByText('這張表現在由你負責，原本是 leaver').waitFor()
        await page.locator('.grid td').first().waitFor()
        await shot(page, 'handed')
        await page.getByRole('button', { name: '看懂這張表' }).click()
      } else {
        await page.locator('.sidebar').getByText('工作', { exact: true }).click()
        await page.getByLabel('表格選項').click()
        await page.getByText('看懂這張表').click()
      }
      const guide = page.getByRole('dialog')
      await guide.getByText('每週更新，多半在星期一').waitFor()
      await guide.getByText('已離開').waitFor()
      await guide.getByText('每三個月確認一次內容').waitFor()
      await shot(page, phone ? 'guide-phone' : 'guide')
      if (process.env.SHOT) { await page.emulateMedia({ colorScheme: 'dark' }); await shot(page, `guide-dark${phone ? '-phone' : ''}`); await page.emulateMedia({ colorScheme: 'light' }) }
      expect(await guide.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true)
      await guide.getByRole('button', { name: '關閉', exact: true }).click()
      if (!phone) await page.getByText('這張表現在由你負責').waitFor({ state: 'detached' })
    }
  } finally { await world.close() }
})

test('移除同事時分清楚只離開這個資料庫，還是離職了要停用帳號', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.addMember('edit', 'leaver@example.com')
    const boss = await world.open(browser)
    boss.setDefaultTimeout(8000)
    const count = async (sql: string) => (await world.pool.query(sql)).rowCount
    const MEMBER = `select from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'leaver@example.com'`
    await boss.getByText('邀請同事、設定權限').click()
    await boss.getByRole('button', { name: '移除 leaver@example.com' }).click()
    expect(await count(MEMBER)).toBe(1)
    const ways = boss.getByRole('group', { name: '怎麼移除 leaver@example.com' })
    await shot(boss, 'ways')
    await ways.getByRole('button', { name: /只離開這個資料庫/ }).click()
    await boss.getByText('帳號還能登入。').waitFor()
    await shot(boss, 'removed')
    expect(await count(MEMBER)).toBe(0)

    // 另一位離職了：在同一個地方就能停用，並知道負責的表怎麼辦。
    await world.addMember('edit', 'gone@example.com')
    await world.pool.query(`insert into tabloom.checks (database_id, table_name, user_id, every) select d.id, '工作', u.id, 90 from tabloom.databases d, tabloom.users u where u.email = 'gone@example.com'`)
    await boss.reload()
    await boss.getByText('邀請同事、設定權限').click()
    await boss.getByRole('button', { name: '移除 gone@example.com' }).click()
    await boss.getByRole('button', { name: '停用 gone@example.com' }).click()
    await boss.getByText('負責的 1 張表先由管理者接手').waitFor()
    await shot(boss, 'gone')
    await boss.getByRole('button', { name: '停用', exact: true }).click()
    await boss.getByText('gone@example.com 不能再登入了。').waitFor()
    await shot(boss, 'gone-done')
    expect(await count(`select from tabloom.users where email = 'gone@example.com' and not active`)).toBe(1)
  } finally { await world.close() }
})
