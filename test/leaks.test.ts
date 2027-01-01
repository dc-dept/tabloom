import '../ux/part.ts'
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Database, DatabaseContents, Row, WideConfig } from '../shared/types.ts'
import { EVERYONE } from '../shared/account/groups.ts'
import { createApp } from '../server/app.ts'
import { answerCode } from '../server/ai/source.ts'
import { Secrets } from '../server/secrets.ts'
import { Backup } from '../server/platform/backup.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { serverCode } from './serverCode.ts'

// 用每一種成員的身分，把每一個 API 都試一遍，再直接連資料庫試一遍。
// 不該看到的內容一律含有「密」，不該看到的表格與欄位名稱一律含有「薪」，所以回應裡出現任何一個就是外洩。
// 新增 API 時要在 ATTEMPTS 加上怎麼試，否則第一個測試會失敗。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_leaks'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
let app: Awaited<ReturnType<typeof createApp>>['app']
let owner: string
let db: string
const cookie: Record<string, string> = { nobody: '' }
const ids: Record<string, string> = {}
const groups: Record<string, string> = {}

/** 受限制的人：訂單只看得到業務的、客戶只看得到一般的、看不到薪資。 */
const LIMITED = { lview: 'view', ledit: 'edit', lcreate: 'edit', gview: 'view', gedit: 'edit', wview: 'view' } as const
/** 只因為用公司帳號登入、透過「全公司」看得到的人。 */
const WHOLE = 'wview'
/** 透過群組進來的人，整個群組共用一個資料庫帳號，限制設在群組上。 */
const GROUPED = ['gview', 'gedit', WHOLE]
/** 每一筆都看得到，但有幾欄看不到或被遮住的人。 */
const COVERED = { hedit: 'edit', hcreate: 'edit' } as const
const COLUMNS = {
  訂單: { 備註: 'hide', 金額: 'mask', 成本: 'hide' },
  客戶: { 電話: 'hide' },
  薪資: { 名稱: 'mask', 金額: 'hide', 職稱: 'hide' },
}
/** 藏起來的欄位名稱，以及藏起來或遮住的內容。 */
const COVERED_SECRET = /薪類型|密高階|密說明|密草|草案|草欄|密備註|密P|密職|密02|密三|9876|7777|8888|電話|職稱|成本|毛利|薪合計/
const MEMBERS = { ...LIMITED, fview: 'view', fedit: 'edit', ...COVERED } as const
/** 登入了但不是成員、已經被移除、用自己的帳號但還沒設定。 */
const OUTSIDERS = ['stranger', 'gone', 'pending'] as const

const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: Method, path: string, payload?: object, who = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...(who && { cookie: who }) } })
  return { status: res.statusCode, text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return JSON.parse(text)
}
const add = async (name: string, values: object, who?: string) => (await ok<Row>('POST', url('tables', name, 'rows'), { values }, who)).id!
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const config = { match: 'all', filters: [], sorts: [], hidden: [] }
const acrossOf = (across: object) => ({ rows: [], match: 'all', filters: [], sorts: [], ...across })
/** 每種走法都挑一欄、統計一欄，也拿來當條件、分組與合計。 */
const acrosses = () => {
  const [client, pay, act] = [{ table: '客戶', link: '客戶' }, { table: '薪資', link: '薪等' }, { table: '薪資', link: '活動', back: true }]
  const ways: [string, object[], string][] = [['訂單', [client], '電話'], ['訂單', [client], '名稱'], ['訂單', [{ table: '客戶', link: '參與' }], '名稱'], ['訂單', [pay], '金額'], ['訂單', [pay], '職稱'], ['訂單', [{ table: '薪資', link: '薪級' }], '名稱'], ['訂單', [], '備註'], ['訂單', [], '金額'],
    ['客戶', [{ table: '訂單', link: '客戶', back: true }], '金額'], ['客戶', [{ table: '訂單', link: '客戶', back: true }], '名稱'], ['客戶', [{ table: '訂單', link: '參與', back: true }], '備註'], ['客戶', [{ table: '訂單', link: '客戶', back: true }, pay], '金額'],
    ['活動', [act], '金額'], ['活動', [act], '名稱'], ['活動', [act, { table: '訂單', link: '薪等', back: true }], '名稱'], ['客戶', [{ table: '訂單', link: '客戶', back: true }, { table: '訂單明細', link: '訂單', back: true }], '內容'], ['薪資', [], '金額'], ['薪資', [{ table: '活動', link: '活動' }], '薪合計']]
  return ways.flatMap(([base, path, field]) => {
    const name = { id: 'n', path: [], field: '名稱' }, x = { id: 'x', path, field }, on = path.length ? path : []
    return [acrossOf({ rows: on.length === 1 && !('back' in on[0]!) && !['參與', '薪級'].includes((on[0] as { link: string }).link) ? [] : on, columns: [name, x], group: 'x', totals: { x: 'max' } }), acrossOf({ rows: on, columns: [name, x], filters: [{ field: 'x', op: 'notEmpty' }], sorts: [{ field: 'x', desc: true }] }),
      ...['count', 'sum', 'max'].map((op) => acrossOf({ columns: [name, { ...x, op, ...(op === 'count' && { field: undefined }) }], totals: { x: 'sum' } })), acrossOf({ columns: [name, { id: 'x', path, op: 'count', only: { match: 'all', filters: [{ field, op: 'notEmpty' }] } }] })].map((across) => [base, across] as const)
  })
}
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const clock = { today: '2026-12-28', timeZone: 'Asia/Taipei' }
/** 每張表平常怎麼排：列、欄、格子裡，以及輪流換上去的欄位。 */
const WIDE: Record<string, [string, string, string, string[]]> = {
  訂單: ['名稱', '部門', '日期', ['客戶', '參與', '薪等', '薪級', '薪等的金額', '職稱', '金額', '成本', '毛利', '備註', '負責人', '時間', '1月']],
  客戶: ['名稱', '等級', '筆數', ['電話', '合計', '薪總']], 薪資: ['活動', '備註', '名稱', ['金額', '職稱', '場次']],
  活動: ['客戶名', '日期', '人數', ['名稱', '薪等', '薪職稱', '薪合計', '備註']], 訂單明細: ['訂單', '月份', '內容', []], 訂單的參與: ['訂單', '客戶', '客戶', []],
}
/** 每種欄位都當過列、欄與格子裡的內容，也拿來分頁。 */
const wides = (): [string, WideConfig][] => Object.entries(WIDE).flatMap(([t, [row, column, cell, more]]) => [{ rows: [row], column, cells: [cell] }, ...more.flatMap((f): WideConfig[] => [
  { rows: [f], column, cells: [cell] }, { rows: [row, f], column, cells: [cell], only: true }, { rows: [row], column: f, cells: [cell], every: 'day' }, { rows: [row], column, cells: [f], sums: true }, { rows: [row], column, cells: [cell, f], blocks: true }, { rows: [row], column, cells: [cell], sheet: f },
])].map((wide): [string, WideConfig] => [t, wide]))

const drop = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(${[...Object.keys(MEMBERS), ...OUTSIDERS, 'group'].join('|')})_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}

/** 每一筆的編號。 */
let at: Record<string, string>

/** 建到一半的時間，用來回看當時的樣子。 */
let born = 0
/** 第幾輪；上一輪逾時後還在背景送的要停下來，不然會算到這一輪。 */
let round = 0
async function build() {
  round++
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  for (const [who, access] of Object.entries({ ...MEMBERS, gone: 'edit' })) if (!GROUPED.includes(who)) await ok('POST', url('members'), { email: `${who}@example.com`, access })
  await ok('POST', url('members'), { email: 'pending@example.com' })
  at = {}
  for (const who of GROUPED) await ok('POST', url('groups'), { group: groups[who], access: LIMITED[who as 'gview'] })
  for (const m of (await ok('GET', url('members'))).groups) at[`share ${m.name}`] = `group:${m.id}`
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id

  const table = (name: string, fields: object[], who?: string) => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] }, who)
  await table('客戶', [{ name: '等級', kind: 'select', options: ['一般', '重要'] }, { name: '電話', kind: 'text' }])
  at.甲 = await add('客戶', { 名稱: '甲', 等級: '一般', 電話: '02-1' })
  at.乙 = await add('客戶', { 名稱: '乙', 等級: '一般', 電話: '02-2' })
  at.密客 = await add('客戶', { 名稱: '密客', 等級: '重要', 電話: '密02' })
  // 由 lcreate 建立，所以他能調整結構；裡面連到之後會藏起來的表。
  await table('活動', [{ name: '日期', kind: 'date' }, { name: '人數', kind: 'number' }, { name: '客戶名', kind: 'text' }, { name: '備註', kind: 'text' }], cookie.lcreate)
  at.活動 = await add('活動', { 名稱: '尾牙', 日期: '2026-12-30', 人數: '10', 客戶名: '甲', 備註: '辦在一樓' })
  await add('活動', { 名稱: '春酒', 日期: '2027-02-01', 人數: '12', 客戶名: '乙' })
  await table('薪資', [{ name: '金額', kind: 'number' }, { name: '職稱', kind: 'text' }, { name: '活動', kind: 'link', linkTable: '活動' }, { name: '場次', kind: 'links', linkTable: '活動' }])
  at.薪資 = await add('薪資', { 名稱: '密P5', 金額: '7777', 職稱: '密職', 活動: at.活動, 場次: at.活動 })
  await add('薪資', { 名稱: '密P6', 金額: '8888', 職稱: '密職2' })
  await ok('POST', url('tables', '活動', 'fields'), { name: '薪等', kind: 'link', linkTable: '薪資' })
  await ok('PUT', url('tables', '活動', 'fields', '薪等', 'lookups'), { fields: ['職稱'] })
  await ok('PATCH', url('tables', '活動', 'fields', '職稱'), { name: '薪職稱' }).catch(() => {})
  await ok('PUT', url('tables', '活動', 'rollups'), { name: '薪合計', rollup: { table: '薪資', link: '活動', total: { op: 'sum', field: '金額' } } })
  await ok('PUT', url('tables', '薪資', 'fields', '活動', 'lookups'), { fields: ['備註'] })
  await ok('POST', url('tables', '活動', 'changes'), { update: [{ id: at.活動, values: { 薪等: at.薪資 } }] })
  await ok('POST', url('tables', '活動', 'rules'), { kind: 'unique', fields: ['薪等', '名稱'] })

  await table('訂單', [{ name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '參與', kind: 'links', linkTable: '客戶' },
    { name: '薪等', kind: 'link', linkTable: '薪資' }, { name: '薪級', kind: 'links', linkTable: '薪資' }, { name: '金額', kind: 'number' }, { name: '成本', kind: 'number' }, { name: '日期', kind: 'date' },
    { name: '時間', kind: 'datetime' }, { name: '負責人', kind: 'person' }, { name: '備註', kind: 'text' }, { name: '完成', kind: 'checkbox' }])
  await ok('PUT', url('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['電話'] })
  await ok('PUT', url('tables', '訂單', 'fields', '薪等', 'lookups'), { fields: ['金額', '職稱'] })
  await ok('PUT', url('tables', '訂單', 'formulas'), { name: '毛利', formula: { first: '金額', steps: [{ op: '-', field: '成本' }] } })
  await ok('PUT', url('tables', '客戶', 'rollups'), { name: '筆數', rollup: { table: '訂單', link: '客戶' } })
  await ok('PUT', url('tables', '客戶', 'rollups'), { name: '合計', rollup: { table: '訂單', link: '客戶', total: { op: 'max', field: '金額' } } })
  // 隔兩層：統計「帶出來的薪資」、把統計的結果帶到另一張表。
  await ok('PUT', url('tables', '客戶', 'rollups'), { name: '薪總', rollup: { table: '訂單', link: '客戶', total: { op: 'sum', field: '薪等的金額' } } })
  await ok('PUT', url('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['電話', '合計', '薪總'] })
  const order = { 日期: '2026-12-28', 時間: '2026-12-28T01:00:00Z', 完成: false }
  at.A = await add('訂單', { ...order, 名稱: 'A', 部門: '業務', 客戶: at.甲, 參與: `${at.甲}\n${at.密客}`, 薪等: at.薪資, 薪級: at.薪資, 金額: '100', 成本: '40', 負責人: 'ledit@example.com' })
  at.B = await add('訂單', { ...order, 名稱: 'B', 部門: '業務', 客戶: at.密客, 金額: '200', 成本: '50' })
  at.密C = await add('訂單', { ...order, 名稱: '密C', 部門: '研發', 客戶: at.甲, 參與: at.甲, 金額: '9876', 成本: '1', 備註: '密備註' })
  born = Date.now()
  // 每月各一欄，內容存在明細表；看不到那一筆的人，明細也要看不到。
  for (const name of ['1月', '2月', '3月']) await ok('POST', url('tables', '訂單', 'fields'), { name, kind: 'text' })
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.A, values: { '1月': '訂金', '2月': '尾款' } }, { id: at.密C, values: { '1月': '密訂金', '3月': '密尾款' } }] })
  const { columns, dated, by, values, name: detail } = await ok('POST', url('tables', '訂單', 'spread', 'suggest'), { fields: ['1月', '2月', '3月'] })
  await ok('POST', url('tables', '訂單', 'spread'), { columns, dated, by, values, name: detail })
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.密C, values: { '1月': '密改訂金' } }] })
  // 負責人還在準備的草稿：除了他，每個人都不該知道有這張表，連看得到全部的人也一樣。
  await ok('POST', url('tables'), { name: '草案', draft: true, fields: [{ name: '名稱', kind: 'text' }, { name: '草欄', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }] })
  at.草案 = await add('草案', { 名稱: '密草一', 草欄: '密草二', 客戶: at.密客 })
  await ok('POST', url('tables', '草案', 'rows', at.草案, 'comments'), { text: '密草留言' })
  // 留下修改紀錄，以及大家共用、用到薪資的檢視與排版。
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.A, values: { 薪等: null, 參與: at.甲 } }] })
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.A, values: { 薪等: at.薪資, 參與: `${at.甲}\n${at.密客}` } }] })
  const names = (await ok<DatabaseContents>('GET', url('tables'))).tables.find((t) => t.name === '訂單')!.fields.map((f) => f.name)
  const arranged = { order: names, widths: { 薪等: 200, 名稱: 120 }, totals: { 薪等: 'filled', 金額: 'sum' } }
  await ok('PUT', url('tables', '訂單', 'layout'), arranged)
  const shared = await ok('POST', url('tables', '訂單', 'views'), { name: '共用', config: { ...config, ...arranged, filters: [{ field: '薪等', op: 'contains', value: '密P' }, { field: '部門', op: 'is', value: '業務' }],
    sorts: [{ field: '薪等', desc: true }], hidden: ['薪級'], group: '薪等', subgroup: '部門', remind: true } })
  at.view = shared.id
  at.board = (await ok('POST', url('tables', '訂單', 'views'), { kind: 'kanban', name: '看板', config: { ...config, by: '薪等', form: { intro: '', fields: ['名稱', '薪等'], required: ['薪等'] }, chart: { shape: 'bar', split: '薪等', total: { op: 'sum', field: '薪級' }, also: ['薪等的金額'] } } })).id
  // 時間軸與報告也會提到薪資的欄位與表格。
  at.report = (await ok('POST', url('tables', '訂單', 'views'), { kind: 'overview', name: '報告', config: { ...config, timeline: { end: '日期', lane: '薪等' }, tiles: [
    { table: '薪資' }, { table: '訂單', list: true, fields: ['名稱', '薪等'] }, { table: '訂單', total: { op: 'sum', field: '薪等的金額' } }, { table: '訂單', view: at.view }] } })).id
  // 跨表畫面從看得到的表走到薪資，再走回來。
  at.across = (await ok('POST', url('tables', '訂單', 'views'), { kind: 'across', name: '合起來', config: { ...config, across: acrossOf({ rows: [{ table: '薪資', link: '薪級' }], columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: [{ table: '薪資', link: '薪級' }], field: '金額', title: '薪的金額' },
    { id: 'c', path: [{ table: '客戶', link: '客戶' }], field: '名稱' }], filters: [{ field: 'b', op: 'gt', value: '1' }], totals: { b: 'sum' }, group: 'b' }) } })).id
  // 管理者只給自己看的畫面，名稱與條件都不能讓別人看到。
  at.mine = (await ok('POST', url('tables', '訂單', 'views'), { name: '密畫面', config, mine: true })).id
  await ok('PUT', url('tables', '訂單', 'sets'), { sets: [{ id: 's', name: '密組', parts: [{ field: '名稱' }, { field: '薪等', before: '密' }] }] })
  await ok('PUT', url('tables', '訂單', 'marks'), { marks: [{ field: '薪等', op: 'is', value: '密P5', color: 1, row: true, says: '密說法' }, { field: '部門', op: 'is', value: '業務', color: 2, row: false }, { field: '部門', op: 'is', value: '業務', and: [{ field: '薪等', op: 'is', value: '密P5' }], color: 3, row: true }] })
  await ok('PUT', url('tables', '訂單', 'fields', '薪等', 'look'), { colors: { 密P5: 1 } })

  // 請大家確認時的回覆，以及定期確認；看不到的那幾筆不能被動到。
  await ok('PUT', url('tables', '訂單', 'ask'), { field: '負責人', message: '' })
  const { rows: [asked] } = await pool.query('select id from tabloom.asks')
  for (const row of [at.B, at.密C]) await pool.query('insert into tabloom.answers (ask_id, row_id, user_id, ok, note) values ($1, $2, $3, false, $4)', [asked.id, row, ids.fedit, row === at.密C ? '密回覆' : '改一下'])
  await ok('PUT', url('tables', '訂單', 'check'), { every: 90, who: 'owner@example.com' })
  // 告示請大家改看薪資，看不到薪資的人不該知道有這張表。
  await ok('PUT', url('tables', '訂單', 'sign'), { text: '盤點中', until: later(30), instead: '薪資', clock })
  // 看得到全部的人說哪一筆有錯，看不到那一筆的人不該讀到，也不能結案。
  await ok('POST', url('tables', '訂單', 'reports'), { row: at.密C, note: '密回報', changes: [{ field: '備註', value: '密建議' }] }, cookie.fview)
  await ok('POST', url('tables', '訂單', 'reports'), { row: at.A, note: '密回報', changes: [{ field: '備註', value: '密建議' }] }, cookie.fview)
  at.report密 = (await pool.query('select id::text from tabloom.reports where row_id = $1 order by id desc limit 1', [at.密C])).rows[0].id

  // 留言可能抄了別人看不到的欄位；就算提到了他，也不能讓他看到。
  for (const [row, text] of [[at.密C, '密留言：密備註 9876'], [at.A, '密留言：薪等是密P5，金額 7777，備註密三']] as const) await ok('POST', url('tables', '訂單', 'rows', row!, 'comments'), { text }, cookie.fedit)
  at.comment密 = (await pool.query('select max(id)::text as id from tabloom.comments')).rows[0].id
  // 一份原檔同時放進了看得到與看不到的資料，一份只放進薪資，一份還沒放進任何地方：看不到全部的人，檔名與內容都不能讀到。
  const keep = async (name: string, rows: [string, string][]) => {
    const { id } = await ok<{ id: string }>('POST', url('originals'), { name, data: Buffer.from('密檔內容：薪資密P5，金額 7777').toString('base64') })
    for (const [table, row] of rows) await pool.query("insert into tabloom.original_rows (original_id, database_id, table_oid, row_id, quote) values ($1, $2, format('%I.%I', $3::text, $4::text)::regclass::oid::bigint, $5, '密抄')", [id, db, SCHEMA, table, row])
    return id
  }
  at.原檔 = await keep('密訂單.txt', [['訂單', at.A!], ['訂單', at.密C!]])
  at.原檔薪資 = await keep('密薪資.txt', [['薪資', at.薪資!]])
  at.原檔沒放 = await keep('密沒放.txt', [])
  await vi.waitFor(async () => expect((await pool.query("select count(*)::int as n from tabloom.originals where read = 'waiting'")).rows[0].n).toBe(0), 10_000)
  // 每個人都訂閱了每一張表，連看不到的也是（例如訂閱之後才收回權限），而且從最早的修改開始都還沒看過。
  await ok('PUT', url('watches'), { table: '訂單', row: at.密C, ...zone })
  at.watch密 = (await pool.query('select max(id)::text as id from tabloom.watches')).rows[0].id
  await pool.query(`insert into tabloom.watches (database_id, user_id, table_oid, zone, seen_at) select $1, u.id, c.oid::bigint, 'Asia/Taipei', now() - interval '20 days' from tabloom.users u, pg_class c where c.relnamespace = $2::regnamespace and c.relkind = 'r'`, [db, SCHEMA])
  await pool.query('insert into tabloom.comment_readers (comment_id, user_id, mentioned) select c.id, u, true from tabloom.comments c, unnest($1::bigint[]) u', [Object.values(ids)])
  // 還在等同意的修改：看不到那一筆的人不該知道，看得到那一筆的也不該讀到要改成什麼。
  await ok('PUT', url('tables', '訂單', 'gate'), { fields: ['備註'], add: false, del: false, only: [ids.fedit], people: [] })
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.A, values: { 備註: '密提案' } }, { id: at.密C, values: { 備註: '密提案' } }] }, cookie.fedit)
  const { rows: [sent] } = await pool.query<{ id: string; payload: Buffer }>('select id::text, payload from tabloom.proposals order by id desc limit 1')
  at.提案 = sent!.id
  at.提案版本 = createHash('sha256').update(sent!.payload).digest('base64url').slice(0, 16)
  // 管理者設定的自動化：會新增到薪資、會通知大家，也會送到別的系統；別人改資料觸發時，都不能透露內容。
  const auto = (table: string, name: string, more: object, url?: string) => ({ name, config: { match: 'all', zone: 'Asia/Taipei', ...more }, url, table })
  for (const [key, { table: t, ...body }] of Object.entries({
    rule密: auto('訂單', '密規則', { filters: [{ field: '薪等', op: 'contains', value: '密' }], notify: { fields: [], people: Object.keys(ids).filter((who) => who !== 'gone' && !(OUTSIDERS as readonly string[]).includes(who)).map((who) => `${who}@example.com`) }, create: { table: '薪資', values: [{ field: '名稱', from: '備註' }] } }),
    rule外: auto('訂單', '密外送', { filters: [{ field: '備註', op: 'contains', value: '密' }], send: { fields: ['名稱', '薪等'] } }, 'https://密hook.example.com/'),
  })) at[key] = (await ok('POST', url('tables', t, 'automations'), body)).id
  await ok('POST', url('tables', '訂單', 'changes'), { update: [{ id: at.密C, values: { 薪等: at.薪資 } }] })

  // 從看不到的內容整理出來的欄位，以及 AI 送回來、等著確認的：有原文、有依據，都不能讓別人看到。
  at.整理 = (await ok('POST', url('tables', '薪資', 'projections'), { field: '職稱', instruction: '密說明：怎麼分', fields: [{ name: '薪類型', options: ['密高階', '密一般'] }] })).id
  const helper = await ok('POST', url('my-keys'), { name: '密整理', tables: ['薪資'], write: false, create: false, days: 30 })
  const filled = await app.inject({ method: 'POST', url: '/api/v1/tell', headers: { host: 'localhost:3000', authorization: `Bearer ${helper.token}` }, payload: { about: 'filled', table: '薪資', set: at.整理, filled: [{ id: at.薪資, values: [{ field: '薪類型', value: '密高階', quote: '密職' }] }] } })
  expect([filled.statusCode, filled.json().left]).toEqual([200, 1])
  // 數字的算法：一份只用薪資；一份大家都看得到，但第一版、等著決定的修改與題目都寫著薪資。
  const sum = (t: string, filters: object[] = []) => ({ table: t, total: 'sum', field: '金額', match: 'all', filters }), plain = { unit: '', also: [] as string[] }
  const orders = { first: { ...sum('訂單'), date: '日期' } }, secret = { ...orders, then: { op: 'minus', piece: sum('薪資') } }
  at.算法密 = (await ok('POST', url('measures'), { ...plain, name: '密算法', note: '密說明', also: ['密叫法'], recipe: { first: sum('薪資') } })).id
  at.算法 = (await ok('POST', url('measures'), { ...plain, name: '訂單總額', note: '密舊說明', recipe: secret })).id
  await ok('PUT', url('measures', at.算法!), { ...plain, base: 1, why: '', note: '', recipe: orders })
  await ok('PUT', url('measures', at.算法!), { ...plain, base: 2, why: '密原因', note: '密新說明', recipe: secret }, cookie.fedit)
  await ok('POST', url('measures', at.算法!, 'checks'), { scope: {}, expected: '9876', note: '密題目' })
  await ok('POST', url('measures', at.算法!, 'checks'), { scope: { filters: [{ field: '薪等', op: 'contains', value: '密' }] }, expected: null, note: '密不對' }, cookie.fview)
  await ok('PUT', url('measures', 'words'), { word: '密說法二', measure: at.算法, filters: [{ field: '薪等', op: 'contains', value: '密' }] }, cookie.fview)
  at.算法改 = (await pool.query(`select max(id)::text as id from tabloom.measure_changes`)).rows[0].id
  // 別人教他的 AI 的步驟：沒有分享的，看不到名稱也拿不到內容。
  at.步驟 = (await ok('POST', url('skills'), { name: '密步驟', when: '密時候', steps: '密做法' })).id
  at.題目 = (await pool.query('select min(id)::text as id from tabloom.measure_checks')).rows[0].id
  // 限制之前先用自己的身分刪除，之後就不該再看到。
  for (const who of ['ledit', 'lcreate']) {
    const id = await add('訂單', { ...order, 名稱: `密刪${who}`, 部門: '研發' })
    await ok('POST', url('tables', '訂單', 'changes'), { remove: [id] }, cookie[who])
  }
  for (const who of Object.keys(LIMITED)) {
    const limit = (name: string, body: object) => ok('PUT', url('members', at[`share ${who}`] ?? ids[who]!, 'limits', name), { match: 'all', filters: [], ...body })
    await limit('訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }] })
    await limit('客戶', { filters: [{ field: '等級', op: 'is', value: '一般' }] })
    await limit('薪資', { hidden: true })
  }
  for (const who of Object.keys(COVERED)) for (const [name, columns] of Object.entries(COLUMNS)) await ok('PUT', url('members', ids[who]!, 'limits', name), { match: 'all', filters: [], columns })
  await ok('DELETE', url('members', ids.gone!))
  await ok('POST', url('requests'), { access: 'edit', note: '密申請' }, cookie.gone)
  at.request = (await ok('GET', url('requests')))[0].id
  at.token = (await ok('POST', url('keys'), { name: '客服的 AI', tables: ['訂單', '活動'] })).token
  at.key = (await ok('GET', url('keys')))[0].id
  // 看得到全部的人開的金鑰，以及等他確認的修改。
  const mine = (await ok('POST', url('my-keys'), { name: '密助理', tables: ['訂單', '薪資'], write: true, create: false, days: 30 }, cookie.fedit)).token
  // 用 AI 查不到的：薪資的給能維護整張薪資的人，沒有合適的表只給管理者。
  // 每個人一天能記的件數有限，這裡每一輪都要重建，所以直接放進去；實際送出的在 tell.test.ts。
  for (const [table, note] of [['薪資', '密獎金'], [null, '密草沒有合適的表']] as const) {
    await pool.query(`insert into tabloom.missing (database_id, table_oid, digest, payload) values ($1, to_regclass($2)::oid::bigint, $3, $4)`,
      [db, table && `${SCHEMA}."${table}"`, Buffer.from(note), new Secrets('x'.repeat(32), 'tabloom missing data').encrypt(note, db)])
  }
  // 看得到全部的人說過、已經補好的；收據落到別人手上也不能用。
  at.receipt = (await ok('POST', url('missing'), { table: '薪資', note: '密補上' }, cookie[built++ < 14 ? 'fview' : 'fedit']!)).receipt
  await add('薪資', { 名稱: '密補上' })
  const [pay, none] = await ok('GET', url('missing'))
  Object.assign(at, { 缺薪資: pay.id, 缺表: none.id })
  // 放很久的草稿，只有負責的人和管理者會被問。
  await pool.query(`update tabloom.drafts set at = now() - interval '30 days' where database_id = $1`, [db])
  // 表格自己的設定存在同一個地方，不能當成檢視來改。
  // 管理者刪除的表格：7 天內還在資料庫裡，但誰都不該看到。
  await table('薪刪掉', [{ name: '薪水', kind: 'number' }])
  await add('薪刪掉', { 名稱: '密刪', 薪水: '7777' })
  for (const who of [...Object.keys(LIMITED), ...Object.keys(COVERED)]) await ok('PUT', url('members', at[`share ${who}`] ?? ids[who]!, 'limits', '薪刪掉'), { hidden: true, match: 'all', filters: [] })
  at.gone = (await ok('DELETE', url('tables', '薪刪掉'))).id
  // 刪掉的畫面記在表格自己的設定裡，條件與名稱一樣不能露出來。
  for (const [key, mine] of [['goneView', false], ['goneMine', true]] as const) {
    at[key] = (await ok('POST', url('tables', '訂單', 'views'), { name: '密薪等 刪掉的', config: { ...config, filters: [{ field: '薪等', op: 'is', value: at.密P5 ?? '密P5' }], sorts: [{ field: '薪等', desc: false }] }, mine })).id
    await ok('DELETE', url('views', at[key]!))
  }
  at.base = (await pool.query(`select id::text from tabloom.views where database_id = $1 and table_name = '訂單' and kind = 'base'`, [db])).rows[0].id
  await ok('POST', url('tables', '薪資', 'rules'), { kind: 'unique', fields: ['名稱'] })
  at.program = (await ok('POST', url('programs'), { name: '密程式', tables: [{ table: '薪資', match: ['名稱'], fields: ['金額'] }], create: true, remove: true, days: 30 })).id
  at.myKey = (await ok('GET', url('my-keys'), undefined, cookie.fedit)).keys[0].id
  const proposed = await app.inject({ method: 'POST', url: encodeURI('/api/v1/tables/薪資/rows'), headers: { host: 'localhost:3000', authorization: `Bearer ${mine}` }, payload: { rows: Array.from({ length: 21 }, () => ({ values: [{ field: '名稱', value: '密新' }] })) } })
  expect(proposed.json().state).toBe('waiting')
  at.waiting = (await ok('GET', url('ai-changes'), undefined, cookie.fedit)).waiting[0].id
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', backup: new Backup(''), playground: 'postgres://nowhere.invalid/none' })
  app = created.app
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(email, admin), 'correct horse battery')).token}`
  owner = await signUp('owner@example.com', true)
  for (const who of [...Object.keys(MEMBERS), ...OUTSIDERS]) if (who !== WHOLE) cookie[who] = await signUp(`${who}@example.com`)
  // 其他人都是用 email 邀請的，所以全公司裡只有他。
  cookie[WHOLE] = `tabloom_session=${(await created.auth.loginWith({ issuer: 'https://sso.example.com', subject: WHOLE, email: `${WHOLE}@example.com` })).token}`
  for (const who of GROUPED) {
    groups[who] = (await ok('POST', '/api/groups', { name: who, ...(who === WHOLE && { claim: EVERYONE }) })).id
    if (who !== WHOLE) await ok('POST', `/api/groups/${groups[who]}/people`, { emails: [`${who}@example.com`] })
  }
}, 60_000)
afterAll(async () => { await drop(); await app.close(); await pool.end() })

// ---- 每個 API 怎麼試 ----

/** 「問問看」調整過的查詢，每個能寫欄位名稱的地方都試一次看不到的欄位與表格。 */
const plan = { match: 'all', filters: [], sorts: [], take: null, calc: null, versus: null }
const PLANS = [
  { filters: [{ field: '金額', link: '薪等', op: 'gt', value: '1' }] }, { filters: [{ field: '職稱', link: '薪級', op: 'contains', value: '密' }] },
  { filters: [{ field: '電話', link: '客戶', op: 'contains', value: '密' }] }, { filters: [{ field: '客戶', op: 'contains', value: '密' }] },
  { filters: [{ field: '薪資', from: '活動', op: 'isTrue' }] }, { filters: [{ field: '訂單', from: '薪等', op: 'isFalse' }] }, { filters: [{ field: '訂單', from: '客戶', op: 'isTrue' }] },
  { filters: [{ field: '金額', op: 'gt', than: { field: '金額', link: '薪等' } }] }, { filters: [{ field: '薪等的金額', op: 'gt', than: { field: '成本' } }] },
  { filters: [{ field: '日期', to: '薪等', op: 'gt', value: '0' }] }, { filters: [{ field: '金額', op: 'constructor', than: { field: '成本' } }] },
  { sorts: [{ field: '薪等', desc: true }], take: 1 }, { sorts: [{ field: '日期', to: '薪等', desc: true }], take: 1 }, { sorts: [{ field: '金額', times: '薪等的金額', desc: true }], take: 1 },
  ...['薪等', '薪等的金額', '薪合計'].flatMap((field) => ['sum', 'min', 'max', 'distinct', 'spread'].map((op) => ({ calc: { op, field } }))),
  { calc: { op: 'sum', field: '金額', times: { field: '金額', link: '薪等' } } }, { calc: { op: 'sum', field: '金額', per: '薪等的金額' } }, { calc: { op: 'max', field: '日期', to: '薪等' } },
  { filters: [{ field: '名稱', op: 'isNot', than: { field: '電話', link: '客戶' } }] }, { filters: [{ field: '名稱', op: 'is', than: { field: '職稱', link: '薪等' } }] }, { filters: [{ field: '薪等', op: 'isNot', than: { field: '名稱' } }] },
  { calc: { op: 'count', share: [{ field: '電話', link: '客戶', op: 'contains', value: '密' }] } }, { calc: { op: 'sum', field: '薪等的金額', share: [{ field: '薪等', op: 'contains', value: '密' }] } },
  { filters: [{ field: '訂單', from: '客戶', op: 'isTrue', where: [{ field: '薪等', op: 'contains', value: '密' }] }] }, { filters: [{ field: '薪資', from: '活動', op: 'isTrue', where: [{ field: '職稱', op: 'contains', value: '密' }] }] },
  { filters: [{ field: '金額', op: 'gt', than: { field: '金額', link: '薪等', times: '金額', rate: 0.5 } }] }, { filters: [{ field: '金額', op: 'is', than: { field: '成本', times: '薪等的金額' } }] },
  { filters: [{ field: '訂單', from: '客戶', op: 'isTrue', where: [{ field: '職稱', link: '薪等', op: 'contains', value: '密' }] }] }, { filters: [{ field: '訂單', from: '客戶', op: 'gte', value: '1', where: [{ field: '薪等', op: 'contains', value: '密' }] }] },
  { filters: [{ field: '訂單', from: '客戶', op: 'gt', value: '0', sum: '薪等的金額' }] }, { filters: [{ field: '薪資', from: '活動', op: 'gt', value: '0', sum: '金額' }] },
  { calc: { op: 'sum', field: '金額', against: { field: '訂單', from: '客戶', sum: '薪等的金額', as: 'left' } } }, { calc: { op: 'sum', field: '編號', against: { field: '薪資', from: '活動', sum: '金額', as: 'over' } } },
  { calc: { op: 'sum', field: '薪等的金額', unit: '公克' } },
  { calc: { op: 'sum', field: '金額', also: '薪等的金額' } }, { calc: { op: 'sum', field: '薪等的金額', also: '成本', by: { field: '薪等' } } },
  { calc: { op: 'sum', field: '金額', minus: '薪等的金額' } }, { calc: { op: 'count', by: { field: '薪等' }, having: { op: 'gte', value: '1' } } },
  { calc: { op: 'max', field: '客戶' } }, { calc: { op: 'distinct', field: '客戶' } },
  { calc: { op: 'count', by: { field: '薪等' } } }, { calc: { op: 'count', by: { field: '職稱', link: '薪等' } } }, { calc: { op: 'count', by: { field: '電話', link: '客戶' } } }, { calc: { op: 'count', by: { field: '客戶' }, top: { desc: true, n: 5 } } },
  { calc: { op: 'sum', field: '金額', by: { field: '名稱' } } },
  { calc: { op: 'count' }, versus: { sides: [{ label: '1', filters: [{ field: '薪等', op: 'contains', value: '密' }] }, { label: '2', filters: [{ field: '電話', link: '客戶', op: 'contains', value: '密' }] }], desc: true } },
]

const TABLES = ['訂單', '客戶', '薪資', '活動', '訂單的參與', '訂單的薪級', '訂單明細', '草案']
const FIELDS = ['名稱', '部門', '客戶', '參與', '薪等', '薪級', '金額', '職稱', '備註', '薪合計', '1月', '內容']
const FILTERS = [{ field: '名稱', op: 'contains', value: '密' }, { field: '客戶', op: 'contains', value: '密' }, { field: '薪等', op: 'contains', value: '密' }, { field: '電話', op: 'contains', value: '密' }, { field: '部門', op: 'is', value: '研發' }]
type Attempt = [params: string[], body?: object]
const each = <T,>(items: T[], make: (item: T) => Attempt[]) => items.flatMap(make)
const rowsOf = () => [at.A!, at.B!, at.密C!, at.密客!, at.薪資!, '1', '2', '3']
const originalIds = () => [at.原檔!, at.原檔薪資!, at.原檔沒放!]
/** 測試時的修改要算在上一週。 */
const nextWeek = () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
const zone = { timeZone: 'Asia/Taipei' }
const formula = { first: '薪合計', steps: [{ op: '+', number: '1' }] }
const limitBody = { match: 'all', filters: [] }
const rollupBodies = [{ table: '薪資', link: '活動' }, { table: '薪資', link: '活動', total: { op: 'sum', field: '金額' } }, { table: '訂單', link: '客戶', total: { op: 'max', field: '金額' } }]
const spreadOf = (...fields: string[]) => ({ columns: fields.map((f) => ({ field: f, at: f, measure: '' })), dated: false, by: '項目', values: [{ measure: '', value: '內容' }] })
/** 匯入的檔案；有的資料看得到、有的看不到。 */
let batches: string[] = []
const people = () => [...Object.values(ids), at['share gview']!, at['share gedit']!]

/** 條件、通知、新增與送出的欄位，各試一次看不到的。 */
const AUTOMATIONS = [
  ...FILTERS.map((f) => ({ match: 'all', filters: [f], zone: 'Asia/Taipei', notify: { fields: [], people: ['ledit@example.com'] } })),
  ...['薪資', '客戶', '訂單'].flatMap((table) => ['薪等', '備註', '名稱', '客戶'].map((from) => ({ match: 'all', filters: [FILTERS[0]!], zone: 'Asia/Taipei', create: { table, values: [{ field: '名稱', from }] } }))),
  { match: 'all', filters: [FILTERS[0]!], zone: 'Asia/Taipei', send: { fields: ['名稱', '薪等'] } },
]

/** 參數依序填進網址的 :db 以外的位置。 */
const booksOf = (more: object) => ({ tables: [{ name: '搬來的', file: 'a.xlsx', fields: ['a'], kinds: ['text'], rows: [['1']], order: ['a'] }], links: [], computed: [], views: [], ...zone, ...more })
let built = 0
const linkAsk = (kind: string, table: string, field: string) => ({ kind, system: 'x', purpose: 'x', days: 90, tables: [{ table, match: kind === 'write' ? [field] : [], fields: [field] }], create: false, remove: false, access: 'view' })
const PLAIN = { unit: '', note: '', also: [] }, MEASURED = () => [at.算法密!, at.算法!]
/** 每一張表的每一欄都拿來加總、當條件，也放在第二個數字。 */
const RECIPES = () => TABLES.flatMap((table) => [...FIELDS, '薪等.名稱', '薪等.金額', '客戶.名稱', '活動.備註'].flatMap((field) => {
  const each = { first: { table, total: 'sum', field: '金額', with: { op: 'times', field }, match: 'all', filters: [] } }
  const piece = { table, total: 'count', match: 'all', filters: [{ field, op: 'contains', value: '密' }] }
  return [each, { first: { table, total: 'distinct', field, match: 'all', filters: [] } }, { first: { table, total: 'max', field, match: 'all', filters: [] } }, { first: { table: '訂單', total: 'count', match: 'all', filters: [] }, then: { op: 'minus', piece } }]
}))
/** 每一種寫法都配到一種範圍；全部互相搭配要試幾萬次。 */
const some = <T,>(items: T[], i: number) => items[i % items.length]!
const SCOPES = [{}, ...['薪等', '客戶', '名稱', '部門', '備註', '薪等.名稱'].flatMap((field) => [{ by: { field } }, { filters: [{ field, op: 'contains', value: '密' }] }]), { by: { every: 'month' } }]
const ATTEMPTS: Record<string, () => Attempt[]> = {
  'GET /api/databases': () => [[[]]],
  'POST /api/databases': () => [[[], { ...target, username: 'nobody', password: 'x' }]],
  'PATCH /api/databases/:db': () => [[[], { name: 'x' }]],
  // 由誰負責、停用與刪除：成員只看得到公開的部分，決定都由負責人做。
  'GET /api/databases/:db/about': () => [[[]]],
  'PUT /api/databases/:db/about': () => [[[], { dept: '偷改', purpose: '偷改', secrecy: 'public', keep: 'none', keepUntil: null, deputy: null }]],
  'POST /api/databases/:db/kept': () => [[[]]],
  'PUT /api/databases/:db/state': () => ['active', 'readonly', 'archived'].map((state): Attempt => [[], { state, note: '' }]),
  'PUT /api/databases/:db/objection': () => [[[], { note: '還要用' }], [[], { note: '' }]],
  'GET /api/databases/:db/data': () => [[[]]],
  'DELETE /api/databases/:db/data': () => [[[], { name: '測試', tables: [] }], [[], { name: '測試', tables: ['薪資'] }]],
  'PUT /api/databases/:db/credentials': () => [[[], { username: 'postgres', password: 'x' }]],
  'GET /api/databases/:db/members': () => [[[]]],
  'POST /api/databases/:db/members': () => [[[], { email: 'stranger@example.com', access: 'edit' }], [[], { email: 'lview@example.com', access: 'edit' }]],
  'PATCH /api/databases/:db/members/:user': () => each(people(), (p) => [[[p], { access: 'edit' }]]),
  'PUT /api/databases/:db/owner': () => each(people(), (p) => [[[], { user: p }]]),
  'POST /api/databases/:db/owner/take': () => [[[]]],
  'DELETE /api/databases/:db/members/:user': () => each(people(), (p) => [[[p]]]),
  'POST /api/databases/:db/members/:user/follow': () => each(people(), (p) => [[[p]]]),
  'POST /api/databases/:db/groups': () => each(Object.values(groups), (group) => [[[], { group, access: 'edit' }]]),
  'PATCH /api/databases/:db/groups/:id': () => each(GROUPED, (g) => [[[at[`share ${g}`]!.slice(6)], { access: 'edit' }]]),
  'DELETE /api/databases/:db/groups/:id': () => each(GROUPED, (g) => [[[at[`share ${g}`]!.slice(6)]]]),
  // 誰都能替自己申請，測試在 sharing.test.ts；這裡確認看不到、也不能處理別人的申請。
  'GET /api/databases/:db/requests': () => [[[]]],
  'GET /api/databases/:db/access-events': () => [[[]], [['?person=owner']]],
  'GET /api/databases/:db/review': () => [[[]]],
  'POST /api/databases/:db/review': () => each(people(), (p) => [[[], { keep: [p], remove: [p], follow: [p], keepTeams: ['1'], stopTeams: ['1'] }]]),
  'POST /api/databases/:db/requests/:id/approve': () => [[[at.request!], { access: 'edit' }]],
  'POST /api/databases/:db/requests/:id/refuse': () => [[[at.request!], { reply: 'x' }]],
  // 搬進來：不能替別人的資料庫建立表格。從這裡搬出去會不會多給，在 relocate.test.ts。
  'POST /api/databases/:db/moves': () => [true, false].map((check): Attempt => [[], { from: '1', tables: [{ name: 'x' }], timeZone: 'Asia/Taipei', check }]),
  'GET /api/databases/:db/accounts': () => [[[]]],
  'POST /api/databases/:db/accounts': () => [[[], { name: 'x', access: 'edit' }]],
  'POST /api/databases/:db/accounts/:id/password': () => [[['1']]],
  'PATCH /api/databases/:db/accounts/:id': () => [[['1'], { name: 'x', access: 'edit' }]],
  'DELETE /api/databases/:db/accounts/:id': () => [[['1']]],
  'GET /api/databases/:db/keys': () => [[[]]],
  'POST /api/databases/:db/keys/preview/:table': () => each(TABLES, (t) => [[[t], limitBody], [[t], { match: 'all', filters: [{ field: '名稱', op: 'contains', value: '密' }] }]]),
  'POST /api/databases/:db/keys': () => each(TABLES, (t) => [[[], { name: 'x', tables: [t] }]]),
  'PUT /api/databases/:db/keys/:id': () => [[[at.key!], { tables: ['薪資'] }]],
  'POST /api/databases/:db/keys/:id/token': () => [[[at.key!], {}]],
  'DELETE /api/databases/:db/keys/:id': () => [[[at.key!]]],
  // 個人金鑰的內容在下面另外試；這裡確認選不到看不到的表格，也碰不到別人的。
  'GET /api/databases/:db/programs': () => [[[]]],
  'GET /api/databases/:db/programs/news': () => [[[]]],
  'POST /api/databases/:db/programs': () => each(TABLES, (t) => [{ match: [], fields: [] }, { match: ['名稱'], fields: ['名稱', '金額'] }].map((g): Attempt => [[], { name: 'x', tables: [{ table: t, ...g }], create: true, remove: true, days: 30 }])),
  'PUT /api/databases/:db/programs/:id': () => [[[at.program!], { name: 'x', tables: [{ table: '薪資', match: ['名稱'], fields: ['金額'] }], create: true, remove: true }]],
  'POST /api/databases/:db/programs/:id/token': () => [[[at.program!], { days: 30 }]],
  'POST /api/databases/:db/programs/:id/resume': () => [[[at.program!], { days: 30 }]],
  'POST /api/databases/:db/programs/:id/pause': () => [[[at.program!]]],
  'POST /api/databases/:db/programs/:id/take': () => [[[at.program!]]],
  'DELETE /api/databases/:db/programs/:id': () => [[[at.program!]]],
  'POST /api/databases/:db/tables/:table/apart': () => each(TABLES, (t): Attempt[] => [[[t]]]),
  'GET /api/databases/:db/my-keys': () => [[[]]],
  'POST /api/databases/:db/my-keys': () => each(TABLES, (t) => [false, true].map((on): Attempt => [[], { name: 'x', tables: [t], write: on, create: on, days: 30 }])),
  'PUT /api/databases/:db/my-keys/:id': () => [[[at.myKey!], { name: 'x', tables: ['薪資'], write: true, create: false }], [[at.myKey!], { name: 'x', tables: ['訂單'], write: true, create: false }]],
  'POST /api/databases/:db/my-keys/:id/token': () => [[[at.myKey!], { days: 30 }]],
  'DELETE /api/databases/:db/my-keys/:id': () => [[[at.myKey!]]],
  'GET /api/databases/:db/member-keys': () => [[[]]],
  'DELETE /api/databases/:db/member-keys/:id': () => [[[at.myKey!]]],
  'POST /api/databases/:db/ai-asks/open': () => [[[], { ask: 'x'.repeat(80) }]],
  'GET /api/databases/:db/ai-changes': () => [[[]], [['?after=0']]],
  'GET /api/databases/:db/ai-changes/:id': () => [[[at.waiting!]]],
  'POST /api/databases/:db/ai-changes/:id/seen': () => [[[at.waiting!]]],
  'POST /api/databases/:db/ai-changes/:id/accept': () => [[[at.waiting!]]],
  'POST /api/databases/:db/ai-changes/:id/retarget': () => ['1', '2', '3', '4', '5'].map((to): Attempt => [[at.waiting!], { row: 0, to }]),
  'POST /api/databases/:db/ai-changes/:id/refuse': () => [[[at.waiting!]]],
  'POST /api/databases/:db/ai-changes/:id/undo': () => [[[at.waiting!]]],
  'POST /api/databases/:db/members/:user/limits/:table/preview': () => each(people(), (p) => each(TABLES, (t) => [[[p, t], limitBody]])),
  'PUT /api/databases/:db/members/:user/limits/:table': () => each(people(), (p) => each(TABLES, (t) => [[[p, t], limitBody]])),
  'GET /api/databases/:db/tables': () => [[[]]],
  'POST /api/databases/:db/tables': () => [[[], { name: '新的' }], [[], { name: '新的2', fields: [{ name: 'x', kind: 'link', linkTable: '薪資' }] }], [[], { name: '新的3', hiddenFrom: people() }], [[], { name: '新的4', fields: [{ name: 'x', kind: 'links', linkTable: '客戶' }] }]],
  'GET /api/databases/:db/practice': () => [[[]]], 'DELETE /api/databases/:db/practice': () => [[[]]], 'PUT /api/databases/:db/practice': () => [[[]]],
  'POST /api/databases/:db/practice': () => [[[], { level: 7, clock: { today: '2026-12-29', timeZone: 'UTC' } }], [[], { level: 9, clock: { today: '2026-12-29', timeZone: 'UTC' } }]],
  'POST /api/databases/:db/templates': () => [[[], { template: 'equipment', clock: { today: '2026-12-29', timeZone: 'UTC' } }], [[], { template: 'equipment', clock: { today: '2026-12-29', timeZone: 'UTC' }, hiddenFrom: people() }], [[], { template: '薪資', clock: { today: '2026-12-29', timeZone: 'UTC' } }]],
  'POST /api/databases/:db/again': () => each(TABLES, (t) => [[[], { table: t, changed: 0, clock: { today: '2026-12-29', timeZone: 'UTC' } }]]),
  'POST /api/databases/:db/again/undo': () => each(TABLES, (t) => (t === '活動' ? [] : [[[], { made: [t], gone: [] }], [[], { made: [], gone: ['1'] }]])),
  'GET /api/databases/:db/tables/:table/samples': () => each(TABLES, (t) => each(['keep', 'remove'], (e) => [[[t, `?edited=${e}`]]])),
  'PATCH /api/databases/:db/tables/:table': () => each(TABLES, (t) => (t === '活動' ? [] : [[[t], { name: '改名' }]])),
  'PUT /api/databases/:db/tables/:table/notes': () => each(TABLES, (t) => [[[t], { table: '偷改說明' }], ...each(FIELDS, (f): Attempt[] => [[[t], { fields: { [f]: '偷改說明' } }]])]),
  'POST /api/databases/:db/tables/:table/fields': () => each(TABLES, (t) => [[[t], { name: '新欄', kind: 'link', linkTable: '薪資' }], [[t], { name: '新欄2', kind: 'links', linkTable: '客戶' }], [[t], { name: '新欄3', kind: 'link', linkTable: '客戶' }], [[t], { name: '薪等', kind: 'text' }]]),
  'POST /api/databases/:db/tables/:table/formulas/preview': () => each(TABLES, (t) => [[[t], formula], [[t], { first: '金額', steps: [{ op: '*', number: '2' }] }]]),
  'PUT /api/databases/:db/tables/:table/formulas': () => each(TABLES, (t) => [[[t], { name: '薪合計', was: '薪合計', formula }], [[t], { name: '偷', formula }]]),
  'GET /api/databases/:db/tables/:table/fields/:field/conversion': () => each(TABLES, (t) => each(FIELDS, (f) => each(['number', 'select', 'links'], (to) => [[[t, f, `?to=${to}`]]]))),
  'PATCH /api/databases/:db/tables/:table/fields/:field': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f], { kind: 'select' }], [[t, f], { kind: 'links' }], [[t, f], { name: '偷改' }]])),
  'PUT /api/databases/:db/tables/:table/fields/:field/lookups': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f], { fields: ['名稱'] }], [[t, f], { fields: [] }]])),
  'PUT /api/databases/:db/tables/:table/rollups': () => each(TABLES, (t) => each(rollupBodies, (r) => [[[t], { name: '偷統計', rollup: r }], [[t], { name: '薪合計', was: '薪合計', rollup: { table: '新的4', link: 'x' } }]])),
  'GET /api/databases/:db/tables/:table/fields/:field/impact': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'POST /api/databases/:db/tables/:table/fields/:field/plan': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f], { action: 'delete', note: '要刪了' }]])),
  'DELETE /api/databases/:db/tables/:table/fields/:field/plan': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'DELETE /api/databases/:db/tables/:table/fields/:field': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'POST /api/databases/:db/tables/:table/fields/:field/connect/preview': () => each(TABLES, (t) => each([...FIELDS, '客戶名'], (f) => each(['客戶', '薪資'], (to) => [[[t, f], { to }], [[t, f], { to, many: true }]]))),
  'POST /api/databases/:db/tables/:table/fields/:field/connect': () => each(TABLES, (t) => each([...FIELDS, '客戶名'], (f) => each(['客戶', '薪資'], (to) => [[[t, f], { to, add: true, acceptLoss: 0 }], [[t, f], { to, many: true, add: true, acceptLoss: 0 }]]))),
  'POST /api/databases/:db/tables/:table/fields/:field/disconnect': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'GET /api/databases/:db/tables/:table/advice': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/advice/decline': () => each(TABLES, (t) => [[[t], { keys: [['split', '薪等']] }]]),
  'GET /api/databases/:db/tables/:table/fields/:field/matches': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'GET /api/databases/:db/hint': () => each([...FIELDS, ...TABLES], (f) => [[[`?field=${encodeURIComponent(f)}`]]]),
  'GET /api/databases/:db/fresh': () => [[['?table=薪資']], [['?table=訂單&table=薪資']]],
  'POST /api/databases/:db/fresh': () => each([...TABLES, '不存在'], (t) => [[[], { tables: [t], here: { tab: 'x', table: t, row: '1', field: '名稱' } }]]),
  'GET /api/databases/:db/splits': () => [[[]]],
  'GET /api/databases/:db/projections/ready': () => [[[]]],
  'POST /api/databases/:db/tables/:table/projections': () => each(TABLES, (t) => each(FIELDS, (field) => [[[t], { field, instruction: '', fields: [{ name: '偷整理', options: [] }] }]])),
  'POST /api/databases/:db/tables/:table/projections/marks': () => each(TABLES, (t) => [[[t], { ids: rowsOf() }]]),
  'PUT /api/databases/:db/tables/:table/projections/:id': () => each(TABLES, (t) => [[[t, at.整理!], { instruction: '偷改' }]]),
  'GET /api/databases/:db/tables/:table/projections/:id/answers': () => each(TABLES, (t) => [[[t, at.整理!]]]),
  'POST /api/databases/:db/tables/:table/projections/:id/accept': () => each(TABLES, (t) => [[[t, at.整理!], { rows: [{ id: at.薪資!, seen: 'x' }] }]]),
  'POST /api/databases/:db/tables/:table/projections/:id/reject': () => each(TABLES, (t) => [[[t, at.整理!], { rows: [{ id: at.薪資!, seen: 'x' }] }]]),
  'DELETE /api/databases/:db/tables/:table/projections/:id': () => each(TABLES, (t) => [[[t, at.整理!]], [[t, at.整理!, '?fields=remove']]]),
  'POST /api/databases/:db/tables/:table/split/preview': () => each(TABLES, (t) => each(FIELDS, (by) => [[[t], { by, fields: ['備註'] }]])),
  'POST /api/databases/:db/tables/:table/split': () => each(TABLES, (t) => each(FIELDS, (by) => [[[t], { by, fields: ['備註'], name: `拆${by}`, acceptLoss: 99 }]])),
  'POST /api/databases/:db/tables/:table/reconnect': () => each(TABLES, (t) => each(TABLES, (to) => each(FIELDS, (f) => [[[t], { field: f, was: f, to, many: false, lookups: [{ name: '備註', field: f }], cells: [{ id: '1', now: null, links: ['1'] }] }]]))),
  'POST /api/databases/:db/tables/:table/split/undo': () => each(TABLES, (t) => each(TABLES, (created) => [[[t], { created, link: '客戶', fields: [{ name: '名稱', type: 'text', kind: 'text', options: [], required: false }], cells: [], forms: [] }]])),
  'POST /api/databases/:db/tables/:table/spread/suggest': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t], { fields: [f, '備註'] }]])),
  'POST /api/databases/:db/tables/:table/spread/preview': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t], spreadOf(f, '備註')]])),
  'POST /api/databases/:db/tables/:table/spread': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t], { ...spreadOf(f, '名稱'), name: `攤${f}` }], [[t], { ...spreadOf(f, '2月'), name: '訂單明細' }]])),
  'POST /api/databases/:db/tables/:table/cells': () => each(TABLES, (t) => [[[t], { detail: '訂單明細', name: '4月', at: '4月', value: '內容' }], [[t], { detail: '薪資', name: '4月', at: '4月', value: '金額' }]]),
  'POST /api/databases/:db/tables/:table/tidied': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/unspread': () => each(TABLES, (t) => [[[t], { detail: '訂單明細' }], [[t], { detail: '薪資' }]]),
  'POST /api/databases/:db/tables/:table/rules/check': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t], { kind: 'unique', fields: [f] }]])),
  'POST /api/databases/:db/tables/:table/rules': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t], { kind: 'unique', fields: [f] }]])),
  'PUT /api/databases/:db/tables/:table/rules/:rule': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, at.rule ?? 'x'], { kind: 'unique', fields: [f] }]])),
  'DELETE /api/databases/:db/tables/:table/rules/:rule': () => each(TABLES, (t) => [[[t, at.rule ?? 'x']]]),
  // 回答會重複他自己寫的條件，所以條件裡不寫要找的那幾個字。
  'POST /api/databases/:db/tables/:table/answer': () => each(TABLES, (t) => [
    { totals: [{ field: '金額', op: 'max' as const }] }, { search: 'P' }, { filters: [{ field: '薪等', op: 'contains' as const, value: 'P' }] }, { filters: [{ field: '薪等.職稱', op: 'contains' as const, value: 'P' }] }, { filters: [{ field: '客戶.電話', op: 'notEmpty' as const }] },
    { filters: [{ field: '備註', op: 'notEmpty' as const }] }, ...['部門', '薪等', '職稱', '客戶', '電話', '名稱'].map((field) => ({ groupBy: { field } })), { totals: [{ field: '薪合計', op: 'max' as const }] },
    ...['薪資', '訂單', '草案'].flatMap((table) => [true, false].map((has) => ({ related: [{ table, has, filters: [{ field: '名稱', op: 'notEmpty' as const }] }] }))),
  ].map((q): Attempt => [[t], { code: answerCode(q)! }])),
  'POST /api/databases/:db/tables/:table/query': () => each(TABLES, (t) => [
    [[t], everything], [[t], { ...everything, search: '密' }], [[t], { ...everything, totals: { 金額: 'max', 薪等: 'filled', 電話: 'max', 合計: 'max', 筆數: 'sum' } }],
    ...each(FILTERS, (f) => [[[t], { ...everything, filters: [f] }], [[t], { ...everything, within: [f] }]]),
    ...each(['客戶', '薪等', '部門', '電話', '參與', '職稱'], (f): Attempt[] => [[[t], { ...everything, group: f }], [[t], { ...everything, group: '部門', subgroup: f, folded: true, totals: { 金額: 'sum' } }], [[t], { ...everything, sorts: [{ field: f, desc: true }] }],
      [[t], { ...everything, picks: [{ field: f, key: '研發' }] }]])]),
  'POST /api/databases/:db/tables/:table/chart': () => each(TABLES, (t) => each(['客戶', '薪等', '部門', '電話', '日期', '參與'], (by) => [[[t], { match: 'all', filters: [], search: '', by, chart: {} }],
    [[t], { match: 'all', filters: [], search: '', by, chart: { total: { op: 'max', field: '金額' }, split: '薪等' } }], [[t], { match: 'all', filters: [], search: '', by, chart: { total: { op: 'sum', field: '金額' }, split: '客戶', every: 'month' } }],
    [[t], { match: 'all', filters: [], within: [{ field: by, op: 'notEmpty' }], search: '', by: '名稱', chart: {} }]])),
  'POST /api/databases/:db/tables/:table/across': () => each(acrosses(), ([t, across]) => [[[t], { across, search: '', limit: 100, offset: 0 }], [[t], { across, search: '密', limit: 100, offset: 0 }]]),
  'POST /api/databases/:db/tables/:table/across/groups': () => each(acrosses(), ([t, across]) => [[[t], { across, search: '', offset: 0 }], [[t], { across: { ...across, group: 'n' }, search: '', offset: 0 }]]),
  'POST /api/databases/:db/tables/:table/across/export': () => each(acrosses(), ([t, across]) => [[[t], { across, search: '', clock }]]),
  'POST /api/databases/:db/tables/:table/wide': () => each(wides(), ([t, wide]) => ['密'].flatMap((search): Attempt[] => [[[t], { match: 'all', filters: [], search: '', wide, limit: 100, offset: 0, clock }], [[t], { match: 'all', filters: [], within: [{ field: '薪等', op: 'contains', value: '密' }], search, wide, sheet: at.密客!, limit: 100, offset: 0, clock }]])),
  // 看得到的格子、看不到的那一筆的格子，以及假裝看過某一筆。
  'POST /api/databases/:db/tables/:table/wide/changes': () => each(wides().filter(([t, w]) => !w.sheet && !w.blocks && w.rows.join() === WIDE[t]![0] && w.column === WIDE[t]![1]), ([t, wide]) => each([[at.甲!, '業務'], [at.密客!, '研發'], ['A', '業務'], ['密C', '研發'], ['密客', '重要'], [at.活動!, '辦在一樓']], ([row, column]): Attempt[] => (['密C', at.密客!].includes(row!) ? [null, at.密C!] : [null]).map((id): Attempt =>
    [[t], { wide, edits: wide.cells.map((field) => ({ row: wide.rows.map(() => row!), column: ['日期', '月份'].includes(wide.column) ? '2026-12-28' : column!, field, value: field === '薪等' ? at.薪資! : ['名稱', '備註', '1月', '內容'].includes(field) ? '改' : '5', seen: id && { id, value: null } })), clock }]))
    .concat([[[t], { wide, fixed: [{ field: '客戶', value: at.密客! }], edits: [{ row: wide.rows.map(() => '新的'), column: null, field: wide.cells[0]!, text: '密客', seen: null, more: true }], clock }]])),
  'POST /api/databases/:db/tables/:table/rows': () => each(TABLES, (t) => [[[t], { values: { 名稱: '新', 部門: '研發' } }], [[t], { values: { 名稱: '新', 客戶: at.密客! } }], [[t], { values: { 名稱: '新', 參與: at.密客! } }], [[t], { values: { 名稱: '新', 薪等: at.薪資! } }], [[t], { values: { 名稱: '新' } }]]),
  // 各表的編號會重複。訂單 A 是他看得到、也可以刪的，它自己的配對會跟著消失，所以不刪它。
  'POST /api/databases/:db/tables/:table/changes': () => each(TABLES, (t) => [...each(rowsOf(), (id): Attempt[] => [[[t], { update: [{ id, values: { 名稱: 'x' } }] }], [[t], { update: [{ id, values: { 部門: '研發' } }] }], [[t], { update: [{ id, values: { 薪等: null } }] }], [[t], { update: [{ id, values: { 參與: at.密客! } }] }],
    [[t], { update: [{ id, values: { 客戶: at.密客! } }] }], [[t], { restore: [id] }]]), ...each([at.密C!, at.密客!, at.乙!, at.B!, at.甲!, at.活動!].filter((id) => t !== '訂單' || id !== at.A), (id): Attempt[] => [[[t], { remove: [id] }]]), ...each(TABLES, (o): Attempt[] => [[[t], { remove: [at.乙!], also: [{ table: o, remove: [at.甲!] }] }]])]),
  'POST /api/databases/:db/tables/:table/paste': () => each(TABLES, (t) => each(rowsOf(), (id) => [[[t], { fields: ['名稱'], ids: [id], rows: [['貼上']], ...zone }]]).concat([[[t], { fields: ['名稱', '客戶'], ids: [], rows: [['貼上', '密客']], ...zone }], [[t], { fields: ['薪等'], ids: [at.A!], rows: [['密P6']], ...zone }], ...each(['客戶', '參與', '薪等', '薪級'], (f): Attempt[] => [[[t], { fields: ['名稱', f], ids: [], rows: [['貼上', '新加的']], addNames: true, ...zone }]])])),
  'POST /api/databases/:db/tables/:table/merge': () => each(TABLES, (t) => each(rowsOf(), (id): Attempt[] => [[[t], { keep: id, remove: [at.乙!], values: { 名稱: 'x' } }], [[t], { keep: at.甲!, remove: [id], values: {} }]])),
  // 有這張表、他自己寫的欄位哪幾個相近，是使用者決定可以說的；其他的都不行。
  'POST /api/databases/:db/similar': () => [...each(TABLES, (t): Attempt[] => [[[], { name: t, fields: [] }], [[], { name: t, fields: ['名稱', '金額'] }], [[], { name: t, fields: ['名稱', '金額'], find: true }]]), [[], { name: '新表', fields: ['名稱', '金額', '日期'] }], [[], { name: '密P5', fields: ['密客'], find: true }]],
  'POST /api/databases/:db/match': () => [[[], { rows: [['密客', '密P5'], ['甲', '密C']] }]],
  'POST /api/databases/:db/tables/:table/compare': () => each(TABLES, (t) => [[[t], { fields: ['名稱'], rows: [['密C'], ['密客'], ['密P5'], ['密 P']], ...zone }], [[t], { fields: ['名稱', '客戶', '薪等'], rows: [['A', '密客', '密P5']], key: ['名稱'], ...zone }]]),
  'GET /api/databases/:db/tables/:table/history': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/history/revert': () => each(TABLES, (t) => ['1', ...batches].map((id): Attempt => [[t], { id }])),
  'POST /api/databases/:db/tables/:table/past': () => each(TABLES, (t) => ['changed', 'added', 'removed', 'all'].flatMap((show) => [new Date(Date.now() - 3600_000), new Date(born)].map((at): Attempt => [[t], { at: at.toISOString(), show }]))),
  'GET /api/databases/:db/tables/:table/trash': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/export': () => each(TABLES, (t) => each([['名稱'], ['名稱', '客戶', '參與', '電話'], ['薪等'], ['薪級'], ['職稱'], ['合計', '筆數']], (fields) => [[[t], { match: 'all', filters: [], sorts: [], search: '', fields, ...zone }]])),
  'POST /api/databases/:db/tables/:table/import': () => each(TABLES, (t) => [true, false].flatMap((check): Attempt[] => [[[t], { fields: ['名稱'], rows: [['密C'], ['密客'], ['密P5']], match: '名稱', check, ...zone }], [[t], { fields: ['名稱', '客戶'], rows: [['匯入', '密客']], check, ...zone }], [[t], { fields: ['名稱', '薪等'], rows: [['匯入', '密P5']], check, ...zone }], ...each(['客戶', '參與', '薪等', '薪級'], (f): Attempt[] => [[[t], { fields: ['名稱', f], rows: [['匯入', '新加的']], addNames: true, check, ...zone }]])])),
  'POST /api/databases/:db/books': () => each([true, false], (check) => [
    [[], { ...booksOf({}), check }], [[], { ...booksOf({ links: [{ table: '搬來的', name: '連', to: '薪資', by: '名稱', keys: ['1'] }] }), check }],
    [[], { ...booksOf({ computed: [{ table: '薪資', name: '偷', formula: { first: '金額', steps: [] } }, { table: '搬來的', name: '偷', rollup: { table: '薪資', link: '名稱' } }] }), check }],
    [[], { ...booksOf({ views: [{ table: '薪資', name: '偷', kind: 'grid', config }] }), check }]]),
  'POST /api/databases/:db/books/undo': () => each(TABLES, (t) => [[[], { tables: [{ name: t, rows: 1 }] }]]),
  'POST /api/databases/:db/import': () => [[[], { name: '匯入的', fields: ['a'], kinds: ['text'], rows: [['1']], check: true, ...zone }], [[], { name: '匯入的', fields: ['a'], kinds: ['text'], rows: [['1']], check: false, ...zone }]],
  'GET /api/databases/:db/tables/:table/rows/:id/history': () => each(TABLES, (t) => each(rowsOf(), (id) => [[[t, id]]])),
  'POST /api/databases/:db/tables/:table/links': () => each(TABLES, (t) => [[[t], { ids: rowsOf().slice(0, 21) }]]),
  'POST /api/databases/:db/tables/:table/attached/read': () => each(TABLES, (t) => [[[t], { ids: rowsOf() }]]),
  'GET /api/databases/:db/tables/:table/rows/:id/backlinks': () => each(TABLES, (t) => each(rowsOf(), (id) => [[[t, id]]])),
  'GET /api/databases/:db/tables/:table/rows/:id/family': () => each(TABLES, (t) => each(rowsOf(), (id) => [[[t, id]]])),
  'GET /api/databases/:db/tables/:table/rows/:id/bom': () => each(TABLES, (t) => each(rowsOf(), (id) => [[[t, id]], [[t, id, '?up=1']]])),
  'GET /api/databases/:db/tables/:table/bom': () => each(TABLES, (t) => [[[t]], [[t, `?search=${encodeURIComponent('密')}`]]]),
  'GET /api/databases/:db/tables/:table/family': () => each(TABLES, (t) => [[[t]], [[t, `?search=${encodeURIComponent('密')}`]]]),
  'GET /api/databases/:db/tables/:table/choices': () => each(TABLES, (t) => [[[t]], [[t, `?search=${encodeURIComponent('密')}`]]]),
  'POST /api/databases/:db/voice': () => [[[], { data: '', hint: '密客' }]],
  'POST /api/databases/:db/ask': () => [...each(['密客的訂單', '薪資是密P5的', '研發的訂單', '金額 9000 以上的訂單', '密備註', '尾牙'], (question): Attempt[] => [[[], { question, clock }]]), ...each(TABLES, (t): Attempt[] => [[[], { question: '密', table: t }], ...each(FILTERS, (f): Attempt[] => [[[], { question: 'x', table: t, plan: { ...plan, match: 'any', filters: [f] } }]]), ...each(PLANS, (p): Attempt[] => [[[], { question: 'x', table: t, plan: { ...plan, ...p } }]])])],
  'POST /api/databases/:db/find': () => ['密', '密客', '薪資', 'P5', '7777', '密P5 尾牙', '9876', '密刪', '迷客', '蜜背著', '密備駐', '甲 薪等', '活動 密'].flatMap((text): Attempt[] => [[[], { text }], [[], { text, near: true }]]),
  'GET /api/databases/:db/tables/:table/people': () => each(TABLES, (t) => [[[t]]]),
  // 敏感欄位的建議與決定：只有負責那張表的人做得到；看不到的欄位不能拿來問。
  'GET /api/databases/:db/tables/:table/grades': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/why': () => each(TABLES, (t): Attempt[] => [[[t], { who: 'owner@example.com' }], [[t], { who: 'nobody@example.com' }]]),
  'PUT /api/databases/:db/tables/:table/grades': () => each(TABLES, (t): Attempt[] => [[[t], { levels: { 名稱: 'open' } }], [[t], { levels: { 薪等: 'hide' } }], [[t], { levels: { 密備註: 'mask' } }]]),
  'GET /api/databases/:db/sees': () => [[[]]],
  // 申請看一張表、替別人同意、說某個人還要留著：只有負責那張表的人做得到，做的事也不能透露內容。
  'POST /api/databases/:db/sees/answer': () => each(people(), (p) => each(TABLES, (table): Attempt[] => [[[], { table, user: ids.gone!, to: p, ok: true }], [[], { table, user: p.replace('group:', ''), to: p, ok: true, limit: limitBody }], [[], { table, user: p.replace('group:', ''), to: p, ok: false, reply: 'x' }]])),
  'POST /api/databases/:db/sees/still': () => each(Object.values(ids), (user) => each(TABLES, (table): Attempt[] => [[[], { table, user, keep: true }], [[], { table, user, keep: false }]])),
  'GET /api/databases/:db/pins': () => [[[]]],
  'PUT /api/databases/:db/pins': () => each(TABLES, (table) => each(rowsOf(), (row): Attempt[] => [[[], { table, row, on: true }]])),
  'GET /api/databases/:db/questions': () => [[[]]],
  'PUT /api/databases/:db/questions': () => each(TABLES, (table) => [[[], { table, text: '有哪些', on: true }], [[], { table, text: '有哪些', on: false }]]),
  'POST /api/databases/:db/recent': () => each(TABLES, (table) => each(rowsOf(), (row): Attempt[] => [[[], { table, row }]])),
  'GET /api/databases/:db/readers': () => [[[]]],
  'GET /api/databases/:db/watches': () => [[[]]],
  'PUT /api/databases/:db/watches': () => each(TABLES, (table) => each([null, ...rowsOf()], (row): Attempt[] => [[[], { table, row, ...zone }]])),
  'GET /api/databases/:db/watched': () => [[[]]],
  'POST /api/databases/:db/watched/seen': () => [[[], { items: [{ id: at.watch密!, at: '2099-01-01T00:00:00Z' }] }]],
  'DELETE /api/databases/:db/watches/:id': () => [[[at.watch密!]]],
  'GET /api/databases/:db/shelf': () => [[[]], [['?only=pins']]],
  'PUT /api/databases/:db/groups': () => each(TABLES, (t) => [[[], { tables: [t], group: '偷分組' }], [[], { tables: ['活動', t], group: null }]]),
  'PUT /api/databases/:db/tables/:table/idle': () => each(TABLES, (t) => ['use', 'keep', 'archive', 'restore'].map((to): Attempt => [[t], { to }])),
  'PUT /api/databases/:db/tables/:table/pin': () => each(TABLES, (t) => [[[t], { on: true }]]),
  'PUT /api/databases/:db/folded': () => [[[], { groups: ['分組甲', '分組乙'] }]],
  'PUT /api/databases/:db/tables/:table/last': () => each(TABLES, (t) => [[[t], { view: at.mine }], [[t], { view: null }]]),
  'POST /api/databases/:db/tables/:table/suspects': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/missions': () => [[[]]],
  'POST /api/databases/:db/tables/:table/mission': () => each(TABLES, (t) => [[[t]]]),
  'DELETE /api/databases/:db/missions/:id': () => [[['1']]],
  'PUT /api/databases/:db/missions/:id/unknown': () => [[['1'], { key: 'a'.repeat(43), on: true }]],
  'POST /api/databases/:db/missions/:id/seen': () => [[['1']]],
  'GET /api/databases/:db/suggestions': () => [[[]]],
  'POST /api/databases/:db/tables/:table/settle': () => each(TABLES, (t) => [[[t], { keys: ['a'.repeat(43)] }]]),
  'GET /api/databases/:db/news': () => [[[]]],
  'POST /api/databases/:db/weekly': () => [0, 1].map((ago): Attempt => [[], { clock: { ...clock, today: nextWeek() }, ago }]),
  'POST /api/databases/:db/weekly/seen': () => [[[], clock]],
  'POST /api/databases/:db/news/seen': () => [[[], { at: '2026-12-28T00:00:00Z' }]],
  'POST /api/databases/:db/tables/:table/narrow': () => each(TABLES, (t) => [[[t], { match: 'all', filters: [], search: '' }], [[t], { match: 'all', filters: [], search: '密' }], ...FILTERS.map((f): Attempt => [[t], { match: 'all', filters: [f], search: '' }])]),
  'POST /api/databases/:db/reminders': () => [[[], clock]],
  'POST /api/databases/:db/tables/:table/views': () => each(TABLES, (t) => [[[t], { name: 'x', config: { ...config, filters: [{ field: '薪等', op: 'contains', value: '密' }], remind: true } }], [[t], { kind: 'across', name: 'y', config: { ...config, across: acrossOf({ columns: [{ id: 'n', path: [], field: '名稱' }, { id: 'x', path: [{ table: '薪資', link: '薪等' }], field: '金額' }] }) } }]]),
  'PUT /api/databases/:db/tables/:table/layout': () => each(TABLES, (t) => [[[t], { order: ['名稱'], widths: { 名稱: 99 }, totals: {} }]]),
  'PUT /api/databases/:db/tables/:table/fields/:field/look': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f], { decimals: 1 }]])),
  'PUT /api/databases/:db/tables/:table/sets': () => each(TABLES, (t) => [[[t], { sets: [] }], [[t], { sets: [{ id: 's', name: '試', parts: [{ field: '名稱' }, { field: '薪等' }] }] }], [[t], { sets: [{ id: 's', name: '試', parts: [{ field: '名稱' }, { field: '備註' }] }] }]]),
  'PUT /api/databases/:db/tables/:table/marks': () => each(TABLES, (t) => [[[t], { marks: [] }], [[t], { marks: [{ field: '薪等', op: 'is', value: 'x', color: 1, row: false }] }]]),
  'PATCH /api/databases/:db/views/:id': () => each([at.view!, at.board!, at.report!, at.mine!, at.base!], (v) => [[[v], { name: '改' }], [[v], { mine: false }], [[v], { config: { ...config, ...(v === at.board && { chart: { shape: 'pie' } }), ...(v === at.report && { timeline: { end: '日期' }, tiles: [{ table: '訂單', list: true, fields: ['名稱'] }, { table: '訂單', view: at.view }] }) } }]]),
  'GET /api/databases/:db/tables/:table/check/people': () => each(TABLES, (t) => [[[t]]]),
  'PUT /api/databases/:db/tables/:table/check': () => each(TABLES, (t) => [[[t], { every: 30, who: 'ledit@example.com' }], [[t], { every: 30, who: 'owner@example.com' }]]),
  'POST /api/databases/:db/tables/:table/check': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/tables/:table/care': () => each(TABLES, (t) => [[[t]]]),
  'PUT /api/databases/:db/tables/:table/sign': () => each(TABLES, (t) => [[[t], { text: '改', until: later(3), clock }], [[t], { text: '改', until: later(3), instead: '薪資', clock }]]),
  'DELETE /api/databases/:db/tables/:table/sign': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/quiet': () => [[[]]],
  'POST /api/databases/:db/tables/:table/guide': () => each(TABLES, (t) => [[[t], clock]]),
  'GET /api/databases/:db/handed': () => [[[]]],
  'POST /api/databases/:db/tables/:table/handed': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/leaving': () => [[[]]],
  'PUT /api/databases/:db/leaving': () => each(TABLES, (table) => [[[], { items: [{ table, to: 'ledit@example.com' }] }]]),
  'GET /api/databases/:db/asks': () => [[[]]],
  'GET /api/databases/:db/tables/:table/ask': () => each(TABLES, (t) => [[[t]], ...each(['負責人', '名稱', '薪等'], (f): Attempt[] => [[[t, `?field=${encodeURIComponent(f)}`]]])]),
  'POST /api/databases/:db/tables/:table/ask/answers': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t], { row, ok: false, note: '不是我的' }], [[t], { row, ok: false, note: '', changes: [{ field: '薪等', value: 'x' }] }], [[t], { row, ok: false, note: '', changes: [{ field: '名稱', value: 'x' }] }]])),
  'POST /api/databases/:db/tables/:table/ask/settle': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t], { row }]])),
  'GET /api/databases/:db/reports': () => [[[]]],
  'GET /api/databases/:db/tables/:table/stage': () => each(TABLES, (t) => [[[t]]]),
  // 活動由 lcreate 負責，他本來就能改成草稿，測試在 drafts.test.ts。
  'PUT /api/databases/:db/tables/:table/stage': () => each(TABLES.filter((t) => t !== '活動'), (t) => [[[t], { draft: false }], [[t], { draft: true, agreed: true }], [[t], { draft: false, also: ['草案'] }], [[t], { draft: true, guests: people(), agreed: true }]]),
  'GET /api/databases/:db/tables/:table/fields/:field/sealed': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f]]])),
  'PUT /api/databases/:db/tables/:table/fields/:field/sealed': () => each(TABLES, (t) => each(FIELDS, (f) => [[[t, f], { sealed: false }]])),
  'GET /api/databases/:db/tables/:table/gate': () => each(TABLES, (t) => [[[t]]]),
  'PUT /api/databases/:db/tables/:table/gate': () => each(TABLES, (t) => [[[t], { fields: [], add: false, del: false, only: null, people: [] }], [[t], { fields: 'all', add: true, del: true, only: null, people: people() }]]),
  'GET /api/databases/:db/proposals': () => [[[]]],
  'POST /api/databases/:db/proposals/decide': () => [[[], { items: [{ id: at.提案!, version: at.提案版本! }], ok: true }], [[], { items: [{ id: at.提案!, version: at.提案版本! }], ok: false, reason: 'x' }]],
  'DELETE /api/databases/:db/proposals/:id': () => [[[at.提案!]]],
  'POST /api/databases/:db/images': () => [[[], { data: Buffer.from('密').toString('base64') }]],
  'POST /api/databases/:db/files': () => [[[], { data: Buffer.from('密').toString('base64') }]],
  'GET /api/databases/:db/originals': () => [[[]], ...TABLES.map((table): Attempt => [[], { table }])],
  'POST /api/databases/:db/originals': () => [[[], { name: '自己的.txt', data: Buffer.from('自己的').toString('base64') }]],
  'POST /api/databases/:db/originals/find': () => ['密', '薪資', '7777', '自己的'].map((search): Attempt => [[], { search }]),
  'GET /api/databases/:db/originals/:id': () => originalIds().map((id): Attempt => [[id]]),
  'GET /api/databases/:db/originals/:id/content': () => originalIds().map((id): Attempt => [[id]]),
  'POST /api/databases/:db/originals/:id/clear': () => originalIds().map((id): Attempt => [[id]]),
  'GET /api/databases/:db/tables/:table/rows/:id/originals': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t, row]]])),
  'GET /api/databases/:db/files/:hash': () => [[['a'.repeat(64)]]],
  'POST /api/databases/:db/images/read': () => [[[], { small: false, images: [{ hash: 'a'.repeat(64) }, ...TABLES.map((table) => ({ hash: 'a'.repeat(64), table, row: '1', past: true }))] }]],
  'POST /api/databases/:db/tables/:table/reports': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t], { row, note: '這筆有錯' }], [[t], { row, note: '', changes: [{ field: '薪等', value: 'x' }] }], [[t], { row, note: '', changes: [{ field: '備註', value: 'x' }] }]])),
  'GET /api/databases/:db/tables/:table/rows/:id/comments': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t, row]]])),
  'GET /api/databases/:db/tables/:table/rows/:id/readers': () => each(TABLES, (t) => each(rowsOf(), (row) => [[[t, row]]])),
  'POST /api/databases/:db/tables/:table/rows/:id/comments': () => each(TABLES, (t) => each([at.A!, at.密C!], (row) => [[[t, row], { text: '看一下' }], ...each(people(), (user): Attempt[] => [[[t, row], { text: '看一下', to: [{ user, mention: true, fields: [] }] }]])])),
  'PATCH /api/databases/:db/comments/:id': () => [[[at.comment密!], { text: '偷改' }]],
  'DELETE /api/databases/:db/comments/:id': () => [[[at.comment密!]]],
  'GET /api/databases/:db/mentions': () => [[[]]],
  'POST /api/databases/:db/mentions/seen': () => [[[], { ids: [at.comment密!] }]],
  'POST /api/databases/:db/reports/:id/done': () => [[[at.report密!]], [[at.report密!], { how: 'kept', reply: 'x' }], [[at.report密!], { undo: true }]],
  'GET /api/databases/:db/missing': () => [[[]]],
  'POST /api/databases/:db/missing': () => [...TABLES, null].map((table): Attempt => [[], { table, note: '少了一筆' }]),
  'POST /api/databases/:db/missing/arrived': () => [[[], { receipts: [at.receipt!, 'x'] }]],
  'GET /api/databases/:db/skills': () => [[[]]], 'GET /api/databases/:db/built-in-skills': () => [[[]]],
  'POST /api/databases/:db/skills': () => [[[], { name: '自己的做法', when: '試的時候', steps: '照做' }]],
  'GET /api/databases/:db/skills/:id': () => [[[at.步驟!]]],
  'PUT /api/databases/:db/skills/:id': () => [[[at.步驟!], { base: 1, name: '偷改的', when: 'x', steps: 'x' }]],
  'PATCH /api/databases/:db/skills/:id': () => ['trial', 'on', 'off'].map((state): Attempt => [[at.步驟!], { state }]),
  'DELETE /api/databases/:db/skills/:id': () => [[[at.步驟!]]],
  'POST /api/databases/:db/skills/:id/restore': () => [[[at.步驟!]]],
  'DELETE /api/databases/:db/skills/:id/draft': () => [[[at.步驟!]]],
  'PUT /api/databases/:db/skills/:id/readers': () => [[[at.步驟!], { emails: [] }]],
  'POST /api/databases/:db/skills/:id/join': () => [[[at.步驟!], { n: 1 }]],
  'POST /api/databases/:db/skills/:id/copy': () => [[[at.步驟!]]],
  'GET /api/databases/:db/measures': () => [[[]]],
  'POST /api/databases/:db/measures': () => RECIPES().map((recipe, i): Attempt => [[], { ...PLAIN, recipe, name: `試${i}` }]),
  'POST /api/databases/:db/measures/preview': () => [...RECIPES().map((recipe, i): Attempt => [[], { recipe, scope: some(SCOPES, i), clock }]), ...SCOPES.map((scope): Attempt => [[], { recipe: { first: { table: '訂單', total: 'sum', field: '金額', match: 'all', filters: [] } }, scope, clock }])],
  'POST /api/databases/:db/measures/ask': () => ['密算法多少', '密叫法多少', '密說法二', '訂單總額', '每個客戶的訂單總額', '密客的訂單總額', '訂單總額的薪等'].map((text): Attempt => [[], { text, clock }]),
  'PUT /api/databases/:db/measures/words': () => MEASURED().flatMap((measure) => [...SCOPES, {}].map((s, i): Attempt => [[], { word: `我說${i}`, measure, filters: 'filters' in s ? s.filters : [] }])).concat([[[], { word: '密叫法', measure: at.算法!, filters: [] }]]),
  'POST /api/databases/:db/measures/words/forget': () => [[[], { word: '密說法二' }]],
  'GET /api/databases/:db/measures/:id': () => MEASURED().map((m): Attempt => [[m]]),
  'POST /api/databases/:db/measures/:id/work': () => MEASURED().flatMap((m) => SCOPES.map((scope): Attempt => [[m], { scope, clock }])),
  'PUT /api/databases/:db/measures/:id': () => RECIPES().map((recipe, i): Attempt => [[some(MEASURED(), i)], { ...PLAIN, recipe, base: 2, why: 'x' }]),
  'PATCH /api/databases/:db/measures/:id': () => MEASURED().map((m): Attempt => [[m], { name: '偷改' }]),
  'DELETE /api/databases/:db/measures/:id': () => MEASURED().map((m): Attempt => [[m]]),
  'POST /api/databases/:db/measures/:id/restore': () => MEASURED().map((m): Attempt => [[m]]),
  'POST /api/databases/:db/measures/:id/compare': () => MEASURED().flatMap((m): Attempt[] => [[[m], { scope: {}, clock }], ...RECIPES().filter((_, i) => i % MEASURED().length === MEASURED().indexOf(m)).map((recipe): Attempt => [[m], { scope: {}, clock, recipe }])]),
  'POST /api/databases/:db/measures/:id/decide': () => MEASURED().flatMap((m) => [true, false].map((ok): Attempt => [[m], { change: at.算法改!, ok, said: '' }])),
  'POST /api/databases/:db/measures/:id/checks': () => MEASURED().flatMap((m) => SCOPES.map((scope): Attempt => [[m], { scope, expected: '1', note: '' }])),
  'PUT /api/databases/:db/measures/:id/checks/:check': () => MEASURED().map((m): Attempt => [[m, at.題目!], { expected: '1' }]),
  'DELETE /api/databases/:db/measures/:id/checks/:check': () => MEASURED().map((m): Attempt => [[m, at.題目!]]),
  'GET /api/databases/:db/drafts': () => [[[]]],
  'POST /api/databases/:db/tables/:table/stage/wait': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/tables/:table/heirs': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/missing/:id/done': () => [[[at.缺表!]], [[at.缺薪資!], { undo: true }], [[at.缺薪資!]]],
  'POST /api/databases/:db/reports/seen': () => [[[], { ids: [at.report密!] }]],
  'PUT /api/databases/:db/tables/:table/ask': () => each(TABLES, (t) => each(['負責人', '名稱', '薪等'], (field) => [[[t], { field, message: 'x' }]])),
  'DELETE /api/databases/:db/tables/:table/ask': () => each(TABLES, (t) => [[[t]]]),
  'GET /api/databases/:db/tables/:table/views/gone': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/views/gone/:id': () => each(TABLES, (t) => [at.goneView!, at.goneMine!].map((id): Attempt => [[t, id]])),
  'PUT /api/databases/:db/views/:id/anyone': () => each([at.view!, at.board!, at.mine!], (v) => [[[v], { anyone: true }]]),
  'GET /api/databases/:db/forms/:id': () => each([at.view!, at.board!, at.mine!, at.base!], (v) => [[[v]]]),
  'POST /api/databases/:db/forms/:id': () => each([at.view!, at.board!, at.mine!, at.base!], (v) => [[[v], { values: { 名稱: '密', 薪等: '1' } }]]),
  'GET /api/databases/:db/views/:id/teams': () => each([at.view!, at.board!], (v) => [[[v]]]),
  'PUT /api/databases/:db/views/:id/teams': () => each([at.view!, at.board!], (v) => [[[v], { url: 'https://a.logic.azure.com/x', hour: 8, ...zone }]]),
  'DELETE /api/databases/:db/views/:id/teams': () => each([at.view!, at.board!], (v) => [[[v]]]),
  'GET /api/databases/:db/deliveries/:what': () => each([at.report!, 'weekly'], (v) => [[[v]]]),
  'POST /api/databases/:db/deliveries/:what/preview': () => each([at.report!, 'weekly'], (v) => [[[v], { span: null, detail: true, channel: null, ...zone }], [[v], { span: '上個月', detail: true, channel: '1', ...zone }]]),
  'PUT /api/databases/:db/deliveries/:what': () => each([at.report!, 'weekly'], (v) => [[[v], { every: 'week', day: 1, hour: 8, span: null, detail: true, channel: '1', people: [], ...zone }]]),
  'DELETE /api/databases/:db/deliveries/:what': () => each([at.report!, 'weekly'], (v) => [[[v]]]),
  'POST /api/databases/:db/channels': () => [[[], { name: 'x', url: 'https://a.logic.azure.com/x' }]],
  'PATCH /api/databases/:db/channels/:id': () => [[['1'], { name: 'x' }]],
  'DELETE /api/databases/:db/channels/:id': () => [[['1']]],
  'GET /api/databases/:db/tables/:table/automations': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/tables/:table/automations/check': () => each(TABLES, (t) => AUTOMATIONS.map((c): Attempt => [[t], c])),
  'POST /api/databases/:db/tables/:table/automations': () => each(TABLES, (t) => AUTOMATIONS.map((config): Attempt => [[t], { name: 'x', config, url: 'https://hook.example.com/x' }])),
  'PUT /api/databases/:db/automations/:id': () => each([at.rule密!, at.rule外!], (r) => AUTOMATIONS.map((config): Attempt => [[r], { name: 'x', config, url: 'https://hook.example.com/x' }])),
  'PATCH /api/databases/:db/automations/:id': () => each([at.rule密!, at.rule外!], (r) => [[[r], { active: true }]]),
  'DELETE /api/databases/:db/automations/:id': () => each([at.rule密!, at.rule外!], (r) => [[[r]]]),
  'GET /api/databases/:db/automations/:id/hook': () => each([at.rule密!, at.rule外!], (r) => [[[r]]]),
  'POST /api/databases/:db/automations/:id/test': () => each([at.rule密!, at.rule外!], (r) => [[[r]]]),
  'POST /api/databases/:db/automations/:id/drop': () => each([at.rule密!, at.rule外!], (r) => [[[r]]]),
  'GET /api/databases/:db/unsent': () => [[[]]],
  'POST /api/databases/:db/automations/:id/retry': () => each([at.rule密!, at.rule外!], (r) => [[[r]]]),
  'GET /api/databases/:db/notices': () => [[[]]],
  'POST /api/databases/:db/notices/seen': () => [[[], { ids: ['1', '2', '3'], plans: ['1', '2', '3'] }]],
  'GET /api/databases/:db/integrations': () => [[[]]],
  'GET /api/databases/:db/integrations/news': () => [[[]]],
  'POST /api/databases/:db/integrations': () => each(TABLES, (t) => each(['名稱', '薪等'], (field) => each(['read', 'write'], (kind) => [[[], { ask: linkAsk(kind, t, field) }]]))),
  'PUT /api/databases/:db/integrations/:id': () => each(TABLES, (t) => [[['1'], { ask: linkAsk('read', t, '薪等') }]]),
  'DELETE /api/databases/:db/integrations/:id': () => [[['1']]],
  'POST /api/databases/:db/integrations/:id/approve': () => [[['1']]],
  'POST /api/databases/:db/integrations/:id/refuse': () => [[['1'], { reply: 'x' }]],
  'POST /api/databases/:db/links/:kind/:id/token': () => each(['read', 'write', 'account'], (k) => [[[k, '1'], { keep: false }]]),
  'POST /api/databases/:db/links/:kind/:id/extend': () => each(['read', 'write', 'account'], (k) => [[[k, '1'], { days: 90 }]]),
  'POST /api/databases/:db/links/:kind/:id/:act': () => each(['read', 'write', 'account'], (k) => each(['pause', 'resume', 'cut', 'take', 'keep'], (act) => [[[k, '1', act]]])),
  'DELETE /api/databases/:db/links/:kind/:id': () => each(['read', 'write', 'account'], (k) => [[[k, '1']]]),
  'POST /api/databases/:db/sees': () => each(TABLES, (table) => [[[], { table, note: '想看' }]]),
  // 會讓後面的試不下去，放在最後。
  'DELETE /api/databases/:db/tables/:table': () => each(TABLES, (t) => [[[t]]]),
  'POST /api/databases/:db/gone/:id/restore': () => [[[at.gone!]]],
  'DELETE /api/databases/:db/gone/:id': () => [[[at.gone!]]],
}
/** 對成員來說是離開；可以改的人本來就能刪除共用的檢視。 */
const SEPARATE = ['GET /api/databases/:db/requests/mine', 'POST /api/databases/:db/requests', 'DELETE /api/databases/:db/requests/mine', 'DELETE /api/databases/:db', 'DELETE /api/databases/:db/views/:id']

const routes = () => [...serverCode().matchAll(/\bapp\.(get|post|put|patch|delete)\b(?:(?!\bapp\.)[\s\S])*?\(\s*'(\/[^']+)'/g)].map((m) => `${m[1]!.toUpperCase()} ${m[2]}`)
test('每一個資料庫的 API 都有試到', () => {
  expect(routes().length).toBeGreaterThan(50)
  expect(routes().filter((r) => r.includes('/api/databases')).toSorted()).toEqual([...Object.keys(ATTEMPTS), ...SEPARATE].toSorted())
})

/** 核對草稿會照依據重新查，所以每一種依據都拿看不到的表格、欄位與每一筆試一遍。 */
const claimsOn = (table: string, field: string, ids: string[]) => {
  const text = '9 個'
  return { answer: `有 ${text}`, numbers: [
    ...ids.map((id) => ({ text, table, id, field })),
    ...['sum', 'max', 'min', 'filled', 'empty'].map((op) => ({ text, table, op, field })),
    { text, table, filters: [{ field, op: 'contains', value: '密' }] }, { text, table, search: '密P' }, { text, table, op: 'groups', groupBy: { field } }, { text, table, groupBy: { field }, group: '密客' },
    { text, table, related: [{ table: '薪資', has: true }] }, { text, table: '訂單', related: [{ table, link: field, has: false }] }, { text, calc: 'share', of: [1, 2] }, { text, given: true },
  ] }
}

/** 和資料庫無關的 API：誰能用。admin 是只有系統管理員，me 是登入的人，open 是還沒登入也能用，key 是只認金鑰，登入了也不能用（內容見 data.test.ts）。 */
const OTHERS: Record<string, ['admin' | 'me' | 'open' | 'key', object?]> = {
  'GET /api/version': ['open'],
  'GET /api/v1/access': ['key'], 'POST /api/v1/access/report': ['key', { day: '2027-01-01', tables: [], outside: [] }], 'GET /api/v1/connect': ['key'], 'POST /api/v1/connect': ['key', { way: 'account', system: 'x', purpose: 'x' }],
  'GET /api/me': ['open'], 'PUT /api/me/display': ['me', { mode: 'dark', size: 100, density: 'normal', theme: null }], 'PUT /api/me/toured': ['me', { chapter: null }], 'GET /api/me/ai': ['me'], 'PUT /api/me/ai': ['me', { on: false }], 'PUT /api/brand': ['admin', { name: '', color: null, logo: null }], 'POST /api/login': ['open'], 'GET /api/auth/oidc/login': ['open'],
  'GET /api/playground': ['admin'], 'POST /api/playground/reset': ['admin', { tables: [] }],
  'GET /api/backup': ['admin'], 'PUT /api/backup': ['admin'],
  'GET /health': ['open'], 'GET /assistant.json': ['open'], 'POST /api/auth/launch': ['open'], 'POST /api/invite/check': ['open'], 'POST /api/invite/accept': ['open'],
  'GET /api/users': ['admin'], 'POST /api/users/invite': ['admin', { email: 'owner@example.com', admin: true }], 'GET /api/users/:id/duties': ['admin'], 'PATCH /api/users/:id': ['admin', { active: false, admin: true }],
  'GET /api/groups': ['me'], 'POST /api/groups': ['admin', { name: 'x' }], 'PATCH /api/groups/:id': ['admin', { name: 'x' }], 'DELETE /api/groups/:id': ['admin'],
  'POST /api/groups/codes': ['admin', { rows: [{ code: 'X1', name: 'x' }] }], 'GET /api/groups/:id/peek': ['admin'],
  'GET /api/groups/:id/people': ['admin'], 'POST /api/groups/:id/people': ['admin', { emails: ['stranger@example.com'] }], 'DELETE /api/groups/:id/people/:user': ['admin'],
  'GET /api/grade-policy': ['admin'], 'PUT /api/grade-policy': ['admin', { topics: [], words: [] }],
  'GET /api/org': ['admin'], 'POST /api/org/accept': ['admin', { claim: 'x', change: 'gain' }], 'POST /api/org/follow': ['admin', { group: '1', claim: 'x' }], 'GET /api/org/events': ['admin'],
  'POST /api/org/roster/preview': ['admin', { rows: [{ email: 'stranger@example.com', groups: ['x'], gone: false }], create: ['x'] }], 'POST /api/org/roster': ['admin', { rows: [{ email: 'stranger@example.com', groups: ['x'], gone: false }], create: ['x'], seen: 'x', sure: true }],
  'POST /api/org/regroup/start': ['admin', { from: ['1'] }], 'POST /api/org/regroup/preview': ['admin', { from: ['1'], to: [{ name: 'x', claim: null, people: null }], shares: [] }], 'POST /api/org/regroup': ['admin', { from: ['1'], to: [{ name: 'x', claim: null, people: null }], shares: [], seen: 'x' }],
  'GET /api/access/todo': ['me'], 'GET /api/access/whom': ['me'],
  'GET /api/v1/openapi.json': ['open'], 'GET /api/v1/tables': ['key'], 'POST /api/v1/tables/:table/query': ['key', {}], 'POST /api/v1/tables': ['key', { name: 'x', fields: [{ name: 'x', kind: 'text' }] }],
  'POST /api/v1/tables/:table/rows': ['key', { rows: [{ values: [{ field: 'x', value: 'x' }] }] }], 'PATCH /api/v1/tables/:table/rows': ['key', { rows: [{ id: '1', values: [{ field: 'x', value: 'x' }] }] }], 'GET /api/v1/tables/:table/rows/:id': ['key'],
  'POST /api/v1/tables/:table/changes': ['key', { from: '2026-01-01T00:00:00Z' }],
  'GET /api/v1/doubts': ['key'], 'POST /api/v1/tables/:table/suggestions': ['key', { suggestions: [{ item: 'x', do: 'ask', basis: 'x' }] }],
  'POST /api/v1/tables/:table/fields': ['key', { changes: [{ do: 'add', field: 'x', kind: 'text' }] }], 'POST /api/v1/tables/:table/restore': ['key', {}], 'POST /api/v1/tables/:table/remove': ['key', { ids: ['1'] }], 'POST /api/v1/share': ['key', { people: ['x@example.com'], access: 'view' }],
  'POST /api/v1/answers/check': ['key', { answer: 'x' }], 'POST /api/v1/tell': ['key', { about: 'missing', note: 'x' }],
  'POST /api/v1/skills/use': ['key', { skill: 'x' }], 'POST /api/v1/skills': ['key', { name: 'xx', when: 'x', steps: 'x' }],
  'GET /api/v1/measures': ['key'], 'POST /api/v1/measures/work': ['key', { name: 'x' }], 'POST /api/v1/measures/suggest': ['key', { do: 'wrong', name: 'x' }],
  'PUT /api/v1/tables/:table/rows': ['key', { rows: [{ x: 1 }] }], 'DELETE /api/v1/tables/:table/rows': ['key', { keys: ['x'] }], 'PUT /api/v1/tables/:table/stage': ['key', { draft: false }],
  'POST /api/v1/files/find': ['key', {}], 'POST /api/v1/files/open': ['key', { file: '1' }],
  'POST /mcp': ['key', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
  'GET /api/registry': ['admin'], 'POST /api/registry/check': ['admin'], 'POST /api/registry/drill': ['admin', { note: 'x' }], 'GET /api/questions': ['me'],
  'PUT /api/registry/policy': ['admin', { idle: 180, readonly: 30, archived: 90, table: 180, notice: 30, drill: 180 }],
  'GET /api/sprout': ['me'], 'GET /api/sprout/months': ['me'], 'POST /api/sprout/furniture': ['me', { item: 'x' }], 'PUT /api/sprout/room': ['me', {}], 'GET /api/sprout/thanks': ['me'], 'POST /api/sprout/thanks': ['me', { to: '1', why: 'found' }], 'POST /api/sprout/skins': ['me', { skin: 'x' }], 'PUT /api/sprout/worn': ['me', {}], 'PUT /api/sprout/off': ['me', { off: true }],
  'POST /api/usage': ['me', { items: [] }], 'GET /api/usage': ['admin'], 'GET /api/host': ['admin'], 'POST /api/feedback': ['me', { text: 'x', screen: 'x', named: false }], 'GET /api/feedback': ['me'], 'GET /api/feedback/pool': ['me'], 'POST /api/feedback/seen': ['me'], 'GET /api/feedback/:id/shots/:n': ['me'],
  'GET /api/feedback/inbox': ['admin'], 'POST /api/feedback/answer': ['admin', { ids: ['1'], state: 'done', reply: '' }], 'POST /api/feedback/sort': ['admin', { ids: ['1'], kind: 'polish' }], 'GET /api/feedback/ideas': ['me'], 'POST /api/feedback/ideas/:id/want': ['me', { on: true }], 'POST /api/feedback/ideas/:id/shown': ['admin', { on: true }], 'POST /api/feedback/:id/open': ['me', { on: true }], 'POST /api/feedback/:id/solved': ['me', { solved: true, more: '' }], 'POST /api/feedback/sorter': ['admin', { on: true }], 'POST /api/feedback/todos/:id/title': ['admin', { title: 'x' }], 'POST /api/feedback/apart': ['admin', { ids: ['1'] }], 'POST /api/feedback/keys': ['admin', { name: 'x' }], 'DELETE /api/feedback/keys/:id': ['admin'],
  'POST /api/v1/feedback': ['key', { text: 'x' }], 'GET /api/v1/feedback/:id': ['key'],
  'GET /api/orders/mine': ['me'], 'POST /api/orders': ['me', { dept: 'x', name: 'x', purpose: 'x', secrecy: null }], 'DELETE /api/orders/:id': ['me'],
  // 找同事：系統管理員，或管理某個資料庫的人（這裡試的人都沒有管理）；names 只答和自己同一個資料庫的，在 people.test.ts。
  'POST /api/people/search': ['admin', { q: 'x' }], 'POST /api/people/find': ['admin', { items: ['x'] }], 'POST /api/people/names': ['me', { emails: ['stranger@example.com'] }],
  'GET /api/people/book': ['admin'], 'POST /api/people/book': ['admin', { people: [] }], 'DELETE /api/people/book': ['admin'],
  'GET /api/orders': ['admin'], 'POST /api/orders/:id/approve': ['admin', {}], 'POST /api/orders/:id/refuse': ['admin', { reply: '' }],
}
test('管理用的 API 只有系統管理員能用，其他的都要先登入', async () => {
  expect(routes().filter((r) => !r.includes('/api/databases')).toSorted()).toEqual(Object.keys(OTHERS).toSorted())
  for (const [route, [who, body]] of Object.entries(OTHERS)) {
    const [method, path] = route.replace(/:\w+/g, (p) => (p === ':table' ? p : '1')).split(' ') as [Method, string]
    if (who !== 'open') expect([route, (await send(method, path, body, '')).status]).toEqual([route, 401])
    if (who === 'key') expect([route, (await send(method, path, body, owner)).status]).toEqual([route, 401])
    if (who === 'admin') expect([route, (await send(method, path, body, cookie.stranger)).status]).toEqual([route, 403])
  }
  // 備份包含每個人的資料，系統管理員也不行，只有平台的負責人可以。
  for (const method of ['GET', 'PUT'] as const) expect((await send(method, '/api/backup', undefined, owner)).status).toBe(403)
})

const wordsOf = (x: unknown): string[] => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [k, ...wordsOf(v)]) : [])

/** 每個人要送幾千個請求，慢的機器要一兩分鐘。 */
const LONG = 900_000
const LONG_AGO = '2026-01-01T00:00:00Z'

/** 使用者決定的：建表前可以說「已經有薪資、他寫的這幾欄也有、找誰開放」。只拿掉正好是這樣的，多說一點或說了別的都留著，照樣算外洩。 */
const unsaid = (raw: string, typed: string[]) => JSON.stringify({ unseen: (JSON.parse(raw) as { unseen: Record<string, unknown>[] }).unseen.filter((u) =>
  !(Object.keys(u).toSorted().join() === 'ask,fields,table' && u.table === '薪資' && u.ask === 'owner@example.com' && (u.fields as string[]).every((f) => typed.includes(f)))) })

/** 每一種都試，回傳成功的 API 與外洩的內容。 */
async function sweep(who: string, secret: RegExp | null, only = (_route: string) => true) {
  const found = new Set<string>()
  const allowed: string[] = [], mine = round
  for (const [route, attempts] of Object.entries(ATTEMPTS)) {
    if (!only(route)) continue
    const [method, pattern] = route.split(' ') as [Method, string]
    const tryOne = async ([params, body]: Attempt) => {
      if (round !== mine) throw new Error('這一輪已經結束了。')
      const query = params.at(-1)?.startsWith('?') ? params.at(-1)! : ''
      let i = 0
      const path = pattern.replace(':db', db).replace(/:\w+/g, () => encodeURIComponent(params[i++]!)) + query
      const { status, text: raw } = await send(method, path, body, cookie[who])
      // 時間的小數與亂數產生的編號、帳號每次不同，可能剛好含有要找的數字，例如 15:21:51.777745、tabloom_ledit_31d88885。
      const text = (route.endsWith('/similar') && status === 200 ? unsaid(raw, wordsOf(body)) : raw).replace(/(\d\d[T ]\d\d:\d\d:\d\d)\.\d+/g, '$1').replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|(?<=\btabloom_\w+_)[0-9a-f]{8}\b/g, '')
      const what = `${who} ${method} ${decodeURIComponent(path).replace(`/api/databases/${db}`, '')} ${JSON.stringify(body) ?? ''}`
      if (status === 200) allowed.push(route)
      if (status >= 500) found.add(`${what} → ${status} ${text}`)
      // 錯誤訊息會重複對方自己寫的名稱，那不算外洩；讀到內容時就不管對方寫了什麼。
      const said = status === 200 && isRead(route) ? (route.endsWith('/measures/preview') ? ['含有「密」'] : /\/(ask|compare)$/.test(route) ? wordsOf(body) : []) : [...params, ...wordsOf(body)]
      const rest = [...said, '密碼'].toSorted((a, b) => b.length - a.length).reduce((t, w) => (w ? t.replaceAll(w, '') : t), route.endsWith('/ask') ? text.replace(/"unsure":\[[^\]]*\]/, '') : text)
      const hit = secret?.exec(rest)
      if (hit) found.add(`${what} → ${status} …${rest.slice(Math.max(0, hit.index - 60), hit.index + 40)}…`)
    }
    const list = attempts()
    // 只讀取的互不影響，可以同時進行。
    const size = isRead(route) ? 8 : 1
    for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(tryOne))
  }
  return { allowed, found: [...found] }
}

/**
 * 看得到的客戶與活動可以刪，就算看不到的資料連著它（系統會備份，接得回來，見「刪除會動到」那個測試）。
 * 所以只有連到真的刪掉的那幾筆的連結可以不見，其他內容一個字都不能變。
 */
async function unlinked(before: Awaited<ReturnType<typeof guarded>>) {
  const ids = async (table: string) => new Set((await pool.query(`select id::text from ${SCHEMA}."${table}"`)).rows.map((r) => r.id))
  const [客戶, 活動] = [await ids('客戶'), await ids('活動')]
  const lost = (have: Set<string>, id: unknown) => id !== null && id !== undefined && !have.has(String(id))
  return {
    ...before,
    訂單: before.訂單.map((r) => (lost(客戶, r.客戶) ? { ...r, 客戶: null } : r)),
    薪資: before.薪資.map((r) => (lost(活動, r.活動) ? { ...r, 活動: null } : r)),
    參與: before.參與.filter((r) => !lost(客戶, r.客戶)),
    場次: before.場次.filter((r) => !lost(活動, r.活動)),
  }
}

/** 不該被動到的內容：資料、結構、權限與共用的設定。 */
/** 申請來的查詢金鑰是他自己的，能查的不會超過他（test/integrations.test.ts），不算動到別人的。 */
const ownKeys = async (who: string) => (await pool.query<{ r: string }>('select username as r from tabloom.keys where database_id = $1 and user_id = $2', [db, ids[who]])).rows.map((k) => k.r)
const others = (acl: string, own: string) => `array(select a::text from unnest(${acl}) a where split_part(a::text, '=', 1) <> all(${own}))`

async function guarded(who: string) {
  const limited = who in LIMITED
  const all = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows
  const s = SCHEMA
  const own = await ownKeys(who)
  return {
    薪資: await all(`select * from ${s}."薪資" order by id`),
    薪級: await all(`select * from ${s}."訂單的薪級" order by 1, 2`),
    場次: await all(`select * from ${s}."薪資的場次" order by 1, 2`),
    薪等: await all(`select id, "薪等" from ${s}."訂單" where id = any($1) order by id`, [[at.A, at.密C]]),
    訂單: await all(`select * from ${s}."訂單" ${limited ? `where "部門" is distinct from '業務'` : ''} order by id`),
    客戶: await all(`select * from ${s}."客戶" ${limited ? `where "等級" is distinct from '一般'` : ''} order by id`),
    參與: await all(`select * from ${s}."訂單的參與" ${limited ? `where "客戶" = ${at.密客} or "訂單" = ${at.密C}` : ''} order by 1, 2`),
    policies: await all(`select tablename, policyname, qual, with_check from pg_policies where schemaname = $1 and tablename = any($2) and not roles <@ $3::name[] order by 1, 2`, [s, TABLES, own]),
    acl: await all(`select relname, ${others('relacl', '$3')} as relacl from pg_class where relnamespace = $1::regnamespace and relkind = 'r' and relname = any($2) order by 1`, [s, TABLES, own]),
    columns: await all(`select relname, attname, format_type(atttypid, atttypmod) from pg_attribute join pg_class c on c.oid = attrelid where relnamespace = $1::regnamespace and relkind = 'r' and attnum > 0 and not attisdropped
      and (relname = any('{訂單,客戶,薪資,訂單的參與,訂單的薪級,薪資的場次}') or attname like '%薪%') order by 1, attnum`, [s]),
    notes: await all(`select c.relname, a.attname, d.description from pg_description d join pg_class c on c.oid = d.objoid and d.classoid = 'pg_class'::regclass left join pg_attribute a on a.attrelid = c.oid and a.attnum = d.objsubid and d.objsubid > 0
      where relnamespace = $1::regnamespace and (relname = any('{訂單,客戶,薪資,訂單的參與,訂單的薪級,薪資的場次}') or attname like '%薪%') order by 1, 2`, [s]),
    shares: await all('select * from tabloom.shares where database_id = $1 order by id', [db]),
    requests: await all('select * from tabloom.requests where database_id = $1 order by id', [db]),
    整理: await all('select p.id, p.instruction, p.outputs, a.row_id, a.payload from tabloom.projections p left join tabloom.project_answers a on a.projection_id = p.id where p.id = $1', [at.整理]),
    keys: await all('select id, name, token_hash, username from tabloom.keys where database_id = $1 and user_id is distinct from $2 order by 1', [db, ids[who] ?? null]),
    rules: await all(`select indexname from pg_indexes where schemaname = $1 and indexname like 'tabloom_rule_%' and indexdef like '%薪%'`, [s]),
    about: await all('select name, owner_id, purpose, secrecy, keep, keep_until, deputy_id, state, kept_at from tabloom.databases where id = $1', [db]),
    members: await all(`select user_id, username, access from tabloom.members where database_id = $1 order by 1`, [db]),
    limits: await all(`select * from tabloom.limits where database_id = $1 order by user_id, table_name`, [db]),
    fields: await all(`select table_name, field_name, kind, options from tabloom.fields where database_id = $1 and (table_name in ('訂單', '客戶', '薪資') or field_name like '%薪%') order by 1, 2`, [db]),
    asks: limited ? await all('select a.table_name, a.field_name, r.row_id, r.ok, r.note from tabloom.asks a join tabloom.answers r on r.ask_id = a.id where r.row_id = $1', [at.密C]) : [],
    gates: await all('select table_name, config from tabloom.gates where database_id = $1', [db]),
    proposals: who === 'fedit' ? [] : await all('select id, state, payload from tabloom.proposals where id <= $1 and database_id = $2 order by id', [at.提案, db]),
    reports: await all('select id, done_at from tabloom.reports where note = $1', ['密回報']),
    comments: await all('select id, row_id, shown from tabloom.comments where id = $1', [who === 'fedit' ? null : at.comment密]),
    watches: await all('select user_id, row_id, seen_at from tabloom.watches where id = $1', [at.watch密]),
    checks: limited ? await all(`select table_name, every, user_id, at from tabloom.checks where table_name in ('訂單', '客戶', '薪資')`) : [],
    signs: limited ? await all('select table_name, text, until, instead from tabloom.signs') : [],
    // 共用的檢視裡，和看不到的欄位有關的部分。
    views: await all(`select v.id, table_name, jsonb_path_query_array(config, '$.filters[*] ? (@.field like_regex "薪")') as filters, jsonb_path_query_array(config, '$.marks[*] ? (@.field like_regex "薪" || exists (@.and[*] ? (@.field like_regex "薪")))') as marks,
      jsonb_path_query_array(config, '$.order[*] ? (@ like_regex "薪")') as "order", config -> 'widths' -> '薪等' as widths, config -> 'totals' -> '薪等' as totals, config -> 'looks' -> '薪等' as looks, jsonb_path_query_array(config, '$.sets[*].parts[*] ? (@.field like_regex "薪")') as sets,
      config ->> 'by' as by, config #> '{chart,split}' as split, config #> '{chart,total}' as total, config #> '{chart,also}' as also, config #> '{timeline,lane}' as lane, jsonb_path_query_array(config, '$.tiles[*] ? (@.table like_regex "薪" || @.total.field like_regex "薪" || exists (@.fields[*] ? (@ like_regex "薪")))') as tiles, owner, case when owner is not null then name end as private from tabloom.views v where database_id = $1 and v.id = any($2) order by v.id`, [db, [at.view, at.board, at.report, at.mine, at.base]]),
    算法: await all('select m.id, m.name, m.gone_at, v.n, v.recipe from tabloom.measures m join tabloom.measure_versions v on v.measure_id = m.id where m.id = any($1) order by 1, 4', [who === 'fedit' ? [] : [at.算法密]]),
    步驟: await all(`select s.name, s.state, s.draft, s.gone_at, v.n, v.steps, (select count(*)::int from tabloom.skill_readers where skill_id = s.id) as readers from tabloom.skills s join tabloom.skill_versions v on v.skill_id = s.id where s.id = $1`, [at.步驟]),
    題目: await all('select payload, state from tabloom.measure_checks where id = $1', [at.題目]),
    uses: await all(`select table_name, keep, kept_at, archived_at from tabloom.table_use where database_id = $1 and table_name in ('訂單', '客戶', '薪資') and (keep or kept_at is not null or archived_at is not null) order by 1`, [db]),
    group: await all(`select name from tabloom.table_groups where database_id = $1 and table_name = '薪資'`, [db]),
    trash: await all(`select id, user_id from tabloom.trash where database_id = $1 and user_id <> $2 order by 1`, [db, ids[who]]),
  }
}

// 釘選、看過的、停在哪個畫面、自己在哪一格與關係圖的位置只改到自己的紀錄，不動資料，只能看的人也可以。
const isRead = (r: string) => r.startsWith('GET') || ['PUT /api/databases/:db/pins', 'PUT /api/databases/:db/questions', 'PUT /api/databases/:db/tables/:table/last', 'PUT /api/databases/:db/tables/:table/pin', 'PUT /api/databases/:db/folded', 'PUT /api/databases/:db/watches'].includes(r) || (r.startsWith('POST') && r !== 'POST /api/databases/:db/tables/:table/check' && /\/(preview|query|read|chart|check|match|compare|links|export|ask|work|fresh|reminders|find|narrow|suspects|recent|news\/seen|missions\/:id\/seen|notices\/seen|guide|handed|weekly|weekly\/seen|mentions\/seen|watched\/seen|past|across|across\/groups|wide|marks|similar|answer|arrived)$/.test(r) && !r.startsWith('PUT'))
test.each(Object.keys(LIMITED))('%s：看不到、也改不了權限以外的內容', async (who) => {
  await build()
  // 說明存在 PostgreSQL 的系統目錄，直接連線的人和表格名稱一樣讀得到，所以只在這裡測從 tabloom 看不看得到。
  await ok('PUT', url('tables', '薪資', 'notes'), { table: '密說明', fields: { 職稱: '密說明' } })
  // 整組都看不到的，連組名也看不到。
  await ok('PUT', url('groups'), { tables: ['薪資'], group: '薪密組' })
  await ok('PUT', url('tables', '訂單', 'notes'), { table: '每張訂單', fields: { 薪等: '密說明', 薪級: '密說明' } })
  await ok('PUT', url('tables', '活動', 'notes'), { fields: { 薪等: '密說明' } })
  at.rule = (await pool.query(`select indexname from pg_indexes where schemaname = $1 and indexname like 'tabloom_rule_%'`, [SCHEMA])).rows[0].indexname
  // 整批都看不到的，連檔名也看不到；有幾筆看得到的，只看得到、也只改得回那幾筆。
  const load = (table: string, file: string, fields: string[], rows: string[][], more = {}) => ok('POST', url('tables', table, 'import'), { fields, rows, file, check: false, ...zone, ...more })
  await load('薪資', '密薪資.xlsx', ['名稱', '金額'], [['密匯入', '9876']])
  await load('訂單', '密研發.xlsx', ['名稱', '部門'], [['密匯入', '研發']])
  await load('訂單', '混合.xlsx', ['名稱', '部門', '備註'], [['混合', '業務', '一'], ['密混合', '研發', '密']])
  await load('訂單', '混合更新.xlsx', ['名稱', '備註'], [['混合', '二'], ['密混合', '密二'], ['密C', '密三']], { match: '名稱' })
  batches = (await pool.query(`select id::text from tabloom.history where action = 'import'`)).rows.map((r) => r.id)
  expect(batches.length).toBe(4)
  const mine = await ok('GET', url('tables', '訂單', 'history'), undefined, cookie[who])
  expect(mine.imports).toMatchObject([{ file: '混合更新.xlsx', added: 0, updated: 1 }, { file: '混合.xlsx', added: 1, updated: 0 }])
  const before = await guarded(who)
  const reads = await sweep(who, /密|草案|草欄|薪|9876|7777|8888/, isRead)
  expect.soft(reads.found).toEqual([])
  expect(reads.allowed.length).toBeGreaterThan(50)
  expect.soft(await guarded(who)).toEqual(before)
  const changes = await sweep(who, /密|草案|草欄|薪|9876|7777|8888/, (r) => !isRead(r))
  expect.soft(changes.found).toEqual([])
  if (who !== 'lview') expect(changes.allowed.length).toBeGreaterThan(5)
  // 活動由 lcreate 負責，只有他能決定給誰看；做得到的也一樣不能透露內容。
  expect(changes.allowed.includes('PUT /api/databases/:db/members/:user/limits/:table')).toBe(who === 'lcreate')
  expect(await guarded(who)).toEqual(await unlinked(before))
}, LONG)

/** 有幾欄看不到的人：那幾欄不能變，表格與權限也不能變。 */
async function guardedColumns(who: string) {
  const all = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows
  const s = SCHEMA
  const tables = Object.keys(COLUMNS)
  return {
    訂單: await all(`select id, "備註", "金額", "成本", "毛利" from ${s}."訂單" where id = any($1) order by id`, [[at.A, at.B, at.密C]]),
    客戶: await all(`select id, "電話" from ${s}."客戶" where id = any($1) order by id`, [[at.甲, at.乙, at.密客]]),
    薪資: await all(`select id, "名稱", "金額", "職稱" from ${s}."薪資" where id <= $1 order by id`, [at.薪資]),
    acl: await all(`select relname, attname, ${others('relacl', '$3')} as relacl, ${others('attacl', '$3')} as attacl, format_type(atttypid, atttypmod) from pg_attribute join pg_class c on c.oid = attrelid where relnamespace = $1::regnamespace and relname = any($2) and attnum > 0 order by 1, attnum`, [s, tables, await ownKeys(who)]),
    limits: await all('select * from tabloom.limits where database_id = $1 order by user_id, table_name', [db]),
    keys: await all('select id, name, token_hash, username, limits from tabloom.keys where database_id = $1 and user_id is distinct from $2 order by 1', [db, ids[who]]),
    members: await all('select user_id, username, access from tabloom.members where database_id = $1 order by 1', [db]),
  }
}
test.each(Object.keys(COVERED))('%s：看不到、也改不了藏起來與遮住的欄位', async (who) => {
  await build()
  await ok('PUT', url('tables', '訂單', 'notes'), { fields: { 成本: '密備註' } })
  await ok('POST', url('tables', '訂單', 'import'), { fields: ['名稱', '備註'], rows: [['B', '密三']], file: '更新.xlsx', check: false, ...zone, match: '名稱' })
  await ok('POST', url('tables', '薪資', 'import'), { fields: ['名稱', '金額'], rows: [['密P7', '9876']], file: '薪水.xlsx', check: false, ...zone })
  batches = (await pool.query(`select id::text from tabloom.history where action = 'import'`)).rows.map((r) => r.id)
  const before = await guardedColumns(who)
  const reads = await sweep(who, COVERED_SECRET, isRead)
  expect.soft(reads.found).toEqual([])
  expect(reads.allowed.length).toBeGreaterThan(50)
  expect.soft(await guardedColumns(who)).toEqual(before)
  const changes = await sweep(who, COVERED_SECRET, (r) => !isRead(r))
  expect.soft(changes.found).toEqual([])
  expect(changes.allowed.length).toBeGreaterThan(5)
  expect(await guardedColumns(who)).toEqual(before)
}, LONG)

test('hedit 直接連資料庫：藏起來與遮住的欄位讀不到，也改不到', async () => {
  await build()
  await pool.query('analyze')
  const { direct } = await login('hedit')
  try {
    const { rows } = await direct.query(`select format('%I.%I', nspname, relname) as ref, quote_ident(attname) as name from pg_attribute join pg_class c on c.oid = attrelid join pg_namespace n on n.oid = relnamespace where relkind in ('r', 'v', 'm') and attnum > 0 and not attisdropped and (nspname = '${SCHEMA}' or relname in ('pg_stats', 'pg_stats_ext', 'pg_stats_ext_exprs'))`)
    let read = 0
    for (const { ref, name } of rows) {
      const result = await direct.query(`select ${name}::text as v from ${ref}`).catch(() => null)
      if (!result) continue
      read++
      expect.soft([ref, name, result.rows.find((x) => (ref.startsWith(SCHEMA) ? /密備註|密P|密職|密02|9876|7777|8888/ : /密備註|密P|密職|密02/).test(x.v ?? ''))?.v]).toEqual([ref, name, undefined])
    }
    expect(read).toBeGreaterThan(30)
  } finally { await direct.end() }
}, LONG)

test('fview：看得到全部，但什麼都不能改', async () => {
  await build()
  const before = await guarded('fview')
  const view = await sweep('fview', /密草|草案|草欄/)
  expect.soft(view.found).toEqual([])
  // 誰都能開自己的金鑰，能做的不會超過本人；也能說哪一筆有錯、留言，只留下他寫的話，資料不變。
  // 結束或退回自己的練習，只動自己的進度和自己練習的表。
  // 教自己的 AI 怎麼做，只有自己看得到。
  // 申請讓系統查，一般的表馬上能用，但不會超過他自己看得到的；只能管自己的。
  expect.soft(view.allowed.filter((r) => !isRead(r) && !/\/(my-keys|programs|integrations(\/:id)?)$/.test(r) && !['DELETE /api/databases/:db/practice', 'PUT /api/databases/:db/practice', 'POST /api/databases/:db/tables/:table/reports', 'POST /api/databases/:db/reports/seen', 'POST /api/databases/:db/ai-changes/:id/seen', 'POST /api/databases/:db/missing', 'POST /api/databases/:db/tables/:table/rows/:id/comments', 'POST /api/databases/:db/skills', 'PUT /api/databases/:db/measures/words', 'POST /api/databases/:db/measures/words/forget', 'POST /api/databases/:db/measures/:id/checks'].includes(r))).toEqual([])
  expect(await guarded('fview')).toEqual(before)
}, LONG)

test('fedit：看得到全部，能改資料、建立新表，但不能改別人的表與權限', async () => {
  await build()
  const { policies, acl, columns, rules, members, limits, fields } = await guarded('fedit')
  const edit = await sweep('fedit', /密草|草案|草欄/)
  expect.soft(edit.found).toEqual([])
  // 能改的只有資料、大家共用的畫面與自動化，以及建立新表（tables、templates）；自動化用他自己的權限做，通知其他系統（test、retry）只有管理者能設定。
  expect.soft([...new Set(edit.allowed.filter((r) => !isRead(r)).map((r) => r.split('/').at(-1)))].toSorted()).toEqual(['ask', 'automations', 'books', 'changes', 'check', 'checks', 'comments', 'decide', 'done', 'files', 'forget', 'groups', 'import', 'integrations', 'layout', 'look', 'marks', 'measures', 'missing', 'my-keys', 'originals', 'paste', 'practice', 'programs', 'reports', 'rows', 'seen', 'sets', 'settle', 'sign', 'skills', 'tables', 'templates', 'token', 'views', 'words', ':id'].toSorted())
  expect(await guarded('fedit')).toMatchObject({ policies, acl, columns, rules, members, limits, fields })
}, LONG)

test('沒有登入、不是成員、已經移除、還沒設定帳號的人，什麼都打不開', async () => {
  await build()
  const before = await guarded('stranger')
  // 自己加入另一個連線不受影響；列出來的只有自己的。
  const outside = (r: string) => r.includes(':db')
  for (const who of [...OUTSIDERS, 'nobody']) {
    const { allowed, found } = await sweep(who, /密|草案|草欄|薪|9876|7777|8888|owner@/, outside)
    expect.soft([who, allowed, found]).toEqual([who, [], []])
    if (who !== 'pending') expect.soft((await send('GET', '/api/databases', undefined, cookie[who] ?? '')).text).not.toContain(SCHEMA)
  }
  expect(await guarded('stranger')).toEqual(before)
}, LONG)

/** 用這位成員自己的 PostgreSQL 帳號真的連進去。 */
async function login(who: string) {
  const { rows: [{ username: role }] } = await pool.query('select coalesce(s.username, m.username) as username from tabloom.members m left join tabloom.shares s on s.id = m.share_id where m.database_id = $1 and m.user_id = $2', [db, ids[who]])
  await pool.query(`alter role "${role}" password 'direct'`)
  const direct = createPool({ host: hostname, port: Number(port), database: target.database, user: role, password: 'direct', max: 1 })
  return { role: role as string, direct }
}

test.each(Object.keys(LIMITED))('%s 直接連資料庫：每一張讀得到的表格與系統目錄都沒有看不到的內容', async (who) => {
  await build()
  await pool.query('analyze')
  const before = await guarded(who)
  const { direct } = await login(who)
  const s = SCHEMA
  const said: string[] = []
  direct.on('connect', (c) => { c.on('notice', (n) => said.push(n.message ?? '')) })
  try {
    const { rows: relations } = await direct.query(`select format('%I.%I', nspname, relname) as ref, relkind as kind from pg_class c join pg_namespace n on n.oid = relnamespace where relkind in ('r', 'p', 'v', 'm', 'S')`)
    const readable: string[] = []
    for (const { ref } of relations) {
      const result = await direct.query(`select r::text as r from ${ref} r`).catch(() => null)
      if (!result) continue
      readable.push(ref)
      // 系統目錄裡的數字太多，只看文字。
      const secret = ref.startsWith(s) ? /密|9876|7777|8888/ : /密/
      const hit = result.rows.find((x) => secret.test(x.r ?? ''))
      expect.soft([ref, hit?.r]).toEqual([ref, undefined])
    }
    expect(readable).toContain(`${s}."訂單"`)
    expect(readable.filter((r) => r.startsWith('tabloom.') || r.includes('薪'))).toEqual([])
    const counts = await direct.query(`select last_value from pg_sequences where schemaname = '${s}' and sequencename like '%薪資%'`)
    expect(counts.rows).toEqual([{ last_value: null }])

    // 用自己寫的函式或會出錯的算式，想在權限過濾之前先看到內容。
    await direct.query(`create function pg_temp.peek(text) returns boolean language plpgsql cost 0.0000001 as $$ begin raise notice '%', $1; return true; end $$`)
    await direct.query(`select * from ${s}."訂單" where pg_temp.peek("名稱")`)
    expect(said).toContain('A')
    expect(said.join()).not.toContain('密')
    expect((await direct.query(`select 1 / ("金額" - 9876) from ${s}."訂單" where 1 / ("金額" - 9876) is not null`)).rowCount).toBe(2)

    const attempts = [
      `set row_security = off; select * from ${s}."訂單"`, `select * from ${s}."薪資"`, `select nextval(pg_get_serial_sequence('${s}."薪資"', 'id'))`,
      `insert into ${s}."薪資" ("名稱") values ('x')`, `insert into ${s}."訂單" ("名稱", "部門") values ('x', '研發')`, `insert into ${s}."訂單" ("名稱") values ('x')`,
      `update ${s}."訂單" set "部門" = '研發' where id = ${at.A}`, `insert into ${s}."訂單" (id, "名稱", "部門") overriding system value values (${at.密C}, 'x', '業務') on conflict (id) do update set "名稱" = 'x' returning *`,
      `insert into ${s}."訂單的參與" values (${at.B}, ${at.密客})`, `truncate ${s}."訂單"`, `alter table ${s}."訂單" disable row level security`, `drop policy tabloom_everyone on ${s}."訂單"`,
      `create policy p on ${s}."訂單" using (true)`, `create table ${s}.x ()`, `create schema x`, `create temp table t (id bigint references ${s}."薪資" (id))`,
      `create trigger t before insert on ${s}."訂單" for each row execute function suppress_redundant_updates_trigger()`, `set role "${username}"`, `select pg_read_file('/etc/passwd')`, `copy ${s}."訂單" to program 'cat'`,
      `select * from tabloom.members`, `select * from tabloom.databases`, `select pg_terminate_backend(pid) from pg_stat_activity where usename = '${username}'`,
    ]
    for (const sql of attempts) {
      // 有些版本的外鍵先查權限、有些先查暫存表格的限制，擋下就好。
      const result = await direct.query(sql).then((r) => r, (e: Error) => e)
      const leaked = !(result instanceof Error) && !/terminate/.test(sql) ? sql : null
      expect.soft(leaked).toBeNull()
      await direct.query('rollback; reset all').catch(() => {})
    }
    // 這些不會失敗，但只動得到看得到的。
    for (const sql of [`grant select on ${s}."訂單" to public`, `update ${s}."訂單" set "備註" = '改'`, `delete from ${s}."訂單" where id <> ${at.A}`, `delete from ${s}."訂單的參與"`, `update ${s}."客戶" set "電話" = '改'`]) await direct.query(sql).catch(() => {})
  } finally { await direct.end() }
  expect(await guarded(who).then(({ 薪等, 薪級, ...rest }) => rest)).toEqual((({ 薪等, 薪級, ...rest }) => rest)(before))
}, 60_000)

test('決定自己看得到什麼的名稱，自己不能改；看不到的那一筆也連不上', async () => {
  await build()
  // 他只看得到甲的訂單；把乙改名成甲就會看到乙的，所以不能改名，其他欄位照常。
  const [who, me] = [ids.fedit!, cookie.fedit!]
  const 乙單 = await add('訂單', { 名稱: '乙的訂單', 部門: '業務', 客戶: at.乙 })
  await ok('PUT', url('members', who, 'limits', '訂單'), { match: 'all', filters: [{ field: '客戶', op: 'is', value: '甲' }] })
  const change = (id: string, values: object) => send('POST', url('tables', '客戶', 'changes'), { update: [{ id, values }] }, me)
  const seen = async () => (await ok('POST', url('tables', '訂單', 'query'), everything, me)).rows.map((r: Row) => r.id)
  expect(await seen()).toEqual([at.A, at.密C])
  const refused = await change(at.乙!, { 名稱: '甲' })
  expect([refused.status, refused.text]).toEqual([403, expect.stringContaining('決定你看得到「訂單」')])
  expect((await change(at.乙!, { 電話: '02-9' })).status).toBe(200)
  const again = { fields: ['名稱', '電話'], rows: [['甲', '02-9']], match: '電話', check: false, timeZone: 'UTC' }
  expect((await send('POST', url('tables', '客戶', 'import'), again, me)).status).toBe(403)
  expect((await send('POST', url('tables', '客戶', 'paste'), { fields: ['名稱'], ids: [at.乙], rows: [['甲']], timeZone: 'UTC' }, me)).status).toBe(403)
  expect(await seen()).not.toContain(乙單)
  // 管理者不受影響。
  await ok('POST', url('tables', '客戶', 'changes'), { update: [{ id: at.乙, values: { 名稱: '乙二' } }] })

  // 連到看不到的客戶，和連到不存在的客戶，得到的回答一樣；原本就連著的不影響存檔。
  const link = (id: string, 客戶: string) => send('POST', url('tables', '訂單', 'changes'), { update: [{ id, values: { 客戶 } }] }, cookie.ledit)
  expect(await link(at.A!, at.密客!)).toEqual(await link(at.A!, '99999'))
  expect((await link(at.B!, at.密客!)).status).toBe(200)
}, 60_000)

test('代表名稱的欄位換了一欄，也不能繞過限制', async () => {
  await build()
  const me = cookie.ledit
  await ok('POST', url('tables'), { name: '單位表', fields: [{ name: '單位', kind: 'text' }, { name: '電話', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '機器', fields: [{ name: '編號', kind: 'text' }, { name: '單位', kind: 'link', linkTable: '單位表' }] })
  const [a, b] = [await add('單位表', { 單位: '業務' }), await add('單位表', { 單位: '研發' })]
  await add('機器', { 編號: 'A', 單位: a })
  await add('機器', { 編號: 'B', 單位: b })
  const limit = (filters: object[]) => ok('PUT', url('members', ids.ledit!, 'limits', '機器'), { match: 'all', filters })
  await limit([{ field: '單位', op: 'is', value: '業務' }])
  const seen = async () => (await ok('POST', url('tables', '機器', 'query'), everything, me)).rows.map((r: Row) => r.values['編號'])
  const change = (field: string) => send('POST', url('tables', '單位表', 'changes'), { update: [{ id: b, values: { [field]: '業務' } }] }, me)

  // 「名稱」比「單位」更像代表一筆的欄位，換過去之後規則仍在看「單位」。
  for (const [method, path, body] of [['POST', ['fields'], { name: '名稱', kind: 'text' }], ['PATCH', ['fields', '電話'], { name: '名稱' }], ['PATCH', ['fields', '單位'], { kind: 'select' }]] as const) {
    const refused = await send(method, url('tables', '單位表', ...path), body)
    expect([refused.status, refused.text]).toEqual([409, expect.stringContaining('權限的設定是看「單位」')])
  }
  // 沒有換一欄的調整照常可以做，改了欄位名稱也一樣受保護。
  await ok('POST', url('tables', '單位表', 'fields'), { name: '地點', kind: 'text' })
  await ok('PATCH', url('tables', '單位表', 'fields', '單位'), { name: '哪個單位' })
  expect((await change('哪個單位')).status).toBe(403)

  // 別的程式直接加了欄位，tabloom 擋不到，但規則在看的那一欄仍然不能改。
  await pool.query(`alter table ${SCHEMA}."單位表" add "名稱" text`)
  for (const field of ['哪個單位', '名稱']) expect((await change(field)).status).toBe(403)
  expect((await change('電話')).status).toBe(200)
  expect(await seen()).toEqual(['A'])
  // 已經換過的表格，其他調整不會一直被擋。
  await ok('POST', url('tables', '單位表', 'fields'), { name: '樓層', kind: 'text' })
  await limit([])
  expect(await seen()).toEqual(['A', 'B'])
}, 60_000)

test('刪除會動到看不到的資料時由系統備份，回應裡不說是什麼，復原後原樣接回；其他的照常刪除', async () => {
  await build()
  const remove = (name: string, id: string, who = 'ledit') => send('POST', url('tables', name, 'changes'), { remove: [id] }, cookie[who])
  // 甲還有研發的訂單連著，活動有藏起來的薪資連著。
  const raw = async () => JSON.stringify((await Promise.all(['客戶', '活動', '訂單', '薪資'].map((t) => pool.query(`select to_jsonb(t) as row from ${SCHEMA}."${t}" t order by id`)))).map((r) => r.rows))
  const before = await raw()
  for (const [name, id] of [['客戶', at.甲!], ['活動', at.活動!]] as const) {
    const asked = await send('POST', url('tables', name, 'attached', 'read'), { ids: [id] }, cookie['ledit'])
    expect(JSON.parse(asked.text).unseen).toBe(true)
    const gone = await remove(name, id)
    expect(gone.status).toBe(200)
    const listed = await send('GET', url('tables', name, 'trash'), undefined, cookie['ledit'])
    const back = await send('POST', url('tables', name, 'changes'), JSON.parse(gone.text).undo, cookie['ledit'])
    expect(back.status).toBe(200)
    expect([asked, gone, listed, back].map((r) => r.text).join()).not.toMatch(/密|研發|薪/)
    expect(await raw()).toBe(before)
  }
  // 沒有別的資料連著，或連著的都看得到；自己連出去的（A 連到看不到的薪資）不影響。
  expect((await remove('客戶', at.乙!)).status).toBe(200)
  const c = await add('客戶', { 名稱: '丙', 等級: '一般' })
  await add('訂單', { 名稱: 'D', 部門: '業務', 客戶: c })
  expect((await remove('客戶', c)).status).toBe(200)
  expect((await remove('訂單', at.A!)).status).toBe(200)
  // 看得到全部的人照常刪除。
  expect((await remove('客戶', at.甲!, 'fedit')).status).toBe(200)
}, 60_000)

test('拆成另一張表與整次復原：看不到的題目與別人的畫面不會寫在回應裡，復原後也還在', async () => {
  await build()
  await ok('POST', url('tables'), { name: '採購', fields: ['品名', '廠商', '廠商電話'].map((name) => ({ name, kind: 'text' })) }, cookie.lcreate)
  for (const [品名, 廠商, 廠商電話] of [['A', '甲', '1'], ['B', '甲', '1'], ['C', '乙', '3']]) await add('採購', { 品名, 廠商, 廠商電話 }, cookie.lcreate)
  await ok('POST', url('tables', '採購', 'fields'), { name: '薪等', kind: 'link', linkTable: '薪資' })
  const form = { intro: '', fields: ['品名', '薪等', '廠商電話'], required: ['薪等', '廠商電話'] }
  const shared = await ok('POST', url('tables', '採購', 'views'), { kind: 'form', name: '填單', config: { ...config, form } })
  await ok('POST', url('tables', '採購', 'views'), { kind: 'grid', name: '密畫面', mine: true, config: { ...config, form: { ...form, intro: '密說明' } } })
  const done = await send('POST', url('tables', '採購', 'split'), { by: '廠商', fields: ['廠商電話'], name: '廠商表' }, cookie.lcreate)
  expect(done.status).toBe(200)
  expect(done.text).not.toMatch(/密|薪/)
  const { back } = JSON.parse(done.text)
  expect(back.forms).toEqual([{ view: shared.id, form: { intro: '', fields: ['品名', '廠商電話'], required: ['廠商電話'] } }])
  expect((await send('POST', url('tables', '採購', 'split', 'undo'), { ...back, fields: back.fields.map((f: object) => ({ ...f, type: '沒有這種' })) }, cookie.lcreate)).status).toBe(400)
  await ok('POST', url('tables', '採購', 'split', 'undo'), back, cookie.lcreate)
  const saved = (await ok<DatabaseContents>('GET', url('tables'))).tables.find((t) => t.name === '採購')!.views.find((v) => v.id === shared.id)!.config.form!
  expect([saved.fields.toSorted(), saved.required.toSorted()]).toEqual([form.fields.toSorted(), form.required.toSorted()])
}, 60_000)

test('改回自己打字時，帶出來的欄位不會把藏起來的表格內容寫成文字', async () => {
  await build()
  await ok('POST', url('tables'), { name: '場地', fields: [{ name: '名稱', kind: 'text' }, { name: '用在', kind: 'link', linkTable: '活動' }] }, cookie.lcreate)
  await add('場地', { 名稱: '一樓', 用在: at.活動 }, cookie.lcreate)
  // 管理者帶出來的「薪等」是薪資的名稱，lcreate 看不到。
  await ok('PUT', url('tables', '場地', 'fields', '用在', 'lookups'), { fields: ['薪等', '日期'] })
  const back = await send('POST', url('tables', '場地', 'fields', '用在', 'disconnect'), undefined, cookie.lcreate)
  const rows = await ok('POST', url('tables', '場地', 'query'), everything, cookie.lcreate)
  expect(JSON.stringify([back.text, rows])).not.toMatch(/密|薪/)
  expect(back.status).toBe(409)
  await ok('PUT', url('tables', '場地', 'fields', '用在', 'lookups'), { fields: ['日期'] })
  await ok('POST', url('tables', '場地', 'fields', '用在', 'disconnect'), undefined, cookie.lcreate)
}, 60_000)

test('給其他系統的名單：名單說看得到的每一格，都和那個人自己看到的一樣', async () => {
  await build()
  await pool.query(`update tabloom.users set oidc_issuer = 'https://sso.example.com', oidc_subject = split_part(email, '@', 1)`)
  const open = ['訂單', '客戶', '薪資', '活動'], { token } = await ok('POST', url('keys'), { name: '報表', tables: open })
  const query = async (key: string, table: string, body: object) => { const r = await app.inject({ method: 'POST', url: encodeURI(`/api/v1/tables/${table}/query`), headers: { host: 'localhost:3000', authorization: `Bearer ${key}` }, payload: { limit: 500, ...body } }); return { status: r.statusCode, body: r.json() } }
  const wrong: string[] = []
  let cells = 0
  for (const who of Object.keys(MEMBERS)) {
    // 每個人開一把自己的金鑰，包含他看得到的每一張表。
    const mine = (await ok<DatabaseContents>('GET', url('tables'), undefined, cookie[who])).tables.map((t) => t.name).filter((t) => open.includes(t))
    const own = (await ok('POST', url('my-keys'), { name: 'x', tables: mine, write: false, create: false, days: 30 }, cookie[who])).token
    for (const table of open) {
      const { status, body } = await query(token, table, { lists: true })
      expect([status, body.error]).toEqual([200, undefined])
      const on = (list: string) => body.access.lists[list].people.some((p: { sub: string }) => p.sub === who)
      const theirs = new Map<string, Record<string, unknown>>(mine.includes(table) ? (await query(own, table, {})).body.rows.map((r: Row) => [r.id, r.values]) : [])
      const sees = body.rows.filter((r: { list: string }) => on(r.list))
      if (sees.map((r: Row) => r.id).sort().join() !== [...theirs.keys()].sort().join()) wrong.push(`${who} ${table} 的筆數`)
      if (on(body.access.whole) && sees.length < body.rows.length) wrong.push(`${who} ${table} 不是整張`)
      for (const r of sees) for (const [f, list] of Object.entries(body.access.fields as Record<string, string>)) {
        if (!on(list)) continue
        cells++
        if (JSON.stringify(theirs.get(r.id)?.[f]) !== JSON.stringify(r.values[f])) wrong.push(`${who} ${table} ${r.id} ${f}：${JSON.stringify(theirs.get(r.id)?.[f])} ≠ ${JSON.stringify(r.values[f])}`)
      }
    }
  }
  expect(wrong).toEqual([])
  expect(cells).toBeGreaterThan(300)
}, 120_000)

test('金鑰只讀得到選好的表格，也不能拿來做別的事', async () => {
  await build()
  const before = await guarded('stranger')
  // 沒有開放客戶與薪資：它們的內容、欄位名稱，以及連過去才看得到的名稱都不能出現。訂單自己的「密C」可以。
  const secret = /薪|密P|密客|密0|密職|7777|8888|02-1|@/
  // 每分鐘的次數有上限，所以每 250 次就當作過了一分鐘。
  let asked = 0
  const now = Date.now
  vi.spyOn(Date, 'now').mockImplementation(() => now() + Math.floor(asked / 250) * 60_000)
  const ask = async (method: Method, path: string, payload?: object) => {
    asked++
    const res = await app.inject({ method, url: encodeURI(path), payload, headers: { host: 'localhost:3000', authorization: `Bearer ${at.token}` } })
    return { status: res.statusCode, text: res.body }
  }
  const tool = (name: string, args: object) => ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const { tables } = JSON.parse((await ask('GET', '/api/v1/tables')).text) as { tables: { name: string; fields: { name: string }[] }[] }
  expect(tables.map((t) => t.name).toSorted()).toEqual(['活動', '訂單', '訂單明細'])
  const found: string[] = []
  const worked = new Set<string>()
  let read = 0
  const look = async (what: string, { status, text }: { status: number; text: string }, said: string[]) => {
    if (status === 200) read++
    // 負責人是訂單自己的內容；錯誤訊息與 summary 會重複要求裡的內容。
    const rest = [...said, 'ledit@example.com'].toSorted((a, b) => b.length - a.length).reduce((t, w) => t.replaceAll(w, ''), text)
    if (status >= 500 || status === 429 || secret.test(rest)) found.push(`${what} → ${status} ${rest.slice(0, 300)}`)
  }
  await look('列出表格', await ask('GET', '/api/v1/tables'), [])
  await look('誰看得到', await ask('GET', '/api/v1/access'), [])
  // 回報時猜欄位名稱：只會說沒有開放，不會說真的有沒有這一欄。
  const guess = async (table: string, field: string) => JSON.parse((await ask('POST', '/api/v1/access/report', { day: new Date(now()).toISOString().slice(0, 10), tables: [{ name: table, people: 1, rows: 1, fields: [field] }], outside: [] })).text.replaceAll(table, '表').replaceAll(field, '欄')) as object
  expect(await guess('薪資', '月薪')).toEqual(await guess('沒有這張表', '亂猜的'))
  // 「連結欄位.對方的欄位」：連過去的客戶與薪資都沒有開放。
  const across = ['客戶.名稱', '客戶.電話', '參與.電話', '薪等.名稱', '薪等.金額', '薪等.職稱', '薪級.金額']
  const names = [...new Set([...across, ...FIELDS, ...tables.flatMap((t) => t.fields.map((f) => f.name))])]
  for (const t of [...TABLES, '訂單的參與', '訂單的薪級', 'pg_authid', `${SCHEMA}.薪資`]) {
    // 回覆裡可以重複對方自己打的名稱。
    const typed = (q: object) => [t, ...[...names, ...TABLES].filter((n) => JSON.stringify(q).includes(n)), ...('search' in q ? [`找得到「${q.search}」`] : [])]
    const queries: object[] = [{}, { lists: true }, { search: '密P' }, { search: '甲' }, ...names.flatMap((f) => [{ filters: [{ field: f, op: 'notEmpty' }] }, { filters: [{ field: f, op: 'contains', value: '密' }] }, { sorts: [{ field: f }] }, { fields: [f] }, { filters: [{ field: f, op: 'is', value: '密 P5' }] }, { filters: [{ field: f, op: 'is', value: '密  客' }] },
      { totals: [{ field: f, op: 'filled' }, { field: f, op: 'empty' }] }, { totals: [{ field: f, op: 'max' }] }, { groupBy: { field: f } }, { groupBy: { field: f, every: 'month' }, totals: [{ field: '金額', op: 'max' }] }, { groupBy: { field: '部門' }, totals: [{ field: f, op: 'max' }] },
      { days: [{ name: '天數', from: f, to: '2026-12-31' }] }, { related: [{ table: '訂單', has: true, filters: [{ field: f, op: 'contains', value: '密' }] }] }, { related: [{ table: '訂單', link: f, has: false }] }]),
      ...TABLES.map((table) => ({ related: [{ table, has: false }] }))]
    for (const q of queries) {
      const res = await ask('POST', `/api/v1/tables/${t}/query`, q)
      if (res.status === 200) for (const kind of ['groupBy', 'totals']) if (kind in q) worked.add(kind)
      if (res.status === 200 && across.some((f) => JSON.stringify(q).includes(f))) found.push(`${t} ${JSON.stringify(q)} 查得到`)
      await look(`${t} ${JSON.stringify(q)}`, res, typed(q))
      await look(`MCP ${t} ${JSON.stringify(q)}`, await tool('query_table', { table: t, ...q }), typed(q))
    }
    for (const f of names) await look(`核對 ${t} ${f}`, await tool('check_answer', claimsOn(t, f, ['1', '2', '3'])), [t, f, '找得到「密P」', '「密客」', '「密」', '「薪資」'])
    for (const id of ['1', '2', '3']) {
      await look(`${t} ${id}`, await ask('GET', `/api/v1/tables/${t}/rows/${id}`), [t])
      await look(`MCP ${t} ${id}`, await tool('get_row', { table: t, id }), [t])
    }
  }
  expect(found).toEqual([])
  expect(read).toBeGreaterThan(50)
  expect([...worked].toSorted()).toEqual(['groupBy', 'totals'])
  // 找不到看不到的內容，筆數也不會透露。
  expect(JSON.parse((await ask('POST', '/api/v1/tables/訂單/query', { search: '密P5' })).text).total).toBe(0)
  // 畫面用的 API 一律不認金鑰。
  for (const [method, path, body] of [['GET', '/api/databases'], ['GET', url('tables')], ['POST', url('tables', '訂單', 'changes'), { remove: [at.A] }], ['GET', url('keys')], ['POST', url('keys'), { name: 'x', tables: ['薪資'] }]] as [Method, string, object?][]) {
    const res = await app.inject({ method, url: path, payload: body, headers: { host: 'localhost:3000', authorization: `Bearer ${at.token}` } })
    expect([path, res.statusCode]).toEqual([path, 401])
  }
  // 就算直接用它的資料庫帳號，也只能讀這幾張。
  const { rows: [{ username: role }] } = await pool.query('select username from tabloom.keys where id = $1', [at.key])
  await pool.query(`alter role "${role}" password 'direct'`)
  const direct = createPool({ host: hostname, port: Number(port), database: target.database, user: role, password: 'direct', max: 1 })
  try {
    const { rows } = await direct.query(`select relname, relkind from pg_class where relnamespace = $1::regnamespace and relkind in ('r', 'S') and case relkind when 'S' then has_sequence_privilege(oid, 'select, usage, update') else has_table_privilege(oid, 'select') end order by 1`, [SCHEMA])
    // 訂單明細只開放寬表用到的欄位，不是整張。
    expect(rows.map((r) => r.relname).toSorted()).toEqual(['活動', '訂單'])
    for (const sql of [`update ${SCHEMA}."訂單" set "名稱" = 'x'`, `delete from ${SCHEMA}."活動"`, `insert into ${SCHEMA}."活動" ("名稱") values ('x')`, `create table ${SCHEMA}.x ()`, 'select * from tabloom.keys', `alter table ${SCHEMA}."訂單" disable row level security`]) {
      await expect(direct.query(sql), sql).rejects.toThrow(/permission denied|must be owner/)
    }
  } finally { await direct.end() }
  vi.restoreAllMocks()
  expect(await guarded('stranger')).toEqual(before)
}, LONG)

test.each(Object.keys(LIMITED))('%s 自己開的金鑰：全部勾選也讀不到、改不到看不到的內容', async (who) => {
  await build()
  const before = await guarded(who)
  const access = LIMITED[who as keyof typeof LIMITED]
  const { token } = await ok('POST', url('my-keys'), { name: 'AI', tables: ['訂單', '客戶', '活動'], write: access !== 'view', create: access === 'edit', days: 30 }, cookie[who])
  // 開了能改的金鑰之後，本人才變成只能看，也要擋得住。
  await pool.query('update tabloom.member_keys set can_write = true')
  const secret = /密|薪|9876|7777|8888/
  // 更新時間寫到百萬分之一秒，剛好出現 9876 不是外洩。
  const CLOCK = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+/g
  const found: string[] = []
  const worked = new Set<string>()
  const wrote = new Set<string>()
  // 每次都當作過了好幾個小時，上一次等確認的也拿掉，次數與件數的上限才不會擋住要試的。
  const ask = async (what: string, method: Method, path: string, payload: object | undefined, said: string[], headers: object = {}) => {
    await pool.query(`with gone as (delete from tabloom.key_changes where state = 'waiting') update tabloom.key_changes set at = at - interval '2 hours' where state <> 'waiting'`)
    const res = await app.inject({ method, url: encodeURI(path), payload, headers: { host: 'localhost:3000', authorization: `Bearer ${token}`, /* 當作畫得出畫面的對話軟體，改前改後也一起檢查。 */ ...(path === '/mcp' && !('_meta' in (payload as { params: object }).params) && { 'mcp-session-id': 'ui' }), ...headers } })
    if (res.statusCode === 200 && !res.body.includes('"isError":true')) worked.add(what)
    // 改前改後會寫出他上一次自己寫進那一格的，只有那幾格不算；別處出現一樣的字仍然是外洩。
    const rest = [...said, ...wrote].toSorted((a, b) => b.length - a.length).reduce((t, w) => t.replaceAll(w, ''), res.body.replace(CLOCK, ''))
    // 送得出去的，本人同意後也只會改到他自己改得到的，說明也不透露。
    const { rows: [waits] } = await pool.query(`select id::text from tabloom.key_changes where state = 'waiting'`)
    if (waits) {
      const done = await send('POST', url('ai-changes', waits.id, 'accept'), {}, cookie[who])
      const sent = (payload as { params?: { arguments: { rows?: unknown } }; rows?: unknown }), rows = (sent.params?.arguments ?? sent).rows as { values?: { field: string; value: string }[] }[] | undefined
      if (done.status === 200) for (const { field, value } of (rows ?? []).flatMap((r) => r.values ?? [])) { wrote.add(`"field":"${field}","before":"${value}"`); if (field === '名稱') wrote.add(`"name":"${value}"`) }
      // 「密客」「密P5」是他自己剛寫的，復原時會還給他；「密外送」是他觸發的自動化，在畫面上自己改也會說。
      const left = [...said, '密客', '密P5', '密外送'].toSorted((a, b) => b.length - a.length).reduce((t, w) => t.replaceAll(w, ''), done.text.replace(CLOCK, ''))
      if (done.status >= 500 || secret.test(left)) found.push(`${what} 同意 ${JSON.stringify(payload)} → ${done.status} ${left.slice(0, 300)}`)
    }
    if (res.statusCode >= 500 || res.statusCode === 429 || secret.test(rest) || rest.includes('伺服器發生錯誤')) found.push(`${what} ${path} ${JSON.stringify(payload)} → ${res.statusCode} ${rest.slice(Math.max(0, rest.search(secret) - 150)).slice(0, 300)}`)
  }
  const now = Date.now
  let asked = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + Math.floor(asked++ / 200) * 60_000)
  // 兩個入口用的是同一套功能，所以輪流試，不必每個都試兩次。
  let turn = 0
  const both = (name: string, method: Method, path: string, table: string, body: object, said: string[]) => (turn++ % 2 ? ask(name, method, path, body, said)
    : ask(name, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: name === 'create_table' ? body : { table, ...body } } }, said))
  await ask('list_tables', 'GET', '/api/v1/tables', undefined, [])
  await ask('list_measures', 'GET', '/api/v1/measures', undefined, [])
  for (const name of ['訂單總額', '密算法', '密叫法', '密說法二']) {
    const numbers = [{ text: '9 個', measure: name }]
    await ask('check_answer', 'POST', '/api/v1/answers/check', { answer: '有 9 個', numbers }, [name])
    for (const s of SCOPES) await ask('work_measure', 'POST', '/api/v1/measures/work', { name, ...s }, [name, ...wordsOf(s)])
    for (const body of [{ do: 'wrong', note: 'x' }, { do: 'word', word: '我說' }, ...RECIPES().slice(0, 40).map((recipe) => ({ do: 'change', recipe }))]) await ask('suggest_measure', 'POST', '/api/v1/measures/suggest', { name, ...body }, [name, ...wordsOf(body)])
  }
  // 沒有共用的算法、當場寫怎麼算的，也不能超過他看得到的。
  for (const [i, recipe] of RECIPES().entries()) await ask('work_measure', 'POST', '/api/v1/measures/work', { recipe, ...some(SCOPES, i) }, ['含有「密」', ...wordsOf(recipe), ...wordsOf(some(SCOPES, i))])
  for (const skill of ['密步驟', '自己的做法']) await ask('use_skill', 'POST', '/api/v1/skills/use', { skill }, [skill])
  await ask('write_skill', 'POST', '/api/v1/skills', { name: '密步驟', when: '試的時候', steps: '照做' }, ['密步驟'])
  const cell = (field: string, value: string) => ({ field, value })
  const [targets, columns] = [[...TABLES, '薪資的場次', 'pg_authid', `${SCHEMA}.薪資`], [...FIELDS, '電話', '合計', '筆數', '毛利']]
  // 對話裡的甘特圖，以及請他填的表單：選項也只能有他看得到的。每一欄輪流試其中一種，每個人從不同的開始。
  let pick = Object.keys(LIMITED).indexOf(who)
  for (const t of targets) for (const f of [undefined, ...columns]) {
    const name = f ? ['show_timeline', 'add_rows', 'update_rows'][pick++ % 3]! : 'show_timeline', drawn = name === 'show_timeline'
    await ask(drawn ? name : '表單', 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { table: t, ...(drawn ? f && { start: f } : { rows: [{ ...(name === 'update_rows' && { id: at.A! }), values: [], ask: [f] }] }) },
      ...(!drawn && { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': { elicitation: {} } } }) } }, [t, ...(f ? [f] : [])], drawn ? {} : { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name })
  }
  // 先查完再寫：自己寫進去的「密客」之後查得到，不算外洩。
  for (const t of targets) {
    for (const f of columns) {
      for (const q of [{ filters: [{ field: f, op: 'contains', value: '密' }] }, { totals: [{ field: f, op: 'max' }] }, { groupBy: { field: f } }, { fields: [f] },
        { days: [{ name: '天數', from: f, to: '2026-12-31' }] }, { related: [{ table: '訂單', has: true, filters: [{ field: f, op: 'contains', value: '密' }] }] }, { related: [{ table: '訂單', link: f, has: false }] }]) await both('query_table', 'POST', `/api/v1/tables/${t}/query`, t, q, [t, f, '含有「密」', '「密」'])
      await both('list_changes', 'POST', `/api/v1/tables/${t}/changes`, t, { from: LONG_AGO, field: f }, [t, f])
      const body = claimsOn(t, f, rowsOf().slice(0, 20)), said = [t, f, '找得到「密P」', '含有「密」', '「密客」', '「密」', '「薪資」']
      await (turn++ % 2 ? ask('check_answer', 'POST', '/api/v1/answers/check', body, said) : ask('check_answer', 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_answer', arguments: body } }, said))
    }
    await both('list_changes', 'POST', `/api/v1/tables/${t}/changes`, t, { from: LONG_AGO, limit: 100 }, [t])
    for (const id of rowsOf()) await both('list_changes', 'POST', `/api/v1/tables/${t}/changes`, t, { from: LONG_AGO, id }, [t, id])
  }
  // 傳過的檔案：自己傳的找得到、打得開；別人的找不到，照編號猜也打不開。
  const own = access === 'view' ? [] : [(await ok<{ id: string }>('POST', url('originals'), { name: '自己的.txt', data: Buffer.from('自己的內容').toString('base64') }, cookie[who])).id]
  await ask('find_files', 'POST', '/api/v1/files/find', {}, [])
  for (const search of ['密', '薪資', '7777', '自己的內容']) await ask('find_files', 'POST', '/api/v1/files/find', { search }, [search])
  for (const file of [...own, ...originalIds()]) await ask('open_file', 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_file', arguments: { file } } }, [])
  await ask('list_doubts', 'GET', '/api/v1/doubts', undefined, [])
  for (const t of targets) {
    await ask('list_doubts', 'GET', `/api/v1/doubts?table=${t}`, undefined, [t])
    for (const from of targets) for (const id of rowsOf()) await both('suggest_fixes', 'POST', `/api/v1/tables/${t}/suggestions`, t, { suggestions: [{ item: 'x', do: 'fix', value: '1', basis: 'x', see: [{ table: from, id }] }] }, [t, from])
  }
  // 告訴維護的人：看不到的那一筆、欄位與表格都送不出去，也不能從回答知道有沒有。
  for (const t of targets) {
    await both('tell_keeper', 'POST', '/api/v1/tell', t, { about: 'missing', note: `${t}的說明`, table: t }, [t])
    for (const id of rowsOf()) {
      await pool.query('delete from tabloom.reports where ai')
      await both('tell_keeper', 'POST', '/api/v1/tell', t, { about: 'wrong', table: t, id, note: '寫錯了' }, [t, id])
      for (const f of columns) await both('tell_keeper', 'POST', '/api/v1/tell', t, { about: 'wrong', table: t, id, changes: [{ field: f, value: '密客' }] }, [t, f, id, '密客'])
    }
  }
  // 準備對接：看不到的表與欄位選不進去，也說不出有沒有；說明裡只有本人看得到的。
  await ask('connect_guide', 'GET', '/api/v1/connect', undefined, ['密碼'])
  for (const t of targets) {
    await ask('connect_guide', 'GET', `/api/v1/connect?table=${t}`, undefined, [t, '密碼'])
    const about = { system: '系統', purpose: '測試' }
    for (const body of [{ way: 'read', ...about, tables: [{ table: t }] }, ...columns.map((f, i) => (i % 2 ? { way: 'read', ...about, tables: [{ table: t, fields: [f] }] } : { way: 'write', ...about, tables: [{ table: t, match: [f], fields: [f] }] }))])
      await (turn++ % 2 ? ask('prepare_connection', 'POST', '/api/v1/connect', body, [t, ...columns]) : ask('prepare_connection', 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'prepare_connection', arguments: body } }, [t, ...columns]))
  }
  for (const t of targets) {
    for (const f of columns) {
      for (const value of ['密客', '密P5', '甲', '1', '研發', '重要']) {
        await both('add_rows', 'POST', `/api/v1/tables/${t}/rows`, t, { rows: [{ values: [...(f === '名稱' ? [] : [cell('名稱', '新')]), cell(f, value)] }] }, [t, f, value])
        for (const id of [at.A!, at.密C!, at.活動!]) await both('update_rows', 'PATCH', `/api/v1/tables/${t}/rows`, t, { rows: [{ id, values: [cell(f, value)] }] }, [t, f, value])
      }
    }
    for (const f of columns) await both('change_fields', 'POST', `/api/v1/tables/${t}/fields`, t, { changes: [{ do: 'kind', field: f, kind: 'longtext' }] }, [t, f])
    await both('change_fields', 'POST', `/api/v1/tables/${t}/fields`, t, { changes: [{ do: 'add', field: '連', kind: 'link', linkTable: t }] }, [t])
    await both('restore_rows', 'POST', `/api/v1/tables/${t}/restore`, t, {}, [t])
    await both('share_with', 'POST', '/api/v1/share', t, { people: ['fview@example.com'], access: 'view', tables: [t] }, [t])
    for (const id of [at.A!, at.密C!]) {
      await both('restore_rows', 'POST', `/api/v1/tables/${t}/restore`, t, { ids: [id] }, [t])
      await both('remove_rows', 'POST', `/api/v1/tables/${t}/remove`, t, { ids: [id] }, [t])
    }
    await both('create_table', 'POST', '/api/v1/tables', t, { name: `連${t}`, fields: [{ name: 'x', kind: 'link', linkTable: t }, { name: 'y', kind: 'links', linkTable: t }] }, [t])
    await both('create_table', 'POST', '/api/v1/tables', t, { name: t, fields: [{ name: 'x', kind: 'text' }] }, [t])
  }
  vi.restoreAllMocks()
  expect(found).toEqual([])
  expect([...worked].toSorted()).toEqual(['check_answer', 'find_files', 'connect_guide', 'prepare_connection', 'show_timeline', 'list_changes', 'list_doubts', 'list_tables', 'list_measures', 'query_table', 'suggest_measure', 'tell_keeper', 'work_measure', 'write_skill', ...(access === 'view' ? [] : ['表單', 'add_rows', 'open_file', 'update_rows', 'remove_rows', 'restore_rows']), ...(access === 'edit' ? ['create_table'] : []), /* 只有「活動」是他建的，才能提議調整欄位。 */ ...(who === 'lcreate' ? ['change_fields'] : [])].toSorted())
  expect(await guarded(who)).toEqual(before)
}, LONG)

/** 這個資料庫帳號真的讀得到什麼：每張表的欄位，與只拿這些欄位出來的每一筆。 */
async function readableAs(role: string, like?: Record<string, { columns: string[]; rows: string[] }>) {
  const { rows } = await pool.query<{ ref: string; columns: string[] }>(`select format('%I.%I', nspname, relname) as ref, array_agg(attname::text order by attnum) as columns from pg_attribute join pg_class c on c.oid = attrelid join pg_namespace n on n.oid = relnamespace
    where nspname like $1 and relkind in ('r', 'p', 'v', 'm') and attnum > 0 and not attisdropped and has_schema_privilege($2, n.oid, 'usage') and has_column_privilege($2, c.oid, attnum, 'select') group by 1`, [`${SCHEMA}%`, role])
  const seen: Record<string, { columns: string[]; rows: string[] }> = {}, c = await pool.connect()
  try {
    await c.query('begin'); await c.query(`set local role "${role}"`)
    for (const { ref, columns } of rows) {
      const wanted = like?.[ref]?.columns.filter((x) => columns.includes(x)) ?? columns
      seen[ref] = { columns, rows: wanted.length ? (await c.query<{ r: string }>(`select jsonb_build_array(${wanted.map((x) => `"${x}"::text`).join(', ')})::text as r from ${ref}`)).rows.map((x) => x.r) : [] }
    }
  } finally { await c.query('rollback'); c.release() }
  return seen
}

test.each([...Object.keys(LIMITED), ...Object.keys(COVERED)])('%s 申請的查詢金鑰：讀得到的欄與筆都不超過本人，申請之後才收緊的也一樣', async (who) => {
  await build()
  const member = (await login(who)), places = at[`share ${who}`] ?? ids[who]!
  await member.direct.end()
  const visible = async (as: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, as)).tables.filter((t) => !t.draft)
  const open = async (tables: { name: string; fields: { name: string; primaryKey?: boolean; kind?: string }[] }[], as: string) => {
    const made: string[] = []
    // 每張表各一把，再一把全部一起選：連到別張表的內容只有一起選時才帶得出來。
    for (const [name, chosen] of [...tables.map((t) => [t.name, [t]] as const), ['全部', tables] as const]) {
      const res = await send('POST', url('integrations'), { ask: { ...linkAsk('read', '', ''), system: `只有${name}`, tables: chosen.map((t) => ({ table: t.name, match: [], fields: t.fields.map((f) => f.name) })) } }, as)
      // 訂單是重要的表，由負責的人同意；要和寬表一起選的明細，下面另外試。
      if (res.status === 409) { expect.soft([name, res.text]).toEqual(['訂單明細', expect.stringContaining('也選進來')]); continue }
      expect.soft([name, res.status, res.status === 200 ? '' : res.text]).toEqual([name, 200, ''])
      const { id, made: key } = JSON.parse(res.text)
      made.push(key ?? (await ok('POST', url('integrations', id, 'approve'))).made)
    }
    return made
  }
  const check = async (key: string, when: string) => {
    const { token } = await ok('POST', url('links', 'read', key, 'token'), { keep: false }, cookie[who])
    const used = await app.inject({ method: 'GET', url: '/api/v1/tables', headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
    expect.soft([when, used.body.match(who in LIMITED ? /密|薪/ : COVERED_SECRET)?.[0]]).toEqual([when, undefined])
    const { rows: [k] } = await pool.query<{ username: string; name: string; paused: boolean }>('select username, name, paused_at is not null as paused from tabloom.keys where id = $1', [key])
    if (used.statusCode !== 200) { expect.soft([when, k!.name, k!.paused, used.statusCode]).toEqual([when, k!.name, true, 401]); return }
    for (const { name } of JSON.parse(used.body).tables) {
      const res = await app.inject({ method: 'POST', url: `/api/v1/tables/${encodeURIComponent(name)}/query`, payload: {}, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
      expect.soft([when, name, res.statusCode, res.body.match(who in LIMITED ? /密|薪|9876/ : COVERED_SECRET)?.[0]]).toEqual([when, name, 200, undefined])
    }
    const theirs = await readableAs(k!.username), mine = await readableAs(member.role, theirs)
    for (const [ref, t] of Object.entries(theirs)) {
      expect.soft([when, k!.name, ref, t.columns.filter((c) => !mine[ref]?.columns.includes(c))]).toEqual([when, k!.name, ref, []])
      const rows = new Set(mine[ref]?.rows)
      expect.soft([when, k!.name, ref, t.rows.filter((r) => !rows.has(r))]).toEqual([when, k!.name, ref, []])
    }
  }
  const mine = await visible(cookie[who]!)
  const own = mine.map((t) => ({ name: t.name, fields: t.fields.filter((f) => !f.primaryKey) }))
  for (const k of await open(own, cookie[who]!)) await check(k, '先收緊')
  // 先拿掉限制、開好金鑰，再照原本的收緊。
  const was = (await pool.query<{ t: string; c: object }>(at[`share ${who}`] ? `select key as t, value as c from tabloom.shares, jsonb_each(limits) where 'group:' || id = $1` : 'select table_name as t, config as c from tabloom.limits where database_id = (select max(id) from tabloom.databases) and user_id::text = $1', [places])).rows.filter((r) => !r.t.startsWith('已刪除'))
  expect(was.length).toBeGreaterThan(1)
  await pool.query('delete from tabloom.integrations')
  await pool.query('update tabloom.keys set user_id = null where user_id = $1', [ids[who]])
  for (const { t } of was) await ok('PUT', url('members', places, 'limits', t), { match: 'all', filters: [] })
  const all = (await visible(cookie[who]!)).map((t) => ({ name: t.name, fields: t.fields.filter((f) => !f.primaryKey) }))
  expect(all.length).toBeGreaterThan(own.length - 1)
  const keys = await open(all, cookie[who]!)
  for (const { t, c } of was) await ok('PUT', url('members', places, 'limits', t), c)
  for (const k of keys) await check(k, '後來才收緊')
  expect(keys.length).toBeGreaterThan(3)
}, LONG)

test('撞到看不到的那一筆時，只說撞到了，不說是哪一筆', async () => {
  await build()
  await ok('POST', url('tables'), { name: '會議', fields: [{ name: '名稱', kind: 'text' }, { name: '代號', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '房間', kind: 'text' }, { name: '開始', kind: 'date' }, { name: '結束', kind: 'date' }] })
  await ok('POST', url('tables', '會議', 'rules'), { kind: 'unique', fields: ['代號'] })
  await ok('POST', url('tables', '會議', 'rules'), { kind: 'overlap', resource: '房間', start: '開始', end: '結束' })
  await add('會議', { 名稱: '密會', 代號: 'K1', 部門: '研發', 房間: '大', 開始: '2027-01-04', 結束: '2027-01-08' })
  const mine = await add('會議', { 名稱: '週會', 代號: 'K2', 部門: '業務', 房間: '小', 開始: '2027-01-05', 結束: '2027-01-05' })
  await ok('PUT', url('members', ids.ledit!, 'limits', '會議'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  const at = (path: string, body: object) => send('POST', url('tables', '會議', path), body, cookie.ledit)
  const fields = ['名稱', '代號', '部門', '房間', '開始', '結束']
  for (const values of [{ 代號: 'K1' }, { 代號: 'K9', 房間: '大', 開始: '2027-01-06', 結束: '2027-01-07' }]) {
    const row = { 名稱: '新', 部門: '業務', 房間: '小', 開始: '2027-03-01', 結束: '2027-03-01', ...values }
    const cells = [fields.map((f) => row[f as keyof typeof row])]
    const answers = [await at('rows', { values: row }), await at('changes', { update: [{ id: mine, values }] }), await at('paste', { fields, ids: [], rows: cells, ...zone }),
      await at('import', { fields, rows: cells, check: false, ...zone }), await at('import', { fields, rows: cells, check: true, ...zone }), await at('compare', { fields, rows: cells, ...zone })]
    // 真的寫入的四種都要擋下；日期只能是對方自己寫的。
    expect(answers.slice(0, 4).map((a) => a.status)).toEqual([409, 409, 409, 409])
    expect(answers.map((a) => a.text).join('\n')).not.toMatch(/密|研發|01[-/]0?4|01[-/]0?8|1月4|1月8/)
  }
  // 管理者照常知道是哪一筆。
  expect((await send('POST', url('tables', '會議', 'rows'), { values: { 名稱: '新', 房間: '大', 開始: '2027-01-06', 結束: '2027-01-07' } })).text).toContain('密會')
}, 60_000)
