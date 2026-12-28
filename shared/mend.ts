// 有幾列多一格或少一格時，看內容放回像的欄位，不讓後面每一格都錯位。
import type { Note } from './tidy.ts'
import { readDate, readNumber } from './values.ts'

const EMAIL = /^\S+@\S+\.\S+$/
/** 0900-000-201、A-0012。 */
const CODE = /^[A-Z]{0,4}-?\d+(-\d+)+$|^[A-Z]{1,4}-?\d{2,}$|^0\d{5,}$/i

/** 少寫一格的那一行，空的是哪一欄：看每一格像哪一欄的內容。看不出來是 null。 */
export function gapOf(row: string[], columns: string[][], optional: boolean): { gap: number; sure: boolean } | null {
  const amount = (v: string) => { const n = readNumber(v.replace(/^[x×*＊]\s*(?=\d+$)/i, '')); return n && Number(n.value) }
  const looks = columns.map((c) => {
    const numbers = c.map(amount), kind = c.length && numbers.every((n) => n !== null) ? 'number' : c.length && c.every((v) => readDate(v)) ? 'date' : c.length && c.every((v) => EMAIL.test(v)) ? 'email' : c.length && c.every((v) => CODE.test(v)) ? 'code' : 'text'
    const sizes = numbers.map((n) => Math.abs(n ?? 0)).filter(Boolean)
    return { kind, low: Math.min(...sizes) / 5, high: Math.max(...sizes) * 5, comma: c.every((v) => /[,$＄]/.test(v)), plain: !c.some((v) => /[,$＄]/.test(v)), seen: new Set(c) }
  })
  const fits = (v: string, i: number, close: boolean) => {
    const { kind, low, high, comma, plain, seen } = looks[i]!, n = amount(v)
    if (kind === 'number') return n !== null && (!close || Math.abs(n) >= low && Math.abs(n) <= high && !(plain && /[,$＄]/.test(v)) && !(comma && Math.abs(n) > 999 && !/[,$＄]/.test(v)))
    if (kind === 'date') return !!readDate(v)
    if (kind === 'email') return EMAIL.test(v)
    if (kind === 'code') return CODE.test(v) || !close && /\d/.test(v)
    if (EMAIL.test(v)) return !close && !looks.some((l) => l.kind === 'email')
    if (CODE.test(v) && looks.some((l) => l.kind === 'code')) return !close
    // 別的欄位一再出現的「葷」，放在這一欄就不像。
    return !close || seen.has(v) || n === null && !readDate(v) && !looks.some((l) => l !== looks[i] && l.seen.has(v))
  }
  for (const close of [true, false]) {
    const gaps = columns.flatMap((_, g) => (row.every((v, k) => fits(v, k < g ? k : k + 1, close)) ? [g] : []))
    if (gaps.length === 1) return { gap: gaps[0]!, sure: close && gaps[0] === columns.length - 1 }
    // 「小安 雞腿飯」：最後面的備註有的寫、有的沒寫。
    if (gaps.length) return optional && gaps.includes(columns.length - 1) || looks.slice(gaps[0]).every((l) => l.kind === 'text') && gaps.includes(columns.length - 1) ? { gap: columns.length - 1, sure: false } : null
  }
  return null
}

/** 手寫或自己組的 CSV：金額「18,000」沒有加引號會多一格，空的格子漏寫逗號會少一格。 */
export function mendCsv(rows: string[][]): { rows: string[][]; told: Note[] } {
  const lengthOf = (r: string[]) => r.findLastIndex((c) => c.trim() !== '') + 1
  const counts = new Map<number, number>()
  for (const r of rows) { const n = lengthOf(r); if (n > 2) counts.set(n, (counts.get(n) ?? 0) + 1) }
  // 每一列寫了幾個逗號；程式匯出的檔案每一列都一樣，不必看。
  if (new Set(rows.filter((r) => r.length > 1).map((r) => r.length)).size < 2) return { rows, told: [] }
  const [usual, most] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
  // 最後面的「作廢」大多空著：以欄位名稱那一列為準。
  const head = rows.findIndex((r) => lengthOf(r) >= usual), width = head < 0 ? 0 : lengthOf(rows[head]!)
  if (width < 3 || most < 3 || most * 2 < rows.slice(head).filter((r) => lengthOf(r) > 1).length) return { rows, told: [] }
  const whole = rows.slice(head + 1).filter((r) => lengthOf(r) === width && r.slice(0, width).every((c) => c.trim())).slice(0, 200)
  if (whole.length < 2) return { rows, told: [] }
  const columns = Array.from({ length: width }, (_, i) => whole.map((r) => r[i]!.trim()))
  const joined: string[] = [], short: string[] = [], unclear: string[] = []
  const fixed = rows.map((r, at) => {
    const n = lengthOf(r)
    if (at <= head || n < 2 || n === width || /[計總总]$|^(合|小|總)\s*計/.test(r[0]!.trim())) return r
    const cells = r.slice(0, n)
    if (n > width && n - width < 3) {
      // 「18」「000」接回 18,000；「中山路5號」「3樓」接回同一格。
      const ways = Array.from({ length: width }, (_, i) => cells.toSpliced(i, n - width + 1, cells.slice(i, i + n - width + 1).join(',')))
      const good = ways.filter((w, i) => w.every((v, c) => !v.trim() || fits(v.trim(), columns[c]!)) && (amount(w[i]!) === null || /^-?\d{1,3}(,\d{3})+$/.test(w[i]!.trim())))
      // 「中山路5號,3樓」比「李,中山路5號」像：接起來的長度和那一欄差不多。
      const longer = (w: string[]) => { const i = ways.indexOf(w); return w[i]!.length / Math.max(...columns[i]!.map((c) => c.length)) }
      const [one, two] = good.toSorted((a, b) => longer(a) - longer(b))
      if (one && (!two || longer(one) < longer(two) * 0.6)) { joined.push(one.join('、')); return one }
      unclear.push(cells.join(','))
    } else if (n === width - 1 && r.length < width) {
      const found = gapOf(cells.map((c) => c.trim()), columns, false)
      if (found) { if (!found.sure) short.push(cells.join(',')); return cells.toSpliced(found.gap, 0, '') }
      unclear.push(cells.join(','))
    }
    return r
  })
  return { rows: fixed, told: [
    ...unclear.length ? [{ text: '這幾列的格數和其他列不一樣，後面的內容可能放錯欄位，請在檔案裡改好再匯入', cells: unclear }] : [],
    ...joined.length ? [{ text: '這幾列因為內容裡有逗號而多出一格，已經接回同一格', cells: joined }] : [],
    ...short.length ? [{ text: '這幾列少一格，已經依內容放到比較像的欄位，請對一下', cells: short }] : [],
  ] }
}
const amount = (v: string) => { const n = readNumber(v); return n && Number(n.value) }
/** 和這一欄的其他內容是同一種。 */
function fits(v: string, column: string[]) {
  if (column.every((c) => amount(c) !== null)) return amount(v) !== null
  if (column.every((c) => readDate(c))) return !!readDate(v)
  // 0900-000-001：寫法一樣。
  const shape = (s: string) => s.replace(/\d/g, '0').replace(/[a-z]/gi, 'a')
  const shapes = new Set(column.map(shape))
  return shapes.size > 1 || column.length < 3 || shapes.has(shape(v))
}
