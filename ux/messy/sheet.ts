// 把整理好的清單弄亂：一份雜亂的工作表，以及各種常見的弄亂方式。
import type { Clean } from './data.ts'

/** 文字，或有格式的數字；fill 是塗了底色，strike 是劃掉，link 是超連結，note 是附註。 */
export interface Rich { v: string | number; format?: string; fill?: string; strike?: boolean; link?: string; note?: string; formula?: string }
export type Cell = string | number | null | Rich
export interface Sheet {
  name: string; rows: Cell[][]; merges: string[]; hidden?: boolean
  hiddenRows: number[]; hiddenColumns: number[]; images: number
  /** 這些內容不在標準答案裡，所以讀進去、或告訴使用者，二選一。 */
  extras: string[]
  /** 標準答案；弄亂時可能多出一欄。 */
  want: Clean
  /** 第一筆資料在哪一列，資料有幾列。 */
  top: number
}

export const two = (n: number | string) => String(n).padStart(2, '0')
const parts = (iso: string) => iso.split(/[- :]/).map(Number) as [number, number, number, number, number]
const serial = (iso: string) => { const [y, m, d, h = 0, i = 0] = parts(iso); return (Date.UTC(y, m - 1, d, h, i) - Date.UTC(1899, 11, 30)) / 86400000 }
const comma = (v: string) => Number(v).toLocaleString('en-US')
const wide = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
const WEEK = '日一二三四五六'
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const weekday = (iso: string) => WEEK[new Date(`${iso.slice(0, 10)}T00:00Z`).getUTCDay()]

/** 同一個值的各種寫法。 */
export const WRITE = {
  // 日期
  date: (v: string) => ({ v: serial(v), format: 'yyyy/m/d' }),
  rocFormat: (v: string) => ({ v: serial(v), format: '[$-404]e/m/d;@' }),
  roc: (v: string) => { const [y, m, d] = parts(v); return `${y - 1911}/${m}/${d}` },
  rocDots: (v: string) => { const [y, m, d] = parts(v); return `${y - 1911}.${two(m)}.${two(d)}` },
  rocLong: (v: string) => { const [y, m, d] = parts(v); return `民國${y - 1911}年${m}月${d}日` },
  rocShort: (v: string) => { const [y, m, d] = parts(v); return `${y - 1911}年${m}月${d}日` },
  rocDigits: (v: string) => { const [y, m, d] = parts(v); return `${y - 1911}${two(m)}${two(d)}` },
  rocNumber: (v: string) => { const [y, m, d] = parts(v); return Number(`${y - 1911}${two(m)}${two(d)}`) },
  dots: (v: string) => { const [y, m, d] = parts(v); return `${y}.${m}.${d}` },
  long: (v: string) => { const [y, m, d] = parts(v); return `${y}年${m}月${d}日` },
  digits: (v: string) => v.replaceAll('-', ''),
  digitsNumber: (v: string) => Number(v.replaceAll('-', '')),
  slash: (v: string) => { const [y, m, d] = parts(v); return `${y}/${m}/${d}` },
  weekday: (v: string) => { const [y, m, d] = parts(v); return `${y}/${m}/${d}(${weekday(v)})` },
  english: (v: string) => { const [y, m, d] = parts(v); return `${MONTH[m - 1]} ${d}, ${y}` },
  dayMonth: (v: string) => { const [y, m, d] = parts(v); return `${d}-${MONTH[m - 1]}-${y}` },
  dayFirst: (v: string) => { const [y, m, d] = parts(v); return `${two(d)}/${two(m)}/${y}` },
  monthFirst: (v: string) => { const [y, m, d] = parts(v); return `${m}/${d}/${y}` },
  noYear: (v: string) => { const [, m, d] = parts(v); return `${m}/${d}` },
  serial: (v: string) => serial(v),
  wideDate: (v: string) => wide(v.replaceAll('-', '/')),
  // 日期時間
  time: (v: string) => ({ v: serial(v), format: 'yyyy/m/d hh:mm' }),
  rocTime: (v: string) => { const [y, m, d, h, i] = parts(v); return `${y - 1911}/${two(m)}/${two(d)} ${two(h)}:${two(i)}` },
  noon: (v: string) => { const [y, m, d, h, i] = parts(v); return `${y}/${m}/${d} ${h < 12 ? '上午' : '下午'} ${two(h % 12 || 12)}:${two(i)}` },
  noonSeconds: (v: string) => { const [y, m, d, h, i] = parts(v); return `${y}/${m}/${d} ${h < 12 ? '上午' : '下午'} ${two(h % 12 || 12)}:${two(i)}:00` },
  pm: (v: string) => { const [y, m, d, h, i] = parts(v); return `${y}/${m}/${d} ${h % 12 || 12}:${two(i)} ${h < 12 ? 'AM' : 'PM'}` },
  weekdayTime: (v: string) => { const [y, m, d, h, i] = parts(v); return `${y - 1911}年${m}月${d}日(${weekday(v)}) ${two(h)}:${two(i)}` },
  // 數字
  number: Number,
  money: (v: string) => ({ v: Number(v), format: '"NT$"#,##0' }),
  comma,
  nt: (v: string) => `NT$${comma(v)}`,
  ntSpace: (v: string) => `NT$ ${comma(v)}`,
  dollar: (v: string) => `$${comma(v)}`,
  yuan: (v: string) => `${comma(v)}元`,
  dash: (v: string) => `${comma(v)}.-`,
  wide,
  spaced: (v: string) => ` ${comma(v)} `,
  zeroDash: (v: string) => (v === '0' ? '-' : comma(v)),
  // 勾選
  tick: (v: string) => (v === 'true' ? '✓' : null),
  letterV: (v: string) => (v === 'true' ? 'V' : null),
  circle: (v: string) => (v === 'true' ? '○' : '×'),
  yesNo: (v: string) => (v === 'true' ? '是' : '否'),
  yn: (v: string) => (v === 'true' ? 'Y' : 'N'),
  box: (v: string) => (v === 'true' ? '■' : '□'),
  bool: (v: string) => (v === 'true' ? 'TRUE' : 'FALSE'),
  // 文字
  padded: (v: string) => `  ${v}　`,
  nbsp: (v: string) => `\u00a0${v}\u200b`,
  leadingZero: (v: string) => ({ v: Number(v), format: '0'.repeat(v.length) }),
  lostZero: Number,
} satisfies Record<string, (v: string) => Cell>
export type Style = keyof typeof WRITE

/** 欄位名稱 → 寫法；給好幾種時輪流使用。 */
export function lay(want: Clean, styles: Record<string, Style | Style[]> = {}): Sheet {
  want = structuredClone(want)
  const rows: Cell[][] = [want.header.map((h) => h), ...want.rows.map((r, i) => r.map((v, c) => {
    if (v === null) return null
    const kind = want.kinds[c]!
    const pick = styles[want.header[c]!] ?? (kind === 'number' ? 'number' : kind === 'date' ? 'date' : kind === 'datetime' ? 'time' : kind === 'checkbox' ? 'yesNo' : null)
    return pick ? (WRITE[Array.isArray(pick) ? pick[i % pick.length]! : pick] as (v: string) => Cell)(v) : v
  }))]
  // 只打勾、沒打勾留空白時，標準答案也是空白。
  for (const [c, h] of want.header.entries()) {
    if (['tick', 'letterV'].includes(styles[h] as string)) want.rows.forEach((r) => { if (r[c] === 'false') r[c] = null })
    if (styles[h] === 'zeroDash') want.rows.forEach((r) => { if (r[c] === '0') r[c] = null })
  }
  return { name: '工作表1', rows, merges: [], hiddenRows: [], hiddenColumns: [], images: 0, extras: [], want, top: 1 }
}

export const letter = (c: number): string => (c >= 26 ? letter(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + c % 26)
export const ref = (r: number, c: number) => `${letter(c)}${r + 1}`
const shift = (s: Sheet, by: number, from = 0) => {
  const move = (n: number) => (n >= from ? n + by : n)
  s.merges = s.merges.map((m) => m.replace(/\d+/g, (d) => String(move(Number(d) - 1) + 1)))
  s.hiddenRows = s.hiddenRows.map(move)
  if (s.top >= from) s.top += by
}
const insert = (s: Sheet, at: number, ...rows: Cell[][]) => { shift(s, rows.length, at); s.rows.splice(at, 0, ...rows) }
const width = (s: Sheet) => s.want.header.length
const said = (s: Sheet, ...cells: Cell[]) => s.extras.push(...cells.flatMap((c) => (c === null || c === '' ? [] : [String(typeof c === 'object' ? c.v : c)])))
const column = (s: Sheet, name: string) => s.want.header.indexOf(name)
export type Mess = (s: Sheet) => void

export const MESS = {
  /** 最上面的大標題，跨欄置中。 */
  title: (text: string, merged = true): Mess => (s) => {
    insert(s, 0, [text]); said(s, text)
    if (merged) s.merges.push(`A1:${letter(width(s) - 1)}1`)
  },
  /** 標題底下的製表資訊。 */
  meta: (...cells: Cell[]): Mess => (s) => { insert(s, s.top - 1, cells); said(s, ...cells) },
  blank: (n = 1): Mess => (s) => insert(s, s.top - 1, ...Array.from({ length: n }, () => [])),
  /** 資料中間空一列。 */
  gap: (after: number): Mess => (s) => insert(s, s.top + after, []),
  /** 整張往右下移。 */
  offset: (rows: number, columns: number): Mess => (s) => {
    s.merges = s.merges.map((m) => m.replace(/[A-Z]+/g, (l) => letter([...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 + columns)))
    s.rows = s.rows.map((r) => [...Array<null>(columns).fill(null), ...r])
    s.hiddenColumns = s.hiddenColumns.map((c) => c + columns)
    insert(s, 0, ...Array.from({ length: rows }, () => []))
  },
  /** 同樣的內容上下合併，只留第一格。 */
  mergeSame: (...names: string[]): Mess => (s) => {
    for (const name of names) {
      const c = column(s, name)
      let from = s.top
      for (let r = s.top + 1; r <= s.top + s.want.rows.length; r++) {
        const same = r < s.top + s.want.rows.length && s.want.rows[r - s.top]![c] === s.want.rows[from - s.top]![c]
        if (same) { s.rows[r]![c] = null; continue }
        if (r - from > 1) s.merges.push(`${ref(from, c)}:${ref(r - 1, c)}`)
        from = r
      }
    }
  },
  /** 同樣的內容只寫第一筆，下面留空白，沒有合併。 */
  onlyFirst: (...names: string[]): Mess => (s) => {
    for (const name of names) {
      const c = column(s, name)
      for (let r = s.want.rows.length - 1; r > 0; r--) if (s.want.rows[r]![c] === s.want.rows[r - 1]![c]) s.rows[s.top + r]![c] = null
    }
  },
  /** 欄位名稱有兩列：上面是大類。groups 是大類 → 底下的欄位。 */
  twoRowHead: (groups: Record<string, string[]>, merged = true): Mess => (s) => {
    const at = s.top - 1
    const upper: Cell[] = [...s.rows[at]!], lower: Cell[] = upper.map(() => null)
    for (const [group, names] of Object.entries(groups)) {
      const first = column(s, names[0]!)
      names.forEach((n, i) => { lower[first + i] = n; upper[first + i] = i ? null : group; s.want.header[first + i] = `${group} ${n}` })
      if (merged) s.merges.push(`${ref(at, first)}:${ref(at, first + names.length - 1)}`)
    }
    insert(s, s.top, lower)
    s.rows[at] = upper
    if (merged) upper.forEach((u, c) => { if (u !== null && lower[c] === null) s.merges.push(`${ref(at, c)}:${ref(at + 1, c)}`) })
  },
  /** 欄位名稱底下一列單位。 */
  units: (units: Record<string, string>): Mess => (s) => {
    insert(s, s.top, s.want.header.map((h) => units[h] ?? null))
    s.want.header = s.want.header.map((h) => (units[h] ? `${h} ${units[h]}` : h))
  },
  /** 欄位名稱改個寫法，例如換行或加空白；讀進來應該是 want。 */
  head: (names: Record<string, string | [string, string]>): Mess => (s) => {
    for (const [name, to] of Object.entries(names)) {
      const c = column(s, name)
      s.rows[s.top - 1]![c] = Array.isArray(to) ? to[0] : to
      s.want.header[c] = Array.isArray(to) ? to[1] : name
    }
  },
  /** 最後面的合計。 */
  total: (label: string, ...names: string[]): Mess => (s) => {
    const sums = names.map((n) => s.want.rows.reduce((t, r) => t + Number(r[column(s, n)] ?? 0), 0))
    const row: Cell[] = s.want.header.map((h) => (names.includes(h) ? sums[names.indexOf(h)]! : null))
    if (label) row[0] = label
    insert(s, s.top + s.want.rows.length, row)
    said(s, label, ...sums)
  },
  /** 每一組後面加小計。 */
  subtotals: (by: string, sum: string, label = (group: string) => `${group} 小計`): Mess => (s) => {
    const [b, c] = [column(s, by), column(s, sum)]
    let total = 0
    for (let r = 0, at = s.top; r < s.want.rows.length; r++) {
      total += Number(s.want.rows[r]![c] ?? 0)
      at++
      if (s.want.rows[r]![b] === s.want.rows[r + 1]?.[b]) continue
      const row: Cell[] = s.want.header.map(() => null)
      row[0] = label(s.want.rows[r]![b]!); row[c] = total
      insert(s, at++, row)
      said(s, row[0], total)
      total = 0
    }
  },
  /** 每一組上面一列寫組名，欄位裡就沒有這一欄；讀進來要多一欄。 */
  sections: (by: string, { text = (group: string) => group, merged = true, name = by, repeat = false } = {}): Mess => (s) => {
    const b = column(s, by)
    const groups = s.want.rows.map((r) => r[b]!)
    const head = s.rows[s.top - 1]!.toSpliced(b, 1)
    s.rows = s.rows.map((r, i) => (i >= s.top - 1 ? r.toSpliced(b, 1) : r))
    for (let r = groups.length - 1; r >= 0; r--) {
      if (groups[r] === groups[r - 1]) continue
      const at = s.top + r
      insert(s, at, [text(groups[r]!)], ...(repeat && r ? [[...head]] : []))
      if (merged) s.merges.push(`A${at + 1}:${letter(width(s) - 2)}${at + 1}`)
    }
    if (repeat) {
      // 組名在欄位名稱上面。
      const [title] = s.rows.splice(s.top - 1, 1)
      s.rows.splice(s.top - 2, 0, title!)
      s.merges = s.merges.map((m) => (m === `A${s.top}:${letter(width(s) - 2)}${s.top}` ? `A${s.top - 1}:${letter(width(s) - 2)}${s.top - 1}` : m))
    }
    const move = <T>(r: T[]) => [r[b]!, ...r.toSpliced(b, 1)]
    s.want = { header: [name, ...s.want.header.toSpliced(b, 1)], kinds: move(s.want.kinds), rows: s.want.rows.map(move) }
  },
  /** 每隔幾列又出現一次欄位名稱，像印出來的每一頁。 */
  repeatHead: (every: number): Mess => (s) => {
    const head = [...s.rows[s.top - 1]!]
    for (let r = Math.floor((s.want.rows.length - 1) / every) * every; r > 0; r -= every) insert(s, s.top + r, [...head])
  },
  /** 資料後面的說明或簽核欄。 */
  foot: (...lines: Cell[][]): Mess => (s) => { s.rows.push(...lines); said(s, ...lines.flat()) },
  /** 整張表的左邊或中間多一欄空白。 */
  spacer: (before: string): Mess => (s) => {
    const c = column(s, before)
    s.rows = s.rows.map((r) => (r.length > c ? r.toSpliced(c, 0, null) : r))
  },
  /** 某幾格換成別的內容，標準答案也跟著改成 want。 */
  put: (name: string, row: number, cell: Cell, want: string | null): Mess => (s) => {
    const c = column(s, name)
    s.rows[s.top + row]![c] = cell
    s.want.rows[row]![c] = want
  },
  kind: (name: string, kind: Clean['kinds'][number]): Mess => (s) => { s.want.kinds[column(s, name)] = kind },
  note: (name: string, row: number, note: string): Mess => (s) => { mark(s, name, row, { note }); beside(s, name, row, '附註', note) },
  fill: (name: string, row: number, says = '顏色'): Mess => (s) => { mark(s, name, row, { fill: 'FFFF00' }); said(s, says) },
  strike: (name: string, row: number): Mess => (s) => { mark(s, name, row, { strike: true }); said(s, '劃掉') },
  link: (name: string, row: number, link: string): Mess => (s) => { mark(s, name, row, { link }); beside(s, name, row, '連結', link) },
  images: (n: number): Mess => (s) => { s.images = n; said(s, '圖片') },
  hideRows: (...rows: number[]): Mess => (s) => { s.hiddenRows.push(...rows.map((r) => s.top + r)); said(s, '隱藏'); s.want.header.push('原本隱藏'); s.want.kinds.push('checkbox'); s.want.rows.forEach((r, i) => r.push(rows.includes(i) ? 'true' : null)) },
  hideColumn: (name: string): Mess => (s) => { s.hiddenColumns.push(column(s, name)); said(s, '隱藏') },
  /** 用別的東西改。 */
  custom: (change: (s: Sheet) => void): Mess => change,
}

function mark(s: Sheet, name: string, row: number, extra: Partial<Rich>) {
  const c = column(s, name) - (BESIDE.get(s) ?? []).filter((to) => to <= column(s, name)).length
  const cell = s.rows[s.top + row]![c] ?? ''
  s.rows[s.top + row]![c] = { ...(typeof cell === 'object' ? cell : { v: cell }), ...extra }
}

/** 答案在那一欄旁邊多一欄；要排在其他弄亂方式的後面。 */
function beside(s: Sheet, name: string, row: number, suffix: string, text: string) {
  const label = `${name} ${suffix}`
  if (column(s, label) < 0) {
    const to = column(s, name) + 1
    const { header, kinds, rows } = s.want
    s.want = { header: header.toSpliced(to, 0, label), kinds: kinds.toSpliced(to, 0, 'text'), rows: rows.map((r) => r.toSpliced(to, 0, null)) }
    BESIDE.set(s, [...BESIDE.get(s) ?? [], to])
  }
  s.want.rows[row]![column(s, label)] = text
}
/** 答案裡多出來、工作表上沒有的欄。 */
const BESIDE = new WeakMap<Sheet, number[]>()
