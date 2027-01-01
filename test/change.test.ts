import { expect, test } from 'vitest'
import { byGap, gapOf } from '../shared/ai/change.ts'
import type { FieldKind, KeyPreview } from '../shared/types.ts'

test('差多少：數字相減、日期算天數；有一邊空白或不是這兩種就不算', () => {
  expect([gapOf('number', '800000', '1000000'), gapOf('number', '0.1', '0.3'), gapOf('date', '2026-02-27', '2026-03-01'), gapOf('number', null, '3'), gapOf('text', '1', '2')]).toEqual([200000, 0.2, 2, null, null])
})

test('有疑問的最先，其他差最多的在上面；不同欄位先和同一欄差最多的比', () => {
  const kinds: Record<string, FieldKind> = { 單價: 'number', 數量: 'number', 備註: 'text' }
  const row = (field: string, before: string, after: string, doubt?: string): KeyPreview['rows'][number] => ({ name: null, stale: false, ...(doubt && { doubt }), edits: [{ field, before, after, labels: {} }] })
  const rows = [row('備註', 'a', 'b'), row('單價', '100', '200'), row('單價', '100', '9100'), row('數量', '1', '5'), row('備註', 'a', 'c', '不確定')]
  expect(byGap(rows, (f) => kinds[f], (r) => !!r.doubt)).toEqual([4, 2, 3, 1, 0])
})
