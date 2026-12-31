// 一格寫了好幾個值：「93/95」「3.0/3.3/3.6 V」「92（通過）」「王小明/12/24」「✓ 已寄」。
// readPieces 照一組欄位的寫法拆開一格，匯入與貼上共用；其他的是匯入時找出這種欄位，並排成各自的欄位。
import { canGroup, MAX_PARTS, type FieldKind, type FieldSet, type WideConfig } from '../types.ts'
import { isNothing, readDate, readMark, readNumber } from '../row/values.ts'
import { addYears, DATED, isPast, yearIn } from '../row/years.ts'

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

// ---- 匯入時找出這種欄位 ----

export type MarkKey = 'slash' | 'bracket' | 'tick' | 'space' | 'comma' | 'bar' | 'line'
export const MARKS: { key: MarkKey; label: string }[] = [
  { key: 'slash', label: '斜線 /' }, { key: 'bracket', label: '括號（ ）' }, { key: 'tick', label: '打勾的後面' }, { key: 'space', label: '空格' },
  { key: 'comma', label: '頓號 、' }, { key: 'bar', label: '直線 |' }, { key: 'line', label: '減號 -' },
]
const SIGN: Record<Exclude<MarkKey, 'bracket' | 'tick'>, string> = { slash: '/', space: ' ', comma: '、', bar: '|', line: '-' }

export type PartKind = 'text' | 'number' | 'select' | 'date' | 'checkbox'
export interface NewPart extends Piece { kind: PartKind; name: string; unit: string; sample: string }
/** 一份可以拆開的建議。 */
export interface Together {
  /** 哪幾欄是這樣寫的；好幾欄時，欄位名稱改成一欄的內容（寬表攤成一筆一筆）。 */
  columns: number[]
  mark: MarkKey
  parts: NewPart[]
  /** 這一組叫什麼。 */
  group: string
  /** 攤開後，原本的欄位名稱放進叫這個名稱的一欄。 */
  top: string
  /** 「9/12」可能是日期，要先問。 */
  unsure: boolean
}
/** 最多幾段。 */
export const MOST_PIECES = 6

const STATUS = /^(pass(ed)?|fail(ed)?|ok|ng|n\/?t|合格|不合格|通過|未通過|不通過|正常|異常|待測|未測|重測|退回|駁回|核准|同意|不同意|完成|已完成|未完成|進行中|處理中|待確認|待處理|暫停|取消|延後|結案|未結案)$/i
const CODE = /^[A-Za-z]{0,4}-?\d[\w-]*$/, VERSION = /^(v|ver\.?|rev\.?|版)\s*\d+(\.\d+)*$|^[A-Z]\d?版$/i
const NAME = /^[\u4e00-\u9fff]{2,4}$/
/** 斜線後面是單位的一部分：MB/s、公斤/箱。 */
const PER = /^(s|sec|min|h|hr|hour|day|month|year|m[23²³]?|cm[23²³]?|kg|g|l|pcs|unit|秒|分|分鐘|時|小時|天|日|週|月|季|年|人|位|件|個|台|箱|盒|包|組|套|次|坪|趟|張|支|瓶)$/i
const UNIT_TEXT = /^(?:[A-Za-z%°℃℉μΩ²³]{1,6}(?:\/[A-Za-z²³]{1,4})?|°[CF]|元|天|小時|分鐘|秒|公分|公尺|公斤|公克|件|個|台|人)$/
/** 編號、比例與頁碼裡的斜線是內容的一部分。 */
const WHOLE = /編號|代號|料號|型號|單號|字號|文號|統編|車牌|序號|電話|手機|分機|網址|連結|路徑|地址|頁|比例|比率|分數比|尺寸|規格|年月|月份|url|link|path|\bno\.?$/i
const TICK = /^[✓✔√☑✅☐□✗✘✕☒❌✖]|^(?:[vV]|是|否|true|false)(?=$|[\s:：,，/／])/i

const most = <T>(list: T[], test: (v: T) => boolean, share = 0.8) => list.length > 0 && list.filter(test).length >= list.length * share
const different = (list: string[]) => new Set(list).size
const tokens = (v: string, sign: string) => (sign === ' ' ? v.trim().split(/\s+/) : half(v).split(half(sign)).map((_, i, all) => { const from = all.slice(0, i).reduce((n, t) => n + t.length + 1, 0); return v.slice(from, from + all[i]!.length).trim() }))
const isNumber = (v: string) => readNumber(v, true) !== null

/** 名稱裡寫的每一段：「寫入/讀取速度（MB/s）」是寫入、讀取，一組叫速度，單位 MB/s。 */
export function namesIn(title: string, count: number, sign = '/'): { names: string[]; group: string; unit: string } {
  let unit = '', rest = title.trim()
  const inner: string[] = []
  rest = rest.replace(/[(（[【]([^)）\]】]*)[)）\]】]/g, (_, t: string) => { if (UNIT_TEXT.test(t.trim())) unit = t.trim(); else inner.push(t.trim()); return ' ' }).trim()
  const tail = /^(.*?[\u4e00-\u9fff])\s*([A-Za-z%°℃Ω]{1,4})$/.exec(rest)
  if (tail && UNIT_TEXT.test(tail[2]!) && !unit && inner.length) { unit = tail[2]!; rest = tail[1]! }
  for (const text of [...inner, rest]) {
    const list = tokens(text, sign)
    if (list.length !== count || list.some((t) => !t || t.length > 20) || list.every(isNumber)) continue
    let group = text === rest ? '' : rest
    // 「寫入/讀取速度」：速度說的是整組。
    const end = /^(.{1,6}?)(速度|溫度|濕度|電壓|電流|時間|金額|數量|人數|價格|容量|長度|重量|比率|日期|[值率數價])$/.exec(list.at(-1)!)
    if (!group && end && list.slice(0, -1).every((t) => t.length === end[1]!.length && !t.endsWith(end[2]!))) { list[count - 1] = end[1]!; group = end[2]! }
    return { names: list, group, unit }
  }
  return { names: [], group: rest, unit }
}

/** 照這個符號切開時，每一段的前後寫什麼。 */
function wrapped(mark: MarkKey, count: number): { before?: string; after?: string }[] {
  if (mark === 'bracket') return [{}, { before: '（', after: '）' }]
  if (mark === 'tick') return [{}, {}]
  const sign = mark === 'space' ? ' ' : mark === 'comma' ? '、' : ` ${SIGN[mark]} `
  return Array.from({ length: count }, (_, i) => (i ? { before: sign } : {}))
}

/** 每一格照這個符號切成幾段；後面兩段合起來是日期的當成一段。 */
function cutBy(mark: MarkKey, v: string, dated: boolean): string[] {
  if (mark === 'bracket') { const m = /^([^(（[【]+)[(（[【]([^)）\]】]+)[)）\]】]$/.exec(v.trim()); return m ? [m[1]!.trim(), m[2]!.trim()] : [v.trim()] }
  if (mark === 'tick') { const m = TICK.exec(v.trim()); return m ? [m[0], v.trim().slice(m[0].length).replace(/^\s*[:：,，、/／-]?\s*/, '')] : [v.trim()] }
  const list = tokens(v, SIGN[mark])
  if (!dated) return list
  for (const size of [3, 2]) {
    const day = list.slice(-size).join('/')
    if (list.length > size && (size === 2 ? monthDay(day) : /^\d{2,4}\//.test(day) && readDate(day, { sure: true }))) return [...list.slice(0, -size), day]
  }
  return list
}

function kindOf(list: string[], first: boolean): PartKind {
  const filled = list.filter((v) => v && !isNothing(v))
  if (!filled.length) return 'text'
  if (filled.every((v) => !/^[01]$/.test(v) && readMark(v) !== null)) return 'checkbox'
  if (most(filled, isNumber)) return 'number'
  if (most(filled, (v) => monthDay(v) || readDate(v) !== null)) return 'date'
  if (most(filled, (v) => STATUS.test(v)) || first && filled.length >= 6 && different(filled) <= 5 && different(filled) * 3 <= filled.length && filled.every((v) => v.length <= 8 && !/\d/.test(v))) return 'select'
  return 'text'
}

/** 切成段數最多格都一樣的那幾段；切不出兩段以上時是 null。 */
export function partsFor(mark: MarkKey, title: string, cells: string[], about: string[] = []): NewPart[] | null {
  const filled = cells.map((c) => c.trim()).filter((c) => c && !isNothing(c))
  if (!filled.length) return null
  const sign = mark === 'slash' ? '/' : mark === 'bar' ? '|' : mark === 'comma' ? '、' : mark === 'line' ? '-' : ' '
  const try_ = (dated: boolean) => {
    const cut = filled.map((c) => cutBy(mark, c, dated)), sizes = new Map<number, number>()
    for (const c of cut) if (c.length > 1) sizes.set(c.length, (sizes.get(c.length) ?? 0) + 1)
    const [size = 1, count = 0] = [...sizes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? []
    return { size, count, cut: cut.filter((c) => c.length === size) }
  }
  // 「王小明/12/24」先看日期；前面全是數字的是三個數字，不是日期。
  const day = mark === 'slash' ? try_(true) : null, plain = try_(false)
  const asDate = day && day.size > 1 && day.size < plain.size && day.count >= plain.count && !most(day.cut, (c) => c.slice(0, -1).every(isNumber))
  const { size, cut } = asDate ? day : plain
  if (size < 2 || size > MOST_PIECES) return null
  const said = [title, ...about].map((t) => namesIn(t, size, mark === 'bracket' || mark === 'tick' ? '/' : sign)), named = said.find((s) => s.names.length)
  const unit = said.find((s) => s.unit)?.unit ?? ''
  const columns = Array.from({ length: size }, (_, i) => cut.map((c) => c[i]!)), around = wrapped(mark, size)
  const kinds = columns.map((list, i) => kindOf(list, i === 0))
  const used = new Set<string>()
  return columns.map((list, i) => {
    const kind = kinds[i]!, written = [...new Set(list.map((v) => (kind === 'number' ? readNumber(v, true)?.unit ?? '' : '')))].filter(Boolean)
    let name = named?.names[i] ?? guessName(mark, title, columns, kinds, i)
    if (used.has(name)) name = ''
    used.add(name)
    return { ...around[i], kind, name, unit: kind === 'number' ? unit || (written.length === 1 && !/^%$/.test(written[0]!) ? written[0]! : '') : '', sample: list.find((v) => v) ?? '',
      ...(kind === 'select' && { options: [...new Set(list.filter((v) => v && !isNothing(v)))] }) }
  })
}

function guessName(mark: MarkKey, title: string, columns: string[][], kinds: PartKind[], i: number): string {
  const list = columns[i]!.filter(Boolean), kind = kinds[i], bare = /^(欄位 \d+)?$/.test(title.trim()) ? '' : title.trim()
  if (mark === 'tick') return i ? '備註' : bare
  if (kind === 'date') return '日期'
  if (kind === 'select' && most(list, (v) => STATUS.test(v))) return '狀態'
  if (i && kinds[0] === 'select') return /退回|駁回|不|未|fail|ng/i.test(columns[0]!.join()) ? '原因' : '備註'
  if (most(list, (v) => VERSION.test(v))) return '版本'
  if (kind === 'text' && !i && kinds.includes('date') && most(list, (v) => NAME.test(v))) return '負責人'
  if (/血壓/.test(title) && kind === 'number' && columns.length === 2) return i ? '舒張壓' : '收縮壓'
  if (mark === 'bracket' && i) return most(list, (v) => CODE.test(v)) ? (/人|姓名|員|誰|窗口/.test(title) ? '工號' : '編號') : ''
  if (mark === 'bracket') return bare
  return kind === 'text' && !i && most(list, (v) => CODE.test(v)) ? '料號' : ''
}

/** 這一欄是不是把幾個值寫在一格；看起來只是日期、分數、單位、編號或一般的字時是 null。 */
function look(title: string, cells: string[], about: string[]): { mark: MarkKey; parts: NewPart[]; unsure: boolean } | null {
  const filled = cells.map((c) => c.trim()).filter((c) => c && !isNothing(c))
  if (filled.length < 3 || filled.some((c) => /^tabloom:|:\/\//.test(c)) || most(filled, (c) => readNumber(c) !== null || readDate(c) !== null, 0.6)) return null
  if (most(filled, (c) => TICK.test(c)) && most(filled, (c) => cutBy('tick', c, false)[1] !== '', 0.4)) {
    const parts = partsFor('tick', title, cells, about)
    return parts && parts[0]!.kind === 'checkbox' ? { mark: 'tick', parts, unsure: false } : null
  }
  for (const mark of ['slash', 'bar', 'bracket'] as const) {
    const parts = partsFor(mark, title, cells, about)
    if (!parts) continue
    // 切得開的要占大部分；「退回/缺報告」旁邊只寫「通過」的也算。
    const cut = filled.map((c) => cutBy(mark, c, parts.at(-1)!.kind === 'date')), same = cut.filter((c) => c.length === parts.length)
    const alone = cut.filter((c) => c.length === 1 && parts[0]!.kind === 'select' && STATUS.test(c[0]!)).length
    if (same.length < 2 || same.length + alone < filled.length * 0.7 || same.length < filled.length * 0.3) continue
    const columns = parts.map((_, i) => same.map((c) => c[i]!)), kinds = parts.map((p) => p.kind), said = namesIn(title, parts.length, mark === 'bar' ? '|' : '/').names.length > 0
    const headed = said || about.some((t) => namesIn(t, parts.length).names.length)
    if (mark === 'bracket') {
      const inner = columns[1]!
      // 「1,200（含稅）」每格都一樣的是說明；「永昌（股）」也是。
      if (kinds[0] === 'number' && kinds[1] !== 'number' && different(inner) > 1 && inner.every((v) => !UNIT_TEXT.test(v)) || kinds[0] === 'text' && most(inner, (v) => CODE.test(v)) && different(inner) * 2 > inner.length) return { mark, parts, unsure: false }
      continue
    }
    // 最後一段每格都一樣：MB/s、第 3/10 頁、滿分 100。
    if (!headed && different(columns.at(-1)!) === 1) continue
    if (most(columns.at(-1)!, (v) => PER.test(v))) continue
    if (WHOLE.test(title) && !headed) continue
    if (kinds.every((k) => k === 'number')) {
      const values = columns.map((c) => c.map((v) => Number(readNumber(v, true)?.value)))
      // 2026/11、112/05 是年月。
      if (parts.length === 2 && columns[0]!.every((v) => /^((19|20)\d\d|1[0-3]\d)$/.test(v)) && columns[1]!.every((v) => /^(0?[1-9]|1[0-2])$/.test(v))) continue
      // 1/2、3/8、15/16 是分數。
      if (parts.length === 2 && !headed && values[0]!.every((n, i) => n < values[1]![i]! && [2, 4, 8, 16, 32, 64].includes(values[1]![i]!))) continue
      // 001/2026 這種是文號。
      if (columns.some((c) => c.some((v) => /^0\d/.test(v)))) continue
      const days = parts.length === 2 && same.every((c) => monthDay(c.join('/')))
      if (days && DATED.test(title)) continue
      return { mark, parts, unsure: days && !headed }
    }
    // 複選寫成「紅/藍」：兩邊是同一批字。
    if (!headed && kinds.every((k) => k !== 'number' && k !== 'date') && columns[1]!.some((v) => columns[0]!.includes(v))) continue
    const clear = headed || kinds.includes('date') || kinds[0] === 'select' && most(columns[0]!, (v) => STATUS.test(v))
      || most(columns[0]!, (v) => CODE.test(v)) && most(columns.at(-1)!, (v) => VERSION.test(v)) || kinds.at(-1) === 'number' && most(columns[0]!, (v) => NAME.test(v))
    if (clear) return { mark, parts, unsure: false }
  }
  return null
}

const TOPS: [RegExp, string][] = [[/^\d+(\.\d+)?\s*[KMGT]i?B$/i, '容量'], [/^-?\d+(\.\d+)?\s*°?\s*[CF℃]$/, '溫度'], [/月$/, '月份'], [/^(Q[1-4]|第?[一二三四1-4]季)$/i, '季'], [/^(19|20)\d\d年?$/, '年度'], [/^V\d|版/i, '版本'], [/線$/, '產線']]

/** 找出一格寫了好幾個值的欄位。about 是表格上面的標題，常常寫著每一段是什麼。 */
export function findTogether(header: string[], rows: string[][], about: string[] = []): Together[] {
  const seen = header.map((h, i) => look(h, rows.map((r) => r[i] ?? ''), []))
  const shape = (x: { mark: string; parts: NewPart[] }) => `${x.mark}/${x.parts.map((p) => p.kind).join()}`
  const list: Together[] = [], done = new Set<number>()
  // 好幾欄都是同一種寫法、欄名又沒有說是哪幾段：欄名其實也是資料（容量、階段），整張是寬表。
  const loose = header.flatMap((h, i) => { const x = seen[i]; return x && i > 0 && !namesIn(h, x.parts.length).names.length ? [{ i, shape: shape(x) }] : [] })
  const common = loose.map((x) => x.shape).sort((a, b) => loose.filter((x) => x.shape === b).length - loose.filter((x) => x.shape === a).length)[0]
  const wide = loose.filter((x) => x.shape === common).map((x) => x.i)
  if (wide.length >= 2) {
    // 資料少的那幾欄單獨看不出來，夾在中間的一起算。
    const mark = seen[wide[0]!]!.mark, span = header.map((_, i) => i).filter((i) => i >= wide[0]! && !seen[i] && rows.every((r) => { const v = r[i] ?? ''; return !v || isNothing(v) || cutBy(mark, v, true).length > 1 }) && rows.some((r) => r[i]))
    const columns = [...new Set([...wide, ...span])].sort((a, b) => a - b), cells = rows.flatMap((r) => columns.map((i) => r[i] ?? ''))
    const all = look('', cells, about)
    if (all) {
      const names = columns.map((i) => header[i]!), said = about.map((t) => namesIn(t, all.parts.length)).find((s) => s.names.length)
      list.push({ ...all, columns, group: said?.group || '', top: TOPS.find(([test]) => names.every((n) => test.test(n.trim())))?.[1] ?? '' })
      columns.forEach((i) => done.add(i))
    }
  }
  seen.forEach((x, i) => { if (x && !done.has(i)) list.push({ ...x, columns: [i], group: namesIn(header[i]!, x.parts.length).group || header[i]!, top: '' }) })
  return list.sort((a, b) => a.columns[0]! - b.columns[0]!)
}

/** 使用者對一份建議的決定。 */
export interface Choice { /** 要先問的，還沒選時是 null。 */ way: 'split' | 'date' | 'keep' | null; /** 只寫了第一段的也放進去，其他留空白。 */ alone: boolean; /** 不要記住這幾欄是一組。 */ loose?: boolean }
export const ORIGINAL = '原本內容'

/** 只寫了「通過」：第一段認得，後面沒寫。 */
const lone = (v: string, parts: NewPart[]) => parts[0]!.kind === 'select' && (STATUS.test(v.trim()) || !!parts[0]!.options?.includes(v.trim()))

export interface Arranged {
  header: string[]; rows: string[][]
  /** 每一欄是從檔案的第幾欄來的；「原本內容」是 -1。 */
  from: number[]
  /** 數字欄位的單位。 */
  units: (string | undefined)[]
  /** 選好的類型；沒有拆的欄位是 undefined。 */
  kinds: (PartKind | undefined)[]
  /** 每一份建議的結果，照順序：拆不開而留空白的、只寫了第一段的。 */
  left: { odd: string[]; alone: string[]; /** Excel 自己把 9/12 變成了日期。 */ turned: string[]; count: number }[]
}

/** 照決定把那幾欄換成各自的欄位；原本寫的放在最後一欄。 */
export function arrange(header: string[], rows: string[][], list: Together[], choices: Choice[], { about = [], today }: { about?: string[]; today?: Date } = {}): Arranged {
  const left = list.map(() => ({ odd: [] as string[], alone: [] as string[], turned: [] as string[], count: 0 }))
  const active = list.map((t, n) => ({ t, n, way: choices[n]!.way })).filter((x) => x.way === 'split')
  const cut = (n: number, value: string): string[] => {
    const t = list[n]!, v = value.trim(), none = t.parts.map(() => '')
    if (!v) return none
    const read = readPieces(v, t.parts)
    if (read) { left[n]!.count++; return read.map((x) => x ?? '') }
    if (lone(v, t.parts)) { left[n]!.alone.push(v); return choices[n]!.alone ? none.with(0, v) : none }
    left[n]!.odd.push(v)
    if (t.parts.every((p) => p.kind === 'number') && readDate(v)) left[n]!.turned.push(v)
    return none
  }
  const spread = active.find((x) => x.t.columns.length > 1), single = new Map(active.filter((x) => x !== spread).map((x) => [x.t.columns[0]!, x]))
  const names: string[] = [], kinds: (PartKind | undefined)[] = [], units: (string | undefined)[] = [], from: number[] = [], build: ((r: string[], at: number) => string[])[] = [], originals: { name: string; of: (r: string[], at: number) => string }[] = []
  const add = (n: string, k: PartKind | undefined, unit = '', at = -1) => { from.push(at); names.push(n); kinds.push(k); units.push(k === 'number' && unit.trim() || undefined) }
  header.forEach((h, i) => {
    if (spread?.t.columns.includes(i)) {
      if (i !== spread.t.columns[0]) return
      add(spread.t.top.trim(), undefined, '', i)
      build.push((_, at) => [header[at]!])
      spread.t.parts.forEach((p) => add(p.name.trim(), p.kind, p.unit, i))
      build.push((r, at) => cut(spread.n, r[at] ?? ''))
      originals.push({ name: ORIGINAL, of: (r, at) => r[at] ?? '' })
      return
    }
    const one = single.get(i)
    if (!one) { const day = list.some((t, n) => choices[n]!.way === 'date' && t.columns.includes(i)); add(h, day ? 'date' : undefined, '', i); build.push((r) => [r[i] ?? '']); return }
    one.t.parts.forEach((p) => add(p.name.trim(), p.kind, p.unit, i))
    build.push((r) => cut(one.n, r[i] ?? ''))
    originals.push({ name: `${ORIGINAL}（${h}）`, of: (r) => r[i] ?? '' })
  })
  // 只有一欄時不必寫是哪一欄。
  originals.forEach((o) => add(originals.length === 1 ? ORIGINAL : o.name, 'text'))
  const line = (r: string[], at: number) => [...build.flatMap((b) => b(r, at)), ...originals.map((o) => o.of(r, at))]
  const out = !spread ? rows.map((r) => line(r, 0)) : rows.flatMap((r) => {
    const has = spread.t.columns.filter((i) => (r[i] ?? '').trim())
    // 整列都還沒填的也留一筆，左邊的名稱才不會不見。
    return has.length ? has.map((i) => line(r, i)) : [line(r, spread.t.columns[0]!)]
  })
  // 「1/5」補上年份。
  const year = yearIn(about)
  kinds.forEach((k, c) => {
    if (k !== 'date') return
    const cells = out.map((r) => r[c]!), dated = addYears(cells, { today, year, others: [], past: isPast(names[c]!) })
    if (dated) dated.cells.forEach((v, r) => { out[r]![c] = v })
  })
  return { header: names, rows: out, kinds, units, from, left }
}

/** 分開以後，畫面上仍然寫成一格要記的那幾組；name 說某一欄後來叫什麼、是什麼類型，沒有匯入就是 undefined。 */
export function groupsOf(list: Together[], choices: Choice[], field: (name: string) => { name: string; kind: FieldKind } | undefined, id: (n: number) => string): { sets: FieldSet[]; /** 攤平的寬表照原來的樣子畫。 */ wide: (rest: string[]) => WideConfig | null } {
  const sign = (s: string | undefined) => (s && /^[/|]$/.test(s) ? ` ${s} ` : s), used = new Set<string>()
  const kept = list.flatMap((t, n) => {
    if (choices[n]!.way !== 'split' || choices[n]!.loose || t.parts.length > MAX_PARTS) return []
    const parts = t.parts.map(({ name, before, after }) => ({ field: field(name.trim())?.name, before: sign(before), after }))
    // 少匯入一段就不是原來那一格了；一欄也只能在一組裡。
    if (parts.length < 2 || parts.some((p) => !p.field || used.has(p.field))) return []
    parts.forEach((p) => used.add(p.field!))
    return [{ t, set: { id: id(n), name: '', parts: parts.map(({ field, before, after }) => ({ field: field!, ...(before && { before }), ...(after && { after }) })) } }]
  })
  return {
    sets: kept.map((k) => k.set),
    wide: (rest) => {
      const spread = kept.find((k) => k.t.columns.length > 1), column = spread && field(spread.t.top.trim())
      const rows = rest.flatMap((h) => { const f = field(h); return f && canGroup(f.kind) ? [f.name] : [] })
      return spread && column && canGroup(column.kind) && rows.length && rows.length <= 3 ? { rows, column: column.name, cells: spread.set.parts.map((p) => p.field), sets: [spread.set.id] } : null
    },
  }
}

/** 為什麼還不能匯入；可以就是 null。 */
export function whyNot(arranged: Arranged, list: Together[], choices: Choice[]): string | null {
  const active = list.filter((_, n) => choices[n]!.way === 'split')
  if (choices.some((c) => !c.way)) return '先選一種，才能匯入。'
  if (active.some((t) => t.parts.some((p) => !p.name.trim()) || t.columns.length > 1 && !t.top.trim())) return '每一欄都取好名字，才能匯入。'
  const twice = arranged.header.find((h, i) => h && active.some((t) => t.parts.some((p) => p.name.trim() === h) || t.top.trim() === h) && arranged.header.indexOf(h) !== i)
    ?? active.flatMap((t) => [...t.parts.map((p) => p.name.trim()), ...(t.columns.length > 1 ? [t.top.trim()] : [])]).find((n) => arranged.header.filter((h) => h === n).length > 1)
  return twice ? `有兩欄都叫「${twice}」，請改一個。` : null
}
