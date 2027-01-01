import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld, sent } from './world.ts'

// 表的負責人自己就能處理：有人想看、決定誰看得到、開放表單、送到 Teams，全程不需要資料庫的管理者。
// 每一段都數按了幾下，成績記在 docs/scores.md。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
let lin: Page
beforeAll(async () => {
  browser = await launch(); world = await newWorld()
  lin = await world.open(browser, { as: 'edit', email: 'lin@example.com' })
  lin.setDefaultTimeout(8000)
  // 由她自己建立，所以是她負責。
  await lin.evaluate(async () => {
    const [db] = await (await fetch('/api/databases')).json()
    const post = async (path: string, body: object) => { const r = await fetch(`/api/databases/${db.id}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(await r.text()); return r.json() }
    await post('/import', { name: '借用登記', fields: ['品名', '借用人', '工號'], kinds: ['text', 'text', 'text'], rows: [['投影機', '王小姐', 'A001'], ['相機', '陳先生', 'A002']], check: false, timeZone: 'Asia/Taipei' })
  })
  await lin.reload()
}, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
/** 數按了幾下。 */
const count = (page: Page) => page.evaluate(() => { const w = window as { clicks?: number }; if (w.clicks === undefined) addEventListener('click', (e) => { if (e.isTrusted && e.detail) w.clicks!++ }, true); w.clicks = 0 })
const clicks = (page: Page) => page.evaluate(() => (window as { clicks?: number }).clicks)
const openTable = (page: Page, name: string) => page.locator('.sidebar').getByText(name, { exact: true }).first().click()

test('負責人決定誰看得到自己的表，看不到的人按一下就能申請，負責人按一下就同意', { timeout: 90_000 }, async () => {
  const reader = await world.open(browser, { as: 'view', email: 'mei@example.com' })
  reader.setDefaultTimeout(8000)
  await openTable(lin, '借用登記')
  await count(lin)
  await lin.getByRole('button', { name: '表格選項' }).click()
  await lin.getByText('誰看得到', { exact: true }).click()
  await shot(lin, '1-who')
  await lin.locator('dialog').getByRole('button', { name: '整張表' }).click()
  await lin.locator('dialog').getByRole('group', { name: /^mei/ }).getByRole('button', { name: '看不到' }).click()
  expect(await lin.locator('dialog').getByText('邀請同事').count()).toBe(0)
  await shot(lin, '2-hide')
  await lin.locator('dialog').getByRole('button', { name: '儲存' }).click()
  await lin.locator('dialog').getByText('已經生效').waitFor()
  expect(await clicks(lin)).toBeLessThanOrEqual(5)
  await lin.locator('dialog').getByRole('button', { name: '完成' }).click()

  await reader.reload()
  await reader.getByRole('button', { name: /找所有表格|搜尋所有表格|找資料/ }).first().click()
  await reader.getByLabel('在所有表格裡找').fill('借用')
  await reader.getByText('已經有「借用登記」').waitFor()
  await reader.getByLabel('想用來做什麼').fill('要排下週的會議')
  await shot(reader, '3-ask')
  await count(reader)
  await reader.getByRole('button', { name: '申請看這張表' }).click()
  await reader.getByText(/已經告訴負責的人/).waitFor()
  expect(await clicks(reader)).toBe(1)
  await shot(reader, '4-waiting')

  // 管理者那邊不會多一件事。
  const sees = await world.call('GET', '/sees')
  expect(sees).toEqual({ asked: [], still: [], mine: [] })

  await lin.reload()
  await lin.getByRole('button', { name: /^要處理的/ }).click()
  await lin.getByText('mei 想看「借用登記」').waitFor()
  await shot(lin, '5-asked')
  await count(lin)
  await lin.getByRole('button', { name: '同意', exact: true }).click()
  await lin.getByText(/mei看得到「借用登記」了/).waitFor()
  expect(await clicks(lin)).toBe(1)
  await shot(lin, '6-done')
  await reader.reload()
  await reader.locator('.sidebar').getByText('借用登記', { exact: true }).waitFor()
})

test('只給看一部分：挑好欄位，同意和範圍一起存；不給看也會說為什麼', { timeout: 90_000 }, async () => {
  const reader = await world.open(browser, { as: 'view', email: 'ann@example.com' }), dialog = lin.locator('dialog')
  const { members } = await world.call('GET', '/members'), ann = members.find((m: { email: string }) => m.email === 'ann@example.com').userId
  await world.call('PUT', `/members/${ann}/limits/借用登記`, { match: 'all', filters: [], hidden: true })
  const ask = async () => {
    await reader.reload(); reader.setDefaultTimeout(8000)
    await reader.getByRole('button', { name: /找所有表格|搜尋所有表格|找資料/ }).first().click()
    await reader.getByLabel('在所有表格裡找').fill('借用')
  }
  const todo = async () => { await lin.reload(); await lin.getByRole('button', { name: /^要處理的/ }).click(); await lin.getByText('ann 想看「借用登記」').waitFor() }
  await ask(); await reader.getByRole('button', { name: '申請看這張表' }).click(); await reader.getByText(/已經告訴負責的人/).waitFor()
  await todo()
  await lin.getByRole('button', { name: '不給看' }).click()
  await lin.getByLabel('為什麼不給看').fill('只給行政用')
  await lin.getByRole('button', { name: '送出，不給看' }).click()
  await lin.getByText(/沒有給看/).waitFor()
  await ask(); await reader.getByText(/沒有開放：只給行政用/).waitFor()
  await shot(reader, '7-refused')
  await reader.getByRole('button', { name: '申請看這張表' }).click(); await reader.getByText(/已經告訴負責的人/).waitFor()
  await todo()
  await lin.getByRole('button', { name: '只給看一部分…' }).click()
  await dialog.getByLabel('「工號」看不看得到').selectOption('hide')
  await shot(lin, '8-part')
  await dialog.getByRole('button', { name: '同意，只給看這些' }).click()
  await lin.getByText(/看得到「借用登記」的一部分了/).waitFor()
  await reader.reload(); await openTable(reader, '借用登記')
  await reader.getByText('王小姐').first().waitFor()
  expect(await reader.locator('.grid').innerText()).not.toContain('A001')
})

test('表單開放給每個人：有人看不到全部時要管理者，每個人都看得到時負責人自己就能開', { timeout: 90_000 }, async () => {
  const { members } = await world.call('GET', '/members')
  await openTable(lin, '借用登記')
  const made = await lin.evaluate(async () => {
    const [db] = await (await fetch('/api/databases')).json()
    const r = await fetch(`/api/databases/${db.id}/tables/${encodeURIComponent('借用登記')}/views`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'form', name: '登記借用', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['品名', '借用人'], required: ['品名'] } } }) })
    return { ok: r.ok, text: await r.text(), db: db.id }
  })
  expect(made.ok, made.text).toBe(true)
  await lin.goto(lin.url().replace(/#.*/, '') + `#${made.db}/${encodeURIComponent('借用登記')}/${JSON.parse(made.text).id}`); await lin.reload()
  await lin.getByRole('button', { name: '請同事填寫' }).click()
  const dialog = lin.locator('dialog')
  await dialog.getByText(/每個/).first().click()
  await dialog.getByText(/不是每個人都看得到「借用登記」的全部內容/).waitFor()
  await shot(lin, '9-form-no')
  for (const m of members.filter((m: { owner: boolean }) => !m.owner)) await world.call('PUT', `/members/${m.userId}/limits/借用登記`, { match: 'all', filters: [] })
  await dialog.getByText(/每個/).first().click()
  await dialog.getByText(/是誰填的會記下來/).waitFor()
  await shot(lin, '10-form-yes')
  expect(sent.length).toBe(0)
})

test('換了部門的人：每張表問負責人還要不要給看，按一下就好，管理者沒有事要做', { timeout: 60_000 }, async () => {
  await world.pool.query(`update tabloom.members set asked_at = now(), asked_why = 'moved' where user_id = (select id from tabloom.users where email = 'mei@example.com')`)
  await lin.reload(); await lin.getByRole('button', { name: /^要處理的/ }).click()
  await lin.getByText('還要給 mei 看「借用登記」嗎？').waitFor()
  await shot(lin, '11-still')
  await count(lin)
  await lin.getByRole('button', { name: '還要給看' }).click()
  await lin.getByText(/mei還是看得到「借用登記」/).waitFor()
  expect(await clicks(lin)).toBe(1)
  // 示範資料的三張表由管理者自己建立，所以只剩那三張問他。
  const { people } = await world.call('GET', '/review')
  expect(people[0].tables).toMatchObject({ kept: 1, asked: 0 })
  expect(people[0].tables.yours).not.toContain('借用登記')
})

test('手機上同意也按得到', { timeout: 60_000 }, async () => {
  const { members } = await world.call('GET', '/members'), ann = members.find((m: { email: string }) => m.email === 'ann@example.com').userId
  await world.call('PUT', `/members/${ann}/limits/借用登記`, { match: 'all', filters: [], hidden: true })
  const db = (await world.pool.query('select id::text from tabloom.databases')).rows[0].id, oid = (await world.pool.query(`select '借用登記'::regclass::oid::text as oid`)).rows[0].oid
  await world.pool.query('insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, $4)', [db, ann, `see:${oid}`, JSON.stringify({ note: '月底要盤點，想先看哪幾台還沒還', state: 'waiting', reply: '', by: null })])
  const phone = await world.open(browser, { like: lin, phone: true })
  phone.setDefaultTimeout(8000)
  await phone.goto(phone.url().replace(/#.*/, '') + `#${db}?todo=1`); await phone.reload()
  await phone.getByText('ann 想看「借用登記」').waitFor()
  await shot(phone, '12-phone')
  await phone.getByRole('button', { name: '同意', exact: true }).tap()
  await phone.getByText(/ann看得到「借用登記」了/).waitFor()
})

test('負責人是透過群組進來的：設成重要、同意同組的人改的、自己改的也自己按，管理者沒有事要做', { timeout: 90_000 }, async () => {
  const { pool } = world, db = (await pool.query<{ id: string }>('select id::text from tabloom.databases')).rows[0]!.id
  const ann = await world.open(browser, { as: 'edit', email: 'ivy@example.com' }), bob = await world.open(browser, { as: 'edit', email: 'hugo@example.com' })
  // 兩位改成跟著同一個群組。
  const { rows: [g] } = await pool.query<{ id: string }>(`insert into tabloom.groups (name) values ('會議組') returning id::text`)
  await pool.query(`insert into tabloom.group_members select $1, id from tabloom.users where email in ('ivy@example.com', 'hugo@example.com')`, [g!.id])
  await world.call('POST', '/groups', { group: g!.id, access: 'edit', hidden: [] })
  for (const e of ['ivy', 'hugo']) await world.call('POST', `/members/${(await pool.query<{ id: string }>('select id::text from tabloom.users where email = $1', [`${e}@example.com`])).rows[0]!.id}/follow`)
  const as = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p!, { method: m, headers: { 'content-type': 'application/json' }, body: b }); const out = await r.text(); if (!r.ok) throw new Error(out); return out }, [method, `/api/databases/${db}${encodeURI(path)}`, JSON.stringify(body)] as const)
  await as(ann, 'POST', '/import', { name: '會議室', fields: ['名稱', '人數'], kinds: ['text', 'text'], rows: [['大會議室', '20']], check: false, timeZone: 'Asia/Taipei' })
  ann.setDefaultTimeout(8000)
  await ann.reload()
  await openTable(ann, '會議室')
  await ann.getByRole('button', { name: '表格選項' }).click()
  await ann.getByText(/有多重要/).first().click()
  await ann.locator('dialog').getByText('重要', { exact: true }).click()
  await ann.locator('dialog').getByRole('button', { name: '儲存' }).click()
  await ann.locator('dialog').waitFor({ state: 'detached' })
  await ann.getByText(/你自己改的也要再按一次「同意」/).waitFor()
  const { rows: [row] } = JSON.parse(await as(ann, 'POST', '/tables/會議室/query', { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0 })) as { rows: { id: string }[] }
  await as(bob, 'POST', '/tables/會議室/changes', { update: [{ id: row!.id, values: { 人數: '24' } }] })
  await as(ann, 'POST', '/tables/會議室/changes', { update: [{ id: row!.id, values: { 名稱: '第一會議室' } }] })
  await ann.reload()
  await ann.getByRole('button', { name: /^要處理的/ }).click()
  const asked = ann.getByRole('region', { name: '等你同意的' })
  await asked.getByText('hugo 想修改').waitFor()
  await asked.getByText('你 想修改').waitFor()
  expect(await ann.getByRole('region', { name: '你送出的' }).count()).toBe(0)
  await shot(ann, '13-group')
  for (const left of [1, 0]) { await asked.getByRole('button', { name: '同意', exact: true }).first().click(); await expect.poll(() => asked.getByRole('button', { name: '同意', exact: true }).count()).toBe(left) }
  const after = JSON.parse(await as(ann, 'POST', '/tables/會議室/query', { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0 })) as { rows: { values: object }[] }
  expect(after.rows[0]!.values).toMatchObject({ 名稱: '第一會議室', 人數: '24' })
  await ann.close(); await bob.close()
})
