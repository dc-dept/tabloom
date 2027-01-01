import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 還原備份之後：先沒有恢復的列給能決定的人，勾了才恢復。列出來的內容直接寫進設定；比對的規則在 test/restored.test.ts。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const shot = async (page: Page, name: string) => {
  expect(await problems(page), name).toEqual([])
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png`, animations: 'disabled' })
}

test.each([['電腦', false], ['手機', true]] as const)('%s：還原後先列出沒有恢復的，勾了才恢復', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld(), { pool } = world
  try {
    await pool.query(`insert into tabloom.restores (at, compared) values (now(), true)`)
    await pool.query(`insert into tabloom.users (email, password_hash, active) values ('ada@example.com', 'x', false), ('bo@example.com', 'x', true)`)
    await pool.query(`insert into tabloom.withheld (restore_id, kind, item, who, about, saved) select (select max(id) from tabloom.restores), 'user', id::text, email, '', to_jsonb(u) from tabloom.users u where email = 'ada@example.com'`)
    await pool.query(`insert into tabloom.withheld (restore_id, kind, item, who, about, saved) select (select max(id) from tabloom.restores), 'admin', id::text, email, '', to_jsonb(u) from tabloom.users u where email = 'bo@example.com'`)
    const page = await world.open(browser, { phone, home: true })
    page.setDefaultTimeout(5000)
    await page.getByText('備份之後收回的 2 項先沒有恢復。').waitFor()
    await shot(page, `還原後-${name}-提醒`)
    await page.getByRole('button', { name: '打開來看' }).click()
    const dialog = page.locator('dialog[open]').last()
    await dialog.getByText('帳號在備份之後停用了').waitFor()
    expect(await dialog.getByRole('button', { name: '先勾要恢復的' }).isDisabled()).toBe(true)
    await dialog.getByRole('checkbox', { name: /ada@example\.com/ }).check()
    await shot(page, `還原後-${name}-勾選`)
    await dialog.getByRole('button', { name: '恢復勾選的 1 項' }).click()
    await dialog.getByText('已恢復 1 項。').waitFor()
    await dialog.getByRole('button', { name: '都不恢復' }).click()
    await dialog.getByText('都處理好了。').waitFor()
    await dialog.getByRole('button', { name: '關閉' }).first().click()
    expect(await page.getByText('還原過備份').count()).toBe(0)
    expect((await pool.query(`select email, active, admin from tabloom.users where email in ('ada@example.com', 'bo@example.com') order by email`)).rows)
      .toEqual([{ email: 'ada@example.com', active: true, admin: false }, { email: 'bo@example.com', active: true, admin: false }])
  } finally { await world.close() }
})

test('還原到別的地方時，請系統管理員看過誰有權限', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.pool.query(`insert into tabloom.restores (at, compared) values (now(), false)`)
    const page = await world.open(browser, {})
    page.setDefaultTimeout(5000)
    await page.getByText('沒有之前的權限可以比，請看過誰有權限。').waitFor()
    await page.getByRole('button', { name: '打開來看' }).click()
    await shot(page, '還原後-別的地方')
    await page.getByRole('button', { name: '權限都看過了' }).click()
    await page.getByText('都處理好了。').waitFor()
  } finally { await world.close() }
})
