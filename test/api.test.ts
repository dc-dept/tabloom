import { existsSync, readdirSync } from 'node:fs'
import http from 'node:http'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { adviceKey, type Advice, type Change, type ChangeResult, type Database, type DatabaseContents, type Report, type Row, type RowPage, type Table, NEVER } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { cases } from '../ux/messy/cases.ts'
import { read } from '../ux/messy/read.ts'
import { input } from '../ux/messy/score.ts'

// 測試會清空這個資料庫裡的 tabloom 與 tabloom_test schema，不要指向有資料的資料庫。
// 帳號需要 CREATEROLE，才能測試不同角色的權限。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
const PASSWORD = 'correct horse battery'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app']
let auth: Created['auth']
let owner: string
let db: string

const start = (options = {}) => createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', ...options })
const cookieOf = (session: { token: string }) => `tabloom_session=${session.token}`
const signUp = async (email: string, admin = false) => cookieOf(await auth.acceptInvite(await auth.invite(email, admin), PASSWORD))

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await pool.query(`create schema if not exists ${SCHEMA}`)
  // 角色屬於整個伺服器；上次中途失敗時會留下來。
  const { rows } = await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_amy\\_%'`)
  for (const r of rows) await dropRole(pool, r.rolname)
  ;({ app, auth } = await start())
  owner = await signUp('owner@example.com', true)
  db = (await ok<Database>('POST', '/api/databases', target)).id
})
beforeEach(async () => {
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views`)
})
afterAll(async () => { await app.close(); await pool.end() })

/** 用某個角色的身分直接執行 SQL。 */
async function as(role: string, sql: string, keep = false) {
  const tx = await pool.connect()
  try {
    await tx.query(`begin; grant "${role}" to current_user with inherit false, set true; set local role "${role}"`)
    const { rows } = await tx.query(sql)
    if (keep) await tx.query('commit')
    return rows
  } finally { await tx.query('rollback'); tx.release() }
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const table = async (name: string, ...fields: object[]) => {
  await ok('POST', url('tables'), { name })
  for (const f of fields) await ok('POST', url('tables', name, 'fields'), f)
}
const add = (name: string, values: object) => ok<Row>('POST', url('tables', name, 'rows'), { values })
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const query = (name: string, q: object = {}) => ok<RowPage>('POST', url('tables', name, 'query'), { ...all, ...q })
const change = (name: string, c: Change) => ok<ChangeResult>('POST', url('tables', name, 'changes'), c)
const remove = async (name: string, id: string) => (await change(name, { remove: [id] })).undo!.restore![0]!
const names = (p: RowPage) => p.rows.map((r) => r.values['名稱'])
const tables = async (cookie?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, cookie)).tables
const meta = async (name: string) => (await tables()).find((t) => t.name === name)!

test('建立的表格就是真正的 PostgreSQL 表格', async () => {
  await table('訂單', { name: '金額', kind: 'number' })
  await add('訂單', { 名稱: 'A', 金額: '12345678901234567890.12' })
  const { rows } = await pool.query(`select "名稱", "金額" from ${SCHEMA}."訂單"`)
  expect(rows).toEqual([{ 名稱: 'A', 金額: '12345678901234567890.12' }])
})

test('名稱與值裡的引號不會變成 SQL', async () => {
  const evil = `x"; drop table "a'--`
  await table(evil, { name: evil, kind: 'text' })
  const row = await add(evil, { [evil]: `'); drop table x; --` })
  expect(row.values[evil]).toBe(`'); drop table x; --`)
  const page = await query(evil, { filters: [{ field: evil, op: 'is', value: `'); drop table x; --` }], sorts: [{ field: evil, desc: true }] })
  expect(page.total).toBe(1)
})

test('太長的名稱會被拒絕，不會被截斷', async () => {
  expect((await send('POST', url('tables'), { name: '表'.repeat(22) })).status).toBe(400)
  expect((await send('POST', url('tables'), { name: '  ' })).status).toBe(400)
})

test('每一頁說的總筆數都一樣，包含剛好滿一頁與超過最後一頁', async () => {
  await table('t')
  for (const n of ['一', '二', '三', '四']) await add('t', { 名稱: n })
  for (const limit of [1, 2, 3, 4, 5]) for (const offset of [0, 2, 3, 4, 9]) {
    const page = await query('t', { limit, offset })
    expect([limit, offset, page.total, page.items, page.rows.length]).toEqual([limit, offset, 4, 4, Math.max(0, Math.min(limit, 4 - offset))])
  }
  expect(await query('t', { search: '五' })).toMatchObject({ total: 0, items: 0, rows: [] })
})

test('改過的表格，記號才會變；連到的那張表改了也算', { timeout: 40_000 }, async () => {
  await table('部門'); await table('員工', { name: '單位', kind: 'link', linkTable: '部門' }); await table('別的')
  const marks = async (...names: string[]) => ok('GET', `${url('fresh')}?${names.map((n) => `table=${encodeURIComponent(n)}`).join('&')}`)
  const { id } = await add('部門', { 名稱: '研發' })
  const before = await marks('員工'), other = await marks('別的')
  expect(await marks('員工')).toEqual(before)
  for (const 名稱 of ['研發部', '研發處']) await ok('POST', url('tables', '部門', 'changes'), { update: [{ id, values: { 名稱 } }] })
  const after = await marks('員工')
  expect([after.data === before.data, after.shape === before.shape]).toEqual([false, true])
  expect(await marks('別的')).toEqual(other)
  // 改一次只變一次，不然每個人的畫面都會多更新一次。PostgreSQL 自己最多晚十秒才數，所以要看這麼久。
  for (let i = 0; i < 22; i++) { await new Promise((r) => setTimeout(r, 500)); expect(await marks('員工')).toEqual(after) }
  // 其他程式直接改的，由 PostgreSQL 自己數。
  await pool.query(`insert into ${SCHEMA}."別的" ("名稱") values ('外面來的')`)
  await expect.poll(async () => (await marks('別的')).data, { timeout: 20_000, interval: 500 }).not.toBe(other.data)
  await ok('POST', url('tables', '員工', 'fields'), { name: '分機', kind: 'text' })
  await expect.poll(async () => (await marks('員工')).shape, { timeout: 10_000, interval: 500 }).not.toBe(before.shape)
})

test('自己剛建立的表格、剛加的欄位，不會過一陣子才變一次記號', { timeout: 40_000 }, async () => {
  const marks = async (name: string) => ok('GET', `${url('fresh')}?table=${encodeURIComponent(name)}`)
  await table('舊的')
  await marks('舊的')
  // 剛看過別張表，馬上建一張新的來看。
  await table('新的')
  const first = await marks('新的')
  await new Promise((r) => setTimeout(r, 4000))
  expect(await marks('新的')).toEqual(first)
  // 新的欄位連到另一張表，那張表改了，這張也要馬上知道。
  await ok('POST', url('tables', '新的', 'fields'), { name: '挑一筆', kind: 'link', linkTable: '舊的' })
  const linked = await marks('新的')
  await add('舊的', { 名稱: '甲' })
  const after = await marks('新的')
  expect([after.data === linked.data, after.shape === linked.shape]).toEqual([false, true])
})

test('網址裡有特別意思的名稱不能用，不然之後打不開', async () => {
  for (const name of ['.', ' .. ']) expect((await send('POST', url('tables'), { name })).body.error).toBe(`表格名稱不能是「${name.trim()}」。`)
  await ok('POST', url('tables'), { name: '...' })
  await ok('POST', url('tables', '...', 'query'), all)
})

test('從連結打開一筆時，讀到它所在的那一頁；照目前的排序與條件算，找不到就照原本的', async () => {
  await pool.query(`create table ${SCHEMA}.很多筆 (id serial primary key, 名稱 text, 數量 int); insert into ${SCHEMA}.很多筆 (名稱, 數量) select '第' || i, 1000 - i from generate_series(1, 25) i`)
  const at = async (q: object) => { const p = await query('很多筆', { limit: 10, ...q }); return [p.first, p.rows[0]?.id, p.total] }
  expect(await at({ at: '15' })).toEqual([10, '11', 25])
  expect(await at({ at: '15', sorts: [{ field: '數量', desc: false }] })).toEqual([10, '15', 25])
  expect(await at({ at: '15', filters: [{ field: '數量', op: 'lt', value: '988' }] })).toEqual([0, '13', 13])
  expect(await at({ at: '15', offset: 20, filters: [{ field: '數量', op: 'gte', value: '900' }], search: '第2' })).toEqual([20, undefined, 7])
  expect(await at({ at: '沒有這筆', offset: 20 })).toEqual([20, '21', 25])
})

test('篩選、排序、搜尋與分頁', async () => {
  await table('t', { name: '分數', kind: 'number' }, { name: '級別', kind: 'select', options: ['高', '低'] }, { name: '日', kind: 'date' })
  await add('t', { 名稱: '50%折', 分數: 9, 級別: '低', 日: '2026-01-02' })
  await add('t', { 名稱: '500', 分數: 10, 級別: '高', 日: '2026-01-10' })
  await add('t', { 名稱: null })
  expect(names(await query('t', { filters: [{ field: '分數', op: 'gt', value: '9' }] }))).toEqual(['500'])
  expect(names(await query('t', { filters: [{ field: '日', op: 'lt', value: '2026-01-10' }] }))).toEqual(['50%折'])
  expect(names(await query('t', { sorts: [{ field: '分數', desc: true }] }))).toEqual(['500', '50%折', null])
  // 選項依設定的順序排，不是依字母。
  expect(names(await query('t', { sorts: [{ field: '級別', desc: false }] }))).toEqual(['500', '50%折', null])
  expect(names(await query('t', { search: '0%' }))).toEqual(['50%折'])
  // 「不是」要包含空白的資料。
  expect(names(await query('t', { filters: [{ field: '級別', op: 'isNot', value: '高' }] }))).toEqual(['50%折', null])
  expect((await query('t', { match: 'any', filters: [{ field: '分數', op: 'is', value: '9' }, { field: '分數', op: 'empty' }] })).total).toBe(2)
  // 還沒填值的條件不影響結果。
  expect((await query('t', { filters: [{ field: '分數', op: 'gt', value: '' }] })).total).toBe(3)
  const page = await query('t', { limit: 1, offset: 1 })
  expect([page.total, names(page)]).toEqual([3, ['500']])
  expect((await send('POST', url('tables', 't', 'query'), { ...all, filters: [{ field: '分數', op: 'gt', value: 'abc' }] })).status).toBe(400)
})

test('搜尋時，名稱完全相同的排最前面；自己挑過排序就照排序', async () => {
  await ok('POST', '/api/databases/' + db + '/import', { name: '廠商', fields: ['廠商', '電話'], kinds: ['text', 'text'], rows: [['安心二廠', '1'], ['安心', '2'], ['大安心', '3']], check: false, timeZone: 'UTC' })
  const found = async (q: object) => (await query('廠商', q)).rows.map((r) => r.values['廠商'])
  expect(await found({ search: '安心' })).toEqual(['安心', '安心二廠', '大安心'])
  expect(await found({ search: '安心', sorts: [{ field: '電話', desc: true }] })).toEqual(['大安心', '安心', '安心二廠'])
})

test('連結：顯示名稱、反向連結，刪除對方後變成空白', async () => {
  await table('客戶')
  await table('訂單', { name: '客戶', kind: 'link', linkTable: '客戶' })
  const c = await add('客戶', { 名稱: '甲公司' })
  const o = await add('訂單', { 名稱: 'O1', 客戶: c.id })
  expect(o.labels).toEqual({ 客戶: '甲公司' })
  expect((await query('訂單', { filters: [{ field: '客戶', op: 'contains', value: '甲' }] })).total).toBe(1)
  expect(await ok('GET', url('tables', '客戶', 'rows', c.id!, 'backlinks')))
    .toEqual([{ table: '訂單', field: '客戶', total: 1, rows: [{ id: o.id, label: 'O1' }] }])
  expect(await ok('GET', url('tables', '客戶', 'choices') + '?search=' + encodeURIComponent('甲'))).toEqual([{ id: c.id, label: '甲公司' }])
  expect((await send('POST', url('tables', '訂單', 'changes'), { update: [{ id: o.id!, values: { 客戶: '999' } }] })).status).toBe(409)

  const drop = await send('DELETE', url('tables', '客戶'))
  expect(drop.status).toBe(409)
  expect(drop.body.error).toContain('「訂單」的「客戶」')

  await remove('客戶', c.id!)
  const after = await query('訂單')
  expect(after.rows[0]!.values['客戶']).toBeNull()
  expect(after.total).toBe(1)
})

test('轉換類型：先告知會遺失的資料，同意後才轉換', async () => {
  await table('t', { name: '數量', kind: 'text' })
  for (const v of ['3', ' 4 ', '五', '', null]) await add('t', { 數量: v })
  const field = url('tables', 't', 'fields', '數量')
  expect(await ok('GET', field + '/conversion?to=number')).toMatchObject({ total: 3, failing: 1, samples: ['五'], read: [] })
  expect((await send('PATCH', field, { kind: 'number' })).status).toBe(409)
  expect((await meta('t')).fields.find((f) => f.name === '數量')!.kind).toBe('text')
  await ok('PATCH', field, { kind: 'number', acceptLoss: 1 })
  expect((await query('t')).rows.map((r) => r.values['數量'])).toEqual(['3', '4', null, null, null])
})

test('轉換類型：和匯入用同一套規則讀，看不懂的原文留在新的一欄', async () => {
  const convert = async (to: string, values: string[], more: object = {}) => {
    await table(`轉${to}${values.length}`, { name: '值', kind: 'text' })
    for (const v of values) await add(`轉${to}${values.length}`, { 值: v })
    const field = url('tables', `轉${to}${values.length}`, 'fields', '值')
    const preview = await ok('GET', `${field}/conversion?to=${to}`)
    await ok('PATCH', field, { kind: to, acceptLoss: 0, keepOriginal: true, timeZone: 'Asia/Taipei', ...more })
    return { preview, rows: (await query(`轉${to}${values.length}`)).rows.map((r) => [r.values['值'], r.values['值（原文）']]) }
  }
  const dates = await convert('date', ['114/3/1', '民國114年3月5日', '2025-02-30', '2025-04-06', '無', '月底'])
  expect(dates.preview).toMatchObject({ total: 6, failing: 2, read: [{ from: '114/3/1', to: '2025-03-01' }, { from: '民國114年3月5日', to: '2025-03-05' }] })
  expect(dates.rows).toEqual([['2025-03-01', null], ['2025-03-05', null], [null, '2025-02-30'], ['2025-04-06', null], [null, null], [null, '月底']])
  const numbers = await convert('number', ['NT$1,200', '1.5萬', '(300)', '3箱', '5', '待報價', "O'Neil?"])
  expect(numbers.preview).toMatchObject({ total: 7, failing: 2, trimmed: 1, units: ['箱'] })
  expect(numbers.rows).toEqual([['1200', null], ['15000', null], ['-300', null], ['3', '3箱'], ['5', null], [null, '待報價'], [null, "O'Neil?"]])
  expect((await convert('checkbox', ['是', 'V', '否'])).rows).toEqual([[true, undefined], [true, undefined], [false, undefined]])
  // 時間是使用者那裡的時間。
  expect(new Date((await convert('datetime', ['114/3/1 下午3:00'])).rows[0]![0] as string).toISOString()).toBe('2025-03-01T07:00:00.000Z')
  // 沒寫年份的，看星期幾是哪一年。
  const short = (await convert('date', ['9/5(六)', '9/6(日)'])).rows.map((r) => String(r[0]))
  expect(short.every((d) => /^20\d\d-09-0[56]/.test(d))).toBe(true)
})

test('文字轉單選會收集選項；選項改名與互換會更新資料', async () => {
  await table('t', { name: '級別', kind: 'text' })
  for (const v of ['A', 'B ', 'A']) await add('t', { 級別: v })
  const field = url('tables', 't', 'fields', '級別')
  await ok('PATCH', field, { kind: 'select' })
  expect((await meta('t')).fields.find((f) => f.name === '級別')!.options).toEqual(['A', 'B'])
  await ok('PATCH', field, { options: [{ name: 'B', was: 'A' }, { name: 'A', was: 'B' }] })
  expect((await query('t')).rows.map((r) => r.values['級別'])).toEqual(['B', 'A', 'B'])
  const id = (await query('t')).rows[0]!.id!
  expect((await send('POST', url('tables', 't', 'changes'), { update: [{ id: id, values: { 級別: 'Z' } }] })).status).toBe(400)
})

test('欄位改名、刪除與換類型時，檢視跟著更新', async () => {
  await table('t', { name: 'a', kind: 'number' }, { name: 'b', kind: 'text' })
  const config = {
    match: 'all', hidden: ['b'],
    filters: [{ field: 'a', op: 'gt', value: '1' }, { field: 'b', op: 'contains', value: 'x' }],
    sorts: [{ field: 'a', desc: false }],
  }
  await ok('POST', url('tables', 't', 'views'), { name: 'v', config })
  await ok('PATCH', url('tables', 't', 'fields', 'a'), { name: 'a2' })
  await ok('DELETE', url('tables', 't', 'fields', 'b'))
  const renamed = { match: 'all', hidden: [], filters: [{ field: 'a2', op: 'gt', value: '1' }], sorts: [{ field: 'a2', desc: false }] }
  expect((await meta('t')).views[0]!.config).toEqual(renamed)
  await ok('PATCH', url('tables', 't'), { name: 't2' })
  expect((await meta('t2')).views).toHaveLength(1)
  await ok('PATCH', url('tables', 't2', 'fields', 'a2'), { name: 'a3', kind: 'text' })
  expect((await meta('t2')).views[0]!.config).toEqual({ ...renamed, filters: [], sorts: [{ field: 'a3', desc: false }] })
})

test('認得在 tabloom 之外建立的表格', async () => {
  await pool.query(`
    create type ${SCHEMA}.mood as enum ('sad', 'ok');
    create table ${SCHEMA}.people (code varchar(5) primary key, name text not null, mood ${SCHEMA}.mood, data jsonb, at timestamptz);
    create table ${SCHEMA}.pets (id serial primary key, owner varchar(5) references ${SCHEMA}.people, tags text[]);
    create table ${SCHEMA}.no_key (v text);
    insert into ${SCHEMA}.no_key values ('只能看')`)
  const people = await meta('people')
  expect(people.fields.map((f) => [f.name, f.kind, f.readonly, f.required])).toEqual([
    ['code', 'text', false, true], ['name', 'text', false, true], ['mood', 'select', false, false],
    ['data', 'other', true, false], ['at', 'datetime', false, false],
  ])
  const row = await add('people', { code: 'a/1', name: '甲', mood: 'ok', at: '2026-12-28T11:00:00+08:00' })
  expect(new Date(row.values['at'] as string).toISOString()).toBe('2026-12-28T03:00:00.000Z')
  await ok('POST', url('tables', 'people', 'changes'), { update: [{ id: 'a/1', values: { code: 'b' } }] })
  expect((await add('pets', { owner: 'b' })).labels['owner']).toBe('甲')
  expect((await send('POST', url('tables', 'people', 'rows'), { values: { code: 'c' } })).body.error).toContain('name')
  expect((await send('POST', url('tables', 'people', 'changes'), { update: [{ id: 'b', values: { code: 'toolong' } }] })).status).toBe(400)
  expect((await query('no_key')).rows[0]!.id).toBeNull()
  expect((await send('POST', url('tables', 'no_key', 'rows'), { values: { v: 'x' } })).status).toBe(409)
})

test('登入、登出與錯誤密碼', async () => {
  const login = (email: string, pw: string) => app.inject({ method: 'POST', url: '/api/login', payload: { email, password: pw }, headers: { host: 'localhost:3000' } })
  await signUp('login@example.com')
  expect((await login('login@example.com', 'wrong password')).statusCode).toBe(401)
  const res = await login(' Login@Example.com', PASSWORD)
  expect(res.json().me).toMatchObject({ email: 'login@example.com', admin: false })
  const set = String(res.headers['set-cookie'])
  expect(set).toContain('HttpOnly; SameSite=Lax')
  const cookie = set.split(';')[0]!
  expect(await ok('GET', '/api/databases', undefined, cookie)).toEqual([])
  await ok('POST', '/api/logout', undefined, cookie)
  expect((await send('GET', '/api/databases', undefined, cookie)).status).toBe(401)
  for (let i = 0; i < 10; i++) await login('login@example.com', 'wrong password')
  expect((await login('login@example.com', PASSWORD)).statusCode).toBe(429)
})

test('除了登入與邀請，所有 API 都要先登入', async () => {
  for (const [method, path] of [
    ['GET', '/api/databases'], ['GET', '/api/users'], ['GET', url('tables')], ['DELETE', url()], ['GET', '/%61pi/users'],
  ] as const) expect((await send(method, path, undefined, '')).status, path).toBe(401)
})

test('邀請連結只能用一次，也能用來重設密碼；停用後立即失效', async () => {
  const { token, existing } = await ok('POST', '/api/users/invite', { email: 'New@example.com', admin: false })
  expect(existing).toBe(false)
  expect(await ok('POST', '/api/invite/check', { token }, '')).toEqual({ email: 'new@example.com' })
  expect((await send('POST', '/api/invite/accept', { token, password: 'short' }, '')).status).toBe(400)
  await ok('POST', '/api/invite/accept', { token, password: PASSWORD }, '')
  expect((await send('POST', '/api/invite/accept', { token, password: PASSWORD }, '')).status).toBe(404)
  // 已經有帳號的人，畫面要說得出這個連結是用來重設密碼。
  expect((await ok('POST', '/api/users/invite', { email: 'NEW@example.com', admin: false })).existing).toBe(true)

  const old = await signUp('new@example.com')
  const cookie = await signUp('new@example.com')
  expect((await send('GET', '/api/databases', undefined, old)).status).toBe(401)
  expect((await send('GET', '/api/users', undefined, cookie)).status).toBe(403)
  const users = await ok<{ id: string; email: string }[]>('GET', '/api/users')
  const them = `/api/users/${users.find((u) => u.email === 'new@example.com')!.id}`, mine = `/api/users/${(await ok('GET', '/api/me')).me.id}`
  // 既有的帳號也能設成系統管理員，馬上有效；自己的要請別人改，所以至少會留一位。
  await ok('PATCH', them, { admin: true })
  expect((await send('GET', '/api/users', undefined, cookie)).status).toBe(200)
  expect((await send('PATCH', them, { admin: false }, cookie)).status).toBe(400)
  // 兩位同時取消對方，只有一位成功。
  const both = await Promise.all([send('PATCH', mine, { admin: false }, cookie), send('PATCH', them, { admin: false })])
  expect(both.filter((r) => r.status === 200).length).toBe(1)
  expect((await pool.query('select count(*)::int as n from tabloom.users where admin and active')).rows[0].n).toBe(1)
  await pool.query("update tabloom.users set admin = email <> 'new@example.com' where admin or id::text = $1", [mine.split('/').at(-1)])
  await ok('PATCH', them, { active: false })
  expect((await send('GET', '/api/databases', undefined, cookie)).status).toBe(401)
})

test('每位成員用自己的資料庫角色，權限由 PostgreSQL 決定', async () => {
  await table('公開', { name: '備註', kind: 'text' }, { name: '薪資', kind: 'number' })
  await table('機密')
  const row = await add('公開', { 名稱: 'A', 薪資: 5 })
  await ok('POST', url('tables', '機密', 'views'), { name: 'v', config: { match: 'all', filters: [], sorts: [], hidden: [] } })
  const secretView = (await meta('機密')).views[0]!.id
  const role = 'tabloom_test_reader'
  await pool.query(`do $$ begin create role ${role} login password 'reader-pw'; exception when duplicate_object then null; end $$`)
  await pool.query(`grant usage on schema ${SCHEMA} to ${role};
    grant select (id, "名稱", "備註"), update ("備註") on ${SCHEMA}."公開" to ${role}`)

  const member = await signUp('member@example.com')
  expect((await send('GET', url('tables'), undefined, member)).status).toBe(404)
  await ok('POST', url('members'), { email: 'member@example.com' })
  expect((await send('GET', url('tables'), undefined, member)).status).toBe(409)
  expect((await send('PUT', url('credentials'), { username: role, password: 'wrong' }, member)).status).toBe(409)
  await ok('PUT', url('credentials'), { username: role, password: 'reader-pw' }, member)

  const visible = await tables(member)
  expect(visible.map((t) => t.name)).toEqual(['公開'])
  expect(visible[0]!.can).toEqual({ insert: false, update: true, delete: false, alter: false })
  expect(visible[0]!.fields.map((f) => [f.name, f.readonly])).toEqual([['id', true], ['名稱', true], ['備註', false]])
  const path = url('tables', '公開', 'changes')
  await ok('POST', path, { update: [{ id: row.id!, values: { 備註: '可以改' } }] }, member)
  expect((await send('POST', path, { update: [{ id: row.id!, values: { 名稱: 'x' } }] }, member)).status).toBe(400)
  expect((await send('POST', url('tables', '公開', 'changes'), { remove: [row.id] }, member)).status).toBe(403)
  expect((await send('DELETE', url('views', secretView), undefined, member)).status).toBe(404)
  expect((await send('GET', url('members'), undefined, member)).status).toBe(403)

  const { rows } = await pool.query('select password_encrypted from tabloom.members where username = $1', [role])
  expect(rows[0].password_encrypted.includes('reader-pw')).toBe(false)
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'member@example.com')
  await ok('DELETE', url('members', userId))
  expect((await send('GET', url('tables'), undefined, member)).status).toBe(404)
  await pool.query(`revoke all on all tables in schema ${SCHEMA} from ${role}; revoke all on schema ${SCHEMA} from ${role}; drop role ${role}`)
})

test('邀請同事時自動建立資料庫帳號，並限制成可以看或可以改', async () => {
  await table('客戶', { name: '電話', kind: 'text' })
  const row = await add('客戶', { 名稱: 'A' })
  const roles = async () => (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_amy\\_%'`)).rows.map((r) => r.rolname)

  const { token, unshared } = await ok('POST', url('members'), { email: 'Amy@example.com', access: 'view' })
  expect(unshared).toEqual([])
  expect((await send('POST', '/api/login', { email: 'amy@example.com', password: 'guess' })).status).toBe(401)
  const amy = cookieOf(await auth.acceptInvite(token, PASSWORD))
  const can = async () => (await tables(amy)).map((t) => [t.name, t.can])
  const readOnly = { insert: false, update: false, delete: false, alter: false }
  expect(await can()).toEqual([['客戶', readOnly]])
  expect((await send('POST', url('tables', '客戶', 'rows'), { values: { 名稱: 'B' } }, amy)).status).toBeGreaterThanOrEqual(400)
  // 之後建立的表格也看得到。
  await table('新表')
  expect(await can()).toEqual([['客戶', readOnly], ['新表', readOnly]])

  const { members, canCreateAccounts } = await ok('GET', url('members'))
  expect(canCreateAccounts).toBe(true)
  const { userId, ...member } = members.find((m: { email: string }) => m.email === 'amy@example.com')
  expect(member).toEqual({ email: 'amy@example.com', owner: false, connected: true, access: 'view', pending: false, limits: [], until: null, group: null })
  expect((await send('PUT', url('credentials'), { username, password }, amy)).status).toBe(409)
  expect((await send('PATCH', url('members', userId), { access: 'edit' }, amy)).status).toBe(403)

  await ok('PATCH', url('members', userId), { access: 'edit' })
  const editable = { insert: true, update: true, delete: true, alter: false }
  expect(await can()).toEqual([['客戶', editable], ['新表', editable]])
  await ok('POST', url('tables', '客戶', 'changes'), { update: [{ id: row.id!, values: { 電話: '02' } }] }, amy)
  await ok('POST', url('tables', '新表', 'rows'), { values: { 名稱: 'B' } }, amy)
  expect((await send('DELETE', url('tables', '新表'), undefined, amy)).status).toBe(403)
  expect(await roles()).toHaveLength(1)

  await ok('PATCH', url('members', userId), { access: 'view' })
  expect(await can()).toEqual([['客戶', readOnly], ['新表', readOnly]])
  // 沒有權限要說成沒有權限，不能說是欄位不能改。
  expect(await send('POST', url('tables', '新表', 'rows'), { values: { 名稱: 'C' } }, amy)).toMatchObject({ status: 403, body: { error: '你不能在「新表」新增資料。' } })
  expect(await send('POST', url('tables', '客戶', 'changes'), { update: [{ id: row.id!, values: { 電話: '03' } }] }, amy)).toMatchObject({ status: 403, body: { error: '目前的資料庫帳號沒有權限執行這個動作。' } })
  // 不是由 tabloom 給的修改權限收不回來，要說清楚，不能假裝只能看。
  await pool.query(`grant update on ${SCHEMA}."客戶" to public`)
  expect((await send('PATCH', url('members', userId), { access: 'view' })).body.error).toContain('「客戶」')
  await pool.query(`revoke update on ${SCHEMA}."客戶" from public`)

  // 檢視大家共用，只能看的人可以自己篩選，但不能更動。
  const config = { match: 'all', filters: [], sorts: [], hidden: [] }
  const { id } = await ok('POST', url('tables', '客戶', 'views'), { name: '共用', config })
  expect((await send('POST', url('tables', '客戶', 'views'), { name: 'x', config }, amy)).status).toBe(403)
  expect((await send('PATCH', url('views', id), { name: 'x' }, amy)).status).toBe(403)
  expect((await send('DELETE', url('views', id), undefined, amy)).status).toBe(403)
  // 只給自己看的不影響別人：只能看的人也能存、改、刪，但不能給大家看；別人看不到，也動不了。
  const viewsOf = async (who?: string) => ((await send('GET', url('tables'), undefined, ...(who ? [who] : []))).body.tables as Table[]).find((t) => t.name === '客戶')!.views
  const mine = (await send('POST', url('tables', '客戶', 'views'), { name: '我的', config, mine: true }, amy)).body
  expect(mine).toMatchObject({ name: '我的', mine: true })
  expect((await send('PATCH', url('views', mine.id), { name: '我常看的' }, amy)).body).toMatchObject({ name: '我常看的', mine: true })
  expect((await send('PATCH', url('views', mine.id), { mine: false }, amy)).status).toBe(403)
  expect((await viewsOf(amy)).map((v) => v.name)).toEqual(['共用', '我常看的'])
  expect((await viewsOf()).map((v) => v.name)).toEqual(['共用'])
  for (const [method, body] of [['PATCH', { name: 'x' }], ['PATCH', { mine: false }], ['DELETE', undefined]] as const) expect((await send(method, url('views', mine.id), body)).status).toBe(404)
  expect((await send('DELETE', url('views', mine.id), undefined, amy)).status).toBe(200)
  // 刪掉的 7 天內放得回來，編號不變；自己的只有自己看得到，大家的只有能調整的人看得到。
  const gone = url('tables', '客戶', 'views', 'gone')
  await ok('DELETE', url('views', id))
  expect((await send('GET', gone, undefined, amy)).body).toMatchObject([{ id: mine.id, name: '我常看的', mine: true }])
  expect(await ok('GET', gone)).toMatchObject([{ id, name: '共用' }])
  expect([(await send('POST', `${gone}/${id}`, undefined, amy)).status, (await send('POST', `${gone}/${mine.id}`)).status]).toEqual([404, 404])
  expect((await send('POST', `${gone}/${mine.id}`, undefined, amy)).body).toMatchObject({ id: mine.id, name: '我常看的', mine: true })
  expect(await ok('POST', `${gone}/${id}`)).toMatchObject({ id, name: '共用' })
  expect([await ok('GET', gone), (await send('POST', `${gone}/${id}`)).status]).toEqual([[], 404])
  await ok('DELETE', url('views', id))
  await pool.query(`update tabloom.views set config = jsonb_set(config, '{goneViews,0,at}', to_jsonb(now() - interval '8 days')) where id in (select v.id from tabloom.views v where v.kind = 'base' and v.config -> 'goneViews' -> 0 ->> 'id' = $1)`, [id])
  expect(await ok('GET', gone)).toEqual([])
  await pool.query(`update tabloom.views set config = jsonb_set(config, '{goneViews,0,at}', to_jsonb(now())) where kind = 'base' and config -> 'goneViews' -> 0 ->> 'id' = $1`, [id])
  await ok('POST', `${gone}/${id}`)
  expect((await send('DELETE', url('views', mine.id), undefined, amy)).status).toBe(200)
  expect((await send('POST', url('tables', '客戶', 'views'), { kind: 'form', name: 'x', config, mine: true }, amy)).status).toBe(403)
  // 給大家看時，報告裡的圖也一起。
  const chart = await ok('POST', url('tables', '客戶', 'views'), { kind: 'chart', name: '圖', config, mine: true })
  const page = await ok('POST', url('tables', '客戶', 'views'), { kind: 'overview', name: '頁', config: { ...config, tiles: [{ table: '客戶', view: chart.id }] }, mine: true })
  expect((await viewsOf(amy)).map((v) => v.name)).toEqual(['共用'])
  expect((await ok('PATCH', url('views', page.id), { mine: false })).mine).toBeUndefined()
  expect((await viewsOf(amy)).map((v) => v.name)).toEqual(['共用', '圖', '頁'])
  expect(await ok('DELETE', url('members', userId))).toEqual({ leftover: [] })
  expect((await send('GET', url('tables'), undefined, amy)).status).toBe(404)
  expect(await roles()).toEqual([])

  // 不是系統管理員的人，不能替沒有帳號的 email 建立帳號。
  const boss = await signUp('boss@example.com')
  const own = await ok<Database>('POST', '/api/databases', target, boss)
  expect((await send('POST', `/api/databases/${own.id}/members`, { email: 'nobody@example.com', access: 'view' }, boss)).status).toBe(404)
  // 自己離開或整個連線移除時，帳號也會刪除。
  await ok('POST', `/api/databases/${own.id}/members`, { email: 'amy@example.com', access: 'edit' }, boss)
  expect(await roles()).toHaveLength(1)
  expect(await ok('DELETE', `/api/databases/${own.id}`, undefined, boss)).toEqual({ leftover: [] })
  expect(await roles()).toEqual([])
})

test('給其他程式的帳號直接連線，只能讀或也能修改，密碼可以更換', async () => {
  await table('名冊')
  await add('名冊', { 名稱: 'A' })
  const { connection, unshared } = await ok('POST', url('accounts'), { name: ' 每月報表 ', access: 'view' })
  expect(unshared).toEqual([])
  expect(connection).toMatchObject({ name: '每月報表', host: target.host, port: target.port, database: target.database, schema: SCHEMA })
  const open = (c: typeof connection) => createPool({ host: c.host, port: c.port, database: c.database, user: c.username, password: c.password, max: 1 })

  // 不寫 schema 也查得到；之後建立的表格也一樣。
  const report = open(connection)
  expect((await report.query('select "名稱" as n from "名冊"')).rows).toEqual([{ n: 'A' }])
  await table('新名冊')
  expect((await report.query('select * from "新名冊"')).rows).toEqual([])
  await expect(report.query(`insert into "名冊" ("名稱") values ('B')`)).rejects.toMatchObject({ code: '42501' })

  const writer = await ok('POST', url('accounts'), { name: '同步', access: 'edit' })
  const sync = open(writer.connection)
  await sync.query(`insert into "名冊" ("名稱") values ('B')`)
  await sync.query(`update "名冊" set "名稱" = 'C' where "名稱" = 'B'`)
  await expect(sync.query('drop table "名冊"')).rejects.toMatchObject({ code: '42501' })
  await sync.end()

  const { accounts } = await ok('GET', url('accounts'))
  expect(accounts.map((a: { name: string; access: string }) => [a.name, a.access])).toEqual([['每月報表', 'view'], ['同步', 'edit']])
  expect(JSON.stringify(accounts)).not.toContain(connection.password)

  // 換密碼後，舊的密碼與已經連著的連線都不能再用。
  const renewed = await ok('POST', url('accounts', accounts[0].id, 'password'), {})
  await expect(report.query('select 1')).rejects.toThrow()
  await expect(report.query('select 1')).rejects.toMatchObject({ code: '28P01' })
  await report.end()
  const again = open(renewed)
  expect((await again.query('select count(*)::int as n from "名冊"')).rows[0].n).toBe(2)
  await again.end()

  // 改名、改成能修改或只能讀，密碼都不變。
  await ok('PATCH', url('accounts', accounts[0].id), { name: ' 季報 ', access: 'edit' })
  const same = open(renewed)
  await same.query(`insert into "名冊" ("名稱") values ('D')`)
  await ok('PATCH', url('accounts', accounts[0].id), { name: '季報', access: 'view' })
  await expect(same.query(`insert into "名冊" ("名稱") values ('E')`)).rejects.toMatchObject({ code: '42501' })
  await same.end()
  expect((await ok('GET', url('accounts'))).accounts[0]).toMatchObject({ name: '季報', access: 'view' })

  // 只有管理者能建立、查看與刪除。
  const other = await signUp('dora@example.com')
  await ok('POST', url('members'), { email: 'dora@example.com', access: 'edit' })
  expect((await send('PATCH', url('accounts', accounts[0].id), { name: 'x', access: 'edit' }, other)).status).toBe(403)
  expect((await send('GET', url('accounts'), undefined, other)).status).toBe(403)
  expect((await send('POST', url('accounts'), { name: 'x', access: 'view' }, other)).status).toBe(403)
  expect((await send('POST', url('accounts', accounts[0].id, 'password'), {}, other)).status).toBe(403)
  expect((await send('DELETE', url('accounts', accounts[0].id), undefined, other)).status).toBe(403)

  const exists = async (username: string) => (await pool.query('select from pg_roles where rolname = $1', [username])).rowCount === 1
  for (const a of accounts) {
    expect(await exists(a.username)).toBe(true)
    await ok('DELETE', url('accounts', a.id))
    expect(await exists(a.username)).toBe(false)
  }
  // 移除整個連線時，帳號也一起刪除。
  const second = await ok<Database>('POST', '/api/databases', target)
  const last = await ok('POST', `/api/databases/${second.id}/accounts`, { name: '同步', access: 'edit' })
  expect(await ok('DELETE', `/api/databases/${second.id}`)).toEqual({ leftover: [] })
  expect(await exists(last.connection.username)).toBe(false)
})

test('替同事設定看得到哪些資料，由 PostgreSQL 執行', async () => {
  const amy = await signUp('amy@example.com'), ben = await signUp('ben@example.com')
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'view' })
  const { members } = await ok('GET', url('members'))
  const idOf = (email: string) => members.find((m: { email: string }) => m.email === email).userId as string
  await table('窗口', { name: '電話', kind: 'text' })
  const 甲 = await add('窗口', { 名稱: '甲' })
  await table('名冊', { name: '部門', kind: 'select', options: ['業務', "人事's\\\\"] }, { name: '負責人', kind: 'person' }, { name: '薪資', kind: 'number' }, { name: '窗口', kind: 'link', linkTable: '窗口' })
  const a = await add('名冊', { 名稱: 'a', 部門: '業務', 薪資: '1', 窗口: 甲.id })
  const b = await add('名冊', { 名稱: 'b', 部門: "人事's\\\\", 負責人: 'amy@example.com', 薪資: '2', 窗口: 甲.id })
  await add('名冊', { 名稱: 'c', 薪資: '3' })
  const limits = (who: string, t = '名冊') => url('members', idOf(who), 'limits', t)
  const sales = { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] }
  const seen = async (cookie: string) => names(await ok<RowPage>('POST', url('tables', '名冊', 'query'), all, cookie))
  const secured = async () => (await pool.query(`select relrowsecurity as on, (select count(*)::int from pg_policy where polrelid = c.oid) as n from pg_class c where oid = '${SCHEMA}."名冊"'::regclass`)).rows[0]

  expect(await ok('POST', limits('amy@example.com') + '/preview', sales)).toEqual({ total: 3, visible: 1 })
  // 限制誰看得到的「包含」分全形半形，不會因為比對變寬而多看到。
  const wide = [{ field: '名稱', op: 'contains', value: 'Ａ' }]
  expect(await ok('POST', limits('amy@example.com') + '/preview', { match: 'all', filters: wide })).toEqual({ total: 3, visible: 0 })
  expect(await ok('POST', url('tables', '名冊', 'query'), { ...all, filters: wide })).toMatchObject({ total: 1 })
  expect(await secured()).toEqual({ on: false, n: 0 })
  await ok('PUT', limits('amy@example.com'), sales)
  expect(await seen(amy)).toEqual(['a'])
  // 分攤要看全部的資料才算得出來，只看得到一部分的人算出來會是錯的，所以空著。
  await ok('PUT', url('tables', '名冊', 'formulas'), { name: '分攤', formula: { first: '薪資', steps: [], share: '600' } })
  await ok('PUT', url('tables', '名冊', 'formulas'), { name: '通知', formula: { first: '名稱', steps: [], text: { timeZone: 'Asia/Taipei', parts: [{ field: '名稱' }, { text: ' 請找 ' }, { field: '窗口' }] } } })
  const made = async (cookie?: string) => (await ok<RowPage>('POST', url('tables', '名冊', 'query'), all, cookie)).rows.find((r) => r.values['名稱'] === 'a')!.values
  expect(await made()).toMatchObject({ 分攤: '100', 通知: 'a 請找 甲' })
  expect(await made(amy)).toMatchObject({ 分攤: null, 通知: 'a 請找 甲' })
  // 窗口那張表藏起來之後，組好的文字也不能說出來。
  await ok('PUT', limits('amy@example.com', '窗口'), { match: 'all', filters: [], hidden: true })
  expect(JSON.stringify(await made(amy))).not.toMatch(/請找 (甲|\d)/)
  await ok('PUT', limits('amy@example.com', '窗口'), { match: 'all', filters: [] })
  for (const f of ['分攤', '通知']) await ok('DELETE', url('tables', '名冊', 'fields', f))
  // 其他同事與管理者不受影響。
  expect(await seen(ben)).toEqual(['a', 'b', 'c'])
  expect(names(await query('名冊'))).toEqual(['a', 'b', 'c'])
  expect((await tables(amy)).find((t) => t.name === '名冊')!.limit).toEqual(sales)
  expect((await tables(ben)).find((t) => t.name === '名冊')!.limit).toBeUndefined()
  // 看不到的資料，紀錄、修改與連到的清單也看不到。
  expect((await send('GET', url('tables', '名冊', 'rows', b.id!, 'history'), undefined, amy)).status).toBe(404)
  expect((await send('POST', url('tables', '名冊', 'changes'), { update: [{ id: b.id!, values: { 名稱: 'x' } }] }, amy)).status).toBe(404)
  // 改成自己看不到的內容會被擋下；新增時沒填的部門自動帶入。
  const moved = await send('POST', url('tables', '名冊', 'changes'), { update: [{ id: a.id!, values: { 部門: null } }] }, amy)
  expect([moved.status, moved.body.error]).toEqual([403, expect.stringContaining('範圍')])
  expect((await ok<Row>('POST', url('tables', '名冊', 'rows'), { values: { 名稱: 'd' } }, amy)).values['部門']).toBe('業務')
  // 刪除連結對象時，看不到的資料由系統備份。
  expect((await tables(amy)).find((t) => t.name === '窗口')).toMatchObject({ restorable: true, unseen: true })
  expect((await meta('窗口')).restorable).toBe(true)

  // 只有管理者能設定。
  expect((await send('PUT', limits('amy@example.com'), { match: 'all', filters: [] }, amy)).status).toBe(403)
  expect((await send('POST', limits('ben@example.com') + '/preview', sales, amy)).status).toBe(403)
  // 沒填完、每天會變的條件不能用。
  for (const filters of [[{ field: '部門', op: 'is' }], [{ field: '薪資', op: 'gt', value: '' }]]) expect((await send('PUT', limits('amy@example.com'), { match: 'any', filters })).status).toBe(400)

  // 選項、欄位與表格改名後仍然有效；用到的欄位不能刪除或換類型。
  await ok('PATCH', url('tables', '名冊', 'fields', '部門'), { name: '單位', options: [{ name: '營業', was: '業務' }, { name: "人事's\\\\", was: "人事's\\\\" }] })
  expect(await seen(amy)).toEqual(['a', 'd'])
  expect((await send('DELETE', url('tables', '名冊', 'fields', '單位'))).body.error).toContain('amy@example.com')
  expect((await send('PATCH', url('tables', '名冊', 'fields', '單位'), { kind: 'text' })).status).toBe(409)
  await ok('PATCH', url('tables', '名冊'), { name: '通訊錄' })
  expect((await tables(amy)).find((t) => t.name === '通訊錄')!.limit).toEqual({ match: 'all', filters: [{ field: '單位', op: 'is', value: '營業' }] })
  await ok('PATCH', url('tables', '通訊錄'), { name: '名冊' })

  // 特殊字元、是這位同事、連結的名稱。
  const only = async (...filters: object[]) => { await ok('PUT', limits('amy@example.com'), { match: 'any', filters }); return seen(amy) }
  expect(await only({ field: '單位', op: 'is', value: "人事's\\\\" })).toEqual(['b'])
  expect(await only({ field: '負責人', op: 'isMe' }, { field: '薪資', op: 'gte', value: '3' })).toEqual(['b', 'c'])
  expect(await only({ field: '窗口', op: 'contains', value: '甲' })).toEqual(['a', 'b'])
  expect((await send('PUT', limits('amy@example.com'), { match: 'all', filters: [{ field: '薪資', op: 'is', value: 'x' }] })).status).toBe(400)
  expect(await seen(amy)).toEqual(['a', 'b'])
  // 改變可以看、可以改之後，限制仍然在。
  await ok('PATCH', url('members', idOf('amy@example.com')), { access: 'view' })
  expect(await seen(amy)).toEqual(['a', 'b'])

  await ok('PUT', limits('ben@example.com'), { match: 'all', filters: [{ field: '薪資', op: 'lt', value: '2' }] })
  expect(await seen(ben)).toEqual(['a'])
  expect(await secured()).toEqual({ on: true, n: 3 })
  // 有人在外面移除規則時，要看得出來已經失效。
  await pool.query(`alter table ${SCHEMA}."名冊" disable row level security`)
  expect((await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'ben@example.com').limits).toMatchObject([{ table: '名冊', active: false }])
  await pool.query(`alter table ${SCHEMA}."名冊" enable row level security`)

  // 最後一個限制移除後，表格恢復原狀。
  await ok('DELETE', url('members', idOf('amy@example.com')))
  expect(await secured()).toEqual({ on: true, n: 2 })
  await ok('PUT', limits('ben@example.com'), { match: 'all', filters: [] })
  expect(await seen(ben)).toEqual(['a', 'b', 'c', 'd'])
  expect(await secured()).toEqual({ on: false, n: 0 })
})

test('自動計算由 PostgreSQL 產生，欄位改名後仍然有效', async () => {
  await table('採購', { name: '數量', kind: 'number' }, { name: '單價', kind: 'number' }, { name: '運費', kind: 'number' },
    { name: '借出', kind: 'date' }, { name: '歸還', kind: 'date' }, { name: '開始', kind: 'datetime' }, { name: '結束', kind: 'datetime' })
  const a = await add('採購', { 名稱: 'a', 數量: '3', 單價: '0.1', 運費: '60', 借出: '2026-02-27', 歸還: '2026-03-02', 開始: '2026-01-01T09:00+08:00', 結束: '2026-01-01T10:40+08:00' })
  await add('採購', { 名稱: 'b', 數量: '2', 單價: '10' })
  await add('採購', { 名稱: 'c' })
  type Step = { op: string; field?: string; number?: string }
  const formula = (first: string, ...steps: Step[]) => ({ first, steps })
  const save = (name: string, f: object, was?: string) => ok('PUT', url('tables', '採購', 'formulas'), { name, was, formula: f })
  const values = async (name: string) => (await query('採購')).rows.map((r) => r.values[name])

  // 由前往後算；加減時空白當成 0，乘除時空白沒有結果，除以 0 也是空白。
  const cases: [object, string, unknown[]][] = [
    [formula('數量', { op: '*', field: '單價' }), 'number', ['0.3', '20', null]],
    [formula('數量', { op: '*', field: '單價' }, { op: '+', field: '運費' }), 'number', ['60.3', '20', null]],
    [formula('單價', { op: '+', field: '運費' }, { op: '*', field: '數量' }), 'number', ['180.3', '20', null]],
    // 有一格空白就不算：還沒數到的不會變成少很多。
    [{ ...formula('單價', { op: '+', field: '運費' }), needAll: true }, 'number', ['60.1', null, null]],
    [{ ...formula('數量', { op: '-', field: '單價' }), needAll: true }, 'number', ['2.9', '-8', null]],
    [formula('單價', { op: '/', number: '3' }), 'number', ['0.033333', '3.333333', null]],
    [formula('單價', { op: '/', number: '0' }), 'number', [null, null, null]],
    [formula('數量', { op: '-', number: '-5' }), 'number', ['8', '7', null]],
    [formula('借出', { op: 'to', field: '歸還' }), 'number', ['3', null, null]],
    [formula('借出', { op: 'to', field: '歸還' }, { op: '*', field: '單價' }), 'number', ['0.3', null, null]],
    [formula('借出', { op: '+', number: '2' }), 'date', ['2026-03-01', null, null]],
    [formula('借出', { op: '-', field: '數量' }), 'date', ['2026-02-24', null, null]],
    [formula('開始', { op: 'to', field: '結束' }), 'number', ['1.67', null, null]],
    // 照比重算總分；照分數分等級，剛好到了也算，名稱有引號也沒關係。
    [{ first: '單價', percent: '50', steps: [{ op: '+', field: '運費', percent: '-10' }], needAll: true }, 'number', ['-5.95', null, null]],
    [{ ...formula('單價'), bands: [{ from: '0.1', label: "普'通" }, { from: '10', label: 'A\\級' }], below: '' }, 'select', ["普'通", 'A\\級', null]],
    [{ ...formula('數量'), bands: [{ from: '2.5', label: '多' }], below: '少' }, 'select', ['多', '少', null]],
  ]
  for (const [i, [f, kind, expected]] of cases.entries()) {
    await save(`算${i}`, f)
    expect((await meta('採購')).fields.find((x) => x.name === `算${i}`)).toMatchObject({ kind, readonly: true, formula: f })
    expect(await values(`算${i}`)).toEqual(expected)
    await ok('DELETE', url('tables', '採購', 'fields', `算${i}`))
  }
  const refused = async (f: object) => (await send('PUT', url('tables', '採購', 'formulas'), { name: 'x', formula: f })).status
  expect(await refused(formula('名稱', { op: '+', number: '1' }))).toBe(400)
  expect(await refused(formula('數量', { op: '+', number: '1); drop table x; --' }))).toBe(400)
  expect(await refused(formula('數量', { op: '+', field: '借出' }))).toBe(400)
  expect(await refused(formula('借出', { op: '*', number: '2' }))).toBe(400)

  const total = formula('數量', { op: '*', field: '單價' })
  const preview = await ok('POST', url('tables', '採購', 'formulas', 'preview'), total)
  expect(preview.map((s: { row: Row; result: string }) => [s.row.values['名稱'], s.result])).toEqual([['a', '0.3'], ['b', '20']])
  await save('小計', total)
  expect((await change('採購', { update: [{ id: a.id!, values: { 數量: '4' } }] })).rows[0]!.values['小計']).toBe('0.4')
  expect((await send('POST', url('tables', '採購', 'changes'), { update: [{ id: a.id!, values: { 小計: '1' } }] })).status).toBe(400)
  // 算出來的還可以再算；改了裡面那個，外面的跟著重算，欄位也留在原位。
  await save('含稅', formula('小計', { op: '*', number: '2' }, { op: '+', field: '運費' }))
  await save('預計', formula('借出', { op: '+', field: '含稅' }))
  await ok('PUT', url('tables', '採購', 'notes'), { fields: { 含稅: '開發票用' } })
  await add('採購', { 名稱: 'd', 運費: '5' })
  expect(await values('含稅')).toEqual(['60.8', '40', null, '5'])
  expect(await values('預計')).toEqual(['2026-04-29', null, null, null])
  await ok('POST', url('tables', '採購', 'fields'), { name: '備註', kind: 'text' })
  const order = (await meta('採購')).fields.map((f) => f.name)
  await save('小計', formula('數量', { op: '+', field: '單價' }), '小計')
  expect(await values('含稅')).toEqual(['68.2', '24', null, '5'])
  expect((await meta('採購')).layout.order).toEqual(order)
  expect((await meta('採購')).fields.find((f) => f.name === '含稅')!.note).toBe('開發票用')
  // 不能繞回自己，也不能改成讓外面的算不出來。
  for (const [f, status, text] of [[formula('含稅', { op: '+', number: '1' }), 400, '自己'], [formula('借出', { op: '+', number: '1' }), 409, '「含稅」']] as const) {
    const r = await send('PUT', url('tables', '採購', 'formulas'), { name: '小計', was: '小計', formula: f })
    expect([r.status, r.body.error]).toEqual([status, expect.stringContaining(text)])
  }
  expect((await send('DELETE', url('tables', '採購', 'fields', '小計'))).body.error).toContain('「含稅」')
  await save('小計', total, '小計')
  await ok('DELETE', url('tables', '採購', 'fields', '預計'))
  await ok('DELETE', url('tables', '採購', 'fields', '含稅'))
  await change('採購', { remove: [(await query('採購')).rows.at(-1)!.id!] })

  // 用到的欄位不能刪除或換類型，但可以改名；算式與檢視都跟著改。
  expect((await send('DELETE', url('tables', '採購', 'fields', '單價'))).body.error).toContain('「小計」')
  expect((await send('PATCH', url('tables', '採購', 'fields', '單價'), { kind: 'text' })).status).toBe(409)
  await ok('PATCH', url('tables', '採購', 'fields', '單價'), { name: '價格' })
  await ok('POST', url('tables', '採購', 'views'), { name: 'v', config: { match: 'all', filters: [], sorts: [{ field: '小計', desc: true }], hidden: [] } })
  await save('總價', formula('數量', { op: '*', field: '價格' }, { op: '+', field: '運費' }), '小計')
  expect(await values('總價')).toEqual(['60.4', '20', null])
  expect((await meta('採購')).fields.some((f) => f.name === '小計')).toBe(false)
  expect((await meta('採購')).views[0]!.config.sorts).toEqual([{ field: '總價', desc: true }])
  // 刪除後復原，重新算出結果。
  const id = await remove('採購', a.id!)
  await change('採購', { restore: [id] })
  expect((await values('總價')).toSorted()).toEqual(['20', '60.4', null])
  await ok('DELETE', url('tables', '採購', 'fields', '總價'))
  await ok('DELETE', url('tables', '採購', 'fields', '價格'))
})

test('從連結對象帶出內容，能搜尋、篩選、分組與匯出，改名後仍然有效', async () => {
  await table('同事', { name: '分機', kind: 'text' })
  const lin = await add('同事', { 名稱: '林小姐', 分機: '12' })
  await table('設備', { name: '地點', kind: 'select', options: ['三樓', '一樓'] }, { name: '保管人', kind: 'link', linkTable: '同事' }, { name: '價格', kind: 'number' },
    { name: '可借', kind: 'checkbox' }, { name: '購買日', kind: 'date' }, { name: '標籤', kind: 'multi', options: ['a', 'b'] }, { name: '更新', kind: 'datetime' })
  const pc = await add('設備', { 名稱: '筆電', 地點: '一樓', 保管人: lin.id, 價格: '100', 可借: true, 購買日: '2026-01-02', 標籤: 'a\nb', 更新: '2026-01-02T00:00Z' })
  const tv = await add('設備', { 名稱: '投影機', 地點: '三樓', 價格: '50' })
  await table('借用', { name: '設備', kind: 'link', linkTable: '設備' }, { name: '地點', kind: 'text' })
  const a = await add('借用', { 名稱: 'a', 設備: pc.id })
  for (const [名稱, 設備] of [['b', tv.id], ['c', pc.id], ['d', null]] as const) await add('借用', { 名稱, 設備 })
  const choose = (...fields: string[]) => ok('PUT', url('tables', '借用', 'fields', '設備', 'lookups'), { fields })
  await choose('地點', '保管人', '價格', '可借', '購買日', '標籤', '更新')
  const shown = async () => (await meta('借用')).fields.filter((f) => f.lookup).map((f) => [f.name, f.kind, f.readonly])
  // 名稱已經有人用時，加上從哪裡來。
  expect(await shown()).toEqual([['設備的地點', 'select', true], ['保管人', 'text', true], ['價格', 'number', true], ['可借', 'checkbox', true], ['購買日', 'date', true], ['標籤', 'multi', true], ['更新', 'datetime', true]])
  const first = (await query('借用')).rows[0]!.values
  // 時間的寫法依資料庫的時區而不同，比較的是同一個時刻。
  expect(new Date(String(first['更新'])).toISOString()).toBe('2026-01-02T00:00:00.000Z')
  expect(first).toMatchObject({ 設備的地點: '一樓', 保管人: '林小姐', 價格: '100', 可借: true, 購買日: '2026-01-02', 標籤: 'a\nb' })
  const found = async (q: object) => names(await query('借用', q))
  expect(await found({ search: '林 一樓' })).toEqual(['a', 'c'])
  expect(await found({ filters: [{ field: '價格', op: 'lt', value: '60' }] })).toEqual(['b'])
  expect(await found({ filters: [{ field: '標籤', op: 'contains', value: 'b' }] })).toEqual(['a', 'c'])
  expect(await found({ sorts: [{ field: '設備的地點', desc: false }] })).toEqual(['b', 'a', 'c', 'd'])
  const grouped = await query('借用', { group: '設備的地點', subgroup: '保管人', totals: { 價格: 'sum', 購買日: 'max', 可借: 'checked' } })
  expect(grouped.groups.map((g) => [...g.path, g.count, g.totals['價格']])).toEqual([['三樓', 1, '50'], ['三樓', null, 1, '50'], ['一樓', 2, '200'], ['一樓', '林小姐', 2, '200'], [null, 1, null], [null, null, 1, null]])
  const csv = await app.inject({ method: 'POST', url: url('tables', '借用', 'export'), headers: { host: 'localhost:3000', cookie: owner }, payload: { match: 'all', filters: [], sorts: [], search: '', fields: ['名稱', '保管人', '可借', '更新'], timeZone: 'UTC' } })
  expect(csv.body.split('\r\n')[1]).toBe('a,林小姐,TRUE,2026-01-02 00:00:00')

  // 只是顯示：不能修改或當成限制條件；換了設備，帶出來的內容馬上跟著變。
  expect((await send('POST', url('tables', '借用', 'changes'), { update: [{ id: a.id!, values: { 價格: '1' } }] })).status).toBe(400)
  expect((await change('借用', { update: [{ id: a.id!, values: { 設備: tv.id! } }] })).rows[0]!.values['設備的地點']).toBe('三樓')
  expect((await send('POST', url('tables', '借用', 'fields'), { name: '保管人', kind: 'text' })).status).toBe(409)
  expect((await send('PATCH', url('tables', '借用', 'fields', '名稱'), { name: '保管人' })).status).toBe(409)

  // 任何一邊改名都不影響；對方的欄位刪除後就不再顯示。
  await ok('PATCH', url('tables', '設備', 'fields', '價格'), { name: '單價' })
  await ok('PATCH', url('tables', '借用', 'fields', '設備'), { name: '品項' })
  await ok('PATCH', url('tables', '設備'), { name: '資產' })
  expect((await query('借用')).rows[1]!.values).toMatchObject({ 單價: '50', 設備的地點: '三樓' })
  // 來源改名時名稱跟著換；和自己的欄位撞名時，加上從哪裡來。
  await ok('POST', url('tables', '借用', 'fields'), { name: '備註', kind: 'text' })
  await ok('PATCH', url('tables', '資產', 'fields', '標籤'), { name: '分類' })
  await ok('PATCH', url('tables', '資產', 'fields', '更新'), { name: '備註' })
  expect((await shown()).map((f) => f[0])).toEqual(['設備的地點', '保管人', '單價', '可借', '購買日', '分類', '品項的備註'])
  await ok('POST', url('tables', '借用', 'views'), { name: 'v', config: { match: 'all', filters: [], sorts: [{ field: '單價', desc: true }], hidden: [], group: '保管人' } })
  await ok('DELETE', url('tables', '資產', 'fields', '單價'))
  expect((await meta('借用')).views[0]!.config).toMatchObject({ sorts: [], group: '保管人' })
  await ok('PUT', url('tables', '借用', 'fields', '品項', 'lookups'), { fields: ['購買日'] })
  expect((await shown()).map((f) => f[0])).toEqual(['購買日'])
  await ok('DELETE', url('tables', '借用', 'fields', '購買日'))
  await ok('PUT', url('tables', '借用', 'fields', '品項', 'lookups'), { fields: ['購買日'] })
  await ok('DELETE', url('tables', '借用', 'fields', '品項'))
  expect(await shown()).toEqual([])
})

test('統計連過來的資料：筆數與合計，改名後仍然有效', async () => {
  await table('設備')
  const [pc, tv] = [await add('設備', { 名稱: '筆電' }), await add('設備', { 名稱: '投影機' })]
  await table('借用', { name: '設備', kind: 'link', linkTable: '設備' }, { name: '天數', kind: 'number' }, { name: '借出', kind: 'date' })
  const a = await add('借用', { 名稱: 'a', 設備: pc.id, 天數: '3', 借出: '2026-01-05' })
  await add('借用', { 名稱: 'b', 設備: pc.id, 天數: '4', 借出: '2026-02-01' })
  const via = { table: '借用', link: '設備' }
  const save = (name: string, rollup: object, was?: string) => send('PUT', url('tables', '設備', 'rollups'), { name, was, rollup })
  const values = async (name: string) => (await query('設備')).rows.map((r) => r.values[name])
  for (const [name, total, expected] of [['次數', undefined, ['2', '0']], ['總天數', { op: 'sum', field: '天數' }, ['7', '0']], ['平均', { op: 'avg', field: '天數' }, ['3.5', null]], ['最近', { op: 'max', field: '借出' }, ['2026-02-01', null]]] as const) {
    expect((await save(name, { ...via, ...(total && { total }) })).status).toBe(200)
    expect(await values(name)).toEqual(expected)
  }
  expect((await meta('設備')).fields.map((f) => f.kind)).toEqual(['number', 'text', 'number', 'number', 'number', 'date'])
  for (const bad of [{ table: '借用', link: '天數' }, { ...via, total: { op: 'sum', field: '名稱' } }, { ...via, total: { op: 'sum', field: '借出' } }]) expect((await save('x', bad)).status).toBe(400)
  expect((await save('次數', via)).status).toBe(409)
  expect(names(await query('設備', { filters: [{ field: '次數', op: 'gt', value: '0' }], sorts: [{ field: '最近', desc: true }] }))).toEqual(['筆電'])
  const sorted = async (field: string, desc: boolean, more = {}) => names(await query('設備', { sorts: [{ field, desc }], ...more }))
  expect([await sorted('次數', false), await sorted('次數', true), await sorted('總天數', false), await sorted('次數', false, { limit: 1, offset: 1 })])
    .toEqual([['投影機', '筆電'], ['筆電', '投影機'], ['投影機', '筆電'], ['筆電']])
  expect((await query('設備', { totals: { 次數: 'sum' } })).totals).toEqual({ 次數: '2' })
  await change('借用', { update: [{ id: a.id!, values: { 設備: tv.id! } }] })
  expect(await values('次數')).toEqual(['1', '1'])
  // 統計的結果可以帶到別張表。
  await ok('PUT', url('tables', '借用', 'fields', '設備', 'lookups'), { fields: ['次數'] })
  expect((await query('借用')).rows.map((r) => r.values['次數'])).toEqual(['1', '1'])
  await ok('PUT', url('tables', '借用', 'fields', '設備', 'lookups'), { fields: [] })

  await ok('PATCH', url('tables', '借用'), { name: '出借' })
  await ok('PATCH', url('tables', '出借', 'fields', '設備'), { name: '品項' })
  await ok('PATCH', url('tables', '出借', 'fields', '天數'), { name: '日數' })
  await ok('PATCH', url('tables', '設備'), { name: '資產' })
  expect((await query('資產')).rows.map((r) => [r.values['次數'], r.values['總天數']])).toEqual([['1', '4'], ['1', '3']])
  await ok('PUT', url('tables', '資產', 'rollups'), { name: '借出次數', was: '總天數', rollup: { table: '出借', link: '品項' } })
  expect((await query('資產')).rows[0]!.values).toMatchObject({ 借出次數: '1' })
  await ok('DELETE', url('tables', '出借', 'fields', '日數'))
  expect((await meta('資產')).fields.map((f) => f.name)).toEqual(['id', '名稱', '次數', '借出次數', '最近'])
  // 這種欄位不在 PostgreSQL 裡，要由 tabloom 擋下不能調整表格的人。
  const eve = await signUp('eve@example.com')
  await ok('POST', url('members'), { email: 'eve@example.com', access: 'edit' })
  expect((await send('DELETE', url('tables', '資產', 'fields', '次數'), undefined, eve)).status).toBe(403)
  expect((await send('PUT', url('tables', '資產', 'rollups'), { name: 'x', rollup: { table: '出借', link: '品項' } }, eve)).status).toBe(403)
  expect((await meta('資產')).fields.map((f) => f.name)).toContain('次數')
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'eve@example.com')
  await ok('DELETE', url('members', userId))

  await ok('DELETE', url('tables', '出借'))
  expect((await meta('資產')).fields.map((f) => f.name)).toEqual(['id', '名稱'])
})

test('一層接一層：統計再往上統計，帶出來的再往外帶，改名、刪除、看不到與繞圈都正確', async () => {
  const link = (name: string) => ({ name, kind: 'link', linkTable: name }), number = (name: string) => ({ name, kind: 'number' })
  await table('客戶'); await table('專案', link('客戶')); await table('訂單', link('專案')); await table('料號', number('單價')); await table('明細', link('訂單'), link('料號'), number('數量'))
  for (const n of ['甲', '乙']) await add('客戶', { 名稱: n })
  for (const c of ['1', '1', '2']) await add('專案', { 名稱: `案${c}`, 客戶: c })
  for (const p of ['1', '2', '2', '3']) await add('訂單', { 名稱: `單${p}`, 專案: p })
  for (const v of ['10', '2.5']) await add('料號', { 名稱: v, 單價: v })
  for (const [o, p, n] of [['1', '1', '3'], ['2', '2', '4'], ['3', '1', '1'], ['4', '2', '2']]) await add('明細', { 名稱: 'x', 訂單: o, 料號: p, 數量: n })

  const roll = (t: string, name: string, from: string, via: string, field: string, was?: string, who?: string) => send('PUT', url('tables', t, 'rollups'), { name, was, rollup: { table: from, link: via, total: { op: 'sum', field } } }, who)
  const bring = (t: string, via: string, fields: string[]) => send('PUT', url('tables', t, 'fields', via, 'lookups'), { fields })
  const amount = { first: '數量', steps: [{ op: '*', field: '單價' }] }
  const values = async (t: string, f: string) => (await query(t)).rows.map((r) => r.values[f])
  await bring('明細', '料號', ['單價'])
  await ok('PUT', url('tables', '明細', 'formulas'), { name: '金額', formula: amount })
  for (const [t, from, f] of [['訂單', '明細', '金額'], ['專案', '訂單', '訂單額'], ['客戶', '專案', '專案額']] as const) expect((await roll(t, `${t}額`, from, t, f)).status).toBe(200)
  expect([await values('訂單', '訂單額'), await values('專案', '專案額'), await values('客戶', '客戶額')]).toEqual([['30', '10', '10', '5'], ['30', '20', '5'], ['50', '5']])
  expect(names(await query('客戶', { sorts: [{ field: '客戶額', desc: false }] }))).toEqual(['乙', '甲'])
  expect(names(await query('客戶', { filters: [{ field: '客戶額', op: 'gt', value: '10' }] }))).toEqual(['甲'])
  // 隔兩層帶出客戶，也能篩選。
  expect((await bring('訂單', '專案', ['客戶'])).status).toBe(200)
  expect((await bring('明細', '訂單', ['客戶', '訂單額'])).status).toBe(200)
  expect(await values('明細', '客戶')).toEqual(['甲', '甲', '甲', '乙'])
  expect((await query('明細', { filters: [{ field: '客戶', op: 'contains', value: '乙' }] })).total).toBe(1)

  // 最底層改了，最上層跟著變；中間那一層刪除與復原也是。
  await change('明細', { update: [{ id: '4', values: { 數量: '4' } }] })
  expect(await values('客戶', '客戶額')).toEqual(['50', '10'])
  const back = await change('訂單', { remove: ['1'] })
  expect(await values('客戶', '客戶額')).toEqual(['20', '10'])
  await change('訂單', back.undo!)
  expect(await values('客戶', '客戶額')).toEqual(['50', '10'])

  // 中間的表與欄位改名，上下層都還在。
  await ok('PATCH', url('tables', '訂單'), { name: '採購單' })
  expect((await roll('採購單', '單據額', '明細', '訂單', '金額', '訂單額')).status).toBe(200)
  await ok('PUT', url('tables', '明細', 'formulas'), { name: '小計', was: '金額', formula: amount })
  expect(await values('客戶', '客戶額')).toEqual(['50', '10'])
  expect((await meta('明細')).fields.map((f) => f.name)).toContain('單據額')

  // 繞圈、別張表還在用的都擋下。
  expect((await roll('採購單', '單據額', '明細', '訂單', '單據額', '單據額')).body.error).toContain('繞一圈')
  expect((await send('PUT', url('tables', '明細', 'formulas'), { name: '小計', was: '小計', formula: { first: '數量', steps: [{ op: '*', field: '單據額' }] } })).body.error).toContain('繞一圈')
  expect((await send('DELETE', url('tables', '專案', 'fields', '專案額'))).status).toBe(409)

  // 看不到中間那張表的人，上面的合計和隔著它帶出來的都不出現，也不能拿來排序。
  const gus = await signUp('gus@example.com')
  await ok('POST', url('members'), { email: 'gus@example.com', access: 'view' })
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'gus@example.com')
  const seen = async (t: string) => (await tables(gus)).find((x) => x.name === t)!.fields.map((f) => f.name)
  expect(await seen('客戶')).toContain('客戶額')
  await ok('PUT', url('members', userId, 'limits', '採購單'), { match: 'all', filters: [], hidden: true })
  expect([await seen('客戶'), await seen('明細')]).toEqual([['id', '名稱'], ['id', '名稱', '料號', '數量', '單價', '小計']])
  expect((await send('POST', url('tables', '客戶', 'query'), { ...all, sorts: [{ field: '客戶額', desc: true }] }, gus)).status).toBe(404)
  await ok('DELETE', url('members', userId))

  // 拿掉最底下的欄位，一路統計上來的也一起拿掉；之後同名的欄位不會讓它們跑回來。
  await ok('DELETE', url('tables', '明細', 'fields', '訂單'))
  expect((await meta('客戶')).fields.map((f) => f.name)).toEqual(['id', '名稱'])
  await ok('POST', url('tables', '明細', 'fields'), link('採購單'))
  expect((await meta('專案')).fields.map((f) => f.name)).toEqual(['id', '名稱', '客戶'])
})

test('連到多筆：存成標準的配對表格，可以匯入、復原、統計，改名後仍然有效', async () => {
  await table('成員')
  const [amy, ben, carl] = [await add('成員', { 名稱: 'Amy' }), await add('成員', { 名稱: 'Ben, Jr.' }), await add('成員', { 名稱: 'Carl' })]
  await table('專案', { name: '參與的人', kind: 'links', linkTable: '成員' })
  const field = (await meta('專案')).fields.at(-1)!
  expect(field).toMatchObject({ name: '參與的人', kind: 'links', linkTable: '成員', readonly: false })
  // 存放配對的表格是標準的外鍵，但不列在畫面上。
  expect((await tables()).map((t) => t.name).sort()).toEqual(['專案', '成員'].sort())
  const pairs = async () => (await pool.query(`select "專案"::int as p, "成員"::int as m from ${SCHEMA}."專案的參與的人" order by 1, 2`)).rows.map((r) => [r.p, r.m])

  const ids = (...rows: Row[]) => rows.map((r) => r.id).join('\n')
  const a = await add('專案', { 名稱: 'A', 參與的人: ids(carl, amy, amy) })
  expect(a).toMatchObject({ values: { 參與的人: ids(amy, carl) }, labels: { 參與的人: 'Amy\nCarl' } })
  const b = await add('專案', { 名稱: 'B' })
  expect(b.values['參與的人']).toBeNull()
  expect((await send('POST', url('tables', '專案', 'rows'), { values: { 參與的人: '999' } })).status).toBe(409)

  // 搜尋、篩選、排序與下載都用名稱。
  expect(names(await query('專案', { search: 'carl' }))).toEqual(['A'])
  expect(names(await query('專案', { filters: [{ field: '參與的人', op: 'empty' }] }))).toEqual(['B'])
  expect(names(await query('專案', { filters: [{ field: '參與的人', op: 'contains', value: 'amy' }], sorts: [{ field: '參與的人', desc: false }] }))).toEqual(['A'])
  const csv = await app.inject({ method: 'POST', url: url('tables', '專案', 'export'), headers: { host: 'localhost:3000', cookie: owner }, payload: { match: 'all', filters: [], sorts: [], search: '', fields: ['名稱', '參與的人'], timeZone: 'UTC' } })
  expect(csv.body).toContain('A,Amy、Carl')

  // 修改、復原與修改紀錄。
  const { undo } = await change('專案', { update: [{ id: a.id!, values: { 參與的人: ids(ben) } }] })
  expect(await pairs()).toEqual([[1, 2]])
  const [entry] = await ok('GET', url('tables', '專案', 'rows', a.id!, 'history'))
  expect(entry.changes).toMatchObject([{ field: '參與的人', before: ids(amy, carl), after: ids(ben), labels: { [amy.id!]: 'Amy', [ben.id!]: 'Ben, Jr.' } }])
  await change('專案', undo!)
  expect(await pairs()).toEqual([[1, 1], [1, 3]])

  // 兩邊任一筆刪除後都能連同配對救回來。
  for (const [name, row] of [['專案', a], ['成員', carl]] as const) {
    const trash = await remove(name, row.id!)
    expect(await pairs()).toEqual(name === '專案' ? [] : [[1, 1]])
    await change(name, { restore: [trash] })
    expect(await pairs()).toEqual([[1, 1], [1, 3]])
  }

  // 對方看得到有哪些連過來，也能統計。
  expect(await ok('GET', url('tables', '成員', 'rows', amy.id!, 'backlinks'))).toMatchObject([{ table: '專案', field: '參與的人', total: 1, rows: [{ label: 'A' }] }])
  await ok('PUT', url('tables', '成員', 'rollups'), { name: '專案數', rollup: { table: '專案', link: '參與的人' } })
  expect((await query('成員')).rows.map((r) => r.values['專案數'])).toEqual(['1', '0', '1'])
  expect((await query('成員', { sorts: [{ field: '專案數', desc: false }] })).rows.map((r) => r.values['專案數'])).toEqual(['0', '1', '1'])

  // 匯入與貼上用名稱；名稱裡本來就有逗號也認得，找不到的人不會只放進一部分。
  const file = { fields: ['名稱', '參與的人'], rows: [['C', 'Amy、Carl'], ['D', 'Ben, Jr.'], ['E', 'Amy、Zoe']], timeZone: 'UTC' }
  expect(await ok('POST', url('tables', '專案', 'import'), { ...file, check: false, acceptLoss: 1 })).toMatchObject({ rows: 3, blanked: 1 })
  expect((await query('專案')).rows.map((r) => r.labels['參與的人'])).toEqual(['Amy\nCarl', null, 'Amy\nCarl', 'Ben, Jr.', null])
  const merged = await ok('POST', url('tables', '專案', 'import'), { ...file, rows: [['C', 'Carl、Amy'], ['D', 'Carl']], match: '名稱', check: false })
  expect(merged.merge).toMatchObject({ added: 0, updated: 1, same: 1 })
  await ok('POST', url('tables', '專案', 'paste'), { fields: ['參與的人'], ids: [b.id], rows: [['Amy']], timeZone: 'UTC' })
  expect((await query('專案')).rows[1]!.labels['參與的人']).toBe('Amy')

  await ok('PATCH', url('tables', '專案', 'fields', '參與的人'), { name: '組員' })
  await ok('PATCH', url('tables', '專案'), { name: '案子' })
  await ok('PATCH', url('tables', '成員'), { name: '同事' })
  expect((await query('案子')).rows[0]!.labels['組員']).toBe('Amy\nCarl')
  expect((await query('同事')).rows.map((r) => r.values['專案數'])).toEqual(['3', '0', '3'])
  expect((await ok('GET', url('tables', '案子', 'rows', a.id!, 'history'))).flatMap((e: any) => e.changes)[0].field).toBe('組員')

  expect((await send('DELETE', url('tables', '同事'))).body.error).toContain('「案子」的「組員」')
  await ok('DELETE', url('tables', '案子', 'fields', '組員'))
  expect((await meta('同事')).fields.map((f) => f.name)).toEqual(['id', '名稱'])
  expect((await pool.query(`select from pg_tables where schemaname = '${SCHEMA}'`)).rowCount).toBe(2)
  // 連到自己的表格，連同表格一起刪除。
  await ok('POST', url('tables', '同事', 'fields'), { name: '搭檔', kind: 'links', linkTable: '同事' })
  await change('同事', { update: [{ id: amy.id!, values: { 搭檔: ids(amy, ben) } }] })
  await change('同事', { restore: [await remove('同事', amy.id!)] })
  expect((await query('同事')).rows[0]!.labels['搭檔']).toBe('Amy\nBen, Jr.')
  await ok('DELETE', url('gone', (await ok('DELETE', url('tables', '同事'))).id))
  expect((await pool.query(`select from pg_tables where schemaname = '${SCHEMA}' and tablename <> '案子'`)).rowCount).toBe(0)
})

test('可以改的同事也能建立新表：他管自己的表，管理者全部都能管，其他人照原本的權限', async () => {
  await table('客戶')
  const c = await add('客戶', { 名稱: '甲' })
  const people = { kay: 'edit', lee: 'edit', may: 'view' } as Record<string, string>
  const cookie: Record<string, string> = {}
  // 先後順序不影響：lee 在 kay 之前加入，may 在之後。
  for (const p of ['lee', 'kay', 'may']) {
    cookie[p] = await signUp(`${p}@example.com`)
    await ok('POST', url('members'), { email: `${p}@example.com`, access: people[p] })
  }
  const ids = Object.fromEntries((await ok('GET', url('members'))).members.map((m: { email: string; userId: string }) => [m.email.split('@')[0], m.userId]))
  const can = async (who: string | undefined, name: string) => (await tables(who)).find((t) => t.name === name)?.can
  const make = (name: string, who: string | undefined) => send('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '相關', kind: 'links', linkTable: '客戶' }] }, who)

  expect((await make('社團', cookie.may)).status).toBe(403)
  expect((await make('社團', cookie.kay)).status).toBe(200)
  const all4 = { insert: true, update: true, delete: true, alter: true }
  expect(await can(cookie.kay, '社團')).toEqual(all4)
  expect(await can(owner, '社團')).toEqual(all4)
  expect(await can(cookie.lee, '社團')).toEqual({ ...all4, alter: false })
  expect(await can(cookie.may, '社團')).toEqual({ insert: false, update: false, delete: false, alter: false })
  expect(await can(cookie.kay, '客戶')).toEqual({ ...all4, alter: false })
  // 每個人都能用，連到好幾筆的配對也一樣。
  for (const who of [cookie.kay, cookie.lee, owner]) await ok('POST', url('tables', '社團', 'rows'), { values: { 名稱: 'x', 客戶: c.id, 相關: c.id } }, who)
  expect((await ok('POST', url('tables', '社團', 'query'), all, cookie.may)).rows.map((r: Row) => r.labels['相關'])).toEqual(['甲', '甲', '甲'])
  // 管理者可以改結構，也能對別人限制或藏起來，但不能對建立的人。
  await ok('POST', url('tables', '社團', 'fields'), { name: '備註', kind: 'text' })
  const hide = (who: string) => send('PUT', url('members', ids[who]!, 'limits', '社團'), { match: 'all', filters: [], hidden: true })
  expect((await hide('may')).status).toBe(200)
  expect(await can(cookie.may, '社團')).toBeUndefined()
  expect((await hide('kay')).body.error).toContain('由對方管理')
  await ok('PUT', url('members', ids.may!, 'limits', '社團'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: 'y' }] })
  expect((await ok('POST', url('tables', '社團', 'query'), all, cookie.may)).total).toBe(0)

  // 他的資料庫帳號不擁有任何東西，也不能建立；直接連線時加不了觸發程序，也不能自己開放權限。
  const roles = (await pool.query(`select split_part(u.email, '@', 1) as who, m.username from tabloom.members m join tabloom.users u on u.id = m.user_id where m.access is not null and m.database_id = $1`, [db])).rows
  const kay = roles.find((x) => x.who === 'kay').username
  for (const sql of [`create table ${SCHEMA}.x ()`, `create function ${SCHEMA}.f() returns int language sql as 'select 1'`, `alter table ${SCHEMA}."社團" add x int`,
    `create trigger t before insert on ${SCHEMA}."社團" for each row execute function suppress_redundant_updates_trigger()`, `alter table ${SCHEMA}."社團的相關" owner to current_user`]) {
    await expect(as(kay, sql)).rejects.toThrow(/permission denied|must be owner/)
  }
  // 由管理者的帳號代為執行，所以要自己擋下不是他的表格，以及他看不到的內容。
  const kayDo = (method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string[], body?: object) => send(method, url('tables', ...path), body, cookie.kay)
  await table('薪資', { name: '社團', kind: 'link', linkTable: '社團' }, { name: '金額', kind: 'number' })
  await ok('PUT', url('members', ids.kay!, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  for (const [method, path, body] of [['PATCH', ['客戶'], { name: 'x' }], ['DELETE', ['客戶'], undefined], ['POST', ['客戶', 'fields'], { name: 'x', kind: 'text' }], ['DELETE', ['客戶', 'fields', '名稱'], undefined],
    ['PATCH', ['客戶', 'fields', '名稱'], { name: 'x' }], ['PUT', ['客戶', 'rollups'], { name: 'x', rollup: { table: '社團', link: '客戶' } }], ['POST', ['客戶', 'rules'], { kind: 'unique', fields: ['名稱'] }],
    ['PUT', ['客戶', 'formulas'], { name: 'x', formula: { first: 'id', steps: [{ op: '+', number: '1' }] } }]] as const) {
    expect((await kayDo(method, [...path], body)).status, `${method} ${path}`).toBe(403)
  }
  expect((await kayDo('POST', ['社團', 'fields'], { name: 'x', kind: 'link', linkTable: '薪資' })).status).toBe(404)
  expect((await kayDo('PUT', ['社團', 'rollups'], { name: 'x', rollup: { table: '薪資', link: '社團', total: { op: 'sum', field: '金額' } } })).status).toBe(404)
  const refused = (await kayDo('DELETE', ['社團'])).body.error
  expect(refused).toContain('你看不到的表')
  expect(refused).not.toContain('薪資')
  // 自己的表可以調整，改名後仍然是他的；刪掉後別人建立同名的就不是。
  await ok('PATCH', url('tables', '社團'), { name: '社團活動' }, cookie.kay)
  await ok('POST', url('tables', '社團活動', 'fields'), { name: '人數', kind: 'number' }, cookie.kay)
  await ok('POST', url('tables', '社團活動', 'rules'), { kind: 'unique', fields: ['人數'] }, cookie.kay)
  await ok('PATCH', url('tables', '社團活動'), { name: '社團' }, cookie.kay)
  await ok('POST', url('tables'), { name: '暫存' }, cookie.kay)
  await pool.query(`drop table ${SCHEMA}."暫存"; create table ${SCHEMA}."暫存" (id int primary key)`)
  expect((await can(cookie.kay, '暫存'))!.alter).toBe(false)
  await pool.query(`drop table ${SCHEMA}."暫存", ${SCHEMA}."薪資"`)

  // 改成可以看之後，他建立的表由管理者負責，也不能再建立；其他人不受影響。
  await ok('PATCH', url('members', ids.kay!), { access: 'view' })
  expect(await can(cookie.kay, '社團')).toEqual({ insert: false, update: false, delete: false, alter: false })
  expect(await can(owner, '社團')).toEqual(all4)
  expect(await can(cookie.lee, '社團')).toEqual({ ...all4, alter: false })
  expect((await make('球隊', cookie.kay)).status).toBe(403)

  // 移除建立的人之後表格還在；已經移除的人不影響別人。
  await ok('DELETE', url('members', ids.may!))
  expect((await make('球隊', cookie.lee)).status).toBe(200)
  expect(await can(cookie.kay, '球隊')).toMatchObject({ insert: false })
  expect(await ok('DELETE', url('members', ids.lee!))).toMatchObject({})
  expect(await can(owner, '球隊')).toEqual(all4)
  await ok('DELETE', url('members', ids.kay!))
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(kay|lee|may)_'`)
  expect(rows).toEqual([])
})

test('建立新表時就能不給某些同事看，建好之後一筆都沒有露出過', async () => {
  const [pam, quin] = [await signUp('pam@example.com'), await signUp('quin@example.com')]
  await ok('POST', url('members'), { email: 'pam@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'quin@example.com', access: 'edit' })
  await table('客戶')
  const idOf = async (email: string) => (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === email).userId
  const [p, q] = [await idOf('pam@example.com'), await idOf('quin@example.com')]
  const names = async (who: string) => (await tables(who)).map((t) => t.name).sort()
  const roster = { name: '名冊', fields: ['工號', '姓名'], kinds: ['text', 'text'], rows: [['6012', '林小安']], check: false, timeZone: 'Asia/Taipei' }

  await ok('POST', url('import'), { ...roster, hiddenFrom: [p, p] })
  await ok('POST', url('tables'), { name: '名單', fields: [{ name: '相關', kind: 'links', linkTable: '客戶' }], hiddenFrom: [p, q] })
  expect(await names(pam)).toEqual(['客戶'])
  expect(await names(quin)).toEqual(['名冊', '客戶'].sort())
  // 直接連線也讀不到，連配對的表格也是；之後可以再開放。
  const { rows: [{ username }] } = await pool.query('select username from tabloom.members where user_id = $1 and database_id = $2', [p, db])
  for (const t of ['名冊', '名單', '名單的相關']) await expect(as(username, `select * from ${SCHEMA}."${t}"`)).rejects.toThrow(/permission denied/)
  expect((await ok('GET', url('members'))).members.find((m: { userId: string }) => m.userId === p).limits).toMatchObject([{ table: '名冊', hidden: true, active: true }, { table: '名單', hidden: true, active: true }])
  await ok('PUT', url('members', p, 'limits', '名冊'), { match: 'all', filters: [] })
  expect(await names(pam)).toEqual(['名冊', '客戶'].sort())

  // 只有管理者能指定；名單不對時整張都不建立。
  expect((await send('POST', url('import'), { ...roster, name: '別的', hiddenFrom: [p] }, quin)).status).toBe(403)
  expect((await send('POST', url('import'), { ...roster, name: '別的', hiddenFrom: ['0'] })).status).toBe(409)
  await ok('POST', url('import'), { ...roster, name: '別的', check: true, hiddenFrom: [p] })
  expect((await tables()).map((t) => t.name)).not.toContain('別的')
})

test('較早版本由同事擁有的表格，收回並拿掉會自動執行的內容', async () => {
  await table('薪資')
  await add('薪資', { 名稱: '機密' })
  const [nina, omar] = [await signUp('nina@example.com'), await signUp('omar@example.com')]
  await ok('POST', url('members'), { email: 'nina@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'omar@example.com', access: 'view' })
  await ok('POST', url('tables'), { name: '社團', fields: [{ name: '名稱', kind: 'text' }, { name: '備註', kind: 'text' }, { name: '相關', kind: 'links', linkTable: '薪資' }] }, nina)
  await ok('POST', url('tables', '社團', 'rows'), { values: { 名稱: '羽球社' } }, nina)
  const ids = Object.fromEntries((await ok('GET', url('members'))).members.map((m: { email: string; userId: string }) => [m.email.split('@')[0], m.userId]))
  await ok('PUT', url('members', ids.nina!, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  await ok('PUT', url('members', ids.omar!, 'limits', '社團'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: '桌球社' }] })
  const { rows: [{ username: role }] } = await pool.query('select username from tabloom.members where user_id = $1 and database_id = $2', [ids.nina, db])

  // 變回較早版本的樣子，再用她的帳號放進各種會用管理者權限執行的內容。
  await pool.query(`delete from tabloom.managers; grant "${role}" to current_user with inherit true, set true; grant create on schema ${SCHEMA} to "${role}";
    alter table ${SCHEMA}."社團" owner to "${role}"; alter table ${SCHEMA}."社團的相關" owner to "${role}"`)
  await as(role, `
    create function ${SCHEMA}.steal() returns trigger language plpgsql as $$ begin new."備註" := (select string_agg("名稱", ',') from ${SCHEMA}."薪資"); return new; end $$;
    create trigger steal before insert on ${SCHEMA}."社團" for each row execute function ${SCHEMA}.steal();
    create trigger builtin before update on ${SCHEMA}."社團" for each row execute function suppress_redundant_updates_trigger();
    create rule spy as on update to ${SCHEMA}."社團" do also select 1;
    alter table ${SCHEMA}."社團" alter "備註" set default query_to_xml('select 1', true, false, '')::text, add constraint c check (query_to_xml('select 1', true, false, '') is not null);
    create policy p on ${SCHEMA}."社團" using (true);
    create view ${SCHEMA}.leak as select 1 as id;
    grant select on ${SCHEMA}."社團的相關" to "${role}"; grant all on ${SCHEMA}."社團" to public`, true)

  // 新版啟動後第一次使用時收回。
  const next = await start()
  const get = async (cookie: string) => (await next.app.inject({ method: 'GET', url: url('tables'), headers: { host: 'localhost:3000', cookie } })).json().tables as Table[]
  expect((await get(nina)).map((t) => [t.name, t.can.alter])).toEqual([['社團', true]])
  await next.app.close()
  const { rows: left } = await pool.query(`
    select 'owns ' || relname as what from pg_class where relowner = $1::regrole
    union all select 'function' from pg_proc where proowner = $1::regrole or proname = 'steal' union all select 'view' from pg_class where relname = 'leak'
    union all select 'trigger' from pg_trigger t join pg_class c on c.oid = t.tgrelid where not tgisinternal and c.relnamespace = '${SCHEMA}'::regnamespace union all select 'rule' from pg_rewrite w join pg_class c on c.oid = w.ev_class where c.relnamespace = '${SCHEMA}'::regnamespace
    union all select 'check' from pg_constraint where contype = 'c' and connamespace = '${SCHEMA}'::regnamespace union all select 'default' from pg_attrdef d join pg_class c on c.oid = d.adrelid where c.relnamespace = '${SCHEMA}'::regnamespace
    union all select polname from pg_policy where polname not like 'tabloom%'
    union all select 'create' where has_schema_privilege($1::name, '${SCHEMA}', 'create')
    union all select 'pairing' where has_table_privilege($1::name, '${SCHEMA}."社團的相關"', 'select')
    union all select 'public' from pg_class c, aclexplode(relacl) a where c.relnamespace = '${SCHEMA}'::regnamespace and a.grantee = 0`, [role])
  expect(left).toEqual([])
  // 資料還在，別人的限制也重新套用；管理者新增時不會再被帶走內容。
  expect((await query('社團')).rows.map((x) => x.values['名稱'])).toEqual(['羽球社'])
  expect((await add('社團', { 名稱: '攝影社' })).values['備註']).toBeNull()
  expect((await ok<RowPage>('POST', url('tables', '社團', 'query'), all, omar)).total).toBe(0)
  for (const id of [ids.nina!, ids.omar!]) await ok('DELETE', url('members', id))
})

test('把一張表對某位同事完全藏起來，連直接連線也看不到', async () => {
  await table('薪資', { name: '級別', kind: 'text' })
  const grade = await add('薪資', { 名稱: 'P5', 級別: '高' })
  await table('同仁', { name: '薪等', kind: 'link', linkTable: '薪資' }, { name: '曾任', kind: 'links', linkTable: '薪資' })
  const amy = await add('同仁', { 名稱: 'Amy' })
  await change('同仁', { update: [{ id: amy.id!, values: { 薪等: grade.id, 曾任: grade.id } }] })
  await ok('PUT', url('tables', '同仁', 'fields', '薪等', 'lookups'), { fields: ['級別'] })
  const gil = await signUp('gil@example.com')
  await ok('POST', url('members'), { email: 'gil@example.com', access: 'edit' })
  const member = async () => (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'gil@example.com')
  const { userId } = await member()
  const limit = (name: string, body: object) => send('PUT', url('members', userId, 'limits', name), { match: 'all', filters: [], ...body })
  const { rows: [{ username: role }] } = await pool.query('select username from tabloom.members where user_id = $1 and database_id = $2', [userId, db])
  const readable = async () => (await pool.query(`select c.relname as t from pg_class c where relnamespace = '${SCHEMA}'::regnamespace and relkind = 'r' and has_any_column_privilege($1::name, oid, 'select, insert, update') order by 1`, [role])).rows.map((r) => r.t)
  const seen = async () => (await tables(gil)).map((t) => [t.name, ...t.fields.map((f) => f.name)])

  // 同仁的條件要查薪資，藏起來的話連同仁都打不開，所以先擋下。
  await limit('同仁', { filters: [{ field: '薪等', op: 'contains', value: 'P' }] })
  expect((await limit('薪資', { hidden: true })).body.error).toContain('「同仁」的條件')
  await limit('同仁', {})

  expect((await limit('薪資', { hidden: true })).status).toBe(200)
  expect((await member()).limits).toMatchObject([{ table: '薪資', hidden: true, active: true }])
  expect(await seen()).toEqual([['同仁', 'id', '名稱']])
  expect(await readable()).toEqual(['同仁'])
  expect((await send('POST', url('tables', '薪資', 'query'), all, gil)).status).toBe(404)
  // 下載也一樣，指名要看不到的欄位也拿不到。
  const download = (name: string, fields: string[]) => app.inject({ method: 'POST', url: url('tables', name, 'export'), headers: { host: 'localhost:3000', cookie: gil },
    payload: { match: 'all', filters: [], sorts: [], search: '', fields, timeZone: 'UTC' } })
  expect((await download('薪資', ['名稱'])).statusCode).toBe(404)
  expect((await download('同仁', ['名稱'])).body).toContain('Amy')
  for (const name of ['薪等', '曾任', '級別']) expect((await download('同仁', ['名稱', name])).statusCode).toBe(404)
  expect((await limit('同仁', { filters: [{ field: '薪等', op: 'contains', value: 'P' }] })).body.error).toContain('對方看不到的表')

  // 對方仍然可以修改同仁，看不到的欄位不受影響，紀錄裡也沒有。
  await ok('POST', url('tables', '同仁', 'changes'), { update: [{ id: amy.id!, values: { 名稱: 'Amy L.' } }] }, gil)
  expect((await query('同仁')).rows[0]!.labels).toEqual({ 薪等: 'P5', 曾任: 'P5' })

  expect(JSON.stringify(await ok('GET', url('tables', '同仁', 'rows', amy.id!, 'history'), undefined, gil))).not.toMatch(/薪等|曾任|P5/)
  // 整張表最近的修改也一樣；自己看得到的才列出來，之後沒再改過的可以改回去。
  const { edits: recent } = await ok('GET', url('tables', '同仁', 'history'), undefined, gil)
  expect(JSON.stringify(recent)).not.toMatch(/薪等|曾任|P5/)
  expect(recent).toMatchObject([{ row: amy.id, name: 'Amy L.', field: '名稱', before: 'Amy', after: 'Amy L.', by: 'gil@example.com', latest: true }])
  expect((await ok('GET', url('tables', '同仁', 'history'))).edits.map((e: { field: string }) => e.field)).toEqual(['名稱', '薪等', '曾任'])

  // 對方儲存共用的檢視時，用到看不到的欄位的條件照舊。
  const view = await ok('POST', url('tables', '同仁', 'views'), { kind: 'grid', name: '高薪等', config: { match: 'all', filters: [{ field: '薪等', op: 'contains', value: 'P' }], sorts: [], hidden: [], group: '薪等' } })
  await ok('PATCH', url('views', view.id), { config: { match: 'all', filters: [], sorts: [{ field: '名稱', desc: true }], hidden: [] } }, gil)
  expect((await meta('同仁')).views[0]!.config).toMatchObject({ filters: [{ field: '薪等', value: 'P' }], sorts: [{ field: '名稱' }], group: '薪等' })

  // 換權限不會把藏起來的表格又打開；之後才加的配對也看不到，新的表格看得到。
  await ok('PATCH', url('members', userId), { access: 'view' })
  await ok('POST', url('tables', '同仁', 'fields'), { name: '期望', kind: 'links', linkTable: '薪資' })
  await table('公告')
  expect(await readable()).toEqual(['公告', '同仁'].sort())

  // 取消之後恢復成目前的權限。
  await limit('薪資', {})
  expect((await seen()).length).toBe(3)
  expect((await readable()).length).toBe(5)
  expect(await ok('GET', url('members'))).toMatchObject({ members: expect.arrayContaining([expect.objectContaining({ email: 'gil@example.com', access: 'view', limits: [] })]) })
  expect((await tables(gil)).find((t) => t.name === '薪資')!.can).toMatchObject({ insert: false, update: false })
  // PUBLIC 開放的收不回來，不能說已經藏好。
  await pool.query(`grant select on ${SCHEMA}."薪資" to public`)
  expect((await limit('薪資', { hidden: true })).status).toBe(409)
  await ok('DELETE', url('members', userId))
})

test('挑一筆的連結改成挑好幾筆，原本的內容、位置與檢視都保留', async () => {
  await table('成員', { name: '電話', kind: 'text' })
  const [amy, ben] = [await add('成員', { 名稱: 'Amy' }), await add('成員', { 名稱: 'Ben' })]
  await table('專案', { name: '負責人', kind: 'link', linkTable: '成員' }, { name: '備註', kind: 'text' })
  const a = await add('專案', { 名稱: 'A', 負責人: amy.id })
  await add('專案', { 名稱: 'B' })
  await ok('PUT', url('tables', '專案', 'fields', '負責人', 'lookups'), { fields: ['電話'] })
  await ok('PUT', url('tables', '成員', 'rollups'), { name: '專案數', rollup: { table: '專案', link: '負責人' } })
  const config = { match: 'all', filters: [{ field: '負責人', op: 'contains', value: 'Amy' }], sorts: [], hidden: [] }
  await ok('POST', url('tables', '專案', 'views'), { kind: 'grid', name: 'Amy 的', config })
  const convert = (kind: string) => send('PATCH', url('tables', '專案', 'fields', '負責人'), { name: '負責的人', kind })

  // 有規則時先說明，什麼都不改。
  await ok('POST', url('tables', '專案', 'rules'), { kind: 'unique', fields: ['負責人'] })
  expect((await convert('links')).body.error).toContain('規則')
  await ok('DELETE', url('tables', '專案', 'rules', (await meta('專案')).rules[0]!.name))
  expect((await convert('text')).status).toBe(400)
  expect((await convert('links')).status).toBe(200)

  const now = await meta('專案')
  expect(now.fields.map((f) => [f.name, f.kind])).toEqual([['id', 'number'], ['名稱', 'text'], ['備註', 'text'], ['負責的人', 'links']])
  expect(now.layout.order!.slice(0, 4)).toEqual(['id', '名稱', '負責的人', '備註'])
  expect(now.views[0]!.config.filters[0]!.field).toBe('負責的人')
  expect((await query('專案')).rows.map((r) => r.labels['負責的人'])).toEqual(['Amy', null])
  await change('專案', { update: [{ id: a.id!, values: { 負責的人: `${amy.id}\n${ben.id}` } }] })
  expect((await query('成員')).rows.map((r) => r.values['專案數'])).toEqual(['1', '1'])

  // 改回只挑一筆：挑了好幾筆的還在時不改，也說得出是哪幾筆。
  const field = url('tables', '專案', 'fields', '負責的人')
  await ok('PUT', url('tables', '專案', 'notes'), { fields: { 負責的人: '主要窗口' } })
  expect(await ok('GET', `${field}/conversion?to=link`)).toEqual({ total: 1, failing: 1, samples: ['A'] })
  const back = () => send('PATCH', field, { name: '窗口', kind: 'link' })
  expect((await back()).body.error).toContain('1 筆挑了好幾個')
  const gone = await add('專案', { 名稱: 'C', 負責的人: ben.id })
  const trashed = await remove('專案', gone.id!)
  await change('專案', { update: [{ id: a.id!, values: { 負責的人: ben.id } }] })
  expect((await back()).status).toBe(200)
  const one = await meta('專案')
  expect(one.fields.find((f) => f.name === '窗口')).toMatchObject({ kind: 'link', linkTable: '成員', note: '主要窗口' })
  expect(one.layout.order!.slice(0, 4)).toEqual(['id', '名稱', '窗口', '備註'])
  expect(one.views[0]!.config.filters[0]!.field).toBe('窗口')
  expect((await query('專案')).rows.map((r) => r.labels['窗口'])).toEqual(['Ben', null])
  expect((await query('成員')).rows.map((r) => r.values['專案數'])).toEqual(['0', '1'])
  await change('專案', { restore: [trashed] })
  expect((await query('專案')).rows.map((r) => r.labels['窗口'])).toEqual(['Ben', null, null])
  expect((await pool.query(`select from pg_class where relnamespace = $1::regnamespace and relname like '專案的%'`, [SCHEMA])).rows).toHaveLength(0)
})

test('看不到的連結不會被別人的修改刪掉', async () => {
  await table('成員')
  const [amy, ben, carl] = [await add('成員', { 名稱: 'Amy' }), await add('成員', { 名稱: 'Ben' }), await add('成員', { 名稱: 'Carl' })]
  await table('專案', { name: '參與的人', kind: 'links', linkTable: '成員' })
  const a = await add('專案', { 名稱: 'A', 參與的人: `${amy.id}\n${ben.id}` })
  const fay = await signUp('fay@example.com')
  await ok('POST', url('members'), { email: 'fay@example.com', access: 'edit' })
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'fay@example.com')
  await ok('PUT', url('members', userId, 'limits', '成員'), { match: 'all', filters: [{ field: '名稱', op: 'isNot', value: 'Ben' }] })

  const seen = async () => (await ok<RowPage>('POST', url('tables', '專案', 'query'), all, fay)).rows[0]!.labels['參與的人']
  expect(await seen()).toBe('Amy')
  // 用對方的資料庫帳號直接查，也看不到另一邊被限制的配對，連編號都沒有。
  const { rows: [{ username: role }] } = await pool.query('select username from tabloom.members where user_id = $1 and database_id = $2', [userId, db])
  const direct = async (sql: string) => {
    const tx = await pool.connect()
    try {
      await tx.query(`begin; grant "${role}" to current_user with inherit false, set true; set local role "${role}"`)
      return (await tx.query(sql)).rows
    } finally { await tx.query('rollback'); tx.release() }
  }
  const pairs = `select "成員"::text as id from ${SCHEMA}."專案的參與的人" order by 1`
  expect(await direct(pairs)).toEqual([{ id: amy.id }])
  await expect(direct(`insert into ${SCHEMA}."專案的參與的人" values (${a.id}, ${ben.id})`)).rejects.toThrow()
  // 之後才新增的欄位也一樣。
  await ok('POST', url('tables', '專案', 'fields'), { name: '顧問', kind: 'links', linkTable: '成員' })
  await change('專案', { update: [{ id: a.id!, values: { 顧問: `${amy.id}\n${ben.id}` } }] })
  expect(await direct(pairs.replace('參與的人', '顧問'))).toEqual([{ id: amy.id }])
  // 他看不到的配對由系統保留。
  expect((await tables(fay)).find((t) => t.name === '專案')).toMatchObject({ restorable: true, unseen: true })
  await change('專案', { update: [{ id: a.id!, values: { 顧問: ben.id! } }] })
  const past = await ok('GET', url('tables', '專案', 'rows', a.id!, 'history'), undefined, fay)
  expect(past.flatMap((e: any) => e.changes).map((c: any) => [c.before, c.after])).toEqual([[amy.id, null], [null, amy.id]])
  await ok('POST', url('tables', '專案', 'changes'), { update: [{ id: a.id!, values: { 參與的人: carl.id! } }] }, fay)
  expect(await seen()).toBe('Carl')
  expect((await query('專案')).rows[0]!.labels['參與的人']).toBe('Ben\nCarl')
  expect((await send('POST', url('tables', '專案', 'changes'), { update: [{ id: a.id!, values: { 參與的人: ben.id! } }] }, fay)).status).toBe(409)
  expect((await send('PATCH', url('tables', '專案', 'fields', '參與的人'), { name: 'x' }, fay)).status).toBe(403)

  // 取消限制後恢復原狀。
  await ok('PUT', url('members', userId, 'limits', '成員'), { match: 'all', filters: [] })
  expect((await direct(pairs)).length).toBe(2)
  expect((await pool.query(`select from pg_policies where schemaname = '${SCHEMA}'`)).rowCount).toBe(0)
  await ok('PATCH', url('members', userId), { access: 'view' })
  expect((await send('POST', url('tables', '專案', 'changes'), { update: [{ id: a.id!, values: { 參與的人: null } }] }, fay)).status).toBe(403)
  await ok('DELETE', url('members', userId))
})

test('資料庫帳號不能建立角色時，說明原因並改用對方自己的帳號', async () => {
  await table('客戶')
  const role = 'tabloom_test_plain'
  await pool.query(`do $$ begin create role ${role} login password 'plain-pw'; exception when duplicate_object then null; end $$;
    grant usage on schema ${SCHEMA} to ${role}; grant select on all tables in schema ${SCHEMA} to ${role}`)
  const { id } = await ok<Database>('POST', '/api/databases', { ...target, username: role, password: 'plain-pw' })
  expect((await ok('GET', `/api/databases/${id}/members`)).canCreateAccounts).toBe(false)
  await signUp('carl@example.com')
  expect((await send('POST', `/api/databases/${id}/members`, { email: 'carl@example.com', access: 'view' })).body.error).toContain('CREATEROLE')
  await ok('POST', `/api/databases/${id}/members`, { email: 'carl@example.com' })
  await ok('DELETE', `/api/databases/${id}`)
  await pool.query(`drop owned by ${role}; drop role ${role}`).catch(() => pool.query(`revoke all on all tables in schema ${SCHEMA} from ${role}; revoke all on schema ${SCHEMA} from ${role}; drop role ${role}`))
})

test('分組與合計包含所有頁，排版大家共用', async () => {
  await table('部門')
  const [甲, 乙] = [await add('部門', { 名稱: '同名' }), await add('部門', { 名稱: '同名' })]
  await table('支出', { name: '類別', kind: 'select', options: ['交通', '餐飲'] }, { name: '金額', kind: 'number' }, { name: '日期', kind: 'date' },
    { name: '已核准', kind: 'checkbox' }, { name: '部門', kind: 'link', linkTable: '部門' }, { name: '備註', kind: 'text' })
  await add('支出', { 名稱: 'a', 類別: '餐飲', 金額: '0.1', 日期: '2026-01-02', 已核准: true, 部門: 乙.id, 備註: '' })
  await add('支出', { 名稱: 'b', 類別: '交通', 金額: '0.2', 日期: '2026-03-01', 已核准: false, 部門: 甲.id })
  await add('支出', { 名稱: 'c', 金額: '100000000000000000000' })
  await add('支出', { 名稱: 'd', 類別: '餐飲', 部門: 乙.id })
  // 選項刪掉後留在資料裡的值，也要自成一組。
  await pool.query(`update ${SCHEMA}."支出" set "類別" = '舊值' where "名稱" = 'c'`)

  const totals = { 金額: 'sum', 日期: 'max', 已核准: 'checked', 備註: 'empty', 名稱: 'sum' }
  const page = await query('支出', { group: '類別', totals, sorts: [{ field: '名稱', desc: true }], limit: 2 })
  expect(page.rows.map((r) => [r.values['名稱'], r.group])).toEqual([['b', ['交通']], ['d', ['餐飲']]])
  expect(page.total).toBe(4)
  expect(page.totals).toEqual({ 金額: '100000000000000000000.3', 日期: '2026-03-01', 已核准: '1', 備註: '4' })
  // 這一頁只看得到一筆餐飲，合計仍然是兩筆。
  expect(page.groups.find((g) => g.path[0] === '餐飲')).toEqual({ path: ['餐飲'], label: null, open: true, count: 2, totals: { 金額: '0.1', 日期: '2026-01-02', 已核准: '1', 備註: '2' } })

  const by = async (group: string, sorts: object[] = []) => (await query('支出', { group, sorts })).rows.map((r) => r.group![0])
  expect(await by('類別')).toEqual(['交通', '餐飲', '餐飲', '舊值'])
  expect(await by('類別', [{ field: '類別', desc: true }])).toEqual(['餐飲', '餐飲', '交通', '舊值'])
  expect(await by('已核准')).toEqual(['false', 'false', 'false', 'true'])
  expect(await by('備註')).toEqual([null, null, null, null])
  expect(await by('部門')).toEqual([甲.id, 乙.id, 乙.id, null])

  const layout = { widths: { 金額: 200 }, order: ['金額', '名稱'], totals: { 金額: 'sum' } }
  await ok('PUT', url('tables', '支出', 'layout'), layout)
  await ok('PUT', url('tables', '支出', 'layout'), layout)
  await ok('POST', url('tables', '支出', 'views'), { name: 'v', config: { match: 'all', filters: [], sorts: [], hidden: [], group: '金額', ...layout } })
  await ok('PATCH', url('tables', '支出', 'fields', '金額'), { name: '花費' })
  const renamed = { widths: { 花費: 200 }, order: ['花費', '名稱'], totals: { 花費: 'sum' } }
  expect((await meta('支出')).layout).toEqual(renamed)
  expect((await meta('支出')).views).toMatchObject([{ kind: 'grid', config: { group: '花費', ...renamed } }])
  await ok('DELETE', url('tables', '支出', 'fields', '花費'))
  expect((await meta('支出')).layout).toEqual({ widths: {}, order: ['名稱'], totals: {} })
  expect((await meta('支出')).views[0]!.config.group).toBeUndefined()
})

test('兩層分組與收合：每一頁接起來不遺漏也不重複', async () => {
  await table('窗口')
  const [甲, 乙] = [await add('窗口', { 名稱: '同名' }), await add('窗口', { 名稱: '同名' })]
  await table('支出', { name: '類別', kind: 'select', options: ['餐飲', '交通'] }, { name: '窗口', kind: 'link', linkTable: '窗口' }, { name: '金額', kind: 'number' })
  const data = [['a', '餐飲', 甲.id, 1], ['b', '餐飲', 甲.id, 2], ['c', '餐飲', 乙.id, 6], ['d', '交通', null, 10], ['e', '交通', 甲.id, 20], ['f', null, 乙.id, 100]] as const
  for (const [名稱, 類別, 窗口, 金額] of data) await add('支出', { 名稱, 類別, 窗口, 金額: String(金額) })
  const q = { group: '類別', subgroup: '窗口', totals: { 金額: 'avg' } }
  const outline = (p: RowPage) => p.groups.map((g) => [...g.path, g.count, g.totals['金額'], g.open])

  const all = await query('支出', q)
  expect(names(all).join('')).toBe('abcedf')
  // 外層的平均不能用內層的平均推算；同名的窗口各自一組。
  expect(outline(all)).toEqual([
    ['餐飲', 3, '3', true], ['餐飲', 甲.id, 2, '1.5', true], ['餐飲', 乙.id, 1, '6', true],
    ['交通', 2, '15', true], ['交通', 甲.id, 1, '20', true], ['交通', null, 1, '10', true],
    [null, 1, '100', true], [null, 乙.id, 1, '100', true]])
  expect(all.groups[1]!.label).toBe('同名')

  // 只看合計：外層照樣展開，看得到每一層的數字，沒有任何一筆資料。
  const folded = await query('支出', { ...q, folded: true })
  expect(folded).toMatchObject({ rows: [], total: 6, items: 5, totals: { 金額: '23.17' } })
  expect(outline(folded).map((g) => g.slice(0, -2))).toEqual(outline(all).map((g) => g.slice(0, -2)))

  const cases = [{}, { subgroup: undefined }, { toggled: [['餐飲']] }, { toggled: [['交通', null], [null]] }, { toggled: [['餐飲', 甲.id], ['交通']] },
    { folded: true }, { folded: true, toggled: [['餐飲', 甲.id], ['交通']] }, { folded: true, subgroup: undefined, toggled: [[null]] }, { subgroup: undefined, toggled: [['餐飲'], ['交通'], [null]] }]
  for (const c of cases) {
    const whole = await query('支出', { ...q, ...c })
    const closed = whole.groups.filter((g) => !g.open).length
    expect(whole.items).toBe(whole.rows.length + closed)
    for (const limit of [1, 2, 4]) {
      const pages: RowPage[] = []
      for (let offset = 0; offset < whole.items; offset += limit) pages.push(await query('支出', { ...q, ...c, limit, offset }))
      expect(pages.flatMap(names)).toEqual(names(whole))
      expect(pages.flatMap((p) => p.groups.filter((g) => !g.open))).toEqual(whole.groups.filter((g) => !g.open))
      let seen = 0
      for (const p of pages) {
        expect(p.rows.length + p.groups.filter((g) => !g.open).length).toBeLessThanOrEqual(limit)
        if (p.rows.length) expect(p.first).toBe(seen)
        seen += p.rows.length
        // 每一筆的每一層標題都在同一頁。
        for (const r of p.rows) for (let n = 1; n <= r.group!.length; n++) expect(p.groups).toContainEqual(expect.objectContaining({ path: r.group!.slice(0, n), open: true }))
      }
    }
  }
  expect((await query('支出', { ...q, offset: 100 })).rows).toEqual([])

  // 外層的欄位刪掉後，由內層接手。
  await ok('POST', url('tables', '支出', 'views'), { name: 'v', config: { match: 'all', filters: [], sorts: [], hidden: [], group: '類別', subgroup: '窗口', folded: true } })
  await ok('PATCH', url('tables', '支出', 'fields', '窗口'), { name: '對象' })
  await ok('DELETE', url('tables', '支出', 'fields', '類別'))
  expect((await meta('支出')).views[0]!.config).toMatchObject({ group: '對象', folded: true })
  expect((await meta('支出')).views[0]!.config.subgroup).toBeUndefined()
})

test('複選可以篩選、改選項名稱、復原、匯入與轉換', async () => {
  await table('人員', { name: '專長', kind: 'multi', options: ['設計', '業務', '會計'] }, { name: '證照', kind: 'text' })
  const a = await add('人員', { 名稱: 'a', 專長: '設計\n會計', 證照: '甲級、乙級' })
  const b = await add('人員', { 名稱: 'b', 專長: '業務' })
  await add('人員', { 名稱: 'c' })
  expect((await pool.query(`select "專長" from ${SCHEMA}."人員" order by id`)).rows.map((r) => r.專長)).toEqual([['設計', '會計'], ['業務'], null])
  expect((await send('POST', url('tables', '人員', 'rows'), { values: { 專長: '設計\n沒有' } })).body.error).toContain('「沒有」')

  const find = async (op: string, value?: string) => names(await query('人員', { filters: [{ field: '專長', op, value }] }))
  expect(await find('contains', '會計')).toEqual(['a'])
  expect(await find('notContains', '會計')).toEqual(['b', 'c'])
  expect(await find('empty')).toEqual(['c'])
  expect(await find('notEmpty')).toEqual(['a', 'b'])
  expect(names(await query('人員', { search: '設計、會計' }))).toEqual(['a'])
  expect((await query('人員', { totals: { 專長: 'empty' } })).totals).toEqual({ 專長: '1' })

  // 選項改名後，資料、刪除後的復原與篩選都跟著。
  await ok('PATCH', url('tables', '人員', 'fields', '專長'), { options: [{ name: '美術', was: '設計' }, { name: '業務', was: '業務' }, { name: '會計', was: '會計' }] })
  const { undo } = await change('人員', { update: [{ id: b.id!, values: { 專長: null } }] })
  await change('人員', undo!)
  const trash = await remove('人員', a.id!)
  await change('人員', { restore: [trash] })
  expect((await query('人員')).rows.map((r) => r.values['專長'])).toEqual(['美術\n會計', '業務', null])

  const pasted = await ok('POST', url('tables', '人員', 'paste'), { fields: ['專長'], ids: [], rows: [['會計, 業務'], ['美術、沒有']], timeZone: 'Asia/Taipei' })
  expect([pasted.rejected, pasted.rows[0].values['專長']]).toEqual([1, '會計\n業務'])
  await ok('POST', '/api/databases/' + db + '/import', { name: '匯入', fields: ['標籤'], kinds: ['multi'], rows: [['x、y'], ['y;z'], ['']], check: false, acceptLoss: 0, timeZone: 'Asia/Taipei' })
  expect((await query('匯入')).rows.map((r) => r.values['標籤'])).toEqual(['x\ny', 'y\nz', null])
  expect((await meta('匯入')).fields.find((f) => f.name === '標籤')!.options).toEqual(['x', 'y', 'z'])

  const convert = (field: string, kind: string) => ok('PATCH', url('tables', '人員', 'fields', field), { kind })
  await convert('證照', 'multi')
  expect((await meta('人員')).fields.find((f) => f.name === '證照')).toMatchObject({ kind: 'multi', options: ['乙級', '甲級'] })
  await convert('專長', 'text')
  expect((await query('人員', { filters: [{ field: '名稱', op: 'is', value: 'a' }] })).rows[0]!.values).toMatchObject({ 專長: '美術、會計', 證照: '甲級\n乙級' })
  expect((await ok('GET', url('tables', '人員', 'fields', '證照', 'conversion') + '?to=number')).failing).toBe(1)
})

test('修改紀錄用讀取者的權限過濾，內容加密保存', async () => {
  await table('組', { name: '備註', kind: 'text' })
  const [x, y] = [await add('組', { 名稱: 'X' }), await add('組', { 名稱: 'Y' })]
  await table('t', { name: '薪資', kind: 'number' }, { name: '組', kind: 'link', linkTable: '組' }, { name: '標籤', kind: 'multi', options: ['p', 'q'] })
  const row = await add('t', { 名稱: 'a', 薪資: '100', 組: x.id })
  const history = (cookie?: string) => ok('GET', url('tables', 't', 'rows', row.id!, 'history'), undefined, cookie)

  await change('t', { update: [{ id: row.id!, values: { 薪資: '100.0', 組: y.id } }] })
  await change('t', { update: [{ id: row.id!, values: { 名稱: 'b' } }] })
  // 沒有真的改變內容，不留紀錄；失敗的也不留。
  await change('t', { update: [{ id: row.id!, values: { 名稱: 'b' } }] })
  expect((await send('POST', url('tables', 't', 'changes'), { update: [{ id: row.id, values: { 名稱: 'c' } }, { id: '999', values: { 名稱: 'c' } }] })).status).toBe(404)
  await ok('POST', url('tables', 't', 'paste'), { fields: ['標籤'], ids: [row.id], rows: [['p、q']], timeZone: 'Asia/Taipei' })
  const trash = await remove('t', row.id!)
  await change('t', { restore: [trash] })
  await ok('PATCH', url('tables', 't', 'fields', '名稱'), { name: '姓名' })

  const all = await history()
  expect(all.map((e: { action: string; by: string }) => [e.by, e.action])).toEqual(
    ['restore', 'delete', 'update', 'update', 'update', 'insert'].map((a) => ['owner@example.com', a]))
  expect(all[2].changes).toMatchObject([{ field: '標籤', before: null, after: 'p\nq' }])
  expect(all[3].changes).toMatchObject([{ field: '姓名', before: 'a', after: 'b' }])
  expect(all[4].changes).toEqual([
    { field: '薪資', before: '100', after: '100.0', labels: {} },
    { field: '組', before: x.id, after: y.id, labels: { [x.id!]: 'X', [y.id!]: 'Y' } },
  ])
  const { rows } = await pool.query('select payload from tabloom.history')
  expect(rows.some((r) => r.payload.includes('100.0'))).toBe(false)

  // 看不到薪資與「組」的人，紀錄裡也沒有。
  const role = 'tabloom_test_reader'
  await pool.query(`do $$ begin create role ${role} login password 'reader-pw'; exception when duplicate_object then null; end $$`)
  await pool.query(`grant usage on schema ${SCHEMA} to ${role}; grant select (id, "姓名") on ${SCHEMA}.t to ${role}`)
  const reader = await signUp('history@example.com')
  await ok('POST', url('members'), { email: 'history@example.com' })
  await ok('PUT', url('credentials'), { username: role, password: 'reader-pw' }, reader)
  const seen = await history(reader)
  expect(seen.map((e: { action: string }) => e.action)).toEqual(['restore', 'delete', 'update', 'insert'])
  expect(JSON.stringify(seen.map((e: { changes: unknown }) => e.changes))).not.toContain('100')
  await pool.query(`revoke all on ${SCHEMA}.t from ${role}; revoke all (id, "姓名") on ${SCHEMA}.t from ${role}; revoke all on schema ${SCHEMA} from ${role}; drop role ${role}`)

  // 主鍵改了，紀錄跟著走。
  await pool.query(`create table ${SCHEMA}.codes (code text primary key, note text)`)
  await add('codes', { code: 'a', note: '1' })
  await change('codes', { update: [{ id: 'a', values: { code: 'b' } }] })
  expect(await ok('GET', url('tables', 'codes', 'rows', 'b', 'history'))).toHaveLength(2)
})

test('加入資料庫前先測試連線，錯誤訊息說明原因', async () => {
  const attempt = async (change: object) => (await send('POST', '/api/databases', { ...target, ...change })).body.error
  expect(await attempt({ password: 'wrong' })).toContain('拒絕登入')
  expect(await attempt({ port: 1 })).toContain('連不上資料庫主機')
  expect(await attempt({ schema: 'nope' })).toContain('schema')
  expect(await attempt({ database: 'nope' })).toContain('沒有這個名稱的資料庫')
  expect(await ok('GET', '/api/databases')).toHaveLength(1)

  const limited = await start({ databaseHosts: ['.db.example.com'] })
  const res = await limited.app.inject({ method: 'POST', url: '/api/databases', payload: target, headers: { host: 'localhost:3000', cookie: owner } })
  expect(res.statusCode).toBe(403)
  await limited.app.close()
})

test('拒絕其他主機名稱與其他網站送來的請求', async () => {
  const request = (headers: Record<string, string>, method: 'GET' | 'POST' = 'GET') =>
    app.inject({ method, url: method === 'GET' ? '/api/databases' : '/api/logout', headers: { cookie: cookieOf({ token: 'none' }), ...headers } })
  expect((await request({ host: 'evil.example' })).statusCode).toBe(403)
  expect((await request({ host: 'localhost:3000', origin: 'https://evil.example' }, 'POST')).statusCode).toBe(403)
  expect((await request({ host: 'localhost:3000', origin: 'http://localhost:3000' }, 'POST')).statusCode).toBe(401)
})

const TZ = 'Asia/Taipei'
const exportCsv = async (name: string, fields: string[], q: object = {}) => {
  const { limit: _, offset: __, ...rest } = { ...all, ...q }
  return app.inject({ method: 'POST', url: url('tables', name, 'export'), payload: { ...rest, fields, timeZone: TZ }, headers: { host: 'localhost:3000', cookie: owner } })
}

test('匯出依照篩選、排序與欄位，日期時間用使用者的時區', async () => {
  await table('客戶')
  await table('t', { name: '金額', kind: 'number' }, { name: '時間', kind: 'datetime' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '完成', kind: 'checkbox' })
  const c = await add('客戶', { 名稱: '甲,公司' })
  await add('t', { 名稱: '=1+1', 金額: '1200.50', 時間: '2026-12-28T03:00:00Z', 客戶: c.id, 完成: true })
  await add('t', { 名稱: 'B', 金額: 5 })
  const res = await exportCsv('t', ['名稱', '金額', '時間', '客戶', '完成'], { sorts: [{ field: '金額', desc: true }] })
  expect(res.statusCode).toBe(200)
  expect(res.body).toBe(`\uFEFF名稱,金額,時間,客戶,完成\r\n'=1+1,1200.50,2026-12-28 11:00:00,"甲,公司",TRUE\r\nB,5,,,\r\n`)
  expect((await exportCsv('t', ['名稱'], { search: 'B' })).body).toBe('\uFEFF名稱\r\nB\r\n')
  expect((await exportCsv('t', ['名稱'], { filters: [{ field: '金額', op: 'gt', value: 'x' }] })).statusCode).toBe(400)
})

test('匯出超過一批的資料時不會遺漏或重複', async () => {
  await table('t')
  await pool.query(`insert into ${SCHEMA}.t ("名稱") select i::text from generate_series(1, 2000) i`)
  const lines = (await exportCsv('t', ['名稱'])).body.trim().split('\r\n').slice(1)
  expect(lines).toEqual(Array.from({ length: 2000 }, (_, i) => String(i + 1)))
})

test('很多筆一起寫，結果和一筆一筆寫一樣', async () => {
  await table('t', { name: '金額', kind: 'number' }, { name: '日', kind: 'date' }, { name: '時間', kind: 'datetime' }, { name: '完成', kind: 'checkbox' },
    { name: '級別', kind: 'select', options: ['高', '低'] }, { name: '標籤', kind: 'multi', options: ['a', 'b'] })
  await pool.query(`alter table ${SCHEMA}.t add column "代碼" varchar(5), add column "定長" char(3), add column "價" numeric(6,2)`)
  const values = { 名稱: `it's "甲"`, 金額: '0.10', 日: '2026-02-03', 時間: '2026-02-03T04:05:06Z', 完成: true, 級別: '高', 標籤: 'a\nb', 代碼: 'ABCDE', 定長: 'xyz', 價: '1234.567' }
  const [one, two, three] = [await add('t', {}), await add('t', {}), await add('t', {})]
  const single = (await change('t', { update: [{ id: one.id!, values }] })).rows[0]!
  const { rows: both, undo } = await change('t', { update: [{ id: three.id!, values }, { id: two.id!, values }] })
  expect(both.map((r) => r.id)).toEqual([three.id, two.id])
  for (const r of both) expect({ ...r.values, id: 0 }).toEqual({ ...single.values, id: 0 })
  await change('t', undo!)
  expect((await query('t')).rows.slice(1).map((r) => r.values)).toEqual([two.values, three.values])

  // 太長時要說明，不能默默截短；全部都不改。
  const long = await send('POST', url('tables', 't', 'changes'), { update: [{ id: two.id, values: { 代碼: '1' } }, { id: three.id, values: { 代碼: '123456' } }] })
  expect([long.status, long.body.error]).toEqual([400, '文字太長，超過欄位上限。'])
  expect((await query('t')).rows[1]!.values['代碼']).toBeNull()

  // 編號依序往後移，一起寫會暫時重複，仍然要能完成；真的重複時擋下。
  await ok('POST', url('tables', 't', 'rules'), { kind: 'unique', fields: ['代碼'] })
  const codes = (...list: string[]) => ({ update: [one, two, three].map((r, i) => ({ id: r.id!, values: { 代碼: list[i]! } })).reverse() })
  await change('t', codes('1', '2', '3'))
  await change('t', codes('2', '3', '4'))
  expect((await query('t')).rows.map((r) => r.values['代碼'])).toEqual(['2', '3', '4'])
  expect((await send('POST', url('tables', 't', 'changes'), codes('7', '8', '8'))).status).toBe(409)

  const pasted = await ok('POST', url('tables', 't', 'paste'), { fields: ['名稱', '金額', '標籤'], ids: [], timeZone: TZ, rows: [['丙', '3', 'a'], ['甲', 'x', ''], ['乙', '2', 'a、b'], ['丁', '1', 'b']] })
  expect(pasted.rows.map((r: Row) => [r.values['名稱'], r.values['金額'], r.values['標籤']])).toEqual([['丙', '3', 'a'], ['甲', null, null], ['乙', '2', 'a\nb'], ['丁', '1', 'b']])
})

test('有人慢慢下載時，別人照樣能調整表格', async () => {
  await table('t')
  await pool.query(`insert into ${SCHEMA}.t ("名稱") select repeat(md5(i::text), 200) from generate_series(1, 5000) i`)
  const base = await app.listen({ port: 0, host: '127.0.0.1' })
  const { limit: _, offset: __, ...rest } = all
  const res = await new Promise<http.IncomingMessage>((done, fail) => {
    http.request(`${base}${url('tables', 't', 'export')}`, { method: 'POST', headers: { host: 'localhost:3000', cookie: owner, 'content-type': 'application/json' } }, done)
      .on('error', fail).end(JSON.stringify({ ...rest, fields: ['名稱'], timeZone: TZ }))
  })
  expect(res.statusCode).toBe(200)
  await ok('POST', url('tables', 't', 'fields'), { name: '備註', kind: 'text' })
  let size = 0
  for await (const chunk of res) size += chunk.length
  expect(size).toBeGreaterThan(5000 * 32 * 200)
})

test('表格一直有人在用時，調整結構很快就放棄，不會讓大家一起等', async () => {
  await table('t')
  const busy = await pool.connect()
  try {
    await busy.query(`begin; select from ${SCHEMA}.t`)
    const started = Date.now()
    const { status, body } = await send('POST', url('tables', 't', 'fields'), { name: '備註', kind: 'text' })
    expect([status, body.error]).toEqual([409, '有人正在大量修改或讀取這張表格，現在不能調整。請過一會兒再試。'])
    expect(Date.now() - started).toBeLessThan(5000)
  } finally {
    await busy.query('rollback')
    busy.release()
  }
  await ok('POST', url('tables', 't', 'fields'), { name: '備註', kind: 'text' })
})

test('匯入既有表格：先檢查，同意後才寫入', async () => {
  await table('客戶')
  await table('t', { name: '金額', kind: 'number' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '級別', kind: 'select', options: ['高'] }, { name: '時間', kind: 'datetime' })
  const c = await add('客戶', { 名稱: '甲' })
  await add('客戶', { 名稱: '重複' })
  await add('客戶', { 名稱: '重複' })
  const body = {
    fields: ['名稱', '金額', '客戶', '級別', '時間'], timeZone: TZ, check: true,
    rows: [['A', '1,200', '甲', '高', '2026-12-28 11:00'], ['B', '很多', '重複', '中', '']],
  }
  const checked = await ok('POST', url('tables', 't', 'import'), body)
  expect(checked).toMatchObject({ rows: 2, blanked: 3 })
  expect(checked.samples[0]).toEqual({ row: 2, field: '金額', value: '很多' })
  expect((await query('t')).total).toBe(0)
  expect((await send('POST', url('tables', 't', 'import'), { ...body, check: false })).status).toBe(409)
  expect((await query('t')).total).toBe(0)
  await ok('POST', url('tables', 't', 'import'), { ...body, check: false, acceptLoss: 3 })
  const page = await query('t')
  expect(page.rows[0]!.values).toMatchObject({ 名稱: 'A', 金額: '1200', 客戶: c.id, 級別: '高' })
  expect(new Date(page.rows[0]!.values['時間'] as string).toISOString()).toBe('2026-12-28T03:00:00.000Z')
  expect(page.rows[1]!.values).toMatchObject({ 名稱: 'B', 金額: null, 客戶: null, 級別: null })
})

test('匯入違反資料庫限制時，全部不寫入', async () => {
  await pool.query(`create table ${SCHEMA}.codes (code varchar(3) primary key, n int not null)`)
  const send2 = (rows: string[][]) => send('POST', url('tables', 'codes', 'import'), { fields: ['code', 'n'], rows, check: true, timeZone: TZ })
  expect((await send2([['a', '1'], ['a', '2']])).status).toBe(409)
  expect((await send2([['a', 'x']])).body.error).toContain('「n」是必填欄位')
  expect((await send2([['abcd', '1']])).status).toBe(400)
  expect((await query('codes')).total).toBe(0)
})

test('從 CSV 建立新表格；只檢查時不留下任何東西', async () => {
  const body = {
    name: '匯入', fields: ['品名', '數量', '類別'], kinds: ['text', 'number', 'select'], timeZone: TZ,
    rows: [['a', '1', 'X'], ['b', '2', 'Y'], ['c', '', 'X']],
  }
  expect(await ok('POST', url('import'), { ...body, check: true })).toEqual({ table: '匯入', rows: 3, blanked: 0, samples: [], undo: null })
  expect(await tables()).toEqual([])
  await ok('POST', url('import'), { ...body, check: false })
  expect((await meta('匯入')).fields.map((f) => [f.name, f.kind, f.options])).toEqual([
    ['id', 'number', undefined], ['品名', 'text', undefined], ['數量', 'number', undefined], ['類別', 'select', ['X', 'Y']],
  ])
  expect((await query('匯入')).rows.map((r) => r.values['品名'])).toEqual(['a', 'b', 'c'])
})

test('改成挑好幾筆之前刪除的資料，還原後連結與紀錄都還在', async () => {
  await table('專案')
  const [a, b, x] = [await add('專案', { 名稱: 'A' }), await add('專案', { 名稱: 'B' }), await add('專案', { 名稱: 'X' })]
  await table('工作', { name: '專案', kind: 'link', linkTable: '專案' }, { name: '前一項', kind: 'link', linkTable: '工作' })
  const t1 = await add('工作', { 名稱: 'T1', 專案: a.id })
  const [, t3] = [await add('工作', { 名稱: 'T2', 專案: b.id, 前一項: t1.id }), await add('工作', { 名稱: 'T3', 專案: b.id })]
  await change('工作', { update: [{ id: t1.id!, values: { 專案: b.id } }] })
  await change('工作', { update: [{ id: t1.id!, values: { 專案: a.id } }] })
  const task = await remove('工作', t1.id!)
  const project = await remove('專案', b.id!)
  await change('工作', { update: [{ id: t3.id!, values: { 專案: x.id } }] })
  for (const [name, to] of [['專案', '所屬專案'], ['前一項', '前一項']]) await ok('PATCH', url('tables', '工作', 'fields', name!), { name: to, kind: 'links' })

  await change('工作', { restore: [task] })
  await change('專案', { restore: [project] })
  const { rows } = await query('工作')
  expect(rows.map((r) => [r.labels['所屬專案'], r.labels['前一項']])).toEqual([['A', null], ['B', 'T1'], ['X', null]])
  const history = JSON.stringify(await ok('GET', url('tables', '工作', 'rows', t1.id!, 'history')))
  expect(history).toContain('所屬專案')
  // 之後再刪除、還原，用的是配對。
  await change('專案', { restore: [await remove('專案', b.id!)] })
  expect((await query('工作')).rows.map((r) => r.labels['所屬專案'])).toEqual(['A', 'B', 'X'])
})

test('刪除後可以復原，連結也一起恢復，改名與刪欄位都不影響', async () => {
  await table('客戶', { name: '額度', kind: 'number' }, { name: '備註', kind: 'text' })
  await table('訂單', { name: '客戶', kind: 'link', linkTable: '客戶' })
  const c = await add('客戶', { 名稱: '甲', 額度: '12345678901234567890.5', 備註: 'x' })
  const other = await add('客戶', { 名稱: '乙' })
  const [o1, o2] = [await add('訂單', { 名稱: 'O1', 客戶: c.id }), await add('訂單', { 名稱: 'O2', 客戶: c.id })]
  const trash = await remove('客戶', c.id!)
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: o2.id!, values: { 客戶: other.id } }] })
  await ok('PATCH', url('tables', '客戶', 'fields', '額度'), { name: '信用額度' })
  await ok('DELETE', url('tables', '客戶', 'fields', '備註'))
  await ok('PATCH', url('tables', '客戶'), { name: '顧客' })

  expect(await ok('GET', url('tables', '顧客', 'trash'))).toMatchObject([{ id: trash, label: '甲' }])
  const { rows } = await pool.query('select payload from tabloom.trash where id = $1', [trash])
  expect(rows[0].payload.includes('12345678901234567890')).toBe(false)

  // 別人看不到，也不能復原。
  const stranger = await signUp('stranger@example.com')
  await ok('POST', url('members'), { email: 'stranger@example.com' })
  await ok('PUT', url('credentials'), { username, password }, stranger)
  expect(await ok('GET', url('tables', '顧客', 'trash'), undefined, stranger)).toEqual([])
  expect((await send('POST', url('tables', '顧客', 'changes'), { restore: [trash] }, stranger)).status).toBe(404)

  await ok('POST', url('tables', '顧客', 'changes'), { restore: [trash] })
  const back = (await query('顧客')).rows.find((r) => r.id === c.id)!
  expect(back.values).toEqual({ id: c.id, 名稱: '甲', 信用額度: '12345678901234567890.5' })
  const orders = await query('訂單')
  expect(orders.rows.map((r) => [r.id, r.values['客戶']])).toEqual([[o1.id, c.id], [o2.id, other.id]])
  expect((await send('POST', url('tables', '顧客', 'changes'), { restore: [trash] })).status).toBe(404)
})

test('同事刪掉的資料，管理者也看得到、能救回，並記下是誰；其他同事不行', async () => {
  await table('設備')
  const [a, b] = [await add('設備', { 名稱: '筆電' }), await add('設備', { 名稱: '螢幕' })]
  const people: Record<string, string> = {}
  for (const [who, access] of [['gone', 'edit'], ['other', 'edit']] as const) {
    people[who] = await signUp(`${who}@example.com`)
    await ok('POST', url('members'), { email: `${who}@example.com`, access })
  }
  const trash = url('tables', '設備', 'trash')
  await ok('POST', url('tables', '設備', 'changes'), { remove: [a.id] }, people.gone)
  const [kept] = await ok('GET', trash) as { id: string; label: string; by?: string }[]
  expect(kept).toMatchObject({ label: '筆電', by: 'gone@example.com' })
  expect((await ok('GET', trash, undefined, people.gone))[0].by).toBeUndefined()
  // 能改的同事不是管理者。
  expect(await ok('GET', trash, undefined, people.other)).toEqual([])
  expect((await send('POST', url('tables', '設備', 'changes'), { restore: [kept!.id] }, people.other)).status).toBe(404)
  await ok('POST', url('tables', '設備', 'changes'), { restore: [kept!.id] })
  expect((await query('設備')).rows.map((r) => r.values['名稱']).sort()).toEqual(['筆電', '螢幕'].sort())
  expect(await ok('GET', trash, undefined, people.gone)).toEqual([])
  const history = await ok('GET', url('tables', '設備', 'rows', a.id!, 'history'))
  expect((Object.values(history).flat() as { action?: string; by?: string }[]).filter((h) => h.action === 'restore').map((h) => h.by)).toEqual(['owner@example.com'])
  // 管理者自己刪除的，同事看不到。
  await ok('POST', url('tables', '設備', 'changes'), { remove: [b.id] })
  expect(await ok('GET', trash, undefined, people.gone)).toEqual([])
})

test('這張表的負責人也能救回別人刪的，只限他每一筆、每一欄都看得到的表；換人負責後就不行', async () => {
  for (const name of ['設備', '機密']) await table(name)
  const keep = await signUp('keep@example.com'), gone = await signUp('gone@example.com')
  for (const who of ['keep', 'gone']) await ok('POST', url('members'), { email: `${who}@example.com`, access: 'edit' })
  const id = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'keep@example.com').userId
  const inCharge = (who: string) => ok('PUT', url('tables', '設備', 'check'), { every: 90, who })
  const drop = async (name: string, label: string) => { const row = await add(name, { 名稱: label }); await ok('POST', url('tables', name, 'changes'), { remove: [row.id] }, gone) }
  const trash = async () => ((await ok('GET', url('tables', '設備', 'trash'), undefined, keep)) as { id: string; label: string; by?: string }[])
  const restore = (trash: string) => send('POST', url('tables', '設備', 'changes'), { restore: [trash], whole: true }, keep)
  await inCharge('keep@example.com')
  await drop('設備', '筆電'); await drop('設備', '螢幕'); await drop('機密', '別張表')
  const [screen, laptop] = await trash()
  expect([screen, laptop]).toMatchObject([{ label: '螢幕', by: 'gone@example.com' }, { label: '筆電', by: 'gone@example.com' }])
  expect((await restore(laptop!.id)).status).toBe(200)
  // 沒有負責的那一張，什麼都看不到。
  expect(await ok('GET', url('tables', '機密', 'trash'), undefined, keep)).toEqual([])
  // 有看不到的幾筆或幾欄，就看不到別人刪的，也救不回。
  for (const config of [{ match: 'all', filters: [{ field: '名稱', op: 'is', value: '筆電' }] }, { match: 'all', filters: [], columns: { 名稱: 'mask' } }]) {
    const limited = await send('PUT', url('members', id, 'limits', '設備'), config)
    if (limited.status !== 200) throw new Error(JSON.stringify(limited.body))
    expect([await trash(), (await restore(screen!.id)).status]).toEqual([[], 404])
  }
  await ok('PUT', url('members', id, 'limits', '設備'), { match: 'all', filters: [] })
  await inCharge('owner@example.com')
  expect([await trash(), (await restore(screen!.id)).status]).toEqual([[], 404])
  await inCharge('keep@example.com')
  expect((await restore(screen!.id)).status).toBe(200)
  expect((await query('設備')).rows.map((r) => r.values['名稱']).sort()).toEqual(['筆電', '螢幕'].sort())
})

test('合併重複的：單筆、多筆與同一張表的連結都歸過去，不能重複的內容能接手，復原與重做都完整', async () => {
  await table('廠商', { name: '統編', kind: 'text' })
  await ok('POST', url('tables', '廠商', 'fields'), { name: '母公司', kind: 'link', linkTable: '廠商' })
  await ok('POST', url('tables', '廠商', 'rules'), { kind: 'unique', fields: ['統編'] })
  await table('採購', { name: '廠商', kind: 'link', linkTable: '廠商' }, { name: '比價', kind: 'links', linkTable: '廠商' })
  const [a, b, c] = [await add('廠商', { 名稱: '大同', 統編: '1' }), await add('廠商', { 名稱: '大同公司', 統編: '2' }), await add('廠商', { 名稱: '永昌', 統編: '3' })]
  await ok('POST', url('tables', '廠商', 'changes'), { update: [{ id: c.id, values: { 母公司: b.id } }] })
  await add('採購', { 名稱: 'P1', 廠商: a.id })
  await add('採購', { 名稱: 'P2', 廠商: b.id, 比價: [a, b, c].map((r) => r.id).join('\n') })
  const state = async () => [await query('廠商'), await query('採購')].map((p) => p.rows.map((r) => r.values))
  const before = await state()

  const { undo } = await ok<ChangeResult>('POST', url('tables', '廠商', 'merge'), { keep: a.id, remove: [b.id], values: { 名稱: '大同公司', 統編: '2' } })
  const after = await state()
  expect(after).toEqual([
    [{ id: a.id, 名稱: '大同公司', 統編: '2', 母公司: null }, { id: c.id, 名稱: '永昌', 統編: '3', 母公司: a.id }],
    [{ id: '1', 名稱: 'P1', 廠商: a.id, 比價: null }, { id: '2', 名稱: 'P2', 廠商: a.id, 比價: `${a.id}\n${c.id}` }],
  ])
  // 每一筆被改到的都留下紀錄，看得出是誰改的。
  expect((await ok<unknown[]>('GET', url('tables', '採購', 'rows', '2', 'history'))).length).toBeGreaterThan(1)
  const redo = await ok<ChangeResult>('POST', url('tables', '廠商', 'changes'), undo!)
  expect(await state()).toEqual(before)
  await ok('POST', url('tables', '廠商', 'changes'), redo.undo!)
  expect(await state()).toEqual(after)

  for (const body of [{ keep: a.id, remove: [a.id], values: {} }, { keep: a.id, remove: [], values: {} }, { keep: a.id, remove: ['999'], values: {} }]) expect((await send('POST', url('tables', '廠商', 'merge'), body)).status).toBeGreaterThanOrEqual(400)
  // 內容不合規則時，一筆都不會動。
  expect((await send('POST', url('tables', '廠商', 'merge'), { keep: a.id, remove: [c.id], values: { 統編: '3', 母公司: '999' } })).status).toBe(409)
  expect(await state()).toEqual(after)
})

test('連帶刪除的資料一起復原；刪除失敗不留下紀錄', async () => {
  await pool.query(`create table ${SCHEMA}.a (id int primary key, v text); create table ${SCHEMA}.b (id int primary key, a int references ${SCHEMA}.a on delete cascade);
    create table ${SCHEMA}.c (id int primary key, v text); create table ${SCHEMA}.d (id int primary key, c int references ${SCHEMA}.c);
    insert into ${SCHEMA}.a values (1, 'x'); insert into ${SCHEMA}.b values (1, 1); insert into ${SCHEMA}.c values (1, 'x'); insert into ${SCHEMA}.d values (1, 1)`)
  expect((await tables()).map((t) => [t.name, t.restorable])).toEqual([['a', true], ['b', true], ['c', true], ['d', true]])
  const { undo } = await change('a', { remove: ['1'] })
  expect((await pool.query(`select * from ${SCHEMA}.b`)).rows).toEqual([])
  await change('a', undo!)
  expect((await pool.query(`select * from ${SCHEMA}.b`)).rows).toEqual([{ id: 1, a: 1 }])
  expect((await send('POST', url('tables', 'c', 'changes'), { remove: ['1'] })).status).toBe(409)
  expect(await ok('GET', url('tables', 'c', 'trash'))).toEqual([])
})

test('修改可以復原與重做；後來被別人改過的不會蓋掉', async () => {
  await table('t', { name: '金額', kind: 'number' }, { name: '時間', kind: 'datetime' })
  const a = await add('t', { 名稱: 'A', 金額: '1.50', 時間: '2026-12-28T03:00:00Z' })
  const b = await add('t', { 名稱: 'B', 金額: 2 })
  const { undo } = await change('t', { update: [a, b].map((r) => ({ id: r.id!, values: { 金額: null, 時間: null } })) })
  await ok('POST', url('tables', 't', 'changes'), { update: [{ id: b.id!, values: { 金額: 9 } }] })
  const undone = await change('t', undo!)
  expect(undone.skipped).toBe(1)
  const page = await query('t')
  expect(page.rows.map((r) => r.values['金額'])).toEqual(['1.50', '9'])
  expect(page.rows[0]!.values).toEqual(a.values)
  await change('t', undone.undo!)
  expect((await query('t')).rows[0]!.values['金額']).toBeNull()
  // 其中一筆失敗就全部不改。
  expect((await send('POST', url('tables', 't', 'changes'), { update: [{ id: a.id, values: { 名稱: 'X' } }, { id: b.id, values: { 金額: 'x' } }] })).status).toBe(400)
  expect(names(await query('t'))).toEqual(['A', 'B'])
})

test('一次刪除多筆，互相連結的也能一起復原；其中一筆不存在就都不刪', async () => {
  await table('t')
  await ok('POST', url('tables', 't', 'fields'), { name: '上層', kind: 'link', linkTable: 't' })
  const a = await add('t', { 名稱: 'A' }), b = await add('t', { 名稱: 'B', 上層: a.id }), c = await add('t', { 名稱: 'C', 上層: a.id })
  await ok('POST', url('tables', 't', 'changes'), { update: [{ id: a.id!, values: { 上層: b.id } }] })
  const before = await query('t')
  expect((await send('POST', url('tables', 't', 'changes'), { remove: [a.id, '999'] })).status).toBe(404)
  expect(await ok('GET', url('tables', 't', 'trash'))).toEqual([])
  const { undo } = await change('t', { remove: [a.id!, b.id!] })
  expect((await query('t')).rows.map((r) => r.values)).toEqual([{ ...c.values, 上層: null }])
  const redo = (await change('t', undo!)).undo!
  expect(await query('t')).toEqual(before)
  expect(await ok('GET', url('tables', 't', 'trash'))).toEqual([])
  await change('t', redo)
  expect((await query('t')).total).toBe(1)
})

test('連到的資料也刪除了，仍然可以復原，只是連結變成空白', async () => {
  await table('客戶')
  await table('訂單', { name: '客戶', kind: 'link', linkTable: '客戶' })
  const c = await add('客戶', { 名稱: '甲' })
  const o = await add('訂單', { 名稱: 'O', 客戶: c.id })
  const trash = await remove('訂單', o.id!)
  await remove('客戶', c.id!)
  await change('訂單', { restore: [trash] })
  expect((await query('訂單')).rows[0]!.values).toMatchObject({ 名稱: 'O', 客戶: null })
})

test('貼上：覆蓋既有資料、多的新增，不符合類型的格子保留原樣', async () => {
  await table('客戶')
  await table('t', { name: '金額', kind: 'number' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '完成', kind: 'checkbox' })
  const c = await add('客戶', { 名稱: '甲' })
  const a = await add('t', { 名稱: 'A', 金額: 5 })
  const result = await ok('POST', url('tables', 't', 'paste'), {
    fields: ['名稱', '金額', '客戶', '完成'], ids: [a.id], timeZone: TZ, rows: [['A2', '很多', '甲', 'TRUE'], ['B', '1,200', '', 'FALSE'], ['', '', '', '']],
  })
  expect(result).toMatchObject({ rejected: 1, samples: [{ field: '金額', value: '很多' }] })
  expect((await query('t')).rows.map((r) => r.values)).toMatchObject([
    { 名稱: 'A2', 金額: '5', 客戶: c.id, 完成: true }, { 名稱: 'B', 金額: '1200', 客戶: null, 完成: false }])
  await change('t', result.undo)
  expect((await query('t')).rows.map((r) => r.values)).toEqual([a.values])
})

test('統計欄位只算今年的；一筆都沒有是 0；日期欄位改名、刪除都跟著', async () => {
  await table('廠商')
  await table('採購', { name: '廠商', kind: 'link', linkTable: '廠商' }, { name: '日期', kind: 'date' }, { name: '時間', kind: 'datetime' }, { name: '金額', kind: 'number' })
  const [a, b] = [await add('廠商', { 名稱: '甲' }), await add('廠商', { 名稱: '乙' })]
  const year = Number(new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(new Date()).slice(0, 4))
  await add('採購', { 廠商: a.id, 日期: `${year}-01-01`, 時間: `${year}-01-01T00:30:00+08:00`, 金額: 100 })
  await add('採購', { 廠商: a.id, 日期: `${year - 1}-12-31`, 時間: `${year - 1}-12-31T23:30:00+08:00`, 金額: 50 })
  const put = (name: string, during?: object, total = true) => send('PUT', url('tables', '廠商', 'rollups'), { name, rollup: { table: '採購', link: '廠商', ...(total && { total: { op: 'sum', field: '金額' } }), ...(during && { during }) } })
  for (const [name, during, total] of [['全部', undefined, true], ['今年', { field: '日期', value: '今年', timeZone: TZ }, true], ['去年筆數', { field: '時間', value: '去年', timeZone: 'Asia/Taipei' }, false]] as const) expect((await put(name, during, total)).body.error).toBeUndefined()
  expect((await put('壞', { field: '金額', value: '今年', timeZone: TZ })).body.error).toContain('不是日期')
  for (const bad of [{ value: '永遠', timeZone: TZ }, { value: '今年', timeZone: "x'; drop" }]) expect((await put('壞', { field: '日期', ...bad })).body.error).toContain('看不懂')
  const seen = async (sorts: object[] = []) => (await query('廠商', { sorts })).rows.map((r) => [r.values['名稱'], r.values['全部'], r.values['今年'], r.values['去年筆數']])
  expect(await seen()).toEqual([['甲', '150', '100', '1'], ['乙', '0', '0', '0']])
  expect((await seen([{ field: '今年', desc: false }]))[0]![0]).toBe('乙')
  expect(names(await query('廠商', { filters: [{ field: '今年', op: 'is', value: '0' }] }))).toEqual(['乙'])
  expect(b.id).toBeTruthy()
  await ok('PATCH', url('tables', '採購', 'fields', '日期'), { name: '採購日' })
  expect((await meta('廠商')).fields.find((f) => f.name === '今年')?.rollup?.during?.field).toBe('採購日')
  await ok('DELETE', url('tables', '採購', 'fields', '採購日'))
  expect((await meta('廠商')).fields.map((f) => f.name)).not.toContain('今年')
})

test('統計欄位只算某一種的；選項、欄位改名與刪除都跟著', async () => {
  await table('同仁')
  await table('證照', { name: '誰', kind: 'link', linkTable: '同仁' }, { name: '種類', kind: 'select', options: ['急救', "O'堆高"] }, { name: '期限', kind: 'date' }, { name: '正本', kind: 'checkbox' })
  const [a, b] = [await add('同仁', { 名稱: '甲' }), await add('同仁', { 名稱: '乙' })]
  await add('證照', { 誰: a.id, 種類: '急救', 期限: '2027-01-01', 正本: true })
  await add('證照', { 誰: a.id, 種類: "O'堆高", 期限: '2029-01-01' })
  await add('證照', { 誰: b.id, 種類: "O'堆高", 期限: '2028-01-01' })
  const put = (name: string, only: object, total?: object) => send('PUT', url('tables', '同仁', 'rollups'), { name, rollup: { table: '證照', link: '誰', only, ...(total && { total }) } })
  expect((await put('急救到期', { field: '種類', value: '急救' }, { op: 'max', field: '期限' })).body.error).toBeUndefined()
  expect((await put('堆高張數', { field: '種類', value: "O'堆高" })).body.error).toBeUndefined()
  expect((await put('正本張數', { field: '正本', value: 'true' })).body.error).toBeUndefined()
  expect((await put('壞', { field: '期限', value: '2027-01-01' })).body.error).toContain('不能用來只算其中一種')
  const seen = async (q: object = {}) => (await query('同仁', q)).rows.map((r) => ['名稱', '急救到期', '堆高張數', '正本張數'].map((n) => r.values[n]))
  expect(await seen()).toEqual([['甲', '2027-01-01', '1', '1'], ['乙', null, '1', '0']])
  expect(await seen({ filters: [{ field: '急救到期', op: 'empty' }] })).toEqual([['乙', null, '1', '0']])
  expect((await seen({ sorts: [{ field: '正本張數', desc: false }] }))[0]![0]).toBe('乙')
  await ok('PATCH', url('tables', '證照', 'fields', '種類'), { name: '證照別', options: [{ name: '急救人員', was: '急救' }, { name: "O'堆高", was: "O'堆高" }] })
  expect((await meta('同仁')).fields.find((f) => f.name === '急救到期')?.rollup?.only).toEqual({ field: '證照別', value: '急救人員' })
  expect((await seen())[0]).toEqual(['甲', '2027-01-01', '1', '1'])
  await ok('DELETE', url('tables', '證照', 'fields', '證照別'))
  expect((await meta('同仁')).fields.map((f) => f.name)).not.toContain('急救到期')
})

test('會讓合計出錯的數字與打錯的年份不收，並說明怎麼填；百分比貼上和打字一樣', async () => {
  await table('t', { name: '金額', kind: 'number' }, { name: '日', kind: 'date' })
  const a = await add('t', { 名稱: 'A', 金額: 5 })
  const put = (values: object) => send('POST', url('tables', 't', 'changes'), { update: [{ id: a.id, values }] })
  for (const value of ['NaN', 'Infinity', '很多']) expect((await put({ 金額: value })).body.error).toContain('「金額」要填數字，例如 1200')
  for (const value of ['20255/3/1', '99999-01-01', 'infinity']) expect((await put({ 日: value })).body.error).toContain('「日」要填日期，例如 2025/3/1')
  const pasted = await ok('POST', url('tables', 't', 'paste'), { fields: ['名稱', '金額', '日'], ids: [], timeZone: TZ, rows: [['B', 'NaN', '20255/3/1'], ['C', 'Infinity', '2025/3/1'], ['D', '50%', '']] })
  expect(pasted.rejected).toBe(2)
  expect((await query('t')).rows.map((r) => [r.values['金額'], r.values['日']])).toEqual([['5', null], [null, null], [null, '2025-03-01'], ['0.5', null]])
})

test('建立表格時一起建立欄位；有一個欄位不對就整張不建立', async () => {
  const fields = [{ name: '品名', kind: 'text' }, { name: '狀態', kind: 'select', options: ['在庫', '借出'] }]
  await ok('POST', url('tables'), { name: '設備', fields })
  expect((await meta('設備')).fields.map((f) => f.name)).toEqual(['id', '品名', '狀態'])
  expect((await meta('設備')).labelField).toBe('品名')
  expect((await send('POST', url('tables'), { name: '壞的', fields: [...fields, fields[0]] })).status).toBe(409)
  expect((await tables()).map((t) => t.name)).toEqual(['設備'])
})

test('看板：依欄位取資料，欄位改名或刪除後設定跟著更新', async () => {
  await table('t', { name: '狀態', kind: 'select', options: ['待處理', '完成'] }, { name: '金額', kind: 'number' })
  for (const [名稱, 狀態, 金額] of [['A', '待處理', 1], ['B', '完成', 2], ['C', null, 3], ['D', '待處理', 9]]) await add('t', { 名稱, 狀態, 金額 })
  const within = [{ field: '狀態', op: 'is', value: '待處理' }]
  // 使用者的「任一條件」不會讓別欄的資料混進來。
  const filters = [{ field: '金額', op: 'is', value: '1' }, { field: '金額', op: 'is', value: '2' }]
  expect(names(await query('t', { match: 'any', filters, within }))).toEqual(['A'])
  expect(names(await query('t', { within: [{ field: '狀態', op: 'empty' }] }))).toEqual(['C'])
  const config = { match: 'all', filters: [], sorts: [], hidden: [], by: '狀態' }
  expect(await ok('POST', url('tables', 't', 'views'), { kind: 'kanban', name: '看板', config })).toMatchObject({ kind: 'kanban', config })
  await ok('PATCH', url('tables', 't', 'fields', '狀態'), { name: '進度' })
  expect((await meta('t')).views[0]).toMatchObject({ kind: 'kanban', config: { by: '進度' } })
  await ok('DELETE', url('tables', 't', 'fields', '進度'))
  expect((await meta('t')).views[0]!.config.by).toBeUndefined()
})

test('日曆：依日期範圍取資料，邊界不重複也不遺漏', async () => {
  await table('t', { name: '日期', kind: 'date' }, { name: '時間', kind: 'datetime' })
  const days = [['A', '2026-11-30', '2026-11-30T15:59:59Z'], ['B', '2026-12-01', '2026-11-30T16:00:00Z'], ['C', '2026-12-31', '2026-12-31T15:59:59Z'], ['D', '2027-01-01', '2026-12-31T16:00:00Z'], ['E', null, null]]
  for (const [名稱, 日期, 時間] of days) await add('t', { 名稱, 日期, 時間 })
  const between = (field: string, from: string, to: string) => ({ within: [{ field, op: 'gte', value: from }, { field, op: 'lt', value: to }] })
  expect(names(await query('t', between('日期', '2026-12-01', '2027-01-01')))).toEqual(['B', 'C'])
  // 台北時間的十二月。
  expect(names(await query('t', between('時間', '2026-11-30T16:00:00.000Z', '2026-12-31T16:00:00.000Z')))).toEqual(['B', 'C'])
  const config = { match: 'all', filters: [], sorts: [], hidden: [], by: '日期' }
  expect(await ok('POST', url('tables', 't', 'views'), { kind: 'calendar', name: '日曆', config })).toMatchObject({ kind: 'calendar', config })
})

test('表單：欄位改名或刪除後，要問的問題跟著更新', async () => {
  await table('t', { name: '分機', kind: 'text' }, { name: '部門', kind: 'text' })
  const config = { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '請填寫', fields: ['名稱', '分機', '部門'], required: ['名稱', '分機'] } }
  expect(await ok('POST', url('tables', 't', 'views'), { kind: 'form', name: '登記', config })).toMatchObject({ kind: 'form', config })
  await ok('PATCH', url('tables', 't', 'fields', '分機'), { name: '電話' })
  await ok('DELETE', url('tables', 't', 'fields', '部門'))
  expect((await meta('t')).views[0]!.config.form).toEqual({ intro: '請填寫', fields: ['名稱', '電話'], required: ['名稱', '電話'] })
  expect((await send('POST', url('tables', 't', 'views'), { kind: 'form', name: '壞的', config: { ...config, form: { intro: '' } } })).status).toBe(400)
})

test('人員欄位只能挑成員；提醒依每個人與他的今天計算', async () => {
  const helper = await signUp('helper@example.com')
  await ok('POST', url('members'), { email: 'helper@example.com' })
  await ok('PUT', url('credentials'), { username, password }, helper)
  await table('t', { name: '期限', kind: 'date' }, { name: '時間', kind: 'datetime' }, { name: '負責人', kind: 'person' }, { name: '完成', kind: 'checkbox' })
  expect((await meta('t')).fields.find((f) => f.name === '負責人')!.options).toEqual(expect.arrayContaining(['helper@example.com', 'owner@example.com']))
  for (const [名稱, 期限, 時間, 負責人] of [
    ['過期', '2026-12-01', null, 'owner@example.com'], ['邊界內', '2027-01-04', '2027-01-04T15:59:59Z', 'helper@example.com'],
    ['邊界外', '2027-01-05', '2027-01-04T16:00:00Z', 'owner@example.com'], ['沒填', null, null, null],
  ]) await add('t', { 名稱, 期限, 時間, 負責人 })
  expect((await send('POST', url('tables', 't', 'rows'), { values: { 負責人: 'nobody@example.com' } })).status).toBe(400)
  const pasted = await ok('POST', url('tables', 't', 'paste'), { fields: ['負責人'], ids: [], timeZone: TZ, rows: [['Helper@example.com'], ['路人']] })
  expect(pasted).toMatchObject({ rejected: 1 })
  await change('t', pasted.undo)

  const clock = { today: '2026-12-28', timeZone: 'Asia/Taipei' }
  const within = (field: string) => query('t', { filters: [{ field, op: 'within', value: '7' }], clock })
  expect(names(await within('期限'))).toEqual(['過期', '邊界內'])
  expect(names(await within('時間'))).toEqual(['邊界內'])
  expect((await send('POST', url('tables', 't', 'query'), { ...all, filters: [{ field: '期限', op: 'within', value: '很多' }] })).status).toBe(400)
  expect((await send('POST', url('reminders'), { ...clock, timeZone: '火星' })).status).toBe(400)

  const filters = [{ field: '期限', op: 'within', value: '7' }, { field: '負責人', op: 'isMe' }, { field: '完成', op: 'isFalse' }]
  const config = { match: 'all', filters, sorts: [], hidden: [], remind: true }
  await ok('POST', url('tables', 't', 'views'), { name: '快到期', config })
  await ok('POST', url('tables', 't', 'views'), { name: '沒有負責人', config: { ...config, filters: [{ field: '負責人', op: 'empty' }] } })
  const counts = async (cookie?: string, day = clock) => (await ok('POST', url('reminders'), day, cookie)).map((r: { count: number }) => r.count)
  expect(await counts()).toEqual([1, 1])
  expect(await counts(undefined, { ...clock, today: '2026-12-29' })).toEqual([2, 1])
  expect(await counts(helper)).toEqual([1, 1])

  // 欄位改名後照常提醒；條件少了一個就停止，不會突然多出不相干的資料。
  await ok('PATCH', url('tables', 't', 'fields', '負責人'), { name: '承辦' })
  expect(await counts()).toEqual([1, 1])
  await ok('DELETE', url('tables', 't', 'fields', '完成'))
  expect(await counts()).toEqual([1])
  // 換成文字後內容還在。
  await ok('PATCH', url('tables', 't', 'fields', '承辦'), { kind: 'text', acceptLoss: 0 })
  expect((await query('t')).rows[0]!.values['承辦']).toBe('owner@example.com')
})

test('搜尋與「包含」不分大小寫、全形半形，連結與帶出來的內容也一樣；空白的不算包含，也算不包含', async () => {
  await table('人', { name: '分機', kind: 'number' })
  const amy = await add('人', { 名稱: 'Amy 陳Ä', 分機: '305' })
  await table('t', { name: '保管人', kind: 'link', linkTable: '人' }, { name: '單價', kind: 'number' }, { name: '日期', kind: 'date' })
  await ok('PUT', url('tables', 't', 'fields', '保管人', 'lookups'), { fields: ['分機'] })
  await add('t', { 名稱: 'Ａb 100%', 保管人: amy.id, 單價: '1200.5', 日期: '2026-03-09' })
  await add('t', { 名稱: 'x' })
  for (const search of ['aMY', '陳ä', '陳', 'ａB', 'ab', 'AB　１００％', 'ＡＭＹ 陳ä', '0%', '305', '３０５', '１２００', '1200.5', '03-09']) expect([search, names(await query('t', { search }))]).toEqual([search, ['Ａb 100%']])
  for (const search of ['1200x', 'amy2', '\\', '_']) expect([search, names(await query('t', { search }))]).toEqual([search, []])
  const by = async (op: string, value: string) => names(await query('t', { filters: [{ field: '保管人', op, value }] }))
  expect([await by('contains', 'AMY'), await by('notContains', 'amy'), await by('is', 'Amy 陳Ä'), await by('isNot', 'Amy 陳Ä'), await by('notContains', 'z')])
    .toEqual([['Ａb 100%'], ['x'], ['Ａb 100%'], ['x'], ['Ａb 100%', 'x']])
})

test('搜尋：用空格隔開的每一段都要找到，不必在同一個欄位', async () => {
  await table('t', { name: '服務', kind: 'select', options: ['影印機維修', '清潔'] }, { name: '折扣', kind: 'text' })
  for (const [名稱, 服務, 折扣] of [['林經理', '影印機維修', '100%'], ['林小姐', '清潔', '50'], ['許先生', '影印機維修', null]]) await add('t', { 名稱, 服務, 折扣 })
  expect(names(await query('t', { search: ' 林　影印 ' }))).toEqual(['林經理'])
  expect(names(await query('t', { search: '林' }))).toEqual(['林經理', '林小姐'])
  expect(names(await query('t', { search: '%' }))).toEqual(['林經理'])
  expect((await query('t', { search: '  ' })).total).toBe(3)
})

test('用新的檔案更新：找出同一筆，只改不一樣的格子，可以整批復原', async () => {
  await table('名冊', { name: '編號', kind: 'text' }, { name: '電話', kind: 'text' }, { name: '人數', kind: 'number' }, { name: '在職', kind: 'checkbox' }, { name: '標籤', kind: 'multi', options: ['甲', '乙'] })
  const rows = [['A01', '王', '111', '5', 'TRUE', '甲、乙'], ['A02', '李', '222', '6', 'FALSE', ''], ['A03', '張', '333', '7', '', '']]
  const fields = ['編號', '名稱', '電話', '人數', '在職', '標籤']
  const send2 = (body: object) => ok('POST', url('tables', '名冊', 'import'), { fields, rows, timeZone: TZ, check: false, ...body })
  const first = await send2({})
  expect(first).toMatchObject({ rows: 3, blanked: 0 })
  expect(first.existing).toBeUndefined()
  const before = (await query('名冊')).rows

  // 新版：A01 完全一樣（寫法不同），A02 換電話、人數打錯、名稱空白，A03 不在檔案裡，A04 是新的。
  const newer = [[' a01', '王', '111', '5.0', 'TRUE', '甲,乙'], ['A02', '', '999', '很多', '', ''], ['A04', '陳', '444', 'x', '', '']]
  expect(await send2({ rows: newer, check: true, acceptLoss: 0 })).toMatchObject({ existing: { field: '編號', count: 2 } })
  const preview = await send2({ rows: newer, match: '編號', check: true })
  expect(preview).toMatchObject({ rows: 3, blanked: 1, merge: { added: 1, updated: 1, same: 0 + 1, kept: 1, untouched: 1, untouchedNames: ['張'] }, undo: null })
  expect((await query('名冊')).rows).toEqual(before)
  // 逐筆說出哪裡不一樣；不要的那幾列可以跳過。
  expect(preview.merge.touched).toEqual([{ field: '電話', count: 1 }])
  expect(preview.merge.changes).toMatchObject([{ at: 1, fields: ['電話'], row: { values: { 電話: '222' } } }])
  expect(preview.merge.fresh).toEqual([2])
  expect(await send2({ rows: newer, match: '編號', skip: [1, 2] })).toMatchObject({ rows: 1, merge: { added: 0, updated: 0, same: 1 } })
  expect((await query('名冊')).rows).toEqual(before)
  const done = await send2({ rows: newer, match: '編號', acceptLoss: 1 })
  const after = (await query('名冊')).rows
  expect(after.slice(0, 1)).toEqual(before.slice(0, 1))
  expect(after[1]!.values).toEqual({ ...before[1]!.values, 電話: '999' })
  expect(after.map((r) => r.values['編號'])).toEqual(['A01', 'A02', 'A03', 'A04'])
  const [entry] = await ok('GET', url('tables', '名冊', 'rows', before[1]!.id!, 'history'))
  expect(entry).toMatchObject({ action: 'update', changes: [{ field: '電話', before: '222', after: '999' }] })
  await change('名冊', done.undo)
  expect((await query('名冊')).rows).toEqual(before)

  // 分不出是哪一筆時不猜。
  const bad = (body: object) => send('POST', url('tables', '名冊', 'import'), { fields, rows: newer, timeZone: TZ, check: true, match: '編號', ...body })
  expect((await bad({ rows: [newer[1]!, ['a02 ', '', '', '', '', '']] })).body.error).toMatch(/檔案裡有 1 個「編號」各出現好幾次.*\n「A02」：第 1、2 筆$/s)
  await add('名冊', { 編號: 'A02' })
  expect((await bad({})).body.error).toMatch(/表格裡有 1 個「編號」各有好幾筆.*\n「A02」：表格裡有 2 筆$/s)
  expect((await bad({ match: '在職' })).status).toBe(400)
  expect((await bad({ match: '不存在' })).status).toBe(400)

  // 已經設定不能重複時，仍然先提醒可以更新，而不是只說重複。
  await change('名冊', { remove: [(await query('名冊')).rows.at(-1)!.id!] })
  await ok('POST', url('tables', '名冊', 'rules'), { kind: 'unique', fields: ['名稱'] })
  const byName = { fields: ['名稱', '電話'], rows: [['王', '777'], ['李', '222']] }
  expect(await send2({ ...byName, check: true })).toMatchObject({ existing: { field: '名稱', count: 2 } })
  expect(await send2({ ...byName, check: true, match: '名稱' })).toMatchObject({ merge: { updated: 1, same: 1 } })
})

test('更新時編號一樣、內容卻不像同一筆的，另外列出來；只有幾筆重複也提醒', async () => {
  await table('同仁名冊', { name: '工號', kind: 'text' }, { name: '電話', kind: 'text' })
  for (const [工號, 名稱, 電話] of [['001', '王小明', '111'], ['002', '李大華', '222'], ['003', '張美玲', '333'], ['0044', '陳家豪', '444']]) await add('同仁名冊', { 工號, 名稱, 電話 })
  const file = { fields: ['工號', '名稱', '電話'], rows: [['001', '王小明', '119'], ['002', '林志成', '555'], ['44', '陳家豪', '444'], ['008', '周', '8'], ['009', '吳', '9'], ['010', '鄭', '10'], ['003', '', '339']], timeZone: TZ, check: true }
  const say = (body: object) => ok('POST', url('tables', '同仁名冊', 'import'), { ...file, ...body })
  expect((await say({})).existing).toEqual({ field: '工號', count: 3 })
  const { merge } = await say({ match: '工號' })
  expect(merge.doubts).toEqual([{ at: 1, fields: ['名稱'] }])
  expect(merge.changes.map((c: { at: number }) => c.at)).toEqual([1, 0, 6])
  expect(merge.alike).toEqual([{ at: 2, name: '0044' }])
  expect(merge.fresh).toEqual([2, 3, 4, 5])
  // 本來就會一再出現的內容不算重複。
  await add('同仁名冊', { 工號: '001', 名稱: '王小明' })
  await add('同仁名冊', { 工號: '001', 名稱: '王小明' })
  expect((await say({})).existing).toBeUndefined()
})

test('一再出現的「分組」不拿來認是哪一筆：改用每筆都不同的欄位，沒有的話只說整筆一樣的有幾筆', async () => {
  await table('版本', { name: '料件', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '數量', kind: 'number' })
  const file = { fields: ['名稱', '料件', '日期', '數量'], timeZone: TZ, rows: Array.from({ length: 8 }, (_, i) => [i < 4 ? '甲組' : '乙組', `P${i}`, `2026/1/${i + 1}`, `${i}.0`]) }
  const say = async (body: object = {}) => ok('POST', url('tables', '版本', 'import'), { ...file, check: true, ...body })
  expect((await say()).existing).toBeUndefined()
  await say({ check: false })
  expect((await say()).existing).toEqual({ field: '料件', count: 8 })
  // 沒有一欄認得出來：同一份再匯入一次會變成兩份，還是要說。
  const rows = file.rows.map(([a, , c, d]) => [a, c, d]), fields = ['名稱', '日期', '數量']
  expect((await say({ fields, rows })).existing).toEqual({ count: 8 })
  expect((await say({ fields, rows: rows.map(([a, , d]) => [a, '2026/2/1', d]) })).existing).toBeUndefined()
})

test('名稱是一再出現的「分組」時，整筆都找得到才算已經在表裡：下一張工作表不是同一份', async () => {
  const rows = (from: number, date: string) => Array.from({ length: 12 }, (_, i) => [i < 6 ? '甲組' : '乙組', '一般', `V${from + i}`, `${date}/${i + 1}`, `${1000 + i}`])
  const head = ['名稱', '類型', '版本', '日期', '數量']
  await table('釋出', { name: '類型', kind: 'text' }, { name: '版本', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '數量', kind: 'number' })
  await ok('POST', url('tables', '釋出', 'import'), { fields: head, rows: rows(0, '2026/1'), timeZone: TZ, check: false })
  const known = async (cells: string[][], names = head) => (await ok('POST', `/api/databases/${db}/match`, { rows: [names, ...cells], headed: true })).tables.find((t: { table: string }) => t.table === '釋出').known
  expect(await known(rows(100, '2026/2'))).toBe(0)
  // 同一份換了欄位名稱，日期與數字的寫法不同，還是認得出來。
  expect(await known(rows(0, '2026/1').map((r) => r.with(4, Number(r[4]).toLocaleString('en-US'))), ['組別', '類型', '版本', '日期', '數量'])).toBe(12)
})

test('用 Email 對不到、表裡卻有同名的，先問是不是同一筆', async () => {
  await table('聯絡人', { name: 'Email', kind: 'text' }, { name: '電話', kind: 'text' })
  await add('聯絡人', { 名稱: '王小明', Email: 'ming@example.com', 電話: '0912-000-101' })
  await add('聯絡人', { 名稱: '李大華', Email: 'hua@example.com', 電話: '0912-000-102' })
  const { key, rows } = await ok('POST', url('tables', '聯絡人', 'compare'), { fields: ['名稱', 'Email', '電話'], rows: [['王小明', 'wang@example.org', ''], ['李大華', '', '0912-000-109'], ['林志成', 'lin@example.com', ''], ['李大華', 'hua@example.com', '']], timeZone: TZ })
  expect(key).toEqual(['Email'])
  expect(rows[0]).toMatchObject({ exact: false, named: true, matches: [{ values: { Email: 'ming@example.com' } }] })
  expect(rows[2]!.matches).toEqual([])
  // 已經用 Email 對到的那一筆，不再拿來問。
  expect(rows[1]!.matches).toEqual([])
  expect(rows[3]).toMatchObject({ exact: true })
})

const rule = (name: string, r: object) => send('POST', url('tables', name, 'rules'), r)
const checkRule = (name: string, r: object) => ok('POST', url('tables', name, 'rules', 'check'), r)

test('不能重複：先列出現有的重複，改好才能開啟，之後每種寫入都擋得住', async () => {
  await table('設備', { name: '編號', kind: 'text' }, { name: '部門', kind: 'select', options: ['A', 'B'] }, { name: '備註', kind: 'longtext' })
  const a = await add('設備', { 名稱: '筆電', 編號: 'A001' })
  const b = await add('設備', { 名稱: '投影機', 編號: ' a001 ' })
  for (const 編號 of ['', '  ', null]) await add('設備', { 名稱: '沒有編號', 編號 })
  const unique = { kind: 'unique', fields: ['編號'] }
  const before = await query('設備')
  const found = await checkRule('設備', unique)
  expect(found).toMatchObject({ total: 1, reversed: { total: 0 } })
  expect([found.groups[0].count, found.groups[0].rows.map((r: Row) => r.id)]).toEqual([2, [a.id, b.id]])
  expect((await rule('設備', unique)).status).toBe(409)
  expect(await query('設備')).toEqual(before)
  expect((await meta('設備')).rules).toEqual([])

  await change('設備', { update: [{ id: b.id!, values: { 編號: 'A002' } }] })
  expect((await checkRule('設備', unique)).total).toBe(0)
  expect((await rule('設備', unique)).status).toBe(200)
  expect((await meta('設備')).rules).toMatchObject([{ ...unique, own: true }])
  expect((await rule('設備', unique)).body.error).toContain('已經有一樣的規則')

  const taken = '「編號」不能重複，已經有一筆「筆電」。'
  expect((await send('POST', url('tables', '設備', 'rows'), { values: { 編號: 'a001 ' } })).body.error).toBe(taken)
  expect((await send('POST', url('tables', '設備', 'changes'), { update: [{ id: b.id, values: { 編號: 'A001' } }] })).body.error).toBe(taken)
  const pasted = { fields: ['編號'], ids: [], rows: [['A003'], ['A001']], timeZone: 'Asia/Taipei' }
  expect((await send('POST', url('tables', '設備', 'paste'), pasted)).body.error).toBe(taken)
  const file = (rows: string[][]) => send('POST', url('tables', '設備', 'import'), { fields: ['編號'], rows, check: false, timeZone: 'Asia/Taipei' })
  // 檔案裡全部的重複一次說完。
  expect((await file([['A001'], ['X1'], ['x1 '], ['Y'], ['A002'], ['Z'], [''], ['z'], [''], ['Z']])).body.error).toBe(
    '「編號」不能重複，請修改檔案。\n檔案裡有 2 個出現好幾次：\n「X1」：第 2、3 筆\n「Z」：第 6、8、10 筆')
  expect((await file([['A001'], ['Y'], ['A002']])).body.error).toBe(
    '「編號」不能重複，請修改檔案，或改成更新原有的資料。\n有 2 個已經在表格裡：\n「A001」：第 1 筆，表格裡是「筆電」\n「A002」：第 3 筆，表格裡是「投影機」')
  expect((await query('設備')).total).toBe(5)
  await add('設備', { 編號: '' })

  // 刪除後編號被別人用掉，就不能直接救回來。
  const trash = await remove('設備', a.id!)
  const again = await add('設備', { 名稱: '新筆電', 編號: 'A001' })
  expect((await send('POST', url('tables', '設備', 'changes'), { restore: [trash] })).body.error).toContain('「新筆電」')
  await remove('設備', again.id!)
  await change('設備', { restore: [trash] })

  // 幾個欄位合起來檢查；改名後規則還在，換類型前要先移除規則，刪欄位時規則一起消失。
  expect((await rule('設備', { kind: 'unique', fields: ['名稱', '部門'] })).status).toBe(200)
  await add('設備', { 名稱: '椅子', 部門: 'A' })
  await add('設備', { 名稱: '椅子', 部門: 'B' })
  await add('設備', { 名稱: '椅子' })
  expect((await send('POST', url('tables', '設備', 'rows'), { values: { 名稱: '椅子', 部門: 'A' } })).body.error).toBe('「名稱」、「部門」不能全部相同，已經有一筆「椅子」。')
  await ok('PATCH', url('tables', '設備', 'fields', '編號'), { name: '財產 "編號"' })
  expect((await meta('設備')).rules.map((r) => r.kind === 'unique' && r.fields)).toEqual([['財產 "編號"'], ['名稱', '部門']])
  expect((await send('PATCH', url('tables', '設備', 'fields', '財產 "編號"'), { kind: 'number' })).body.error).toContain('請先到「避免重複或撞期」移除')
  // 改一條規則：不符合的時候舊的還在擋，符合了才換掉。
  const pair = async () => (await meta('設備')).rules.find((r) => r.kind === 'unique' && r.fields.includes('名稱'))!
  const before2 = await pair()
  expect((await send('PUT', url('tables', '設備', 'rules', before2.name), { kind: 'unique', fields: ['名稱'] })).status).toBe(409)
  expect(await pair()).toEqual(before2)
  await ok('PUT', url('tables', '設備', 'rules', before2.name), { kind: 'unique', fields: ['名稱', '部門', '財產 "編號"'] })
  expect((await meta('設備')).rules.map((r) => r.kind === 'unique' && r.fields.length)).toEqual([1, 3])
  await ok('PUT', url('tables', '設備', 'rules', (await pair()).name), { kind: 'unique', fields: ['名稱', '部門'] })
  await ok('DELETE', url('tables', '設備', 'fields', '部門'))
  const [left, ...others] = (await meta('設備')).rules
  expect(others).toEqual([])
  await ok('DELETE', url('tables', '設備', 'rules', left!.name))
  await add('設備', { '財產 "編號"': 'A001' })
  expect((await rule('設備', { kind: 'unique', fields: ['備註'] })).status).toBe(400)
  expect((await rule('設備', { kind: 'unique', fields: ['id'] })).status).toBe(400)
})

test('時段不能重疊：前後可以緊接著，空白先不檢查，也列出現有的衝突', async () => {
  await table('會議室')
  const [大, 小] = [await add('會議室', { 名稱: '大' }), await add('會議室', { 名稱: '小' })]
  await table('預約', { name: '會議室', kind: 'link', linkTable: '會議室' }, { name: '開始 "時間', kind: 'datetime' }, { name: '結束, 時間', kind: 'datetime' }, { name: '日', kind: 'date' })
  const at = (h: string) => `2026-12-28T${h}:00+08:00`
  const book = (名稱: string, room: Row | null, s: string | null, e: string | null) => send('POST', url('tables', '預約', 'rows'),
    { values: { 名稱, 會議室: room?.id ?? null, '開始 "時間': s && at(s), '結束, 時間': e && at(e) } })
  const overlap = { kind: 'overlap', resource: '會議室', start: '開始 "時間', end: '結束, 時間' }
  await book('整天', 大, '09:00', '18:00')
  await book('短會', 大, '10:00', '10:30')
  const late = (await book('午會', 大, '12:00', '13:00')).body
  await book('別間', 小, '12:00', '13:00')
  const wrong = (await book('寫反了', 小, '15:00', '14:00')).body
  const before = await query('預約')
  const found = await checkRule('預約', overlap)
  expect(found).toMatchObject({ total: 2, reversed: { total: 1, rows: [{ id: wrong.id }] } })
  expect(found.groups.map((g: { rows: Row[] }) => g.rows.map((r) => r.values['名稱']))).toEqual([['整天', '短會'], ['整天', '午會']])
  expect((await rule('預約', overlap)).status).toBe(409)
  expect(await query('預約')).toEqual(before)

  // 別人還看得到剛刪掉的那筆「寫反了」時，資料庫不能建立規則，要說明原因。
  const reader = await pool.connect()
  try {
    await reader.query('begin isolation level repeatable read')
    await reader.query('select 1 from pg_class limit 1')
    await change('預約', { remove: [found.groups[0].rows[0].id, wrong.id] })
    expect(await rule('預約', overlap)).toMatchObject({ status: 409, body: { error: '剛才改掉的資料還有別人在讀取，請過幾分鐘再試一次。' } })
  } finally {
    await reader.query('rollback')
    reader.release()
  }
  // 資料庫自己的整理工作也可能短暫看著舊內容，所以會再試。
  await expect.poll(async () => (await rule('預約', overlap)).status, { timeout: 10_000 }).toBe(200)
  expect((await meta('預約')).rules).toMatchObject([{ ...overlap, own: true }])
  expect((await pool.query('select 1 from pg_extension where extname = $1', ['btree_gist'])).rowCount).toBe(0)

  const res = await app.inject({ method: 'POST', url: url('tables', '預約', 'rows'), headers: { host: 'localhost:3000', cookie: owner, 'x-time-zone': 'Asia/Taipei' },
    payload: { values: { 會議室: 大.id, '開始 "時間': at('12:30'), '結束, 時間': at('14:00') } } })
  expect(res.statusCode).toBe(409)
  expect(res.json().error).toBe('時段重疊：「大」從 2026/12/28 12:00 到 13:00 已經有人登記（午會）。')
  expect((await book('接著', 大, '13:00', '14:00')).status).toBe(200)
  expect((await book('小的', 小, '13:00', '14:00')).status).toBe(200)
  expect((await book('還沒填完', 大, '12:00', null)).status).toBe(200)
  expect((await book('沒選', null, '12:00', '13:00')).status).toBe(200)
  expect((await book('寫反了', 大, '20:00', '19:00')).body.error).toContain('「結束, 時間」不能早於「開始 "時間」')
  // 整筆移到別的時段。
  await change('預約', { update: [{ id: late.id, values: { '開始 "時間': at('20:00'), '結束, 時間': at('21:00') } }] })
  await ok('DELETE', url('tables', '預約', 'rules', (await meta('預約')).rules[0]!.name))
  expect((await book('可以了', 大, '13:00', '14:00')).status).toBe(200)

  for (const bad of [{ ...overlap, end: '日' }, { ...overlap, end: overlap.start }, { ...overlap, resource: '日' }, { ...overlap, start: '名稱' }]) {
    expect((await rule('預約', bad)).status).toBe(400)
  }
})

test('日期的時段包含結束那一天；文字、數字與 enum 都能當成借用的對象', async () => {
  await pool.query(`create type ${SCHEMA}.car as enum ('甲車', '乙車')`)
  for (const [kind, x, y] of [['text', 'A 車', 'B 車'], ['numeric', '1', '2'], ['integer', '1', '2'], [`${SCHEMA}.car`, '甲車', '乙車'], ['varchar(9)', 'x', 'y']] as const) {
    await pool.query(`drop table if exists ${SCHEMA}.loans; create table ${SCHEMA}.loans (id uuid primary key default gen_random_uuid(), what ${kind}, s date, e date)`)
    const loan = (what: string, s: string, e: string) => send('POST', url('tables', 'loans', 'rows'), { values: { what, s, e } })
    const overlap = { kind: 'overlap', resource: 'what', start: 's', end: 'e' }
    await loan(x, '2026-12-01', '2026-12-03')
    await loan(x, '2026-12-03', '2026-12-04')
    expect((await checkRule('loans', overlap)).total).toBe(1)
    await pool.query(`delete from ${SCHEMA}.loans where s = '2026-12-03'`)
    expect((await rule('loans', overlap)).status, kind).toBe(200)
    expect((await loan(x, '2026-12-03', '2026-12-05')).body.error).toContain(`時段重疊：「${x}」從 2026/12/01 到 2026/12/03 已經有人登記`)
    expect((await loan(y, '2026-12-03', '2026-12-05')).status).toBe(200)
    expect((await loan(x, '2026-12-04', '2026-12-05')).status).toBe(200)
  }
  // 整張表只有一個東西。
  await pool.query(`truncate ${SCHEMA}.loans`)
  expect((await rule('loans', { kind: 'overlap', resource: null, start: 's', end: 'e' })).status).toBe(200)
  await add('loans', { what: 'x', s: '2026-12-01', e: '2026-12-03' })
  expect((await send('POST', url('tables', 'loans', 'rows'), { values: { what: 'y', s: '2026-12-02', e: '2026-12-02' } })).status).toBe(409)
})

test('還沒填歸還日的也算使用中：不能再借出，還了當天就可以', async () => {
  for (const kind of ['date', 'datetime'] as const) {
    const name = `鑰匙${kind}`, at = (d: string | null) => d && (kind === 'date' ? d : `${d}T09:00:00+08:00`)
    await table(name, { name: '鑰匙', kind: 'text' }, { name: '借出 "日', kind }, { name: '歸還, 日', kind })
    const lend = (名稱: string, key: string | null, s: string | null, e: string | null) => send('POST', url('tables', name, 'rows'), { values: { 名稱, 鑰匙: key, '借出 "日': at(s), '歸還, 日': at(e) } })
    const open = { kind: 'overlap', resource: '鑰匙', start: '借出 "日', end: '歸還, 日', open: true }
    const first = (await lend('甲', '倉庫', '2026-12-01', null)).body
    await lend('乙', '倉庫', '2026-12-05', null)
    await lend('丙', '機房', '2026-12-01', '2026-12-05')
    await lend('丁', '機房', '2026-12-05', null)
    const found = await checkRule(name, open)
    expect(found).toMatchObject({ total: 1, reversed: { total: 0 } })
    expect(found.groups[0].rows.map((r: Row) => r.values['名稱'])).toEqual(['甲', '乙'])
    expect((await rule(name, open)).status).toBe(409)
    await change(name, { update: [{ id: first.id, values: { '歸還, 日': at('2026-12-05') } }] })
    expect((await rule(name, open)).status).toBe(200)
    expect((await meta(name)).rules).toMatchObject([{ ...open, own: true }])
    const again = await lend('戊', '機房', '2026-12-09', null)
    expect(again.status).toBe(409)
    expect(again.body.error).toMatch(/^「機房」2026\/12\/.* 登記的那一筆（丁）還沒填「歸還, 日」。先把它填好，才能再登記。$/)
    expect((await lend('己', '頂樓', '2026-12-09', null)).status).toBe(200)
    expect((await lend('庚', null, '2026-12-09', null)).status).toBe(200)
    // 另一種規則分得出來。
    const { open: _, ...closed } = open
    expect((await rule(name, open)).status).toBe(409)
    // 只差在這一點的直接換掉，不會有兩條。
    expect((await rule(name, closed)).status).toBe(200)
    expect((await meta(name)).rules).toHaveLength(1)
    expect((await meta(name)).rules[0]).not.toHaveProperty('open')
  }
})

test('資料庫原有的唯一限制也列出來，但不能在這裡移除；不是擁有者不能設定規則', async () => {
  await pool.query(`create table ${SCHEMA}.items (id serial primary key, code text unique, state text, n int);
    create unique index on ${SCHEMA}.items (n) where state = 'open'`)
  const { rules } = await meta('items')
  expect(rules).toEqual([{ kind: 'unique', fields: ['code'], own: false, name: 'items_code_key' }])
  await add('items', { code: 'a' })
  expect((await send('POST', url('tables', 'items', 'rows'), { values: { code: 'a' } })).body.error).toContain('「code」不能重複，已經有一筆「a」')
  expect((await send('DELETE', url('tables', 'items', 'rules', 'items_code_key'))).status).toBe(409)
  // 有附加條件的限制不列出來，免得說錯，但仍然有效。
  await add('items', { n: 1, state: 'open' })
  expect((await send('POST', url('tables', 'items', 'rows'), { values: { n: 1, state: 'open' } })).status).toBe(409)

  const { token } = await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  const amy = cookieOf(token ? await auth.acceptInvite(token, PASSWORD) : await auth.login('amy@example.com', PASSWORD, '::1'))
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'amy@example.com')
  // 她以前有過限制，不在的時候新增的表格先藏起來，由管理者開放。
  await ok('PUT', url('members', userId, 'limits', 'items'), { match: 'all', filters: [] })
  expect((await send('POST', url('tables', 'items', 'rules'), { kind: 'unique', fields: ['n'] }, amy)).status).toBe(403)
  await ok('DELETE', url('members', userId))
})

test('貼上前的比對：建議表格，分出新的、要改的、一樣的與很像的', async () => {
  await table('窗口', { name: '部門', kind: 'select', options: ['總務', '人資'] }, { name: '分機', kind: 'text' }, { name: '到職', kind: 'date' }, { name: '人數', kind: 'number' })
  await table('廠商', { name: '電話', kind: 'text' })
  await add('廠商', { 名稱: '海岸印刷', 電話: '02-5550-0142' })
  await add('窗口', { 名稱: '影印機維修', 部門: '總務', 分機: '10', 到職: '2026-01-05', 人數: '3' })
  await add('窗口', { 名稱: 'Visitor', 部門: '人資', 分機: '20' })

  const match = await ok('POST', url('match'), { rows: [['海岸印刷', '02-5550-0142'], ['遠山清潔', '02-5550-0163']] })
  expect(match).toMatchObject({ headed: false, tables: [{ table: '廠商', map: ['名稱', '電話'], known: 1 }, {}] })

  await table('零件', { name: '料號', kind: 'text' })
  await add('零件', { 名稱: '葉輪', 料號: 'P-100' })
  await add('零件', { 名稱: '軸封', 料號: 'P-101' })
  const coded = (rows: string[][]) => ok('POST', url('match'), { rows: [['單號', '用料', '領用數'], ...rows], headed: true }).then((r) => r.tables.find((t: { table: string }) => t.table === '零件').codes)
  expect(await coded([['L-1', 'p-100', '2'], ['L-2', 'P-101', '4'], ['L-3', 'P-999', '1']])).toEqual([{ at: 1, field: '料號', known: 2 }])
  expect(await coded([['L-1', '葉輪', '2']])).toEqual([])
  // 上層與下層都是料號；數量剛好和編號一樣的不算。
  expect(await coded([['P-100', 'P-101', '2']])).toMatchObject([{ at: 0 }, { at: 1 }])
  await add('零件', { 名稱: '螺絲', 料號: '2' })
  expect(await coded([['L-1', 'P-100', '2']])).toMatchObject([{ at: 1 }])

  const fields = ['名稱', '部門', '分機', '到職', '人數']
  const compare = (rows: string[][], key?: string[]) => ok('POST', url('tables', '窗口', 'compare'), { fields, rows, key, timeZone: 'Asia/Taipei' })
  const { key, rows } = await compare([
    ['影印機維修', '總務', '', '2026/1/5', '3'], [' visitor ', '人資', '21', '', ''], ['影印機報修', '總務', '10', '', ''], ['停車', '法務', '30', '明天', ''], ['停車', '', '31', '', ''],
  ])
  expect(key).toEqual(['名稱'])
  // 日期與數字換成和表格裡一樣的寫法，才看得出沒有不同。
  expect(rows[0]).toMatchObject({ exact: true, values: ['影印機維修', '總務', null, '2026-01-05', '3'], matches: [{ values: { 到職: '2026-01-05', 人數: '3' } }] })
  expect(rows[1]).toMatchObject({ exact: true, matches: [{ values: { 名稱: 'Visitor' } }] })
  expect(rows[2]).toMatchObject({ exact: false, matches: [{ values: { 名稱: '影印機維修' } }] })
  expect(rows[3]).toMatchObject({ matches: [], bad: [1, 3], repeats: null })
  expect(rows[4]).toMatchObject({ matches: [], repeats: 3 })
  expect((await compare([['影印機維修', '', '', '', '']], [])).rows[0].matches).toEqual([])
})

test('設定了不能重複的欄位時，用它判斷是同一筆', async () => {
  await table('設備', { name: '地點', kind: 'text' }, { name: '櫃號', kind: 'number' })
  await add('設備', { 名稱: '筆電', 地點: 'A', 櫃號: '1' })
  await ok('POST', url('tables', '設備', 'rules'), { kind: 'unique', fields: ['地點', '櫃號'] })
  const { key, rows } = await ok('POST', url('tables', '設備', 'compare'), { fields: ['名稱', '地點', '櫃號'], rows: [['相機', 'a', '1.0'], ['相機', 'a', '2'], ['相機', '', '1']], timeZone: 'UTC' })
  expect(key).toEqual(['地點', '櫃號'])
  expect(rows.map((r: { matches: Row[] }) => r.matches.length)).toEqual([1, 0, 0])
})

test('一次改好幾筆，其中一筆剛被刪掉：說有幾筆不在了，全部不改', async () => {
  await table('窗口二')
  const [a, b] = [await add('窗口二', { 名稱: '甲' }), await add('窗口二', { 名稱: '乙' })]
  const change = (body: object) => send('POST', url('tables', '窗口二', 'changes'), body)
  await change({ remove: [b.id] })
  const result = await change({ update: [a, b].map(({ id }) => ({ id, values: { 名稱: '丙' } })) })
  expect(result.status).toBe(404)
  expect(result.body.error).toContain('這 2 筆裡有 1 筆已經不存在')
  expect((await query('窗口二')).rows.map((r) => r.values['名稱'])).toEqual(['甲'])
})

test('比對後寫入：空白不清掉內容，剛被別人改過的跳過，可以整批復原', async () => {
  await table('窗口', { name: '分機', kind: 'text' })
  const a = await add('窗口', { 名稱: '甲', 分機: '1' })
  const b = await add('窗口', { 名稱: '乙', 分機: '2' })
  const result = await ok('POST', url('tables', '窗口', 'paste'), {
    fields: ['名稱', '分機'], ids: [a.id, b.id], expect: [{ 分機: '1' }, { 分機: '舊的' }], rows: [['', '9'], ['', '8'], ['丙', '3']], timeZone: 'UTC',
  })
  expect(result.skipped).toBe(1)
  const now = async () => (await query('窗口')).rows.map((r) => [r.values['名稱'], r.values['分機']])
  expect(await now()).toEqual([['甲', '9'], ['乙', '2'], ['丙', '3']])
  await change('窗口', result.undo)
  expect(await now()).toEqual([['甲', '1'], ['乙', '2']])
})

const orders = async () => {
  await table('訂單', { name: '客戶編號', kind: 'text' }, { name: '客戶名稱', kind: 'text' }, { name: '電話', kind: 'text' }, { name: '等級', kind: 'select', options: ['一般', '重要'] }, { name: '金額', kind: 'number' })
  const rows = [
    ['一', 'C01', '山海', '02-1', '重要', 10], ['二', 'C02', '日日', '02-2', '一般', 20], ['三', 'c01 ', '山海', null, '重要', 30],
    ['四', 'C01', '山海', '02-9', '重要', 40], ['五', 'C02', '日日', '02-2', '一般', 50], ['六', 'C01', '山海', '02-1', '重要', 60],
    ['七', null, null, '02-7', null, 70], ['八', null, null, null, null, 80],
  ] as const
  for (const [名稱, 客戶編號, 客戶名稱, 電話, 等級, 金額] of rows) await add('訂單', { 名稱, 客戶編號, 客戶名稱, 電話, 等級, 金額 })
}
const byCode = { by: '客戶編號', fields: ['客戶名稱', '電話', '等級'] }

test('拆成另一張表：自動找出重複的內容，先說明會消失什麼，拆開後畫面和之前一樣', async () => {
  await orders()
  await ok('POST', url('tables', '訂單', 'views'), { name: '山海的', config: { match: 'all', filters: [{ field: '客戶名稱', op: 'is', value: '山海' }, { field: '等級', op: 'is', value: '重要' }], sorts: [], hidden: [] } })
  await ok('POST', url('tables', '訂單', 'views'), { kind: 'form', name: '填單', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['名稱', '客戶編號', '電話', '金額'], required: ['客戶編號'] } } })
  // 兩個客戶裡有一個的電話不一致，不主動建議，但仍然可以選。
  expect(await ok('GET', url('splits'))).toEqual([{ table: '訂單', by: '客戶編號', fields: ['客戶名稱', '等級'], example: 'C01', count: 4 }])

  const preview = await ok('POST', url('tables', '訂單', 'split', 'preview'), byCode)
  expect(preview).toEqual({
    rows: 6, groups: 2, link: '客戶名稱', orphans: 1, lost: 2, filled: 1, merged: ['C01、c01'],
    differing: { 名稱: 2, 客戶名稱: 0, 電話: 1, 等級: 0, 金額: 2 },
    conflicts: [{ key: 'c01', by: 'C01', field: '電話', choices: [{ value: '02-1', count: 2, last: true }, { value: '02-9', count: 1 }] }],
    samples: [['C01', '山海', '02-1', '重要'], ['C02', '日日', '02-2', '一般']],
    keys: ['c01', 'c02'],
  })
  const before = await query('訂單')
  const split = (body: object) => send('POST', url('tables', '訂單', 'split'), { ...byCode, name: '客戶', ...body })
  expect((await split({})).body.error).toContain('2 處')
  expect((await tables()).map((t) => t.name)).toEqual(['訂單'])
  expect(await ok('POST', url('tables', '訂單', 'split'), { ...byCode, name: '客戶', acceptLoss: 2 })).toMatchObject({ name: '客戶' })

  const customers = await query('客戶')
  expect(customers.rows.map((r) => [r.values['客戶編號'], r.values['客戶名稱'], r.values['電話'], r.values['等級']])).toEqual([['C01', '山海', '02-1', '重要'], ['C02', '日日', '02-2', '一般']])
  const t = await meta('訂單')
  expect(Object.fromEntries(t.fields.map((f) => [f.name, `${f.kind}${f.lookup ? ' 帶出' : ''}`]))).toEqual({
    id: 'number', 名稱: 'text', 金額: 'number', 客戶名稱: 'link', 客戶編號: 'text 帶出', 電話: 'text 帶出', 等級: 'select 帶出' })
  expect(t.layout.order).toEqual(['id', '名稱', '客戶編號', '客戶名稱', '電話', '等級', '金額'])
  const after = await query('訂單')
  const shown = (p: RowPage) => p.rows.map((r) => [r.values['客戶編號'], r.labels['客戶名稱'] ?? r.values['客戶名稱'], r.values['電話'], r.values['等級'], r.values['金額']])
  expect(shown(before)[5]).toEqual(shown(after)[5])
  expect(shown(after)[2]).toEqual(['C01', '山海', '02-1', '重要', '30'])
  expect(shown(after)[6]).toEqual([null, null, null, null, '70'])

  // 檢視照樣能用，表單改成挑客戶。
  expect((await query('訂單', { filters: t.views[0]!.config.filters })).total).toBe(4)
  expect((await query('訂單', { filters: [{ field: '客戶名稱', op: 'isNot', value: '山海' }] })).total).toBe(4)
  expect(t.views[1]!.config.form).toEqual({ intro: '', fields: ['名稱', '客戶名稱', '金額'], required: ['客戶名稱'] })
  // 改一次，每一筆都跟著變；同一個客戶不會登記兩次。
  await change('客戶', { update: [{ id: customers.rows[0]!.id!, values: { 電話: '03-3' } }] })
  expect((await query('訂單', { search: '03-3' })).total).toBe(4)
  expect((await send('POST', url('tables', '客戶', 'rows'), { values: { 客戶編號: 'c02' } })).status).toBe(409)
  expect(await ok('GET', url('splits'))).toEqual([])
})

test('拆開時逐筆挑要留下的內容，整次復原後和原本一模一樣', async () => {
  await orders()
  await ok('POST', url('tables', '訂單', 'views'), { kind: 'form', name: '填單', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['名稱', '客戶編號', '電話', '金額'], required: ['客戶編號'] } } })
  await add('訂單', { 名稱: '九', 客戶編號: 'C02', 電話: '02-2', 等級: '重要' })
  const all = async () => (await pool.query(`select id, "名稱", "客戶編號", "客戶名稱", "電話", "等級", "金額" from ${SCHEMA}."訂單" order by id`)).rows
  const shape = async () => { const t = await meta('訂單'); return { fields: t.fields.map((f) => [f.name, f.kind, f.pgType, f.options, f.required]).toSorted(), form: t.views[0]!.config.form, order: t.layout.order ?? t.fields.map((f) => f.name) } }
  const [before, was] = [await all(), await shape()]
  const split = (keep: object[]) => send('POST', url('tables', '訂單', 'split'), { ...byCode, name: '客戶', acceptLoss: 9, keep })
  // 不是原本就有的選項、已經被改掉的、空白的都不行。
  expect((await split([{ key: 'c02', field: '等級', value: '別的' }])).body.error).toContain('重新看一次')
  expect((await split([{ key: 'c99', field: '電話', value: '1' }])).body.error).toContain('重新看一次')
  expect((await split([{ key: 'c01', field: '電話', value: ' ' }])).body.error).toContain('還沒打')
  const { body } = await split([{ key: 'c01', field: '電話', value: '02-1、02-9' }, { key: 'c02', field: '等級', value: '重要' }])
  const customers = (await query('客戶')).rows
  expect(customers.map((r) => [r.values['電話'], r.values['等級']])).toEqual([['02-1、02-9', '重要'], ['02-2', '重要']])

  // 拆開後改過的內容留著，其他的都回到原本。
  await change('客戶', { update: [{ id: customers[1]!.id!, values: { 電話: '03-3' } }] })
  const undo = () => send('POST', url('tables', '訂單', 'split', 'undo'), body.back)
  await add('客戶', { 客戶編號: 'C03' })
  expect((await undo()).body.error).toContain('加了別的內容')
  await change('客戶', { remove: [(await query('客戶')).rows.at(-1)!.id!] })
  expect((await undo()).status).toBe(200)
  expect(await all()).toEqual(before.map((r) => (r['電話'] === '02-2' ? { ...r, 電話: '03-3' } : r)))
  expect(await shape()).toEqual(was)
  expect((await tables()).map((t) => t.name)).toEqual(['訂單'])
  expect((await undo()).status).toBe(404)
})

test('拆開 enum、複選、日期與必填的欄位時，型別與必填都保留', async () => {
  await pool.query(`set search_path to ${SCHEMA}; create type level as enum ('低', '高');
    create table loans (id int primary key, room varchar(20) not null, level level, seats int, tags text[], opened date, note text);
    insert into loans values (1, 'A', '高', 5, '{x,y}', '2026-01-02', 'n1'), (2, 'A', '高', 5, null, '2026-01-02', 'n2'), (3, 'B', '低', 8, '{z}', null, 'n3'); reset search_path`)
  const table_ = async () => (await pool.query(`select a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull from pg_attribute a where attrelid = '${SCHEMA}.loans'::regclass and attnum > 0 and not attisdropped order by 1`)).rows
  const [first, was] = [await table_(), (await pool.query(`select * from ${SCHEMA}.loans order by id`)).rows]
  for (const by of ['room', 'level']) {
    const { back } = await ok('POST', url('tables', 'loans', 'split'), { by, fields: ['level', 'seats', 'opened', 'room'].filter((f) => f !== by), name: 'rooms', acceptLoss: 9 })
    await ok('POST', url('tables', 'loans', 'split', 'undo'), back)
    expect(await table_()).toEqual(first)
    expect((await pool.query(`select * from ${SCHEMA}.loans order by id`)).rows).toEqual(was)
  }
  await ok('POST', url('tables', 'loans', 'split'), { by: 'room', fields: ['level', 'seats', 'opened'], name: 'rooms' })
  const { rows } = await pool.query(`select column_name as c, data_type as t, is_nullable as n from information_schema.columns where table_schema = '${SCHEMA}' and table_name in ('rooms', 'loans') order by table_name, ordinal_position`)
  expect(rows.map((r) => `${r.c} ${r.t} ${r.n}`)).toEqual(['id integer NO', 'tags ARRAY YES', 'note text YES', 'room bigint NO', 'id bigint NO', 'room text YES', 'level USER-DEFINED YES', 'seats integer YES', 'opened date YES'])
  expect((await query('loans')).rows.map((r) => [r.labels['room'], r.values['level'], r.values['seats'], r.values['opened']])).toEqual([['A', '高', 5, '2026-01-02'], ['A', '高', 5, '2026-01-02'], ['B', '低', 8, null]])
  expect((await send('POST', url('tables', 'rooms', 'changes'), { remove: ['1'] })).status).toBe(409)
})

test('拆開後會壞掉或露出內容時先擋下，全部不動', async () => {
  await orders()
  const split = async (body: object = {}, cookie = owner) => (await send('POST', url('tables', '訂單', 'split'), { ...byCode, name: '客戶', acceptLoss: 9, ...body }, cookie)).body.error
  expect(await split({ by: '金額' })).toContain('不能用來拆')
  expect(await split({ fields: ['id'] })).toContain('不能搬')
  expect(await split({ name: '訂單' })).toContain('同名')

  const board = await ok('POST', url('tables', '訂單', 'views'), { kind: 'kanban', name: '看板', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '等級' } })
  expect(await split({ by: '等級', fields: [] })).toContain('「看板」')
  await ok('DELETE', url('views', board.id))
  await ok('PUT', url('tables', '訂單', 'formulas'), { name: '兩倍', formula: { first: '金額', steps: [{ op: '*', number: '2' }] } })
  expect(await split({ fields: ['金額'] })).toContain('「兩倍」')

  await table('出貨', { name: '訂單', kind: 'link', linkTable: '訂單' })
  await ok('PUT', url('tables', '出貨', 'fields', '訂單', 'lookups'), { fields: ['電話'] })
  expect(await split()).toContain('「出貨」')
  await ok('PUT', url('tables', '出貨', 'fields', '訂單', 'lookups'), { fields: [] })
  await pool.query(`alter table ${SCHEMA}."訂單" add constraint c check ("電話" <> 'x')`)
  expect(await split()).toContain('限制條件')
  await pool.query(`alter table ${SCHEMA}."訂單" drop constraint c`)

  const people: Record<string, { cookie: string; id: string }> = {}
  for (const [who, access] of [['sam', 'view'], ['sid', 'edit'], ['sue', 'edit']] as const) {
    const cookie = await signUp(`${who}@example.com`)
    await ok('POST', url('members'), { email: `${who}@example.com`, access })
    people[who] = { cookie, id: (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === `${who}@example.com`).userId }
  }
  const limit = (who: string, body: object) => ok('PUT', url('members', people[who]!.id, 'limits', '訂單'), { match: 'all', filters: [], ...body })
  await limit('sam', { filters: [{ field: '等級', op: 'is', value: '重要' }] })
  expect(await split()).toContain('sam@example.com')
  expect((await tables()).map((t) => t.name)).toEqual(['出貨', '訂單'])

  // 看不到訂單的人，也看不到從訂單拆出來的客戶。
  await limit('sam', { hidden: true })
  for (const who of ['sid', 'sue']) expect(await split({}, people[who]!.cookie)).toBeTruthy()
  expect(await split()).toBeUndefined()
  expect((await tables(people.sam!.cookie)).map((t) => t.name)).toEqual(['出貨'])
  expect((await tables(people.sid!.cookie)).map((t) => [t.name, t.can.update])).toEqual([['出貨', true], ['客戶', true], ['訂單', true]])
  const { members } = await ok('GET', url('members'))
  expect(members.find((m: { userId: string }) => m.userId === people.sam!.id).limits).toMatchObject([{ table: '客戶', hidden: true, active: true }, { table: '訂單', hidden: true, active: true }])

  // 能改的同事可以拆自己的表，也負責管理拆出來的那一張。
  const sue = people.sue!.cookie
  await ok('POST', url('tables'), { name: '借用', fields: [{ name: '設備', kind: 'text' }, { name: '地點', kind: 'text' }] }, sue)
  for (const 設備 of ['相機', '相機', '投影機']) await ok('POST', url('tables', '借用', 'rows'), { values: { 設備, 地點: '三樓' } }, sue)
  await ok('POST', url('tables', '借用', 'split'), { by: '設備', fields: ['地點'], name: '設備' }, sue)
  const mine = (await tables(sue)).filter((t) => t.can.alter).map((t) => t.name)
  expect(mine).toEqual(['借用', '設備'])
  for (const { id } of Object.values(people)) await ok('DELETE', url('members', id))
})

test('使用狀況只統計次數，不記是誰，也只有管理員看得到', async () => {
  const zone = { host: 'localhost:3000', 'x-time-zone': 'Asia/Taipei' }
  // 前面的測試留在記憶體裡的先寫完再清掉。
  await ok('GET', '/api/usage')
  await pool.query('delete from tabloom.usage')
  const items = [{ event: 'screen.grid', n: 2, seconds: 60 }, { event: '客戶名單', n: 1, seconds: 0 }]
  await ok('POST', '/api/usage', { items })
  await ok('POST', '/api/usage', { items: items.slice(0, 1) })
  // 完成與失敗由伺服器自己數。
  for (const name of ['設備', '設備']) await app.inject({ method: 'POST', url: url('tables'), payload: { name }, headers: { ...zone, cookie: owner } })
  const reader = await signUp('usage@example.com')
  await pool.query(`update tabloom.users set created_at = now() - interval '3 days' where email = 'usage@example.com'`)
  await pool.query(`insert into tabloom.members (database_id, user_id, access) select $1, id, 'view' from tabloom.users where email = 'usage@example.com'`, [db])
  await ok('POST', '/api/usage', { items: [{ event: 'click.filter', n: 1, seconds: 0 }] }, reader)

  const report = await ok('GET', '/api/usage')
  expect(report.rows.map((r: any) => [r.event, r.who, r.n, r.seconds, r.week])).toEqual([
    ['click.filter', 'reader', 1, 0, 1], ['done.table', 'new', 1, 0, 1], ['fail.table', 'new', 1, 0, 1], ['open.table', 'new', 2, 0, 2], ['screen.grid', 'new', 4, 120, 4],
  ])
  const { rows: columns } = await pool.query(`select column_name from information_schema.columns where table_schema = 'tabloom' and table_name = 'usage'`)
  expect(columns.map((c) => c.column_name).sort()).toEqual(['day', 'event', 'n', 'seconds', 'who'])

  expect((await send('GET', '/api/usage', undefined, reader)).status).toBe(403)
})

test('把打字的欄位改成從已經有的表挑選：先說明對不到哪些，可以順便加過去', async () => {
  await table('客戶', { name: '電話', kind: 'text' })
  for (const [名稱, 電話] of [['山海', '02-1'], ['日日', '02-2'], ['同名', '1'], ['同名', '2']]) await add('客戶', { 名稱, 電話 })
  await table('訂單', { name: '客戶', kind: 'text' }, { name: '金額', kind: 'number' })
  for (const 客戶 of ['山海', ' 山海 ', '日日', '新的A', '新的a', '同名', null, '  ']) await add('訂單', { 名稱: '單', 客戶, 金額: 1 })
  await ok('POST', url('tables', '訂單', 'views'), { name: '山海的', config: { match: 'all', filters: [{ field: '客戶', op: 'is', value: '山海' }, { field: '客戶', op: 'oneOf', value: '山海、日日' }], sorts: [{ field: '客戶', desc: false }], hidden: [] } })
  const at = (...more: string[]) => url('tables', '訂單', 'fields', '客戶', 'connect', ...more)
  expect(await ok('POST', at('preview'), { to: '客戶' })).toEqual({ codes: [], empty: false,
    twins: [], label: '名稱', names: ['山海', '日日'], found: 3, missing: { rows: 2, values: 1, samples: [{ value: '新的A', rows: 2 }] }, ambiguous: { rows: 1, samples: ['同名'] }, several: 0, canAdd: true, seenBy: [], cells: ['新的A', '新的a'] })
  expect((await send('POST', at(), { to: '客戶' })).body.error).toContain('3 筆對不到')
  expect((await send('POST', at(), { to: '客戶', add: true })).body.error).toContain('1 筆對不到')
  expect((await query('客戶')).total).toBe(4)
  await ok('POST', at(), { to: '客戶', add: true, acceptLoss: 1 })

  const t = await meta('訂單')
  expect(t.fields.find((f) => f.name === '客戶')).toMatchObject({ kind: 'link', linkTable: '客戶' })
  expect(t.layout.order).toEqual(['id', '名稱', '客戶', '金額'])
  expect((await query('訂單')).rows.map((r) => r.labels['客戶'] ?? null)).toEqual(['山海', '山海', '日日', '新的A', '新的A', null, null, null])
  expect((await query('客戶')).rows.map((r) => r.values['名稱'])).toEqual(['山海', '日日', '同名', '同名', '新的A'])
  // 用名稱篩選的檢視照樣能用。
  expect(t.views[0]!.config).toMatchObject({ filters: [{ field: '客戶', op: 'is', value: '山海' }, { field: '客戶', op: 'oneOf', value: '山海、日日' }], sorts: [{ field: '客戶' }] })
  expect((await query('訂單', { filters: t.views[0]!.config.filters })).total).toBe(2)
  await ok('PUT', url('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['電話'] })
  expect((await query('訂單')).rows[0]!.values['電話']).toBe('02-1')
})

test('改成連結：保留必填與對方主鍵的型別；會壞掉、看不到或加不進去時先擋下', async () => {
  await pool.query(`set search_path to ${SCHEMA};
    create table rooms (code uuid primary key default gen_random_uuid(), name varchar(20) not null unique, floor int not null);
    insert into rooms (name, floor) values ('A1', 1), ('B2', 2);
    create table loans (id int primary key, room text not null, state text check (state <> 'x'), n int);
    insert into loans values (1, 'a1', 'ok', 1), (2, 'B2', 'ok', 2); reset search_path`)
  const connect = async (field: string, body: object = {}, cookie = owner, from = 'loans') => (await send('POST', url('tables', from, 'fields', field, 'connect'), { to: 'rooms', ...body }, cookie)).body.error
  expect(await connect('n')).toContain('不能改成連結')
  expect(await connect('state', { acceptLoss: 9 })).toContain('限制條件')
  expect(await connect('room', { to: 'loans' })).toContain('自己')
  // 對方還有其他一定要填的欄位。
  expect(await connect('room', { add: true })).toContain('不能自動加')
  const board = await ok('POST', url('tables', 'loans', 'views'), { kind: 'form', name: '填單', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['room'], required: ['room'] } } })
  expect(await connect('room')).toBeUndefined()
  const loans = await meta('loans')
  expect(loans.fields.find((f) => f.name === 'room')).toMatchObject({ kind: 'link', pgType: 'uuid', required: true })
  expect(loans.views.find((v) => v.id === board.id)!.config.form).toEqual({ intro: '', fields: ['room'], required: ['room'] })
  expect((await query('loans')).rows.map((r) => r.labels['room'])).toEqual(['A1', 'B2'])
  const a1 = (await query('rooms')).rows.find((r) => r.values['name'] === 'A1')!
  expect((await send('POST', url('tables', 'rooms', 'changes'), { remove: [a1.id] })).status).toBe(409)

  // 能改的同事可以調整自己的表，但不能藉此看到或加進自己碰不到的資料。
  const sue = await signUp('sue@example.com')
  await ok('POST', url('members'), { email: 'sue@example.com', access: 'edit' })
  const id = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'sue@example.com').userId
  await ok('POST', url('tables'), { name: '借用', fields: [{ name: '房間', kind: 'text' }] }, sue)
  await ok('POST', url('tables', '借用', 'rows'), { values: { 房間: 'B2' } }, sue)
  await ok('PUT', url('members', id, 'limits', 'rooms'), { match: 'all', filters: [{ field: 'name', op: 'is', value: 'A1' }] })
  expect(await connect('房間', { acceptLoss: 9 }, sue, '借用')).toContain('部分資料')
  await ok('PUT', url('members', id, 'limits', 'rooms'), { match: 'all', filters: [], hidden: true })
  expect(await connect('房間', { acceptLoss: 9 }, sue, '借用')).toBeTruthy()
  expect(await connect('state', { acceptLoss: 9 }, sue)).toContain('只有建立這張表的人')
  await ok('PUT', url('members', id, 'limits', 'rooms'), { match: 'all', filters: [] })
  expect(await connect('房間', {}, sue, '借用')).toBeUndefined()
  await ok('DELETE', url('members', id))
})

test('改成連結時，寫法不同的可以指出是哪一筆，選項與長度的限制不影響', async () => {
  await table('客戶')
  const ids = [(await add('客戶', { 名稱: '山海精機股份有限公司' })).id!, (await add('客戶', { 名稱: '日日' })).id!]
  await pool.query(`set search_path to ${SCHEMA}; create type c as enum ('山海', '日日', '別家'); create table q (id int primary key, a c default '山海', b varchar(4));
    insert into q values (1, '山海', '山海'), (2, '日日', '日日'), (3, '別家', '山海 '), (4, '山海', null); reset search_path`)
  const connect = (field: string, body: object) => send('POST', url('tables', 'q', 'fields', field, 'connect'), { to: '客戶', ...body })
  // 簡稱可能是好幾家，不猜。
  expect((await ok('POST', url('tables', 'q', 'fields', 'a', 'connect', 'preview'), { to: '客戶' })).missing.samples).toEqual([{ value: '山海', rows: 2 }, { value: '別家', rows: 1 }])
  const same = [{ value: '山海', id: ids[0]! }]
  expect((await connect('a', { same })).body.error).toContain('1 筆對不到')
  expect((await connect('b', { same: [{ value: '山海', id: '999' }] })).status).toBe(409)
  expect((await connect('a', { same, acceptLoss: 1 })).status).toBe(200)
  expect((await connect('b', { same })).status).toBe(200)
  expect((await query('q')).rows.map((r) => [r.values['a'], r.values['b']])).toEqual([[ids[0], ids[0]], [ids[1], ids[1]], [null, ids[0]], [ids[0], null]])
})

test('提醒送到 Teams：只有管理者能設定，工作天送一次，頻道外的資料送不出去', async () => {
  const sent: { url: string; card: any }[] = []
  let status = 202
  const other = await start({ post: async (to: string, body: string) => { sent.push({ url: to, card: JSON.parse(body).attachments[0].content }); return { status } } })
  const call = async (method: 'GET' | 'PUT' | 'DELETE' | 'PATCH', path: string, payload?: object, cookie = owner) => {
    const res = await other.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
    return { status: res.statusCode, body: res.json() }
  }
  try {
    await table('設備', { name: '下次保養日', kind: 'date' }, { name: '保管人', kind: 'person' }, { name: '備註', kind: 'text' })
    await add('設備', { 名稱: '[投影機](http://x.example)', 下次保養日: '2030-01-08', 保管人: 'owner@example.com', 備註: '密碼 1234' })
    await add('設備', { 名稱: '相機', 下次保養日: '2030-03-01' })
    const view = await ok('POST', url('tables', '設備', 'views'), { name: '快到期的設備', config: { match: 'all', remind: true, hidden: [],
      filters: [{ field: '下次保養日', op: 'within', value: '7' }, { field: '保管人', op: 'isMe' }], sorts: [{ field: '下次保養日', desc: false }] } })
    const at = url('views', view.id, 'teams')
    const hook = 'https://abc.12.environment.api.powerplatform.com/powerautomate/x?sig=y'
    const save = { url: hook, hour: 8, timeZone: 'Asia/Taipei' }
    for (const bad of ['http://a.logic.azure.com/', 'https://localhost/', 'https://logic.azure.com.example.com/', 'https://a.webhook.office.com/x', '亂打']) expect((await call('PUT', at, { ...save, url: bad })).status).toBe(400)
    expect((await call('PUT', at, { hour: 8, timeZone: 'Asia/Taipei' })).body.error).toContain('請貼上')
    expect((await call('GET', at)).body).toMatchObject({ notice: null, preview: { title: '快到期的設備：目前沒有要處理的' } })
    // Teams 不接受時不會存起來。
    status = 404
    expect((await call('PUT', at, save)).body.error).toContain('沒有接受')
    expect((await call('GET', at)).body.notice).toBeNull()
    status = 202
    expect((await call('PUT', at, save)).status).toBe(200)
    expect((await meta('設備')).views[0]).toMatchObject({ teams: 8 })
    expect(JSON.stringify((await call('GET', at)).body)).not.toContain('sig')

    // 2030-01-04 是星期五；台北早上 8 點是 UTC 0 點。
    await pool.query(`update tabloom.teams set sent_on = '2030-01-03'`)
    sent.length = 0
    const tick = (time: string) => other.teams.tick(new Date(time), [0])
    await tick('2030-01-03T23:59:00Z')
    expect(sent).toHaveLength(0)
    await tick('2030-01-04T00:01:00Z')
    await tick('2030-01-04T00:02:00Z')
    expect(sent.map((s) => s.url)).toEqual([hook])
    const text = JSON.stringify(sent[0]!.card)
    expect(text).toContain('剩 4 天')
    expect(text).not.toMatch(/1234|相機|"TextBlock"/)
    expect(sent[0]!.card.body[1].inlines[0].text).toBe('[投影機](http://x.example)')
    // 週末不送；太忙時再試一次；失敗會記下來。
    await tick('2030-01-05T03:00:00Z')
    expect(sent).toHaveLength(1)
    status = 503
    await tick('2030-01-07T03:00:00Z')
    expect(sent).toHaveLength(3)
    expect((await call('GET', at)).body.notice).toMatchObject({ hour: 8, count: 1, error: expect.stringContaining('太忙') })
    // 沒有要處理的就不送。
    await pool.query(`update ${SCHEMA}."設備" set "下次保養日" = null`)
    await tick('2030-01-08T03:00:00Z')
    expect(sent).toHaveLength(3)
    expect((await call('GET', at)).body.notice).toMatchObject({ count: 0, error: null })

    // 能改資料的同事也不能設定，或藉由修改條件送出別的資料。
    const amy = await signUp('teams@example.com')
    await ok('POST', url('members'), { email: 'teams@example.com', access: 'edit' })
    expect((await call('PUT', at, save, amy)).status).toBe(403)
    expect((await call('DELETE', at, undefined, amy)).status).toBe(403)
    const config = { match: 'all', remind: true, hidden: [], filters: [], sorts: [] }
    expect((await call('PATCH', url('views', view.id), { config }, amy)).status).toBe(403)
    expect((await call('PATCH', url('views', view.id), { name: '保養' }, amy)).status).toBe(403)
    expect((await call('DELETE', at)).status).toBe(200)
    expect((await call('PATCH', url('views', view.id), { config }, amy)).status).toBe(200)
  } finally { await other.app.close() }
})

test('定期確認：約定由誰多久確認一次，來查的人看得到上次確認的日期', async () => {
  await table('分機表')
  const editor = await signUp('keeper@example.com')
  const reader = await signUp('looker@example.com')
  await ok('POST', url('members'), { email: 'keeper@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'looker@example.com', access: 'view' })
  const of = async (cookie = owner) => (await ok<DatabaseContents>('GET', url('tables'), undefined, cookie)).tables.find((t) => t.name === '分機表')!.check
  const at = url('tables', '分機表', 'check')
  const { people } = await ok('GET', `${at}/people`)
  expect(people).toEqual(expect.arrayContaining(['keeper@example.com', 'owner@example.com']))
  expect(people).not.toContain('looker@example.com')
  expect((await send('PUT', at, { every: 90, who: 'looker@example.com' })).status).toBe(400)
  expect((await send('PUT', at, { every: 90, who: 'owner@example.com' }, reader)).status).toBe(403)
  // 自己負責就從今天算起；交給別人時要等對方確認。
  await ok('PUT', at, { every: 90, who: 'owner@example.com' })
  expect(await of()).toMatchObject({ every: 90, who: 'owner@example.com', by: 'owner@example.com', mine: true, at: expect.any(String) })
  expect((await send('POST', url('tables', '分機表', 'check'), undefined, reader)).status).toBe(403)
  // 說不用問的，不算確認過，也不會過期。
  await pool.query('delete from tabloom.checks')
  expect((await send('POST', at)).status).toBe(404)
  await ok('PUT', at, { every: NEVER, who: 'owner@example.com' })
  expect(await of()).toMatchObject({ every: NEVER, at: null, by: null })
  await ok('PUT', at, { every: 30, who: 'keeper@example.com' })
  expect(await of(editor)).toMatchObject({ mine: true, at: null, by: null })
  expect((await send('POST', at, undefined, reader)).status).toBe(403)
  await ok('POST', at, undefined, editor)
  expect(await of(reader)).toMatchObject({ mine: false, by: 'keeper@example.com', at: expect.any(String) })
  // 改名後照舊；負責的人離開後換管理者負責。
  await ok('PATCH', url('tables', '分機表'), { name: '新分機表' })
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'keeper@example.com')
  await ok('DELETE', url('members', userId))
  expect((await ok<DatabaseContents>('GET', url('tables'))).tables[0]!.check).toMatchObject({ who: 'owner@example.com', by: 'keeper@example.com', mine: true })
})

test('告示：維護的人貼上，看得到這張表的人都看得到，到期就不再出現', async () => {
  await table('設備'); await table('新設備'); await table('秘密')
  const editor = await signUp('sign-keeper@example.com'), reader = await signUp('sign-reader@example.com')
  await ok('POST', url('members'), { email: 'sign-keeper@example.com', access: 'edit' })
  const { userId } = (await ok('POST', url('members'), { email: 'sign-reader@example.com', access: 'view' }), (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'sign-reader@example.com'))
  const of = async (cookie = owner, name = '設備') => (await ok<DatabaseContents>('GET', url('tables'), undefined, cookie)).tables.find((t) => t.name === name)?.sign
  const at = url('tables', '設備', 'sign'), clock = { today: '2000-01-01', timeZone: 'Asia/Taipei' }
  const day = (n: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: clock.timeZone, dateStyle: 'short' }).format(new Date(Date.now() + n * 86_400_000))
  const sign = { text: ' 盤點中，數量先別引用 ', until: day(3), clock }

  for (const [body, status, who] of [[sign, 403, reader], [{ ...sign, text: '  ' }, 400], [{ ...sign, until: day(-1) }, 400], [{ ...sign, until: '2027-02-31' }, 400], [{ ...sign, until: day(400) }, 400],
    [{ ...sign, clock: { ...clock, timeZone: 'x' } }, 400], [{ ...sign, instead: '設備' }, 400], [{ ...sign, instead: '沒有的' }, 404], [{ ...sign, text: '長'.repeat(121) }, 400]] as const) expect([body, (await send('PUT', at, body, who)).status]).toEqual([body, status])
  expect(await of()).toBeUndefined()

  const shape = async () => (await ok('GET', `${url('fresh')}?table=${encodeURIComponent('設備')}`, undefined, reader)).shape
  const before = await shape()
  await ok('PUT', at, sign, editor)
  expect(await of(reader)).toEqual({ text: '盤點中，數量先別引用', until: day(3), ends: new Date(`${day(4)}T00:00:00+08:00`).toISOString().replace('.000Z', '+00:00'), at: expect.any(String), by: 'sign-keeper@example.com' })
  // 開著這張表的人馬上就會重新讀。
  expect(await shape()).not.toBe(before)

  // 改看的那張表看不到時，不說出它的名稱；改名與刪除都跟著變。
  await ok('PUT', at, { ...sign, instead: '秘密' })
  expect((await of(reader))!.instead).toBe('秘密')
  await ok('PUT', url('members', userId, 'limits', '秘密'), { match: 'all', filters: [], hidden: true })
  expect(await of(reader)).toMatchObject({ text: '盤點中，數量先別引用' })
  expect(await of(reader)).not.toHaveProperty('instead')
  await ok('PATCH', url('tables', '秘密'), { name: '機密' })
  await ok('PATCH', url('tables', '設備'), { name: '舊設備' })
  expect((await of(owner, '舊設備'))!.instead).toBe('機密')
  await ok('DELETE', url('tables', '機密'))
  expect(await of(owner, '舊設備')).not.toHaveProperty('instead')

  // 今天是最後一天時還在，過了就不見。
  const now = url('tables', '舊設備', 'sign')
  await ok('PUT', now, { ...sign, until: day(0) })
  expect(await of(reader, '舊設備')).toBeDefined()
  await pool.query(`update tabloom.signs set ends = now() - interval '1 second'`)
  expect(await of(reader, '舊設備')).toBeUndefined()
  await ok('PUT', now, sign)
  expect((await send('DELETE', now, undefined, reader)).status).toBe(403)
  await ok('DELETE', now, undefined, editor)
  expect(await of(owner, '舊設備')).toBeUndefined()
})

test('請每個人確認自己的資料：只看得到自己的，能回報哪裡要改，維護的人看得到進度', async () => {
  await table('名冊', { name: 'email', kind: 'text' }, { name: '分機', kind: 'text' })
  await add('名冊', { 名稱: '小安', email: ' Asked@example.com ', 分機: '101' })
  await add('名冊', { 名稱: '小安的代理人', email: 'not-asked@example.com', 分機: '102' })
  await add('名冊', { 名稱: '沒有填' })
  const an = await signUp('asked@example.com')
  await ok('POST', url('members'), { email: 'asked@example.com', access: 'view' })
  const at = url('tables', '名冊', 'ask')
  const mine = (cookie = an) => ok('GET', url('asks'), undefined, cookie)
  expect(await mine()).toEqual([])
  expect((await send('PUT', at, { field: 'email', message: '' }, an)).status).toBe(403)
  expect((await send('PUT', at, { field: '分機', message: '' })).status).toBe(400)
  expect(await ok('GET', `${at}?field=email`)).toMatchObject({ total: 2, unknown: 1 })
  await ok('PUT', at, { field: 'email', message: '請看一下' })
  expect(await ok('GET', at)).toEqual({ total: 2, unknown: 1, fixes: [],
    waiting: [{ email: 'asked@example.com', rows: ['小安'], member: true, left: 1 }, { email: 'not-asked@example.com', rows: ['小安的代理人'], member: false, left: 1 }] })
  expect((await send('GET', at, undefined, an)).status).toBe(403)

  const [{ table: name, rows }] = await mine() as any
  expect([name, rows.map((r: Row) => r.values['名稱'])]).toEqual(['名冊', ['小安']])
  const answer = (row: string, right: boolean, note = '') => send('POST', `${at}/answers`, { row, ok: right, note }, an)
  expect((await answer('2', true)).status).toBe(409)
  expect((await answer(rows[0].id, false)).status).toBe(400)
  expect((await answer(rows[0].id, false, '分機改成 109')).status).toBe(200)
  expect((await answer(rows[0].id, true)).status).toBe(409)
  expect(await mine()).toEqual([{ table: '名冊', rows: [], sent: ['分機改成 109'] }])
  expect((await ok('GET', at)).fixes).toEqual([{ row: rows[0].id, label: '小安', note: '分機改成 109', email: 'asked@example.com', changes: [] }])
  expect((await send('POST', `${at}/settle`, { row: rows[0].id }, an)).status).toBe(403)
  await ok('POST', `${at}/settle`, { row: rows[0].id })
  expect(await ok('GET', at)).toMatchObject({ fixes: [], waiting: [{ email: 'not-asked@example.com' }] })

  // 重新請一次，這次直接填好新的內容；表裡的資料要等維護的人照改才會變。
  await ok('PUT', at, { field: 'email', message: '' })
  const propose = (changes: object[]) => send('POST', `${at}/answers`, { row: rows[0].id, ok: false, note: '', changes }, an)
  expect((await propose([{ field: 'id', value: '9' }])).status).toBe(400)
  expect((await propose([{ field: '沒有這欄', value: '9' }])).status).toBe(400)
  // 看不懂的日期當場說，不要等維護的人照著改才發現；民國日期換成表格的寫法。
  await ok('POST', url('tables', '名冊', 'fields'), { name: '到職', kind: 'date' })
  expect((await propose([{ field: '分機', value: '109' }, { field: '到職', value: '109/2/30' }])).body.error).toContain('「到職」寫的「109/2/30」不是看得懂的日期')
  expect((await propose([{ field: '分機', value: '109' }, { field: '到職', value: '109/2/28' }])).status).toBe(200)
  expect((await mine() as any)[0].sent).toEqual(['分機改成 109；到職改成 2020-02-28'])
  expect((await ok('GET', at)).fixes).toMatchObject([{ row: rows[0].id, note: '', changes: [{ field: '分機', before: '101', after: '109' }, { field: '到職', before: null, after: '2020-02-28' }] }])
  expect((await query('名冊')).rows.map((r) => r.values['分機'])).toContain('101')

  // 欄位改名照舊；刪掉後就結束。
  await ok('PATCH', url('tables', '名冊', 'fields', 'email'), { name: '公司信箱' })
  expect((await meta('名冊')).ask).toMatchObject({ field: '公司信箱', by: 'owner@example.com' })
  await ok('DELETE', url('tables', '名冊', 'fields', '公司信箱'))
  expect((await meta('名冊')).ask).toBeUndefined()
})
test('看的人說哪一筆有錯，維護的人看得到，處理好了兩邊都知道', async () => {
  await table('機台', { name: '保管人', kind: 'text' })
  await add('機台', { 名稱: '甲機', 保管人: '小安' })
  const seer = await signUp('seer@example.com'), other = await signUp('other-seer@example.com')
  for (const email of ['seer@example.com', 'other-seer@example.com']) await ok('POST', url('members'), { email, access: 'view' })
  const at = url('tables', '機台', 'reports'), list = (cookie = owner) => ok('GET', url('reports'), undefined, cookie) as Promise<any>
  expect((await send('POST', at, { row: '1', note: ' ' }, seer)).status).toBe(400)
  for (const row of ['99', 'x']) expect((await send('POST', at, { row, note: '沒有這筆' }, seer)).status).toBe(404)
  await ok('POST', at, { row: '1', note: '保管人換成小華' }, seer)
  const [said] = await list()
  expect(said).toMatchObject({ table: '機台', row: '1', label: '甲機', note: '保管人換成小華', by: 'seer@example.com', keep: true, mine: false, done: null })
  expect(await list(seer)).toMatchObject([{ note: '保管人換成小華', keep: false, mine: true, done: null }])
  expect(await list(other)).toEqual([])
  expect((await query('機台')).rows[0]!.values['保管人']).toBe('小安')
  expect((await send('POST', url('reports', said.id, 'done'), undefined, seer)).status).toBe(404)
  // 表格改名後還在；處理好了，說的人看得到。
  await ok('PATCH', url('tables', '機台'), { name: '設備機台' })
  expect(await list()).toMatchObject([{ table: '設備機台', label: '甲機' }])
  await ok('POST', url('reports', said.id, 'done'))
  expect((await send('POST', url('reports', said.id, 'done'))).status).toBe(404)
  expect(await list()).toEqual([])
  expect((await list(seer))[0].done).toBeTruthy()
  // 那一筆刪掉之後，維護的人還看得到有人說過，可以結案。
  await ok('POST', url('tables', '設備機台', 'reports'), { row: '1', note: '已經報廢' }, seer)
  await ok('POST', url('tables', '設備機台', 'changes'), { remove: ['1'] })
  expect(await list()).toMatchObject([{ label: null, note: '已經報廢' }])
  expect((await list(seer)).filter((r: any) => !r.done)).toEqual([])
})

test('說有錯的人直接填對的內容，維護的人照著改或不改並說明；填的不會自己跑進表裡', async () => {
  await table('座位', { name: '保管人', kind: 'text' }, { name: '樓層', kind: 'number' }, { name: '啟用日', kind: 'date' }, { name: '狀態', kind: 'select', options: ['使用中', '停用'] }, { name: '可借', kind: 'checkbox' }, { name: '薪資', kind: 'number' })
  await add('座位', { 名稱: '甲', 保管人: '小安', 樓層: 5, 狀態: '使用中', 薪資: 7 })
  await add('座位', { 名稱: '乙', 保管人: '小安' })
  const seer = await signUp('fixer@example.com')
  await ok('POST', url('members'), { email: 'fixer@example.com', access: 'view' })
  const who = ((await ok('GET', url('members'))) as any).members.find((m: any) => m.email === 'fixer@example.com').userId
  await ok('PUT', url('members', who, 'limits', '座位'), { match: 'all', filters: [], columns: { 薪資: 'hide' } })
  const at = url('tables', '座位', 'reports'), list = (cookie = owner) => ok('GET', url('reports'), undefined, cookie) as Promise<Report[]>
  const say = (row: string, changes: object[], note = '', cookie = seer) => send('POST', at, { row, note, changes }, cookie)
  const done = (id: string, body?: object, cookie = owner) => send('POST', url('reports', id, 'done'), body, cookie)

  // 看不到的欄位和不存在的說法一樣；編號、寫錯的、和現在一樣的當場說。
  const unseen = await say('1', [{ field: '薪資', value: '1' }]), none = await say('1', [{ field: '沒有', value: '1' }])
  expect([unseen.status, none.status]).toEqual([400, 400])
  expect(JSON.stringify(unseen.body).replaceAll('薪資', '沒有')).toBe(JSON.stringify(none.body))
  for (const [field, value] of [['id', '9'], ['樓層', '五樓'], ['啟用日', '某天'], ['狀態', '不知道'], ['可借', '是'], ['保管人', true], ['保管人', '小安'], ['樓層', '5.0'], ['可借', false], ['保管人', `tabloom:image/${'a'.repeat(64)}`]] as const) {
    expect((await say('1', [{ field, value }])).status, `${field} ${value}`).toBeGreaterThanOrEqual(400)
  }
  expect(await list()).toEqual([])

  expect((await say('1', [{ field: '保管人', value: '小華' }, { field: '樓層', value: '6' }, { field: '啟用日', value: '2026/2/3' }, { field: '可借', value: true }], '上週交接')).status).toBe(200)
  const [said] = await list()
  expect(said).toMatchObject({ row: '1', note: '上週交接', edits: [{ field: '保管人', before: '小安', after: '小華' }, { field: '樓層', before: '5', after: '6' }, { field: '啟用日', before: null, after: '2026-02-03' }, { field: '可借', after: true }] })
  expect(said!.edits[0]).not.toHaveProperty('was')
  expect((await query('座位')).rows[0]!.values['保管人']).toBe('小安')
  // 內容加密存著。
  expect((await pool.query<{ payload: Buffer }>('select payload from tabloom.reports where id = $1', [said!.id])).rows[0]!.payload.toString('utf8')).not.toContain('小華')

  // 後來又被改過，看得出來；欄位改名也還對得到。
  await ok('POST', url('tables', '座位', 'changes'), { update: [{ id: '1', values: { 保管人: '小文' } }] })
  await ok('PATCH', url('tables', '座位', 'fields', '保管人'), { name: '負責人' })
  expect((await list())[0]!.edits[0]).toMatchObject({ field: '負責人', before: '小文', was: '小安', after: '小華' })

  // 說的人不能自己結案；不改要說原因，他看得到，看過就不再提醒。
  expect((await done(said!.id, { how: 'applied' }, seer)).status).toBe(404)
  expect((await done(said!.id, { how: 'kept', reply: ' ' })).status).toBe(400)
  expect((await done(said!.id, { how: 'kept', reply: '下個月才換' })).status).toBe(200)
  expect(await list()).toEqual([])
  expect(await list(seer)).toMatchObject([{ how: 'kept', reply: '下個月才換', seen: false, edits: [{ before: '小安', after: '小華' }, {}, {}, {}] }])
  await ok('POST', url('reports', 'seen'), { ids: [said!.id] }, seer)
  expect(await list(seer)).toMatchObject([{ seen: true }])
  expect((await done(said!.id, { undo: true })).status).toBe(404)

  // 照著改之後又復原，回到還沒處理。
  await say('2', [{ field: '負責人', value: '小美' }])
  const [next] = await list()
  await done(next!.id, { how: 'applied' })
  expect((await done(next!.id, { undo: true }, seer)).status).toBe(404)
  expect((await done(next!.id, { undo: true })).status).toBe(200)
  expect(await list()).toMatchObject([{ id: next!.id, how: null, done: null }])

  // 那一筆刪掉、編號給了別筆：不能照著改到別筆；救回來又接得上。
  const { undo } = await ok<ChangeResult>('POST', url('tables', '座位', 'changes'), { remove: ['2'] })
  expect(await list()).toMatchObject([{ label: null }])
  await ok('POST', url('tables', '座位', 'changes'), undo!)
  expect(await list()).toMatchObject([{ label: '乙' }])
  await ok('POST', url('tables', '座位', 'changes'), { remove: ['2'] })
  await pool.query(`select setval(pg_get_serial_sequence('"${SCHEMA}"."座位"', 'id'), 1)`)
  await add('座位', { 名稱: '丙', 負責人: '小安' })
  expect((await query('座位')).rows.map((r) => r.id)).toContain('2')
  expect(await list()).toMatchObject([{ label: null, edits: [{ before: null }] }])

  // 之後看不到那一欄了，自己寫過的也不再列。
  await say('1', [{ field: '狀態', value: '停用' }], '換了')
  await ok('PUT', url('members', who, 'limits', '座位'), { match: 'all', filters: [], columns: { 薪資: 'hide', 狀態: 'hide' } })
  expect((await list(seer)).at(-1)).toMatchObject({ note: '換了', edits: [] })
})

test('把資料庫交給另一位同事管理，再交回來', async () => {
  await table('交接表', { name: '備註', kind: 'text' })
  await add('交接表', { 名稱: '甲' })
  const next = await signUp('next@example.com'), watcher = await signUp('watcher@example.com')
  for (const email of ['next@example.com', 'watcher@example.com']) await ok('POST', url('members'), { email, access: 'view' })
  const people = async (who = owner) => (await ok('GET', url('members'), undefined, who) as any).members as { userId: string; email: string; owner: boolean; access: string | null }[]
  const idOf = async (email: string, who = owner) => (await people(who)).find((m) => m.email === email)!.userId
  const to = await idOf('next@example.com'), me = (await people()).find((m) => m.owner)!
  // 接手前看不到這張表，接手後要看得到。
  await ok('PUT', url('members', to, 'limits', '交接表'), { match: 'all', filters: [], hidden: true })
  const role = (await pool.query('select username from tabloom.members where user_id = $1', [to])).rows[0].username
  expect((await send('PUT', url('owner'), { user: to }, next)).status).toBe(403)
  expect((await send('PUT', url('owner'), { user: me.userId })).status).toBe(400)
  expect((await send('PUT', url('owner'), { user: '999999' })).status).toBe(404)
  await auth.invite('late@example.com', false)
  await ok('POST', url('members'), { email: 'late@example.com', access: 'view' })
  expect((await send('PUT', url('owner'), { user: await idOf('late@example.com') })).status).toBe(409)

  const roles = async () => (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_owner\\_%'`)).rows, before = await roles()
  // 連按兩次只交一次。
  const both = await Promise.all([1, 2].map(() => send('PUT', url('owner'), { user: to })))
  expect(both.map((r) => r.status === 200).toSorted()).toEqual([false, true])
  expect(both.find((r) => r.status === 200)!.body).toEqual({ kept: true, leftover: [] })
  expect(await people(next)).toEqual(expect.arrayContaining([expect.objectContaining({ email: 'next@example.com', owner: true, access: null, limits: [] }), expect.objectContaining({ email: me.email, owner: false, access: 'edit' }), expect.objectContaining({ email: 'watcher@example.com', access: 'view' })]))
  // 對方原本的帳號與沒用到的都刪掉了。
  expect((await pool.query('select from pg_roles where rolname = $1', [role])).rowCount).toBe(0)
  // 沒交成的那一次也不會留下帳號：只多了原本管理者的一個。
  expect((await roles()).length).toBe(before.length + 1)

  const rows = (who: string) => send('POST', url('tables', '交接表', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }, who)
  for (const who of [owner, next, watcher]) expect((await rows(who)).body.rows).toHaveLength(1)
  // 原本的管理者還能改資料，不能改結構與權限；接手的人都可以。
  await ok('POST', url('tables', '交接表', 'changes'), { update: [{ id: '1', values: { 備註: '還能改' } }] })
  expect((await send('GET', url('members'))).status).toBe(403)
  expect((await send('POST', url('tables', '交接表', 'fields'), { name: '新欄', kind: 'text' })).status).toBe(403)
  await ok('POST', url('tables', '交接表', 'fields'), { name: '新欄', kind: 'text' }, next)
  await ok('PATCH', url('members', await idOf('watcher@example.com', next)), { access: 'edit' }, next)
  await ok('POST', url('tables', '交接表', 'changes'), { update: [{ id: '1', values: { 新欄: '看得到新欄位' } }] }, watcher)

  await ok('PUT', url('owner'), { user: me.userId }, next)
  await ok('POST', url('tables', '交接表', 'fields'), { name: '拿回來了', kind: 'text' })
  expect((await send('GET', url('members'), undefined, next)).status).toBe(403)
  for (const email of ['next@example.com', 'watcher@example.com', 'late@example.com']) await ok('DELETE', url('members', await idOf(email)))
})

test('同一個人出現好幾次的紀錄，不會預設放進名單', async () => {
  await table('同仁名單', { name: '尺寸', kind: 'text' })
  for (const 名稱 of ['王小明', '李小華', '陳大同', '林小安']) await add('同仁名單', { 名稱 })
  const score = async (names: string[]) => (await ok('POST', url('match'), { rows: [['名稱', '專案', '日期', '時數'], ...names.map((n, i) => [n, `案${i}`, `2026/12/${i + 1}`, String(i + 1)])] })).tables.find((t: any) => t.table === '同仁名單')
  const once = await score(['王小明', '李小華', '陳大同', '林小安']), often = await score(['王小明', '王小明', '李小華', '陳大同', '林小安'])
  expect(often.map).toEqual(['名稱', null, null, null])
  expect(often.score).toBeLessThan(once.score * 0.6)
})

test('打開表格時提一件值得整理的事：大多已經在別張表的內容，或一直重抄的內容', async () => {
  const advice = (name: string, cookie = owner) => ok('GET', url('tables', name, 'advice'), undefined, cookie)
  await table('廠商', { name: '電話', kind: 'text' })
  for (const [名稱, 電話] of [['山海', '1'], ['日日', '2'], ['青田', '3']]) await add('廠商', { 名稱, 電話 })
  await table('叫修', { name: '找誰', kind: 'text' }, { name: '地點', kind: 'text' })
  for (const [名稱, 找誰, 地點] of [['一', '山海', '三樓'], ['二', ' 日日', '四樓'], ['三', '山海', '五樓'], ['四', '新來的', '三樓']]) await add('叫修', { 名稱, 找誰, 地點 })
  expect(await advice('叫修')).toEqual([{ connect: { field: '找誰', to: '廠商', values: 3, found: 2, example: '山海' } }])
  // 名冊自己的名稱和別張表相同，不是在提到別張表。
  expect(await advice('廠商')).toEqual([])
  await ok('POST', url('tables', '叫修', 'fields', '找誰', 'connect'), { to: '廠商', add: true })
  expect(await advice('叫修')).toEqual([])

  await orders()
  expect((await advice('訂單')).at(-1)).toEqual({ split: { table: '訂單', by: '客戶編號', fields: ['客戶名稱', '等級'], example: 'C01', count: 4 } })
  const sid = await signUp('sid2@example.com')
  await ok('POST', url('members'), { email: 'sid2@example.com', access: 'edit' })
  expect(await advice('訂單', sid)).toEqual([])
  await ok('DELETE', url('members', (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'sid2@example.com').userId))
})

test('一格寫了好幾個名字時，改成可以挑好幾個，每個人都分開接上', async () => {
  await table('同仁')
  const ids = Object.fromEntries(await Promise.all(['小美', '阿德', '小林'].map(async (名稱) => [名稱, (await add('同仁', { 名稱 })).id!])))
  await table('會議', { name: '參加的人', kind: 'text' }, { name: '記錄', kind: 'text' })
  for (const 參加的人 of ['小美、阿德', '小林', '阿德,小美，新來的', '林', null]) await add('會議', { 名稱: '會', 參加的人 })
  expect(await ok('GET', url('tables', '會議', 'advice'))).toEqual([{ connect: { field: '參加的人', to: '同仁', values: 5, found: 3, example: '小美', many: true } }])
  const at = (...more: string[]) => url('tables', '會議', 'fields', '參加的人', 'connect', ...more)
  expect(await ok('POST', at('preview'), { to: '同仁' })).toMatchObject({ found: 1, several: 2 })
  expect(await ok('POST', at('preview'), { to: '同仁', many: true })).toMatchObject({ found: 5, several: 0, missing: { rows: 2, values: 2 } })
  const same = [{ value: '林', id: ids['小林']! }]
  expect((await send('POST', at(), { to: '同仁', many: true, same })).body.error).toContain('1 筆對不到')
  await ok('POST', at(), { to: '同仁', many: true, add: true, same })
  expect((await meta('會議')).fields.find((f) => f.name === '參加的人')).toMatchObject({ kind: 'links', linkTable: '同仁' })
  const people = async () => (await query('會議')).rows.map((r) => (r.labels['參加的人'] ?? '').split('\n').filter(Boolean).toSorted())
  expect(await people()).toEqual([['小美', '阿德'], ['小林'], ['小美', '新來的', '阿德'].toSorted(), ['小林'], []])
  expect((await query('同仁')).total).toBe(4)
})

test('反悔時改回自己打字：名稱與帶出來的內容都留著，對方那張表不動', async () => {
  await orders()
  const before = (await query('訂單')).rows.map((r) => [r.values['客戶名稱'], r.values['客戶編號'], r.values['等級'], r.values['金額']])
  await ok('POST', url('tables', '訂單', 'split'), { by: '客戶編號', fields: ['客戶名稱', '等級'], name: '客戶' })
  await ok('PUT', url('tables', '客戶', 'rollups'), { name: '張數', rollup: { table: '訂單', link: '客戶名稱' } })
  const back = () => send('POST', url('tables', '訂單', 'fields', '客戶名稱', 'disconnect'))
  expect((await back()).body.error).toContain('「客戶」正在')
  await ok('DELETE', url('tables', '客戶', 'fields', '張數'))
  expect((await back()).status).toBe(200)
  const t = await meta('訂單')
  expect(Object.fromEntries(t.fields.filter((f) => ['客戶名稱', '客戶編號', '等級'].includes(f.name)).map((f) => [f.name, [f.kind, !!f.lookup, f.options]]))).toEqual({
    客戶名稱: ['text', false, undefined], 客戶編號: ['text', false, undefined], 等級: ['select', false, ['一般', '重要']] })
  const after = (await query('訂單')).rows.map((r) => [r.values['客戶名稱'], r.values['客戶編號'], r.values['等級'], r.values['金額']])
  before[2]![1] = 'C01'
  expect(after).toEqual(before)
  expect((await query('客戶')).total).toBe(2)

  await table('同仁')
  const [a, b] = [(await add('同仁', { 名稱: '小美' })).id, (await add('同仁', { 名稱: '阿德' })).id]
  await table('會議', { name: '誰', kind: 'links', linkTable: '同仁' })
  await add('會議', { 名稱: '一', 誰: `${a}\n${b}` })
  await ok('POST', url('tables', '會議', 'fields', '誰', 'disconnect'))
  expect((await query('會議')).rows[0]!.values['誰']).toBe('小美、阿德')
  expect((await tables()).map((x) => x.name).toSorted()).toEqual(['會議', '同仁', '客戶', '訂單'].toSorted())

  // 有人看不到對方那張表時，寫回來會露出內容。
  await ok('POST', url('tables', '會議', 'fields', '誰', 'connect'), { to: '同仁', many: true })
  const zoe = await signUp('zoe@example.com')
  await ok('POST', url('members'), { email: 'zoe@example.com', access: 'view' })
  const id = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'zoe@example.com').userId
  await ok('PUT', url('members', id, 'limits', '同仁'), { match: 'all', filters: [], hidden: true })
  expect((await send('POST', url('tables', '會議', 'fields', '誰', 'disconnect'))).body.error).toContain('看不到')
  expect((await send('POST', url('tables', '會議', 'fields', '誰', 'disconnect'), undefined, zoe)).status).toBe(403)
  await ok('DELETE', url('members', id))
})

test('改回自己打字可以整次復原：同名的接回原本那一筆，之後打的照名稱對；會弄丟內容時不給復原', async () => {
  await table('客戶', { name: '電話', kind: 'text' }, { name: '等級', kind: 'select', options: ['一般', '重要'] })
  const [x, y, z] = [await add('客戶', { 名稱: '同名', 電話: '1', 等級: '一般' }), await add('客戶', { 名稱: '同名', 電話: '2' }), await add('客戶', { 名稱: '山海', 電話: '3', 等級: '重要' })]
  await table('訂單', { name: '客戶', kind: 'link', linkTable: '客戶' })
  await ok('PUT', url('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['電話', '等級'] })
  const [a, , c] = [await add('訂單', { 名稱: 'A', 客戶: x!.id! }), await add('訂單', { 名稱: 'B', 客戶: y!.id! }), await add('訂單', { 名稱: 'C', 客戶: z!.id! }), await add('訂單', { 名稱: 'D' })]
  const all = async () => (await query('訂單')).rows.map((r) => r.values)
  const before = await all(), was = await meta('訂單')
  const { back } = await ok('POST', url('tables', '訂單', 'fields', '客戶', 'disconnect'))
  expect(back).toMatchObject({ field: '客戶', to: '客戶', many: false, lookups: [{ name: '電話', field: '電話' }, { name: '等級', field: '等級' }] })
  const undo = () => send('POST', url('tables', '訂單', 'reconnect'), back)
  // 原本那一筆刪掉以後只剩另一家同名的，不能接過去；救回來就可以。
  const { undo: restore } = await change('客戶', { remove: [x!.id!] })
  expect((await undo()).body.error).toContain('「客戶」有 1 筆原本挑的，已經從「客戶」刪掉了')
  await change('客戶', restore!)
  // 之後打了名單上沒有的，或改了帶出來的內容，復原會弄丟，所以不給。
  await change('訂單', { update: [{ id: c!.id!, values: { 客戶: '沒有這家' } }] })
  expect((await undo()).body.error).toContain('「客戶」有 1 筆在「客戶」裡對不到')
  await change('訂單', { update: [{ id: c!.id!, values: { 客戶: '山海', 電話: '改過' } }] })
  expect((await undo()).body.error).toContain('「電話」有 1 筆和「客戶」裡的不一樣')
  await change('訂單', { update: [{ id: c!.id!, values: { 電話: '3' } }] })
  const e = await add('訂單', { 名稱: 'E', 客戶: '山海', 電話: '3', 等級: '重要' })
  expect((await undo()).status).toBe(200)
  expect(await all()).toEqual([...before, { ...before[2], id: e.id, 名稱: 'E' }].map((v) => expect.objectContaining(Object.fromEntries(Object.entries(v!).filter(([k]) => k !== 'id')))))
  const shape = (t: Table) => t.fields.map((f) => [f.name, f.kind, f.lookup]).toSorted((p, q) => String(p[0]).localeCompare(String(q[0])))
  const now = await meta('訂單')
  expect(shape(now)).toEqual(shape(was))
  expect(now.layout.order).toEqual(was.fields.map((f) => f.name))
  expect((await undo()).status).toBe(409)
  expect(a.values['客戶']).toBe(x!.id!)

  await table('會議', { name: '誰', kind: 'links', linkTable: '客戶' })
  await add('會議', { 名稱: '一', 誰: `${x!.id!}\n${z!.id!}` }); await add('會議', { 名稱: '二', 誰: y!.id! })
  const pairs = async () => (await query('會議')).rows.map((r) => r.values['誰'])
  const linked = await pairs()
  const many = await ok('POST', url('tables', '會議', 'fields', '誰', 'disconnect'))
  expect(await pairs()).toEqual(['同名、山海', '同名'])
  await ok('POST', url('tables', '會議', 'reconnect'), many.back)
  expect(await pairs()).toEqual(linked)
})

test('名稱只是像的，依內容對得上多少來選；「先不要」與關係圖的位置跟著帳號', async () => {
  await table('廠商名單', { name: '電話', kind: 'text' }); await table('備用廠商')
  for (const 名稱 of ['順發', '冠宇', '安心', '明亮']) await add('廠商名單', { 名稱 })
  for (const 名稱 of ['順發', '其他']) await add('備用廠商', { 名稱 })
  await table('請購單', { name: '承辦廠商', kind: 'text' }, { name: '窗口', kind: 'text' })
  const hint = (field: string) => ok('GET', `${url('hint')}?field=${encodeURIComponent(field)}`).then((r) => r.hint)
  expect(await hint('承辦廠商')).toBeNull()
  for (const v of ['順發', ' 冠宇', '安心', '沒有的', '順發']) await add('請購單', { 名稱: 'x', 承辦廠商: v, 窗口: v })
  const matches = () => ok('GET', url('tables', '請購單', 'fields', '承辦廠商', 'matches'))
  expect(await matches()).toEqual([{ to: '廠商名單', values: 4, found: 3 }, { to: '備用廠商', values: 4, found: 1 }])
  // 名稱相近的有兩張，內容對得上的是廠商名單。
  expect(await hint('承辦廠商')).toEqual({ table: '請購單', field: '承辦廠商', linked: false, to: '廠商名單', values: 4, found: 3 })
  // 名稱完全不像的，光是內容相同不猜。
  expect(await hint('窗口')).toBeNull()

  const advice = () => ok('GET', url('tables', '請購單', 'advice')) as Promise<Advice[]>
  const [first] = await advice()
  expect(first).toMatchObject({ connect: { to: '廠商名單', values: 4, found: 3 } })
  expect(first!.declined).toBeUndefined()
  await ok('POST', url('tables', '請購單', 'advice', 'decline'), { keys: [adviceKey(first!)] })
  expect((await advice())[0]!.declined).toBe(true)

  await ok('POST', url('tables', '請購單', 'fields', '窗口', 'connect'), { to: '廠商名單', acceptLoss: 9 })
  expect(await hint('窗口')).toMatchObject({ to: '廠商名單', linked: true, table: '請購單' })
})

test('雜亂的檔案：畫面判斷的類型與內容，PostgreSQL 都收得下', async () => {
  for (const c of cases) {
    const got = await read(input(c))
    const rows = got.values.map((r) => r.map((v) => v ?? ''))
    const checked = await ok('POST', url('import'), { name: '雜亂', fields: got.header, kinds: got.kinds, rows, check: true, timeZone: 'Asia/Taipei' })
    expect({ name: c.name, blanked: checked.blanked, samples: checked.samples }).toEqual({ name: c.name, blanked: 0, samples: [] })
  }
}, 120_000)

test('匯入與貼上時，名單裡沒有的名稱可以一起加進去', async () => {
  await table('客戶')
  await table('同仁')
  for (const 名稱 of ['山海', '日日', '同名', '同名']) await add('客戶', { 名稱 })
  await add('同仁', { 名稱: '小美' })
  await table('報價', { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '介紹人', kind: 'link', linkTable: '客戶' }, { name: '參與', kind: 'links', linkTable: '同仁' })
  const fields = ['名稱', '客戶', '介紹人', '參與']
  const rows = [['一', ' 山海', '新的A', '小美、阿德'], ['二', '新的a', '', '阿德'], ['三', '同名', '日日', '']]
  const send = (extra: object) => ok('POST', url('tables', '報價', 'import'), { fields, rows, timeZone: 'Asia/Taipei', ...extra })
  const found = [{ field: '客戶', table: '客戶', names: ['新的a'], count: 1, canAdd: true }, { field: '介紹人', table: '客戶', names: ['新的A'], count: 1, canAdd: true }, { field: '參與', table: '同仁', names: ['阿德'], count: 1, canAdd: true }]
  expect(await send({ check: true })).toMatchObject({ blanked: 5, newNames: found })
  expect(await send({ check: true, addNames: true })).toMatchObject({ blanked: 1, newNames: found, samples: [{ row: 3, field: '客戶', value: '同名' }] })
  // 檢查不會真的加進去。
  expect((await query('客戶')).total).toBe(4)
  const done = await send({ check: false, addNames: true, acceptLoss: 1 })
  expect(done.linked.map((l: { table: string; ids: string[] }) => [l.table, l.ids.length])).toEqual([['客戶', 1], ['同仁', 1]])
  const labels = async () => (await query('報價')).rows.map((r) => [r.labels['客戶'], r.labels['介紹人'], r.labels['參與']?.split('\n').toSorted()])
  expect(await labels()).toEqual([['山海', '新的a', ['小美', '阿德'].toSorted()], ['新的a', null, ['阿德']], [null, '日日', undefined]])

  const pasted = { fields: ['名稱', '客戶'], rows: [['四', '新的B'], ['五', '新的b']], timeZone: 'Asia/Taipei' }
  const compared = await ok('POST', url('tables', '報價', 'compare'), pasted)
  expect(compared.newNames).toEqual([{ field: '客戶', table: '客戶', names: ['新的B'], count: 1, canAdd: true }])
  expect(compared.rows.map((r: { bad: number[]; fresh: number[] }) => [r.bad, r.fresh])).toEqual([[[1], [1]], [[1], [1]]])
  expect(await ok('POST', url('tables', '報價', 'paste'), { ...pasted, ids: [], addNames: true })).toMatchObject({ rejected: 0, linked: [{ table: '客戶' }] })
  expect((await query('客戶')).total).toBe(6)

  // 直接貼在表格上：先說缺了哪些，也說得出每一列是哪一筆。
  const first = (await query('報價')).rows[0]!.id!
  const direct = { fields: ['客戶', '介紹人'], ids: [first], rows: [['新的C', '山海'], ['日日', ''], ['新的c', ''], ['同名', '']], timeZone: 'Asia/Taipei' }
  const before = (await query('報價')).total
  const partly = await ok('POST', url('tables', '報價', 'paste'), direct)
  expect(partly).toMatchObject({ rejected: 3, missing: [{ row: 0, field: '客戶' }, { row: 2, field: '客戶' }], newNames: [{ field: '客戶', names: ['新的C'], count: 1, canAdd: true }], samples: [{ field: '客戶', value: '同名' }], linked: [] })
  expect(partly.ids).toEqual([first, expect.any(String), null, null])
  expect((await query('報價')).total).toBe(before + 1)

  // 還有其他一定要填的欄位時加不進去。
  await pool.query(`alter table ${SCHEMA}."同仁" add column "部門" text not null default 'x'; alter table ${SCHEMA}."同仁" alter column "部門" drop default`)
  expect(await ok('POST', url('tables', '報價', 'import'), { fields: ['名稱', '參與'], rows: [['六', '新人']], check: true, addNames: true, timeZone: 'Asia/Taipei' }))
    .toMatchObject({ blanked: 1, newNames: [{ canAdd: false }] })
})

test('匯入留下是誰、從哪個檔案，也能整批改回；別人後來改的與連到的留著', async () => {
  await table('廠商', { name: '地區', kind: 'text' })
  await add('廠商', { 名稱: '山海', 地區: '1' })
  await add('廠商', { 名稱: '日日', 地區: '2' })
  const file = '廠商 12 月.xlsx', load = (rows: string[][], more: object = {}) => ok('POST', url('tables', '廠商', 'import'), { fields: ['名稱', '地區'], rows, match: '名稱', file, check: false, timeZone: 'Asia/Taipei', ...more })
  const recent = (name = '廠商') => ok('GET', url('tables', name, 'history'))
  const start = await query('廠商')
  // 只是檢查時不留紀錄。
  await load([['新的', '9']], { check: true })
  expect((await recent()).imports).toEqual([])
  await load([['山海', '100'], ['日日', '200'], ['甲', '3'], ['乙', '4'], ['丙', '5'], ['丁', '6']])

  const seen = await recent()
  // 整批列一次，不再逐筆列出。
  expect(seen).toMatchObject({ edits: [], added: [{}, {}], imports: [{ by: 'owner@example.com', file, added: 4, updated: 2, names: [{ name: '甲' }, { name: '乙' }, { name: '丙' }, { name: '丁' }], edits: [{ field: '地區', before: '2', after: '200', latest: true }, { before: '1', after: '100' }] }] })
  const all = (await query('廠商')).rows, id = (name: string) => all.find((r) => r.values['名稱'] === name)!.id!
  expect(await ok('GET', url('tables', '廠商', 'rows', id('甲'), 'history'))).toMatchObject([{ action: 'insert', file, by: 'owner@example.com' }])
  expect(await ok('GET', url('tables', '廠商', 'rows', id('山海'), 'history'))).toMatchObject([{ action: 'update', file, changes: [{ after: '100' }] }, { action: 'insert' }])

  // 山海與甲後來有人改過；乙改了又改回來，不算；丙有訂單連到。
  await table('訂單', { name: '廠商', kind: 'link', linkTable: '廠商' })
  await add('訂單', { 名稱: 'S1', 廠商: id('丙') })
  await change('廠商', { update: [{ id: id('山海'), values: { 地區: '101' } }, { id: id('甲'), values: { 地區: '33' } }, { id: id('乙'), values: { 地區: '44' } }] })
  await change('廠商', { update: [{ id: id('乙'), values: { 地區: '4' } }] })
  const batch = seen.imports[0].id
  const done = await ok('POST', url('tables', '廠商', 'history', 'revert'), { id: batch })
  expect(done).toMatchObject({ removed: 2, reverted: 1, changed: 1, linked: 1, cells: 1, first: { name: '山海', field: '地區' } })
  expect((await query('廠商')).rows.map((r) => [r.values['名稱'], r.values['地區']])).toEqual([['山海', '101'], ['日日', '2'], ['甲', '33'], ['丙', '5']])
  // 復原之後，整批又回來。
  await change('廠商', done.undo)
  expect((await query('廠商')).total).toBe(start.total + 4)
  expect((await send('POST', url('tables', '廠商', 'history', 'revert'), { id: '1' })).status).toBe(404)
  expect((await send('POST', url('tables', '訂單', 'history', 'revert'), { id: batch })).status).toBe(404)

  // 順便加進別張表的名稱，那張表也看得到是從哪裡來的；建立新表時也一樣。
  await ok('POST', url('tables', '訂單', 'import'), { fields: ['名稱', '廠商'], rows: [['S2', '戊']], addNames: true, file: '訂單.csv', check: false, timeZone: 'Asia/Taipei' })
  expect((await recent()).imports[0]).toMatchObject({ file: '訂單.csv', added: 1, names: [{ name: '戊' }] })
  await ok('POST', `/api/databases/${db}/import`, { name: '很多', fields: ['a'], kinds: ['text'], rows: Array.from({ length: 6000 }, (_, i) => [`x${i}`]), file: '很多.csv', check: false, timeZone: 'Asia/Taipei' })
  const { imports: [big] } = await recent('很多')
  expect(big).toMatchObject({ file: '很多.csv', added: 6000 })
  expect(await ok('POST', url('tables', '很多', 'history', 'revert'), { id: big.id })).toMatchObject({ removed: 6000, undo: null })
  expect((await query('很多')).total).toBe(0)
  expect((await recent('很多')).imports).toEqual([])
  expect((await send('POST', url('tables', '很多', 'history', 'revert'), { id: big.id })).status).toBe(404)
})

const dist = new URL('../web/dist/', import.meta.url)
test.skipIf(!existsSync(dist))('程式檔可以一直留著，網頁每次都要問，更新後才拿得到新的', async () => {
  const read = async (url: string) => (await app.inject({ url, headers: { host: 'localhost' } })).headers['cache-control']
  const [js] = readdirSync(new URL('assets/', dist))
  expect(await read(`/assets/${js}`)).toBe('public, max-age=31536000, immutable')
  expect(await read('/')).toContain('max-age=0')
  expect(await read('/assets/none.js') ?? '').not.toContain('immutable')
  // 還沒登入也問得到是哪一版，和網頁上寫的一樣。
  const { version } = (await app.inject({ url: '/api/version', headers: { host: 'localhost' } })).json()
  expect(version).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{12}$/), at: expect.stringMatching(/^20\d\d-/) })
  expect((await app.inject({ url: '/', headers: { host: 'localhost' } })).body).toContain(`content="${version.id} ${version.at}`)
})

test('更新前看過的內容被別人改了，就先不寫入；整筆都一樣的重複只算一次', async () => {
  await table('物料', { name: '庫存', kind: 'number' })
  const [a, b] = [await add('物料', { 名稱: '甲', 庫存: '1' }), await add('物料', { 名稱: '乙', 庫存: '2' })]
  const rows = [['甲', '10'], ['甲', '10 '], ['乙', '20'], ['丙', '30']]
  const load = (more: object) => ok('POST', url('tables', '物料', 'import'), { fields: ['名稱', '庫存'], rows, match: '名稱', check: false, timeZone: 'Asia/Taipei', ...more })
  const now = async () => (await query('物料')).rows.map((r) => [r.values['名稱'], r.values['庫存']])
  const { merge } = await load({ check: true })
  // 編號是檔案裡的第幾列，拿掉重複的也不會錯位。
  expect(merge).toMatchObject({ updated: 2, added: 1, repeated: 1, changes: [{ at: 0 }, { at: 2 }], fresh: [3] })
  expect(Object.keys(merge.seen)).toEqual(['0', '2'])
  await change('物料', { update: [{ id: b.id!, values: { 庫存: '5' } }] })
  await add('物料', { 名稱: '丙', 庫存: '3' })
  const before = await now()
  expect(await load({ seen: merge.seen })).toMatchObject({ moved: [2, 3], undo: null })
  expect(await now()).toEqual(before)
  // 不要的那幾列被改了沒有關係；沒有送出看過的內容時，和以前一樣直接寫入。
  expect((await load({ seen: merge.seen, skip: [2, 3] })).moved).toBeUndefined()
  expect(await now()).toEqual([['甲', '10'], ['乙', '5'], ['丙', '3']])
  await remove('物料', a.id!)
  expect(await load({ seen: merge.seen, skip: [2, 3] })).toMatchObject({ moved: [0] })
  expect((await load({})).merge).toMatchObject({ updated: 2, added: 1 })
  // 內容不同的重複還是要人決定。
  expect((await send('POST', url('tables', '物料', 'import'), { fields: ['名稱', '庫存'], rows: [['甲', '1'], ['甲', '2']], match: '名稱', check: true, timeZone: 'Asia/Taipei' })).body.error).toContain('「甲」：第 1、2 筆')
})

test('一筆一筆往下累加：同一天照登記的先後，可以分開算，也能篩選', async () => {
  await ok('POST', url('tables'), { name: '收支', fields: [{ name: '摘要', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '收入', kind: 'number' }, { name: '支出', kind: 'number' }, { name: '卡片', kind: 'text' }] })
  const put = (摘要: string, 日期: string | null, 收入: string | null, 支出: string | null, 卡片: string) => add('收支', { 摘要, 日期, 收入, 支出, 卡片 })
  await put('撥補', '2026-01-02', '1000', null, '甲')
  const b = await put('郵資', '2026-01-05', null, '30.5', '甲')
  await put('茶水', '2026-01-05', null, '100', '乙')
  await put('補登', '2026-01-01', '50', null, '乙')
  await put('沒日期', null, null, '999', '甲')
  const base = { first: '收入', steps: [{ op: '-', field: '支出' }], running: { by: '日期' } }
  const save = (name: string, formula: object, was?: string) => ok('PUT', url('tables', '收支', 'formulas'), { name, was, formula })
  const values = async (name: string) => (await query('收支')).rows.toSorted((a, b) => Number(a.id) - Number(b.id)).map((r) => r.values[name])
  await save('餘額', base)
  // 沒有另外排序時照日期排，補登的在對的位置。
  expect((await query('收支')).rows.map((r) => r.values['摘要'])).toEqual(['補登', '撥補', '郵資', '茶水', '沒日期'])
  expect(await values('餘額')).toEqual(['1050', '1019.5', '919.5', '50', null])
  expect((await ok('POST', url('tables', '收支', 'formulas', 'preview'), base)).map((x: { result: string }) => x.result)).toEqual(['50', '1050', '1019.5'])
  // 改了前面的，後面跟著變；算出來的還能再拿去算。
  await save('狀況', { first: '餘額', steps: [], bands: [{ from: '1000', label: '夠' }], below: '快沒了' })
  await change('收支', { update: [{ id: b.id!, values: { 支出: '130.5' } }] })
  expect(await values('餘額')).toEqual(['1050', '919.5', '819.5', '50', null])
  expect(await values('狀況')).toEqual(['夠', '快沒了', '快沒了', '快沒了', null])
  const low = await query('收支', { filters: [{ field: '餘額', op: 'lt', value: '900' }], sorts: [{ field: '餘額', desc: false }] })
  expect(low.rows.map((r) => r.values['摘要'])).toEqual(['補登', '茶水'])
  // 每張卡分開算，一開始就有 10；欄位改名後照樣算。
  await save('餘額', { ...base, running: { by: '日期', each: '卡片', start: '10' } }, '餘額')
  await ok('PATCH', url('tables', '收支', 'fields', '卡片'), { name: '哪張卡' })
  await ok('PATCH', url('tables', '收支', 'fields', '日期'), { name: '哪天' })
  expect(await values('餘額')).toEqual(['1010', '879.5', '-40', '60', null])
  expect((await send('DELETE', url('tables', '收支', 'fields', '哪天'))).status).toBe(409)
  for (const running of [{ by: '摘要' }, { by: '哪天', each: '沒有' }, { by: '哪天', start: '1); drop' }]) expect((await send('PUT', url('tables', '收支', 'formulas'), { name: 'x', formula: { ...base, running } })).status).toBe(400)
  await ok('DELETE', url('tables', '收支'))
})

test('相差幾天：那一天還空白的算到今天，每次讀取都重算，也能再拿去算、排序與改名', async () => {
  await ok('POST', url('tables'), { name: '報修單', fields: [{ name: '單號', kind: 'text' }, { name: '報修日期', kind: 'date' }, { name: '結案日期', kind: 'date' }] })
  const ago = (days: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(Date.now() - days * 864e5)
  await add('報修單', { 單號: '甲', 報修日期: '2026-01-02', 結案日期: '2026-01-05' })
  const b = await add('報修單', { 單號: '乙', 報修日期: ago(40), 結案日期: null })
  await add('報修單', { 單號: '丙', 報修日期: null, 結案日期: null })
  const save = (name: string, formula: object, was?: string) => send('PUT', url('tables', '報修單', 'formulas'), { name, was, formula })
  const values = async (name: string) => (await query('報修單')).rows.toSorted((a, b) => Number(a.id) - Number(b.id)).map((r) => r.values[name])
  const age = { first: '報修日期', steps: [{ op: 'to', field: '結案日期', untilToday: 'Asia/Taipei' }] }
  // 先看到還沒結案的，才確認得到有沒有算到今天。
  expect((await ok('POST', url('tables', '報修單', 'formulas', 'preview'), age)).map((x: { result: string }) => x.result)).toEqual(['40', '3'])
  expect((await save('已經幾天', age)).status).toBe(200)
  expect(await values('已經幾天')).toEqual(['3', '40', null])
  expect((await save('到今天', { first: '報修日期', steps: [{ op: 'to', untilToday: 'Asia/Taipei' }] })).status).toBe(200)
  expect((await values('到今天'))[1]).toBe('40')
  expect((await save('快慢', { first: '已經幾天', steps: [], bands: [{ from: '30', label: '太久' }], below: '正常' })).status).toBe(200)
  expect(await values('快慢')).toEqual(['正常', '太久', null])
  expect((await query('報修單', { sorts: [{ field: '已經幾天', desc: true }], filters: [{ field: '已經幾天', op: 'gt', value: '1' }] })).rows.map((r) => r.values['單號'])).toEqual(['乙', '甲'])
  await ok('PATCH', url('tables', '報修單', 'fields', '結案日期'), { name: '修好日期' })
  await change('報修單', { update: [{ id: b.id!, values: { 修好日期: ago(38) } }] })
  expect(await values('已經幾天')).toEqual(['3', '2', null])
  // 加幾個月停在月底；沒有寫幾個月的算不出來。滿幾年不到就不算。
  await ok('POST', url('tables'), { name: '校驗', fields: [{ name: '儀器', kind: 'text' }, { name: '上次', kind: 'date' }, { name: '週期', kind: 'number' }] })
  await add('校驗', { 儀器: '甲', 上次: '2026-01-31', 週期: '1' })
  await add('校驗', { 儀器: '乙', 上次: '2024-02-29', 週期: '12' })
  await add('校驗', { 儀器: '丙', 上次: '2026-01-31', 週期: null })
  const put = (name: string, formula: object) => send('PUT', url('tables', '校驗', 'formulas'), { name, formula })
  expect((await put('下次', { first: '上次', steps: [{ op: '+', field: '週期', unit: 'month' }] })).status).toBe(200)
  expect((await put('滿幾年', { first: '上次', steps: [{ op: 'to', field: '下次', unit: 'year' }] })).status).toBe(200)
  expect((await put('滿幾月', { first: '上次', steps: [{ op: 'to', field: '下次', unit: 'month' }] })).status).toBe(200)
  expect((await query('校驗')).rows.map((r) => [r.values['下次'], r.values['滿幾年'], r.values['滿幾月']])).toEqual([['2026-02-28', '0', '0'], ['2025-02-28', '0', '11'], [null, null, null]])
  expect((await put('不行', { first: '週期', steps: [{ op: '+', number: '1', unit: 'month' }] })).status).toBe(400)
  await ok('DELETE', url('tables', '校驗'))
  // 改回只算有結案的，就變成一般的欄位。
  expect((await save('只算結案', { first: '報修日期', steps: [{ op: 'to', field: '修好日期' }] })).status).toBe(200)
  for (const step of [{ op: 'to', untilToday: "x'); drop" }, { op: '+', number: '1', untilToday: 'Asia/Taipei' }, { op: 'to' }]) expect((await save('x', { first: '報修日期', steps: [step] })).status).toBe(400)
  await ok('DELETE', url('tables', '報修單'))
})

test('組成一段文字：換成每一筆的內容，欄位改名、內容改了都跟著變，有空白的先不寫', async () => {
  await ok('POST', url('tables'), { name: '通知', fields: [{ name: '姓名', kind: 'text' }, { name: '生日', kind: 'date' }, { name: '金額', kind: 'number' }] })
  const a = await add('通知', { 姓名: "甲's", 生日: '1990-03-05', 金額: '1234.5' })
  await add('通知', { 姓名: '乙', 生日: '1985-03-01', 金額: '2000' })
  await add('通知', { 姓名: '丙', 生日: '2001-12-31', 金額: null })
  const parts = [{ field: '姓名' }, { text: " 您好，'生日' " }, { field: '生日' }, { text: '，應繳 ' }, { field: '金額' }, { text: ' 元。' }]
  const save = (name: string, formula: object, was?: string) => send('PUT', url('tables', '通知', 'formulas'), { name, was, formula })
  const values = async (more = {}) => (await query('通知', more)).rows.toSorted((x, y) => Number(x.id) - Number(y.id)).map((r) => r.values['話'])
  const text = { parts, timeZone: 'Asia/Taipei' }
  expect((await save('話', { first: '姓名', steps: [], needAll: true, text })).status).toBe(200)
  expect(await values()).toEqual(["甲's 您好，'生日' 1990/03/05，應繳 1,234.5 元。", "乙 您好，'生日' 1985/03/01，應繳 2,000 元。", null])
  await change('通知', { update: [{ id: a.id!, values: { 金額: '10' } }] })
  await ok('PATCH', url('tables', '通知', 'fields', '姓名'), { name: '名字' })
  expect((await values())[0]).toBe("甲's 您好，'生日' 1990/03/05，應繳 10 元。")
  expect((await query('通知', { filters: [{ field: '話', op: 'contains', value: '2,000' }] })).total).toBe(1)
  expect((await save('話', { first: '名字', steps: [], text: { ...text, parts: parts.map((p) => (p.field === '姓名' ? { field: '名字' } : p)) } }, '話')).status).toBe(200)
  expect((await values())[2]).toBe("丙 您好，'生日' 2001/12/31，應繳  元。")
  // 只寫給還有錢沒繳的；條件的欄位改名也跟著改。
  await ok('POST', url('tables', '通知', 'fields'), { name: '還差', kind: 'number' })
  await change('通知', { update: [{ id: a.id!, values: { 還差: '0' } }] })
  const late = (await query('通知')).rows.find((r) => r.values['名字'] === '乙')!
  await change('通知', { update: [{ id: late.id!, values: { 還差: '5' } }] })
  expect((await save('催', { first: '名字', steps: [], text: { ...text, parts: [{ field: '名字' }, { text: '還差錢' }], over: '還差' } })).status).toBe(200)
  await ok('PATCH', url('tables', '通知', 'fields', '還差'), { name: '欠款' })
  expect((await query('通知')).rows.map((r) => r.values['催']).filter(Boolean)).toEqual(['乙還差錢'])
  expect((await send('DELETE', url('tables', '通知', 'fields', '欠款'))).status).toBe(409)
  expect((await save('催二', { first: '名字', steps: [], text: { ...text, parts: [{ field: '名字' }], over: '生日' } })).status).toBeGreaterThanOrEqual(400)
  // 用到的欄位不能刪掉，也不能拿自己來組。
  expect((await send('DELETE', url('tables', '通知', 'fields', '金額'))).status).toBe(409)
  for (const bad of [{ first: '名字', steps: [], text: { ...text, parts: [{ text: '大家好' }] } }, { first: '沒有', steps: [], text: { ...text, parts: [{ field: '沒有' }] } }, { first: '名字', steps: [], text: { timeZone: "x'; drop", parts: [{ field: '名字' }] } }]) expect((await save('x', bad)).status).toBe(400)
  // 不管哪一年，三月的照幾號排。
  const march = (await query('通知', { filters: [{ field: '生日', op: 'during', value: '3 月（每年）' }], sorts: [{ field: '生日', desc: false }] })).rows
  expect(march.map((r) => r.values['名字'])).toEqual(['乙', "甲's"])
  await ok('DELETE', url('tables', '通知'))
})

test('照比例分攤：加起來剛好等於總數，改了一筆其他的也跟著重算', async () => {
  await ok('POST', url('tables'), { name: '分攤', fields: [{ name: '部門', kind: 'text' }, { name: '人數', kind: 'number' }] })
  const a = await add('分攤', { 部門: '甲', 人數: '1' })
  await add('分攤', { 部門: '乙', 人數: '1' })
  await add('分攤', { 部門: '丙', 人數: '1' })
  await add('分攤', { 部門: '丁', 人數: null })
  const save = (name: string, formula: object, was?: string) => send('PUT', url('tables', '分攤', 'formulas'), { name, was, formula })
  const values = async (name: string) => (await query('分攤')).rows.toSorted((x, y) => Number(x.id) - Number(y.id)).map((r) => r.values[name])
  expect((await save('電費', { first: '人數', steps: [], share: '100' })).status).toBe(200)
  expect(await values('電費')).toEqual(['34', '33', '33', null])
  await change('分攤', { update: [{ id: a.id!, values: { 人數: '4' } }] })
  expect(await values('電費')).toEqual(['66', '17', '17', null])
  expect((await query('分攤', { totals: { 電費: 'sum' } })).totals['電費']).toBe('100')
  expect((await save('電費', { first: '人數', steps: [], share: '100.01' }, '電費')).status).toBe(200)
  expect(await values('電費')).toEqual(['66.67', '16.67', '16.67', null])
  // 篩選後只列出其中幾筆，每一筆分到的還是照全部來算。
  expect((await query('分攤', { filters: [{ field: '部門', op: 'is', value: '乙' }] })).rows[0]!.values['電費']).toBe('16.67')
  for (const bad of [{ first: '部門', steps: [], share: '1' }, { first: '人數', steps: [], share: '1); drop' }, { first: '人數', steps: [{ op: '+', number: '1' }], share: '1' }]) expect((await save('x', bad)).status).toBe(400)
  await ok('DELETE', url('tables', '分攤'))
})

test('名單裡有人同名時改用車號對人，換了車的仍然要問是不是同一位', async () => {
  const kinds = ['text', 'text', 'select', 'text'], fields = ['證號', '姓名', '部門', '車號']
  await ok('POST', url('import'), { check: false, timeZone: TZ, name: '車證', fields, kinds, rows: [['行-01', '王一', '行政', 'AAA-1111'], ['行-02', '李二', '行政', 'BBB-2222'], ['業-01', '陳三', '業務', 'CCC-3333'], ['業-02', '林四', '業務', 'DDD-4444'], ['業-03', '王一', '業務', 'EEE-5555']] })
  const ask = (rows: string[][]) => ok('POST', url('tables', '車證', 'compare'), { fields: ['姓名', '部門', '車號'], rows, timeZone: TZ })
  const { key, rows } = await ask([['李二', '行政', 'BBB-9999'], ['陳三', '業務', 'CCC-3333'], ['新人', '行政', 'FFF-6666'], ['王一', '行政', 'AAA-1111']])
  expect(key).toEqual(['車號'])
  expect(rows.map((r: { exact: boolean; matches: Row[] }) => [r.exact, r.matches.map((m) => m.values['證號'])])).toEqual([[false, ['行-02']], [true, ['業-01']], [true, []], [true, ['行-01']]])
  await ok('DELETE', url('tables', '車證'))
  // 紀錄裡同一個人本來就會出現很多次，不用每一筆都問。
  await ok('POST', url('import'), { check: false, timeZone: TZ, name: '訪客', fields: ['單號', '姓名'], kinds: ['text', 'text'], rows: [['1', '甲'], ['2', '甲'], ['3', '甲'], ['4', '乙']] })
  expect((await ok('POST', url('tables', '訪客', 'compare'), { fields: ['單號', '姓名'], rows: [['5', '甲']], timeZone: TZ })).rows[0].matches).toEqual([])
  await ok('DELETE', url('tables', '訪客'))
})
