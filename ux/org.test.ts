import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 組織異動：貼上名單、合併與拆分、登入系統給錯名單，以及管理者一次確認。人與部門都是編造的。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const shot = async (page: Page, name: string) => {
  expect(await problems(page), name).toEqual([])
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png`, animations: 'disabled' })
}

/** 兩個部門，業務部看得到示範資料庫；ada 另外有個別的權限。 */
async function office(phone: boolean, dark = false) {
  const world = await newWorld(), { pool, call } = world
  await pool.query(`insert into tabloom.users (email, password_hash, active) select n || '@example.com', 'x', true from unnest('{ada,bo,cy,dan,eva,finn,gia,hal}'::text[]) n`)
  await pool.query(`insert into tabloom.groups (name) values ('業務部'), ('採購部')`)
  await pool.query(`insert into tabloom.group_members select g.id, u.id from tabloom.groups g join tabloom.users u on split_part(u.email, '@', 1) = any(case g.name when '業務部' then '{ada,bo,cy,dan}'::text[] else '{eva,finn}' end)`)
  const { rows: [g] } = await pool.query<{ id: string }>(`select id::text from tabloom.groups where name = '業務部'`)
  await call('POST', '/groups', { group: g!.id, access: 'view', hidden: [] })
  await call('POST', '/members', { email: 'ada@example.com', access: 'edit' })
  const page = await world.open(browser, { phone })
  if (dark) await page.emulateMedia({ colorScheme: 'dark' })
  page.setDefaultTimeout(5000)
  const account = async () => {
    if (phone && !await page.getByRole('button', { name: /你的帳號與設定/ }).isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('部門調整', { exact: true }).click()
  }
  return { world, pool, page, dialog: page.locator('dialog[open]').last(), account }
}

test.each([['電腦', false], ['手機', true]] as const)('%s：貼上名單，先看差別再更新；調走的人由管理者一次確認', { timeout: 60_000 }, async (name, phone) => {
  const { world, page, dialog, account, pool } = await office(phone, phone)
  try {
    await account()
    await dialog.getByLabel(/貼在這裡/).fill('姓名\t部門\tEmail\t狀態\n艾達\t採購部\tada@example.com\t在職\n小波\t業務部\tbo@example.com\t在職\n小希\t業務部\tcy@example.com\t在職\n小丹\t業務部\tdan@example.com\t離職\n伊娃\t採購部\teva@example.com\t在職\n芬恩\t採購部、研發部\tfinn@example.com\t在職\n沒有信箱的人\t採購部\t\t在職')
    await dialog.getByText('讀到 6 人、3 個部門').waitFor()
    await shot(page, `${name}-roster`)
    await dialog.getByRole('button', { name: '看會變成怎樣' }).click()
    await dialog.getByText('名單寫著離職，會停用帳號').waitFor()
    await dialog.getByLabel(/建立「研發部」/).check()
    await dialog.getByText('會建立：').waitFor()
    await shot(page, `${name}-roster-plan`)
    await dialog.getByRole('button', { name: '確認，照名單更新' }).click()
    await dialog.getByText('照名單更新了').waitFor()
    expect((await pool.query(`select from tabloom.users where not active`)).rowCount).toBe(1)
    await dialog.getByRole('button', { name: '變動紀錄' }).click()
    await dialog.getByText('dan@example.com 的帳號停用').waitFor()
    await shot(page, `${name}-log`)
    await dialog.getByRole('button', { name: '關閉' }).click()
    // 個別開給 ada 的，馬上請管理者確認。手機上選單還開著，回到平常的畫面。
    if (phone) await page.reload()
    await page.getByText('有 1 項權限要你確認').waitFor()
    await shot(page, `${name}-banner`)
    await page.getByRole('button', { name: '打開來看' }).click()
    await dialog.getByText('離開了「業務部」，現在在「採購部」。').waitFor()
    await shot(page, `${name}-review`)
    await dialog.getByLabel('ada@example.com 的權限要怎麼處理').selectOption('不再給')
    await dialog.getByRole('button', { name: '確認這 1 項' }).click()
    await dialog.getByText('現在沒有要確認的權限。').waitFor()
    await dialog.getByRole('button', { name: '變動紀錄' }).click()
    await dialog.getByText('權限檢查，由 me@example.com').waitFor()
    await dialog.getByRole('button', { name: '關閉' }).click()
    expect(await page.getByText('項權限要你確認').count()).toBe(0)
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：合併先留給原本的人，拆分時選每個人到哪裡', { timeout: 60_000 }, async (name, phone) => {
  const { world, page, dialog, account, pool } = await office(phone)
  try {
    await account()
    await dialog.getByRole('button', { name: '合併、拆分' }).click()
    await dialog.getByLabel(/^業務部/).check(); await dialog.getByLabel(/^採購部/).check()
    await shot(page, `${name}-regroup-pick`)
    await dialog.getByRole('button', { name: '合併成一個部門' }).click()
    await dialog.getByLabel('新部門的名稱').fill('營運部')
    await shot(page, `${name}-merge`)
    await dialog.getByRole('button', { name: '看會變成怎樣' }).click()
    await dialog.getByText('每個人看得到的資料都和現在一樣').waitFor()
    await dialog.getByRole('button', { name: '回去改' }).click()
    await dialog.getByLabel('原本的人先照舊').uncheck(); await dialog.getByLabel('「營運部」全部的人').check()
    await dialog.getByRole('button', { name: '看會變成怎樣' }).click()
    await dialog.getByText('eva@example.com、finn@example.com').waitFor()
    await shot(page, `${name}-merge-plan`)
    await dialog.getByRole('button', { name: '確認，這樣調整' }).click()
    await dialog.getByText('部門調整好了').waitFor()
    await dialog.getByLabel(/^營運部/).check()
    await dialog.getByRole('button', { name: '拆成幾個部門' }).click()
    await dialog.getByLabel('第 2 個新部門的名稱').fill('客服部')
    await dialog.getByLabel('finn@example.com 到哪個部門').selectOption('「客服部」')
    await dialog.getByLabel('「客服部」全部的人').uncheck()
    await shot(page, `${name}-split`)
    await dialog.getByRole('button', { name: '看會變成怎樣' }).click()
    await dialog.getByText('不能再用').waitFor()
    await shot(page, `${name}-split-plan`)
    await dialog.getByRole('button', { name: '確認，這樣調整' }).click()
    await dialog.getByText('部門調整好了').waitFor()
    expect((await pool.query(`select g.name, count(*)::int as n from tabloom.group_people p join tabloom.groups g on g.id = p.group_id group by 1 order by 1`)).rows).toEqual([{ name: '客服部', n: 1 }, { name: '營運部', n: 5 }])
  } finally { await world.close() }
})

test('登入系統給錯名單：一打開就提醒，看得到是誰、哪裡來的；按了才套用', { timeout: 60_000 }, async () => {
  const { world, page, dialog, pool } = await office(true)
  try {
    await pool.query(`insert into tabloom.groups (name, claim) values ('研發部', '/研發部'), ('客服部', '/客服部')`)
    await pool.query(`update tabloom.users set company_groups = '{/研發部}', company_at = now(), company_held = '{}', held_at = now() where split_part(email, '@', 1) in ('bo', 'cy', 'eva')`)
    await pool.query(`update tabloom.users set company_groups = '{/客服部}', company_at = now() where split_part(email, '@', 1) in ('gia', 'hal')`)
    await pool.query(`update tabloom.users set company_groups = '{/客戶服務部}' where split_part(email, '@', 1) in ('gia', 'hal')`)
    await page.reload()
    await page.getByText('3 人的權限先照舊，等你確認').waitFor()
    await page.getByRole('button', { name: '打開來看' }).tap()
    await dialog.getByText('「研發部」一下子少了很多人').waitFor()
    await shot(page, '手機-news')
    await dialog.getByRole('button', { name: '是同一個部門' }).tap()
    await dialog.getByText('大家照常能用').waitFor()
    await dialog.getByRole('button', { name: '沒有弄錯，讓他們離開' }).tap()
    await dialog.getByText('現在沒有從登入系統讀部門').waitFor()
    expect((await pool.query(`select from tabloom.users where company_held is not null`)).rowCount).toBe(0)
  } finally { await world.close() }
})
