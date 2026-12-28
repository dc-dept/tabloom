import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { Row, RowPage, Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 測試會清空這個資料庫裡的 tabloom_test schema，不會碰到其他 schema 的表格。
const pool = createPool(process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test')
const SCHEMA = 'tabloom_test'
let app: FastifyInstance

beforeAll(async () => {
  await pool.query(`create schema if not exists ${SCHEMA}`)
  app = await createApp({ pool, schema: SCHEMA })
})
beforeEach(async () => {
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA};
    delete from tabloom_meta.fields where schema_name = '${SCHEMA}'; delete from tabloom_meta.views where schema_name = '${SCHEMA}'`)
})
afterAll(async () => { await app.close(); await pool.end() })

const url = (...parts: string[]) => '/api/' + parts.map(encodeURIComponent).join('/')
async function send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) {
  const res = await app.inject({ method, url: path, payload })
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
const names = (p: RowPage) => p.rows.map((r) => r.values['名稱'])
const meta = async (name: string) => (await ok<Table[]>('GET', url('tables'))).find((t) => t.name === name)!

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
  expect((await send('PATCH', url('tables', '訂單', 'rows', o.id!), { values: { 客戶: '999' } })).status).toBe(409)

  const drop = await send('DELETE', url('tables', '客戶'))
  expect(drop.status).toBe(409)
  expect(drop.body.error).toContain('「訂單」的「客戶」')

  await ok('DELETE', url('tables', '客戶', 'rows', c.id!))
  const after = await query('訂單')
  expect(after.rows[0]!.values['客戶']).toBeNull()
  expect(after.total).toBe(1)
})

test('轉換類型：先告知會遺失的資料，同意後才轉換', async () => {
  await table('t', { name: '數量', kind: 'text' })
  for (const v of ['3', ' 4 ', '五', '', null]) await add('t', { 數量: v })
  const field = url('tables', 't', 'fields', '數量')
  expect(await ok('GET', field + '/conversion?to=number')).toEqual({ total: 3, failing: 1, samples: ['五'] })
  expect((await send('PATCH', field, { kind: 'number' })).status).toBe(409)
  expect((await meta('t')).fields.find((f) => f.name === '數量')!.kind).toBe('text')
  await ok('PATCH', field, { kind: 'number', acceptLoss: 1 })
  expect((await query('t')).rows.map((r) => r.values['數量'])).toEqual(['3', '4', null, null, null])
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
  expect((await send('PATCH', url('tables', 't', 'rows', id), { values: { 級別: 'Z' } })).status).toBe(400)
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
  await ok('PATCH', url('tables', 'people', 'rows', 'a/1'), { values: { code: 'b' } })
  expect((await add('pets', { owner: 'b' })).labels['owner']).toBe('b')
  expect((await send('POST', url('tables', 'people', 'rows'), { values: { code: 'c' } })).body.error).toContain('name')
  expect((await send('PATCH', url('tables', 'people', 'rows', 'b'), { values: { code: 'toolong' } })).status).toBe(400)
  expect((await query('no_key')).rows[0]!.id).toBeNull()
  expect((await send('POST', url('tables', 'no_key', 'rows'), { values: { v: 'x' } })).status).toBe(409)
})

test('只接受允許的主機名稱', async () => {
  const guarded = await createApp({ pool, schema: SCHEMA, allowedHosts: ['localhost'] })
  expect((await guarded.inject({ url: '/api/tables', headers: { host: 'evil.example' } })).statusCode).toBe(403)
  expect((await guarded.inject({ url: '/api/tables', headers: { host: 'localhost:3000' } })).statusCode).toBe(200)
  await guarded.close()
})
