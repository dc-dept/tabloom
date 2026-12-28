// CSV 的解析、輸出與欄位類型判斷；沒有相依套件，前後端都能用。
import type { EditableKind } from './types.ts'

/** 依第一行判斷分隔符號，支援逗號、分號與 Tab。 */
function detectDelimiter(text: string) {
  const counts = new Map([[',', 0], ['\t', 0], [';', 0]])
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1)
  }
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
}

/** 指定分隔符號時（例如貼上），空白的行也保留，位置才不會跑掉。 */
export function parseCsv(input: string, fixed?: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const delimiter = fixed ?? detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    cell = ''
    // 完全空白的行不算資料。
    if (fixed || row.some((c) => c.trim() !== '')) rows.push(row)
    row = []
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) { row.push(cell); cell = '' }
    else if (ch === '\n') endRow()
    else if (ch === '\r') { if (text[i + 1] !== '\n') endRow() }
    else cell += ch
  }
  if (cell !== '' || row.length) endRow()
  return rows
}

// 試算表會把這些開頭的文字當成公式執行，所以輸出時加上單引號；電話這類只有數字的不受影響。
const FORMULA = /^[=@\t\r]|^[+-](?![\d\s().-]*$)/

/** 複製到試算表用的格式。 */
export const toTsv = (rows: string[][]) =>
  rows.map((r) => r.map((c) => (/["\t\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join('\t')).join('\n')

export function csvLine(cells: (string | null)[], isText: boolean[]) {
  return cells.map((c, i) => {
    const v = c === null ? '' : isText[i] && FORMULA.test(c) ? `'${c}` : c
    return /[",\r\n;\t]|^\s|\s$/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
  }).join(',') + '\r\n'
}

/** 還原 csvLine 加上的單引號。 */
export const unescapeFormula = (v: string) => (v.startsWith("'") && FORMULA.test(v.slice(1)) ? v.slice(1) : v)

const TRUE = new Set(['true', 'yes', 'y', '1', '是', '✓', 'v'])
const FALSE = new Set(['false', 'no', 'n', '0', '否', '✗', 'x'])

/** 認得常見寫法；不認得時原樣回傳，交給後面的檢查回報。 */
export function normalizeCell(value: string, kind: string): string | null {
  const v = value.trim()
  if (kind === 'text' || kind === 'longtext') return value === '' ? null : unescapeFormula(value)
  if (v === '') return null
  if (kind === 'checkbox') return TRUE.has(v.toLowerCase()) ? 'true' : FALSE.has(v.toLowerCase()) ? 'false' : v
  if (kind === 'number') return /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v) ? v.replaceAll(',', '') : v
  return unescapeFormula(v)
}

const NUMBER = /^-?(0|[1-9]\d{0,14}|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?$/
const DATE = /^\d{4}[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])$/
const DATE_TIME = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/
const BOOLEAN = /^(true|false|yes|no|是|否)$/i

/** 所有值都符合才採用；0912 這類開頭是 0 的編號保留為文字。 */
export function guessKind(values: string[]): EditableKind {
  const filled = values.map((v) => v.trim()).filter(Boolean)
  const all = (pattern: RegExp) => filled.length > 0 && filled.every((v) => pattern.test(v))
  if (all(NUMBER)) return 'number'
  if (all(DATE)) return 'date'
  if (all(DATE_TIME)) return 'datetime'
  if (all(BOOLEAN)) return 'checkbox'
  return filled.some((v) => v.includes('\n') || v.length > 100) ? 'longtext' : 'text'
}

/** 補上空白的欄位名稱，並避開重複與系統使用的 id。 */
export function fieldNames(header: string[]) {
  const used = new Set(['id'])
  return header.map((raw, i) => {
    const base = raw.trim().replace(/\s+/g, ' ') || `欄位 ${i + 1}`
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`
    used.add(name)
    return name
  })
}
