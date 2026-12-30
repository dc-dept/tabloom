import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { readBooks } from '../shared/givens.ts'
import { trace } from '../shared/lineage.ts'
import { noChoices, planMoving, twinKey, type Choices, type Plan } from '../shared/moving.ts'
import type { ChartData, Database, DatabaseContents, RowPage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/roles.ts'
import { book, purchasing, type Cell } from '../ux/books.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_books'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], owner: string, db: string

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  owner = await signUp('owner@example.com', true)
  await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
})
beforeEach(async () => { await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views; delete from tabloom.history`) })
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const m of rows) await dropRole(pool, m.username)
  await app.close(); await pool.end()
})
const signUp = async (email: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, admin), 'correct horse battery')).token}`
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
const tables = async () => (await ok<DatabaseContents>('GET', url('tables'))).tables
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 200, offset: 0, clock: { today: '2026-12-30', timeZone: 'Asia/Taipei' } }
const query = (name: string, q: object = {}) => ok<RowPage>('POST', url('tables', name, 'query'), { ...everything, ...q })
const bytes = (b: Buffer) => new Uint8Array(b) as Uint8Array<ArrayBuffer>
async function plan(files: Record<string, Buffer>, choices: Partial<Choices> = {}): Promise<Plan> {
  const givens = await readBooks(Object.entries(files).map(([name, b]) => ({ name, bytes: bytes(b) })))
  const lineage = trace(givens)
  return planMoving(lineage, { ...noChoices(), ...choices }, { files: givens.map((g) => g.file) })
}
const keepB = { keep: { [twinKey({ a: 1, b: 6 })]: 6 } }
const move = (p: Plan, more: object = {}) => send('POST', url('books'), { ...p.request, check: false, timeZone: 'Asia/Taipei', ...more })

test('採購的三個檔案：廠商名單不一樣，先請人決定；決定之後只留一份', async () => {
  const before = await plan(purchasing())
  expect(before.waits.map((t) => [t.a, t.b])).toEqual([[1, 6]])
  const p = await plan(purchasing(), keepB)
  expect(p.waits).toEqual([])
  expect(p.tables.map((t) => [t.name, t.rows])).toEqual([['零件', 8], ['採購明細', 24], ['廠商通訊錄', 5]])
  expect(p.copies).toEqual([{ id: 1, of: 6 }])
  expect(p.stuck).toEqual([])
  expect(p.views.map((v) => [v.name, v.table, v.wrong])).toEqual([['料號彙總', '採購明細', []], ['狀態對照', '採購明細', []]])
})

test('搬進來之後，每一格和 Excel 一樣；改了單價，金額和彙總都跟著變', async () => {
  const p = await plan(purchasing(), keepB), { status, body } = await move(p)
  expect(body.error).toBeUndefined(); expect(status).toBe(200)
  expect(body.tables).toEqual([{ name: '零件', rows: 8 }, { name: '採購明細', rows: 24 }, { name: '廠商通訊錄', rows: 5 }])
  const all = await tables(), orders = all.find((t) => t.name === '採購明細')!
  expect(orders.layout.order).toEqual(['id', '單號', '日期', '料號', '品名', '單價', '數量', '金額', '狀態'])
  const source = (await plan(purchasing(), keepB)).tables.find((t) => t.name === '採購明細')!
  const { rows } = await query('採購明細', { sorts: [{ field: '單號', desc: false }] })
  expect(rows.slice(0, 5).map((r) => ['單號', '日期', '料號', '單價', '數量', '金額', '狀態'].map((f) => String(Number.isNaN(Number(r.values[f])) ? r.values[f] : Number(r.values[f])))))
    .toEqual(source.sample.map((r) => [0, 1, 2, 4, 5, 6, 7].map((i) => String(Number.isNaN(Number(r[i])) ? r[i] : Number(r[i])))))
  expect(orders.views.map((v) => [v.name, v.kind])).toEqual(expect.arrayContaining([['料號彙總', 'grid'], ['狀態對照', 'chart']]))
  // 狀態對照每一格都和檔案一樣。
  const cross = orders.views.find((v) => v.name === '狀態對照')!.config
  const chart = await ok<ChartData>('POST', url('tables', '採購明細', 'chart'), { match: 'all', filters: cross.filters, search: '', by: cross.by, chart: { split: cross.chart!.split, total: cross.chart!.total } })
  const sums = orders.views.find((v) => v.name === '料號彙總')!.config, grouped = await query('採購明細', { group: sums.group, folded: true, totals: sums.totals })
  const given = await readBooks(Object.entries(purchasing()).map(([name, b]) => ({ name, bytes: bytes(b) }))), said = (sheet: string) => given.find((g) => g.sheet === sheet)!.lists[0]!.rows
  expect(grouped.groups.map((g) => [g.path[0], Number(g.totals.數量), Number(g.totals.金額)])).toEqual(said('料號彙總').map((r) => [r[0], Number(r[1]), Number(r[2])]))
  const cell = (part: string, state: string) => Number(chart.cells.find((c) => chart.keys[c.key]!.key === part && chart.splits[c.split]!.key === state)?.value ?? 0)
  expect(said('狀態對照').map((r) => [r[0], cell(r[0]!, '已到貨'), cell(r[0]!, '待出貨')])).toEqual(said('狀態對照').map((r) => [r[0], Number(r[1]), Number(r[2])]))
  // 單價改在零件那一張，明細的金額跟著變。
  const parts = await query('零件', { filters: [{ field: '料號', op: 'is', value: 'P-001' }] })
  await ok('POST', url('tables', '零件', 'changes'), { update: [{ id: parts.rows[0]!.id, values: { 單價: '100' } }] })
  const after = await query('採購明細', { filters: [{ field: '單號', op: 'is', value: 'PO-0001' }] })
  expect(Number(after.rows[0]!.values.金額)).toBe(100 * Number(after.rows[0]!.values.數量))
})

test('先檢查時什麼都不留下；中途有一樣不行，也什麼都不留下', async () => {
  const p = await plan(purchasing(), keepB)
  expect((await move(p, { check: true })).body).toMatchObject({ rows: 37, blanked: 0 })
  expect(await tables()).toEqual([])
  const views = p.request.views.map((v) => ({ ...v, config: { ...v.config, group: '沒有這一欄', by: '沒有這一欄' } }))
  expect((await move({ ...p, request: { ...p.request, views } })).status).toBeGreaterThanOrEqual(400)
  expect(await tables()).toEqual([])
  const { rows } = await pool.query('select 1 from tabloom.history')
  expect(rows).toEqual([])
})

test('整批改回：一次刪掉；有人改過內容就一張都不刪', async () => {
  const p = await plan(purchasing(), keepB), { body } = await move(p)
  const row = (await query('零件')).rows[0]!
  await ok('POST', url('tables', '零件', 'changes'), { update: [{ id: row.id, values: { 單價: '1' } }] })
  const refused = await send('POST', url('books', 'undo'), { tables: body.tables })
  expect(refused).toMatchObject({ status: 409 })
  expect(refused.body.error).toContain('「零件」已經有人改過內容')
  expect(await tables()).toHaveLength(3)
  // 刪除、還救得回來的表格連到這一批時，也說得出是哪一張。
  await ok('POST', url('tables'), { name: '盤點', fields: [{ name: '編號', kind: 'text' }, { name: '零件', kind: 'link', linkTable: '零件' }] })
  await pool.query("delete from tabloom.history where action <> 'import'")
  await ok('DELETE', url('tables', '盤點'))
  const held = await send('POST', url('books', 'undo'), { tables: body.tables })
  expect(held.status).toBe(409); expect(held.body.error).toContain('刪除的「盤點」已經連到這一批')
  expect(await tables()).toHaveLength(3)
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views; delete from tabloom.history`)
  await ok('POST', url('books', 'undo'), { tables: (await move(p)).body.tables })
  expect(await tables()).toEqual([])
  // 改回之後可以再搬一次，名稱不會被占用。
  expect((await move(p)).status).toBe(200)
})

test('每月一欄的改成一格一筆，合計跟著改成自動加總；部門從名冊挑', async () => {
  const months = ['1月', '2月', '3月', '4月'], depts: Cell[][] = [['部門', '主管'], ['業務部', '王小明'], ['研發部', '李大華'], ['行政部', '陳美玲']]
  const files = { '2026 預算.xlsx': book({ sheets: [{ name: '部門', rows: depts }, { name: '預算', rows: [['部門', '主管', ...months, '合計'],
    ...['業務部', '研發部', '行政部'].map((d, i): Cell[] => [d, { f: `VLOOKUP(A${i + 2},部門!A:B,2,0)`, v: depts[i + 1]![1] as string }, ...months.map((_, m) => (i + 1) * 100 + m), { f: `SUM(C${i + 2}:F${i + 2})`, v: (i + 1) * 400 + 6 }])] }] }) }
  const p = await plan(files), budget = p.tables.find((t) => t.name === '預算')!
  expect(budget.long).toEqual({ fields: months, on: true })
  const { body, status } = await move(p)
  expect(body.error).toBeUndefined(); expect(status).toBe(200)
  const { rows } = await query('預算')
  expect(rows.map((r) => [...months, '合計'].map((m) => Number(r.values[m])))).toEqual([1, 2, 3].map((i) => [i * 100, i * 100 + 1, i * 100 + 2, i * 100 + 3, i * 400 + 6]))
  const all = await tables()
  expect(all.map((t) => t.name).toSorted()).toEqual(['部門', '預算', '預算明細'].toSorted())
  expect((await query('預算明細')).rows).toHaveLength(12)
  await ok('POST', url('books', 'undo'), { tables: body.tables })
  expect(await tables()).toEqual([])
})

test('每月一張的接成一張；查不到的補進名冊；彙總只看那一個月，少算的說得出算到第幾筆', async () => {
  const people = [['E1', '甲'], ['E2', '乙']], month = (m: number): Cell[][] => [['單號', '工號', '姓名', '金額'], ...[1, 2, 3, 4].map((i): Cell[] => { const e = m === 2 && i === 4 ? 'E9' : `E${1 + i % 2}`; return [`${m}-${i}`, e, { f: `IFERROR(VLOOKUP(B${i + 1},員工!A:B,2,0),"")`, v: people.find((p) => p[0] === e)?.[1] ?? '' }, m * 100 + i] })]
  const files = { '出差費.xlsx': book({ sheets: [{ name: '1月', rows: month(1) }, { name: '2月', rows: month(2) }, { name: '員工', rows: [['工號', '姓名'], ...people] },
    { name: '一月每人', rows: [['工號', '金額'], ['E1', { f: "SUMIF('1月'!B$2:B$4,A2,'1月'!D$2:D$4)", v: 102 }], ['E2', { f: "SUMIF('1月'!B$2:B$4,A3,'1月'!D$2:D$4)", v: 204 }]] }] }) }
  const before = await plan(files), trips = before.tables.find((t) => t.name === '出差費')!
  expect(trips).toMatchObject({ nodes: [0, 1], rows: 8, by: '月份', links: [{ missing: ['E9'], state: 'off' }], frozen: [{ name: '姓名', why: '有 1 個「工號」在「員工」找不到' }] })
  expect(before.views).toMatchObject([{ name: '一月每人', wrong: [{ row: 'E1', said: '102' }], short: 3 }])
  const p = await plan(files, { link: { [trips.links[0]!.key]: 'add' } }), { body } = await move(p)
  expect(body.error).toBeUndefined()
  // 補進去的還沒有名稱，先用編號認得出來。
  expect((await query('員工')).rows.map((r) => [r.values.工號, r.values.姓名])).toEqual([['E1', '甲'], ['E2', '乙'], ['E9', 'E9']])
  const view = (await tables()).find((t) => t.name === '出差費')!.views.find((v) => v.name === '一月每人')!.config
  const { groups } = await query('出差費', { filters: view.filters, group: view.group, folded: true, totals: view.totals })
  expect(groups.map((g) => [g.path[0], Number(g.totals.金額)])).toEqual([['E1', 206], ['E2', 204]])
})

test('只能看的同事不能搬；能改的可以搬、可以改回自己搬的，別人的不行', async () => {
  const join = async (name: string, access: 'view' | 'edit') => {
    const invited = await ok<{ token: string }>('POST', url('members'), { email: `${name}@example.com`, access })
    return `tabloom_session=${(await auth.acceptInvite(invited.token, 'correct horse battery')).token}`
  }
  const viewer = await join('viewer', 'view'), editor = await join('editor', 'edit')
  const p = await plan(purchasing(), keepB), as = (who: string) => send('POST', url('books'), { ...p.request, check: false, timeZone: 'Asia/Taipei' }, who)
  expect((await as(viewer)).status).toBe(403)
  const { body } = await move(p)
  expect((await send('POST', url('books', 'undo'), { tables: body.tables }, editor)).status).toBe(403)
  expect(await tables()).toHaveLength(3)
  await ok('POST', url('books', 'undo'), { tables: body.tables })
  const own = await as(editor)
  expect(own.body.error).toBeUndefined(); expect(own.status).toBe(200)
  expect((await send('POST', url('books', 'undo'), { tables: own.body.tables }, viewer)).status).toBe(403)
  expect((await send('POST', url('books', 'undo'), { tables: own.body.tables }, editor)).status).toBe(200)
  expect(await tables()).toEqual([])
})
