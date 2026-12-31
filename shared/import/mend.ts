// 有幾列多一格或少一格時，看內容放回像的欄位，不讓後面每一格都錯位。
import type { Note } from './tidy.ts'
import { readDate, readNumber } from '../row/values.ts'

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

const MONEY = /額|價|費|薪|獎金|預算|成本|營收|收入|支出|合計|總計|小計|元|款|amount|price|cost|total/i

/** 欄位名稱那一列：每一格都有字、沒有數字或日期，下面大多和它一樣長或多一兩格。 */
function headerAt(rows: string[][]) {
  return rows.slice(0, 10).findIndex((r, at) => {
    const n = r.length, below = rows.slice(at + 1).filter((x) => x.some((c) => c.trim()))
    return n > 1 && r.every((c) => c.trim() && c.trim().length < 20 && readNumber(c) === null && !readDate(c.trim())) && new Set(r.map((c) => c.trim())).size === n
      && below.length > 0 && below.filter((x) => x.length >= n - 1 && x.length < n + 3).length > below.length * 0.6
  })
}

/** 「64,000」沒有加引號，比欄位名稱多一格：把「64」「000」接回來。看不出是哪一格時不動，另外說出來。 */
function joinThousands(rows: string[][]): { rows: string[][]; joined: string[]; unclear: string[] } {
  const head = headerAt(rows), names = rows[head] ?? [], width = names.length
  const long = head < 0 ? [] : rows.flatMap((r, at) => (at > head && r.length > width && r.length < width + 3 && r.slice(width - 1).some((c) => c.trim()) ? [at] : []))
  if (!long.length) return { rows, joined: [], unclear: [] }
  /** 所有接得回去的方式；columns 是接起來的是哪幾欄。 */
  const waysOf = (r: string[]) => {
    const found: { cells: string[]; columns: number[] }[] = []
    const walk = (at: number, cells: string[], columns: number[]) => {
      if (cells.length === width) { if (r.slice(at).every((c) => !c.trim())) found.push({ cells, columns }); return }
      if (at >= r.length) return
      // 數字不會寫成 000 或 050，那是前一格的後半段。
      if (!/^0\d\d$/.test(r[at]!.trim()) || !/^\d{1,3}$/.test(r[at - 1]?.trim() ?? '')) walk(at + 1, [...cells, r[at]!], columns)
      if (!/^\s*(NT\$|[$＄])?\s*-?[1-9]\d{0,2}$/i.test(r[at]!)) return
      for (let n = 1; /^\d{3}$/.test(r[at + n]?.trim() ?? ''); n++) walk(at + n + 1, [...cells, r.slice(at, at + n + 1).map((c) => c.trim()).join(',')], [...columns, cells.length])
    }
    walk(0, [], [])
    return found.filter((w) => w.columns.length)
  }
  const ways = new Map(long.map((at) => [at, waysOf(rows[at]!)]))
  // 別列只能是這一欄，或欄位名稱就是錢。
  const known = new Set([...ways.values()].flatMap((w) => (w.length === 1 ? w[0]!.columns : [])))
  const money = new Set(names.flatMap((h, i) => (MONEY.test(h) ? [i] : [])))
  const chosen = new Map([...ways].map(([at, all]) => {
    const pick = [all, all.filter((w) => w.columns.every((c) => money.has(c))), all.filter((w) => w.columns.every((c) => known.has(c)))].find((list) => list.length === 1)
    return [at, pick?.[0] ?? null]
  }))
  // 沒有名稱的最後一欄剛好是三位數，也會像這樣：要有一欄是錢、有「000」，或大多數的列格數是對的。
  const sure = [...chosen.values()].some((w) => w?.columns.some((c) => money.has(c)) || w?.cells.some((c) => /,0\d\d/.test(c))) || long.length * 2 < rows.length - head - 1
  if (!sure) return { rows, joined: [], unclear: long.map((at) => rows[at]!.join(',')) }
  // 接不回來的，交給後面依內容判斷。
  return { rows: rows.map((r, at) => chosen.get(at)?.cells ?? r), joined: long.flatMap((at) => chosen.get(at)?.cells.join('、') ?? []), unclear: long.flatMap((at) => (ways.get(at)!.length > 1 && !chosen.get(at) ? [rows[at]!.join(',')] : [])) }
}

/** 手寫或自己組的 CSV：金額沒有加引號、少寫一個逗號，都會讓後面的格子錯位。 */
export function mendCsv(given: string[][]): { rows: string[][]; told: Note[] } {
  const { rows, joined, unclear } = joinThousands(given)
  const next = mendRows(rows, joined, unclear)
  if (next) return next
  return { rows, told: notesOf(unclear, joined, []) }
}
const notesOf = (unclear: string[], joined: string[], short: string[]): Note[] => [
  ...unclear.length ? [{ text: '這幾列的格數和其他列不一樣，後面的內容可能放錯欄位，請在檔案裡改好再匯入', cells: [...new Set(unclear)] }] : [],
  ...joined.length ? [{ text: '這幾列因為內容裡有逗號而多出一格，已經接回同一格', cells: joined }] : [],
  ...short.length ? [{ text: '這幾列少一格，已經依內容放到比較像的欄位，請對一下', cells: short }] : [],
]

/** 金額「18,000」沒有加引號會多一格，空的格子漏寫逗號會少一格。 */
function mendRows(rows: string[][], joined: string[], unclear: string[]): { rows: string[][]; told: Note[] } | null {
  const lengthOf = (r: string[]) => r.findLastIndex((c) => c.trim() !== '') + 1
  const counts = new Map<number, number>()
  for (const r of rows) { const n = lengthOf(r); if (n > 2) counts.set(n, (counts.get(n) ?? 0) + 1) }
  // 每一列寫了幾個逗號；程式匯出的檔案每一列都一樣，不必看。
  if (new Set(rows.filter((r) => r.length > 1).map((r) => r.length)).size < 2) return null
  const [usual, most] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
  // 最後面的「作廢」大多空著：以欄位名稱那一列為準。
  const head = rows.findIndex((r) => lengthOf(r) >= usual), width = head < 0 ? 0 : lengthOf(rows[head]!)
  if (width < 3 || most < 3 || most * 2 < rows.slice(head).filter((r) => lengthOf(r) > 1).length) return null
  const whole = rows.slice(head + 1).filter((r) => lengthOf(r) === width && r.slice(0, width).every((c) => c.trim())).slice(0, 200)
  if (whole.length < 2) return null
  const columns = Array.from({ length: width }, (_, i) => whole.map((r) => r[i]!.trim()))
  const short: string[] = []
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
  return { rows: fixed, told: notesOf(unclear, joined, short) }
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
