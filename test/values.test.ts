import { expect, test } from 'vitest'
import { guessKind, normalizeCell, parseCsvLines } from '../shared/import/csv.ts'
import { readDate, readMark, readNumber } from '../shared/row/values.ts'
import { tidyValues } from '../shared/import/tidy.ts'
import { addYears, isPast, yearIn } from '../shared/row/years.ts'

test('日期：民國、中文、英文、星期與上午下午', () => {
  for (const v of ['113/5/1', '113.05.01', '民國113年5月1日', '113年5月1日', '２０２４／５／１', '2024.5.1', '2024年5月1日', '2024/5/1 (三)', '2024/5/1 星期三', 'May 1, 2024', '1-May-2024', '5/1/2024', 'R.O.C. 113.5.1']) expect(readDate(v), v).toBe('2024-05-01')
  for (const v of ['1130501', '20240501', '24/5/1']) { expect(readDate(v), v).toBeNull(); expect(readDate(v, { sure: true }), v).toBe('2024-05-01') }
  expect(readDate('74/7/21', { sure: true })).toBe('1985-07-21')
  expect(readDate('14/05/2024', { dayFirst: true })).toBe('2024-05-14')
  expect(readDate('113/5/1 下午 2:05')).toBe('2024-05-01 14:05')
  expect(readDate('2024/5/1 12:30 AM')).toBe('2024-05-01 00:30')
  expect(readDate('2024/5/1 中午12:00')).toBe('2024-05-01 12:00')
  // 沒有這一天、版本號碼、分數與電話都不是日期。
  for (const v of ['113/2/29x', '2023/2/29', '1.2.3', '3/4', '2024/13/1', '02-1234-5678', '192.168.1.1', '5月']) expect(readDate(v), v).toBeNull()
})

test('數字：貨幣、單位、負數與百分比，不經過浮點數', () => {
  const value = (v: string) => readNumber(v)?.value ?? null
  expect(['NT$1,200', '$ 1,200', '1,200元', '１，２００', '1,200.-', '(1,200)', '△1200', '1,200-', '12.5%', '1.2萬', '0.07%', '12 台'].map(value))
    .toEqual(['1200', '1200', '1200', '1200', '1200', '-1200', '-1200', '-1200', '0.125', '12000', '0.0007', '12'])
  for (const v of ['3樓', '5號', '0912', '1,20', '1-2', '+886 2 1234', 'M3', '約 300', '12 34', '']) expect(value(v), v).toBeNull()
  expect(readNumber('US$30')!.money).not.toBe(readNumber('NT$30')!.money)
})

test('類型：代號、不同幣別、規格與評等不會誤判', () => {
  expect(guessKind(['113/5/1', '2024-05-02', '-'])).toBe('date')
  expect(guessKind(['20240501', '20240502'], '購入日期')).toBe('date')
  expect(guessKind(['20240501', '20240502'], '單號')).toBe('text')
  expect(guessKind(['20240501', '20240502'], '數量')).toBe('number')
  expect(guessKind(['US$30', 'NT$900'])).toBe('text')
  expect(guessKind(['2 台', '3 箱'])).toBe('text')
  expect(guessKind(['○', '×', ''])).toBe('checkbox')
  expect(guessKind(['○', '△', '×'])).toBe('text')
  expect(guessKind(['V', ''])).toBe('checkbox')
  expect(guessKind(['O', 'A', 'AB'], '血型')).toBe('text')
  expect(guessKind(['X', ''])).toBe('text')
  expect(guessKind(['-', '無'])).toBe('text')
  expect([readMark('是'), readMark('☐'), readMark('?')]).toEqual([true, false, null])
  expect(normalizeCell('待確認', 'date')).toBe('待確認')
  expect(normalizeCell('無', 'date')).toBeNull()
  expect(normalizeCell('2026-01-02T09:30:00+08:00', 'datetime')).toBe('2026-01-02T09:30:00+08:00')
})

test('CSV：上面有說明、sep= 與 ="0012"', () => {
  expect(parseCsvLines('庫存, 單位：個;;\n\n料號;數量\n1;2\n3;4')).toEqual([['庫存, 單位：個', '', ''], [''], ['料號', '數量'], ['1', '2'], ['3', '4']])
  expect(parseCsvLines('sep=;\r\na;b\r\n="0012";1')).toEqual([['a', 'b'], ['0012', '1']])
})

test('沒看過的單位，整欄都一樣才拿掉；名稱不動', () => {
  expect(guessKind(['48件/箱', '36件/箱'], '箱入數')).toBe('number')
  expect(normalizeCell('2.1kg/cm²', 'number')).toBe('2.1')
  for (const names of [['1樓飲水機', '2樓飲水機'], ['98無鉛', '95無鉛'], ['111年度', '112年度'], ['1車', '2車'], ['3樓', '4樓'], ['3A', '4A']]) expect(guessKind(names, '項目')).toBe('text')
})

test('沒寫年份的日期：星期幾、標題寫的年份、離今天最近的，依序決定', () => {
  const today = new Date('2026-12-28')
  const years = (cells: string[], year?: number) => addYears(cells, { today, year })
  expect(years(['8/5', '', '12/20'])).toMatchObject({ cells: ['2026/8/5', '', '2026/12/20'], years: [2026], sure: false })
  // 同一份資料裡的日期放在一起看。
  expect(addYears(['3/1', '3/2'], { today, others: ['3/5', '3/6'] })!.years).toEqual(addYears(['3/5', '3/6'], { today, others: ['3/1', '3/2'] })!.years)
  expect(addYears(['3/1'], { today: new Date('2026-06-10') })!.years).toEqual([2026])
  expect(addYears(['12/20'], { today: new Date('2027-02-10') })!.years).toEqual([2026])
  expect(years(['12/30', '1/5'])).toMatchObject({ cells: ['2026/12/30', '2027/1/5'], years: [2026, 2027] })
  // 已經買了的東西不會是明年買的。
  const late = new Date('2026-12-28')
  expect(addYears(['1/5'], { today: late })!.years).toEqual([2027])
  expect(addYears(['11/20', '12/30', '1/5'], { today: late, past: isPast('購入日期') })!.cells).toEqual(['2025/11/20', '2025/12/30', '2026/1/5'])
  expect(['驗收日', '到職日期', '預計購入日', '借出到期日', '會議日期'].map(isPast)).toEqual([true, true, false, false, false])
  expect(years(['9/6(六)', '9月7日（日）'])).toMatchObject({ cells: ['2025/9/6(六)', '2025年9月7日（日）'], sure: true })
  expect(years(['5/4', '5/5'], yearIn(['113 年 5 月班表'])!)!.cells).toEqual(['2024/5/4', '2024/5/5'])
  // 分數、第幾箱、有年份的都不動。
  for (const other of [['3/54', '1/50'], ['1/12', '13/12'], ['2026/3/5'], ['3/5', '待定']]) expect(years(other)).toBeNull()
  expect(yearIn(['115 學年度'])).toBeNull()
  // 名稱不是某一天時不補；生日也不補。
  const tidied = (name: string) => tidyValues({ header: [name], rows: [['3/5'], ['3/6']] }, { today }).rows[0]![0]
  expect([tidied('借出日'), tidied('回覆交期'), tidied('生日'), tidied('進度')]).toEqual(['2026/3/5', '2027/3/5', '3/5', '3/5'])
})

test('英文縮寫的金額、科學記號、英文月份與口語的時間', () => {
  expect([normalizeCell('3.2M', 'number'), normalizeCell('950K', 'number'), normalizeCell('1.2E-02', 'number'), normalizeCell('-1.5E+3', 'number')]).toEqual(['3200000', '950000', '0.012', '-1500'])
  expect([guessKind(['3.2M', '950K'], '預算'), guessKind(['4K', '8K'], '解析度'), guessKind(['1E5', '2E7'], '料號')]).toEqual(['number', 'text', 'text'])
  expect([normalizeCell('3-Dec-26', 'date'), normalizeCell('12-Jan-27', 'date')]).toEqual(['2026-12-03', '2027-01-12'])
  expect([normalizeCell('2026/12/3 九點半', 'datetime'), normalizeCell('2026/12/3 下午3點半', 'datetime')].map((t) => String(t).replace('T', ' ').slice(0, 16))).toEqual(['2026-12-03 09:30', '2026-12-03 15:30'])
})
