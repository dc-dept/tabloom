import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { ChangeResult, Database, DatabaseContents, Row, RowPage, WideConfig, WideEdit, WidePage, WideResult } from '../shared/types.ts'
import { everyKey, nextKey, periodKey } from '../shared/view/wide.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 寬表畫面：從一張長表排成不同的寬表，直接在格子裡改，存回去仍是一筆一筆。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_relayout_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app']
let auth: Created['auth']
let owner: string, mate: string, mateId: string, db: string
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
const signUp = async (email: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, admin), 'correct horse battery')).token}`
const clock = { today: '2026-03-15', timeZone: 'Asia/Taipei' }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_mate\\_%'`)).rows) await dropRole(pool, r.rolname)
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  owner = await signUp('owner@example.com', true)
  mate = await signUp('mate@example.com')
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'edit' })
  mateId = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email.startsWith('mate')).userId
}, 60_000)
afterAll(async () => { await app.close(); await pool.end() })

const T = '每月費用'
/** 一月兩個部門都有，三月只有業務部；研發部三月另外寫了備註。人資部一筆都沒有。 */
beforeEach(async () => {
  await ok('PUT', url('members', mateId, 'limits', T), { match: 'all', filters: [] }).catch(() => {})
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views; delete from tabloom.limits; delete from tabloom.gates`)
  await pool.query(`grant usage on schema ${SCHEMA} to public`)
  await pool.query(`create table ${SCHEMA}."部門" (id int primary key generated always as identity, "名稱" text not null, "主管" text);
    insert into ${SCHEMA}."部門" ("名稱", "主管") values ('業務部', '林'), ('研發部', '陳'), ('人資部', '王');
    create table ${SCHEMA}."${T}" (id int primary key generated always as identity, "部門" int references ${SCHEMA}."部門", "月份" date, "類別" text, "預算" numeric, "實際" numeric, "備註" text);
    insert into ${SCHEMA}."${T}" ("部門", "月份", "類別", "預算", "實際", "備註") values
      (1, '2026-01-01', '差旅', 100, 90, null), (2, '2026-01-01', '差旅', 200, 210, null), (1, '2026-03-01', '差旅', 120, null, null), (2, '2026-03-01', '差旅', 80, null, '專案延後')`)
  await ok('PATCH', url('tables', T, 'fields', '類別'), { kind: 'select', options: [{ name: '差旅' }, { name: '設備' }] })
  // 重新分享，新建立的表格才有權限。
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'edit' }).catch(() => {})
})

const byMonth: WideConfig = { rows: ['部門'], column: '月份', cells: ['預算'], every: 'month' }
const read = (wide: WideConfig = byMonth, more: object = {}, who?: string) => ok<WidePage>('POST', url('tables', T, 'wide'), { match: 'all', filters: [], search: '', limit: 100, offset: 0, clock, wide, ...more }, who)
const write = (edits: WideEdit[], wide = byMonth, who?: string) => ok<WideResult>('POST', url('tables', T, 'wide', 'changes'), { wide, edits, clock }, who)
const change = (c: object, who?: string) => ok<ChangeResult>('POST', url('tables', T, 'changes'), c, who)
const rows = async (name = T) => (await ok<RowPage>('POST', url('tables', name, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 })).rows
/** 「業務部 100 - 120」這種看得懂的樣子。 */
const shown = (p: WidePage, field = '預算') => p.lines.map((l) => [l.keys.map((k) => k.label ?? k.key ?? '空白').join('/'), ...l.cells.map((c) => (!c ? '-' : c.count > 1 ? `${c.count}筆${c.sums[field]}` : String(c.rows[0]!.values[field] ?? '空')))].join(' '))
const seen = (p: WidePage, r: number, c: number, field = '預算') => { const cell = p.lines[r]!.cells[c]; return cell ? { id: cell.rows[0]!.id!, value: cell.rows[0]!.values[field] ?? null } : null }

test('同一張長表排成不同的寬表；中間沒有資料的月份、名單上還沒有資料的也列出來', async () => {
  const p = await read()
  expect(p.columns.map((c) => c.key)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01'])
  expect(shown(p)).toEqual(['人資部 - - -', '業務部 100 - 120', '研發部 200 - 80'])
  expect(shown(await read({ ...byMonth, only: true }))).toEqual(['業務部 100 120', '研發部 200 80'])
  // 對調；選項裡還沒用過的「設備」也是一欄。
  expect(shown(await read({ rows: ['月份'], column: '部門', cells: ['預算'] }))).toEqual(['2026-01-01 - 100 200', '2026-02-01 - - -', '2026-03-01 - 120 80'])
  expect(shown(await read({ rows: ['部門'], column: '類別', cells: ['預算'] }))).toEqual(['人資部 - -', '業務部 2筆220 -', '研發部 2筆280 -'])
  // 好幾欄當列；每一季一格。
  expect(shown(await read({ rows: ['部門', '類別'], column: '月份', cells: ['預算'], every: 'quarter' }))).toEqual(['業務部/差旅 2筆220', '研發部/差旅 2筆280'])
  // 篩選與搜尋時只列找到的；一次只讀一頁時，總數還是全部。
  expect(shown(await read(byMonth, { search: '業務' }))).toEqual(['業務部 100 - 120'])
  expect(shown(await read(byMonth, { filters: [{ field: '預算', op: 'gt', value: '100' }] }))).toEqual(['業務部 - - 120', '研發部 200 - -'])
  const second = await read(byMonth, { limit: 1, offset: 1 })
  expect([shown(second), second.total]).toEqual([['業務部 100 - 120'], 3])
})

test('帶出來的內容可以跟著列顯示，還沒有資料的那一列也有', async () => {
  await pool.query(`insert into tabloom.fields (database_id, table_name, field_name, kind, options) values ($1, $2, '主管', 'lookup', '{"link":"部門","field":"主管"}')`, [db, T])
  const name = (await ok<DatabaseContents>('GET', url('tables'))).tables.find((t) => t.name === T)!.fields.find((f) => f.lookup)!.name
  const wide = { ...byMonth, rows: ['部門', name] }, p = await read(wide)
  expect(shown(p)).toEqual(['人資部/王 - - -', '業務部/林 100 - 120', '研發部/陳 200 - 80'])
  await write([{ row: p.lines[0]!.keys.map((k) => k.key), column: '2026-02-01', field: '預算', value: '7', seen: null }], wide)
  expect(shown(await read(wide))[0]).toBe('人資部/王 - 7 -')
})

test('空白的格子填了就新增一筆，改就改那一筆，清空後什麼都不剩就刪掉；整批一次復原', async () => {
  await pool.query(`update ${SCHEMA}."${T}" set "類別" = null where id = 3`)
  const p = await read(), key = (r: number) => p.lines[r]!.keys.map((k) => k.key)
  const done = await write([
    { row: key(0), column: '2026-02-01', field: '預算', value: 30, seen: null },
    { row: key(1), column: '2026-01-01', field: '預算', value: '105', seen: seen(p, 1, 0) },
    { row: key(1), column: '2026-03-01', field: '預算', value: null, seen: seen(p, 1, 2) },
    { row: key(2), column: '2026-03-01', field: '預算', value: null, seen: seen(p, 2, 2) },
  ])
  expect([done.skipped, done.taken, done.rejected]).toEqual([0, 0, 0])
  // 研發部三月另外寫了備註，所以只清空，不刪掉那一筆。
  expect(shown(await read())).toEqual(['人資部 - 30 -', '業務部 105 - -', '研發部 200 - 空'])
  expect((await rows()).map((r) => [r.labels.部門, r.values.月份, r.values.預算 === null ? null : Number(r.values.預算), r.values.備註])).toEqual([
    ['業務部', '2026-01-01', 105, null], ['研發部', '2026-01-01', 200, null], ['研發部', '2026-03-01', null, '專案延後'], ['人資部', '2026-02-01', 30, null]])
  const redo = await change(done.undo!)
  expect(shown(await read())).toEqual(['人資部 - - -', '業務部 100 - 120', '研發部 200 - 80'])
  await change(redo.undo!)
  expect(shown(await read())).toEqual(['人資部 - 30 -', '業務部 105 - -', '研發部 200 - 空'])
})

test('一格放兩種內容：同時填只新增一筆，先後填也是同一筆', async () => {
  const wide = { ...byMonth, cells: ['預算', '實際'] }, p = await read(wide), row = p.lines[0]!.keys.map((k) => k.key)
  await write([{ row, column: '2026-02-01', field: '預算', value: 5, seen: null }, { row, column: '2026-02-01', field: '實際', value: 6, seen: null }, { row, column: '2026-03-01', field: '預算', value: 7, seen: null }], wide)
  // 畫面還沒更新就接著填旁邊那一種。
  await write([{ row, column: '2026-03-01', field: '實際', value: 8, seen: null }], wide)
  expect((await rows()).slice(4).map((r) => [Number(r.values.預算), Number(r.values.實際)])).toEqual([[5, 6], [7, 8]])
  // 只清掉其中一種時，另一種留著；兩種都清掉才刪除。
  const now = await read(wide), id = now.lines[0]!.cells[1]!.rows[0]!.id!, count = (await rows()).length
  await write([{ row, column: '2026-02-01', field: '預算', value: null, seen: { id, value: '5' } }], wide)
  expect((await rows()).length).toBe(count)
  await write([{ row, column: '2026-02-01', field: '實際', value: null, seen: { id, value: '6' } }], wide)
  expect((await rows()).length).toBe(count - 1)
})

test('同時有人在改：不蓋掉別人的，也不會多一筆重複的', async () => {
  const p = await read(), row = (r: number) => p.lines[r]!.keys.map((k) => k.key)
  const edit = (value: number): WideEdit => ({ row: row(0), column: '2026-02-01', field: '預算', value, seen: null })
  const both = await Promise.all([write([edit(1)]), write([edit(2)], byMonth, mate)])
  expect(both.map((d) => d.taken).toSorted()).toEqual([0, 1])
  expect((await rows()).filter((r) => r.values.月份 === '2026-02-01').length).toBe(1)
  // 別人先改了內容，或把那一筆搬到別的月份。
  const at = seen(p, 1, 0)!
  await change({ update: [{ id: at.id, values: { 預算: 999 } }] }, mate)
  expect((await write([{ row: row(1), column: '2026-01-01', field: '預算', value: 1, seen: at }])).skipped).toBe(1)
  await change({ update: [{ id: at.id, values: { 預算: 100, 月份: '2026-05-01' } }] }, mate)
  expect((await write([{ row: row(1), column: '2026-01-01', field: '預算', value: 1, seen: at }])).skipped).toBe(1)
  expect(Number((await rows()).find((r) => r.id === at.id)!.values.預算)).toBe(100)
})

test('被篩選藏起來的那一格已經有資料時不新增；好幾筆擠在一格時不亂改', async () => {
  const only = await read(byMonth, { filters: [{ field: '預算', op: 'gt', value: '100' }] })
  expect(only.lines[0]!.cells[0]).toBeNull()
  const done = await write([{ row: only.lines[0]!.keys.map((k) => k.key), column: '2026-01-01', field: '預算', value: 1, seen: null }])
  expect([done.taken, done.undo]).toEqual([1, { update: [], remove: [], restore: [] }])
  const wide: WideConfig = { rows: ['部門'], column: '類別', cells: ['預算'] }, p = await read(wide)
  expect((await write([{ row: p.lines[1]!.keys.map((k) => k.key), column: '差旅', field: '預算', value: 1, seen: null }], wide)).taken).toBe(1)
  expect((await rows()).length).toBe(4)
})

test('貼上的文字照欄位的類型看懂；看不懂的留著原樣並說出來', async () => {
  const p = await read(), row = p.lines[0]!.keys.map((k) => k.key)
  const done = await write([
    { row, column: '2026-01-01', field: '預算', text: '1,200', seen: null }, { row, column: '2026-02-01', field: '預算', text: '很多', seen: null },
    { row, column: '2026-03-01', field: '預算', text: '', seen: null }, { row: ['1'], column: '2026-01-01', field: '預算', text: '', seen: seen(p, 1, 0) },
  ])
  expect([done.rejected, done.samples]).toEqual([1, [{ field: '預算', value: '很多' }]])
  expect(shown(await read())).toEqual(['人資部 1200 - -', '業務部 空 - 120', '研發部 200 - 80'])
})

test('合計連沒有列出來的也算；分頁與固定的篩選，新增的那一筆也放在同一頁', async () => {
  const p = await read({ ...byMonth, cells: ['預算', '實際'] })
  expect([p.lines.map((l) => l.sums.預算 ?? null), p.sums.map((s) => s.預算 ?? null), p.all]).toEqual([[null, '220', '280'], ['300', null, '200'], { 預算: '500', 實際: '300' }])
  const wide: WideConfig = { ...byMonth, sheet: '類別' }, first = await read(wide)
  expect([first.sheets!.map((s) => s.key), first.sheet]).toEqual([['差旅', '設備'], '差旅'])
  const empty = await read(wide, { sheet: '設備' })
  expect([empty.sheet, empty.columns.length, empty.lines.length]).toEqual(['設備', 0, 3])
  // 差旅那一頁已經有的格子，在設備這一頁是空的，填了是另一筆。
  const more = (body: object) => ok<WideResult>('POST', url('tables', T, 'wide', 'changes'), { clock, ...body })
  await more({ wide, sheet: '設備', edits: [{ row: ['1'], column: '2026-01-01', field: '預算', value: 9, seen: null }] })
  expect(shown(await read(wide, { sheet: '設備' }))).toEqual(['人資部 -', '業務部 9', '研發部 -'])
  expect((await more({ wide: byMonth, fixed: [{ field: '類別', value: '設備' }], edits: [{ row: ['2'], column: '2026-01-01', field: '預算', value: 8, seen: null }] })).taken).toBe(0)
  expect(shown(await read(byMonth, { filters: [{ field: '類別', op: 'is', value: '設備' }] }))).toEqual(['業務部 9', '研發部 8'])
  // 日期分頁是一年一頁。
  expect((await read({ rows: ['部門'], column: '類別', cells: ['預算'], sheet: '月份' })).sheets!.map((s) => s.key)).toEqual(['2026-01-01'])
})

test('排班格：一次看一段時間，沒排到的人也列出來；同一格可以再多一筆，時間當欄也排得出來', async () => {
  const wide: WideConfig = { rows: ['部門'], column: '月份', cells: ['備註'], every: 'day', span: 'week', blocks: true }
  const p = await read(wide, { at: '2026-03-01' })
  expect([p.columns[0]!.key, p.columns.length, p.lines.map((l) => l.cells.map((c) => c?.count ?? 0).join(''))]).toEqual(['2026-02-23', 7, ['0000000', '0000001', '0000001']])
  // 沒有說看哪一天時，看今天那一週。
  expect((await read(wide)).columns.at(-1)!.key).toBe('2026-03-15')
  await write([{ row: ['1'], column: '2026-03-01', field: '備註', value: '林', seen: null, more: true }], wide)
  const cell = (await read(wide, { at: '2026-03-01' })).lines[1]!.cells[6]!
  expect([cell.count, cell.rows.map((r) => r.values.備註)]).toEqual([2, [null, '林']])
  await pool.query(`alter table ${SCHEMA}."${T}" add column "開始" timestamptz; update ${SCHEMA}."${T}" set "開始" = '2026-03-10 23:30+08' where id = 1`)
  const timed: WideConfig = { ...wide, column: '開始' }
  expect((await read(timed, { at: '2026-03-10' })).lines[1]!.cells.map((c) => c?.count ?? 0)).toEqual([0, 1, 0, 0, 0, 0, 0])
  expect((await send('POST', url('tables', T, 'wide', 'changes'), { wide: timed, clock, edits: [{ row: ['1'], column: '2026-03-11', field: '備註', value: 'x', seen: null }] })).body.error).toMatch('幾點')
})

test('權限：看不到的列不出現，看不到的欄位讀不到也寫不進去；只能看的人不能改', async () => {
  await ok('PUT', url('members', mateId, 'limits', T), { match: 'all', filters: [{ field: '類別', op: 'is', value: '差旅' }], columns: { 實際: 'hide' } })
  await pool.query(`update ${SCHEMA}."${T}" set "類別" = '設備' where id = 2`)
  expect(shown(await read(byMonth, {}, mate))).toEqual(['人資部 - -', '業務部 100 120', '研發部 - 80'].map((s) => s.replace(' - 80', ' - - 80').replace('100 120', '100 - 120').replace('人資部 - -', '人資部 - - -')))
  expect((await send('POST', url('tables', T, 'wide'), { match: 'all', filters: [], search: '', limit: 10, offset: 0, clock, wide: { ...byMonth, cells: ['實際'] } }, mate)).status).toBe(404)
  // 看不到「實際」的人清空預算，不能連那一筆一起刪掉。
  const p = await read(byMonth, {}, mate)
  await write([{ row: ['1'], column: '2026-01-01', field: '預算', value: null, seen: seen(p, 1, 0) }], byMonth, mate)
  expect((await rows()).find((r: Row) => r.id === '1')!.values).toMatchObject({ 預算: null, 實際: '90' })
  // 存好的畫面用到看不到的欄位時，不說出那一欄；他改了存回去，管理者的也不會少。
  const view = await ok('POST', url('tables', T, 'views'), { kind: 'wide', name: '寬表', config: { match: 'all', filters: [], sorts: [], hidden: [], wide: { ...byMonth, cells: ['預算', '實際'] } } })
  const mine = (await ok<DatabaseContents>('GET', url('tables'), undefined, mate)).tables.find((t) => t.name === T)!.views.find((v) => v.id === view.id)!
  expect(mine.config.wide!.cells).toEqual(['預算'])
  await pool.query(`revoke all on all tables in schema ${SCHEMA} from public`)
})

test('欄位改名跟著改；當成欄的欄位刪掉後請人重新選', async () => {
  const view = await ok('POST', url('tables', T, 'views'), { kind: 'wide', name: '寬表', config: { match: 'all', filters: [], sorts: [], hidden: [], wide: { ...byMonth, cells: ['預算', '實際'] } } })
  const now = async () => (await ok<DatabaseContents>('GET', url('tables'))).tables.find((t) => t.name === T)!.views.find((v) => v.id === view.id)!.config.wide
  await ok('PATCH', url('tables', T, 'fields', '預算'), { name: '預計' })
  await ok('PATCH', url('tables', T, 'fields', '月份'), { name: '哪個月' })
  expect(await now()).toEqual({ ...byMonth, column: '哪個月', cells: ['預計', '實際'] })
  await ok('DELETE', url('tables', T, 'fields', '實際'))
  expect((await now())!.cells).toEqual(['預計'])
  await ok('DELETE', url('tables', T, 'fields', '哪個月'))
  expect(await now()).toBeUndefined()
})

test('寫在同一格的欄位：改名、刪欄位跟著改；看不到的那一段他不知道，存回去也不會少；標準跟著一起讀', async () => {
  const table = async (who?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.find((t) => t.name === T)!
  const set = { id: 's1', name: '費用', parts: [{ field: '預算' }, { field: '實際', before: ' / ' }, { field: '備註', before: '（', after: '）' }] }
  await ok('PUT', url('tables', T, 'sets'), { sets: [set] })
  await ok('PUT', url('tables', T, 'marks'), { marks: [{ field: '實際', op: 'gt', than: { field: '預算' }, color: 7, row: false, says: '超支' }, { field: '備註', op: 'isNot', than: { field: '類別' }, color: 1, row: false }] })
  expect((await table()).sets).toEqual([set])
  expect((await table()).marks[0]!.says).toBe('超支')
  // 格子裡只放備註，要比的「類別」也一起讀，才知道要不要變色。
  expect((await read({ ...byMonth, cells: ['備註'], sets: ['s1'] })).lines[2]!.cells[2]!.rows[0]!.values).toMatchObject({ 備註: '專案延後', 類別: '差旅' })
  // 選項和文字比是不是一樣，和畫面上算的相同。
  const other = (op: string) => ok<RowPage>('POST', url('tables', T, 'query'), { match: 'all', filters: [{ field: '備註', op, than: { field: '類別' } }], sorts: [], search: '', limit: 100, offset: 0 })
  expect([(await other('isNot')).total, (await other('is')).total]).toEqual([4, 0])

  for (const [parts, why] of [[['預算'], '至少要有兩欄'], [['預算', '預算'], '一欄只能在一組裡'], [['預算', 'id'], '不能和別的欄位寫在同一格']] as const) {
    const { status, body } = await send('PUT', url('tables', T, 'sets'), { sets: [{ id: 'x', name: '', parts: parts.map((field) => ({ field })) }] })
    expect([status, body.error]).toEqual([400, expect.stringContaining(why)])
  }
  await ok('PUT', url('members', mateId, 'limits', T), { match: 'all', filters: [], columns: { 實際: 'hide' } })
  const his = await table(mate)
  // 名稱可能說出藏起來的是什麼，所以也不給。
  expect(his.sets).toEqual([{ ...set, name: '', parts: [set.parts[0], set.parts[2]] }])
  // 比的那一欄他看不到，那個顏色也不出現。
  expect(his.marks.map((m) => m.field)).toEqual(['備註'])
  expect((await send('PUT', url('tables', T, 'sets'), { sets: [set] }, mate)).status).toBe(404)
  await ok('PUT', url('tables', T, 'sets'), { sets: his.sets }, mate)
  await ok('PUT', url('tables', T, 'sets'), { sets: [] }, mate)
  expect((await table()).sets).toEqual([{ ...set, parts: [set.parts[0], set.parts[2], set.parts[1]] }])
  await ok('PUT', url('tables', T, 'sets'), { sets: [{ ...set, name: '每月費用', parts: [set.parts[2], set.parts[0]] }] }, mate)
  expect((await table()).sets).toEqual([{ ...set, name: '每月費用', parts: [set.parts[2], set.parts[0], set.parts[1]] }])

  await ok('PATCH', url('tables', T, 'fields', '預算'), { name: '預計' })
  expect((await table()).sets[0]!.parts.map((p) => p.field)).toEqual(['備註', '預計', '實際'])
  await ok('DELETE', url('tables', T, 'fields', '備註'))
  expect((await table()).sets[0]!.parts.map((p) => p.field)).toEqual(['預計', '實際'])
  await ok('DELETE', url('tables', T, 'fields', '實際'))
  expect((await table()).sets).toEqual([])
})

test('修改要先經過同意時，填的格子都送出去等，資料不變', async () => {
  await ok('PUT', url('tables', T, 'gate'), { fields: ['預算'], add: true, del: true, only: null, people: [] })
  const p = await read(byMonth, {}, mate)
  const done = await write([{ row: ['3'], column: '2026-02-01', field: '預算', value: 30, seen: null }, { row: ['1'], column: '2026-01-01', field: '預算', value: null, seen: seen(p, 1, 0) }], byMonth, mate)
  expect(done.proposed).toBe(2)
  expect(shown(await read())).toEqual(['人資部 - - -', '業務部 100 - 120', '研發部 200 - 80'])
})

test('每一段的第一天和 PostgreSQL 算的相同', async () => {
  for (const every of ['day', 'week', 'month', 'quarter', 'year'] as const) {
    const days = everyKey('2024-12-20', '2026-01-10', 'day'), { rows } = await pool.query(`select date_trunc('${every}', d::date::timestamp)::date::text as k from unnest($1::text[]) with ordinality u(d, i) order by i`, [days])
    expect(days.map((d) => periodKey(d, every))).toEqual(rows.map((r) => r.k))
    expect(nextKey(periodKey('2026-12-31', every), every) > '2026-12-31').toBe(true)
  }
})
