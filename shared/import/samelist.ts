// 兩份清單是不是同一份：欄位怎麼對應、用哪一欄認出同一筆，以及哪些一樣、不一樣、只有一邊有。不碰資料庫。
import { guessKind, guessKinds, KEY_NAME } from './csv.ts'
import { matchFields } from './match.ts'
import type { Field, Table } from '../types.ts'

export interface List { header: string[]; rows: string[][] }
export interface Compared {
  /** a 的每一欄對到 b 的哪一欄。 */
  map: (number | null)[]
  /** 用 a 的哪一欄認出同一筆；沒有一欄能用時是 null，只看整筆一不一樣。 */
  key: number | null
  /** 兩邊都有的：a 的第幾筆是 b 的第幾筆，哪幾欄（a 的）不同。 */
  both: { a: number; b: number; differs: number[] }[]
  onlyA: number[]
  onlyB: number[]
  /** 兩邊都有的那幾筆，除了認人的那一欄，有多少比例的格子一樣。 */
  agree: number
}

export const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase()
const numberOf = (s: string) => { const n = s.trim() === '' ? NaN : Number(s.replace(/(?<=\d),(?=\d{3})/g, '')); return Number.isFinite(n) ? n : null }
/** 1,200 和 1200 一樣；空白和 0 不一樣。 */
export function sameCell(a: string, b: string, near = 1e-9) {
  if (a === b || fold(a) === fold(b)) return true
  const [x, y] = [numberOf(a), numberOf(b)]
  return x !== null && y !== null && Math.abs(x - y) <= near * Math.max(1, Math.abs(x), Math.abs(y))
}

/** 只有名稱與內容的清單，當成一張表來對應欄位。 */
export function asTable(name: string, { header, rows }: List): Table {
  const kinds = guessKinds(header, rows.slice(0, 300))
  const fields = header.map((h, i): Field => ({ name: h, kind: kinds[i]!, pgType: 'text', primaryKey: false, required: false, readonly: false }) as Field)
  return { name, fields, labelField: fields.find((f) => f.kind === 'text')?.name ?? null } as unknown as Table
}

/** 這一欄每一筆都有填、都不同。 */
export function isKey(rows: string[][], column: number) {
  const seen = new Set<string>()
  for (const r of rows) { const v = fold(r[column] ?? ''); if (!v || seen.has(v)) return false; seen.add(v) }
  return rows.length > 0
}

export function compareLists(a: List, b: List): Compared {
  const other = asTable('', b), at = new Map(b.header.map((h, i) => [h, i]))
  const columns = (l: List) => l.header.map((_, i) => l.rows.map((r) => r[i] ?? ''))
  const [mine, theirs] = [columns(a), columns(b)]
  const exact = a.header.map((h) => at.get(h) ?? null)
  // 名稱完全一樣的不必猜；猜的只補沒對到的。
  const guess = exact.includes(null) ? matchFields(a.header, mine, { table: other, seen: () => 0, samples: (f) => theirs[at.get(f)!]! }) : []
  const map = exact.map((e, i) => { const g = e ?? (guess[i] ? at.get(guess[i]!)! : null); return e === null && g !== null && exact.includes(g) ? null : g })

  const keys = map.flatMap((to, i) => {
    if (to === null || !isKey(a.rows, i) || !isKey(b.rows, to)) return []
    const known = new Set(theirs[to]!.map(fold)), hits = mine[i]!.filter((v) => known.has(fold(v))).length
    // 日期與數量剛好都不同時也像編號，排在後面。
    const kind = guessKind(mine[i]!, a.header[i])
    return [{ i, hits, rank: KEY_NAME.test(a.header[i]!) ? 0 : kind === 'text' ? 1 : 2 }]
  }).filter((k) => k.rank < 2).toSorted((x, y) => Number(y.hits > 0) - Number(x.hits > 0) || x.rank - y.rank || y.hits - x.hits || x.i - y.i)
  const key = keys[0]?.i ?? null
  const used = map.flatMap((to, i) => (to === null ? [] : [[i, to] as const]))
  const both: Compared['both'] = [], onlyA: number[] = [], taken = new Set<number>()
  const line = (r: string[], cells: number[]) => JSON.stringify(cells.map((c) => { const v = fold(r[c] ?? ''), n = numberOf(v); return n === null ? v : n }))
  const places = new Map<string, number[]>()
  for (const [n, r] of b.rows.entries()) { const k = key === null ? line(r, used.map(([, to]) => to)) : fold(r[map[key]!]!); places.set(k, [...places.get(k) ?? [], n]) }
  for (const [n, r] of a.rows.entries()) {
    const place = places.get(key === null ? line(r, used.map(([i]) => i)) : fold(r[key]!))?.shift()
    if (place === undefined) { onlyA.push(n); continue }
    taken.add(place)
    both.push({ a: n, b: place, differs: key === null ? [] : used.flatMap(([i, to]) => (i === key || sameCell(r[i]!, b.rows[place]![to]!) ? [] : [i])) })
  }
  const cells = both.length * (used.length - 1)
  return { map, key, both, onlyA, onlyB: b.rows.flatMap((_, n) => (taken.has(n) ? [] : [n])), agree: key === null ? Number(both.length > 0) : cells > 0 ? 1 - both.reduce((n, x) => n + x.differs.length, 0) / cells : 0 }
}
