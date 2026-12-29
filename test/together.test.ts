import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Row } from '../shared/types.ts'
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
const query = (table: string, more: object = {}) => call('POST', `/tables/${table}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0, ...more })
const values = async (table: string, name: string, more: object = {}) => (await query(table, more)).rows.map((r: { values: Record<string, unknown> }) => r.values[name])
let firms: string[]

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
  await table('收文', [{ name: '主旨', kind: 'text' }, { name: '收文號', kind: 'text' }], [1, 2, 3].map((n) => ({ 主旨: `x${n}`, 收文號: `收-2026-00${n}` })))
  firms = await table('廠商', [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }], [{ 名稱: '大同', 電話: '02-1' }, { 名稱: '大同', 電話: '02-2' }, { 名稱: '永昌' }])
  await table('採購', [{ name: '單號', kind: 'text' }, { name: '廠商', kind: 'link', linkTable: '廠商' }, { name: '參與', kind: 'links', linkTable: '廠商' }],
    [{ 單號: 'p1', 廠商: firms[0], 參與: `${firms[0]}\n${firms[1]}` }, { 單號: 'p2', 廠商: firms[1], 參與: firms[1] }, { 單號: 'p3', 廠商: firms[2], 參與: firms[2] }])
  await table('資產', [{ name: '名稱', kind: 'text' }, { name: '編號', kind: 'text' }], ['A1', 'A10', 'A01', 'B-2', 'B2', 'C3', 'C3'].map((c, i) => ({ 名稱: `物${i}`, 編號: c })))
})
afterAll(async () => { await tabloom.app.close(); await pool.end() })

test('幾個人同時登記，每一筆都有自己的號碼', async () => {
  const number = { field: '收文號', prefix: '收-2026-', width: 3 }
  const added = await Promise.all([1, 2, 3, 4, 5].map((n) => call<Row>('POST', '/tables/收文/rows', { values: { 主旨: `同時${n}`, 收文號: '收-2026-004' }, number })))
  expect(added.map((r) => r.values['收文號']).sort()).toEqual(['收-2026-004', '收-2026-005', '收-2026-006', '收-2026-007', '收-2026-008'])
  // 整批補號時，中間有人用掉了一個，就整批往後接。
  const blank = await call<Row>('POST', '/tables/收文/rows', { values: { 主旨: '沒編號' } }), other = await call<Row>('POST', '/tables/收文/rows', { values: { 主旨: '也沒編號' } })
  await call('POST', '/tables/收文/rows', { values: { 主旨: '同事', 收文號: '收-2026-010' } })
  const { rows } = await call('POST', '/tables/收文/changes', { number: [number], update: [blank, other].map((r, i) => ({ id: r.id, values: { 收文號: `收-2026-0${i ? 10 : '09'}` } })) })
  expect(rows.map((r: Row) => r.values['收文號'])).toEqual(['收-2026-011', '收-2026-012'])
  // 每一種各編各的：只有被用掉的那一種往後接，另一種不動。
  const mixed = await call('POST', '/tables/收文/changes', { number: [number, { field: '收文號', prefix: '急-', width: 2 }], update: [{ id: blank.id, values: { 收文號: '收-2026-010' } }, { id: other.id, values: { 收文號: '急-01' } }] })
  expect(mixed.rows.map((r: Row) => r.values['收文號'])).toEqual(['收-2026-013', '急-01'])
  // 自己打的號碼不會被換掉。
  expect((await call<Row>('POST', '/tables/收文/rows', { values: { 主旨: '自己打的', 收文號: '收-2026-004' } })).values['收文號']).toBe('收-2026-004')
})

test('連過來的資料，用兩個欄位連的只算一次', async () => {
  expect(await call('POST', '/tables/廠商/links', { ids: firms.slice(0, 2) })).toEqual({ each: [1, 2], tables: [{ table: '採購', total: 2 }] })
})

test('挑選的時候同事改了內容，就先不合併；再挑一次就可以', async () => {
  const rows = async () => (await query('廠商')).rows as Row[]
  const request = async (values: object, from: Row[]) => ({ keep: firms[1], remove: [firms[0]], values, seen: Object.fromEntries(from.map((r) => [r.id, r.values])) })
  const before = await rows()
  await call('POST', '/tables/廠商/changes', { update: [{ id: firms[0], values: { 電話: '02-9999' } }] })
  expect((await call('POST', '/tables/廠商/merge', await request({ 名稱: '大同', 電話: '02-1' }, before), 409)).error).toContain('剛被別人改過')
  expect(await values('廠商', '電話')).toEqual(['02-9999', '02-2', null])
  await call('POST', '/tables/廠商/merge', await request({ 名稱: '大同', 電話: '02-9999' }, await rows()))
  expect(await values('廠商', '電話')).toEqual(['02-9999', null])
})

test('編號有兩筆一樣時仍然對得起來，重複的列出來讓人挑', async () => {
  const { key, rows } = await call('POST', '/tables/資產/compare', { fields: ['編號'], rows: ['A1', 'a10', 'B2', 'C3', 'Z9'].map((c) => [c]), timeZone: 'Asia/Taipei' })
  expect(key).toEqual(['編號'])
  expect(rows.map((r: { exact: boolean; matches: Row[] }) => [r.exact, r.matches.length])).toEqual([[true, 1], [true, 1], [true, 1], [true, 2], expect.any(Array)])
})
