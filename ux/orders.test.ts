import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { SharedDatabase } from '../server/database/provision.ts'
import { Person } from './person.ts'
import { launch, newWorld } from './world.ts'

// 還沒有資料庫的同事申請，系統管理員核准，他就能開始建表；不必知道主機與密碼。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const provisioner = () => {
  const url = new URL(process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux')
  url.search = '?sslmode=disable'
  return new SharedDatabase(url.href)
}

test.each([['電腦', false], ['手機', true]] as const)('從申請到開始使用：%s', { timeout: 90_000 }, async (device, phone) => {
  const world = await newWorld({ ordering: true, provisioner: provisioner() })
  // 上一次沒做完時留下的。
  const clean = async () => {
    for (const { name } of (await world.pool.query<{ name: string }>(`select nspname as name from pg_namespace where nspname ~ '^ws_' union select rolname from pg_roles where rolname ~ '^ws_'`)).rows) {
      // 不是最高權限的帳號，要先成為這個角色才刪得掉它的東西。
      await world.pool.query(`do $$ begin if exists (select from pg_roles where rolname = '${name}') then grant "${name}" to current_user with set true, inherit true; end if; end $$`)
      await world.pool.query(`drop schema if exists "${name}" cascade`)
      await world.pool.query(`do $$ begin if exists (select from pg_roles where rolname = '${name}') then drop owned by "${name}" cascade; drop role "${name}"; end if; end $$`)
    }
  }
  await clean()
  const shot = async (page: Person['page'], name: string) => { if (process.env.ORDER_SHOTS) await page.screenshot({ path: `${process.env.ORDER_SHOTS}/${device}-${name}.png`, fullPage: true }) }
  try {
    const page = await world.open(browser, { as: 'guest', phone })
    page.setDefaultTimeout(5000)
    const staff = new Person(page)
    await shot(page, '1 申請')
    await staff.fill('哪個部門', '總務部'); await staff.fill('哪個業務', '設備借用'); await staff.fill('要用來做什麼', '記錄設備借給誰')
    await staff.click('送出申請')
    await page.getByText('等系統管理員核准').waitFor()
    expect(staff.steps).toBeLessThanOrEqual(7)
    await shot(page, '2 送出之後')

    const boss = await world.open(browser, { phone, home: true })
    boss.setDefaultTimeout(5000)
    const admin = new Person(boss)
    await admin.click('去看申請')
    await boss.getByText('設備借用（總務部）').waitFor()
    await shot(boss, '3 管理員看到')
    await admin.click('核准並建立')
    await boss.getByText('已經配發給 guest@example.com').waitFor()
    expect(admin.steps).toBe(2)
    await boss.locator('.registry').getByText(/總務部，負責人 guest@example\.com，編號 ws_\d{4}/).waitFor()
    await shot(boss, '4 平台總覽')

    await page.reload()
    await page.locator('.welcome, .home').first().waitFor()
    await shot(page, '5 可以用了')
    const { rows } = await world.pool.query(`select d.name, d.dept, d.purpose, u.email from tabloom.databases d join tabloom.users u on u.id = d.owner_id where d.schema_name ~ '^ws_'`)
    expect(rows).toEqual([{ name: '設備借用', dept: '總務部', purpose: '記錄設備借給誰', email: 'guest@example.com' }])
  } finally {
    await clean().catch(() => {})
    await world.close()
  }
})
