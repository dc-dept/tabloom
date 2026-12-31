import { normalizeCell } from '../import/csv.ts'
import { monthDay, PIECE_KINDS, readPieces } from '../import/pieces.ts'
import type { Field, FieldKind, FieldSet, SetPart, Table } from '../types.ts'

// 一格多值：好幾個欄位寫在同一格，例如「3.6 / 4.2 / 5.3 mW」。存的仍然是一欄一欄，這裡只管怎麼寫在一起、怎麼拆開。

/** 可以和別的欄位寫在同一格的：一段就看得完，也認得出哪裡到哪裡。 */
export const canBeInSet = (f: Field) => !f.primaryKey && !f.cell && (PIECE_KINDS as readonly FieldKind[]).includes(f.kind)

export interface Piece extends SetPart { of: Field }
/** 這個人看得到、現在也還能寫在一起的那幾欄；看不到的連前後的字都不出現。only 是只要其中幾欄。 */
export function piecesOf(table: Pick<Table, 'fields'>, set: FieldSet, only?: string[]): Piece[] {
  const pieces = set.parts.flatMap((p) => { const of = table.fields.find((f) => f.name === p.field); return of && canBeInSet(of) && (!only || only.includes(p.field)) ? [{ ...p, of }] : [] })
  const first = pieces[0], last = pieces.at(-1)
  // 前面或後面那一欄不見了，中間的「/」就不必寫；成對的括號留著。
  if (first && first.field !== set.parts[0]!.field && !/[（(［[【「<〈]/.test(first.before ?? '')) delete first.before
  if (last && last.field !== set.parts.at(-1)!.field && !/[）)］\]】」>〉]/.test(last.after ?? '')) delete last.after
  return pieces
}

/** 每一段的單位都一樣時，寫在最後一次就好。 */
export function sharedUnit(pieces: Pick<Piece, 'of'>[]) {
  const unit = pieces[0]?.of.look?.unit
  return pieces.length > 1 && unit && pieces.every((p) => p.of.kind === 'number' && p.of.look?.unit === unit) ? unit : ''
}
/** 單位前面要不要空一格，和 numberText 一樣。 */
export const unitText = (unit: string) => (/^[a-z]/i.test(unit) ? ` ${unit}` : unit)
/** 寫在一起時，這一段自己的欄位設定：共同的單位另外寫。 */
export const pieceField = (f: Field, shared: string): Field => (shared ? { ...f, look: { ...f.look, unit: undefined } } : f)

/** 把每一段寫成一格；全部空白就是空白，少了幾段的寫「—」。 */
export function joinSet(pieces: Piece[], say: (f: Field) => string): string {
  const unit = sharedUnit(pieces), said = pieces.map((p) => say(pieceField(p.of, unit)))
  if (said.every((s) => !s)) return ''
  return pieces.map((p, i) => `${i ? p.before ?? '' : (p.before ?? '').trimStart()}${said[i] || '—'}${p.after ?? ''}`).join('') + (unit && said.at(-1) ? unitText(unit) : '')
}
/** 這一組平常怎麼稱呼：有取名用名稱，沒有就照格子裡的樣子把欄名寫在一起。 */
export const setTitle = (set: FieldSet, pieces: Pick<Piece, 'field' | 'before' | 'after'>[]) => set.name.trim() || spelled(pieces)
export const spelled = (pieces: Pick<Piece, 'field' | 'before' | 'after'>[]) => pieces.map((p) => `${p.before ?? ''}${p.field}${p.after ?? ''}`).join('').trim()

// ---- 拆開 ----

/** 沒有寫年份的 12/24：離今天最近的那一個。 */
function nearDay(text: string, today: string) {
  const [month, day] = text.normalize('NFKC').match(/\d+/g)!.map((n) => n.padStart(2, '0')), now = Date.parse(today), year = Number(today.slice(0, 4))
  const days = [year - 1, year, year + 1].map((y) => `${y}-${month}-${day}`).filter((d) => { const t = Date.parse(d); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d })
  return days.toSorted((a, b) => Math.abs(Date.parse(a) - now) - Math.abs(Date.parse(b) - now))[0] ?? text
}

/**
 * 把「3.6 / 4.2 / 5.3 mW」拆回一段一段，照 pieces 的順序；留空的是 null，整格分不清楚就是 null。
 * 選項與人員先照名單認；名單裡沒有的，拆得開就照拆，由儲存那一步說出是哪一個放不進去。
 */
export function splitSet(pieces: Piece[], text: string, today: string): (string | null)[] | null {
  if (/^[-—–－\s]*$/.test(text)) return pieces.map(() => null)
  const parts = pieces.map(({ before, after, of }) => ({ kind: of.kind, before, after, options: of.options }))
  const read = readPieces(text, parts) ?? readPieces(text, parts.map((p) => ({ ...p, options: null })))
  return read && read.map((v, i) => {
    const { kind, look } = pieces[i]!.of
    if (!v || !['number', 'date', 'datetime', 'checkbox'].includes(kind)) return v
    if (kind === 'number') return look?.unit && v.toLowerCase().endsWith(look.unit.toLowerCase()) ? v.slice(0, -look.unit.length).trim() : v
    return kind !== 'checkbox' && monthDay(v) ? nearDay(v, today) : normalizeCell(v, kind)
  })
}
