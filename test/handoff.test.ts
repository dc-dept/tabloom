import { afterAll, beforeAll, expect, test } from 'vitest'
import { rhythmOf, type Duties, type Guide, type Handed, type Leaving } from '../shared/care/handoff.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import type { Message } from '../server/notify/deliver.ts'
import { Handoff } from '../server/care/handoff.ts'
import { Prefs } from '../server/account/prefs.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, maker: string, helper: string, reader: string, db: string
const ids: Record<string, string> = {}

async function hit<T = any>(cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, status = 200): Promise<T> {
  const res = await tabloom.app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.statusCode, res.body).toBe(status)
  return res.body ? res.json() : null as T
}
const call = <T = any>(cookie: string, method: Parameters<typeof hit>[1], path: string, payload?: object, status = 200) => hit<T>(cookie, method, `/api/databases/${db}${path}`, payload, status)
const make = (cookie: string, name: string) => call(cookie, 'POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }] })
const add = (cookie: string, table: string) => call(cookie, 'POST', `/tables/${table}/rows`, { values: { 名稱: 'x' } })
const clock = { today: new Date().toISOString().slice(0, 10), timeZone: 'UTC' }
const guide = (cookie: string, table: string, status = 200) => call<Guide>(cookie, 'POST', `/tables/${table}/guide`, clock, status)
const leaving = (cookie = owner) => call<Leaving[]>(cookie, 'GET', '/leaving')
const handed = (cookie: string) => call<Handed[]>(cookie, 'GET', '/handed')
const keeper = async (table: string) => (await call<{ who: string }>(owner, 'GET', `/tables/${table}/care`)).who
const active = (who: string, on: boolean) => hit(owner, 'PATCH', `/api/users/${ids[who]}`, { active: on })
const signIn = async (email: string) => `tabloom_session=${(await tabloom.auth.login(email, 'correct horse battery', '')).token}`

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, admin), 'correct horse battery')).token}`
  owner = await signUp('owner@example.com', true); maker = await signUp('maker@example.com'); helper = await signUp('helper@example.com'); reader = await signUp('reader@example.com')
  for (const u of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[u.email.split('@')[0]!] = u.id
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await hit(owner, 'POST', '/api/databases', { name: '測試', host, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, username, password, ssl: 'disable' })).id
  await make(owner, '管理者的')
  for (const [who, access] of [['maker', 'edit'], ['helper', 'edit'], ['reader', 'view']]) await call(owner, 'POST', '/members', { email: `${who}@example.com`, access })
  await make(maker, '進貨'); await make(maker, '盤點')
})
afterAll(async () => { await tabloom.app.close(); await pool.end() })

test('從改過的日子看出多久改一次；看不出來的不猜', () => {
  const from = (start: string, ...gaps: number[]) => { let t = Date.parse(`${start}T00:00:00Z`); return [t, ...gaps.map((g) => (t += g * 86_400_000))].map((x) => new Date(x).toISOString().slice(0, 10)) }
  expect(rhythmOf(from('2026-03-02', 7, 7, 7, 7))).toEqual({ every: 'week', weekday: 1 })
  expect(rhythmOf(from('2026-03-02', 1, 1, 1, 1, 3, 1, 1, 1, 1, 3))).toEqual({ every: 'day' })
  expect(rhythmOf(['2026-01-28', '2026-02-26', '2026-03-30'])).toEqual({ every: 'month', part: 'end' })
  expect(rhythmOf(['2026-01-02', '2026-02-03', '2026-03-05'])).toEqual({ every: 'month', part: 'start' })
  expect(rhythmOf(from('2026-03-02', 1, 1, 1))).toBeNull()
  expect(rhythmOf(from('2026-01-02', 90, 90))).toBeNull()
  expect(rhythmOf(['2026-03-02', '2026-03-20'])).toBeNull()
})

test('看懂這張表：只有能修改、看得到全部的人看得到；數字由現有紀錄算出來', async () => {
  await add(maker, '進貨'); await add(helper, '進貨'); await add(helper, '進貨')
  await call(reader, 'POST', '/tables/進貨/reports', { row: '1', note: '名稱不對' }).catch(() => {})
  const g = await guide(helper, '進貨')
  expect(g).toMatchObject({ total: 3, rhythm: null, others: 0, jobs: [], programs: { names: [], count: 0 } })
  expect(g.weeks).toHaveLength(26)
  expect(g.weeks.at(-1)).toBe(3)
  expect(g.people).toEqual([{ email: 'helper@example.com', n: 2, left: false }, { email: 'maker@example.com', n: 1, left: false }])
  await guide(reader, '進貨', 403)
})

test('由誰負責換成別人時，那個人會知道，看過就不再提', async () => {
  await call(maker, 'PUT', '/tables/盤點/check', { every: 90, who: 'helper@example.com' })
  expect(await handed(helper)).toEqual([{ table: '盤點', from: 'maker@example.com' }])
  expect(await handed(maker)).toEqual([])
  await call(helper, 'POST', '/tables/盤點/handed')
  expect(await handed(helper)).toEqual([])
  // 自己接的不用說。
  await call(maker, 'PUT', '/tables/盤點/check', { every: 90, who: 'maker@example.com' })
  expect(await handed(maker)).toEqual([])
})

test('負責的人停用後先由管理者顧著，不自動換人；只有管理者看得到，由他決定', async () => {
  expect(await hit<Duties>(owner, 'GET', `/api/users/${ids.maker}/duties`)).toEqual({ databases: [], tables: 2, list: [{ database: '測試', tables: ['盤點', '進貨'], more: 0 }] })
  await hit(maker, 'GET', `/api/users/${ids.maker}/duties`, undefined, 403)
  expect(await leaving()).toEqual([])
  await active('maker', false)
  expect(await keeper('進貨')).toBe('owner@example.com')
  expect(await call(owner, 'GET', '/tables/進貨/care')).toMatchObject({ left: 'keeper', mine: true })
  // 改最多次的先建議；沒有人改過的建議管理者自己。
  expect(await leaving()).toEqual([
    { table: '盤點', who: 'maker@example.com', days: null, to: 'owner@example.com', people: expect.any(Array) },
    { table: '進貨', who: 'maker@example.com', days: null, to: 'helper@example.com', people: [{ email: 'helper@example.com', n: 2 }, { email: 'owner@example.com', n: 0 }] },
  ])
  expect(await leaving(helper)).toEqual([])
  await call(helper, 'PUT', '/leaving', { items: [{ table: '進貨', to: 'helper@example.com' }] }, 403)
  // 不能改的人不能接。
  await call(owner, 'PUT', '/leaving', { items: [{ table: '進貨', to: 'reader@example.com' }] }, 409)
  await call(owner, 'PUT', '/leaving', { items: [{ table: '進貨', to: 'helper@example.com' }, { table: '盤點', to: 'owner@example.com' }] })
  expect(await leaving()).toEqual([])
  expect([await keeper('進貨'), await keeper('盤點')]).toEqual(['helper@example.com', 'owner@example.com'])
  expect(await handed(helper)).toEqual([{ table: '進貨', from: 'maker@example.com' }])
  expect(await handed(owner)).toEqual([])
  // 約定過多久確認一次的還在。
  const { tables } = await call(owner, 'GET', '/tables')
  expect(tables.find((t: { name: string }) => t.name === '盤點').check).toMatchObject({ every: 90, mine: true })
  await active('maker', true); maker = await signIn('maker@example.com')
})

test('已經刪除、還能救回的表不算他負責的', async () => {
  await make(maker, '不要的')
  expect((await hit<Duties>(owner, 'GET', `/api/users/${ids.maker}/duties`)).tables).toBe(1)
  await call(maker, 'DELETE', '/tables/不要的')
  expect((await hit<Duties>(owner, 'GET', `/api/users/${ids.maker}/duties`)).tables).toBe(0)
})

test('移除或改成只能看的人，原本負責的表也找得到', async () => {
  await make(maker, '退貨')
  await call(owner, 'PATCH', `/members/${ids.maker}`, { access: 'view' })
  expect((await leaving()).map((l) => [l.table, l.who])).toEqual([['退貨', 'maker@example.com']])
  await call(owner, 'PATCH', `/members/${ids.maker}`, { access: 'edit' })
  await call(owner, 'PUT', '/tables/退貨/check', { every: 90, who: 'maker@example.com' })
  expect(await leaving()).toEqual([])
  await make(maker, '借出')
  await call(owner, 'DELETE', `/members/${ids.maker}`)
  expect((await leaving()).map((l) => [l.table, l.who]).sort()).toEqual([['借出', 'maker@example.com'], ['退貨', 'maker@example.com']])
  await call(owner, 'PUT', '/leaving', { items: ['借出', '退貨'].map((table) => ({ table, to: 'owner@example.com' })) })
})

test('很久沒進來的也會問；說還是由他負責，就隔一陣子才再問', async () => {
  await pool.query(`update tabloom.members set used_on = current_date - 75 where user_id = $1`, [ids.helper])
  expect(await leaving()).toMatchObject([{ table: '進貨', who: 'helper@example.com', days: 75, to: 'owner@example.com' }])
  await call(owner, 'PUT', '/leaving', { items: [{ table: '進貨', to: 'helper@example.com' }] })
  expect(await leaving()).toEqual([])
  expect(await keeper('進貨')).toBe('helper@example.com')
  await pool.query(`update tabloom.prefs set at = now() - interval '100 days' where key like 'stay:%'`)
  expect(await leaving()).toHaveLength(1)
  await pool.query(`update tabloom.members set used_on = current_date where user_id = $1`, [ids.helper])
})

test('寄信提醒：同一件只寄一次，處理好又發生才再寄；沒有代理人就請系統管理員處理', async () => {
  const sent: [string, string][] = [], handoff = new Handoff(pool, new Prefs(pool))
  let broken = false
  const look = async () => { sent.length = 0; await handoff.remind(async (email, _, m) => { if (broken) throw new Error('連不上'); sent.push([email, (m('') as Message).title]) }); return [...sent] }
  expect(await look()).toEqual([])
  await active('helper', false)
  broken = true; expect(await look()).toEqual([])
  broken = false; expect(await look()).toEqual([['owner@example.com', '「測試」有 1 張表要換人負責']])
  expect(await look()).toEqual([])
  await active('helper', true); expect(await look()).toEqual([])
  await active('helper', false); expect(await look()).toHaveLength(1)
  await active('helper', true); helper = await signIn('helper@example.com')

  await call(owner, 'PUT', '/owner', { user: ids.helper })
  expect((await handed(helper)).map((h) => h.from)).toEqual(expect.arrayContaining(['owner@example.com']))
  const all = (await handed(helper)).length
  await call(helper, 'POST', '/tables/進貨/handed')
  expect((await handed(helper)).map((h) => h.table)).not.toContain('進貨')
  expect((await handed(helper)).length).toBe(all - 1)
  await active('helper', false)
  expect(await look()).toEqual([['owner@example.com', '「測試」要有人接手']])
  expect(await hit(owner, 'GET', '/api/questions')).toMatchObject([{ question: 'stuck', manager: 'helper@example.com' }])
  expect(await hit<Duties>(owner, 'GET', `/api/users/${ids.helper}/duties`)).toEqual({ databases: [{ name: '測試', deputy: null }], tables: 0, list: [] })
  expect(await call(owner, 'GET', '/tables/進貨/care')).toMatchObject({ left: 'nobody' })
})
