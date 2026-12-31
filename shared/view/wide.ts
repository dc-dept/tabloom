import { piecesOf, type Piece } from '../row/sets.ts'
import { canBeAxis, canBeColumn, canBeInCell, type Every, type Field, type FieldSet, type Table, type WideConfig } from '../types.ts'

// 寬表：一張長表，自己選誰當列、誰當欄、格子放什麼。存的仍然是一筆一筆，所以同一張長表可以排成好幾種。
// 和 spread.ts 相反：那邊是把本來就橫著排的欄位改存成一筆一筆。

/** 排得出來時是用到的欄位；少了哪一欄（刪掉、或沒有開放給這個人）就是 null。 */
export function wideFields(table: Pick<Table, 'fields'>, wide: WideConfig | undefined) {
  const find = (name: string) => table.fields.find((f) => f.name === name)
  const rows = wide?.rows.map(find) ?? [], column = wide && find(wide.column)
  const cells = (wide?.cells ?? []).flatMap((n) => { const f = find(n); return f && canBeInCell(f) ? [f] : [] })
  if (!rows.length || !column || !cells.length || !rows.every((f) => f && canBeAxis(f)) || !canBeColumn(column)) return null
  return { rows: rows as Field[], column, cells }
}

/** 格子裡的一格：一欄自己一格，或一組寫在同一格。 */
export interface Unit { key: string; set?: FieldSet; pieces: Piece[] }
/** 格子裡由左到右有哪幾格；寫在同一格的照那一組的順序，放在其中第一欄的位置。 */
export function unitsOf(table: Pick<Table, 'fields' | 'sets'>, wide: WideConfig, cells: Field[]): Unit[] {
  const names = cells.map((f) => f.name), units: Unit[] = [], done = new Set<string>()
  const joined = wide.blocks ? [] : (wide.sets ?? []).flatMap((id) => { const set = table.sets.find((s) => s.id === id), pieces = set ? piecesOf(table, set, names) : []; return pieces.length > 1 ? [{ key: `set ${id}`, set, pieces }] : [] })
  for (const of of cells) {
    if (done.has(of.name)) continue
    const unit = joined.find((u) => u.pieces.some((p) => p.field === of.name)) ?? { key: of.name, pieces: [{ field: of.name, of }] }
    units.push(unit)
    unit.pieces.forEach((p) => done.add(p.field))
  }
  return units
}

/** 從前面的連結欄位帶出來的，跟著那一欄走，不必自己填。 */
export const follows = (rows: Field[], f: Field) => !!f.lookup && rows.some((r) => r.name === f.lookup!.link)

/** 空白的格子為什麼不能直接填；可以填就是 null。 */
export function whyNoAdd(table: Table, { rows, column, cells }: NonNullable<ReturnType<typeof wideFields>>): { text: string; /** 還要另外填的欄位。 */ needs?: string[] } | null {
  if (!table.primaryKey) return { text: '這張表只能看，不能新增' }
  if (!table.can.insert) return { text: '你不能新增資料，所以空白的格子不能填' }
  const fixed = [...rows, column].find((f) => f.readonly && !follows(rows, f))
  if (fixed) return { text: `「${fixed.name}」是自動算出來的，所以空白的格子不能直接填` }
  const time = column.kind === 'datetime' ? [column.name] : []
  const needs = [...time, ...table.fields.filter((f) => f.required && !f.readonly && !rows.includes(f) && f !== column && !cells.includes(f)).map((f) => f.name)]
  return needs.length ? { text: `新增一筆還要填${needs.map((n) => `「${n}」`).join('、')}`, needs } : null
}

/** 從 from 到 to 每一段的第一天；太多時是空的。 */
export function everyKey(from: string, to: string, every: Every, most = 400): string[] {
  const keys: string[] = []
  const d = new Date(`${from}T00:00:00Z`)
  for (let i = 0; i < most; i++) {
    const key = d.toISOString().slice(0, 10)
    if (key > to) return keys
    keys.push(key)
    step(d, every)
  }
  return []
}
function step(d: Date, every: Every) {
  if (every === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1)
  else if (every === 'month' || every === 'quarter') d.setUTCMonth(d.getUTCMonth() + (every === 'month' ? 1 : 3))
  else d.setUTCDate(d.getUTCDate() + (every === 'week' ? 7 : 1))
}
/** 下一段的第一天。 */
export function nextKey(key: string, every: Every) {
  const d = new Date(`${key}T00:00:00Z`)
  step(d, every)
  return d.toISOString().slice(0, 10)
}
/** 這一天在哪一段，用那一段的第一天代表；和 PostgreSQL 的 date_trunc 相同，週從星期一開始。 */
export function periodKey(day: string, every: Every) {
  const [y, m] = [day.slice(0, 4), Number(day.slice(5, 7))]
  if (every === 'year') return `${y}-01-01`
  if (every === 'quarter') return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`
  if (every === 'month') return `${day.slice(0, 7)}-01`
  if (every === 'day') return day
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7)
  return d.toISOString().slice(0, 10)
}
/** 一次看的那一段：第一欄與最後一欄。at 是裡面的任何一天。 */
export function windowOf(at: string, span: Every, every: Every) {
  const from = periodKey(at, span), end = new Date(`${nextKey(from, span)}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() - 1)
  return { from: periodKey(from, every), to: periodKey(end.toISOString().slice(0, 10), every) }
}
