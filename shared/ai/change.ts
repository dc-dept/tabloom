import type { CellValue, FieldEdit, FieldKind, KeyPreview } from '../types.ts'

// AI 要改的內容，前後差多少、先看哪一筆。

/** 數字差多少、日期差幾天；算不出來是 null。 */
export function gapOf(kind: FieldKind | undefined, before: CellValue, after: CellValue): number | null {
  if (before === null || after === null || before === '' || after === '') return null
  const [a, b] = kind === 'number' ? [Number(before), Number(after)] : kind === 'date' ? [Date.parse(String(before)) / 86_400_000, Date.parse(String(after)) / 86_400_000] : [NaN, NaN]
  // 0.1 + 0.2 這種誤差不寫出來。
  return Number.isFinite(a) && Number.isFinite(b) ? Number((b - a).toPrecision(12)) : null
}

/**
 * 有疑問的最先，其他依差多少由大到小。單價差 5 元和數量差 5 個不能直接比，
 * 所以先除以同一欄裡差最多的那一筆。回傳原本的第幾筆。
 */
export function byGap(rows: KeyPreview['rows'], kindOf: (field: string) => FieldKind | undefined, asked: (row: KeyPreview['rows'][number]) => boolean): number[] {
  const gap = (e: FieldEdit) => Math.abs(gapOf(kindOf(e.field), e.before, e.after) ?? 0)
  const most = new Map<string, number>()
  for (const e of rows.flatMap((r) => r.edits)) most.set(e.field, Math.max(most.get(e.field) ?? 0, gap(e)))
  const size = rows.map((r) => Math.max(0, ...r.edits.map((e) => (most.get(e.field) ? gap(e) / most.get(e.field)! : 0))))
  return [...rows.keys()].sort((a, b) => Number(asked(rows[b]!)) - Number(asked(rows[a]!)) || size[b]! - size[a]! || a - b)
}
