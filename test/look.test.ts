import { afterAll, beforeAll, expect, test } from 'vitest'
import { dateText, matches, numberText } from '../shared/row/look.ts'
import { findsAny } from '../shared/row/width.ts'
import { OPS, opNeedsValue, ANNUALS, PERIODS, periodRange, type ChartData, type Database, type DatabaseContents, type Field, type Filter, type RowPage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const SCHEMA = 'tabloom_test_look'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let app: Awaited<ReturnType<typeof createApp>>['app']
let cookie = '', base = ''

// 上色在瀏覽器判斷，篩選在伺服器判斷；測試時兩邊用同一個時區與同一天。
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const clock = { today: '2026-12-28', timeZone }

async function ok<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object): Promise<T> {
  const res = await app.inject({ method, url: base + encodeURI(path), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.json().error).toBeUndefined()
  return res.json()
}
const table = async (name: string) => (await ok<DatabaseContents>('GET', '/tables')).tables.find((t) => t.name === name)!
const chart = (name: string, by: string, chart: object, filters: Filter[] = []) =>
  ok<ChartData>('POST', `/tables/${name}/chart`, { match: 'all', filters, search: '', by, chart, clock })

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  const { token } = await created.auth.acceptInvite(await created.auth.invite('Owner@example.com', true), 'correct horse battery')
  cookie = `tabloom_session=${token}`
  const { id } = await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })
  base = `/api/databases/${id}`
  await ok('POST', '/tables', { name: '客戶', fields: [{ name: '名稱', kind: 'text' }] })
  const a = (await ok('POST', '/tables/客戶/rows', { values: { 名稱: 'Acme' } })).id, b = (await ok('POST', '/tables/客戶/rows', { values: { 名稱: 'acme' } })).id
  await ok('POST', '/tables', { name: '訂單', fields: [
    { name: '品名', kind: 'text' }, { name: '狀態', kind: 'select', options: ['新', '做', '完'] }, { name: '標籤', kind: 'multi', options: ['急', '不急'] },
    { name: '金額', kind: 'number' }, { name: '交期', kind: 'date' }, { name: '時間', kind: 'datetime' }, { name: '結案', kind: 'checkbox' },
    { name: '負責人', kind: 'person' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '參與', kind: 'links', linkTable: '客戶' },
  ] })
  const at = (s: string) => new Date(s).toISOString()
  for (const values of [
    { 品名: 'Pen', 狀態: '完', 標籤: '急', 金額: 100, 交期: '2026-12-27', 時間: at('2026-12-27T23:59:59'), 結案: true, 負責人: 'owner@example.com', 客戶: a, 參與: `${a}\n${b}` },
    { 品名: 'pencil', 狀態: '新', 標籤: '急\n不急', 金額: 0.25, 交期: '2026-12-28', 時間: at('2026-12-28T00:00:00'), 結案: false, 客戶: b },
    { 品名: '100', 狀態: '做', 標籤: '不急', 金額: -5, 交期: '2027-01-04', 時間: at('2027-01-04T23:59:00'), 參與: b },
    { 品名: 'Ｐｅｎ １００', 狀態: '新', 金額: 9, 交期: '2026-10-01', 時間: at('2027-01-05T00:00:00'), 客戶: a },
    {},
  ]) await ok('POST', '/tables/訂單/rows', { values })
})
afterAll(async () => { await app.close(); await pool.query(`drop schema ${SCHEMA} cascade`); await pool.end() })

test('上色的條件和伺服器的篩選結果相同', async () => {
  const { fields } = await table('訂單')
  const query = (filters: Filter[]) => ok<RowPage>('POST', '/tables/訂單/query', { match: 'all', filters, sorts: [], search: '', limit: 100, offset: 0, clock })
  const { rows } = await query([])
  const tries: Partial<Record<Field['kind'], string[]>> = {
    text: ['pen', 'Pen', '100', 'ｐＥn', '１００'], select: ['新', '新、完'], multi: ['急'], number: ['9', '0.25', '-5'], date: ['2026-12-28', '7'], datetime: [new Date('2026-12-28T00:00:00').toISOString(), '7'],
    person: ['owner@example.com'], link: ['ac', 'Acme'], links: ['acme', 'Acme、acme'],
  }
  // 照畫面上的寫法搜尋日期也找得到。
  const day = fields.find((f) => f.kind === 'date')!
  const search = async (text: string) => (await ok<RowPage>('POST', '/tables/訂單/query', { match: 'all', filters: [], sorts: [], search: text, limit: 100, offset: 0, clock })).total
  const some = rows.map((r) => r.values[day.name] as string | null).find(Boolean)!, [y, m, d] = some.split('-') as [string, string, string]
  expect(await search(`${y}/${m}/${d}`)).toBeGreaterThan(0)
  expect(await search(`${y}/${Number(m)}/${Number(d)}`)).toBe(await search(some))
  expect(await search(`${y}/${Number(m)}`)).toBe(await search(`${y}-${m}`))
  let checked = 0
  for (const f of fields.filter((x) => !x.primaryKey)) {
    for (const op of OPS[f.kind]) {
      for (const value of op === 'during' || op === 'notDuring' ? [...PERIODS, ...ANNUALS] : opNeedsValue(op) ? tries[f.kind]! : [undefined]) {
        if (op === 'within' ? !/^\d$/.test(value!) : ['date', 'datetime'].includes(f.kind) && value === '7') continue
        if ((op === 'during' || op === 'notDuring') !== [...PERIODS, ...ANNUALS].includes(value!)) continue
        const filter: Filter = { field: f.name, op, ...(value !== undefined && { value }) }
        const wanted = (await query([filter])).rows.map((r) => r.id)
        expect([filter, rows.filter((r) => matches(f, r, filter, { today: clock.today, email: 'owner@example.com' })).map((r) => r.id)]).toEqual([filter, wanted])
        checked++
      }
    }
  }
  expect(checked).toBeGreaterThan(80)
})

test('圖表：筆數、加總、分段、日期與空白', async () => {
  const states = await chart('訂單', '狀態', {})
  // 依選項的順序，空白的在最後。
  expect(states.keys.map((k) => k.key)).toEqual(['新', '做', '完', null])
  expect(states.cells.map((c) => c.count)).toEqual([2, 1, 1, 1])
  expect([states.groups, states.total]).toEqual([4, 5])

  const sums = await chart('訂單', '狀態', { total: { op: 'sum', field: '金額' } })
  expect(sums.cells.map((c) => c.value)).toEqual(['9.25', '-5', '100', null])

  const months = await chart('訂單', '交期', { every: 'month' })
  expect(months.keys.map((k) => k.key)).toEqual(['2026-10-01', '2026-12-01', '2027-01-01', null])

  const clients = await chart('訂單', '客戶', { split: '狀態' })
  // 名稱幾乎一樣的兩位客戶不會合在一起。
  expect(clients.keys.map((k) => k.label).sort()).toEqual(['Acme', 'acme', null].sort())
  expect(clients.splits.map((k) => k.key)).toEqual(['新', '做', '完', null])
  expect(clients.cells.reduce((n, c) => n + c.count, 0)).toBe(5)

  expect((await chart('訂單', '狀態', {}, [{ field: '結案', op: 'isTrue' }])).keys).toEqual([{ key: '完', label: null }])
  expect(await chart('訂單', '狀態', {}, [{ field: '金額', op: 'gt', value: '999' }])).toEqual({ keys: [], splits: [], cells: [], groups: 0, total: 0 })
})

test('圖上每一塊列出來的資料，筆數和圖一樣', async () => {
  for (const [by, every] of [['狀態'], ['客戶'], ['結案'], ['品名'], ['交期', 'month'], ['交期', 'week'], ['時間', 'day'], ['時間', 'year']] as const) {
    const { keys, cells } = await chart('訂單', by, { ...(every && { every }) })
    for (const c of cells) {
      const { total } = await ok<RowPage>('POST', '/tables/訂單/query', { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0, clock, picks: [{ field: by, ...(every && { every }), key: keys[c.key]!.key }] })
      expect([by, keys[c.key], total]).toEqual([by, keys[c.key], c.count])
    }
  }
})

test('不能用來分類或計算的欄位會說明原因', async () => {
  const bad = async (by: string, c: object) => (await app.inject({ method: 'POST', url: encodeURI(`${base}/tables/訂單/chart`), headers: { host: 'localhost:3000', cookie }, payload: { match: 'all', filters: [], search: '', by, chart: c } })).json().error
  expect(await bad('標籤', {})).toBe('「標籤」不能用來分組。')
  expect(await bad('狀態', { total: { op: 'sum', field: '品名' } })).toBe('「品名」不是數字，不能加總。')
})

/** 不該收下的，回傳狀態碼。 */
const refused = async (method: 'POST' | 'PUT', path: string, payload: object) => (await app.inject({ method, url: encodeURI(`${base}${path}`), headers: { host: 'localhost:3000', cookie }, payload })).statusCode

test('顯示方式、上色與圖表在改名、改選項與刪除欄位後保持一致', async () => {
  await ok('PUT', '/tables/訂單/fields/狀態/look', { colors: { 新: 7 } })
  await ok('PUT', '/tables/訂單/fields/金額/look', { style: 'plain', prefix: 'NT$', decimals: 0 })
  await ok('PUT', '/tables/訂單/marks', { marks: [{ field: '狀態', op: 'is', value: '新', color: 7, row: true }, { field: '金額', op: 'lt', value: '0', color: 1, row: false }] })
  // 調整欄寬不會蓋掉它們，反過來也一樣。
  await ok('PUT', '/tables/訂單/layout', { widths: { 金額: 200 } })
  await ok('PUT', '/tables/訂單/fields/交期/look', { style: 'roc' })
  const view = await ok('POST', '/tables/訂單/views', { kind: 'chart', name: '圖', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '狀態', chart: { shape: 'bar', total: { op: 'sum', field: '金額' }, split: '客戶' } } })

  await ok('PATCH', '/tables/訂單/fields/狀態', { name: '進度', options: [{ name: '新增', was: '新' }, { name: '做', was: '做' }, { name: '完', was: '完' }] })
  await ok('PATCH', '/tables/訂單/fields/金額', { name: '總價' })
  let t = await table('訂單')
  const field = (name: string) => t.fields.find((f) => f.name === name)!
  expect(field('進度').look).toEqual({ colors: { 新增: 7 } })
  expect(field('總價').look).toEqual({ style: 'plain', prefix: 'NT$', decimals: 0 })
  expect(field('交期').look).toEqual({ style: 'roc' })
  expect(t.layout.widths).toEqual({ 總價: 200 })
  expect(t.marks).toEqual([{ field: '進度', op: 'is', value: '新增', color: 7, row: true }, { field: '總價', op: 'lt', value: '0', color: 1, row: false }])
  expect(t.views.find((v) => v.id === view.id)!.config).toMatchObject({ by: '進度', chart: { shape: 'bar', total: { op: 'sum', field: '總價' }, split: '客戶' } })

  // 好幾個條件的顏色：改名與改選項跟著改；少了一個條件會標錯，所以整個拿掉。
  const both = { field: '交期', op: 'past', and: [{ field: '進度', op: 'isNot', value: '完' }, { field: '總價', op: 'gt', value: '0' }], color: 7, row: true }
  await ok('PUT', '/tables/訂單/marks', { marks: [...t.marks, both, { ...both, and: [both.and[0]!], color: 1 }] })
  expect(await refused('PUT', '/tables/訂單/marks', { marks: [{ ...both, and: [{ field: '進度', op: 'gt', value: '1' }] }] })).toBe(400)
  expect(await refused('PUT', '/tables/訂單/marks', { marks: [{ ...both, and: [{ field: '進度', op: 'is' }] }] })).toBe(400)
  await ok('PATCH', '/tables/訂單/fields/進度', { options: [{ name: '新增', was: '新增' }, { name: '做', was: '做' }, { name: '完成', was: '完' }] })
  t = await table('訂單')
  expect(t.marks.slice(2).map((m) => m.and)).toEqual([[{ field: '進度', op: 'isNot', value: '完成' }, both.and[1]], [{ field: '進度', op: 'isNot', value: '完成' }]])

  await ok('DELETE', '/tables/訂單/fields/總價')
  t = await table('訂單')
  expect(t.marks.map((m) => [m.field, m.and?.length ?? 0])).toEqual([['進度', 0], ['交期', 1]])
  expect(t.views[0]!.config.chart).toEqual({ shape: 'bar', split: '客戶' })
})

test('圖上並排比的欄位跟著改名，刪掉或不再是數字就拿掉', async () => {
  await ok('POST', '/tables', { name: '部門費用', fields: [{ name: '月份', kind: 'date' }, { name: '預算', kind: 'number' }, { name: '實際', kind: 'number' }, { name: '預估', kind: 'number' }] })
  const view = await ok('POST', '/tables/部門費用/views', { kind: 'chart', name: '比', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '月份', chart: { shape: 'column', total: { op: 'sum', field: '預算' }, also: ['實際', '預估'] } } })
  const also = async () => (await table('部門費用')).views.find((v) => v.id === view.id)!.config.chart!.also
  await ok('PATCH', '/tables/部門費用/fields/實際', { name: '實際支出' })
  expect(await also()).toEqual(['實際支出', '預估'])
  await ok('PATCH', '/tables/部門費用/fields/預估', { kind: 'text' })
  expect(await also()).toEqual(['實際支出'])
  await ok('DELETE', '/tables/部門費用/fields/實際支出')
  expect(await also()).toEqual([])
  await ok('DELETE', '/tables/部門費用')
})

test('報告不收不認得的期間，不然之後打不開', async () => {
  const config = { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '客戶', during: { field: '建立時間', value: 'month' } }] }
  const res = await app.inject({ method: 'POST', url: base + encodeURI('/tables/客戶/views'), headers: { host: 'localhost:3000', cookie }, payload: { kind: 'overview', name: '月報二', config } })
  expect([res.statusCode, res.json().error]).toEqual([400, expect.stringContaining('during')])
})

test('報告裡的內容跟著表格與欄位改名，看不到的表格維持原樣', async () => {
  const base = { match: 'all', filters: [], sorts: [], hidden: [] }
  await ok('POST', '/tables', { name: '開銷', fields: [{ name: '花費', kind: 'number' }, { name: '開始', kind: 'date' }, { name: '結束', kind: 'date' }] })
  const report = await ok('POST', '/tables/客戶/views', { kind: 'overview', name: '月報', config: { ...base, note: '重點', tiles: [{ table: '開銷' }, { table: '開銷', total: { op: 'sum', field: '花費' }, during: { field: '開始', value: '這個月' }, wide: true }, { table: '客戶', list: true }, { table: '開銷', list: true, fields: ['花費', '開始'] }] } })
  const line = await ok('POST', '/tables/開銷/views', { kind: 'timeline', name: '線', config: { ...base, by: '開始', timeline: { end: '結束' } } })
  await ok('PATCH', '/tables/開銷/fields/花費', { name: '金額' })
  await ok('PATCH', '/tables/開銷/fields/結束', { name: '完成' })
  await ok('PATCH', '/tables/開銷', { name: '支出' })
  const tiles = async () => (await table('客戶')).views.find((v) => v.id === report.id)!.config.tiles
  expect(await tiles()).toEqual([{ table: '支出' }, { table: '支出', total: { op: 'sum', field: '金額' }, during: { field: '開始', value: '這個月' }, wide: true }, { table: '客戶', list: true }, { table: '支出', list: true, fields: ['金額', '開始'] }])
  expect((await table('支出')).views.find((v) => v.id === line.id)!.config.timeline).toEqual({ end: '完成' })
  await ok('DELETE', '/tables/支出/fields/金額')
  expect(await tiles()).toEqual([{ table: '支出' }, { table: '客戶', list: true }, { table: '支出', list: true, fields: ['開始'] }])
  await ok('DELETE', '/tables/支出')
  expect(await tiles()).toEqual([{ table: '客戶', list: true }])
})

test('帶出來的欄位和對方顯示得一樣', async () => {
  await ok('POST', '/tables/客戶/fields', { name: '折扣', kind: 'number' })
  await ok('PUT', '/tables/客戶/fields/折扣/look', { style: 'percent' })
  await ok('PUT', '/tables/訂單/fields/客戶/lookups', { fields: ['折扣'] })
  expect((await table('訂單')).fields.find((f) => f.lookup)!.look).toEqual({ style: 'percent' })
})

test('數字與日期的寫法', () => {
  expect(numberText('1234567.5')).toBe('1,234,567.5')
  expect(numberText('-1234.5', { prefix: 'NT$', decimals: 0 })).toBe('-NT$1,235')
  expect(numberText('0.07', { style: 'ratio' })).toBe('7%')
  expect(numberText('25', { style: 'percent', decimals: 1 })).toBe('25.0%')
  expect([numberText('12', { unit: '件' }), numberText('12', { unit: 'GB' })]).toEqual(['12件', '12 GB'])
  expect([numberText('3', { style: 'stars' }), numberText('3.67', { style: 'stars' }), numberText('8', { style: 'stars' })]).toEqual(['★★★☆☆', '3.67', '8'])
  expect([dateText('2026-12-28'), dateText('2026-12-28', { style: 'weekday' }), dateText('2026-12-28', { style: 'roc' }), dateText('1900-01-01', { style: 'roc' })])
    .toEqual(['2026/12/28', '2026/12/28（一）', '115/12/28', '1900/01/01'])
})

test('這個月、上個星期這類時間範圍', () => {
  const range = (period: string, today: string, shift = 0) => { const r = periodRange(period, today, shift); return r && `${r.from} ${r.to}` }
  expect(range('2026 年上半年', '2026-12-28')).toBe('2026-01-01 2026-07-01')
  expect(range('2026 年下半年', '2026-12-28')).toBe('2026-07-01 2027-01-01')
  expect(range('2026 年上半年', '2026-12-28', -1)).toBe('2025-07-01 2026-01-01')
  expect(range('這個月', '2026-12-28')).toBe('2026-12-01 2027-01-01')
  expect(range('上個月', '2027-01-31')).toBe('2026-12-01 2027-01-01')
  expect(range('這個月', '2026-03-31', -1)).toBe('2026-02-01 2026-03-01')
  // 星期天算在星期一開始的那一週。
  expect(range('這個星期', '2026-12-27')).toBe('2026-12-21 2026-12-28')
  expect(range('下個星期', '2026-12-28')).toBe('2027-01-04 2027-01-11')
  expect(range('2027 年第 4 季', '2026-02-10')).toBe('2027-10-01 2028-01-01')
  expect(range('2027 年第 1 季', '2026-02-10', -1)).toBe('2026-10-01 2027-01-01')
  expect(range('2027 年第 5 季', '2026-02-10')).toBeNull()
  expect(range('上一季', '2026-02-10')).toBe('2025-10-01 2026-01-01')
  expect(range('去年', '2026-12-28')).toBe('2025-01-01 2026-01-01')
  expect(range('constructor', '2026-12-28')).toBeNull()
})

test('條件和同一筆的另一欄比：篩選與上色相同，欄位改名與刪除都跟著改', async () => {
  await ok('POST', '/tables', { name: '耗材', fields: [{ name: '品項', kind: 'text' }, { name: '剩', kind: 'number' }, { name: '安全', kind: 'number' }, { name: '進貨', kind: 'date' }, { name: '到期', kind: 'date' }] })
  for (const values of [{ 剩: 2, 安全: 10, 進貨: '2026-01-02', 到期: '2026-01-01' }, { 剩: 10, 安全: 10, 進貨: '2026-01-01', 到期: '2026-01-02' }, { 剩: 30, 安全: 4 }, { 剩: 1 }, { 安全: 1 }, {}])
    await ok('POST', '/tables/耗材/rows', { values })
  const { fields } = await table('耗材')
  const query = (filters: Filter[]) => ok<RowPage>('POST', '/tables/耗材/query', { match: 'all', filters, sorts: [], search: '', limit: 100, offset: 0, clock })
  const { rows } = await query([])
  for (const [field, other] of [['剩', '安全'], ['進貨', '到期']] as const) for (const op of ['is', 'isNot', 'gt', 'gte', 'lt', 'lte'] as const) {
    const filter: Filter = { field, op, than: { field: other } }
    expect({ filter, ids: rows.filter((r) => matches(fields.find((f) => f.name === field)!, r, filter, { today: clock.today, email: '' })).map((r) => r.id) })
      .toEqual({ filter, ids: (await query([filter])).rows.map((r) => r.id) })
  }
  expect((await query([{ field: '剩', op: 'lt', than: { field: '安全' } }])).total).toBe(1)
  for (const f of [{ field: '剩', op: 'lt', than: { field: '到期' } }, { field: '剩', op: 'lt', than: { field: '剩' } }, { field: '剩', op: 'empty', than: { field: '安全' } }, { field: '品項', op: 'contains', than: { field: '剩' } }, { field: '剩', op: 'lt', than: { field: '沒有' } }]) {
    expect([f, await refused('POST', '/tables/耗材/query', { match: 'all', filters: [f], sorts: [], search: '', limit: 1, offset: 0, clock })]).toEqual([f, f.than.field === '沒有' ? 404 : 400])
    expect(await refused('PUT', '/tables/耗材/marks', { marks: [{ ...f, color: 1, row: true }] })).toBe(400)
  }
  const filter = { field: '剩', op: 'lt', than: { field: '安全' } }
  await ok('PUT', '/tables/耗材/marks', { marks: [{ ...filter, color: 1, row: true }] })
  const { id } = await ok<{ id: string }>('POST', '/tables/耗材/views', { kind: 'grid', name: '該補的', config: { match: 'all', filters: [filter], sorts: [], hidden: [], remind: true } })
  const saved = async () => { const t = await table('耗材'); return [t.marks.map((m) => m.than?.field), t.views.find((v) => v.id === id)!.config.filters.map((f) => f.than?.field)] }
  expect(await saved()).toEqual([['安全'], ['安全']])
  await ok('PATCH' as 'POST', '/tables/耗材/fields/安全', { name: '最低' })
  expect(await saved()).toEqual([['最低'], ['最低']])
  await app.inject({ method: 'DELETE', url: encodeURI(`${base}/tables/耗材/fields/最低`), headers: { host: 'localhost:3000', cookie } })
  expect(await saved()).toEqual([[], []])
  expect((await table('耗材')).views.find((v) => v.id === id)!.config.remind).toBeUndefined()
})

test('標出找到的字時，不分大小寫、全形半形，符號照原樣找', () => {
  const marked = (text: string, ...terms: string[]) => text.split(findsAny(terms)).filter((_, i) => i % 2)
  expect(marked('Ａ４ 紙與 a4 紙', 'A4', '紙')).toEqual(['Ａ４', '紙', 'a4', '紙'])
  expect(marked('1.5（盒）[x]', '1.5', '(', '[')).toEqual(['1.5', '（', '['])
  expect(marked('105', '1.5')).toEqual([])
})
