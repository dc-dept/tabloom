import { expect, test } from 'vitest'
import { csvLine, fieldNames, guessKind, normalizeCell, parseCsv } from '../shared/csv.ts'

test('解析引號、換行、BOM 與不同的分隔符號', () => {
  expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","第一行\n第二行"\r\n\r\n3,')).toEqual([['a', 'b'], ['x, "y"', '第一行\n第二行'], ['3', '']])
  expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']])
  expect(parseCsv('a\tb\r1\t2')).toEqual([['a', 'b'], ['1', '2']])
  expect(parseCsv('')).toEqual([])
})

test('輸出後再讀入內容不變，公式不會被試算表執行', () => {
  const cells = ['a,b', '"q"', '=1+1', '-cmd', '+886 2 1234', "it's", ' 空白 ']
  const line = csvLine(cells, cells.map(() => true))
  expect(line).toContain("'=1+1")
  expect(line).toContain("'-cmd")
  expect(line).not.toContain("'+886")
  expect(parseCsv(line)[0]!.map((c) => normalizeCell(c, 'text'))).toEqual(cells)
  expect(csvLine(['-5', null], [false, false])).toBe('-5,\r\n')
})

test('判斷欄位類型', () => {
  expect(guessKind(['1,200', '-3.5', ''])).toBe('number')
  expect(guessKind(['0912345678', '0922'])).toBe('text')
  expect(guessKind(['12345678901234567890'])).toBe('text')
  expect(guessKind(['2026/1/2', '2026-12-28'])).toBe('date')
  expect(guessKind(['2026-01-02 09:30'])).toBe('datetime')
  expect(guessKind(['是', '否'])).toBe('checkbox')
  expect(guessKind(['1', 'x'])).toBe('text')
  expect(guessKind(['', ''])).toBe('text')
})

test('欄位名稱不重複，也不會和 id 衝突', () => {
  expect(fieldNames(['id', ' 名稱 ', '名稱', '', '名稱 2'])).toEqual(['id 2', '名稱', '名稱 2', '欄位 4', '名稱 2 2'])
})
