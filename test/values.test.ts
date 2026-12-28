import { expect, test } from 'vitest'
import { guessKind, normalizeCell, parseCsvLines } from '../shared/csv.ts'
import { readDate, readMark, readNumber } from '../shared/values.ts'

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
