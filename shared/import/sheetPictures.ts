// Excel 裡的圖片：浮在格子上面的、放在儲存格裡的（Excel 365），以及 WPS 的 DISPIMG。
// 找出每一張屬於哪一格，再把代號當成那一格的內容，之後整理表格時就和文字一樣處理。
import { pictureRef, sha256 } from '../row/pictures.ts'
import { ATTR, walk, type RawSheet } from './xlsx.ts'

/** 圖片的位置用 EMU：1 像素是 9525，1 點是 12700。 */
const PIXEL = 9525, POINT = 12_700
export interface Sizes { /** 每一欄的寬度（EMU）；沒有寫的用預設。 */ widths: Map<number, number>; heights: Map<number, number>; width: number; height: number }
export interface Floating { /** 圖檔在活頁簿裡的路徑。 */ path: string; from: [row: number, column: number]; to: [row: number, column: number]; /** 中心點在哪一格；列從 1 開始，欄從 0 開始。 */ row: number; column: number }

/** 瀏覽器畫得出來的才帶得進來；EMF、WMF 不行。 */
const USABLE = /\.(png|jpe?g|jfif|gif|webp|bmp)$/i
/** 檔案裡的圖先用路徑當代號，真的要存時才讀內容、換成正式的代號。 */
export const placeholder = (path: string) => pictureRef(sha256(new TextEncoder().encode(path)))

export const columnWidth = (chars: number) => Math.trunc(chars * 7 + 5) * PIXEL
export const rowHeight = (points: number) => points * POINT

/** 讀出一張工作表的欄寬與列高。 */
export function readSizes(xml: string): Sizes {
  const sizes: Sizes = { widths: new Map(), heights: new Map(), width: 64 * PIXEL, height: rowHeight(15) }
  let row = 0
  walk(xml, (tag, attr) => {
    if (tag === 'sheetFormatPr') {
      if (attr(ATTR.defaultColWidth!)) sizes.width = columnWidth(Number(attr(ATTR.defaultColWidth!)))
      if (attr(ATTR.defaultRowHeight!)) sizes.height = rowHeight(Number(attr(ATTR.defaultRowHeight!)))
    } else if (tag === 'col') {
      const width = attr(ATTR.width!), last = Math.min(Number(attr(ATTR.max!)), 500)
      if (width) for (let c = Number(attr(ATTR.min!)) - 1; c < last; c++) sizes.widths.set(c, /^(1|true)$/.test(attr(ATTR.hidden!) ?? '') ? 0 : columnWidth(Number(width)))
    } else if (tag === 'row') {
      row = Number(attr(ATTR.r!) ?? row + 1)
      if (/^(1|true)$/.test(attr(ATTR.hidden!) ?? '')) sizes.heights.set(row, 0)
      else if (attr(ATTR.ht!)) sizes.heights.set(row, rowHeight(Number(attr(ATTR.ht!))))
    }
  }, () => {})
  return sizes
}

/** 從 start 開始往後走 distance，停在哪一格的哪個位置。 */
function step(size: (i: number) => number, start: number, offset: number, distance: number): number {
  let at = start, left = offset + distance
  for (let n = 0; n < 5000 && left > size(at); n++) left -= size(at++)
  return at
}

/** 讀出畫在工作表上的圖片。links 是這個繪圖檔指向的其他檔案。others 是圖表與找不到圖檔的。 */
export function readDrawing(xml: string, links: Map<string, { path: string }>, sizes: Sizes): { pictures: Floating[]; others: number } {
  const pictures: Floating[] = []
  let others = 0
  const width = (c: number) => sizes.widths.get(c) ?? sizes.width, height = (r: number) => sizes.heights.get(r + 1) ?? sizes.height
  type End = { row: number; column: number; rowOff: number; colOff: number }
  const none = (): End => ({ row: NaN, column: NaN, rowOff: 0, colOff: 0 })
  let from = none(), to = none(), side: 'from' | 'to' | '' = '', size: [number, number] | null = null, found: string[] = [], shapes = 0
  walk(xml, (tag, attr) => {
    if (/^(twoCell|oneCell|absolute)Anchor$/.test(tag)) { from = none(); to = none(); size = null; found = []; shapes = 0 }
    else if (tag === 'from' || tag === 'to') side = tag
    // 圖形自己的大小也叫 ext，錨點的那一個在最前面。
    else if (tag === 'ext' && !size && attr(ATTR.cx!)) size = [Number(attr(ATTR.cx!)), Number(attr(ATTR.cy!))]
    else if (tag === 'pic' || tag === 'graphicFrame') shapes++
    else if (tag === 'blip') { const path = links.get(attr(ATTR.embed!) ?? '')?.path; if (path) found.push(path) }
  }, (tag, text) => {
    if (side && ['row', 'col', 'rowOff', 'colOff'].includes(tag)) (side === 'from' ? from : to)[tag === 'col' ? 'column' : tag as 'row' | 'rowOff' | 'colOff'] = Number(text)
    else if (tag === 'from' || tag === 'to') side = ''
    else if (/^(twoCell|oneCell|absolute)Anchor$/.test(tag)) {
      const usable = found.filter((p) => USABLE.test(p))
      others += Math.max(shapes, found.length) - usable.length
      // 不知道放在哪裡的，沒有辦法帶進來。
      if (!Number.isInteger(from.row) || !Number.isInteger(from.column) || !usable.length) { others += usable.length; return }
      const between = (start: number, end: number, a: number, b: number, size: (i: number) => number) => {
        let sum = b - a
        for (let i = start; i < Math.min(end, start + 5000); i++) sum += size(i)
        return Math.max(0, sum)
      }
      const whole = Number.isInteger(to.row) && Number.isInteger(to.column)
      const [w, h] = whole ? [between(from.column, to.column, from.colOff, to.colOff, width), between(from.row, to.row, from.rowOff, to.rowOff, height)] : size ?? [0, 0]
      const row = step(height, from.row, from.rowOff, h / 2) + 1, column = step(width, from.column, from.colOff, w / 2)
      const last: [number, number] = whole ? [to.row + 1, to.column] : [step(height, from.row, from.rowOff, h) + 1, step(width, from.column, from.colOff, w)]
      for (const path of usable) pictures.push({ path, from: [from.row + 1, from.column], to: last, row, column })
    }
  })
  return { pictures, others }
}

/** 放在儲存格裡的圖片（Excel 365）：格子的 vm 編號經過好幾層才找得到圖檔。回傳第幾個 vm 是哪一張。 */
export async function cellPictures(zip: (path: string) => Promise<string | null>, links: (path: string) => Promise<Map<string, { type: string; path: string }>>, parts: { type: string; path: string }[]): Promise<Map<number, string>> {
  const found = new Map<number, string>(), pathOf = (type: RegExp) => parts.find((p) => type.test(p.type) || type.test(p.path))?.path
  const metadata = pathOf(/^sheetMetadata$|\/metadata\.xml$/i), values = pathOf(/rdrichvalue\.xml$/i), relations = pathOf(/richValueRel(\.xml)?$/i)
  if (!metadata || !values || !relations) return found
  const cells: number[] = [], rich: number[] = [], items: number[] = [], targets: string[] = []
  let inside = ''
  walk(await zip(metadata) ?? '', (tag, attr) => {
    if (tag === 'valueMetadata' || tag === 'futureMetadata') inside = tag
    else if (tag === 'rc' && inside === 'valueMetadata') cells.push(Number(attr(ATTR.v!)))
    else if (tag === 'rvb') rich.push(Number(attr(ATTR.i!)))
  }, (tag) => { if (tag === inside) inside = '' })
  let first = true
  walk(await zip(values) ?? '', (tag) => { if (tag === 'rv') first = true }, (tag, text) => { if (tag === 'v' && first) { first = false; items.push(Number(text)) } })
  const to = await links(relations)
  walk(await zip(relations) ?? '', (tag, attr) => { if (tag === 'rel') targets.push(to.get(attr(ATTR.id!) ?? '')?.path ?? '') }, () => {})
  cells.forEach((v, i) => { const path = targets[items[rich[v]!]!]; if (path && USABLE.test(path)) found.set(i + 1, path) })
  return found
}

/** WPS 的「嵌入單元格」：格子是 =DISPIMG("ID_…",1)，圖檔列在另一個檔案。 */
export function wpsPictures(xml: string, links: Map<string, { path: string }>): Map<string, string> {
  const found = new Map<string, string>()
  let name = ''
  walk(xml, (tag, attr) => {
    if (tag === 'cNvPr') name = attr(ATTR.name!) ?? ''
    else if (tag === 'blip') { const path = links.get(attr(ATTR.embed!) ?? '')?.path; if (name && path && USABLE.test(path)) found.set(name, path) }
  }, () => {})
  return found
}

/**
 * 把浮在上面的圖片放進格子，直接改 rows。回傳放不進去的有幾張（標誌、印章、不在任何一筆旁邊的）。
 * 圖片多半有自己的一欄；蓋在文字上面的，另外放到最右邊的一欄。
 */
export function placePictures({ rows, merges }: Pick<RawSheet, 'rows' | 'merges'>, pictures: Floating[]): number {
  if (!pictures.length) return 0
  const text = (r: number, c: number) => (rows.get(r)?.[c] ?? '').trim()
  const written = new Map([...rows].map(([r, cells]) => [r, cells.filter((c) => c?.trim()).length]))
  const inRow = new Map<number, number>()
  for (const p of pictures) inRow.set(p.row, (inRow.get(p.row) ?? 0) + 1)
  // 一列好幾張、文字很少的，是橫著排的規格表裡「照片」那一列。
  const filled = (r: number) => { const words = written.get(r) ?? 0, n = inRow.get(r) ?? 0; return words + (n > 1 && n > words ? n : 0) }
  const lines = [...new Set([...rows.keys(), ...inRow.keys()])].sort((a, b) => a - b), most = Math.max(...lines.map(filled))
  /** 欄位名稱大概在哪一列；再上面的是標題與公司標誌。 */
  const head = lines.find((r) => filled(r) >= most * 0.6)!
  const end = Math.max(...[...rows.values()].map((r) => r.length))
  const sideways = (r: number) => (written.get(r) ?? 0) <= 1 && (inRow.get(r) ?? 0) > 1 && most > 2
  /** 這一欄是專門放圖片的：欄位名稱底下幾乎沒有文字。 */
  const own = new Map<number, boolean>()
  const forPictures = (c: number) => {
    if (!own.has(c)) {
      const words = lines.filter((r) => r > head && text(r, c)).length
      own.set(c, words * 2 <= pictures.filter((p) => p.column === c).length)
    }
    return own.get(c)!
  }
  // 名稱先查好：放進圖片以後，這一欄就不是空的了。
  for (const p of pictures) for (let c = p.from[1]; c <= Math.min(p.to[1], p.from[1] + 20); c++) forPictures(c)
  let left = 0
  const beside = new Map<number, string[]>()
  for (const p of pictures.toSorted((a, b) => a.row - b.row || a.column - b.column)) {
    // 一筆占好幾列、照片那一格合併起來的，算在第一列。
    const merge = merges.find((m) => p.row >= m.top && p.row <= m.bottom && p.column >= m.left && p.column <= m.right)
    const row = merge?.top ?? p.row, column = merge?.left ?? p.column, value = placeholder(p.path)
    if (row < head || !written.get(row) || filled(row) * 4 < most) { left++; continue }
    const across = Array.from({ length: Math.min(20, p.to[1] - p.from[1] + 1) }, (_, i) => p.from[1] + i).sort((a, b) => Math.abs(a - p.column) - Math.abs(b - p.column))
    const free = [column, ...across].find((c) => !text(row, c) && (forPictures(c) || sideways(row)))
    if (free !== undefined) rows.get(row)![free] = value
    else if (row > head) beside.set(row, [...beside.get(row) ?? [], value])
    else left++
  }
  const extra = Math.max(0, ...[...beside.values()].map((b) => b.length))
  for (let i = 0; i < extra; i++) rows.get(head)![end + i] = extra > 1 ? `照片 ${i + 1}` : '照片'
  for (const [row, values] of beside) values.forEach((v, i) => { rows.get(row)![end + i] = v })
  return left
}
