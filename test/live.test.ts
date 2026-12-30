import { afterAll, beforeAll, expect, test } from 'vitest'
import type { DatabaseContents, Field } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, db: string

async function call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, status = 200): Promise<T> {
  const res = await tabloom.app.inject({ method, url: encodeURI(`/api/databases/${db}${path}`), payload, headers: { host: 'localhost:3000', cookie: owner } })
  expect(res.statusCode, res.body).toBe(status)
  return res.body ? res.json() : null as T
}
const fields = async (table: string) => (await call<DatabaseContents>('GET', '/tables')).tables.find((t) => t.name === table)!.fields
const field = async (table: string, name: string): Promise<Field | undefined> => (await fields(table)).find((f) => f.name === name)
const query = (table: string, more: object = {}) => call('POST', `/tables/${table}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0, ...more })
const values = async (table: string, name: string, more: object = {}) => (await query(table, more)).rows.map((r: { values: Record<string, unknown> }) => r.values[name])
const amount = { first: '數量', steps: [{ op: '*', field: '單價' }] }
let goods: string[], staff: string[]

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  const made = await tabloom.app.inject({ method: 'POST', url: '/api/databases', headers: { host: 'localhost:3000', cookie: owner }, payload: { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password } })
  db = made.json().id
  const table = async (name: string, fields: object[], rows: Record<string, unknown>[]) => {
    await call('POST', '/tables', { name, fields })
    const ids: string[] = []
    for (const values of rows) ids.push((await call('POST', `/tables/${name}/rows`, { values })).id)
    return ids
  }
  goods = await table('價目', [{ name: '品名', kind: 'text' }, { name: '單價', kind: 'number' }], [{ 品名: '紙', 單價: '100' }, { 品名: '筆', 單價: '12.5' }, { 品名: '尺' }])
  staff = await table('員工', [{ name: '姓名', kind: 'text' }], [{ 姓名: '甲' }, { 姓名: '乙' }])
  await table('訂購', [{ name: '說明', kind: 'text' }, { name: '單位', kind: 'select', options: ['總務', '業務'] }, { name: '品項', kind: 'link', linkTable: '價目' }, { name: '誰', kind: 'link', linkTable: '員工' }, { name: '數量', kind: 'number' }],
    [{ 說明: 'a', 單位: '總務', 品項: goods[0], 誰: staff[0], 數量: '2' }, { 說明: 'b', 單位: '總務', 品項: goods[1], 誰: staff[1], 數量: '4' }, { 說明: 'c', 單位: '業務', 品項: goods[1], 誰: staff[0], 數量: '10' }, { 說明: 'd', 單位: '業務', 品項: goods[2], 誰: staff[0], 數量: '1' }, { 說明: 'e', 數量: '3' }])
  await call('PUT', '/tables/訂購/fields/品項/lookups', { fields: ['單價'] })
})
afterAll(async () => { await tabloom.app.close(); await pool.end() })

test('數量 × 另一張表的單價：看得到算出來的結果，單價改了就跟著變', async () => {
  expect((await call('POST', '/tables/訂購/formulas/preview', amount)).map((s: { result: string }) => s.result)).toEqual(['200', '50.0'].map((r) => String(Number(r))))
  await call('PUT', '/tables/訂購/formulas', { name: '金額', formula: amount })
  expect(await field('訂購', '金額')).toMatchObject({ kind: 'number', readonly: true, live: 'near', formula: amount })
  expect(await values('訂購', '金額')).toEqual(['200', '50', '125', null, null])
  const { rows } = await pool.query(`select from information_schema.columns where table_schema = $1 and table_name = '訂購' and column_name = '金額'`, [SCHEMA])
  expect(rows.length).toBe(0)
  await call('POST', '/tables/價目/changes', { update: [{ id: goods[1], values: { 單價: '20' } }] })
  expect(await values('訂購', '金額')).toEqual(['200', '80', '200', null, null])
})

test('可以排序、篩選、分組加總與下載', async () => {
  expect(await values('訂購', '說明', { sorts: [{ field: '金額', desc: true }] })).toEqual(['a', 'c', 'b', 'd', 'e'])
  expect(await values('訂購', '說明', { filters: [{ field: '金額', op: 'gte', value: '100' }] })).toEqual(['a', 'c'])
  expect((await query('訂購', { totals: { 金額: 'sum' } })).totals.金額).toBe('480')
  const { groups } = await query('訂購', { group: '單位', totals: { 金額: 'sum' } })
  expect(groups.map((g: { totals: Record<string, string> }) => g.totals.金額)).toEqual(['280', '200', null])
  const res = await tabloom.app.inject({ method: 'POST', url: encodeURI(`/api/databases/${db}/tables/訂購/export`), headers: { host: 'localhost:3000', cookie: owner }, payload: { match: 'all', filters: [], sorts: [], search: '', fields: ['說明', '金額'], timeZone: 'Asia/Taipei' } })
  expect(res.body).toContain('a,200')
})

test('可以再統計到另一張表，統計的結果也能拿來算', async () => {
  await call('PUT', '/tables/員工/rollups', { name: '一共', rollup: { table: '訂購', link: '誰', total: { op: 'sum', field: '金額' } } })
  expect(await values('員工', '一共')).toEqual(['400', '80'])
  expect(await values('員工', '姓名', { sorts: [{ field: '一共', desc: false }] })).toEqual(['乙', '甲'])
  await call('PUT', '/tables/員工/formulas', { name: '含稅', formula: { first: '一共', steps: [{ op: '*', number: '1.05' }] } })
  expect(await values('員工', '含稅')).toEqual(['420', '84'])
  expect((await field('員工', '含稅'))?.live).toBe('far')
})

test('用到的欄位不能刪掉或換類型；改名就跟著改', async () => {
  for (const [table, name] of [['價目', '單價'], ['訂購', '單價'], ['訂購', '數量'], ['訂購', '品項'], ['員工', '一共']] as const) {
    expect((await call('DELETE', `/tables/${table}/fields/${name}`, undefined, 409)).error).toMatch(/用「.*」來計算/)
  }
  expect((await call('PUT', '/tables/訂購/fields/品項/lookups', { fields: [] }, 409)).error).toContain('「金額」用「單價」來計算')
  expect((await call('PATCH', '/tables/價目/fields/單價', { kind: 'text' }, 409)).error).toContain('「金額」用「單價」來計算')
  await call('PATCH', '/tables/訂購/fields/數量', { name: '件數' })
  await call('PATCH', '/tables/價目/fields/單價', { name: '定價' })
  expect((await field('訂購', '金額'))?.formula).toEqual({ first: '件數', steps: [{ op: '*', field: '定價' }] })
  expect(await values('訂購', '金額')).toEqual(['200', '80', '200', null, null])
})

test('改名稱、改算式、改成只用自己的欄位再改回來，都算得出來', async () => {
  const live = { first: '件數', steps: [{ op: '*', field: '定價' }] }, own = { first: '件數', steps: [{ op: '*', number: '2' }] }
  await call('PUT', '/tables/訂購/formulas', { name: '應付', was: '金額', formula: live })
  expect(await field('訂購', '金額')).toBeUndefined()
  expect(await values('員工', '一共')).toEqual(['400', '80'])
  await call('PUT', '/tables/訂購/formulas', { name: '應付', was: '應付', formula: own })
  expect((await field('訂購', '應付'))?.live).toBeUndefined()
  expect(await values('訂購', '應付')).toEqual(['4', '8', '20', '2', '6'])
  await call('PUT', '/tables/訂購/formulas', { name: '小計', was: '應付', formula: live })
  expect(await values('訂購', '小計')).toEqual(['200', '80', '200', null, null])
  expect(await values('員工', '含稅')).toEqual(['420', '84'])
  // 算式用到算式：底下那一個改成要讀別張表時，用到它的也一起改成讀取時才算；改回來就都存回資料庫。
  await call('PUT', '/tables/訂購/formulas', { name: '加運費', formula: { first: '小計', steps: [{ op: '+', number: '10' }] } })
  expect((await field('訂購', '加運費'))?.live).toBe('near')
  expect(await values('訂購', '加運費')).toEqual(['210', '90', '210', null, null])
  await call('PUT', '/tables/訂購/formulas', { name: '小計', was: '小計', formula: own })
  expect((await field('訂購', '加運費'))?.live).toBeUndefined()
  expect(await values('訂購', '加運費')).toEqual(['14', '18', '30', '12', '16'])
  await call('PUT', '/tables/訂購/formulas', { name: '小計', was: '小計', formula: live })
  expect(await values('訂購', '加運費')).toEqual(['210', '90', '210', null, null])
  expect((await call('PUT', '/tables/訂購/formulas', { name: '小計', was: '小計', formula: { first: '加運費', steps: [{ op: '+', number: '1' }] } }, 400)).error).toContain('自己')
  await call('DELETE', '/tables/訂購/fields/加運費')
  await call('PUT', '/tables/員工/formulas', { name: '含稅', was: '含稅', formula: { first: '一共', steps: [{ op: '+', number: '1' }] } })
  await call('DELETE', '/tables/員工/fields/含稅')
  // 別張表還在統計它時先擋下，不會連那一欄一起不見。
  expect((await call('DELETE', '/tables/訂購/fields/小計', undefined, 409)).error).toContain('一共')
  await call('DELETE', '/tables/員工/fields/一共')
  await call('DELETE', '/tables/訂購/fields/小計')
  expect(await field('訂購', '小計')).toBeUndefined()
})
