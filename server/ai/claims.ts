// 找出一段草稿裡的每個數字與日期，並拿一個寫法和真正的值比。只看文字，不碰資料庫。

export interface Token {
  start: number
  end: number
  kind: 'number' | 'date'
  text: string
  /** 數字：真正的值是 int × 10^exp，precision 是寫到哪一位。日期沒有寫的部分是 undefined。 */
  int: bigint
  exp: number
  percent: boolean
  /** 用了「萬」這種單位。 */
  scaled: boolean
  date?: { y?: number; m?: number; d?: number; time?: string }
}

/** 全形數字、逗號與百分比都換成半形再找。 */
export const plainText = (text: string) => text.replace(/(\d)，(?=\d)(?!\d{3}(?!\d))/g, '$1, ').normalize('NFKC').replace(/−/g, '-')

const HAN: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const TENS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
export function hanNumber(text: string) {
  if (/^[零〇一二三四五六七八九]{2,}$/.test(text)) return Number([...text].map((c) => HAN[c]).join(''))
  let all = 0, part = 0, digit = 0
  for (const c of text) {
    if (c in HAN) digit = HAN[c]!
    else if (c in TENS) { part += (digit || 1) * TENS[c]!; digit = 0 } else { all = (all + part + digit) * (c === '億' ? 1e8 : 1e4); part = 0; digit = 0 }
  }
  return all + part + digit
}

const MEASURE = '個月|小時|分鐘|公斤|公里|公尺|[筆台臺件個位人張次天日組項家間份套元塊種年週月倍支顆片箱隻名本處批輛區棟層包盒桶瓶條頁萬億]'
const SCALE: Record<string, number> = { 千: 3, 萬: 4, 百萬: 6, 千萬: 7, 億: 8 }
const DATES: [RegExp, (g: string[]) => Token['date']][] = [
  [/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)\s*日?(?:[T ]*(\d{1,2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/g, ([y, m, d, time]) => ({ y: Number(y), m: Number(m), d: Number(d), ...(time && { time: time.padStart(5, '0') }) })],
  [/民國\s*(\d{2,3})\s*年(?:\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?)?/g, ([y, m, d]) => ({ y: Number(y) + 1911, ...(m && { m: Number(m) }), ...(d && { d: Number(d) }) })],
  [/(\d{4})\s*年\s*(\d{1,2})\s*月/g, ([y, m]) => ({ y: Number(y), m: Number(m) })],
  [/(?<![\d-])((?:19|20)\d{2})[-/](0[1-9]|1[0-2])(?![\d-])/g, ([y, m]) => ({ y: Number(y), m: Number(m) })],
  [/(\d{4})\s*年/g, ([y]) => ({ y: Number(y) })],
  [/(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日號]/g, ([m, d]) => ({ m: Number(m), d: Number(d) })],
  [/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])/g, ([m, d]) => ({ m: Number(m), d: Number(d) })],
  [/(?<!\d)(\d{1,2})\s*月/g, ([m]) => ({ m: Number(m) })],
  [/(?<!\d)(\d{1,2}:\d{2})(?!\d)/g, ([time]) => ({ time: time!.padStart(5, '0') })],
]

/** 把已經找到的換成空白，位置不變。 */
const blank = (text: string, from: number, to: number) => text.slice(0, from) + ' '.repeat(to - from) + text.slice(to)

export function tokensIn(text: string): Token[] {
  const found: Token[] = []
  let rest = text
  const take = (start: number, end: number, t: Omit<Token, 'start' | 'end' | 'text'>) => { found.push({ start, end, text: text.slice(start, end).trim(), ...t }); rest = blank(rest, start, end) }
  const none = { int: 0n, exp: 0, percent: false, scaled: false }
  // 網址裡的編號不是在說數字。
  for (const m of [...rest.matchAll(/https?:\/\/[!-'*-~]+/g)]) rest = blank(rest, m.index, m.index + m[0].length)
  // 「EQ-005」「CT-011」這種編號裡的數字也不是；編號對不對，可以整個當成文字核對。
  for (const m of [...rest.matchAll(/(?<![A-Za-z0-9])[A-Za-z]{1,10}[-_]?\d+(?:[-_]\d+)*(?![\d.,]*\d|\s*%)/g)]) rest = blank(rest, m.index, m.index + m[0].length)
  // 「零件」的零不是 0。
  for (const m of [...rest.matchAll(/一?零(?=件|組件|配件)/g)]) rest = blank(rest, m.index, m.index + m[0].length)
  // 「1. 2. 3.」的編號；要從 1 開始一路接下去才算，免得把內容當成編號。
  let next = 1
  for (const m of [...rest.matchAll(/^([ \t>*#-]*)(\d{1,2})([.)、])(?=\s|\D)/gm)]) {
    const n = Number(m[2])
    if (n !== next && n !== 1) continue
    next = n + 1
    rest = blank(rest, m.index, m.index + m[0].length)
  }
  for (const [pattern, read] of DATES) for (const m of [...rest.matchAll(pattern)]) take(m.index, m.index + m[0].trimEnd().length, { ...none, kind: 'date', date: read(m.slice(1)) })
  for (const m of [...rest.matchAll(/(?:(?<![\p{L}\p{N}])-)?\d[\d,]*(?:\.\d+)?(?:\s*(%|百萬|千萬|[千萬億]))?/gu)]) {
    const digits = /^-?[\d,]*(?:\.\d+)?/.exec(m[0])![0].replace(/,/g, '').replace(/,$/, ''), [int = '', frac = ''] = digits.split('.')
    const end = m.index + m[0].replace(/,+$/, '').length
    take(m.index, end, { kind: 'number', int: BigInt(int + frac), exp: (SCALE[m[1] ?? ''] ?? 0) - frac.length, percent: m[1] === '%', scaled: (m[1] ?? '') in SCALE })
  }
  const han = (start: number, end: number, value: number, percent = false) => take(start, end, { kind: 'number', int: BigInt(Math.round(value)), exp: 0, percent, scaled: false })
  for (const m of [...rest.matchAll(/百分之([零〇一二兩三四五六七八九十百]+)/g)]) han(m.index, m.index + m[0].length, hanNumber(m[1]!), true)
  // 「一筆」常常不是在說數量，前面有「只有」「共」這種字才算。
  for (const m of [...rest.matchAll(new RegExp(`(?<![第零〇一二兩三四五六七八九十百千萬億])([零〇一二兩三四五六七八九十百千萬億]+)(?=\\s*(?:${MEASURE}))`, 'g'))]) {
    if (/^[萬億千百十]$/.test(m[1]!) || (m[1] === '一' && !/(只有|只剩|僅有?|共|總計|合計|剩下?)\s*$/.test(rest.slice(0, m.index)))) continue
    han(m.index, m.index + m[1]!.length, hanNumber(m[1]!))
  }
  return found.sort((a, b) => a.start - b.start)
}

/** 十進位的數字，不用浮點數。 */
export function decimal(value: string | number): { int: bigint; exp: number } | null {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 }) : '') : value
  const [, int, frac = ''] = /^(-?\d+)(?:\.(\d+))?$/.exec(text.trim()) ?? []
  return int === undefined ? null : { int: BigInt(int + frac), exp: -frac.length }
}
const at = (n: { int: bigint; exp: number }, exp: number) => n.int * 10n ** BigInt(n.exp - exp)
const abs = (n: bigint) => (n < 0n ? -n : n)

/**
 * 寫出來的數字和真正的值一不一樣。四捨五入到寫出來的那一位也算，但不能差超過 5%：把 14,900 說成「1 萬」就太遠了。
 */
export function matches(token: Pick<Token, 'int' | 'exp'>, actual: { int: bigint; exp: number }): 'exact' | 'rounded' | null {
  const base = Math.min(token.exp, actual.exp), said = at(token, base), real = at(actual, base)
  if (said === real) return 'exact'
  const off = abs(said - real), unit = 10n ** BigInt(token.exp - base)
  return off * 2n <= unit && off * 20n <= abs(real) ? 'rounded' : null
}
export const shift = (n: { int: bigint; exp: number }, by: number) => ({ int: n.int, exp: n.exp + by })

/** 日期裡寫出來的每一部分，都和那一天一樣。 */
export function sameDate({ date }: Token, value: string) {
  const [, y, m, d, time] = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d:\d\d))?/.exec(value) ?? []
  if (!date || !y) return false
  return (date.y === undefined || date.y === Number(y)) && (date.m === undefined || date.m === Number(m)) && (date.d === undefined || date.d === Number(d)) && (date.time === undefined || date.time === time)
}

/** 這段文字出現在哪些地方；「12」不算出現在「112」或「12.5」裡。 */
export function placesOf(answer: string, text: string) {
  const places: number[] = []
  for (let i = answer.indexOf(text); text && i >= 0; i = answer.indexOf(text, i + 1)) {
    const before = answer.slice(0, i), after = answer.slice(i + text.length)
    if (/^\d/.test(text) && /\d[.,]?$/.test(before)) continue
    if (/\d$/.test(text) && /^[.,]?\d/.test(after)) continue
    places.push(i)
  }
  return places
}
