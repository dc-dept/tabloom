// 一格寫了好幾個值：「93/95」「3.0/3.3/3.6 V」「92（通過）」「王小明/12/24」「✓ 已寄」。
// readPieces 照一組欄位的寫法拆開一格，匯入與貼上共用。
import type { FieldKind } from './types.ts'
import { readDate, readMark, readNumber } from './values.ts'

/** 一段：放在哪一種欄位，前後寫什麼字。before、after 和存起來的那一組欄位相同。 */
export interface Piece { kind: FieldKind; before?: string; after?: string; /** 選項與人員：只認得這些。 */ options?: readonly string[] | null }

/** 可以和別的寫在同一格的類型。 */
export const PIECE_KINDS = ['text', 'number', 'select', 'person', 'date', 'datetime', 'checkbox', 'link'] as const satisfies readonly FieldKind[]

/** 全形的符號與空白當成半形；長度不變，位置才對得回原本的字。 */
const half = (s: string) => s.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s/g, ' ')
const DASHES = /^[-–—―−]+$/
const MONTH_DAY = /^(?:(1[0-2]|0?[1-9])\s*[/.-]\s*(3[01]|[12]\d|0?[1-9])|(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])\s*日?)$/
/** 沒寫年份的「12/24」；2/30 不是日期。 */
export const monthDay = (v: string) => { const m = MONTH_DAY.exec(half(v).trim()); return !!m && readDate(`2024/${m[1] ?? m[3]}/${m[2] ?? m[4]}`) !== null }

/** 這一段照這個類型看不看得懂。 */
function understands({ kind, options }: Piece, v: string) {
  if (kind === 'number') return readNumber(v, true) !== null
  if (kind === 'date' || kind === 'datetime') return monthDay(v) || readDate(v, { sure: true }) !== null
  if (kind === 'checkbox') return !/^[01]$/.test(v) && readMark(v) !== null
  if (kind === 'person') {
    const who = v.toLowerCase()
    return !options || options.some((o) => o.toLowerCase() === who || o.split('@')[0]!.toLowerCase() === who)
  }
  if (kind === 'select') return !options || options.includes(v)
  return true
}

/** 沒有分隔符號時，不能切在一個詞的中間：「vip」不是打勾加「ip」。 */
const inWord = (a: string, b: string) => /[\da-z]/i.test(a) && /[\da-z.]/i.test(b) || /[\u4e00-\u9fff]/.test(a) && /[\u4e00-\u9fff]/.test(b)

/** 太長的是一段話，不是寫在一起的幾個值。 */
const LONGEST = 300

/**
 * 照這一組的寫法拆開一格，回傳每一段的文字；留空的是 null。
 * 內容本身可能有分隔符號，所以試過所有切法，剛好一種讓每段都看得懂才算；其他一律 null，不猜。
 */
export function readPieces(text: string, pieces: readonly Piece[]): (string | null)[] | null {
  if (pieces.length < 2 || text.length > LONGEST) return null
  const all = text.trim(), first = half(pieces[0]!.before ?? '').trim(), last = half(pieces.at(-1)!.after ?? '').trim()
  if (!all) return pieces.map(() => null)
  if (!half(all).startsWith(first) || !half(all).endsWith(last) || all.length < first.length + last.length) return null
  const inside = all.slice(first.length, all.length - last.length), plain = half(inside)
  const gaps = pieces.slice(1).map((p, i) => half((pieces[i]!.after ?? '') + (p.before ?? '')))

  const attempt = (spaced: boolean) => {
    const found = new Map<string, (string | null)[]>()
    const take = (from: number, i: number, done: (string | null)[]) => {
      const piece = pieces[i]!, gap = gaps[i], mark = gap?.trim()
      const read = (to: number) => {
        let v = inside.slice(from, to).trim()
        // 打勾和備註中間隨手寫的符號不留下。
        if (i && !gaps[i - 1]! && pieces[i - 1]!.kind === 'checkbox') v = v.replace(/^[:：,，、/／-]\s*/, '')
        if (!v || DASHES.test(v)) return null
        return understands(piece, v) ? v : undefined
      }
      if (gap === undefined) {
        const v = read(inside.length)
        if (v !== undefined) { const row = [...done, v]; found.set(JSON.stringify(row), row) }
        return
      }
      const go = (at: number, next: number) => { const v = read(at); if (v !== undefined) take(next, i + 1, [...done, v]) }
      if (mark) {
        for (let at = plain.indexOf(mark, from); at >= 0 && found.size < 2; at = plain.indexOf(mark, at + 1)) {
          const end = at + mark.length
          if (spaced && !((at === 0 || plain[at - 1] === ' ') && (end === plain.length || plain[end] === ' '))) continue
          go(at, end)
        }
      } else if (gap) {
        for (const m of plain.slice(from).matchAll(/ +/g)) if (found.size < 2) go(from + m.index, from + m.index + m[0].length)
      } else {
        for (let at = from + 1; at <= plain.length && found.size < 2; at++) if (at === plain.length || !inWord(plain[at - 1]!, plain[at]!)) go(at, at)
      }
    }
    take(0, 0, [])
    return [...found.values()]
  }
  // 寫成「A / B」時，A 裡面沒有空白的斜線不是分隔。
  const spaced = gaps.every((g) => g.trim() && /^ .* $/.test(g)) ? attempt(true) : []
  const ways = spaced.length ? spaced : attempt(false)
  return ways.length === 1 ? ways[0]! : null
}
