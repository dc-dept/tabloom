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
    await boss.getByText('他負責的 1 張表，先由管理者接手').waitFor()
    await shot(boss, 'deactivate')
    await boss.getByRole('button', { name: '停用', exact: true }).click()
    await boss.getByRole('button', { name: '啟用 leaver@example.com' }).waitFor()
    await boss.reload()
    // 提醒都在「要處理的」裡。
    await boss.locator('[data-guide=todo]').first().click()
    const orphan = boss.locator('.todo-line', { hasText: '「工作」由誰負責？' })
    await orphan.waitFor()
    await shot(boss, 'home')
    await orphan.getByRole('button').click()
    const pick = boss.getByLabel('「工作」由誰負責')
    expect(await pick.inputValue()).toBe('reader@example.com')
    await shot(boss, 'heirs')
    if (process.env.SHOT) { await boss.emulateMedia({ colorScheme: 'dark' }); await shot(boss, 'heirs-dark'); await boss.emulateMedia({ colorScheme: 'light' }) }
    await boss.getByRole('button', { name: '1 張表換人負責' }).click()
    await orphan.waitFor({ state: 'detached' })

    for (const phone of [false, true]) {
      const page = phone ? await world.open(browser, { phone, like: heir }) : heir
      page.setDefaultTimeout(8000)
      if (!phone) {
        await page.reload()
        await page.locator('[data-guide=todo]').first().click()
        const mine = page.locator('.todo-line', { hasText: '「工作」' })
        await mine.filter({ hasText: '交給你負責' }).waitFor()
        // 也該確認內容了，但接手時一起確認，同一張表只列一件。
        expect(await mine.count()).toBe(1)
        await mine.getByRole('button').click()
        await page.getByText('這張表現在由你負責，原本是 leaver').waitFor()
        await page.locator('.grid td').first().waitFor()
        await shot(page, 'handed')
        expect(await page.getByText('輪到你確認').count()).toBe(0)
        await page.getByRole('button', { name: '看懂這張表' }).click()
      } else {
        await page.locator('.sidebar').getByText('工作', { exact: true }).click()
        // 確認的日期寫到年，也不擠掉表名、不疊到「更多」。
        if (phone) expect(await page.locator('.table-head h1').evaluate((h) => [h, ...h.querySelectorAll('.ellipsis')].every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true)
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
      if (!phone) {
        // 確認後畫面先問一次「還有哪些沒看過」，才記下看過了；先問的那次晚一點才回來，也不能讓它又出現。
        await page.evaluate(() => {
          const ask = window.fetch, rest = (n: number) => new Promise((go) => setTimeout(go, n))
          window.fetch = async (...of) => {
            const url = String(of[0]), saw = /\/tables\/[^/]+\/handed$/.test(url)
            if (saw) await rest(500)
            const answer = await ask(...of)
            if (!saw && /\/handed$/.test(url)) await rest(1000)
            return answer
          }
        })
        await page.getByRole('button', { name: '內容都對' }).click()
        await page.getByText('這張表現在由你負責').waitFor({ state: 'detached' })
        await page.locator('.checked-on').getByText(/確認過$/).waitFor()
        expect(await page.getByText('輪到你確認').count()).toBe(0)
        await page.locator('[data-guide=todo]').first().click()
        await page.getByRole('heading', { name: '要處理的' }).waitFor()
        await page.locator('.todo-line', { hasText: '「工作」' }).waitFor({ state: 'detached' })
        await page.waitForTimeout(1500)
        expect(await page.locator('.todo-line', { hasText: '「工作」' }).count()).toBe(0)
      }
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
    await boss.getByRole('button', { name: /^已經在用的人/ }).click()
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
    await boss.getByRole('button', { name: /^已經在用的人/ }).click()
    await boss.getByRole('button', { name: '移除 gone@example.com' }).click()
    await boss.getByRole('button', { name: '停用 gone@example.com' }).click()
    await boss.getByText('他負責的 1 張表，先由管理者接手').waitFor()
    await shot(boss, 'gone')
    await boss.getByRole('button', { name: '停用', exact: true }).click()
    await boss.getByText('gone@example.com 不能再登入了。').waitFor()
    await shot(boss, 'gone-done')
    expect(await count(`select from tabloom.users where email = 'gone@example.com' and not active`)).toBe(1)
  } finally { await world.close() }
})

test('手機也看得到表和欄位的說明，寫說明的只有負責的人', { timeout: 120_000 }, async () => {
  const world = await newWorld()
  try {
    await world.pool.query(`comment on table "工作" is '每週例會要追的事，做完也留著'; comment on column "工作"."專案" is '照例會決定的填，還沒決定先空白'`)
    for (const as of ['view', 'edit', undefined] as const) {
      const page = await world.open(browser, { phone: true, ...(as && { as, email: `${as}er@example.com` }) })
      page.setDefaultTimeout(8000)
      await page.locator('.sidebar').getByText('工作', { exact: true }).tap()
      const head = page.locator('.table-head'), name = page.getByRole('heading', { name: '工作', exact: true }).getByRole('button')
      await name.waitFor()
      // 剛打開時按鈕還在長出來，等高度不再變才量。
      let tall = 0
      await expect.poll(async () => { const was = tall; tall = (await head.boundingBox())!.height; return tall === was }, { interval: 400, timeout: 8000 }).toBe(true)
      await name.tap()
      const about = page.getByText('每週例會要追的事，做完也留著')
      await about.waitFor()
      const box = (await about.boundingBox())!
      expect(box.x >= 0 && box.x + box.width <= page.viewportSize()!.width).toBe(true)
      expect((await head.boundingBox())!.height).toBe(tall)
      expect(await page.getByRole('button', { name: '修改說明' }).count()).toBe(as ? 0 : 1)
      await shot(page, `note-table-${as ?? 'keeper'}`)
      await name.tap()
      await about.waitFor({ state: 'detached' })
      await page.locator('.cards').getByRole('button').first().tap()
      const field = page.locator('.record-field[data-field="專案"]')
      await field.getByRole('button', { name: '說明' }).tap()
      await field.getByText('照例會決定的填，還沒決定先空白').waitFor()
      await shot(page, `note-field-${as ?? 'keeper'}`)
      await field.getByRole('button', { name: '說明' }).tap()
      await field.getByText('照例會決定的填，還沒決定先空白').waitFor({ state: 'detached' })
    }
    // 有說明時多一層按鈕，長表名仍要和畫面的分頁排在同一行。
    const wide = await world.open(browser)
    await wide.locator('.sidebar').getByText('工作', { exact: true }).click()
    const long = wide.locator('.named h1 .ellipsis')
    await long.evaluate((e) => { e.textContent = '每週例會要追蹤的所有專案工作與後續處理進度總表第二版' })
    const at = (await long.boundingBox())!, tab = (await wide.locator('.tabs').getByText('全部資料').boundingBox())!
    expect(at.x + at.width).toBeLessThan(tab.x)
    expect(Math.abs(at.y + at.height / 2 - tab.y - tab.height / 2)).toBeLessThan(12)
    await shot(wide, 'note-long')
  } finally { await world.close() }
})
