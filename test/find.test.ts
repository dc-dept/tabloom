import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FindResult, Narrowing } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, reader: string, db: string

async function call<T = any>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, cookie = owner): Promise<T> {
  const res = await tabloom.app.inject({ method, url: encodeURI(`/api${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}
const find = (text: string, near = false, cookie = owner) => call<FindResult>('POST', `/databases/${db}/find`, { text, near }, cookie)
/** 每張表找到的名稱。 */
const names = ({ tables }: FindResult) => Object.fromEntries(tables.map((t) => [t.table, t.rows.map((r) => r.values['姓名'] ?? r.values['廠商'] ?? r.values['卡號'] ?? r.values['品名'])]))
const narrow = (table: string, q: object = {}, cookie = owner) => call<Narrowing[]>('POST', `/databases/${db}/tables/${table}/narrow`, { match: 'all', filters: [], search: '', ...q }, cookie)
const count = async (table: string, filters: object[], search = '') => (await call('POST', `/databases/${db}/tables/${table}/query`, { match: 'all', filters, sorts: [], search, limit: 1, offset: 0 })).total

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await call('POST', '/databases', { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  const table = async (name: string, fields: object[], rows: Record<string, unknown>[]) => {
    await call('POST', `/databases/${db}/tables`, { name, fields })
    const ids: string[] = []
    for (const values of rows) ids.push((await call('POST', `/databases/${db}/tables/${name}/rows`, { values })).id)
    return ids
  }
  const staff = await table('員工', [{ name: '姓名', kind: 'text' }, { name: '部門', kind: 'select', options: ['品保', '業務'] }, { name: '分機', kind: 'text' }],
    [{ 姓名: '王曉明', 部門: '品保', 分機: '1201' }, { 姓名: '王曉明', 部門: '業務', 分機: '1202' }, { 姓名: '陳小華', 部門: '品保', 分機: '1301' }, { 姓名: '林王曉明珠', 部門: '業務', 分機: '1401' }])
  await table('門禁卡', [{ name: '卡號', kind: 'text' }, { name: '持卡人', kind: 'link', linkTable: '員工' }], [{ 卡號: 'C-2041', 持卡人: staff[0] }, { 卡號: 'C-2042', 持卡人: staff[2] }])
  await table('廠商', [{ name: '廠商', kind: 'text' }, { name: '電話', kind: 'text' }], [{ 廠商: '鈺圖精密', 電話: '0912-345-678' }, { 廠商: '晨曦光學', 電話: '02-1234' }, { 廠商: '永圖精密', 電話: '02-9' }])
  await table('設備', [{ name: '品名', kind: 'text' }, { name: '狀態', kind: 'select', options: ['可借用', '維修中', '報廢'] }, { name: '保管人', kind: 'link', linkTable: '員工' }, { name: '購入', kind: 'date' }, { name: '盤點', kind: 'checkbox' }, { name: '序號', kind: 'text' }],
    Array.from({ length: 36 }, (_, i) => ({ 品名: '投影機', 狀態: ['可借用', '維修中', '報廢'][i % 3], 保管人: staff[i % 2 ? 0 : 2], 購入: `${2020 + (i % 4)}-0${1 + (i % 9)}-15`, 盤點: i % 6 === 0, 序號: `S${i}` })))
  reader = await signUp((await call('POST', `/databases/${db}/members`, { email: 'reader@example.com', access: 'view' })).token)
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await tabloom.app.close()
  for (const r of rows) await dropRole(pool, r.username)
  await pool.end()
})

test('一次找遍每張表，最像的在前面，連到它的放後面', async () => {
  const r = await find('王曉明')
  expect(r.how).toBe('exact')
  expect(r.tables.map((t) => [t.table, t.total, t.mentions])).toEqual([['員工', 3, false], ['門禁卡', 1, true], ['設備', 18, true]])
  // 整個名字一樣的在前，只是包含的在後。
  expect(names(r)['員工']).toEqual(['王曉明', '王曉明', '林王曉明珠'])
  expect((await find('廠商')).named).toEqual(['廠商'])
  expect(await find('  ')).toEqual({ how: 'exact', tables: [], named: [], fewer: [], maybe: [], unfinished: [] })
})

test('說到欄位或表格的名稱時，其他的詞符合就好', async () => {
  expect(names(await find('陳小華 分機'))).toEqual({ 員工: ['陳小華'] })
  expect((await find('陳小華 分機')).tables[0]!.search).toBe('陳小華')
  expect(names(await find('廠商 晨曦'))).toEqual({ 廠商: ['晨曦光學'] })
})

test('沒有一模一樣的，才列讀音或寫法很像的，而且說清楚', async () => {
  for (const [typed, table, name] of [['玉圖精密', '廠商', '鈺圖精密'], ['陳曉樺', '員工', '陳小華'], ['0912345678', '廠商', '鈺圖精密'], ['０９１２－３４５', '廠商', '鈺圖精密'], ['c2041', '門禁卡', 'C-2041'], ['晨曦光電', '廠商', '晨曦光學'], ['晨曦學光', '廠商', '晨曦光學']] as const) {
    const r = await find(typed)
    expect([typed, names(r)]).toEqual([typed, { [table]: [name] }])
    if (typed !== '０９１２－３４５') expect(r.how).toBe('near')
  }
  // 編號差一個數字就是另一個，不能拿來充數。
  expect(names(await find('C-2049'))).toEqual({})
  // 打得完全正確時不混進很像的；想看可以另外要。
  expect(names(await find('陳小華', true))).toMatchObject({ 員工: ['陳小華'] })
  expect((await find('a.*+?(b')).tables).toEqual([])
})

test('幾個詞沒有同時出現時，說出各有幾筆', async () => {
  expect(await find('陳小華 晨曦光學')).toMatchObject({ tables: [], fewer: [{ without: 0, total: 1 }, { without: 1, total: 20 }] })
  // 只有一種少看法時直接列出來，並猜是在說哪個選項。
  const r = await find('投影機 送修 王曉明')
  expect(r).toMatchObject({ how: 'fewer', fewer: [{ without: 1, total: 18 }], maybe: ['維修中'] })
  expect(r.tables.map((t) => [t.table, t.search])).toEqual([['設備', '投影機 王曉明']])
})

test('列出最能縮小範圍的條件，筆數和按下去之後一樣', async () => {
  const all = await narrow('設備', { search: '投影機' })
  expect(all.length).toBe(3)
  // 每一筆都不同的序號、每一筆都一樣的品名都不能用來縮小。
  expect(all.some((n) => ['序號', '品名'].includes(n.field))).toBe(false)
  for (const n of all) for (const c of n.choices) expect([n.field, c.text, await count('設備', c.filters, '投影機')]).toEqual([n.field, c.text, c.count])
  const next = await narrow('設備', { filters: [{ field: '狀態', op: 'is', value: '維修中' }] })
  expect(next.map((n) => n.field)).not.toContain('狀態')
  expect(next.flatMap((n) => n.choices).every((c) => c.count <= 12)).toBe(true)
  // 「任一條件」再加一個只會變多。
  expect(await narrow('設備', { match: 'any', filters: [{ field: '狀態', op: 'is', value: '維修中' }, { field: '狀態', op: 'is', value: '報廢' }] })).toEqual([])
})

test('看不到的資料不出現，也不算進筆數', async () => {
  const { members } = await call('GET', `/databases/${db}/members`)
  const { userId } = members.find((m: { email: string }) => m.email === 'reader@example.com')
  await call('PUT', `/databases/${db}/members/${userId}/limits/員工`, { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  await call('PUT', `/databases/${db}/members/${userId}/limits/廠商`, { match: 'all', filters: [], hidden: true })
  const r = await find('王曉明', false, reader)
  expect(r.tables.map((t) => [t.table, t.total])).toEqual([['員工', 2]])
  for (const text of ['廠商', '鈺圖精密', '玉圖精密', '陳小華', '陳曉樺', '陳小華 投影機']) {
    const seen = await find(text, false, reader)
    expect([text, seen.named, seen.tables, seen.fewer]).toEqual([text, [], text.includes('投影機') ? expect.anything() : [], text.includes('投影機') ? [{ without: expect.any(Number), total: 36 }] : []])
    expect(JSON.stringify(seen.tables)).not.toContain('陳小華')
  }
  expect(JSON.stringify(await narrow('設備', {}, reader))).not.toContain('陳小華')
})

test('一筆的幾格一起比對，但不會把前一格的尾巴和下一格的開頭當成一個詞', async () => {
  await call('POST', `/databases/${db}/tables`, { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '規格', kind: 'text' }, { name: '說明', kind: 'text' }] })
  for (const values of [{ 品名: '銅軸', 規格: '承座' }, { 品名: '鋼索', 說明: '銅 - 線圈' }]) await call('POST', `/databases/${db}/tables/零件/rows`, { values })
  // 同音、打反、差一個字，都不能跨兩格。
  for (const typed of ['軸成', '同軸成做', '銅軸乘', '承軸座']) expect([typed, names(await find(typed))]).toEqual([typed, {}])
  expect(names(await find('同軸'))).toEqual({ 零件: ['銅軸'] })
  // 中間隔著符號，讀音一樣也找得到。
  expect(names(await find('同線全'))).toEqual({ 零件: ['鋼索'] })
})

test('只有連結、日期、數字的表也找得到，不會說它沒有找完', async () => {
  const [one] = (await call('POST', `/databases/${db}/tables/員工/query`, { match: 'all', filters: [], sorts: [], search: '陳小華', limit: 1, offset: 0 })).rows
  await call('POST', `/databases/${db}/tables`, { name: '值班', fields: [{ name: '誰', kind: 'link', linkTable: '員工' }, { name: '日期', kind: 'date' }, { name: '時數', kind: 'number' }] })
  await call('POST', `/databases/${db}/tables/值班/rows`, { values: { 誰: one.id, 日期: '2026-12-28', 時數: 8 } })
  const r = await find('陳小華')
  expect(r.unfinished).toEqual([])
  expect(r.tables.map((t) => t.table)).toContain('值班')
})
