import type { Browser, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 邀請、交接、停用與期限：做錯時要看得到，不能看起來像做完了。人名都是編造的。

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const BOTH = [['電腦', false], ['手機', true]] as const
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png`, animations: 'disabled' })
  expect(await problems(page), name).toEqual([])
}
/** 像使用者一樣貼上；直接填字不會經過貼上的處理。 */
const paste = (box: Locator, text: string) => box.evaluate((e, text) => { const data = new DataTransfer(); data.setData('text/plain', text); e.focus(); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) }, text)
/** 整塊都在畫面內，也沒有被外面可以捲動的清單切掉。 */
const visible = (page: Page, name: string) => page.getByRole('group', { name }).evaluate((e) => {
  const r = e.getBoundingClientRect(), list = e.closest('.people')!.getBoundingClientRect()
  return r.top >= Math.max(0, list.top) - 1 && r.bottom <= Math.min(innerHeight, list.bottom) + 1
})

test.each(BOTH)('%s：一次邀請好幾位，寫錯的列出來、不送，其他人照樣邀請', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
  try {
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    const box = dialog.getByLabel('分享給誰'), tags = dialog.locator('.person-tag')
    await paste(box, 'a1@example.com\na2@example.com\na3@example\nb.example.com\na4@example.com')
    await dialog.getByText('讀到 5 位，其中 2 位要先處理。').waitFor()
    await dialog.getByText('a3@example找不到，按一下改').waitFor()
    await shot(page, `${name}-invite-wrong`)
    await dialog.getByRole('button', { name: '邀請 3 位' }).click()
    await dialog.getByText('「a3@example」「b.example.com」還不知道是誰，沒有邀請。改好再按一次。').waitFor()
    await shot(page, `${name}-invite-sent`)
    expect(await tags.count()).toBe(2)
    const invited = async () => (await world.pool.query<{ email: string }>(`select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email <> 'me@example.com' order by 1`)).rows.map((r) => r.email)
    expect(await invited()).toEqual(['a1@example.com', 'a2@example.com', 'a4@example.com'])
    // 按一下寫錯的那個就能改。
    await tags.getByRole('button', { name: /^b\.example/ }).click()
    expect(await box.inputValue()).toBe('b.example.com')
    await box.fill('b@example.com')
    await box.press('Enter')
    await tags.getByText('b@example.com', { exact: true }).waitFor()
    // 只有一位寫對時，表單也不收起來，還沒處理的看得到。
    await dialog.getByRole('button', { name: '邀請', exact: true }).click()
    await dialog.getByText('「a3@example」還不知道是誰，沒有邀請。改好再按一次。').waitFor()
    await expect.poll(invited).toContain('b@example.com')
    await tags.getByRole('button', { name: '拿掉 a3@example' }).click()
    await box.fill('a3@example.com')
    await box.press('Enter')
    await box.press('Enter')
    await expect.poll(invited).toContain('a3@example.com')
  } finally { await world.close() }
})

test.each(BOTH)('%s：全部交給別人時，用標題記名字的表也列出來，成交算結束，選人的清單接在輸入框下面', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld({ demo: false })
  try {
    const { call } = world, text = (name: string) => ({ name, kind: 'text' })
    await call('POST', '/tables', { name: '值班表', fields: [text('值班人'), { name: '日期', kind: 'date' }] })
    await call('POST', '/tables', { name: '同仁名冊', fields: [text('姓名'), text('分機')] })
    await call('POST', '/tables', { name: '客戶', fields: [text('公司'), { name: '負責人', kind: 'select', options: ['林小雨', '陳大文'] }, { name: '進度', kind: 'select', options: ['洽談中', '成交'] }] })
    await world.pool.query(`
      insert into public."值班表" ("值班人", "日期") values ('林小雨', '2026-12-29'), ('林小雨', '2026-12-30'), ('陳大文', '2026-12-31');
      insert into public."同仁名冊" ("姓名", "分機") values ('林小雨', '11'), ('陳大文', '12'), ('周小妹', '13');
      insert into public."客戶" ("公司", "負責人", "進度") values ('甲公司', '林小雨', '洽談中'), ('乙公司', '林小雨', '成交'), ('丙公司', '陳大文', '洽談中')`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '找所有表格' }).first().click()
    const find = page.getByLabel('在所有表格裡找')
    // 只在名冊裡有自己一筆的人，不問要不要換。
    await find.fill('周小妹')
    await page.getByText('找到 1 筆').waitFor()
    expect(await page.getByRole('button', { name: '全部交給別人' }).count()).toBe(0)
    await find.fill('林小雨')
    await page.getByRole('button', { name: '全部交給別人' }).click()
    await dialog.getByText('有 2 張表的標題就是「林小雨」').waitFor()
    await shot(page, `${name}-hand`)
    await dialog.getByText('有 1 筆看起來已經結束').waitFor()
    await dialog.getByLabel('交給誰').click()
    const input = (await dialog.getByLabel('交給誰').boundingBox())!, choices = (await dialog.locator('.choices').boundingBox())!
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}-hand-pick.png` })
    expect(Math.abs(choices.y - input.y - input.height)).toBeLessThan(12)
    expect(Math.abs(choices.x - input.x)).toBeLessThan(12)
    await dialog.locator('.choices li', { hasText: '陳大文' }).click()
    await dialog.getByRole('button', { name: '換 1 筆' }).waitFor()
    await dialog.getByRole('region', { name: '值班表的值班人' }).getByRole('checkbox').first().check()
    await dialog.getByText('有 1 張表的標題就是「林小雨」').waitFor()
    await dialog.getByRole('button', { name: '換 3 筆' }).click()
    await page.getByText('已經把 3 筆的「林小雨」換成「陳大文」').waitFor()
    const one = async (sql: string) => (await world.pool.query<{ v: string }>(sql)).rows.map((r) => r.v)
    expect(await one(`select "值班人" as v from public."值班表"`)).toEqual(['陳大文', '陳大文', '陳大文'])
    expect(await one(`select "負責人" as v from public."客戶" order by id`)).toEqual(['陳大文', '林小雨', '陳大文'])
    expect(await one(`select "姓名" as v from public."同仁名冊" order by id`)).toEqual(['林小雨', '陳大文', '周小妹'])
  } finally { await world.close() }
})

test.each(BOTH)('%s：使用者很多時按停用，確認的地方就在看得到的範圍', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    await world.pool.query(`insert into tabloom.users (email, password_hash, active) select 'p' || lpad(n::text, 2, '0') || '@example.com', 'x', true from generate_series(1, 40) n`)
    await world.pool.query(`insert into tabloom.databases (name, owner_id, host, port, database, schema_name, ssl) select '資料庫 ' || u.id, u.id, 'db.example', 5432, 'x', 's' || u.id, 'disable' from tabloom.users u where u.email in ('p06@example.com', 'p40@example.com')`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('使用者', { exact: true }).click()
    for (const who of ['p06', 'p40']) {
      await dialog.getByRole('button', { name: `停用 ${who}@example.com`, exact: true }).click()
      await page.getByRole('group', { name: `停用 ${who}@example.com 之前` }).waitFor()
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}-off-${who}.png` })
      expect(await visible(page, `停用 ${who}@example.com 之前`)).toBe(true)
      await dialog.getByRole('button', { name: '先不停用' }).click()
    }
  } finally { await world.close() }
})

test.each(BOTH)('%s：同事看得到自己能用到哪一天，過期後說明原因，也能申請', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { as: 'view', email: 'lin@example.com', phone, today: true, home: true })
    page.setDefaultTimeout(5000)
    const mine = `user_id = (select id from tabloom.users where email = 'lin@example.com')`
    const until = new Date(Date.now() + 5 * 864e5)
    await world.pool.query(`update tabloom.members set until = $1 where ${mine}`, [until])
    await page.reload()
    const day = until.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })
    if (phone) await page.locator('.home-until', { hasText: `你可以用到 ${day}` }).waitFor()
    await shot(page, `${name}-until`)
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.side-until', { hasText: day }).waitFor()
    await shot(page, `${name}-until-side`)
    const { rows: [d] } = await world.pool.query<{ id: string; name: string }>('select id::text, name from tabloom.databases')
    await world.pool.query(`update tabloom.members set until = now() - interval '1 minute' where ${mine}`)
    // 原本存的連結與首頁都要說。
    await page.goto(`${world.origin}/#${d!.id}`)
    await page.reload()
    await page.getByRole('heading', { name: `「${d!.name}」可以用的期限到了` }).waitFor()
    await shot(page, `${name}-ended-link`)
    await page.goto(`${world.origin}/#`)
    await page.reload()
    await page.getByText(`「${d!.name}」可以用的期限到了`).waitFor()
    await shot(page, `${name}-ended`)
    await page.getByRole('button', { name: '申請繼續用' }).click()
    await page.getByRole('button', { name: '送出申請' }).click()
    await page.getByText('已經送出申請').waitFor()
    // 別人看不到他的期限；管理者移除的不說成期限到了。
    const other = await world.open(browser, { as: 'view', email: 'wu@example.com', phone, home: true })
    expect(await other.getByText('期限到了').count()).toBe(0)
    await world.pool.query(`delete from tabloom.members where user_id = (select id from tabloom.users where email = 'wu@example.com')`)
    await other.goto(`${world.origin}/#`)
    await other.reload()
    await other.getByRole('heading', { name: '現在沒有你能看的資料' }).waitFor()
    expect(await other.getByText('期限到了').count()).toBe(0)
  } finally { await world.close() }
})

test.each(BOTH)('%s：還有別的資料可以看的人，過期的那一個說一次，按知道了就不再說', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { as: 'view', email: 'lin@example.com', phone, today: true, home: true })
    page.setDefaultTimeout(5000)
    await world.pool.query(`with d as (insert into tabloom.databases (name, owner_id, host, port, database, schema_name, ssl) select '去年的專案', owner_id, 'db.example', 5432, 'x', 'old', 'disable' from tabloom.databases returning id)
      insert into tabloom.members (database_id, user_id, access, until) select d.id, u.id, 'view', now() - interval '1 minute' from d, tabloom.users u where u.email = 'lin@example.com'`)
    await page.reload()
    await page.getByText('「去年的專案」可以用的期限到了').waitFor()
    await shot(page, `${name}-ended-other`)
    await page.getByRole('button', { name: '知道了' }).click()
    await page.reload()
    await page.locator('.home').waitFor()
    await page.waitForTimeout(500)
    expect(await page.getByText('期限到了').count()).toBe(0)
  } finally { await world.close() }
})

test.each(BOTH)('%s：只能看的人打開表單，沒有改不了的按鈕', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    const owner = await world.open(browser)
    owner.setDefaultTimeout(5000)
    await owner.getByText('＋ 圖表、日曆…').click()
    await owner.locator('.layouts').getByText('表單', { exact: true }).click()
    await owner.getByRole('button', { name: '建立表單' }).click()
    await owner.getByRole('button', { name: '請同事填寫' }).waitFor()
    const at = owner.url()
    for (const as of [undefined, 'view'] as const) {
      const page = await world.open(browser, { as, phone, home: true })
      page.setDefaultTimeout(5000)
      await page.goto(at)
      await (as ? page.getByRole('heading', { name: '你還不能填寫這份表單' }) : page.locator('.form-page')).waitFor()
      expect(await page.getByRole('button', { name: '修改表單' }).count(), as ?? '管理者').toBe(as ? 0 : 1)
      expect(await page.getByRole('button', { name: '請同事填寫' }).count(), as ?? '管理者').toBe(as ? 0 : 1)
      await shot(page, `${name}-form-${as ?? 'owner'}`)
    }
  } finally { await world.close() }
})

test.each(BOTH)('%s：同意以後對方的畫面自己更新；再同意時照以前的限制，也給期限', { timeout: 90_000 }, async (name, phone) => {
  const world = await newWorld(), { pool, call } = world
  try {
    const page = await world.open(browser, { as: 'guest', phone }), boss = await world.open(browser, { phone, today: true })
    page.setDefaultTimeout(5000); boss.setDefaultTimeout(5000)
    const { rows: [d] } = await pool.query<{ id: string }>('select id::text from tabloom.databases')
    await page.getByText('系統管理員：me@example.com').waitFor()
    expect(await page.getByText('PostgreSQL').count()).toBe(0)
    await shot(page, `${name}-nothing`)
    const until = async () => (await pool.query<{ until: string | null }>(`select m.until from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'guest@example.com'`)).rows[0]
    const dialog = boss.locator('dialog[open]').last()
    const members = async () => {
      if (phone && !await boss.getByRole('button', { name: /邀請同事、設定權限/ }).isVisible()) await boss.getByRole('button', { name: /所有表格/ }).click()
      await boss.getByRole('button', { name: /邀請同事、設定權限/ }).click()
    }
    const ask = async () => {
      await page.goto(`${world.origin}/#${d!.id}`); await page.reload()
      await page.getByRole('button', { name: '送出申請' }).click()
      await page.getByText('這裡會自己更新').waitFor()
    }
    // 第一次：藏起一張表，沒有期限。
    await ask()
    await shot(page, `${name}-asked`)
    await members()
    await dialog.locator('.request summary', { hasText: '看得到哪些表格' }).click()
    await dialog.locator('.request').getByLabel('專案').uncheck()
    await dialog.getByRole('button', { name: '同意', exact: true }).click()
    const opened = () => page.locator('.home, .grid, .cards').first().waitFor({ timeout: 15_000 })
    await opened()
    await shot(page, `${name}-agreed`)
    // 已經在名單上的人補期限；藏起來的表照舊。
    await dialog.getByRole('button', { name: /^已經在用的人/ }).click(); await dialog.getByRole('button', { name: /^guest.* 的其他設定/ }).click()
    await dialog.getByRole('button', { name: 'guest@example.com 設期限' }).click()
    await shot(boss, `${name}-set-until`)
    await dialog.getByRole('button', { name: '用到這一天' }).click()
    await dialog.getByRole('button', { name: 'guest@example.com 改期限' }).waitFor()
    expect(Date.parse((await until())!.until!)).toBeGreaterThan(Date.now() + 28 * 864e5)
    const hidden = async () => (await call('GET', '/members') as { members: { email: string; limits: { table: string; hidden?: boolean }[] }[] }).members.find((m) => m.email === 'guest@example.com')?.limits.filter((l) => l.hidden).map((l) => l.table)
    expect(await hidden()).toEqual(['專案'])
    await dialog.getByRole('button', { name: '關閉' }).or(boss.locator('.dialog-x')).first().click()
    // 期限到了再申請一次。
    await pool.query(`update tabloom.members set until = now() - interval '1 minute' where user_id = (select id from tabloom.users where email = 'guest@example.com')`)
    await page.goto(`${world.origin}/#`); await page.reload()
    await page.getByText('管理者是 me@example.com').waitFor()
    await ask()
    await members()
    await dialog.getByText(/以前的期限在 .* 到了，這次先給 30 天。當時看不到「專案」，先照舊。/).waitFor()
    await shot(boss, `${name}-again`)
    await dialog.getByRole('button', { name: '同意', exact: true }).click()
    await opened()
    expect(await hidden()).toEqual(['專案'])
    expect(Date.parse((await until())!.until!)).toBeGreaterThan(Date.now() + 28 * 864e5)
    // 移除以後再申請；管理者看過決定全部都給，就真的全部都給。
    await call('DELETE', `/members/${(await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'guest@example.com'`)).rows[0]!.id}`)
    await expect.poll(until).toBeUndefined()
    await ask()
    await boss.reload()
    await members()
    await dialog.getByText('以前用過，後來移除了。').waitFor()
    await dialog.locator('.request summary', { hasText: '看得到哪些表格' }).click()
    await dialog.locator('.request').getByLabel('專案').check()
    await dialog.getByRole('button', { name: '同意', exact: true }).click()
    await opened()
    expect(await hidden()).toEqual([])
  } finally { await world.close() }
})

test.each(BOTH)('%s：已停用的人不能選來接手管理', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    for (const who of ['lin', 'wu', 'chen']) await world.addMember('edit', `${who}@example.com`)
    await world.pool.query(`update tabloom.users set active = false where email = 'wu@example.com'`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    await dialog.getByRole('button', { name: /^已經在用的人/ }).click()
    await dialog.getByText('已停用，不能登入').waitFor()
    await shot(page, `${name}-off-listed`)
    await dialog.getByRole('button', { name: '換人管理這個資料庫' }).click()
    await dialog.getByLabel('交給誰').click()
    await dialog.getByRole('option').nth(1).waitFor()
    expect((await dialog.getByRole('option').locator('small').allInnerTexts()).toSorted()).toEqual(['chen@example.com', 'lin@example.com'])
    await shot(page, `${name}-heirs`)
  } finally { await world.close() }
})

test.each(BOTH)('%s：停用前列出他負責哪幾張表', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    const ed = await world.colleague('ed@example.com')
    for (const t of ['商機', '設備借用', '值班表']) await ed('POST', '/tables', { name: t, fields: [{ name: '名稱', kind: 'text' }] })
    await world.pool.query('delete from tabloom.drafts')
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('使用者', { exact: true }).click()
    await dialog.getByRole('button', { name: '停用 ed@example.com', exact: true }).click()
    const box = page.getByRole('group', { name: '停用 ed@example.com 之前' })
    await box.getByText('他負責的 3 張表，先由管理者接手').waitFor()
    for (const t of ['商機', '設備借用', '值班表']) expect(await box.innerText()).toContain(t)
    await shot(page, `${name}-duties`)
    expect(await visible(page, '停用 ed@example.com 之前')).toBe(true)
  } finally { await world.close() }
})

test.each(BOTH)('%s：換部門後單獨給的權限停掉：部門看得到就說變成只能看，都看不到就說期限到了', { timeout: 90_000 }, async (name, phone) => {
  const world = await newWorld(), { pool, call } = world
  try {
    const page = await world.open(browser, { as: 'edit', email: 'pat@example.com', phone, today: true, home: true })
    page.setDefaultTimeout(5000)
    const { rows: [g] } = await pool.query<{ id: string }>(`with g as (insert into tabloom.groups (name) values ('採購部') returning id), m as (insert into tabloom.group_members select g.id, u.id from g, tabloom.users u where u.email = 'pat@example.com') select id::text from g`)
    await call('POST', '/groups', { group: g!.id, access: 'view', hidden: [] })
    await pool.query(`update tabloom.members set asked_at = now() - interval '15 days', asked_why = 'moved' where user_id = (select id from tabloom.users where email = 'pat@example.com')`)
    await page.reload()
    await page.getByText(/現在只能看。單獨給你的「可以改」在 .* 到期了，管理者是 me@example.com/).waitFor()
    await shot(page, `${name}-less`)
    await page.getByRole('button', { name: '申請可以改' }).click()
    await page.getByRole('heading', { name: /申請修改/ }).waitFor()
    await page.keyboard.press('Escape')
    // 部門後來也不給了。
    const { rows: [s] } = await pool.query<{ id: string }>('select id::text from tabloom.shares')
    await call('DELETE', `/groups/${s!.id}`)
    await page.goto(`${world.origin}/#`); await page.reload()
    await page.getByText('可以用的期限到了').waitFor()
    await shot(page, `${name}-moved-ended`)
    await page.getByRole('button', { name: '申請繼續用' }).click()
    await page.getByRole('button', { name: '送出申請' }).waitFor()
  } finally { await world.close() }
})

test.each(BOTH)('%s：全形字的 email 換成半形並說出來；只貼換部門的人時寫出他還留在舊部門', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld(), { pool } = world
  try {
    await pool.query(`insert into tabloom.users (email, password_hash, active) values ('pat@example.com', 'x', true)`)
    await pool.query(`with g as (insert into tabloom.groups (name) values ('業務部'), ('採購部') returning id, name) insert into tabloom.group_members select g.id, u.id from g, tabloom.users u where g.name = '業務部' and u.email = 'pat@example.com'`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    await paste(dialog.getByLabel('分享給誰'), 'ａ4@example.com\nb@example.com')
    await dialog.getByText('全形字已經換成半形：「a4@example.com」').waitFor()
    await shot(page, `${name}-half`)
    await dialog.getByRole('button', { name: '邀請 2 位' }).click()
    await dialog.getByText('已經邀請 2 位').waitFor()
    expect((await pool.query(`select email from tabloom.users where email like 'a%'`)).rows).toEqual([{ email: 'a4@example.com' }])
    await page.reload()
    if (phone && !await page.getByRole('button', { name: /你的帳號與設定/ }).isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('部門調整', { exact: true }).click()
    await dialog.getByLabel(/貼在這裡/).fill('email\t部門\npat@example.com\t採購部')
    await dialog.getByRole('button', { name: '看會變成怎樣' }).click()
    await dialog.getByText('pat@example.com 仍然在「業務部」，那邊的權限也還在').waitFor()
    await shot(page, `${name}-stay`)
  } finally { await world.close() }
})

test.each(BOTH)('%s：打姓名的一部分就跳出來選；貼一串名單變成一個個人名，同名的選部門，找不到的改掉', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld(), { pool } = world
  try {
    await pool.query(`insert into tabloom.people (email, name, account, department, listed) values ('rain.lin@example.com', '林小雨', 'rain.lin', '業務部', true), ('yijun@example.com', '陳怡君', 'yijun', '業務部', true), ('ic.chen@example.com', '陳怡君', 'ic.chen', '品保部', true), ('dm.wang@example.com', '王大明', 'dm.wang', '採購部', true)`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    const box = dialog.getByLabel('分享給誰'), tags = dialog.locator('.person-tag'), options = dialog.getByRole('option')
    await box.pressSequentially('怡君')
    await options.nth(1).waitFor()
    await shot(page, `${name}-find`)
    await options.filter({ hasText: '業務部' }).click()
    expect(await tags.allInnerTexts()).toEqual([expect.stringContaining('陳怡君')])
    await box.press('Backspace')
    expect(await tags.count()).toBe(0)
    // 鍵盤：打帳號，按 Enter 選第一位。
    await box.pressSequentially('rain')
    await options.first().waitFor()
    await box.press('Enter')
    await tags.getByText('林小雨').waitFor()
    await paste(box, '林小雨, dm.wang@example.com；陳怡君\n"Chang, Amy" <amy@example.com>\n沒有人、new@example.com')
    await dialog.getByText('讀到 6 位，其中 2 位要先處理。').waitFor()
    await shot(page, `${name}-list`)
    await tags.getByRole('button', { name: /^陳怡君有 2 位/ }).click()
    await options.filter({ hasText: '品保部' }).click()
    await tags.getByRole('button', { name: /^沒有人/ }).click()
    await box.fill('yijun')
    await options.first().waitFor()
    await box.press('Enter')
    await expect.poll(() => tags.locator('[title]').evaluateAll((all) => all.map((e) => (e as HTMLElement).title))).toEqual(['rain.lin@example.com', 'dm.wang@example.com', 'ic.chen@example.com', 'amy@example.com', 'yijun@example.com', 'new@example.com'])
    await shot(page, `${name}-settled`)
    await dialog.getByRole('button', { name: '邀請 6 位' }).click()
    await dialog.getByText('已經邀請 6 位').waitFor()
    expect((await pool.query('select from tabloom.members')).rowCount).toBe(7)
    expect((await pool.query(`select name from tabloom.people where email = 'amy@example.com'`)).rows).toEqual([])
  } finally { await world.close() }
})

test.each(BOTH)('%s：貼上部門代號，分享時打代號選整組；人很多時先提醒', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld(), { pool } = world
  try {
    await pool.query(`insert into tabloom.groups (name) values ('業務一部')`)
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('群組', { exact: true }).click()
    await dialog.getByText('從 Excel 一次貼上代號與名稱').click()
    await dialog.getByLabel(/^複製代號和名稱/).fill('代號\t名稱\nA3100\t業務一部\nA3110\t業務一部北區\nA0000\t全公司')
    await dialog.getByText('新建立 2 組，1 組補上代號。').waitFor()
    await shot(page, `${name}-codes-paste`)
    await dialog.getByRole('button', { name: '存起來' }).click()
    await dialog.getByText('存好 3 個代號，分享時打代號就找得到整組。').waitFor()
    await shot(page, `${name}-codes`)
    await pool.query(`insert into tabloom.users (email, password_hash) select 'm' || i || '@example.com', 'x' from generate_series(1, 120) i`)
    await pool.query(`insert into tabloom.group_members (group_id, user_id) select g.id, u.id from tabloom.groups g, tabloom.users u where u.email ~ '^m\\d' and (g.code = 'A0000' or (g.code = 'A3100' and u.email in ('m1@example.com', 'm2@example.com')))`)
    await pool.query(`insert into tabloom.people (email, name, account) values ('m1@example.com', '林小雨', 'a31.lin'), ('m2@example.com', '陳怡君', null), ('dm.wang@example.com', '王大明', null)`)
    await page.reload()
    const invite = page.getByRole('button', { name: '邀請同事、設定權限' }), tablesButton = page.getByRole('button', { name: '所有表格', exact: true })
    await invite.or(tablesButton).first().waitFor()
    if (!await invite.isVisible()) await tablesButton.click()
    await invite.click()
    const box = dialog.getByLabel('分享給誰'), tags = dialog.locator('.person-tag'), options = dialog.getByRole('listbox').getByRole('option')
    await box.pressSequentially('a31')
    await options.filter({ hasText: '林小雨' }).waitFor()
    expect((await options.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))).toEqual([expect.stringContaining('業務一部 A3100'), expect.stringContaining('業務一部北區 A3110'), expect.stringContaining('林小雨')])
    await shot(page, `${name}-code-find`)
    await box.press('Enter')
    await tags.getByText('A3100・2 人').waitFor()
    await dialog.getByText('林小雨、陳怡君').waitFor()
    // 混著貼：代號是整組，名字是一位。
    await paste(box, 'A0000、王大明')
    await dialog.getByText('「全公司」有 120 人，全部都會看得到。').waitFor()
    await dialog.getByRole('button', { name: '確定分享給最多 123 人' }).waitFor()
    await shot(page, `${name}-code-many`)
    await dialog.getByRole('button', { name: '拿掉 全公司' }).click()
    await dialog.getByRole('button', { name: '分享給 1 組和 1 位' }).click()
    await dialog.getByText('「業務一部」的 2 個人登入後就會看到').waitFor()
    await shot(page, `${name}-code-done`)
    expect((await pool.query('select g.code from tabloom.shares s join tabloom.groups g on g.id = s.group_id')).rows).toEqual([{ code: 'A3100' }])
    expect((await pool.query(`select from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'dm.wang@example.com'`)).rowCount).toBe(1)
  } finally { await world.close() }
})

test.each(BOTH)('%s：系統管理員貼名冊，之後就能用姓名找', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('使用者', { exact: true }).click()
    await dialog.getByText('讓大家用姓名找得到同事').click()
    await dialog.getByLabel(/^從 Excel 複製名冊/).fill('部門\t姓名\temail\t帳號\n業務部\t林小雨\train.lin@example.com\train.lin\n品保部\t沒信箱')
    await dialog.getByText('讀到 1 位，例如林小雨。有 1 列沒有 email，會略過。').waitFor()
    await shot(page, `${name}-book`)
    await dialog.getByRole('button', { name: '記下這 1 位' }).click()
    await dialog.getByText('記下 1 位，分享時打姓名就找得到。').waitFor()
    const box = dialog.getByLabel(/^邀請使用者/)
    await box.pressSequentially('小雨')
    await dialog.getByRole('option').getByText('業務部').waitFor()
    await shot(page, `${name}-book-find`)
    // 放進名冊不會有帳號。
    expect((await world.pool.query('select from tabloom.users')).rowCount).toBe(1)
  } finally { await world.close() }
})

test.each(BOTH)('%s：邀請和已經在用的人分開；看得到哪些表寫在一行，名單上按一下才看細節', { timeout: 60_000 }, async (name, phone) => {
  const world = await newWorld()
  try {
    await world.addMember('edit', 'lin@example.com')
    await world.call('POST', '/members', { email: 'new.person@example.com', access: 'view', hidden: ['工作'] })
    const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]').last()
    page.setDefaultTimeout(5000)
    await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
    await dialog.getByText('看得到全部 3 張表，一直可以用').waitFor()
    expect(await dialog.getByRole('button', { name: /^移除/ }).count()).toBe(0)
    await shot(page, `${name}-calm-invite`)
    await dialog.getByText('看得到全部 3 張表').click()
    await dialog.getByLabel('工作', { exact: true }).uncheck()
    await dialog.getByRole('button', { name: '30 天' }).click()
    await dialog.getByText(/^看得到 2 張，共 3 張表，用到 /).waitFor()
    await shot(page, `${name}-calm-scope`)
    await dialog.getByRole('button', { name: '已經在用的人 3' }).click()
    await dialog.getByRole('button', { name: '移除 new.person@example.com' }).waitFor()
    await dialog.getByRole('button', { name: '換人管理這個資料庫' }).waitFor()
    await dialog.getByText('還沒開啟連結，看不到「工作」').waitFor()
    await shot(page, `${name}-calm-list`)
    await dialog.getByRole('button', { name: 'new.person@example.com 的其他設定' }).click()
    await dialog.getByRole('button', { name: 'new.person@example.com 設期限' }).waitFor()
    await shot(page, `${name}-calm-more`)
  } finally { await world.close() }
})
