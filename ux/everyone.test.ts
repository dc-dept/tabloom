import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser } from 'playwright-core'
import { office } from './guides.ts'
import { launch, newWorld } from './world.ts'

// 「全公司」：系統管理員建立一次，管理者把資料庫分享給它，每個用公司帳號登入的人都看得到、只能看。
let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

test('建立「全公司」再分享：寫清楚是誰、只能看，不能選可以改；電腦與手機都做得完', { timeout: 90_000 }, async () => {
  for (const phone of [false, true]) {
    const world = await newWorld({ oidc: { issuer: 'https://sso.tabloom.example', clientId: 'x', clientSecret: 'x' } })
    try {
      await office!(world.call, world.pool)
      const page = await world.open(browser, { phone }); page.setDefaultTimeout(5000)
      const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
      await page.getByRole('button', { name: /你的帳號與設定/ }).click()
      await page.getByRole('button', { name: /^群組/ }).click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '群組' }) })
      await dialog.getByLabel('成員從哪裡來').selectOption({ label: '全公司：每個用公司帳號登入的人' })
      await dialog.getByText(/用 email 邀請的外部人員不算/).waitFor()
      await shot('new')
      await dialog.getByRole('button', { name: '建立' }).click()
      await dialog.getByText('每個用公司帳號登入的人，只能看').waitFor()
      // 只能有一個，建立之後就不再出現這個選項。
      expect(await dialog.locator('option', { hasText: '全公司：' }).count()).toBe(0)
      await shot('made')
      await dialog.getByRole('button', { name: '關閉' }).click()
      await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
      await page.getByRole('button', { name: '整個部門或群組' }).click()
      await page.locator('option', { hasText: '全公司（' }).waitFor({ state: 'attached' })
      const pick = page.getByLabel('哪一個群組')
      await pick.selectOption(await pick.locator('option', { hasText: '全公司（' }).getAttribute('value'))
      await page.getByText(/每個用公司帳號登入的人都看得到，只能看/).waitFor()
      expect(await page.getByLabel('他們可以做什麼').locator('option[value=edit]').evaluate((o: HTMLOptionElement) => o.disabled)).toBe(true)
      await shot('share')
      await page.getByRole('button', { name: '分享給整個群組' }).click()
      await page.getByText('群組「全公司」').waitFor()
      expect(await page.getByLabel('群組「全公司」的權限').locator('option[value=edit]').evaluate((o: HTMLOptionElement) => o.disabled)).toBe(true)
      await shot('shared')
      const { rows } = await world.pool.query(`select s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id where g.claim = '*'`)
      expect(rows).toEqual([{ access: 'view' }])
    } finally { await world.close() }
  }
})

test('加入資料庫時預設給全公司看；裡面已經有表就先不分享，說清楚原因', { timeout: 90_000 }, async () => {
  for (const phone of [false, true]) {
    const world = await newWorld({ oidc: { issuer: 'https://sso.tabloom.example', clientId: 'x', clientSecret: 'x' } })
    try {
      await office!(world.call, world.pool)
      await world.pool.query(`insert into tabloom.groups (name, claim) values ('全公司', '*')`)
      const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
      const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
      if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
      await shot('side')
      await page.getByRole('button', { name: '資料庫選項' }).click()
      await page.getByText('加入另一個資料庫', { exact: true }).click()
      const dialog = page.getByRole('dialog')
      const box = dialog.getByRole('checkbox', { name: '給全公司看（只能看）' })
      expect(await box.isChecked()).toBe(true)
      await dialog.getByText(/裡面已經有表的話，這次不會分享/).waitFor()
      // 連到示範資料庫同一個地方：裡面已經有表。
      const { rows: [d] } = await world.pool.query<{ host: string; port: number; database: string; schema: string }>('select host, port, database, schema_name as schema from tabloom.databases limit 1')
      const u = new URL(process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux')
      await dialog.getByLabel('名稱').fill('第二個')
      await dialog.getByLabel('主機').fill(d!.host)
      await dialog.getByLabel('資料庫', { exact: true }).fill(d!.database)
      await dialog.getByLabel('帳號').fill(u.username)
      await dialog.getByLabel('密碼').fill(u.password)
      await dialog.getByText('進階設定').click().catch(() => {})
      await dialog.getByLabel(/^Port|連接埠/).fill(String(d!.port)).catch(() => {})
      await dialog.getByLabel(/schema/i).fill(d!.schema).catch(() => {})
      await dialog.getByLabel('加密連線').selectOption('disable').catch(() => {})
      await shot('add')
      await dialog.getByRole('button', { name: '連線並加入' }).click()
      await page.getByRole('heading', { name: '「第二個」加好了' }).waitFor()
      await page.getByText('裡面已經有表，所以先不分享給全公司。').waitFor()
      await shot('kept')
      await page.getByRole('button', { name: '知道了' }).click()
      expect((await world.pool.query('select from tabloom.shares')).rowCount).toBe(0)
    } finally { await world.close() }
  }
})

test('送到 Teams：預設只有全公司看得到的，管理者可以對這一份例外，勾之前先看到會多出什麼', { timeout: 120_000 }, async () => {
  for (const phone of [false, true]) {
    const world = await newWorld()
    try {
      await world.call('POST', '/tables', { name: '合約', fields: [{ name: '名稱', kind: 'text' }, { name: '到期日', kind: 'date' }] })
      for (const 名稱 of ['電梯', '冷氣']) await world.call('POST', '/tables/合約/rows', { values: { 名稱, 到期日: '2026-12-20' } })
      await world.call('POST', '/tables/合約/views', { name: '要續約的', kind: 'grid', config: { match: 'all', filters: [], sorts: [], hidden: [], remind: true } })
      const { rows: [g] } = await world.pool.query<{ id: string }>(`insert into tabloom.groups (name, claim) values ('全公司', '*') returning id::text`)
      await world.call('POST', '/groups', { group: g!.id, access: 'view', hidden: ['合約'] })
      const page = await world.open(browser, { phone }), dialog = page.locator('dialog[open]'); page.setDefaultTimeout(6000)
      const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
      await page.locator('[data-guide=todo]').click(); await page.locator('.todo-card h4').getByRole('button').first().click()
      await page.getByText('自動送到 Teams').click()
      // 預設：全公司看不到這張表，所以說不會送。
      await dialog.getByText('全公司看不到「合約」，所以不送到頻道。').waitFor()
      const box = dialog.getByRole('checkbox', { name: '這個頻道裡都是該看的人，照我看得到的內容送' })
      expect(await box.isChecked()).toBe(false)
      await shot('teams-default')
      await box.check()
      await dialog.getByText('要續約的：2 筆').waitFor()
      await dialog.getByText('全公司看不到的內容也會出現在頻道。').waitFor()
      expect(await dialog.getByText('頻道裡只會出現全公司看得到的內容。').count()).toBe(0)
      await shot('teams-whole')
    } finally { await world.close() }
  }
})

test('直接在資料庫建的表：全公司照樣看得到，敏感的欄位先收起來，管理者在「要處理的」看得到等他決定', { timeout: 120_000 }, async () => {
  for (const phone of [false, true]) {
    const world = await newWorld()
    try {
      const { rows: [g] } = await world.pool.query<{ id: string }>(`insert into tabloom.groups (name, claim) values ('全公司', '*') returning id::text`)
      await world.call('POST', '/groups', { group: g!.id, access: 'view' })
      const { rows: [d] } = await world.pool.query<{ schema: string }>('select schema_name as schema from tabloom.databases')
      await world.pool.query(`create table "${d!.schema}"."門禁名單" (id bigint generated always as identity primary key, "姓名" text, "身分證字號" text, "座位" text);
        insert into "${d!.schema}"."門禁名單" ("姓名", "身分證字號", "座位") values ('王小明', 'A123456789', '3F-12')`)
      const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
      const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
      await page.locator('[data-guide=todo]').click()
      await page.getByText('「門禁名單」有 1 欄先收起來了，等你決定').waitFor()
      await page.getByText('「身分證字號」看起來是敏感資料').waitFor()
      await shot('outside-todo')
      await page.locator('.see-card', { hasText: '門禁名單' }).getByRole('button', { name: '打開這張表' }).click()
      await page.getByRole('heading', { name: '門禁名單' }).waitFor()
    } finally { await world.close() }
  }
})
