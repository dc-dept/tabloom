// 讀取 Excel 活頁簿（.xlsx）裡的文字；沒有相依套件，前後端都能用。
// 內容照 Excel 儲存的值：公式用上次算好的結果，日期寫成 2026-12-28。

import { cellPictures, placeholder, placePictures, readDrawing, readSizes, wpsPictures, type Floating, type Sizes } from './sheetPictures.ts'
import type { Grid } from './tidy.ts'

export interface SheetData extends Grid {
  /** 沒有存下計算結果的公式有幾格；這些格子是空白的。 */
  uncalculated: number
  /** 格子裡的圖片：代號對到怎麼讀出圖檔。 */
  pictures?: Map<string, () => Promise<Uint8Array<ArrayBuffer>>>
}
export interface Sheet { name: string; /** 在 Excel 裡藏起來的工作表。 */ hidden?: boolean; read: () => Promise<SheetData> }

export const DAMAGED = '這個檔案打不開，可能已經損壞。請在 Excel 打開並另存一份，再試一次。'
const NOT_XLSX = '這不是 Excel 活頁簿（.xlsx）。請在 Excel 打開並另存成「Excel 活頁簿 (.xlsx)」，再匯入一次。'
/** 解壓縮後的上限，避免很小的檔案展開後用光記憶體。 */
const MAX_CHARS = 300_000_000
/** 一張圖解壓縮後的上限。 */
const MAX_FILE = 60_000_000

export const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b
/** 舊版 .xls 與設了開啟密碼的 .xlsx 用同一種外層格式，無法直接分辨。 */
export const isOldExcel = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0

// ---- 壓縮檔 ----

export interface Zip { (path: string): Promise<string | null>; raw: (path: string) => Promise<Uint8Array<ArrayBuffer>> }

/** 回傳依路徑讀取文字的函式；沒有這個檔案時是 null。 */
export function openZip(bytes: Uint8Array<ArrayBuffer>): Zip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error(DAMAGED)
  const files = new Map<string, { method: number; size: number; offset: number }>()
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(DAMAGED)
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => view.getUint16(at + o, true)) as [number, number, number]
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    files.set(name.replaceAll('\\', '/').toLowerCase(), { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) })
    at += 46 + nameLength + extra + comment
  }
  const stored = (path: string) => {
    const file = files.get(path.toLowerCase())
    if (!file) return null
    const start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true)
    return { method: file.method, data: bytes.subarray(start, start + file.size) }
  }
  /** 圖檔這類不是文字的內容。 */
  const raw = async (path: string): Promise<Uint8Array<ArrayBuffer>> => {
    const file = stored(path)
    if (!file || file.method !== 0 && file.method !== 8) throw new Error(DAMAGED)
    if (file.method === 0) return file.data
    const parts: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    const reader = new Blob([file.data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      parts.push(part.value as Uint8Array<ArrayBuffer>)
      if ((size += part.value.length) > MAX_FILE) { void reader.cancel(); throw new Error('檔案裡有一張圖片太大，讀不進來。') }
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer())
  }
  const read = async (path: string) => {
    const file = stored(path)
    if (!file) return null
    const { data } = file
    if (file.method === 0) return new TextDecoder().decode(data)
    if (file.method !== 8) throw new Error(DAMAGED)
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    const decoder = new TextDecoder()
    let text = ''
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      text += decoder.decode(part.value, { stream: true })
      if (text.length > MAX_CHARS) {
        void reader.cancel()
        throw new Error('檔案的內容太多，請分成幾個檔案匯入。')
      }
    }
    return text + decoder.decode()
  }
  return Object.assign(read, { raw })
}

// ---- XML ----

const ENTITY: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
export const unescapeXml = (s: string) => (s.includes('&')
  ? s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, decimal?: string, name?: string) => {
    if (name) return ENTITY[name] ?? all
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
  : s)

type Attribute = (name: RegExp) => string | undefined
export const ATTR = Object.fromEntries(['r', 's', 't', 'id', 'name', 'state', 'Type', 'Target', 'Id', 'ref', 'numFmtId', 'formatCode', 'date1904', 'hidden', 'min', 'max', 'fillId', 'fontId', 'patternType', 'rgb', 'theme', 'tint', 'indexed', 'val', 'location', 'display', 'ht', 'width', 'defaultColWidth', 'defaultRowHeight', 'cx', 'cy', 'embed', 'v', 'i', 'vm', 'si', 'displayName', 'sheet', 'fld', 'subtotal', 'x', 'h', 'TargetMode']
  .map((n) => [n, new RegExp(`\\s(?:\\w+:)?${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)])) as Record<string, RegExp>

/** 依序走過每個標籤；忽略命名空間的前綴。text 與 before() 是前一個標籤之後的文字。 */
export function walk(xml: string, open: (tag: string, attr: Attribute, before: () => string) => void, close: (tag: string, text: string) => void) {
  const tags = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  let from = 0
  for (let m = tags.exec(xml); m; m = tags.exec(xml)) {
    const [, end, tag, attrs] = m as unknown as [string, string, string, string]
    if (end) close(tag, unescapeXml(xml.slice(from, m.index)))
    else {
      open(tag, (name) => {
        const found = name.exec(attrs)
        return found ? unescapeXml(found[1] ?? found[2]!) : undefined
      }, () => unescapeXml(xml.slice(from, m.index)))
      if (attrs.endsWith('/')) close(tag, '')
    }
    from = tags.lastIndex
  }
}

// ---- 格式 ----

export type Format = { kind: 'date' | 'datetime' | 'time' | 'elapsed' } | { kind: 'padded'; length: number } | null

// 內建的格式只有編號；27 到 58 是繁體中文版的日期與時間。
export const BUILT_IN: Record<string, 'date' | 'datetime' | 'time' | 'elapsed'> = { 22: 'datetime', 46: 'elapsed' }
for (const [kind, ids] of [['date', [14, 15, 16, 17, 27, 28, 29, 30, 31, 36, 50, 51, 54, 57, 58]], ['time', [18, 19, 20, 21, 32, 33, 34, 35, 45, 47, 52, 53, 55, 56]]] as const) {
  for (const id of ids) BUILT_IN[id] = kind
}

export function readFormat(code: string): Format {
  const main = code.replace(/"[^"]*"|\\.|[_*]./g, '').split(';')[0]!
  if (/\[(h+|m+|s+)\]/i.test(main)) return { kind: 'elapsed' }
  const letters = main.replace(/\[[^\]]*\]|general|am\/pm|a\/p|e[+-]/gi, '')
  // 只有 0 的格式是補零的編號，例如 000123。
  if (/^0{2,}$/.test(letters)) return { kind: 'padded', length: letters.length }
  const time = /[hs]/i.test(letters)
  const date = /[yde]/i.test(letters) || (!time && /m/i.test(letters))
  return date ? { kind: time ? 'datetime' : 'date' } : time ? { kind: 'time' } : null
}

const two = (n: number) => String(n).padStart(2, '0')

/** 和 Excel 一樣取 15 位有效數字，去掉 0.30000000000000004 這類誤差，也不用科學記號。 */
function plainNumber(value: number): string {
  const text = String(Number(value.toPrecision(15)))
  if (!text.includes('e')) return text
  const [, sign, whole, fraction = '', exponent] = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text)!
  const digits = whole + fraction
  const point = 1 + Number(exponent)
  return sign + (point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : digits.padEnd(point, '0'))
}

export function formatNumber(raw: string, format: Format, date1904: boolean): string {
  const value = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(value)) return raw
  if (!format || value < 0) return plainNumber(value)
  if (format.kind === 'padded') return Number.isInteger(value) ? plainNumber(value).padStart(format.length, '0') : plainNumber(value)
  const seconds = Math.round(value * 86400)
  const days = Math.floor(seconds / 86400)
  const clock = (hours: number) => `${two(hours)}:${two(Math.floor(seconds / 60) % 60)}${seconds % 60 ? `:${two(seconds % 60)}` : ''}`
  const time = clock(Math.floor(seconds / 3600) % 24)
  if (format.kind === 'elapsed') return clock(Math.floor(seconds / 3600))
  if (format.kind === 'time' || (format.kind === 'datetime' && days === 0 && !date1904)) return time
  // Excel 誤把 1900 年當成閏年，所以 1900 年 3 月之前差一天；第 0 天不是真的日期。
  if ((days === 0 && !date1904) || days > 2958465) return plainNumber(value)
  const date = new Date(date1904 ? Date.UTC(1904, 0, 1 + days) : Date.UTC(1899, 11, (days < 60 ? 31 : 30) + days))
  const day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`
  return format.kind === 'date' ? day : `${day} ${time}`
}

// ---- 活頁簿 ----

/** Excel 把 XML 不能放的字元寫成 _x000D_ 這種形式。 */
const unescapeText = (s: string) => (s.includes('_x') ? s.replace(/_x([\da-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : s).replaceAll('\r\n', '\n')

function readSharedStrings(xml: string) {
  const strings: string[] = []
  let text = ''
  let phonetic = false
  walk(xml, (tag) => {
    if (tag === 'si') text = ''
    else if (tag === 'rPh') phonetic = true
  }, (tag, value) => {
    if (tag === 'si') strings.push(unescapeText(text))
    else if (tag === 'rPh') phonetic = false
    else if (tag === 't' && !phonetic) text += value
  })
  return strings
}

interface Style { format: Format; colored: boolean; /** 底色，用來看出塗了幾種。 */ shade?: string; struck: boolean }

/** 紅字常用來標出逾期或特別的項目。 */
export const isRed = (rgb: string) => /^[c-f][\da-f][0-5][\da-f][0-5][\da-f]$/i.test(rgb)

/** 每一種儲存格樣式的格式，依樣式編號排列。 */
function readStyles(xml: string) {
  const custom = new Map<string, Format>()
  const styles: Style[] = []
  const shades: string[] = [], fills: boolean[] = [], struck: boolean[] = [], red: boolean[] = []
  let inside = ''
  walk(xml, (tag, attr) => {
    if (['numFmts', 'cellXfs', 'fills', 'fonts'].includes(tag)) inside = tag
    else if (inside === 'fills') {
      if (tag === 'fill') { fills.push(false); shades.push('') }
      else if (tag === 'fgColor') shades[shades.length - 1] = [ATTR.rgb!, ATTR.theme!, ATTR.tint!, ATTR.indexed!].map((a) => attr(a) ?? '').join(' ')
      if (tag === 'fill') return
      if (tag === 'patternFill') fills[fills.length - 1] = !['none', 'gray125', undefined].includes(attr(ATTR.patternType!))
      // 白色看起來就是沒有顏色。
      else if (tag === 'fgColor' && (/^(FF|00)?FFFFFF$/i.test(attr(ATTR.rgb!) ?? '') || attr(ATTR.theme!) === '0')) fills[fills.length - 1] = false
    } else if (inside === 'fonts') {
      if (tag === 'font') { struck.push(false); red.push(false) }
      else if (tag === 'color') red[red.length - 1] = isRed(attr(ATTR.rgb!)?.slice(-6) ?? '')
      else if (tag === 'strike') struck[struck.length - 1] = !/^(0|false)$/.test(attr(ATTR.val!) ?? '')
    }
    else if (tag === 'numFmt' && inside === 'numFmts') custom.set(attr(ATTR.numFmtId!)!, readFormat(attr(ATTR.formatCode!) ?? ''))
    else if (tag === 'xf' && inside === 'cellXfs') {
      const id = attr(ATTR.numFmtId!) ?? '0'
      styles.push({ shade: shades[Number(attr(ATTR.fillId!) ?? 0)] || undefined, format: custom.get(id) ?? (BUILT_IN[id] ? { kind: BUILT_IN[id] } : null), colored: (fills[Number(attr(ATTR.fillId!) ?? 0)] || red[Number(attr(ATTR.fontId!) ?? 0)]) ?? false, struck: struck[Number(attr(ATTR.fontId!) ?? 0)] ?? false })
    }
  }, (tag) => { if (tag === inside) inside = '' })
  return styles
}

/** AB12 → 列 12、欄 27（從 0 開始）。 */
function position(ref: string) {
  const [, letters, row] = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref) ?? []
  if (!letters) return null
  let column = 0
  for (const ch of letters.toUpperCase()) column = column * 26 + ch.charCodeAt(0) - 64
  return { row: Number(row), column: column - 1 }
}

/** 格子以外的內容：附註、超連結的網址與圖片。 */
interface Attached {
  notes: { ref: string; text: string }[]; links: Map<string, string>; images: number
  /** 浮在格子上面的圖片。 */
  floating: Floating[]
  /** 放在儲存格裡的圖片，依 vm 編號或 WPS 的名稱。 */
  inCells: Map<number | string, string>
}

function readNotes(xml: string) {
  const notes: Attached['notes'] = []
  let [ref, text] = ['', '']
  walk(xml, (tag, attr) => { if (tag === 'comment') { ref = attr(ATTR.ref!) ?? ''; text = '' } }, (tag, value) => {
    if (tag === 't') text += value
    // 新版的留言會附上一段英文說明，後面才是內容。
    else if (tag === 'comment') notes.push({ ref, text: unescapeText(text).replace(/^\[Threaded comment\][\s\S]*?Comment:\s*/, '').trim() })
  })
  return notes.filter((n) => n.text)
}

function readSheet(xml: string, strings: string[], styles: Style[], date1904: boolean, { notes, links, images, floating, inCells }: Attached): SheetData {
  const rows = new Map<number, string[]>()
  const merges: string[] = []
  const aside: RawSheet['aside'] = []
  const hiddenRows = new Set<number>()
  const hiddenColumns: [number, number][] = []
  let uncalculated = 0
  let [row, column] = [0, -1]
  let cells: string[] = []
  let [type, style, value, formula, phonetic, picture] = ['n', 0, '', false, false, '']
  walk(xml, (tag, attr) => {
    if (tag === 'c') {
      column = position(attr(ATTR.r!) ?? '')?.column ?? column + 1
      type = attr(ATTR.t!) ?? 'n'
      style = Number(attr(ATTR.s!) ?? 0)
      value = ''
      formula = false
      picture = inCells.get(Number(attr(ATTR.vm!))) ?? ''
    } else if (tag === 'row') {
      row = Number(attr(ATTR.r!) ?? row + 1)
      column = -1
      cells = []
      if (/^(1|true)$/.test(attr(ATTR.hidden!) ?? '')) hiddenRows.add(row)
    } else if (tag === 'f') formula = true
    else if (tag === 'rPh') phonetic = true
    else if (tag === 'mergeCell') merges.push(attr(ATTR.ref!) ?? '')
    else if (tag === 'col' && /^(1|true)$/.test(attr(ATTR.hidden!) ?? '')) hiddenColumns.push([Number(attr(ATTR.min!)) - 1, Number(attr(ATTR.max!)) - 1])
    else if (tag === 'hyperlink') {
      const at = position((attr(ATTR.ref!) ?? '').split(':')[0]!)
      const url = links.get(attr(ATTR.id!) ?? '')
      // 連到同一個檔案裡的位置，離開檔案就沒有用。
      if (at && url) aside.push({ ...at, kind: 'link', text: url })
    }
  }, (tag, text) => {
    if (tag === 'v') value = text
    else if (tag === 'f' && inCells.size) picture ||= inCells.get(/DISPIMG\(\s*"([^"]+)"/i.exec(text)?.[1] ?? '') ?? ''
    else if (tag === 't' && !phonetic) value += text
    else if (tag === 'rPh') phonetic = false
    else if (tag === 'row') {
      rows.set(row, cells)
    } else if (tag === 'c') {
      if (picture) { cells[column] = placeholder(picture); return }
      if (formula && value === '' && type !== 'str') uncalculated++
      const look = styles[style]
      const shown = type === 's' ? strings[Number(value)] ?? ''
        : type === 'str' || type === 'inlineStr' ? unescapeText(value)
          : type === 'b' ? (value === '' ? '' : value === '1' || value === 'true' ? 'TRUE' : 'FALSE')
            : type === 'd' ? value.replace('T', ' ').replace(/Z$/, '').replace(/ 00:00(:00(\.0+)?)?$/, '')
              : type === 'e' ? value : formatNumber(value, look?.format ?? null, date1904)
      // 「灰底＝缺貨」常常塗在空白的格子上。
      if (look?.colored && shown === '') aside.push({ row, column, kind: 'color', text: '', shade: look.shade })
      if (shown === '') return
      cells[column] = shown
      if (look?.colored) aside.push({ row, column, kind: 'color', text: shown, shade: look.shade })
      if (look?.struck) aside.push({ row, column, kind: 'strike', text: shown })
    }
  })
  for (const n of notes) {
    const at = position(n.ref)
    if (at) aside.push({ ...at, kind: 'note', text: n.text })
  }
  const joined = merges.flatMap((m) => {
    const [from, to] = m.split(':').map(position)
    return from && to ? [{ top: from.row, left: from.column, bottom: to.row, right: to.column }] : []
  })
  // 全部放好才去掉空白的列與欄，只有圖片的那一欄才留得下來。
  const unplaced = placePictures({ rows, merges: joined }, floating)
  return arrange({ rows, aside, hiddenRows, hiddenColumns, uncalculated, images: images + unplaced, merges: joined })
}

/** 從檔案讀出來的一張工作表，列與欄都是原本的編號。 */
export interface RawSheet {
  rows: Map<number, string[]>
  merges: { top: number; left: number; bottom: number; right: number }[]
  aside: { row: number; column: number; kind: 'link' | 'note' | 'color' | 'strike'; text: string; shade?: string }[]
  hiddenRows: Set<number>
  hiddenColumns: [number, number][]
  uncalculated: number
  images: number
}

export function arrange({ rows, merges, aside, hiddenRows, hiddenColumns, uncalculated, images }: RawSheet): SheetData {
  for (const [r, cells] of rows) if (!cells.some((c) => c.trim() !== '')) rows.delete(r)
  // 只留有內容的列與欄，並記得原本的位置，才看得出哪裡隔開。
  const lines = [...rows.keys()].sort((a, b) => a - b)
  const used = new Set<number>()
  for (const r of rows.values()) r.forEach((c, i) => { if (c.trim() !== '') used.add(i) })
  const columns = [...used].sort((a, b) => a - b)
  const rowAt = new Map(lines.map((l, i) => [l, i]))
  const columnAt = new Map(columns.map((c, i) => [c, i]))
  /** 原本的範圍裡，留下來的第一個與最後一個。 */
  const within = (list: number[], from: number, to: number) => [list.findIndex((x) => x >= from), list.findLastIndex((x) => x <= to)] as const
  return {
    rows: lines.map((l) => columns.map((c) => rows.get(l)![c] ?? '')), lines, columns, uncalculated, images,
    merges: merges.flatMap((m) => {
      if (!rowAt.has(m.top) || !columnAt.has(m.left)) return []
      const [top, bottom] = within(lines, m.top, m.bottom)
      const [left, right] = within(columns, m.left, m.right)
      return [{ top, left, bottom, right, wide: m.right - m.left + 1 }]
    }),
    aside: aside.flatMap((a) => (rowAt.has(a.row) && columnAt.has(a.column) ? [{ ...a, row: rowAt.get(a.row)!, column: columnAt.get(a.column)! }] : a.kind === 'note' ? [{ ...a, row: -1, column: -1 }] : [])),
    hiddenRows: lines.flatMap((l, i) => (hiddenRows.has(l) ? [i] : [])),
    hiddenColumns: columns.flatMap((c, i) => (hiddenColumns.some(([min, max]) => c >= min && c <= max) ? [i] : [])),
  }
}

/** 讀到檔案外面或解壓縮失敗，都是檔案不完整。 */
export async function safely<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (e) {
    throw e instanceof RangeError || e instanceof TypeError ? new Error(DAMAGED) : e
  }
}

/** 讀取某個檔案指向的其他檔案。 */
export async function relations(zip: Zip, path: string) {
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const found = new Map<string, { type: string; path: string; url: string }>()
  walk(await zip(`${folder}_rels/${path.slice(folder.length)}.rels`) ?? '', (tag, attr) => {
    if (tag !== 'Relationship') return
    const type = attr(ATTR.Type!)?.split('/').at(-1) ?? ''
    const url = attr(ATTR.Target!) ?? ''
    // 連到別的檔案的網址可能寫錯，不能因此打不開整個檔案。
    const outside = type === 'hyperlink' || attr(ATTR.TargetMode!) === 'External'
    found.set(attr(ATTR.Id!)!, { type, url, path: outside ? '' : decodeURIComponent(new URL(url, `http://x/${folder}`).pathname.slice(1)) })
  }, () => {})
  return found
}

/** 列出工作表；內容在 read 時才讀取。 */
export async function openXlsx(bytes: Uint8Array<ArrayBuffer>): Promise<Sheet[]> {
  const links = (path: string) => relations(zip, path)
  let zip: ReturnType<typeof openZip>
  return safely(async () => {
    zip = openZip(bytes)
    const main = [...(await links('')).values()].find((l) => l.type === 'officeDocument')?.path
    const workbook = main?.endsWith('.xml') ? await zip(main) : null
    if (!workbook) throw new Error(NOT_XLSX)
    const parts = await links(main!)
    const sheets: { name: string; path: string; hidden: boolean }[] = []
    let date1904 = false
    let spreadsheet = false
    walk(workbook, (tag, attr) => {
      if (tag === 'workbook') spreadsheet = true
      else if (tag === 'workbookPr') date1904 = /^(1|true)$/.test(attr(ATTR.date1904!) ?? '')
      else if (tag === 'sheet') {
        const part = parts.get(attr(ATTR.id!) ?? '')
        if (part?.type === 'worksheet') sheets.push({ name: attr(ATTR.name!) ?? '', path: part.path, hidden: (attr(ATTR.state!) ?? 'visible') !== 'visible' })
      }
    }, () => {})
    if (!spreadsheet) throw new Error(NOT_XLSX)
    const part = async (type: string) => {
      const path = [...parts.values()].find((p) => p.type === type)?.path
      return (path && await zip(path)) || ''
    }
    let shared: Promise<[string[], Style[]]> | undefined
    let inside: Promise<Map<number | string, string>> | undefined
    const picturesInCells = async () => {
      const wps = [...parts.values()].find((p) => /cellimages?(\.xml)?$/i.test(p.path) || /^cellimage$/i.test(p.type))?.path
      return new Map<number | string, string>([...await cellPictures(zip, links, [...parts.values()]), ...(wps ? wpsPictures(await zip(wps) ?? '', await links(wps)) : [])])
    }
    return sheets.map(({ name, path, hidden }) => ({
      name, hidden,
      read: () => safely(async () => {
        const [strings, styles] = await (shared ??= (async () => [readSharedStrings(await part('sharedStrings')), readStyles(await part('styles'))] as [string[], Style[]])())
        const xml = await zip(path)
        if (xml === null) throw new Error(DAMAGED)
        const attached = await links(path)
        let sizes: Sizes | undefined
        const more = async (type: string) => Promise.all([...attached.values()].filter((l) => l.type === type).map(async (l) => await zip(l.path) ?? ''))
        const drawn = await Promise.all([...attached.values()].filter((l) => l.type === 'drawing').map(async (l) => readDrawing(await zip(l.path) ?? '', await links(l.path), sizes ??= readSizes(xml))))
        const floating = drawn.flatMap((d) => d.pictures), inCells = await (inside ??= picturesInCells())
        const sheet = readSheet(xml, strings, styles, date1904, {
          notes: (await more('comments')).flatMap(readNotes),
          links: new Map([...attached].flatMap(([id, l]) => (l.type === 'hyperlink' ? [[id, l.url] as const] : []))),
          images: drawn.reduce((n, d) => n + d.others, 0), floating, inCells,
        })
        const paths = new Map([...floating.map((p) => p.path), ...inCells.values()].map((path) => [placeholder(path), path]))
        const pictures = new Map(sheet.rows.flat().flatMap((c) => { const path = paths.get(c); return path ? [[c, () => safely(() => zip.raw(path))] as const] : [] }))
        return pictures.size ? { ...sheet, pictures } : sheet
      }),
    }))
  })
}
