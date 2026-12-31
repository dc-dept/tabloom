// 讀取舊版 Excel 97–2003 的活頁簿（.xls）；沒有相依套件，前後端都能用。
// 外層是一種小型的檔案系統，裡面的 Workbook 是一筆接一筆的紀錄。

import { arrange, BUILT_IN, DAMAGED, formatNumber, isRed, readFormat, type Format, type RawSheet, type Sheet } from './xlsx.ts'

const LOCKED = '這個檔案設了開啟密碼。請在 Excel 打開，取消密碼後存檔，再匯入一次。'
const TOO_OLD = '這是很早期的 Excel 檔。請在 Excel 打開並另存成「Excel 活頁簿 (.xlsx)」，再匯入一次。'

// ---- 外層的檔案系統 ----

/** 讀出每一個檔案的位置；回傳依名稱讀取內容的函式。 */
function openContainer(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size = 1 << view.getUint16(30, true), small = 1 << view.getUint16(32, true)
  if (size < 128 || size > 4096 || small < 16 || small > size) throw new Error(DAMAGED)
  const at = (sector: number) => (sector + 1) * size
  const most = Math.ceil(bytes.length / size) + 1

  // 配置表的位置：前 109 個在開頭，其他的一塊接一塊。
  const tables: number[] = []
  for (let i = 0; i < 109; i++) tables.push(view.getUint32(76 + i * 4, true))
  for (let next = view.getUint32(68, true), n = 0; next < 0xfffffffa && n < most; n++) {
    for (let i = 0; i < size / 4 - 1; i++) tables.push(view.getUint32(at(next) + i * 4, true))
    next = view.getUint32(at(next) + size - 4, true)
  }
  const fat: number[] = []
  for (const t of tables) if (t < 0xfffffffa) for (let i = 0; i < size / 4; i++) fat.push(at(t) + i * 4 + 4 <= bytes.length ? view.getUint32(at(t) + i * 4, true) : 0xffffffff)

  const join = (first: number, table: number[], unit: number, from: (sector: number) => Uint8Array) => {
    const parts: Uint8Array[] = []
    for (let s = first; s < 0xfffffffa; s = table[s] ?? 0xfffffffe) {
      parts.push(from(s))
      // 指回自己的檔案會讀不完。
      if (parts.length > table.length) throw new Error(DAMAGED)
    }
    const all = new Uint8Array(parts.length * unit)
    parts.forEach((p, i) => all.set(p, i * unit))
    return all
  }
  const read = (first: number) => join(first, fat, size, (s) => bytes.subarray(at(s), at(s) + size))

  const folder = read(view.getUint32(48, true))
  const entries = new DataView(folder.buffer)
  const files = new Map<string, { first: number; length: number }>()
  let root = 0xfffffffe
  for (let i = 0; i + 128 <= folder.length; i += 128) {
    const type = folder[i + 66]
    const name = new TextDecoder('utf-16le').decode(folder.subarray(i, i + Math.max(0, entries.getUint16(i + 64, true) - 2)))
    const [first, length] = [entries.getUint32(i + 116, true), entries.getUint32(i + 120, true)]
    if (type === 5) root = first
    // 同名的檔案留第一個，後面的是內嵌的物件。
    else if (type === 2 && !files.has(name.toLowerCase())) files.set(name.toLowerCase(), { first, length })
  }
  const limit = view.getUint32(56, true)
  return (name: string) => {
    const file = files.get(name.toLowerCase())
    if (!file) return null
    if (file.length >= limit) return read(file.first).subarray(0, file.length)
    // 很小的檔案另外放在一起。
    const pool = read(root), table = new DataView(read(view.getUint32(60, true)).buffer)
    const next = Array.from({ length: table.byteLength / 4 }, (_, i) => table.getUint32(i * 4, true))
    return join(file.first, next, small, (s) => pool.subarray(s * small, (s + 1) * small)).subarray(0, file.length)
  }
}

// ---- 紀錄 ----

interface Entry { id: number; data: Uint8Array; /** 太長的內容分成好幾段。 */ more: Uint8Array[]; }

function* entriesFrom(book: Uint8Array, start: number): Generator<Entry> {
  const view = new DataView(book.buffer, book.byteOffset, book.byteLength)
  let current: Entry | null = null
  for (let at = start; at + 4 <= book.length;) {
    const id = view.getUint16(at, true), length = view.getUint16(at + 2, true)
    const data = book.subarray(at + 4, at + 4 + length)
    at += 4 + length
    if (id === 0x3c && current) { current.more.push(data); continue }
    if (current) yield current
    current = { id, data, more: [] }
  }
  if (current) yield current
}

const u16 = (b: Uint8Array, at: number) => b[at]! | b[at + 1]! << 8
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | u16(b, at + 2) << 16) >>> 0
const double = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset + at, 8).getFloat64(0, true)

/** 依序讀一筆紀錄的內容，會自動接到下一段。 */
class Cursor {
  parts: Uint8Array[]
  part = 0
  at = 0
  constructor(entry: Entry, at = 0) { this.parts = [entry.data, ...entry.more]; this.at = at }
  get done() { return this.part >= this.parts.length - 1 && this.at >= this.parts[this.part]!.length }
  byte() {
    while (this.at >= this.parts[this.part]!.length) { if (++this.part >= this.parts.length) throw new RangeError(); this.at = 0 }
    return this.parts[this.part]![this.at++]!
  }
  short() { return this.byte() | this.byte() << 8 }
  long() { return (this.short() | this.short() << 16) >>> 0 }
  skip(n: number) { for (let i = 0; i < n; i++) this.byte() }
  /** 文字分段時，下一段的開頭會重新說明一個字用幾個位元組。 */
  text(length: number, wide: boolean) {
    const codes: number[] = []
    let two = wide
    for (let i = 0; i < length; i++) {
      if (this.at >= this.parts[this.part]!.length) {
        if (++this.part >= this.parts.length) throw new RangeError()
        this.at = 0
        two = (this.byte() & 1) === 1
      }
      codes.push(two ? this.short() : this.byte())
    }
    let text = ''
    for (let i = 0; i < codes.length; i += 8192) text += String.fromCharCode(...codes.slice(i, i + 8192))
    return text
  }
  /** 字數、旗標、內容，後面可能還有格式與注音。 */
  string(length: number) {
    const flags = this.byte()
    const runs = flags & 8 ? this.short() : 0
    const phonetic = flags & 4 ? this.long() : 0
    const text = this.text(length, (flags & 1) === 1)
    this.skip(runs * 4 + phonetic)
    return text
  }
}

/** 節省空間的數字寫法。 */
function rk(value: number) {
  let n: number
  if (value & 2) n = (value | 0) >> 2
  else {
    const b = new DataView(new ArrayBuffer(8))
    b.setUint32(4, (value & 0xfffffffc) >>> 0, true)
    n = b.getFloat64(0, true)
  }
  return value & 1 ? n / 100 : n
}

const ERRORS: Record<number, string> = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' }
const lines = (s: string) => s.replaceAll('\r\n', '\n').replaceAll('\r', '\n')

interface Style { format: Format; colored: boolean; struck: boolean }

/** 列出工作表；內容在 read 時才讀取。 */
export function openXls(bytes: Uint8Array): Sheet[] {
  const safely = <T>(work: () => T) => {
    try {
      return work()
    } catch (e) {
      throw e instanceof RangeError || e instanceof TypeError ? new Error(DAMAGED) : e
    }
  }
  return safely(() => {
    const file = openContainer(bytes)
    if (file('EncryptedPackage')) throw new Error(LOCKED)
    const book = file('Workbook')
    if (!book) throw new Error(file('Book') ? TOO_OLD : DAMAGED)

    const strings: string[] = []
    const formats = new Map<number, Format>()
    const struck: boolean[] = [], inks: number[] = []
    const palette = new Map<number, string>()
    const looks: { font: number; format: number; pattern: number; color: number }[] = []
    const white = new Set([1, 9])
    const found: { name: string; at: number; hidden: boolean }[] = []
    let date1904 = false
    for (const entry of entriesFrom(book, 0)) {
      const { id, data } = entry
      if (id === 0x0a) break
      if (id === 0x809 && u16(data, 0) !== 0x600) throw new Error(TOO_OLD)
      else if (id === 0x2f) throw new Error(LOCKED)
      else if (id === 0x22) date1904 = u16(data, 0) === 1
      else if (id === 0x31) { struck.push((u16(data, 2) & 8) !== 0); inks.push(u16(data, 4)) }
      else if (id === 0x41e) formats.set(u16(data, 0), readFormat(new Cursor(entry, 4).string(u16(data, 2))))
      else if (id === 0xe0) looks.push({ font: u16(data, 0), format: u16(data, 2), pattern: u32(data, 14) >>> 26, color: u16(data, 18) & 0x7f })
      // 自己調過的顏色表；白色看起來就是沒有顏色。
      else if (id === 0x92) for (let i = 0; i < u16(data, 0); i++) { palette.set(8 + i, [...data.subarray(2 + i * 4, 5 + i * 4)].map((n) => n.toString(16).padStart(2, '0')).join('')); if (data[2 + i * 4] === 255 && data[3 + i * 4] === 255 && data[4 + i * 4] === 255) white.add(8 + i); else white.delete(8 + i) }
      // 0 是一般的工作表，其他是圖表與巨集。
      else if (id === 0x85 && data[5] === 0) found.push({ at: u32(data, 0), hidden: (data[4]! & 3) !== 0, name: new Cursor(entry, 7).string(data[6]!) })
      else if (id === 0xfc) {
        const c = new Cursor(entry, 8)
        for (let n = u32(data, 4); n > 0 && !c.done; n--) strings.push(lines(c.string(c.short())))
      }
    }
    const styles: Style[] = looks.map((l) => ({
      format: formats.get(l.format) ?? (BUILT_IN[l.format] ? { kind: BUILT_IN[l.format]! } : null),
      colored: l.pattern > 0 && l.pattern !== 17 && !white.has(l.color) || isRed(palette.get(inks[l.font > 4 ? l.font - 1 : l.font]!) ?? (inks[l.font > 4 ? l.font - 1 : l.font] === 10 ? 'ff0000' : '')),
      // 字型的編號沒有 4。
      struck: struck[l.font > 4 ? l.font - 1 : l.font] ?? false,
    }))
    return found.map(({ name, at, hidden }) => ({ name, hidden, read: async () => safely(() => readSheet(book, at, strings, styles, date1904)) }))
  })
}

function readSheet(book: Uint8Array, start: number, strings: string[], styles: Style[], date1904: boolean) {
  const sheet: RawSheet = { rows: new Map(), merges: [], aside: [], hiddenRows: new Set(), hiddenColumns: [], uncalculated: 0, images: 0 }
  const put = (row: number, column: number, style: number, text: string) => {
    if (text === '') return
    let cells = sheet.rows.get(row)
    if (!cells) sheet.rows.set(row, cells = [])
    cells[column] = text
    if (styles[style]?.colored) sheet.aside.push({ row, column, kind: 'color', text })
    if (styles[style]?.struck) sheet.aside.push({ row, column, kind: 'strike', text })
  }
  const number = (row: number, column: number, style: number, value: number) => put(row, column, style, formatNumber(String(value), styles[style]?.format ?? null, date1904))
  const comments = new Map<number, string>()
  // 列從 1 開始數，和 .xlsx 一樣。
  const pinned: { row: number; column: number; object: number }[] = []
  let object = 0
  let depth = 0
  /** 結果是文字的公式，文字在下一筆紀錄。 */
  let waiting: [number, number, number] | null = null
  for (const entry of entriesFrom(book, start)) {
    const { id, data } = entry
    if (id === 0x809) { depth++; continue }
    if (id === 0x0a) { if (--depth <= 0) break; continue }
    // 工作表裡的圖表也有自己的資料，不是這張表的。
    if (depth > 1) continue
    const [row, column, style] = data.length >= 6 ? [u16(data, 0) + 1, u16(data, 2), u16(data, 4)] : [1, 0, 0]
    if (id === 0xfd) put(row, column, style, strings[u32(data, 6)] ?? '')
    else if (id === 0x204 || id === 0xd6) put(row, column, style, lines(new Cursor(entry, 8).string(u16(data, 6))))
    else if (id === 0x203) number(row, column, style, double(data, 6))
    else if (id === 0x27e) number(row, column, style, rk(u32(data, 6)))
    else if (id === 0xbd) for (let i = 0; 4 + i * 6 + 6 <= data.length - 2; i++) number(row, column + i, u16(data, 4 + i * 6), rk(u32(data, 6 + i * 6)))
    else if (id === 0x205) put(row, column, style, data[7] ? ERRORS[data[6]!] ?? '#N/A' : data[6] ? 'TRUE' : 'FALSE')
    else if (id === 0x06) {
      waiting = null
      if (u16(data, 12) !== 0xffff) number(row, column, style, double(data, 6))
      else if (data[6] === 0) waiting = [row, column, style]
      else if (data[6] === 1) put(row, column, style, data[8] ? 'TRUE' : 'FALSE')
      else if (data[6] === 2) put(row, column, style, ERRORS[data[8]!] ?? '#N/A')
    } else if (id === 0x207 && waiting) {
      put(...waiting, lines(new Cursor(entry, 2).string(u16(data, 0))))
      waiting = null
    } else if (id === 0x208) { if (data[12]! & 0x20) sheet.hiddenRows.add(row) }
    else if (id === 0x7d) { if (data[8]! & 1) sheet.hiddenColumns.push([u16(data, 0), column]) }
    else if (id === 0xe5) for (let i = 0; i < u16(data, 0); i++) {
      const [top, bottom, left, right] = [0, 2, 4, 6].map((o) => u16(data, 2 + i * 8 + o)) as [number, number, number, number]
      sheet.merges.push({ top: top + 1, bottom: bottom + 1, left, right })
    }
    else if (id === 0x5d) {
      const type = u16(data, 4)
      object = u16(data, 6)
      // 圖片與圖表。
      if (type === 8 || type === 5) sheet.images++
    } else if (id === 0x1b6 && entry.more.length && u16(data, 10)) {
      const part = entry.more[0]!
      comments.set(object, lines(new Cursor({ id, data: part, more: entry.more.slice(1) }, 1).text(u16(data, 10), (part[0]! & 1) === 1)))
    } else if (id === 0x1c) pinned.push({ row, column, object: u16(data, 6) })
    else if (id === 0x1b8) {
      const url = linkOf(entry)
      if (url) sheet.aside.push({ row, column: style, kind: 'link', text: url })
    }
  }
  for (const { row, column, object } of pinned) {
    const text = comments.get(object)?.trim()
    if (text) sheet.aside.push({ row, column, kind: 'note', text })
  }
  return arrange(sheet)
}

/** 超連結的網址；連到同一個檔案裡或電腦上的檔案時是 null。 */
function linkOf(entry: Entry) {
  const c = new Cursor(entry, 28)
  const flags = c.long()
  const wide = () => { const n = c.long(); return c.text(n, true) }
  if (flags & 0x10) wide()
  if (flags & 0x80) wide()
  if (!(flags & 1) || flags & 0x100) return null
  // 網址的種類；另一種是電腦上的檔案。
  if (c.long() !== 0x79eac9e0) return null
  c.skip(12)
  const length = c.long()
  return c.text(length / 2, true).split('\0')[0]!
}
