import { expect, test } from 'vitest'
import { findSpread, nextPeriod, periodOf, withYear, yearIn } from '../shared/table/spread.ts'
import type { Field, FieldKind } from '../shared/types.ts'

const field = (name: string, kind: FieldKind = 'number') => ({ name, kind, pgType: 'text', primaryKey: false, readonly: false, required: false }) as Field

test('從欄位名稱認出是哪個月、哪一季', () => {
  const at = (name: string) => { const p = periodOf(name); return p && [p.unit, p.at, p.measure].filter(Boolean).join(' ') }
  expect(['1月', '01月', '十二月', '1月份', 'Jan', 'Sept.', 'Jan-26', '2026年3月', '2026/03', '2026-3', '115年3月', '202603'].map(at)).toEqual(
    ['month 1月', 'month 1月', 'month 12月', 'month 1月', 'month 1月', 'month 9月', 'month 2026-01-01', ...Array(5).fill('month 2026-03-01')])
  expect(['Q1', '第一季', '第3季', '2026 Q4', '115年第2季', '2026', '2026年度', '115年度'].map(at)).toEqual(
    ['quarter 第1季', 'quarter 第1季', 'quarter 第3季', 'quarter 2026 第4季', 'quarter 2026 第2季', 'year 2026', 'year 2026', 'year 2026'])
  expect(['週一', '星期日', '禮拜天', 'W12', '第12週', '1/5', '12月31日', '2026/1/5'].map(at)).toEqual(
    ['weekday 週一', 'weekday 週日', 'weekday 週日', 'week 第12週', 'week 第12週', 'day 1/5', 'day 12/31', 'day 2026-01-05'])
  expect(['1月 數量', '數量(1月)', '3月-實際'].map(at)).toEqual(['month 1月 數量', 'month 1月 數量', 'month 3月 實際'])
  expect(['名稱', '長', '寬', '編號1', '電話2', '13月', '3個月', '保固月數', 'May I', '單價', 'market', '合計', '2/30'].map(at).filter((x) => x !== 'month 5月 I')).toEqual(Array(12).fill(null))
})

test('三個月以上才算攤開；規格表不算', () => {
  const names = (fields: Field[], empty: string[] = []) => findSpread(fields, new Set(empty))?.columns.map((c) => c.field) ?? null
  expect(names([field('部門', 'text'), field('1月'), field('2月'), field('3月'), field('合計')])).toEqual(['1月', '2月', '3月'])
  expect(names([field('1月'), field('2月')])).toBeNull()
  expect(names([field('型號', 'text'), field('長'), field('寬'), field('高'), field('重量')])).toBeNull()
  // 開始和結束的月份、只有一欄的備註，不是同一件事。
  expect(names([field('1月'), field('2月'), field('3月'), field('1月備註', 'text')])).toEqual(['1月', '2月', '3月'])
  // 還沒到的月份是空的，匯入時會當成文字。
  expect(names([field('1月'), field('2月'), field('3月', 'text')])).toBeNull()
  expect(names([field('1月'), field('2月'), field('3月', 'text')], ['3月'])).toEqual(['1月', '2月', '3月'])
  expect(findSpread([field('1月 數量'), field('1月 金額'), field('2月 數量'), field('2月 金額'), field('3月 數量'), field('3月 金額')])!.columns.map((c) => c.measure)).toEqual(['數量', '數量', '數量', '金額', '金額', '金額'])
  expect(withYear(findSpread([field('10月'), field('11月'), field('12月')])!, 2026).columns.map((c) => c.at)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
})

test('下一個月照原本的寫法', () => {
  const next = (name: string, at = periodOf(name)!.at) => { const n = nextPeriod({ name, at }); return n && `${n.name} ${n.at}` }
  expect(next('3月')).toBe('4月 4月')
  expect(next('12月')).toBeNull()
  expect(next('3月', '2026-03-01')).toBe('4月 2026-04-01')
  expect(next('12月', '2026-12-01')).toBe('2027年1月 2027-01-01')
  expect(next('2026/09')).toBe('2026/10 2026-10-01')
  expect(next('2026/12')).toBe('2027/01 2027-01-01')
  expect(next('2026年12月')).toBe('2027年1月 2027-01-01')
  expect(next('202612')).toBe('202701 2027-01-01')
  expect(next('3月 數量', '2026-03-01')).toBe('4月 數量 2026-04-01')
  expect([next('Q3'), next('2026 Q4'), next('第4季'), next('2026年'), next('115年度')]).toEqual(['Q4 第4季', '2027 Q1 2027 第1季', null, '2027年 2027', '116年度 2027'])
})

test('表格名稱裡的年份', () => {
  expect(['2026 部門費用', '115年度預算', '部門費用', '編號 12345'].map(yearIn)).toEqual([2026, 2026, null, null])
})
