import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Recipe, Scope } from '../shared/measure/recipe.ts'
import type { Database } from '../shared/types.ts'
import { dropRole } from '../server/access/roles.ts'
import { createApp } from '../server/app.ts'
import { Databases } from '../server/database/databases.ts'
import { createPool } from '../server/db.ts'
import { canSee, checkRecipe, recipeText, UNKNOWN, work } from '../server/measure/work.ts'
import { Catalog } from '../server/table/catalog.ts'
import { Meta } from '../server/table/meta.ts'

// 數字的算法：相減、相除，以及每個人只算得到自己看得到的。資料都是編的。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_measure_test', secret = 'x'.repeat(32)
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const clock = { today: '2026-12-31', timeZone: 'Asia/Taipei' }

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string, databases: Databases
const cookies: Record<string, string> = {}, ids: Record<string, string> = {}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function ok<T = any>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object): Promise<T> {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookies.owner! } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
const as = async (name: string) => {
  const { pool: target, schema } = await databases.connect(db, ids[name]!)
  return { target, cat: await Catalog.load(target, schema, new Meta(pool, db, ids[name]!, null, async () => new Map())) }
}
const ask = async (recipe: Recipe, scope: Scope = {}, name = 'owner') => { const { target, cat } = await as(name); return work(target, cat, recipe, scope, clock) }

const shipped = { table: '出貨', total: 'sum', field: '金額', match: 'all', filters: [{ field: '狀態', op: 'is', value: '已出貨' }], date: '出貨日' } as const
const returned = { table: '退貨', total: 'sum', field: '金額', match: 'all', filters: [], date: '退貨時間' } as const
const piece = (p: object) => structuredClone(p) as Recipe['first']
const REVENUE: Recipe = { first: piece(shipped), then: { op: 'minus', piece: piece(returned) } }
const RATE: Recipe = { first: piece(returned), then: { op: 'over', piece: piece(shipped) }, percent: true }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(some|blind|narrow)_'`)).rows) await dropRole(pool, r.rolname)
  const started = await createApp({ pool, secret, url: 'http://localhost:3000' })
  app = started.app
  for (const name of ['owner', 'some', 'blind', 'narrow']) cookies[name] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${name}@example.com`, name === 'owner'), 'correct horse battery')).token}`
  for (const u of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[u.email.split('@')[0]!] = u.id
  // 兩個同名的客戶，不能併成一組。
  await pool.query(`set search_path = ${SCHEMA};
    create table "客戶" (id int primary key generated always as identity, "名稱" text, "地區" text);
    create table "出貨" (id int primary key generated always as identity, "品名" text, "客戶" int references "客戶", "金額" numeric, "狀態" text, "出貨日" date);
    create table "退貨" (id int primary key generated always as identity, "品名" text, "客戶" int references "客戶", "金額" numeric, "狀態" int, "退貨時間" timestamptz);
    insert into "客戶" ("名稱", "地區") values ('山海', '北'), ('日日', '南'), ('山海', '南');
    insert into "出貨" ("品名", "客戶", "金額", "狀態", "出貨日") values
      ('a', 1, 1000.10, '已出貨', '2026-10-05'), ('b', 2, 500, '已出貨', '2026-11-05'), ('c', 1, 700, '已出貨', '2026-12-01'), ('d', 3, 40, '已出貨', '2026-12-31'),
      ('e', 1, 9999, '取消', '2026-12-02'), ('f', 2, null, '已出貨', '2026-12-03'), ('g', 2, 30, '已出貨', null);
    insert into "退貨" ("品名", "客戶", "金額", "退貨時間") values
      ('a', 1, 0.20, '2026-10-20T00:00+08:00'), ('c', 1, 100, '2026-11-30T16:30:00Z'), ('x', null, 50, '2026-09-01T00:00+08:00');
    reset search_path`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const name of ['some', 'blind', 'narrow']) await ok('POST', url('members'), { email: `${name}@example.com`, access: 'view' })
  const limit = (name: string, table: string, rule: object) => ok('PUT', url('members', ids[name]!, 'limits', table), { match: 'all', filters: [], ...rule })
  await limit('some', '出貨', { filters: [{ field: '品名', op: 'is', value: 'a' }] })
  await limit('blind', '退貨', { hidden: true })
  await limit('narrow', '退貨', { columns: { 金額: 'mask' } })
  databases = new Databases(pool, secret, null)
})
afterAll(async () => {
  await databases.close()
  await ok('DELETE', `/api/databases/${db}`)
  await app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

test('相減：小數不失真，沒有日期與沒有填的另外說', async () => {
  expect(await ask(REVENUE)).toMatchObject({ value: '2119.9', pieces: ['2270.10', '150.20'], left: [{ table: '出貨', field: '金額', count: 1 }] })
  // 11/30 16:30 UTC 在台灣已經是 12 月 1 日。
  expect(await ask(REVENUE, { from: '2026-12-01', until: '2027-01-01' })).toEqual({
    value: '640', pieces: ['740', '100'], left: [{ table: '出貨', field: '出貨日', count: 1 }, { table: '出貨', field: '金額', count: 1 }] })
  expect((await ask(REVENUE, { by: { every: 'month' } })).groups).toEqual([
    { label: '2026-09-01', value: '-50', pieces: ['0', '50'] }, { label: '2026-10-01', value: '999.9', pieces: ['1000.10', '0.20'] },
    { label: '2026-11-01', value: '500', pieces: ['500', '0'] }, { label: '2026-12-01', value: '640', pieces: ['740', '100'] }])
})

test('相除：除數是 0、沒有資料，都說原因，不寫成 0', async () => {
  expect(await ask(RATE, { from: '2026-12-01', until: '2027-01-01' })).toMatchObject({ value: '13.5135' })
  expect(await ask(RATE, { from: '2026-09-01', until: '2026-10-01' })).toMatchObject({ value: null, why: 'zero', pieces: ['50', '0'] })
  expect(await ask(REVENUE, { from: '2020-01-01', until: '2020-02-01' })).toMatchObject({ value: null, why: 'none' })
  expect(await ask({ first: piece({ ...shipped, filters: [{ field: '品名', op: 'is', value: 'f' }] }) })).toMatchObject({ value: null, why: 'blank' })
  const each: Recipe = { first: piece(shipped), then: { op: 'over', piece: { table: '出貨', total: 'count', match: 'all', filters: [] } } }
  expect(await ask(each)).toMatchObject({ value: '324.3', pieces: ['2270.10', '7'] })
  expect(await ask({ first: { table: '出貨', total: 'count', match: 'all', filters: [{ field: '品名', op: 'is', value: '沒有' }] } })).toMatchObject({ value: '0' })
})

test('依客戶分組：同名的兩位分開算，由大到小', async () => {
  const { groups, groupCount } = await ask(REVENUE, { by: { field: '客戶' } })
  expect(groupCount).toBe(4)
  expect(groups!.map((g) => [g.label, g.value])).toEqual([['山海', '1599.9'], ['日日', '530'], ['山海', '40'], [null, '-50']])
  expect((await ask(REVENUE, { by: { field: '客戶.地區' } })).groups!.map((g) => [g.label, g.value])).toEqual([['北', '1599.9'], ['南', '570'], [null, '-50']])
  expect(await ask(REVENUE, { filters: [{ field: '客戶.地區', op: 'is', value: '南' }] })).toMatchObject({ value: '570' })
})

test('兩張表湊不起來時直接說，不自己略過', async () => {
  await expect(ask(REVENUE, { by: { field: '狀態' } })).rejects.toThrow('不是同一種內容')
  await expect(ask(REVENUE, { filters: [{ field: '出貨日', op: 'notEmpty' }] })).rejects.toThrow('「退貨」沒有「出貨日」')
  const { date: _, ...undated } = returned
  await expect(ask({ first: piece(shipped), then: { op: 'minus', piece: piece(undated) } }, { by: { every: 'month' } })).rejects.toThrow('沒有說要看哪個日期')
  await expect(ask(REVENUE, { from: '2026-12-32' })).rejects.toThrow('不是正確的日期')
  await expect(ask(REVENUE, { from: '2026-12-02', until: '2026-12-02' })).rejects.toThrow('開始的日期')
})

test('寫錯的算法存不進去', async () => {
  const { cat } = await as('owner'), check = (p: object, more: object = {}) => () => checkRecipe(cat, { first: piece({ ...shipped, ...p }), ...more })
  expect(check({})).not.toThrow()
  expect(check({ field: '品名' })).toThrow('數字的欄位')
  expect(check({ date: '金額' })).toThrow('不是日期')
  expect(check({ total: 'count' })).toThrow('不必選欄位')
  expect(check({ field: undefined })).toThrow('要算哪一欄')
  expect(check({ filters: [{ field: '沒有的', op: 'is', value: '1' }] })).toThrow('沒有「沒有的」')
  expect(check({}, { percent: true })).toThrow('相除')
  expect(recipeText(cat, REVENUE)).toBe('「出貨」「金額」的合計（只算狀態是「已出貨」的），減掉「退貨」「金額」的合計')
})

test('只算得到自己看得到的；看不到的和沒有的說法一樣', async () => {
  expect(await ask(REVENUE, {}, 'some')).toMatchObject({ value: '849.9', partial: true })
  expect(await ask(REVENUE)).not.toHaveProperty('partial')
  for (const name of ['blind', 'narrow']) {
    await expect(ask(REVENUE, {}, name)).rejects.toThrow(UNKNOWN)
    expect(canSee((await as(name)).cat, REVENUE)).toBe(false)
  }
  await expect(ask({ first: piece({ ...shipped, table: '沒有這張' }) })).rejects.toThrow(UNKNOWN)
  await expect(ask(REVENUE, {}, 'blind')).rejects.not.toThrow('退貨')
})
