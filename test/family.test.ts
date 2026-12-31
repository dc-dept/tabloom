import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { familyOf, topsOf } from '../shared/view/family.ts'
import type { Database, DatabaseContents, FamilyList, FamilyRows, Field, Table } from '../shared/types.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL }), SCHEMA = 'tabloom_family'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, db: string
const cookies: Record<string, string> = {}
async function send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who = 'owner') {
  const res = await made.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookies[who]! } })
  return { status: res.statusCode, body: res.json() }
}
const at = (...parts: string[]) => `/api/databases/${[db, ...parts].map(encodeURIComponent).join('/')}`
const list = async (search = '', who?: string): Promise<FamilyList> => (await send('GET', `${at('tables', '公司', 'family')}?search=${encodeURIComponent(search)}`, undefined, who)).body
const family = async (id: string, who?: string) => send('GET', at('tables', '公司', 'rows', id, 'family'), undefined, who)
const names = (f: FamilyRows) => f.parts.map((p) => [p.table, p.total, p.rows.map((r) => Object.values(r.values).find((v) => typeof v === 'string' && /[甲乙丙]|會/.test(v)))])

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await pool.query(`set search_path to ${SCHEMA};
    create table "公司" (id int generated always as identity primary key, "名稱" text);
    create table "名片" (id int generated always as identity primary key, "姓名" text, "公司" int references "公司"(id));
    create table "紀錄" (id int generated always as identity primary key, "內容" text, "對象" int references "名片"(id), "日期" date);
    create table "公告" (id int generated always as identity primary key, "標題" text);
    insert into "公司" ("名稱") values ('一號'), ('二號'), ('一號');
    insert into "名片" ("姓名", "公司") values ('甲', 1), ('乙', 1), ('丙', 2);
    insert into "紀錄" ("內容", "對象", "日期") values ('甲的會', 1, '2026-01-01'), ('乙的會', 2, '2026-02-01'), ('丙的會', 3, '2026-03-01'); reset search_path`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const { auth } = made
  await auth.acceptInvite(await auth.invite('owner@example.com', true), 'test-password-1')
  const login = async (email: string) => `tabloom_session=${(await auth.startSession((await pool.query('select id::text from tabloom.users where email = $1', [email])).rows[0].id)).token}`
  cookies.owner = await login('owner@example.com')
  const created: Database = (await send('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).body
  db = created.id
  const { body } = await send('POST', at('members'), { email: 'reader@example.com', access: 'view' })
  await auth.acceptInvite(body.token, 'test-password-2')
  cookies.reader = await login('reader@example.com')
}, 60_000)
afterAll(async () => {
  for (const r of (await pool.query('select username from tabloom.members where access is not null')).rows) await dropRole(pool, r.username).catch(() => {})
  await made?.app.close()
  await pool.end().catch(() => {})
})

test('同名的公司各算各的，隔一層的也找得到；日期新的在前面', async () => {
  expect((await list()).rows).toEqual([{ id: '1', label: '一號', counts: [2, 2] }, { id: '3', label: '一號', counts: [0, 0] }, { id: '2', label: '二號', counts: [1, 1] }].toSorted((a, b) => a.label < b.label ? -1 : a.label > b.label ? 1 : Number(a.id) - Number(b.id)))
  expect(names((await family('1')).body)).toEqual([['名片', 2, ['甲', '乙']], ['紀錄', 2, ['乙的會', '甲的會']]])
  expect((await list('丙的')).rows.map((r) => r.id)).toEqual(['2'])
  expect((await list('%')).rows).toEqual([])
  expect((await family('99')).status).toBe(404)
})

test('看不到的名片，連它下面的紀錄都不列、不算，也搜尋不到', async () => {
  const { members } = (await send('GET', at('members'))).body, id = members.find((m: { email: string }) => m.email === 'reader@example.com').userId
  expect((await send('PUT', at('members', id, 'limits', '名片'), { match: 'all', filters: [{ field: '姓名', op: 'isNot', value: '甲' }] })).status).toBe(200)
  expect(names((await family('1', 'reader')).body)).toEqual([['名片', 1, ['乙']], ['紀錄', 1, ['乙的會']]])
  expect((await list('', 'reader')).rows.find((r) => r.id === '1')!.counts).toEqual([1, 1])
  expect((await list('甲', 'reader')).rows).toEqual([])
  // 整張藏起來時，這一組就只剩看得到的，也不說出名稱。
  expect((await send('PUT', at('members', id, 'limits', '名片'), { match: 'all', filters: [], hidden: true })).status).toBe(200)
  const left = await family('1', 'reader')
  expect([left.body.parts, JSON.stringify(left.body).includes('名片')]).toEqual([[], false])
})

test('連到自己、互相連來連去、兩條路都到得了的，每張表只算一次', async () => {
  const field = (name: string, linkTable?: string): Field => ({ name, kind: linkTable ? 'link' : 'text', pgType: 'text', primaryKey: false, readonly: false, required: false, linkTable })
  const table = (name: string, ...links: string[]) => ({ name, primaryKey: 'id', labelField: '名稱', fields: [field('名稱'), ...links.map((l, i) => field(`${l}${i}`, l))] }) as Table
  const all = [table('甲', '丙'), table('乙', '甲', '乙'), table('丙', '乙', '甲'), table('獨立')]
  expect(familyOf(all, '甲').map((p) => p.table.name)).toEqual(['乙', '丙'])
  expect(topsOf(all, '丙').map((t) => t.name).toSorted()).toEqual(['丙', '乙', '甲'].toSorted())
  expect(topsOf(all, '獨立')).toEqual([])
  const { tables }: DatabaseContents = (await send('GET', at('tables'))).body
  expect(topsOf(tables, '紀錄').map((t) => t.name)).toEqual(['公司', '名片'])
})
