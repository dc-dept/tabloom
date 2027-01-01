import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Advice, ChangeResult, Database, DatabaseContents, RowPage, SpreadSuggestion } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { fakeMail } from '../ux/smtp.ts'

// 系統自己把攤開的月份改成一格一筆。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_tidywide_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], tabloom: Created
let owner: string, maker: string, reader: string, db: string
const mail = await fakeMail()
const signUp = async (email: string, admin = false) => `tabloom_session=${(await tabloom.auth.acceptInvite(await tabloom.auth.invite(email, admin), 'correct horse battery')).token}`

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_tidywide\\_%'`)).rows) await dropRole(pool, r.rolname)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', mail: mail.options })
  app = tabloom.app
  owner = await signUp('owner@example.com', true); maker = await signUp('maker@example.com'); reader = await signUp('reader@example.com')
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('members'), { email: 'maker@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'reader@example.com', access: 'view' })
})
beforeEach(async () => {
  mail.mails.length = 0
  // 留著結構本身：同事在這裡的權限是跟著它的。
  for (const { t, k } of (await pool.query(`select quote_ident(c.relname) as t, c.relkind as k from pg_class c where c.relnamespace = $1::regnamespace and c.relkind in ('r', 'v') order by c.relkind desc`, [SCHEMA])).rows) await pool.query(`drop ${k === 'v' ? 'view' : 'table'} if exists ${SCHEMA}.${t} cascade`)
  await pool.query(`delete from tabloom.fields; delete from tabloom.views; delete from tabloom.limits; delete from tabloom.managers`)
})
afterAll(async () => { await app.close(); await pool.end(); await mail.close() })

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
const contents = (who?: string) => ok<DatabaseContents>('GET', url('tables'), undefined, who)
const meta = async (name: string, who?: string) => (await contents(who)).tables.find((t) => t.name === name)!
const rows = async (name: string, who?: string) => (await ok<RowPage>('POST', url('tables', name, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }, who)).rows
const values = async (name: string, who?: string) => (await rows(name, who)).map((r) => r.values)
const change = (name: string, c: object, who?: string) => ok<ChangeResult>('POST', url('tables', name, 'changes'), c, who)
const wide = async (name: string) => (await meta(name)).fields.some((f) => f.cell)
const columns = async (name: string) => (await pool.query(`select column_name as c from information_schema.columns where table_schema = $1 and table_name = $2 order by ordinal_position`, [SCHEMA, name])).rows.map((r) => r.c)

const MONTHS = ['1月', '2月', '3月']
const ROWS = [['業務部', '100', '0', ''], ['研發部', '50', '', '']]
const load = (name: string, fields = ['部門', ...MONTHS], data = ROWS, kinds = ['text', ...fields.slice(1).map(() => 'number')], who?: string) =>
  ok<{ table: string }>('POST', url('import'), { name, fields, kinds, rows: data, check: false, timeZone: 'Asia/Taipei' }, who)
/** 沒有年份的表名先匯入，再改成有年份的，就是已經在用的表。 */
async function inUse(name = '2026 費用', fields?: string[], data?: string[][], who?: string) {
  await load('費用', fields, data, undefined, who)
  await ok('PATCH', url('tables', '費用'), { name }, who)
}

test('匯入時認得出年份就當場存成一格一筆，畫面一樣，告訴負責的人一次', async () => {
  await load('2026 費用', ['部門', ...MONTHS, '合計'], ROWS.map((r, i) => [...r, ['100', '50'][i]!]), ['text', 'number', 'number', 'text', 'number'], maker)
  expect(await columns('2026 費用')).toEqual(['id', '部門', '合計'])
  expect((await pool.query(`select "月份"::text as at, "金額"::text as v from ${SCHEMA}."2026 費用明細" order by 1, 2`)).rows).toEqual([{ at: '2026-01-01', v: '100' }, { at: '2026-01-01', v: '50' }, { at: '2026-02-01', v: '0' }])
  expect(await values('2026 費用')).toMatchObject([{ 部門: '業務部', '1月': '100', '2月': '0', '3月': null, 合計: '100' }, { 部門: '研發部', '1月': '50', '2月': null, 合計: '50' }])
  expect((await meta('2026 費用', maker)).tidied).toEqual({ state: 'done' })
  // 別人不用知道，也沒有多看到什麼；剛匯入的人就在畫面前，不寄信。
  for (const who of [owner, reader]) expect((await meta('2026 費用', who)).tidied).toBeUndefined()
  expect(mail.mails).toEqual([])
  // 明細也歸他負責。
  expect((await pool.query('select table_name from tabloom.managers where table_name like $1 group by 1 order by 1', ['2026%'])).rows.map((r) => r.table_name)).toEqual(['2026 費用', '2026 費用明細'])
  expect((await send('POST', url('tables', '2026 費用', 'tidied'), undefined, reader)).status).toBe(403)
  await ok('POST', url('tables', '2026 費用', 'tidied'), undefined, maker)
  expect((await meta('2026 費用', maker)).tidied).toBeUndefined()
})

test('先建表也一樣；只試算的匯入不動', async () => {
  await ok('POST', url('tables'), { name: '2027 預算', fields: [{ name: '部門', kind: 'text' }, ...MONTHS.map((name) => ({ name, kind: 'number' }))] })
  expect(await wide('2027 預算')).toBe(true)
  await ok('POST', url('import'), { name: '2026 費用', fields: ['部門', ...MONTHS], kinds: ['text', 'number', 'number', 'number'], rows: ROWS, check: true, timeZone: 'Asia/Taipei' })
  expect(await columns('2026 費用')).toEqual([])
})

test('已經在用的由定時檢查改好並寄信；可以完全改回來，修改紀錄與刪除的資料都在，之後不再自己改', async () => {
  const name = '2026 費用'
  await inUse()
  const [a, b] = await rows(name)
  await change(name, { update: [{ id: a!.id, values: { '1月': '120' }, expect: { '1月': '100' } }] })
  const gone = (await change(name, { remove: [b!.id] })).undo!.restore![0]!
  await tabloom.tidyWide.sweep()
  expect(await columns(name)).toEqual(['id', '部門'])
  expect((await meta(name)).tidied).toEqual({ state: 'done' })
  await expect.poll(() => mail.mails.map((m) => m.to)).toEqual(['owner@example.com'])
  expect(mail.textOf(mail.mails[0]!.data)).toContain('「2026 費用」的「1月、2月、3月」：改好了。')
  await change(name, { update: [{ id: a!.id, values: { '1月': '130' } }] })
  await ok('POST', url('tables', name, 'unspread'), { detail: `${name}明細` })
  expect(await columns(name)).toEqual(['id', '部門', ...MONTHS])
  expect((await meta(name)).tidied).toBeUndefined()
  const history = await ok('GET', url('tables', name, 'rows', a!.id!, 'history'))
  expect(history.filter((h: { action: string }) => h.action === 'update').map((h: { changes: object[] }) => h.changes)).toMatchObject([[{ field: '1月', before: '120', after: '130' }], [{ field: '1月', before: '100', after: '120' }]])
  await change(name, { restore: [gone] })
  expect(await values(name)).toMatchObject([{ '1月': '130', '2月': '0', '3月': null }, { 部門: '研發部', '1月': '50', '2月': null }])
  await tabloom.tidyWide.sweep()
  expect(await wide(name)).toBe(false)
  // 再攤開、再改回來，最早的紀錄還接得上。
  const [{ spread: { table: _, unit: __, ...spread } }] = await ok<[{ spread: SpreadSuggestion }]>('GET', url('tables', name, 'advice'))
  await ok('POST', url('tables', name, 'spread'), spread)
  const last = async () => (await ok('GET', url('tables', name, 'rows', a!.id!, 'history'))).filter((h: { action: string }) => h.action === 'update').at(-1).changes
  expect(await last()).toMatchObject([{ field: '1月', before: '100', after: '120' }])
  await ok('POST', url('tables', name, 'unspread'), { detail: `${name}明細` })
  expect(await last()).toMatchObject([{ field: '1月', before: '100', after: '120' }])
})

test.each<[string, string, string[] | undefined, string]>([
  ['沒有年份', '費用表', undefined, 'year'],
  ['兩個年份', '2025~2026 費用', undefined, 'year'],
  ['會計年度從四月開始', '2026 年度費用', ['部門', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'], 'year'],
  ['中間少一個月', '2026 費用', ['部門', '1月', '2月', '5月'], 'guess'],
])('認不準的先問，資料一格都不動：%s', async (_, name, fields, why) => {
  await inUse(name, fields, fields && [['業務部', ...fields.slice(1).map((_, i) => String(i + 1))]])
  const before = [await columns(name), await values(name)]
  await tabloom.tidyWide.sweep()
  expect([await columns(name), await values(name)]).toEqual(before)
  expect((await meta(name)).tidied).toEqual({ state: 'ask', why })
  // 按不用就不再問。
  await ok('POST', url('tables', name, 'tidied'))
  await tabloom.tidyWide.sweep()
  expect((await meta(name)).tidied).toBeUndefined()
})

test('別的東西用到、重要的表、寫了說明、外面也在用的先問', async () => {
  const cases: [string, string, () => Promise<unknown>][] = [
    ['圖表', 'used', () => ok('POST', url('tables', '2026 圖表', 'views'), { kind: 'chart', name: '一月', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '部門', chart: { shape: 'bar', total: { op: 'sum', field: '1月' } } } })],
    ['重要', 'important', async () => ok('PUT', url('tables', '2026 重要', 'gate'), { fields: ['1月'], add: false, del: false, only: null, people: [(await pool.query(`select id::text from tabloom.users where email = 'maker@example.com'`)).rows[0].id] })],
    ['說明', 'note', () => pool.query(`comment on column ${SCHEMA}."2026 說明"."1月" is '含稅'`)],
    ['外面', 'outside', () => pool.query(`grant select on ${SCHEMA}."2026 外面" to public`)],
    ['檢視表', 'outside', () => pool.query(`create view ${SCHEMA}.v as select "1月" from ${SCHEMA}."2026 檢視表"`)],
  ]
  for (const [name, , prepare] of cases) { await inUse(`2026 ${name}`); await prepare() }
  await pool.query(`create table ${SCHEMA}."2026 別處來的" (id serial primary key, "部門" text, "1月" numeric, "2月" numeric, "3月" numeric); insert into ${SCHEMA}."2026 別處來的" ("部門", "1月") values ('業務部', 1)`)
  await tabloom.tidyWide.sweep()
  const found = Object.fromEntries((await contents()).tables.filter((t) => t.name.startsWith('2026')).map((t) => [t.name.slice(5), [t.tidied?.state, t.tidied?.why, t.fields.some((f) => f.cell)]]))
  // 好幾張表也只寄一封。
  await expect.poll(() => mail.mails.length).toBe(1)
  expect(mail.textOf(mail.mails[0]!.data)).toContain('5 張要請你看一下')
  // 有檢視表卡著的，問了也改不了，先不吵。
  expect(found).toEqual({ ...Object.fromEntries(cases.map(([n, why]) => [n, ['ask', why, false]])), 檢視表: [undefined, undefined, false], 別處來的: ['ask', 'outside', false] })
})

test('有算式用到的問了也改不了，所以不吵；只有條件和排序的照樣改，檢視不壞', async () => {
  await inUse('2026 算式'); await ok('PUT', url('tables', '2026 算式', 'formulas'), { name: '前兩月', formula: { first: '1月', steps: [{ op: '+', field: '2月' }] } })
  await inUse('2026 條件'); await ok('POST', url('tables', '2026 條件', 'views'), { kind: 'grid', name: '有花錢', config: { match: 'all', filters: [{ field: '1月', op: 'gt', value: '60' }], sorts: [{ field: '2月', desc: true }], hidden: [] } })
  await tabloom.tidyWide.sweep()
  expect([await wide('2026 算式'), (await meta('2026 算式')).tidied, await wide('2026 條件')]).toEqual([false, undefined, true])
  expect((await meta('2026 條件')).views.find((v) => v.name === '有花錢')!.config).toMatchObject({ filters: [{ field: '1月' }], sorts: [{ field: '2月' }] })
})

test('看不到的欄位與列，改完還是看不到', async () => {
  await inUse()
  const { members } = await ok('GET', url('members'))
  const id = members.find((m: { email: string }) => m.email === 'reader@example.com').userId
  await ok('PUT', url('members', id, 'limits', '2026 費用'), { match: 'all', filters: [], hidden: true })
  await tabloom.tidyWide.sweep()
  const seen = (await contents(reader)).tables.map((t) => t.name)
  expect(await wide('2026 費用')).toBe(true)
  expect(seen).toEqual([])
})

test('負責的同事也看得到建議，可以自己按', async () => {
  await load('費用表', undefined, undefined, undefined, maker)
  expect((await ok<Advice[]>('GET', url('tables', '費用表', 'advice'), undefined, maker)).some((a) => 'spread' in a)).toBe(true)
})

test('星期幾與長得像月份的名稱不動也不問', async () => {
  await inUse('2026 班表', ['姓名', '星期一', '星期二', '星期三'], [['王', '1', '2', '3']])
  await inUse('2026 規格', ['品名', '長', '寬', '高'], [['箱', '1', '2', '3']])
  await inUse('2026 訂單', ['品名', '1月前到貨', '月租', '滿月禮'], [['箱', '1', '2', '3']])
  await tabloom.tidyWide.sweep()
  for (const n of ['2026 班表', '2026 規格', '2026 訂單']) expect([await wide(n), (await meta(n)).tidied]).toEqual([false, undefined])
})
