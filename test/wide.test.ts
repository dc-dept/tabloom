import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Advice, ChangeResult, Database, DatabaseContents, Row, RowPage, SpreadSuggestion } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 寬表填寫、底下存成一格一筆。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_wide_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app']
let auth: Created['auth']
let owner: string
let db: string
const signUp = async (email: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, admin), 'correct horse battery')).token}`

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  const { rows } = await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_wide\\_%'`)
  for (const r of rows) await dropRole(pool, r.rolname)
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  owner = await signUp('owner@example.com', true)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
})
beforeEach(async () => { await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views; delete from tabloom.limits`) })
afterAll(async () => { await app.close(); await pool.end() })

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
const T = '2026 部門費用', D = `${T}明細`
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const query = (name: string, q: object = {}, who?: string) => ok<RowPage>('POST', url('tables', name, 'query'), { ...all, ...q }, who)
const change = (name: string, c: object, who?: string) => ok<ChangeResult>('POST', url('tables', name, 'changes'), c, who)
const meta = async (name: string, who?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.find((t) => t.name === name)!
const cells = async (name = T, fields = ['1月', '2月', '3月', '合計'], who?: string) =>
  Object.fromEntries((await query(name, {}, who)).rows.map((r) => [r.values['部門'], fields.map((f) => r.values[f] === null ? null : String(r.values[f]))]))
const stored = async () => (await pool.query(`select d."部門" as part, f."月份"::text as at, f."金額"::text as v from ${SCHEMA}."${D}" f join ${SCHEMA}."${T}" d on d.id = f."部門" order by f."部門", 2`)).rows.map((r) => `${r.part} ${r.at} ${r.v}`)

/** 表名有年份的話，匯入時系統就會自己改好（tidyWide.test.ts）；這裡測的是人自己按，所以先不寫年份。 */
async function wide() {
  await ok('POST', url('import'), { name: '部門費用', fields: ['部門', '負責人', '1月', '2月', '3月', '合計'], kinds: ['text', 'text', 'number', 'number', 'text', 'number'],
    check: false, timeZone: 'Asia/Taipei', rows: [['業務部', '林', '100', '0', '', '100'], ['研發部', '陳', '50', '', '', '50'], ['人資部', '王', '', '', '', '']] })
  await ok('PATCH', url('tables', '部門費用'), { name: T })
}
const suggestion = async () => ((await ok<Advice[]>('GET', url('tables', T, 'advice')))[0] as { spread: SpreadSuggestion }).spread
async function spread(change: (s: SpreadSuggestion) => object = (s) => s) {
  const { table: _, unit: __, ...body } = { ...await suggestion(), ...change(await suggestion()) } as SpreadSuggestion
  return ok('POST', url('tables', T, 'spread'), body)
}

test('認出攤開的月份，先看前後再改；畫面一樣，底下一格一筆', async () => {
  await wide()
  const s = await suggestion()
  expect(s).toMatchObject({ dated: true, by: '月份', name: D, values: [{ measure: '', value: '金額' }], columns: [{ field: '1月', at: '2026-01-01' }, { field: '2月', at: '2026-02-01' }, { field: '3月', at: '2026-03-01' }] })
  const { table: _, unit: __, name: ___, ...body } = s
  expect(await ok('POST', url('tables', T, 'spread', 'preview'), body)).toMatchObject({ rows: 3, cells: 3, link: '部門', totals: [{ field: '合計', value: '金額' }],
    samples: [{ name: '業務部', values: { '1月': '100', '2月': '0', '3月': null } }, { name: '研發部' }, { name: '人資部' }] })
  const before = await cells()
  const views = await ok('POST', url('tables', T, 'views'), { kind: 'grid', name: '有花錢', config: { match: 'all', filters: [{ field: '1月', op: 'gt', value: '60' }], sorts: [], hidden: [] } })
  expect(await spread()).toEqual({ name: D })
  expect(await cells()).toEqual({ ...before, 人資部: [null, null, null, null] })
  // 0 是有填，空白是沒填。
  expect(await stored()).toEqual(['業務部 2026-01-01 100', '業務部 2026-02-01 0', '研發部 2026-01-01 50'])
  const t = await meta(T)
  expect(t.layout.order).toEqual(['id', '部門', '負責人', '1月', '2月', '3月', '合計'])
  expect(t.fields.filter((f) => f.cell).map((f) => [f.name, f.kind, f.readonly])).toEqual([['1月', 'number', false], ['2月', 'number', false], ['3月', 'number', false]])
  expect(t.fields.find((f) => f.name === '合計')!.rollup).toEqual({ table: D, link: '部門', total: { op: 'sum', field: '金額' } })
  // 檢視的條件、排序、合計、搜尋與匯出都照舊。
  expect(t.views.find((v) => v.id === views.id)!.config.filters).toHaveLength(1)
  expect((await query(T, { filters: [{ field: '1月', op: 'gt', value: '60' }] })).rows).toHaveLength(1)
  expect((await query(T, { filters: [{ field: '2月', op: 'empty' }] })).rows.map((r) => r.values['部門'])).toEqual(['研發部', '人資部'])
  expect((await query(T, { sorts: [{ field: '1月', desc: false }] })).rows.map((r) => r.values['部門'])).toEqual(['研發部', '業務部', '人資部'])
  expect((await query(T, { totals: { '1月': 'sum', '3月': 'filled' } })).totals).toEqual({ '1月': '150', '3月': '0' })
  expect((await query(T, { search: '50' })).total).toBe(1)
  // 不再建議一次。
  expect(await ok('GET', url('tables', T, 'advice'))).toEqual([])
})

test('打字、貼上、清空、復原、匯入都寫進明細，修改紀錄寫在原本那一筆', async () => {
  await wide(); await spread()
  const ids = (await query(T)).rows.map((r) => r.id!)
  const edit = await change(T, { update: [{ id: ids[0], values: { '1月': '120', '3月': 7 }, expect: { '1月': '100' } }] })
  expect((await cells())['業務部']).toEqual(['120', '0', '7', '127'])
  await change(T, edit.undo!)
  expect((await cells())['業務部']).toEqual(['100', '0', null, '100'])
  await change(T, { update: [{ id: ids[0], values: { '2月': null } }] })
  expect(await stored()).toEqual(['業務部 2026-01-01 100', '研發部 2026-01-01 50'])

  const pasted = await ok('POST', url('tables', T, 'paste'), { fields: ['1月', '2月', '3月'], ids: ids.slice(1), rows: [['1', '2', '3'], ['4', '', 'x'], ['5', '5', '5']], timeZone: 'Asia/Taipei' })
  expect(pasted.rejected).toBe(1)
  expect(await cells()).toMatchObject({ 研發部: ['1', '2', '3', '6'], 人資部: ['4', null, null, '4'], null: ['5', '5', '5', '15'] })
  await change(T, pasted.undo)
  expect(await cells()).toEqual({ 業務部: ['100', null, null, '100'], 研發部: ['50', null, null, '50'], 人資部: [null, null, null, null] })

  await ok('POST', url('tables', T, 'import'), { fields: ['部門', '1月', '3月'], rows: [['業務部', '9', '9'], ['法務部', '', '8']], match: '部門', check: false, timeZone: 'Asia/Taipei' })
  expect(await cells()).toMatchObject({ 業務部: ['9', null, '9', '18'], 法務部: [null, null, '8', '8'] })

  const history = await ok('GET', url('tables', T, 'rows', ids[0]!, 'history'))
  expect(history.at(-1)).toMatchObject({ action: 'insert', changes: [] })
  expect(history.at(-2).changes).toMatchObject([{ field: '1月', before: '100', after: '120' }, { field: '3月', before: null, after: '7' }])
  // 從明細表那一筆，也查得到在寬表改過什麼，只列那個月的。
  const [first] = (await query(D)).rows
  const from = history.flatMap((h: { changes: { field: string; before: string; after: string }[] }) => h.changes.filter((c) => c.field === '1月').map((c) => [c.before, c.after]))
  expect(first!.values).toMatchObject({ 部門: ids[0], 月份: '2026-01-01' })
  expect((await ok('GET', url('tables', D, 'rows', first!.id!, 'history'))).filter((h: { action: string }) => h.action === 'update').map((h: { changes: { field: string; before: string; after: string }[] }) => h.changes.map((c) => [c.field, c.before, c.after])))
    .toEqual(from.map((x: string[]) => [['金額', ...x]]))
  expect(from).toHaveLength(3)
  // 明細表裡改的，寬表也看得到；同一格不能有兩筆。
  await change(D, { update: [{ id: first!.id, values: { 金額: 77 } }] })
  expect((await cells())['業務部']![0]).toBe('77')
  expect((await send('POST', url('tables', D, 'rows'), { values: { 部門: ids[0], 月份: '2026-01-01', 金額: 1 } })).body.error).toContain('已經有一筆')
})

test('一次改很多筆、貼上很多筆新的，每一格都到明細', async () => {
  await wide(); await spread()
  const rows = (await query(T)).rows
  // 只改月份、和別的欄位一起改，兩種都要對。
  await change(T, { update: rows.map((r, i) => ({ id: r.id!, values: { '1月': 10 + i, '3月': null } })) })
  expect(await cells(T, ['1月', '3月', '合計'])).toMatchObject({ [String(rows[0]!.values['部門'])]: ['10', null, expect.anything()] })
  const { undo } = await change(T, { update: rows.map((r, i) => ({ id: r.id!, values: { 部門: `新${i}`, '2月': 20 + i } })) })
  expect(await cells(T, ['1月', '2月'])).toEqual(Object.fromEntries(rows.map((_, i) => [`新${i}`, [String(10 + i), String(20 + i)]])))
  await change(T, undo!)
  expect(Object.keys(await cells(T, ['1月']))).toEqual(rows.map((r) => r.values['部門']))
  await ok('POST', url('tables', T, 'paste'), { fields: ['部門', '1月'], ids: [], rows: [['甲', '1'], ['乙', '2'], ['丙', '']], timeZone: 'Asia/Taipei' })
  expect(await cells(T, ['1月', '合計'])).toMatchObject({ 甲: ['1', '1'], 乙: ['2', '2'], 丙: [null, null] })
})

test('多一個月不必改表格；明細裡另外寫的備註不會因為清空而消失', async () => {
  await wide(); await spread()
  const id = (await query(T)).rows[0]!.id
  const columns = async () => (await pool.query(`select count(*)::int as n from information_schema.columns where table_schema = $1 and table_name = $2`, [SCHEMA, T])).rows[0].n
  const n = await columns()
  await ok('POST', url('tables', T, 'cells'), { detail: D, name: '4月', at: '2026-04-01', value: '金額' })
  expect(await columns()).toBe(n)
  await change(T, { update: [{ id, values: { '4月': 5 } }] })
  expect((await meta(T)).layout.order).toEqual(['id', '部門', '負責人', '1月', '2月', '3月', '4月', '合計'])
  expect((await cells(T, ['4月', '合計']))['業務部']).toEqual(['5', '105'])
  expect((await send('POST', url('tables', T, 'cells'), { detail: D, name: '四月', at: '2026-04-01', value: '金額' })).body.error).toContain('已經是同一個月份')
  expect((await send('POST', url('tables', T, 'cells'), { detail: D, name: '其他', at: '其他', value: '金額' })).body.error).toContain('看不出')
  expect((await ok('GET', url('tables', T, 'rows', id!, 'history')))[0].changes).toMatchObject([{ field: '4月', after: '5' }])

  await ok('POST', url('tables', D, 'fields'), { name: '備註', kind: 'text' })
  const april = (await query(D, { filters: [{ field: '金額', op: 'is', value: '5' }] })).rows[0]!
  await change(D, { update: [{ id: april.id, values: { 備註: '尾款' } }] })
  await change(T, { update: [{ id, values: { '4月': null } }] })
  expect((await query(D, { filters: [{ field: '備註', op: 'is', value: '尾款' }] })).rows[0]!.values['金額']).toBeNull()
  // 拿掉一欄只是不顯示。
  await ok('DELETE', url('tables', T, 'fields', '1月'))
  expect((await query(D)).total).toBe(4)
})

test('刪除一筆會連同每個月的內容一起復原，改存前後刪除的也救得回來', async () => {
  await wide()
  const ids = (await query(T)).rows.map((r) => r.id!)
  const early = (await change(T, { remove: [ids[0]!] })).undo!
  await spread()
  await change(T, early)
  expect((await cells())['業務部']).toEqual(['100', '0', null, '100'])
  const { undo } = await change(T, { remove: [ids[0]!] })
  expect(undo).not.toBeNull()
  expect(await stored()).toEqual(['研發部 2026-01-01 50'])
  await change(T, undo!)
  expect((await cells())['業務部']).toEqual(['100', '0', null, '100'])
  const late = (await change(T, { remove: [ids[1]!] })).undo!
  await ok('POST', url('tables', T, 'unspread'), { detail: D })
  await change(T, late)
  expect((await cells())['研發部']!.slice(0, 1)).toEqual(['50'])
})

test('可以改回原本的樣子；放不回來的時候先說明', async () => {
  await wide(); await spread()
  const before = await cells()
  await ok('POST', url('tables', D, 'fields'), { name: '備註', kind: 'text' })
  const back = () => send('POST', url('tables', T, 'unspread'), { detail: D })
  expect((await back()).body.error).toContain('「備註」')
  await ok('DELETE', url('tables', D, 'fields', '備註'))
  const id = (await query(T)).rows[0]!.id
  const extra = await ok<Row>('POST', url('tables', D, 'rows'), { values: { 部門: id, 月份: '2026-04-01', 金額: 1 } })
  expect((await back()).body.error).toContain('「2026-04-01」')
  await change(D, { remove: [extra.id!] })
  expect((await back()).status).toBe(200)
  expect(await cells()).toEqual(before)
  const t = await meta(T)
  expect(t.layout.order).toEqual(['id', '部門', '負責人', '1月', '2月', '3月', '合計'])
  expect(t.fields.filter((f) => f.cell || f.rollup)).toEqual([])
  expect(t.fields.find((f) => f.name === '合計')!.formula!.steps).toHaveLength(2)
  expect(await meta(D)).toBeUndefined()
})

test('明細表的欄位不能拆掉，改名會跟著走，刪除原本的表會一起刪', async () => {
  await wide(); await spread()
  for (const f of ['部門', '月份', '金額']) expect((await send('DELETE', url('tables', D, 'fields', f))).body.error).toContain('改回原本')
  expect((await send('DELETE', url('tables', D))).body.error).toContain('存在這裡')
  expect((await send('PATCH', url('tables', D, 'fields', '月份'), { kind: 'text' })).body.error).toContain('存在這裡')
  await ok('PATCH', url('tables', D, 'fields', '金額'), { name: '花費' })
  await ok('PATCH', url('tables', D), { name: '費用明細' })
  await ok('PATCH', url('tables', T, 'fields', '1月'), { name: '一月' })
  await ok('PATCH', url('tables', T), { name: '費用' })
  expect((await cells('費用', ['一月', '合計']))['業務部']).toEqual(['100', '100'])
  await ok('DELETE', url('tables', '費用'))
  expect((await ok<DatabaseContents>('GET', url('tables'))).tables).toEqual([])
})

test('兩種內容、選項、勾選、別張表的名稱；規格表不建議', async () => {
  const make = (name: string, fields: string[], kinds: string[], rows: string[][]) => ok('POST', url('import'), { name, fields, kinds, rows, check: false, timeZone: 'Asia/Taipei' })
  await make('盤點', ['品名', 'Q1 數量', 'Q1 金額', 'Q2 數量', 'Q2 金額', 'Q3 數量', 'Q3 金額'], ['text', ...Array(6).fill('number')], [['筆', '1', '10', '', '20', '3', '']])
  const [{ spread: two }] = await ok('GET', url('tables', '盤點', 'advice'))
  const { table: _, unit: __, ...body } = two
  expect(two).toMatchObject({ dated: false, by: '季', values: [{ measure: '數量', value: '數量' }, { measure: '金額', value: '金額' }] })
  await ok('POST', url('tables', '盤點', 'spread'), body)
  expect((await query('盤點明細')).rows.map((r) => [r.values['季'], r.values['數量'], r.values['金額']])).toEqual([['第1季', 1, 10], ['第2季', null, 20], ['第3季', 3, null]].map((r) => r.map((v) => (typeof v === 'number' ? String(v) : v))))
  const id = (await query('盤點')).rows[0]!.id
  await change('盤點', { update: [{ id, values: { 'Q1 金額': null, 'Q1 數量': null } }] })
  expect((await query('盤點明細')).total).toBe(2)

  await make('值班', ['姓名', '週一', '週二', '週三'], ['text', 'select', 'select', 'select'], [['林', '早', '晚', '']])
  const [{ spread: week }] = await ok('GET', url('tables', '值班', 'advice'))
  await ok('POST', url('tables', '值班', 'spread'), { columns: week.columns, dated: false, by: week.by, values: week.values, name: week.name })
  expect((await meta('值班')).fields.find((f) => f.name === '週三')!.options).toEqual(['早', '晚'])
  await ok('PUT', url('tables', '值班', 'marks'), { marks: [{ field: '週一', op: 'is', value: '早', color: 1, row: false }] })
  expect((await send('PATCH', url('tables', '值班', 'fields', '週三'), { kind: 'select', options: [{ name: '早班', was: '早' }, { name: '晚' }, { name: '大夜' }] })).status).toBe(200)
  expect((await query('值班')).rows[0]!.values).toMatchObject({ 週一: '早班', 週二: '晚', 週三: null })
  expect((await send('POST', url('tables', '值班', 'rows'), { values: { 姓名: '陳', 週一: '沒有' } })).body.error).toContain('不在')

  expect((await meta('值班')).marks).toMatchObject([{ field: '週一', value: '早班' }])
  // 改回以前的內容時，拿掉的選項加回明細那一欄，寬表的欄位都還在。
  const shift = (await query('值班')).rows[0]!.id!
  await ok('POST', url('tables', '值班', 'changes'), { update: [{ id: shift, values: { 週一: '早' } }, { id: shift, values: { 週二: '小夜' } }], revive: true })
  expect((await meta('值班')).fields.map((f) => f.name)).toEqual(['id', '姓名', '週一', '週二', '週三'])
  expect((await meta('值班')).fields.find((f) => f.name === '週三')!.options).toEqual(['早班', '晚', '大夜', '早', '小夜'])
  expect((await query('值班')).rows[0]!.values).toMatchObject({ 週一: '早', 週二: '小夜' })

  await make('門市', ['名稱'], ['text'], [['台北店'], ['台中店'], ['高雄店']])
  await make('庫存', ['品名', '台北店', '台中店', '高雄店'], ['text', 'number', 'number', 'number'], [['筆', '1', '2', '3']])
  expect((await ok('GET', url('tables', '庫存', 'advice')))[0].spread).toMatchObject({ by: '門市', columns: [{ at: '台北店' }, { at: '台中店' }, { at: '高雄店' }] })
  await make('規格', ['型號', '長', '寬', '高', '重量', '電壓'], ['text', ...Array(5).fill('number')], [['A', '1', '2', '3', '4', '5'], ['B', '1', '2', '3', '4', '5']])
  expect(await ok('GET', url('tables', '規格', 'advice'))).toEqual([])
  // 自己挑也可以。
  expect(await ok('POST', url('tables', '規格', 'spread', 'suggest'), { fields: ['長', '寬'] })).toMatchObject({ by: '項目', columns: [{ at: '長' }, { at: '寬' }] })
})

test('有別的東西在用這幾欄時先說明，不會改到一半', async () => {
  await wide()
  await ok('PUT', url('tables', T, 'formulas'), { name: '前兩月', formula: { first: '1月', steps: [{ op: '+', field: '2月' }, { op: '*', number: '2' }] } })
  const { table: _, unit: __, ...body } = await suggestion()
  expect((await send('POST', url('tables', T, 'spread'), body)).body.error).toContain('「前兩月」')
  await ok('DELETE', url('tables', T, 'fields', '前兩月'))
  // 算出來的合計會接著自動加總。
  await ok('DELETE', url('tables', T, 'fields', '合計'))
  await ok('PUT', url('tables', T, 'formulas'), { name: '合計', formula: { first: '1月', steps: [{ op: '+', field: '2月' }] } })
  await ok('POST', url('tables', T, 'spread'), body)
  expect((await meta(T)).fields.find((f) => f.name === '合計')!.rollup).toBeTruthy()
  expect((await cells())['業務部']).toEqual(['100', '0', null, '100'])
})

/** 邀請一位同事，也用他的資料庫角色直接查詢。 */
async function limited(email: string) {
  await ok('POST', url('members'), { email, access: 'edit' })
  const who = await signUp(email)
  const { userId: member } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === email)
  const limit = (name: string, body: object) => ok('PUT', url('members', member, 'limits', name), body)
  const { rows: [m] } = await pool.query('select username from tabloom.members where user_id = $1', [member])
  await pool.query(`grant "${m.username}" to current_user with inherit false, set true`)
  // 寫在連線設定裡，斷線重連後仍然是他的身分。
  const mine = createPool({ connectionString: TEST_URL, max: 1, options: `-c role=${m.username}` })
  return { pool: mine, member, who, limit }
}

test('只看得到部分資料的人，明細也只看得到那幾列；看不到整張表的人看不到明細', async () => {
  await wide(); await spread()
  await ok('POST', url('members'), { email: 'wide@example.com', access: 'edit' })
  const who = await signUp('wide@example.com')
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'wide@example.com')
  const limit = (name: string, body: object) => ok('PUT', url('members', userId, 'limits', name), body)
  expect(Object.keys(await cells(T, ['1月'], who))).toHaveLength(3)
  await limit(T, { match: 'all', filters: [{ field: '部門', op: 'is', value: '研發部' }] })
  expect(await cells(T, ['1月', '合計'], who)).toEqual({ 研發部: ['50', '50'] })
  expect((await query(D, {}, who)).total).toBe(1)
  // 他照樣能填自己的那幾列，刪除也能復原。
  const id = (await query(T, {}, who)).rows[0]!.id!
  const { undo } = await change(T, { update: [{ id, values: { '2月': 6 } }] }, who)
  await change(T, undo!, who)
  const gone = await change(T, { remove: [id] }, who)
  await change(T, gone.undo!, who)
  expect(await cells(T, ['1月'], who)).toEqual({ 研發部: ['50'] })
  // 不能替看不到的列新增明細。
  const other = (await query(T)).rows[0]!.id!
  expect((await send('POST', url('tables', D, 'rows'), { values: { 部門: other, 月份: '2026-05-01', 金額: 1 } }, who)).status).toBeGreaterThanOrEqual(400)

  // 明細不能另外限制，否則寬表上看不到的格子會像空白。
  expect((await send('PUT', url('members', userId, 'limits', D), { match: 'all', filters: [{ field: '金額', op: 'gt', value: '60' }] })).body.error).toMatch('請到「2026 部門費用」設定')
  // 整張明細都不給看時，那幾欄與合計一起消失，也寫不進去。
  await limit(T, { match: 'all', filters: [] })
  await limit(D, { match: 'all', filters: [], hidden: true })
  expect((await meta(T, who)).fields.map((f) => f.name)).toEqual(['id', '部門', '負責人'])
  expect((await send('POST', url('tables', T, 'changes'), { update: [{ id: other, values: { '1月': 1 } }] }, who)).status).toBeGreaterThanOrEqual(400)
  await limit(D, { match: 'all', filters: [] })
  expect(Object.keys(await cells(T, ['1月'], who))).toHaveLength(3)

  await limit(T, { match: 'all', filters: [], hidden: true })
  expect(await meta(T, who)).toBeUndefined()
  expect(await meta(D, who)).toBeUndefined()
  await limit(T, { match: 'all', filters: [] })
  expect((await query(D, {}, who)).total).toBe(3)
  // 有人受限制時不能再改存，因為明細是新的表。
  await ok('POST', url('tables', T, 'unspread'), { detail: D })
  await limit(T, { match: 'all', filters: [{ field: '部門', op: 'is', value: '研發部' }] })
  expect(await ok('GET', url('tables', T, 'advice'))).toMatchObject([{ spread: {} }])
})

test('別張表連到明細時，清空格子不會弄斷那個連結；只能看的人改不了格子', async () => {
  await wide(); await spread()
  await ok('POST', url('tables'), { name: '說明' })
  await ok('POST', url('tables', '說明', 'fields'), { name: '內容', kind: 'text' })
  await ok('POST', url('tables', '說明', 'fields'), { name: '哪一格', kind: 'link', linkTable: D })
  const row = (await query(T)).rows[0]!.id!, cell = (await query(D, { filters: [{ field: '金額', op: 'is', value: '100' }] })).rows[0]!.id!
  await ok('POST', url('tables', '說明', 'rows'), { values: { 內容: '年終', 哪一格: cell } })
  const { undo } = await change(T, { update: [{ id: row, values: { '1月': null } }] })
  expect((await cells(T, ['1月']))['業務部']).toEqual([null])
  expect(JSON.stringify((await query('說明')).rows[0])).toContain(`"${cell}"`)
  await change(T, undo!)
  expect((await cells(T, ['1月']))['業務部']).toEqual(['100'])

  // 看不到「說明」的人刪整列時，先告訴他還有看不到的連著；系統一起備份，復原後接回來。
  await ok('POST', url('members'), { email: 'unseen@example.com', access: 'edit' })
  const blind = await signUp('unseen@example.com')
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'unseen@example.com')
  await ok('PUT', url('members', userId, 'limits', '說明'), { match: 'all', filters: [], hidden: true })
  expect((await ok('POST', url('tables', T, 'attached', 'read'), { ids: [row] }, blind)).unseen).toBe(true)
  const gone = await ok('POST', url('tables', T, 'changes'), { remove: [row] }, blind)
  expect((await query('說明')).rows[0]!.values['哪一格']).toBeNull()
  await ok('POST', url('tables', T, 'changes'), gone.undo, blind)
  expect(JSON.stringify((await query('說明')).rows[0])).toContain(`"${cell}"`)
  expect((await cells(T, ['1月']))['業務部']).toEqual(['100'])
  await change(T, { update: [{ id: row, values: { '1月': null } }] }, blind)
  expect(JSON.stringify((await query('說明')).rows[0])).toContain(`"${cell}"`)
  await change(T, { update: [{ id: row, values: { '1月': 100 } }] }, blind)

  await ok('POST', url('members'), { email: 'look@example.com', access: 'view' })
  const who = await signUp('look@example.com')
  expect((await send('POST', url('tables', T, 'changes'), { update: [{ id: row, values: { '1月': 1 } }] }, who)).status).toBe(403)
  expect((await cells(T, ['1月'], who))['業務部']).toEqual(['100'])
})

test('明細表跟著寬表藏起來與開放，不能再攤開，連到好幾筆的配對也一起限制', async () => {
  await wide()
  const { pool: mine, member, who, limit } = await limited('follow@example.com')
  const names = async () => (await ok('GET', url('tables'), undefined, who)).tables.map((t: { name: string }) => t.name)
  const pairs = async () => Number((await mine.query(`select count(*) as n from ${SCHEMA}."${pairing}"`).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n)
  let pairing = ''
  try {
    // 先藏寬表再改存：明細一開始就看不到，重新開放後那幾欄都在。
    await limit(T, { match: 'all', filters: [], hidden: true })
    await spread()
    expect(await names()).toEqual([])
    expect((await send('PUT', url('members', member, 'limits', D), { match: 'all', filters: [] })).body.error).toMatch('請先開放「2026 部門費用」')
    await limit(T, { match: 'all', filters: [] })
    expect(Object.keys(await cells(T, ['1月'], who))).toHaveLength(3)

    // 換了權限，藏起來的還是藏起來的。
    await limit(T, { match: 'all', filters: [], hidden: true })
    await ok('PATCH', url('members', member), { access: 'view' })
    expect(await names()).toEqual([])
    await ok('PATCH', url('members', member), { access: 'edit' })
    expect(await names()).toEqual([])
    await limit(T, { match: 'all', filters: [] })

    // 明細表自己藏起來時，重新開放寬表也不會跟著開放。
    await limit(D, { match: 'all', filters: [], hidden: true })
    await limit(T, { match: 'all', filters: [], hidden: true })
    await limit(T, { match: 'all', filters: [] })
    expect(await names()).toEqual([T])
    await limit(D, { match: 'all', filters: [] })

    // 不能再攤開一次。
    for (const name of ['甲', '乙']) await ok('POST', url('tables', D, 'fields'), { name, kind: 'text' })
    expect((await send('POST', url('tables', D, 'spread'), { by: '項目', dated: false, values: [{ measure: '', value: '內容' }], columns: ['甲', '乙'].map((f) => ({ field: f, at: f, measure: '' })), name: '再一層' })).body.error).toMatch('不能再改一次')

    await ok('POST', url('tables'), { name: '標籤' })
    const tag = (await ok('POST', url('tables', '標籤', 'rows'), { values: { 名稱: '年度' } })).id
    const only = { match: 'all', filters: [{ field: '部門', op: 'is', value: '研發部' }] }
    for (const first of ['先加欄位', '先限制']) {
      if (first === '先限制') await limit(T, only)
      await ok('POST', url('tables', D, 'fields'), { name: '標籤', kind: 'links', linkTable: '標籤' })
      for (const row of (await query(D)).rows) await change(D, { update: [{ id: row.id!, values: { 標籤: tag } }] })
      pairing = (await pool.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r' and c.relname like $2`, [SCHEMA, `%${D}%標籤%`])).rows[0].relname
      if (first === '先加欄位') { expect(await pairs()).toBe((await query(D)).total); await limit(T, only) }
      expect(await pairs(), first).toBe(1)
      await limit(T, { match: 'all', filters: [], hidden: true })
      expect(await pairs(), first).toBe(-1)
      await limit(T, { match: 'all', filters: [] })
      expect(await pairs(), first).toBe((await query(D)).total)
      await ok('DELETE', url('tables', D, 'fields', '標籤'))
    }
  } finally {
    await mine.end()
  }
})

test('給 AI 與其他系統的金鑰讀得到整張寬表', async () => {
  await wide(); await spread()
  const { token } = await ok('POST', url('keys'), { name: '客服的 AI', tables: [T] })
  const data = async (method: 'GET' | 'POST', path: string, payload?: object) => (await app.inject({ method, url: `/api/v1/${path}`, payload, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })).json()
  const { tables } = await data('GET', 'tables')
  expect(tables.map((t: { name: string }) => t.name).toSorted()).toEqual([T, D])
  // 明細表之後另外加的欄位不會跟著開放，要自己勾選那張表。
  await ok('POST', url('tables', D, 'fields'), { name: '備註', kind: 'text' })
  const seen = async () => (await data('GET', 'tables')).tables.find((t: { name: string }) => t.name === D)?.fields.map((f: { name: string }) => f.name)
  expect(await seen()).toEqual(['id', '部門', '月份', '金額'])
  const [key] = await ok('GET', url('keys'))
  expect(key.tables).toEqual([T])
  await ok('PUT', url('keys', key.id), { tables: [T, D] })
  expect(await seen()).toContain('備註')
  await ok('PUT', url('keys', key.id), { tables: [T] })
  expect(await seen()).not.toContain('備註')
  const found = await data('POST', `tables/${encodeURIComponent(T)}/query`, { filters: [{ field: '1月', op: 'gt', value: 60 }], sorts: [{ field: '1月', desc: true }], totals: [{ field: '1月', op: 'sum' }] })
  expect(JSON.stringify(found)).toContain('業務部')
  expect(found).toMatchObject({ total: 1, totals: { 'sum(1月)': 100 } })
  await ok('PUT', url('keys', key.id), { tables: [T] })
  // 改存之前就有的金鑰也一樣，改回去之後照樣讀得到。
  await ok('DELETE', url('tables', D, 'fields', '備註'))
  await ok('POST', url('tables', T, 'unspread'), { detail: D })
  await spread()
  await ok('POST', url('tables', D, 'fields'), { name: '備註', kind: 'text' })
  expect(await seen()).toEqual(['id', '部門', '月份', '金額'])
})

test('別人直接改明細時，開著寬表的人會知道', async () => {
  await wide()
  await spread()
  // 有合計時本來就會看明細；沒有合計的也要看。
  await ok('DELETE', url('tables', T, 'fields', '合計'))
  const mark = async () => (await ok('GET', `${url('fresh')}?table=${encodeURIComponent(T)}`)).data
  const before = await mark()
  expect(await mark()).toBe(before)
  const [row] = (await query(D)).rows
  await change(D, { update: [{ id: row!.id, values: { 金額: '101' } }] })
  expect(await mark()).not.toBe(before)
})

test('合併成一筆：兩邊都填的格子先問，只有一邊填的一起搬過去', async () => {
  await wide()
  await spread()
  const rows = (await query(T)).rows, id = (n: string) => rows.find((r) => r.values['部門'] === n)!.id!
  const merge = (keep: string, gone: string) => send('POST', url('tables', T, 'merge'), { keep: id(keep), remove: [id(gone)], values: {} })
  expect((await merge('業務部', '研發部')).body.error).toBe('這幾筆的「1月」都有填，請先把不要的清空，再合併。')
  expect((await merge('人資部', '研發部')).status).toBe(200)
  expect(await cells()).toEqual({ 業務部: ['100', '0', null, '100'], 人資部: ['50', null, null, '50'] })
})
