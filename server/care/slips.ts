import type { CellValue, Field, FieldEdit, Row, Suspect } from '../../shared/types.ts'
import type { Span } from '../row/history.ts'

// 從最近的修改看出可能改錯的：內容本身看起來正常，看怎麼改的才知道。
// 和 suspects.ts 一樣寧可漏掉也不要亂報：看起來是平常就會這樣改的，都不說。

export const WINDOW_DAYS = 14
const DAY = 86_400_000
/** 平常有這麼多筆會填，沒填才奇怪。 */
const FILLED = 0.95
/** 同一欄有這麼多筆都改來改去，就是平常的流程（例如借出、歸還）。 */
const USUAL_TUGS = 3
/** 這段時間至少新增這麼多筆，才比得出誰漏填。 */
const FEW_ADDED = 3

type Past = (FieldEdit & { at: string; by: string })[]
type Kind = Extract<Suspect['kind'], 'cleared' | 'zeros' | 'tug' | 'missing'>
export interface Slip { kind: Kind; field: Field; items: { row: Row; past: Past }[] }

/** 剛好差 10 倍、100 倍。兩個都在 100 以內的多半是進度或數量，不算。 */
export function zeros(before: CellValue, after: CellValue): boolean {
  const [a, b] = [Number(before), Number(after)]
  if (before === null || after === null || !(a > 0) || !(b > 0) || Math.max(a, b) <= 100) return false
  const power = Math.log10(b / a), whole = Math.round(power)
  return whole !== 0 && Math.abs(power - whole) < 1e-9
}

/** 兩個人各自堅持不同的內容：至少改了三次，而且每個人每次都改成一樣的。 */
export function tug(edits: { after: CellValue; by: string }[]): boolean {
  if (edits.length < 3) return false
  const says = new Map<string, CellValue>()
  for (const { by, after } of edits) { if (says.has(by) && says.get(by) !== after) return false; says.set(by, after) }
  return new Set(says.values()).size > 1 && edits.every((e, i) => !i || e.after !== edits[i - 1]!.after)
}

export function slips({ n, fields, spans, rows, blank, usual, now }: {
  /** 整張表有幾筆。 */
  n: number; fields: Field[]; spans: Span[]; rows: ReadonlyMap<string, Row>
  /** 這一欄有幾成是空的。 */
  blank: (f: Field) => number
  /** 這一筆的這一欄平常在什麼範圍。 */
  usual: (f: Field, row: Row, value: CellValue) => [string, string] | undefined
  now: number
}): Slip[] {
  const found: Slip[] = []
  const add = (kind: Kind, field: Field, items: Slip['items']) => { if (items.length) found.push({ kind, field, items }) }
  // 剛新增的可能還沒填完。
  const added = spans.filter((s) => s.came?.how === 'added' && now - Date.parse(s.came.at) > DAY && rows.has(s.row))
  for (const f of fields) {
    const cells = spans.flatMap((s) => {
      const row = rows.get(s.row), edits = s.edits.filter((e) => e.field === f.name)
      // 最後的內容和現在不同，就是後來又被別的程式改過，不能照這裡的紀錄說。
      if (!row || !edits.length || (row.values[f.name] ?? null) !== edits.at(-1)!.after) return []
      return [{ row, past: edits.map(({ field, before, after, labels, at, by }) => ({ field, before, after, labels, at, by })) }]
    })
    // 連到的那一筆已經不在或看不到，就改不回去。
    const back = ({ past: [first] }: { past: Past }) => f.kind !== 'link' || String(first!.before) in first!.labels
    const plain = f.kind !== 'checkbox' && f.kind !== 'multi' && f.kind !== 'longtext' && f.kind !== 'image' && f.kind !== 'file'
    if (plain) {
      const cleared = cells.filter((c) => c.past[0]!.before !== null && c.past.at(-1)!.after === null && back(c))
      if (1 - blank(f) + cleared.length / n >= FILLED) add('cleared', f, cleared)
    }
    if (f.kind === 'number') {
      // 原本就在平常的範圍外，改完是把打錯的改對。
      add('zeros', f, cells.filter(({ row, past }) => {
        const before = past[0]!.before, range = zeros(before, past.at(-1)!.after) ? usual(f, row, before) : undefined
        return !!range && Number(before) >= Number(range[0]) * 0.8 && Number(before) <= Number(range[1]) * 1.25
      }))
    }
    const tugs = cells.filter((c) => tug(c.past))
    if (tugs.length < USUAL_TUGS) add('tug', f, tugs)
    // 歸還日、完成日這類本來就是之後才填。
    if (plain && f.kind !== 'date' && f.kind !== 'datetime' && added.length >= FEW_ADDED && n - added.length >= 30) {
      const missing = added.filter((s) => (rows.get(s.row)!.values[f.name] ?? null) === null || rows.get(s.row)!.values[f.name] === '')
      const before = Math.max(0, blank(f) * n - missing.length) / (n - added.length)
      if (missing.length <= added.length / 3 && 1 - before >= FILLED) add('missing', f, missing.map((s) => ({ row: rows.get(s.row)!, past: [] })))
    }
  }
  // 一格只說一次：清空與差幾倍說得比較清楚，排在前面。
  const said = new Set<string>()
  return found.flatMap((s) => {
    const items = s.items.filter(({ row }) => { const cell = JSON.stringify([s.field.name, row.id]); return !said.has(cell) && !!said.add(cell) })
    return items.length ? [{ ...s, items }] : []
  })
}
