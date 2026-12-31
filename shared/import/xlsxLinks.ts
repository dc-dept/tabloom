// Excel 活頁簿裡看得出資料從哪裡來的線索：公式、名稱、「表格」、樞紐分析表與連到別的檔案。
// 和讀內容（xlsx.ts）分開，平常匯入一份檔案時不必多讀一遍。
import { shapeOf } from './excelFormula.ts'
import { ATTR, openZip, relations, safely, walk, type Zip } from './xlsx.ts'

/** 列從 1 開始，欄從 0 開始，和 Grid 的 lines、columns 相同。 */
export interface Block { top: number; left: number; bottom: number; right: number }
export interface Pivot {
  at: Block
  /** 從哪裡彙總；null 是資料模型或外部資料庫。 */
  from: { book?: string; sheet?: string; name?: string; block?: Block } | null
  rows: string[]; columns: string[]; values: { field: string; op: string }[]
  /** 只看其中一部分，或把日期合成月份，沒有辦法直接照做。 */
  special: boolean
}
export interface SheetLinks {
  name: string
  /** 每一格的公式，整理成同一種寫法。 */
  cells: { row: number; column: number; shape: string }[]
  tables: { name: string; at: Block; columns: string[]; /** 由查詢帶進來的。 */ query: boolean }[]
  pivots: Pivot[]
}
export interface BookLinks { sheets: SheetLinks[]; /** 名稱 → 它代表的公式。 */ names: Map<string, string>; /** [1]、[2] 各是哪個檔案。 */ books: string[] }

export function blockOf(ref: string): Block | null {
  const [a, b = a] = ref.replaceAll('$', '').split(':').map((s) => /^([A-Z]+)(\d+)$/i.exec(s))
  if (!a || !b) return null
  const at = (m: RegExpExecArray) => { let n = 0; for (const ch of m[1]!.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
  return { top: Number(a[2]), left: at(a), bottom: Number(b[2]), right: at(b) }
}
export const inside = (b: Block, row: number, column: number) => row >= b.top && row <= b.bottom && column >= b.left && column <= b.right

function readCells(xml: string): SheetLinks['cells'] {
  const cells: SheetLinks['cells'] = []
  if (!/<(?:\w+:)?f[\s>/]/.test(xml)) return cells
  /** 往下拉的公式 Excel 只存一次，其他格只寫編號。 */
  const shared = new Map<string, { text: string; row: number; column: number; shapes: Map<number, string> }>()
  const known = new Map<string, string>()
  const same = (s: string) => { const k = known.get(s); if (k !== undefined) return k; known.set(s, s); return s }
  let [row, column] = [0, -1]
  let kind = '', id = '', block: Block | null = null
  walk(xml, (tag, attr) => {
    if (tag === 'row') { row = Number(attr(ATTR.r!) ?? row + 1); column = -1 }
    else if (tag === 'c') { const at = blockOf(attr(ATTR.r!) ?? ''); column = at?.left ?? column + 1; if (at) row = at.top }
    else if (tag === 'f') { kind = attr(ATTR.t!) ?? ''; id = attr(ATTR.si!) ?? ''; block = blockOf(attr(ATTR.ref!) ?? '') }
  }, (tag, text) => {
    if (tag !== 'f') return
    if (kind === 'shared') {
      if (text) shared.set(id, { text, row, column, shapes: new Map() })
      const from = shared.get(id)
      if (!from) return
      const across = column - from.column
      if (!from.shapes.has(across)) from.shapes.set(across, same(shapeOf(from.text, from.row, across)))
      cells.push({ row, column, shape: from.shapes.get(across)! })
      return
    }
    const shape = same(shapeOf(text, row))
    // 一個公式填滿一整塊時，其他格只有結果。
    if ((kind === 'array' || kind === 'dataTable') && block && (block.bottom - block.top + 1) * (block.right - block.left + 1) <= 1_000_000) {
      for (let r = block.top; r <= block.bottom; r++) for (let c = block.left; c <= block.right; c++) cells.push({ row: r, column: c, shape })
    } else if (text) cells.push({ row, column, shape })
  })
  return cells
}

async function readPivot(zip: Zip, path: string): Promise<Pivot | null> {
  const xml = await zip(path), cache = [...(await relations(zip, path)).values()].find((l) => l.type === 'pivotCacheDefinition')
  const from = cache && await zip(cache.path)
  if (!xml || !from) return null
  const fields: string[] = []
  let source: Pivot['from'] = null, special = false, group = false
  const outer = await relations(zip, cache.path)
  walk(from, (tag, attr) => {
    if (tag === 'cacheField') { fields.push(attr(ATTR.name!) ?? ''); group = false }
    else if (tag === 'fieldGroup') group = true
    else if (tag === 'worksheetSource') {
      const book = outer.get(attr(ATTR.id!) ?? '')?.url, name = attr(ATTR.name!), sheet = attr(ATTR.sheet!)
      source = { ...(book && { book }), ...(sheet && { sheet }), ...(name && { name }), block: blockOf(attr(ATTR.ref!) ?? '') ?? undefined }
    }
    if (group) special = true
  }, () => {})
  let at: Block | null = null, part = ''
  const rows: string[] = [], columns: string[] = [], values: Pivot['values'] = []
  walk(xml, (tag, attr) => {
    if (tag === 'location') at = blockOf(attr(ATTR.ref!) ?? '')
    else if (['rowFields', 'colFields', 'pivotFields', 'filters'].includes(tag)) part = tag
    // -2 是「數值」自己排成一欄，不是資料裡的欄位。
    else if (tag === 'field') { const x = Number(attr(ATTR.x!)); if (x >= 0) (part === 'rowFields' ? rows : columns).push(fields[x] ?? '') }
    else if (tag === 'pageField') special = true
    else if (tag === 'filter' || tag === 'item' && /^(1|true)$/.test(attr(ATTR.h!) ?? '')) special = true
    else if (tag === 'dataField') values.push({ field: fields[Number(attr(ATTR.fld!))] ?? '', op: attr(ATTR.subtotal!) ?? 'sum' })
  }, () => {})
  return at && { at, from: source, rows, columns, values, special }
}

/** 只有 .xlsx 與 .xlsm 存得下這些；其他格式回傳 null。 */
export const readLinks = (bytes: Uint8Array<ArrayBuffer>): Promise<BookLinks | null> => safely(async () => {
  const zip = openZip(bytes)
  const main = [...(await relations(zip, '')).values()].find((l) => l.type === 'officeDocument')?.path
  const workbook = main?.endsWith('.xml') ? await zip(main) : null
  if (!workbook) return null
  const parts = await relations(zip, main!)
  const names = new Map<string, string>(), outside: string[] = [], sheets: { name: string; path: string }[] = []
  let defined = ''
  walk(workbook, (tag, attr) => {
    if (tag === 'sheet') { const part = parts.get(attr(ATTR.id!) ?? ''); if (part?.type === 'worksheet') sheets.push({ name: attr(ATTR.name!) ?? '', path: part.path }) }
    else if (tag === 'externalReference') outside.push(parts.get(attr(ATTR.id!) ?? '')?.path ?? '')
    else if (tag === 'definedName') defined = attr(ATTR.name!) ?? ''
  }, (tag, text) => { if (tag === 'definedName' && !defined.startsWith('_xlnm.')) names.set(defined.toLowerCase(), shapeOf(text, 1)) })
  const books = await Promise.all(outside.map(async (path) => {
    const urls = path ? [...(await relations(zip, path)).values()].map((l) => l.url) : []
    return urls[0] ?? ''
  }))
  return {
    names, books,
    sheets: await Promise.all(sheets.map(async ({ name, path }) => {
      const xml = await zip(path) ?? '', more = [...(await relations(zip, path)).values()]
      const tables = await Promise.all(more.filter((l) => l.type === 'table').map(async (l) => {
        let table: SheetLinks['tables'][number] | null = null
        walk(await zip(l.path) ?? '', (tag, attr) => {
          if (tag === 'table') { const at = blockOf(attr(ATTR.ref!) ?? ''); if (at) table = { name: attr(ATTR.displayName!) ?? attr(ATTR.name!) ?? '', at, columns: [], query: false } }
          else if (tag === 'tableColumn') table?.columns.push(attr(ATTR.name!) ?? '')
        }, () => {})
        if (table) (table as SheetLinks['tables'][number]).query = [...(await relations(zip, l.path)).values()].some((x) => x.type === 'queryTable')
        return table as SheetLinks['tables'][number] | null
      }))
      const pivots = await Promise.all(more.filter((l) => l.type === 'pivotTable').map((l) => readPivot(zip, l.path)))
      return { name, cells: readCells(xml), tables: tables.filter((t) => t !== null), pivots: pivots.filter((p) => p !== null) }
    })),
  }
})
