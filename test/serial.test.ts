import { expect, test } from 'vitest'
import type { Field } from '../shared/types.ts'
import { codeAt, codeFor, groupedOf, serialOf } from '../web/src/row/serial.ts'

const today = '2026-12-28'
const next = (...values: string[]) => { const s = serialOf(values, today); return s && codeAt(s) }

test('接著上一號編，照原本的寫法補 0', () => {
  expect(next('收-2026-041', '收-2026-040', '收-2026-039')).toBe('收-2026-042')
  expect(next('A9', 'A8', 'A7')).toBe('A10')
  expect(next('115-099', '115-098', '115-097')).toBe('115-100')
  expect(next('PO202612003', 'PO202612002', 'PO202611009')).toBe('PO202612004')
  // 中間刪過幾號、最後一筆不是最大的都沒關係。
  expect(next('REQ-0011', 'REQ-0014', 'REQ-0012', 'REQ-0009')).toBe('REQ-0015')
})

test('到了新的一年或新的月份，從 1 重新編', () => {
  expect(next('收-2025-118', '收-2025-117', '收-2025-116')).toBe('收-2026-001')
  expect(next('114-0118', '114-0117', '114-0116')).toBe('115-0001')
  expect(next('202611-018', '202611-017', '202611-016')).toBe('202612-001')
  expect(next('20250118', '20250117', '20250116')).toBe('20260001')
})

test('看不出規律就不猜：分機、統編、分類代碼、常常重複的', () => {
  expect(next('2101', '2388', '2140', '2275', '2412')).toBeNull()
  expect(next('24531187', '53219944', '70771234')).toBeNull()
  expect(next('A1', 'A2')).toBeNull()
  expect(next('B-1', 'B-1', 'B-1', 'B-2')).toBeNull()
  expect(next('大門', '側門', '後門')).toBeNull()
})

test('每個部門各編各的：各自接著自己的最後一號，看不出來就不分', () => {
  const field = (name: string, kind: Field['kind']) => ({ name, kind }) as Field
  const fields = [field('證號', 'text'), field('姓名', 'text'), field('部門', 'select')]
  const rows = (list: string[][]) => list.map(([證號, 姓名, 部門]) => ({ values: { 證號: 證號!, 姓名: 姓名!, 部門: 部門! } }))
  const list = [['行-02', '甲', '行政部'], ['業-11', '乙', '業務部'], ['行-01', '丙', '行政部'], ['業-10', '丁', '業務部'], ['業-09', '戊', '業務部'], ['研-04', '己', '研發部'], ['行-03', '庚', '行政部'], ['業-12', '辛', '業務部'], ['行-04', '壬', '行政部']]
  const found = groupedOf(rows(list), '證號', fields, today)!
  expect(found.by).toBe('部門')
  expect(['行政部', '業務部', '研發部', '法務部'].map((部門) => { const code = codeFor(found, { 部門 }); return code && codeAt(code) })).toEqual(['行-05', '業-13', '研-05', undefined])
  // 全部一起編的，或同一個部門有好幾種開頭的，不是照部門分。
  expect(groupedOf(rows(list.map(([, n, d], i) => [`A-${i + 1}`, n!, d!])), '證號', fields, today)).toBeNull()
  expect(groupedOf(rows([...list, ['研-13', '癸', '行政部']]), '證號', fields, today)).toBeNull()
})
