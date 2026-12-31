import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Relocated, RelocateDone } from '../shared/table/relocate.ts'
import type { Database, DatabaseContents, RowPage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 把表從一個資料庫搬到另一個：例如填在示範資料庫的，搬到正式資料庫。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const SCHEMAS = ['tabloom_move_from', 'tabloom_move_to'] as const
type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], from: string, to: string
const who: Record<string, string> = {}
const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, as = 'owner') {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: who[as] } })
  return { status: res.statusCode, body: res.json(), text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (db: string, ...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const tables = async (db: string, as?: string) => (await ok<DatabaseContents>('GET', url(db, 'tables'), undefined, as)).tables
const table = async (db: string, name: string, as?: string) => (await tables(db, as)).find((t) => t.name === name)!
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 200, offset: 0, clock: { today: '2026-12-30', timeZone: 'Asia/Taipei' } }
const query = async (db: string, name: string, as?: string) => (await ok<RowPage>('POST', url(db, 'tables', name, 'query'), everything, as)).rows
const add = async (db: string, name: string, values: object, as?: string) => (await ok('POST', url(db, 'tables', name, 'rows'), { values }, as)).id as string
const make = (db: string, name: string, fields: object[], as?: string) => ok('POST', url(db, 'tables'), { name, fields }, as)
const ask = (names: (string | object)[], more: object = {}) => ({ from, tables: names.map((n) => (typeof n === 'string' ? { name: n } : n)), timeZone: 'Asia/Taipei', check: false, ...more })
const move = (names: (string | object)[], more: object = {}, as?: string) => ok<RelocateDone>('POST', url(to, 'moves'), ask(names, more), as)
const brief = (d: RelocateDone) => d.tables.map((t) => [t.name, t.how, t.rows, t.same, t.differ.count])
const of = (d: RelocateDone, name: string): Relocated => d.tables.find((t) => t.from === name)!

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  who.owner = await signUp('owner', true)
  for (const n of ['mia', 'ned']) who[n] = await signUp(n)
})
const clean = async () => {
  for (const db of [from, to]) if (db) await ok('DELETE', url(db))
  for (const s of SCHEMAS) await pool.query(`drop schema if exists ${s} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(mia|ned)_'`)).rows) await dropRole(pool, rolname)
}
beforeEach(async () => {
  await clean()
  const open = async (schema: string, name: string) => {
    await pool.query(`create schema ${schema}`)
    return (await ok<Database>('POST', '/api/databases', { name, host: hostname, port: Number(port), database: pathname.slice(1), schema, ssl: 'disable', username, password })).id
  }
  from = await open(SCHEMAS[0], '示範'); to = await open(SCHEMAS[1], '正式')
  // 來源只能看、目標可以改的人，也能搬。
  for (const [db, access] of [[from, 'view'], [to, 'edit']]) await ok('POST', url(db!, 'members'), { email: 'mia@example.com', access })
  for (const [db, access] of [[from, 'edit'], [to, 'view']]) await ok('POST', url(db!, 'members'), { email: 'ned@example.com', access })
})
afterAll(async () => { await clean(); await app.close(); await pool.end() })

/** 廠商、採購單、採購明細：連結、連好幾筆、帶出來、算式、合計都有。 */
async function purchasing() {
  await make(from, '廠商', [{ name: '名稱', kind: 'text' }, { name: '窗口', kind: 'person' }, { name: '分級', kind: 'select', options: ['甲', '乙'] }, { name: '標籤', kind: 'multi', options: ['快', '近'] }])
  await make(from, '採購單', [{ name: '單號', kind: 'text' }, { name: '廠商', kind: 'link', linkTable: '廠商' }, { name: '比過價', kind: 'links', linkTable: '廠商' }, { name: '數量', kind: 'number' }, { name: '單價', kind: 'number' }, { name: '下單', kind: 'datetime' }])
  await ok('POST', url(from, 'tables', '採購單', 'fields'), { name: '前一張', kind: 'link', linkTable: '採購單' })
  const a = await add(from, '廠商', { 名稱: '甲公司', 窗口: 'mia@example.com', 分級: '甲', 標籤: '快\n近' }), b = await add(from, '廠商', { 名稱: '乙公司', 窗口: 'ned@example.com', 分級: '乙' })
  const one = await add(from, '採購單', { 單號: 'PO-1', 廠商: b, 比過價: `${a}\n${b}`, 數量: '3', 單價: '12.50', 下單: '2026-12-01T09:30:00+08:00' })
  await add(from, '採購單', { 單號: 'PO-2', 廠商: a, 數量: '2', 單價: '7', 前一張: one })
  return { a, b, one }
}

test('連著的表一起搬：編號對得回去，選項、連結、連好幾筆與時間都一樣；原本那份還在', async () => {
  await purchasing()
  const checked = await move(['採購單'], { check: true })
  expect(await tables(to)).toEqual([])
  expect(brief(checked)).toEqual([['廠商', 'new', 2, 0, 0], ['採購單', 'new', 2, 0, 0]])
  expect(checked.outsiders).toEqual([])
  const done = await move(['採購單'], { seal: checked.seal, sign: '已搬走，請到新的地方填' })
  expect(brief(done)).toEqual(brief(checked))
  expect(done.signed).toEqual(['採購單'])
  const vendors = await query(to, '廠商'), orders = await query(to, '採購單'), id = (n: string) => vendors.find((r) => r.values.名稱 === n)!.id
  const first = orders.find((r) => r.values.單號 === 'PO-1')!, second = orders.find((r) => r.values.單號 === 'PO-2')!
  expect(vendors.find((r) => r.values.名稱 === '甲公司')!.values).toMatchObject({ 窗口: 'mia@example.com', 分級: '甲' })
  expect(String(first.values.廠商)).toBe(id('乙公司')); expect(String(second.values.前一張)).toBe(first.id)
  expect(String(first.values.比過價).split('\n').sort()).toEqual([id('甲公司'), id('乙公司')].sort())
  expect(new Date(String(first.values.下單)).toISOString()).toBe('2026-12-01T01:30:00.000Z')
  expect((await table(to, '廠商')).fields.find((f) => f.name === '分級')!.options).toEqual(['甲', '乙'])
  // 原本那份一筆都沒有少，貼了告示；新的先是草稿。
  expect(await query(from, '採購單')).toHaveLength(2)
  expect((await table(from, '採購單')).sign!.text).toBe('已搬走，請到新的地方填')
  expect((await table(to, '採購單')).draft).toBeTruthy()
  expect(await tables(to, 'ned')).toEqual([])
  // 還能整批退回，之後再搬一次。
  await ok('POST', url(to, 'books', 'undo'), { tables: done.tables.map((t) => ({ name: t.name, rows: t.rows })) })
  expect(await tables(to)).toEqual([])
  expect(brief(await move(['採購單']))).toEqual(brief(checked))
})

test('算出來的欄位、畫面、規則與說明跟著走；用到沒有一起搬的表的欄位說得出來', async () => {
  await purchasing()
  await make(from, '明細', [{ name: '品名', kind: 'text' }, { name: '單', kind: 'link', linkTable: '採購單' }, { name: '件數', kind: 'number' }])
  await add(from, '明細', { 品名: '螺絲', 單: (await query(from, '採購單'))[0]!.id, 件數: '5' })
  const at = (name: string, ...more: string[]) => url(from, 'tables', name, ...more)
  await ok('PUT', at('採購單', 'fields', '廠商', 'lookups'), { fields: ['分級'] })
  await ok('PUT', at('採購單', 'formulas'), { name: '金額', formula: { first: '數量', steps: [{ op: '*', field: '單價' }] } })
  await ok('PUT', at('採購單', 'rollups'), { name: '總件數', rollup: { table: '明細', link: '單', total: { op: 'sum', field: '件數' } } })
  await ok('POST', at('採購單', 'rules'), { kind: 'unique', fields: ['單號'] })
  await ok('POST', at('採購單', 'views'), { kind: 'kanban', name: '依廠商', config: { match: 'all', filters: [], sorts: [], hidden: [], group: '廠商' } })
  const alone = await move(['採購單'], { check: true })
  expect(of(alone, '採購單').dropped).toEqual(['總件數'])
  const done = await move(['採購單', '明細'])
  expect(done.tables.flatMap((t) => t.dropped)).toEqual([])
  const row = (await query(to, '採購單')).find((r) => r.values.單號 === 'PO-1')!, t = await table(to, '採購單')
  expect([row.values.分級, Number(row.values.金額), Number(row.values.總件數)]).toEqual(['乙', 37.5, 5])
  expect(t.views.map((v) => [v.name, v.kind, v.config.group])).toEqual([['依廠商', 'kanban', '廠商']])
  expect((await send('POST', url(to, 'tables', '採購單', 'rows'), { values: { 單號: 'PO-1' } })).status).toBe(409)
})

test('那邊已經有同名的表：一樣的不重複加，內容不同的照那邊的，不蓋掉', async () => {
  await purchasing()
  await make(to, '廠商', [{ name: '名稱', kind: 'text' }, { name: '窗口', kind: 'person' }, { name: '分級', kind: 'select', options: ['甲'] }, { name: '標籤', kind: 'multi', options: ['快', '近'] }, { name: '電話', kind: 'text' }])
  const kept = await add(to, '廠商', { 名稱: '甲公司', 分級: '甲', 電話: '123' })
  const done = await move(['採購單'])
  expect(brief(done)).toEqual([['廠商', 'add', 1, 0, 1], ['採購單', 'new', 2, 0, 0]])
  expect(of(done, '廠商').differ.names).toEqual(['甲公司'])
  const vendors = await query(to, '廠商'), orders = await query(to, '採購單')
  expect(vendors.find((r) => r.id === kept)!.values).toMatchObject({ 窗口: null, 電話: '123' })
  expect(vendors.find((r) => r.values.名稱 === '乙公司')!.values.分級).toBe('乙')
  // 連到那邊原本就有的那一筆。
  expect(String(orders.find((r) => r.values.單號 === 'PO-2')!.values.廠商)).toBe(kept)
  // 再搬一次，都已經有了。
  expect(brief(await move(['採購單']))).toEqual([['廠商', 'add', 0, 1, 1], ['採購單', 'add', 0, 2, 0]])
  expect(await query(to, '廠商')).toHaveLength(2)
  // 只退回這次加進去的。
  await ok('POST', url(to, 'books', 'undo'), { tables: [{ name: '採購單', rows: 2 }] })
  await ok('POST', url(to, 'tables', '廠商', 'history', 'revert'), { id: of(done, '廠商').batch })
  expect((await query(to, '廠商')).map((r) => r.id)).toEqual([kept])
  // 也可以另外建一張。
  expect(of(await move([{ name: '廠商', fresh: true }], { check: true }), '廠商')).toMatchObject({ how: 'new', name: '廠商 2', why: '你選了另外建一張' })
})

test('誰可以搬：看得到整張、在那邊可以改；其他的都擋下來，也不會透露看不到的', async () => {
  await purchasing()
  expect(brief(await move(['廠商'], {}, 'mia'))).toEqual([['廠商', 'new', 2, 0, 0]])
  // 搬的人就是負責的人。
  expect((await table(to, '廠商', 'mia')).can.alter).toBe(true)
  expect((await send('POST', url(to, 'moves'), ask(['廠商']), 'ned')).status).toBe(403)
  const mia = (await ok('GET', url(from, 'members'))).members.find((m: { email: string }) => m.email === 'mia@example.com').userId
  await ok('PUT', url(from, 'members', mia, 'limits', '廠商'), { match: 'all', filters: [{ field: '分級', op: 'is', value: '甲' }] })
  const refused = await send('POST', url(to, 'moves'), ask(['採購單'], { check: true }), 'mia')
  expect([refused.status, refused.body.error]).toEqual([403, expect.stringContaining('owner@example.com')])
  await ok('PUT', url(from, 'members', mia, 'limits', '廠商'), { match: 'all', filters: [], hidden: true })
  expect((await send('POST', url(to, 'moves'), ask(['廠商']), 'mia')).status).toBe(404)
  // 藏起來的那一張，她不會知道採購單連著它，但會知道少了內容。
  const partly = await send('POST', url(to, 'moves'), ask(['採購單']), 'mia')
  expect(partly.status).toBe(403); expect(partly.body.error).not.toContain('廠商')
})

test('那邊有同名、但他看不到的表：另外建一張，不加進去', async () => {
  await purchasing()
  await make(to, '廠商', [{ name: '名稱', kind: 'text' }]); await add(to, '廠商', { 名稱: '甲公司' })
  const mia = (await ok('GET', url(to, 'members'))).members.find((m: { email: string }) => m.email === 'mia@example.com').userId
  await ok('PUT', url(to, 'members', mia, 'limits', '廠商'), { match: 'all', filters: [], hidden: true })
  const [t] = (await move(['廠商'], {}, 'mia')).tables
  expect(t).toMatchObject({ name: '廠商 2', how: 'new', rows: 2, same: 0, differ: { count: 0 } })
  expect(await query(to, '廠商')).toHaveLength(1)
})

test('範本的範例不搬，改過的才算自己的；連到沒有搬的那一格會空白，先說清楚', async () => {
  const made = await ok('POST', url(from, 'templates'), { template: 'projects', clock: everything.clock })
  const all = await tables(from), name = made.table, rows = await query(from, name), t = all.find((x) => x.name === name)!
  const text = t.fields.find((f) => f.kind === 'text')!.name
  await ok('POST', url(from, 'tables', name, 'changes'), { update: [{ id: rows[0]!.id, values: { [text]: '我改過的' } }] })
  await add(from, name, { [text]: '我自己填的' })
  const done = await move([name])
  expect(of(done, name)).toMatchObject({ rows: 2, samples: rows.length - 1 })
  expect((await query(to, of(done, name).name)).map((r) => r.values[text]).sort()).toEqual(['我改過的', '我自己填的'].sort())
  expect(of(await move([name], { samples: true, check: true }), name).samples).toBe(0)
})

test('核對之後內容又變了，就不搬；只搬幾筆時，連著的只帶用得到的', async () => {
  const { one } = await purchasing(), { seal } = await move(['採購單'], { check: true })
  await add(from, '採購單', { 單號: 'PO-3' })
  const late = await send('POST', url(to, 'moves'), ask(['採購單'], { seal }))
  expect(late.status).toBe(409); expect(await tables(to)).toEqual([])
  const some = await move([{ name: '採購單', only: [(await query(from, '採購單')).find((r) => r.values.單號 === 'PO-2')!.id] }])
  expect(brief(some)).toEqual([['廠商', 'new', 1, 0, 0], ['採購單', 'new', 1, 0, 0]])
  expect(of(some, '採購單').unlinked).toEqual([{ field: '前一張', count: 1 }])
  expect(one).toBeTruthy()
})

test('圖片跟著走；別人放在那邊的檔案不會因此打得開', async () => {
  await make(from, '樣品', [{ name: '名稱', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '負責', kind: 'person' }])
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), hash = createHash('sha256').update(png).digest('hex')
  await pool.query('insert into tabloom.images (database_id, hash, data, thumb, user_id) select $1, $2, $3, $3, id from tabloom.users limit 1', [from, hash, png])
  await pool.query(`insert into ${SCHEMAS[0]}."樣品" ("名稱", "照片", "負責") values ('一號', $1, 'zoe@example.com')`, [`tabloom:image/${hash}`])
  expect((await move(['樣品'])).outsiders).toEqual(['zoe@example.com'])
  expect((await pool.query('select database_id::text as db from tabloom.images where hash = $1 order by 1', [hash])).rows.map((r) => r.db).sort()).toEqual([from, to].sort())
  await pool.query(`update ${SCHEMAS[0]}."樣品" set "照片" = $1`, [`tabloom:image/${'0'.repeat(64)}`])
  expect((await send('POST', url(to, 'moves'), ask([{ name: '樣品', fresh: true }]))).status).toBe(409)
})

test('照寬表填的：明細跟著搬，每一格都一樣，也還能改', async () => {
  await make(from, '預算', [{ name: '部門', kind: 'text' }, ...['1月', '2月', '3月'].map((n) => ({ name: n, kind: 'number' }))])
  await add(from, '預算', { 部門: '業務', '1月': '100', '2月': '200' }); await add(from, '預算', { 部門: '研發', '3月': '30' })
  const plan = await ok('POST', url(from, 'tables', '預算', 'spread', 'suggest'), { fields: ['1月', '2月', '3月'] })
  await ok('POST', url(from, 'tables', '預算', 'spread'), { columns: plan.columns, dated: plan.dated, by: plan.by, values: plan.values, name: plan.name })
  const done = await move(['預算'])
  expect(done.tables.map((t) => [t.from, t.rows, t.part, t.dropped])).toEqual([['預算', 2, undefined, []], [plan.name, 3, true, []]])
  const cells = async (db: string) => (await query(db, '預算')).map((r) => ['部門', '1月', '2月', '3月'].map((f) => r.values[f] ?? null))
  expect(await cells(to)).toEqual(await cells(from))
  const row = (await query(to, '預算'))[0]!
  await ok('POST', url(to, 'tables', '預算', 'changes'), { update: [{ id: row.id, values: { '3月': '9' } }] })
  expect(Number((await query(to, '預算'))[0]!.values['3月'])).toBe(9)
  expect(await tables(to, 'ned')).toEqual([])
})
