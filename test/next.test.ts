import { expect, test } from 'vitest'
import type { Field, Row, Table } from '../shared/types.ts'
import { fromOriginal, gapOf, gapText, nextDate, plusGap, readGap, repeating } from '../web/src/row/next.ts'

const field = (name: string, kind: Field['kind'] = 'date') => ({ name, kind, readonly: false }) as Field
const row = (values: Row['values']) => ({ id: '1', values, labels: {} }) as unknown as Row
const table = (...fields: Field[]) => ({ fields, can: { update: true }, primaryKey: 'id' }) as unknown as Table

test('往後推幾個月時，月底不會跑到下個月', () => {
  expect(plusGap('2027-01-31', { n: 1, unit: 'month' })).toBe('2027-02-28')
  expect(plusGap('2028-02-29', { n: 12, unit: 'month' })).toBe('2029-02-28')
  expect(plusGap('2026-12-28', { n: 6, unit: 'month' })).toBe('2027-06-28')
  expect(plusGap('2026-12-28', { n: 7, unit: 'day' })).toBe('2027-01-04')
})

test('讀懂各種寫法的間隔，看不懂就不猜', () => {
  const months = (n: number) => ({ n, unit: 'month' })
  for (const [text, gap] of [['每月', months(1)], ['每季', months(3)], ['半年', months(6)], ['每半年', months(6)], ['1 年', months(12)], ['每兩年', months(24)], ['12 個月', months(12)], ['三個月', months(3)], ['每週', { n: 7, unit: 'day' }], ['90 天', { n: 90, unit: 'day' }]] as const) expect(readGap(text), text).toEqual(gap)
  expect(readGap('6', '校驗週期（月）')).toEqual(months(6))
  for (const text of ['6', '視情況', '十二個月', '1.3 個月', '0 天']) expect(readGap(text, '校驗週期'), text).toBeNull()
})

test('找出會重複的日期，已經過去或不能改的不算', () => {
  expect(repeating(table(field('購買日'), field('上次校驗日'), field('下次校驗日')))).toMatchObject({ next: { name: '下次校驗日' }, last: { name: '上次校驗日' } })
  expect(repeating(table(field('合約到期日')))).toMatchObject({ next: { name: '合約到期日' } })
  expect(repeating(table(field('報修日'), field('保固到期日')))).toBeNull()
  expect(repeating(table({ ...field('下次保養日'), readonly: true }))).toBeNull()
  expect(repeating({ ...table(field('下次保養日')), can: { update: false } } as Table)).toBeNull()
})

test('間隔從欄位或前後兩次看出來；續約從原本的日期接下去', () => {
  const plan = { next: field('下次校驗日'), last: field('上次校驗日'), period: field('校驗週期', 'text') }
  expect(gapOf(row({ 下次校驗日: '2027-01-01', 上次校驗日: '2026-01-01', 校驗週期: '每季' }), plan)).toEqual({ n: 3, unit: 'month' })
  expect(gapOf(row({ 下次校驗日: '2026-12-30', 上次校驗日: '2026-07-01', 校驗週期: null }), plan)).toEqual({ n: 6, unit: 'month' })
  expect(gapOf(row({ 下次校驗日: '2026-07-11', 上次校驗日: '2026-07-01', 校驗週期: null }), plan)).toEqual({ n: 10, unit: 'day' })
  expect(gapOf(row({ 下次校驗日: '2026-07-11', 上次校驗日: null, 校驗週期: '再看看' }), plan)).toBeNull()
  expect(fromOriginal(plan)).toBe(false)
  expect(fromOriginal({ next: field('合約到期日') })).toBe(true)
  expect(nextDate('2027-01-15', '2026-12-28', { n: 12, unit: 'month' }, true)).toBe('2028-01-15')
  expect(nextDate(null, '2026-12-28', { n: 12, unit: 'month' }, true)).toBe('2027-12-28')
  expect([gapText({ n: 6, unit: 'month' }), gapText({ n: 14, unit: 'day' }), gapText({ n: 24, unit: 'month' })]).toEqual(['半年', '2 週', '2 年'])
})
