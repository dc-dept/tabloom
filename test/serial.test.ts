import { expect, test } from 'vitest'
import { codeAt, serialOf } from '../web/src/serial.ts'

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
