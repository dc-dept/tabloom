import { expect, test } from 'vitest'
import { normalizeCell } from '../shared/import/csv.ts'
import { addZeros, unlike } from '../shared/row/identity.ts'
import { fillIn, planRow, similarFinder } from '../shared/import/match.ts'
import { tableTitle, tidyValues } from '../shared/import/tidy.ts'
import type { CompareRow, Field } from '../shared/types.ts'

const field = (name: string, kind = 'text') => ({ name, kind }) as Field
const check = (names: string[], key: string, label: string, old: (string | null)[], now: (string | null)[]) =>
  unlike(names.map((n) => field(n)), [key], label, (f) => old[names.indexOf(f)], (i) => now[i])

test('同名但其他都不同，可能是另一個人；只改一項是更新', () => {
  const people = ['姓名', '手機', 'Email', '部門']
  const ming = ['王小明', '0912-345-678', 'ming@example.com', '總務']
  expect(check(people, '姓名', '姓名', ming, ['王小明', '0933 111 222', 'wang@example.com', '人資'])).toEqual(['手機', 'Email'])
  expect(check(people, '姓名', '姓名', ming, ['王小明', '0933111222', 'MING@example.com', '人資'])).toEqual([])
  expect(check(people, '姓名', '姓名', ming, ['王小明', '+886 912 345 678', 'wang@example.com', ''])).toEqual([])
  expect(check(people, '姓名', '姓名', ming, ['王小明', '0933111222', '', '人資'])).toEqual([])
  expect(check(['姓名', '生日'], '姓名', '姓名', ['王小明', '1990-01-05'], ['王小明', '1985-03-02'])).toEqual(['生日'])
  expect(check(['姓名', '生日', '手機', 'Email'], '姓名', '姓名', ['王小明', '1990-01-05', '0912345678', 'a@x.tw'], ['王小明', '1990-01-05', '0933111222', 'b@x.tw'])).toEqual([])
})

test('店家搬家、換窗口，或英文名字對調，還是同一筆', () => {
  expect(check(['客戶', '電話', '地址'], '客戶', '客戶', ['晨光', '02-2555-0101', '台北市中正路1號'], ['晨光', '02-2777-0101', '新北市民生路9號'])).toEqual([])
  expect(check(['名稱', '手機', 'Email'], '名稱', '名稱', ['王小明', '0911', 'a@x.tw'], ['王小明', '0922', 'b@x.tw'])).toEqual(['手機', 'Email'])
  expect(check(['Email', '姓名'], 'Email', '姓名', ['a@x.tw', 'Amy Wang'], ['a@x.tw', 'Wang, Amy'])).toEqual([])
  expect(check(['Email', '姓名'], 'Email', '姓名', ['a@x.tw', 'Amy Wang'], ['a@x.tw', 'Kevin Lin'])).toEqual(['姓名'])
})

test('編號一樣、名稱連一個字都不同，先問', () => {
  const things = ['編號', '名稱', '電話']
  expect(check(things, '編號', '名稱', ['001', '王小明', '1'], ['001', '李大華', '2'])).toEqual(['名稱'])
  expect(check(things, '編號', '名稱', ['001', '王小明', '1'], ['001', '王曉明', '2'])).toEqual([])
  expect(check(things, '編號', '名稱', ['001', '王小明', '1'], ['001', 'Ming Wang', '2'])).toEqual([])
  expect(check(things, '編號', '名稱', ['001', '王小明', '1'], ['001', '', '2'])).toEqual([])
})

test('要先問的那一筆，選了才會更新', () => {
  const fields = [field('編號'), field('名稱')]
  const row = (name: string): CompareRow => ({ values: ['001', name], bad: [], fresh: [], exact: true, repeats: null, matches: [{ id: '7', values: { 編號: '001', 名稱: '王小明' }, labels: {} }] })
  const plan = (name: string, choice?: Parameters<typeof planRow>[3]) => planRow(row(name), fields, ['編號'], choice, () => false, '名稱')
  expect(plan('李大華')).toMatchObject({ state: 'ask', target: null, unlike: ['名稱'] })
  expect(plan('李大華', { update: '7' })).toMatchObject({ state: 'update', changes: [1] })
  expect(plan('王大明')).toMatchObject({ state: 'update', changes: [1] })
})

test('Excel 去掉的 0 照表裡的長度補回來', () => {
  const old = ['00123', '00456', '10789']
  expect(addZeros(['123', '10789', ''], old)).toEqual({ cells: ['00123', '10789', ''], count: 1, example: ['123', '00123'] })
  // 沒有少、長短本來就不同、混著別的編號，都不動。
  expect(addZeros(['00123'], old)).toBeNull()
  expect(addZeros(['123'], ['123', '4567', '012'])).toBeNull()
  expect(addZeros(['123', 'A12'], old)).toBeNull()
  expect(addZeros(['123', '123456'], old)).toBeNull()
  expect(addZeros(['123'], ['12345', '45678', '78901'])).toBeNull()
  const { rows, notes } = fillIn([['123', '5']], [{ name: '工號', kind: 'text', old }, { name: '數量', kind: 'number', old }])
  expect(rows).toEqual([['00123', '5']])
  expect(notes[0]!.text).toContain('「工號」有 1 格少了前面的 0')
  expect(similarFinder([{ text: 'A-001', item: 1 }])('A1')).toEqual([1])
})

test('放進數字欄位時，不會存進去的單位要說；「1.2千」是 1200', () => {
  const { rows, notes } = fillIn([['3箱', 'NT$1,200'], ['2 打', '1.2千'], ['5', 'US$3']], [{ name: '數量', kind: 'number' }, { name: '單價', kind: 'number' }])
  expect(rows[0]).toEqual(['3箱', 'NT$1,200'])
  expect(notes.map((n) => n.text)).toEqual(['「數量」只放數字，單位「箱」（1 格）、「打」（1 格）不會存進去。單位不只一種，請看看能不能直接比較。', '「單價」只放數字，單位「US$」（1 格）不會存進去。'])
  expect(fillIn([['3箱']], [{ name: '數量（箱）', kind: 'number' }]).notes).toEqual([])
  expect(['1.2千', '5百', '12百萬', '8成', '30多'].map((v) => normalizeCell(v, 'number'))).toEqual(['1200', '500', '12000000', '8成', '30多'])
})

test('時間放進日期欄位、星期和日期對不上時要說', () => {
  const { notes } = fillIn([['2026/3/5 14:30'], ['2026/3/5（四）'], ['2026/3/5（五）']], [{ name: '日期', kind: 'date' }])
  expect(notes.map((n) => [n.text, n.cells])).toEqual([['「日期」只放日期，有 1 格的時間不會存進去，例如「2026/3/5 14:30」。', undefined], ['「日期」有 1 格的星期和日期對不上，可能是日期打錯，存進去的是日期', ['2026/3/5（五）']]])
  expect(fillIn([['2026/3/5 14:30'], ['2026/3/6 00:00']], [{ name: '時間', kind: 'datetime' }]).notes).toEqual([])
})

test('型號、張數不當成負數或日期；猜的要說', () => {
  expect(['6204-ZZ', '1688-', '(1,200)'].map((v) => normalizeCell(v, 'number'))).toEqual(['6204-ZZ', '-1688', '-1200'])
  expect(['1-4/4', '115/3-5', '2026/3/5 晚上12:00'].map((v) => normalizeCell(v, 'date'))).toEqual(['1-4/4', '115/3-5', '2026/3/5 晚上12:00'])
  expect(fillIn([['（2）', '46085']], [{ name: '數量', kind: 'number' }, { name: '日期', kind: 'date' }]).notes.map((n) => n.text)).toEqual([
    '「數量」有 1 格的數字寫在括號裡，當成負數，例如「（2）」是 -2。', '「日期」有 1 格只有數字，當成 Excel 存的日期，例如「46085」是 2026-03-04。'])
})

test('直接貼在日期欄位上，日和月也要整欄一起看', () => {
  const { rows, notes } = fillIn([['04/03/2026'], ['13/03/2026'], ['']], [{ name: '日期', kind: 'date' }])
  expect(rows).toEqual([['2026-03-04'], ['2026-03-13'], ['']])
  expect(notes[0]!.text).toContain('日在前面')
  expect(fillIn([['04/03/2026']], [{ name: '日期', kind: 'date' }]).notes[0]!.text).toContain('請確認一下')
  const mixed = fillIn([['13/03/2026'], ['03/14/2026'], ['05/06/2026']], [{ name: '日期', kind: 'date' }])
  expect(mixed.rows).toEqual([['2026-03-13'], ['2026-03-14'], ['2026-05-06']])
  expect(mixed.notes).toMatchObject([{ cells: ['05/06/2026 讀成 2026-05-06'] }])
  // 混著一格日期序號或還沒定的，其他的還是要一起看。
  for (const odd of ['45000', '待確認', '3/5']) expect(fillIn([['05/06/2026'], ['13/03/2026'], [odd]], [{ name: '日期', kind: 'date' }]).rows.slice(0, 2)).toEqual([['2026-06-05'], ['2026-03-13']])
  expect(tidyValues({ header: ['日期'], rows: [['05/06/2026'], ['13/03/2026'], ['45000']] }).rows).toEqual([['2026-06-05'], ['2026-03-13'], ['45000']])
  expect(normalizeCell('46022.5', 'datetime')).toBe('2025-12-31 12:00')
  expect(fillIn([['04/03/2026']], [{ name: '備註', kind: 'text' }])).toEqual({ rows: [['04/03/2026']], notes: [] })
})

test('每月一份的檔名，拿掉月份當成表格名稱；分不清楚的照原樣', () => {
  expect(['2026年10月 庫存表 (1)', '庫存表_202610', '115年10月份值班表', '料件庫存（10月）'].map(tableTitle)).toEqual(['庫存表', '庫存表', '值班表', '料件庫存'])
  for (const name of ['2026年度預算', '2026年10月', '1月', 'A2026101', 'SN202610001', 'M10 螺絲']) expect(tableTitle(name)).toBe(name)
})
