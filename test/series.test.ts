import { expect, test } from 'vitest'
import type { Field, Row, Table } from '../shared/types.ts'
import { after, orderOf, seriesOf } from '../web/src/row/series.ts'

const field = (name: string, kind: Field['kind'], more = {}) => ({ name, kind, readonly: false, primaryKey: false, ...more }) as Field
const table = { primaryKey: 'id', labelField: '值日生', can: { insert: true }, fields: [field('id', 'number', { primaryKey: true, readonly: true }), field('日期', 'date'), field('值日生', 'select'), field('地點', 'text'), field('備註', 'text')] } as Table
const rows = (list: [string, string, string?, string?][]) => list.map(([日期, 值日生, 地點 = '茶水間', 備註 = null as never], i) => ({ id: String(i + 1), values: { 日期, 值日生, 地點, 備註 }, labels: {} }) as unknown as Row)
const weekly = (names: string, from = '2026-09-07') => [...names].map((n, i) => [after(from, { n: 7, unit: 'day' }, i), n] as [string, string])

test('下一次是哪天', () => {
  expect(after('2026-12-31', 'weekday', 1)).toBe('2027-01-01')
  expect(after('2027-01-01', 'weekday', 1)).toBe('2027-01-04')
  // 月底的下個月還是月底，不會越排越前面。
  expect([1, 2, 3].map((n) => after('2027-01-31', { n: 1, unit: 'month' }, n))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30'])
})

test('誰接著誰：對調過幾次也看得出來，換了新順序就用新的', () => {
  expect(orderOf([...'甲乙丙甲乙丙甲'])).toEqual([...'乙丙甲'])
  expect(orderOf([...'甲乙丙丁甲乙丙丁甲丙乙丁'])).toEqual([...'甲乙丙丁'])
  expect(orderOf([...'甲乙丙甲乙丙丁戊己丁戊己'])).toEqual([...'丁戊己'])
  expect(orderOf([...'甲乙丙丁戊己庚辛'])).toBeNull()
  expect(orderOf([...'甲甲乙甲丙丙乙甲乙乙'])).toBeNull()
  expect(orderOf(['甲', '乙', '', '甲', '乙', ''])).toBeNull()
})

test('看得出間隔與輪流才接著排', () => {
  const s = seriesOf(table, rows(weekly('甲乙丙甲乙丙')))!
  expect([s.every, s.last, s.each, s.turns.map((t) => [t.field.name, t.order.join('')]), s.blank.map((f) => f.name)]).toEqual([{ n: 7, unit: 'day' }, '2026-10-12', 1, [['值日生', '甲乙丙'], ['地點', '茶水間']], ['備註']])
  // 同一天早晚兩班。
  const twice = seriesOf(table, rows([...'甲乙丙丁甲乙丙丁甲乙'].map((n, i) => [after('2026-12-28', 'weekday', Math.floor(i / 2)), n, i % 2 ? '晚班' : '早班'])))!
  expect([twice.every, twice.each, twice.turns.map((t) => t.order.join(''))]).toEqual([{ n: 1, unit: 'day' }, 2, ['丙丁甲乙', '早班晚班']])
  expect(seriesOf(table, rows([['2026-01-05', '甲'], ['2026-01-09', '乙'], ['2026-03-01', '甲'], ['2026-03-02', '乙'], ['2026-04-02', '甲']]))).toBeNull()
  // 每月最後一天：最後一次是小月的 30 日，接下來仍然是 31 日。
  const ends = seriesOf(table, rows([['2026-08-31', '甲'], ['2026-09-30', '乙'], ['2026-10-31', '甲'], ['2026-11-30', '乙']]))!
  expect([1, 2, 3, 4].map((n) => after(ends.last, ends.every, n))).toEqual(['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31'])
  const from30 = seriesOf(table, rows([['2026-09-30', '甲'], ['2026-10-31', '乙'], ['2026-11-30', '甲'], ['2026-12-31', '乙']]))!
  expect(after(from30.last, from30.every, 1)).toBe('2027-01-31')
  // 每週都是同一個人，沒有輪流。
  expect(seriesOf(table, rows(weekly('甲甲甲甲甲')))).toBeNull()
})
