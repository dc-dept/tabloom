import { expect, test } from 'vitest'
import { matches, paint } from '../shared/row/look.ts'
import { joinSet, piecesOf, spelled, splitSet } from '../shared/row/sets.ts'
import { comparable, type Field, type FieldKind, type FieldSet, type Row } from '../shared/types.ts'

const field = (name: string, kind: FieldKind, more: Partial<Field> = {}): Field => ({ name, kind, pgType: 'text', primaryKey: false, readonly: false, required: false, ...more })
const mW = { look: { unit: 'mW' } }
const fields = [field('最小', 'number', mW), field('典型', 'number', mW), field('最大', 'number', mW), field('誤差', 'number'), field('值', 'number'),
  field('負責人', 'person', { options: ['wang@example.com'] }), field('日期', 'date'), field('料號', 'text'), field('版本', 'text'), field('狀態', 'select', { options: ['通過', '退回'] }), field('收到', 'checkbox'), field('備註', 'text')]
const set = (...parts: (string | [string, string?, string?])[]): FieldSet => ({ id: 's', name: '', parts: parts.map((p) => (typeof p === 'string' ? { field: p } : { field: p[0], before: p[1], after: p[2] })) })
const pieces = (...parts: Parameters<typeof set>) => piecesOf({ fields }, set(...parts))
const three = pieces('最小', ['典型', ' / '], ['最大', ' / '])
const split = (p: typeof three, text: string) => splitSet(p, text, '2026-12-28')

test('拆開：段數對、每一段都看得懂，而且只有一種拆法才算', () => {
  expect(split(three, '3.6 / 4.2 / 5.3 mW')).toEqual(['3.6', '4.2', '5.3'])
  expect(split(three, '3.6mW/4.2mW/5.3mW')).toEqual(['3.6', '4.2', '5.3'])
  expect(split(three, '3.6／4.2／5.3')).toEqual(['3.6', '4.2', '5.3'])
  expect(split(three, '3.6 / — / 5.3')).toEqual(['3.6', null, '5.3'])
  expect(split(three, '3.6/4.2/')).toEqual(['3.6', '4.2', null])
  expect(split(three, '')).toEqual([null, null, null])
  for (const wrong of ['3.6', '3.6 / 4.2', '3.6 / 4.2 / 5.3 / 6', '3.6 - 4.2 - 5.3', '3.6 / 高 / 5.3']) expect(split(three, wrong)).toBeNull()
  const range = pieces('值', ['誤差', '（±', '）'])
  expect(split(range, '12.5（±0.3）')).toEqual(['12.5', '0.3'])
  expect(split(range, '12.5 (± 0.3)')).toEqual(['12.5', '0.3'])
  expect(split(range, '12.5')).toBeNull()
})

test('拆開：人和日期、料號和版本、勾選和備註', () => {
  const who = pieces('負責人', ['日期', ' / '])
  expect(split(who, '王小明/12/24')).toEqual(['王小明', '2026-12-24'])
  expect(split(who, '王小明 / 2027/1/15')).toEqual(['王小明', '2027-01-15'])
  expect(split(who, '— / 1/15')).toEqual([null, '2027-01-15'])
  expect(split(who, '王小明/2/30')).toBeNull()
  const part = pieces('料號', ['版本', ' / '])
  expect(split(part, 'C-210/V3')).toEqual(['C-210', 'V3'])
  expect(split(part, 'C/210/V3')).toBeNull()
  // 前後有空格的先算，內容裡自己的斜線就不會弄混。
  expect(split(part, 'C/210 / V3')).toEqual(['C/210', 'V3'])
  const state = pieces('狀態', ['備註', ' / '])
  expect(split(state, '退回/缺報告/照片')).toEqual(['退回', '缺報告/照片'])
  expect(split(state, '待補/缺報告')).toEqual(['待補', '缺報告'])
  const check = pieces('收到', '備註')
  expect(split(check, '☑ 12/20 已收到')).toEqual(['true', '12/20 已收到'])
  expect(split(check, '☐等採購回覆')).toEqual(['false', '等採購回覆'])
})

test('寫在一起：單位相同只寫一次，沒填的寫「—」，看不到的連符號都不出現', () => {
  const say = (values: Record<string, string>) => (f: Field) => (values[f.name] ? values[f.name]! + (f.look?.unit ? ` ${f.look.unit}` : '') : '')
  expect(joinSet(three, say({ 最小: '3.6', 典型: '4.2', 最大: '5.3' }))).toBe('3.6 / 4.2 / 5.3 mW')
  expect(joinSet(three, say({ 最小: '3.6' }))).toBe('3.6 / — / —')
  expect(joinSet(three, say({}))).toBe('')
  const less = piecesOf({ fields: fields.filter((f) => f.name !== '最小') }, set('最小', ['典型', ' / '], ['最大', ' / ']))
  expect(joinSet(less, say({ 典型: '4.2', 最大: '5.3' }))).toBe('4.2 / 5.3 mW')
  expect(spelled(three)).toBe('最小 / 典型 / 最大')
})

test('文字和另一欄比是不是一樣；空白也有說法', () => {
  const row = (values: Row['values']): Row => ({ id: '1', values, labels: {} }), eyes = { today: '2026-12-28', email: '' }
  expect(comparable(fields, { field: '版本', op: 'isNot' }).map((f) => f.name)).toEqual(['料號', '狀態', '備註'])
  expect(comparable(fields, { field: '版本', op: 'contains' })).toEqual([])
  const newest = { field: '版本', op: 'isNot' as const, than: { field: '料號' } }
  expect(matches(fields[8]!, row({ 版本: 'V2', 料號: 'V3' }), newest, eyes)).toBe(true)
  expect(matches(fields[8]!, row({ 版本: 'V3', 料號: 'V3' }), newest, eyes)).toBe(false)
  expect(paint(fields, [{ field: '備註', op: 'empty', color: 1, row: false, says: '還沒寫原因' }], row({ 備註: null }), eyes)).toEqual({ cells: { 備註: 1 }, says: { 備註: '還沒寫原因' } })
})
