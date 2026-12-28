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

export const splitCell = (v: string) => [...new Set(v.split(/[、,，;；\n]/).map((o) => o.trim()).filter(Boolean))]

/** 認得常見寫法；不認得時原樣回傳，交給後面的檢查回報。 */
export function normalizeCell(value: string, kind: string): string | null {
  const v = value.trim()
  if (kind === 'text' || kind === 'longtext') return value === '' ? null : unescapeFormula(value)
  if (v === '') return null
  if (kind === 'checkbox') return TRUE.has(v.toLowerCase()) ? 'true' : FALSE.has(v.toLowerCase()) ? 'false' : v
  if (kind === 'number') return /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v) ? v.replaceAll(',', '') : v
  // 選項之間用頓號、逗號或分號隔開都可以。
  if (kind === 'multi') return splitCell(unescapeFormula(v)).join('\n') || null
  return kind === 'person' ? v.toLowerCase() : unescapeFormula(v)
}

const NUMBER = /^-?(0|[1-9]\d{0,14}|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?$/
const DATE = /^\d{4}[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])$/
const DATE_TIME = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/
const BOOLEAN = /^(true|false|yes|no|是|否)$/i

/** Excel 算不出來的公式；判斷類型時不看，匯入前的檢查會列出來。 */
const FORMULA_ERROR = /^#(N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!)$/

/** 看起來是數字，其實是代號的欄位名稱：不會拿來加總，也不該加上千分位。 */
export const CODE_NAME = /號|碼$|統編|分機|電話|手機|傳真|郵遞區號|^(id|ext|tel|phone|code|zip)\.?$/i

/** 所有值都符合才採用；0912 這類開頭是 0 的編號，以及分機、工號這類代號保留為文字。 */
export function guessKind(values: string[], name = ''): EditableKind {
  const filled = values.map((v) => v.trim()).filter((v) => v && !FORMULA_ERROR.test(v))
  const all = (pattern: RegExp) => filled.length > 0 && filled.every((v) => pattern.test(v))
  // 從 1 開始數的是流水號，當成文字的話 10 會排在 2 前面。
  if (all(NUMBER)) return CODE_NAME.test(name.trim()) && !filled.includes('1') ? 'text' : 'number'
  if (all(DATE)) return 'date'
  if (filled.length > 0 && filled.every((v) => DATE_TIME.test(v) || DATE.test(v))) return 'datetime'
  if (all(BOOLEAN)) return 'checkbox'
  return filled.some((v) => v.includes('\n') || v.length > 100) ? 'longtext' : 'text'
}

const filledCells = (row: string[]) => row.filter((c) => c.trim() !== '').length

/** 欄位名稱在第幾列：略過上面的標題與說明，它們通常只填了一兩格。 */
export function guessHeader(rows: string[][]) {
  const top = rows.slice(0, 10).map(filledCells)
  return Math.max(0, top.findIndex((n) => n > Math.max(...top) / 2))
}

/** 分成欄位名稱與資料；每一列補到一樣長，去掉整欄空白的欄位。 */
export function splitHeader(all: string[][], at: number) {
  const [header = [], ...rows] = all.slice(at)
  const used = new Set<number>()
  for (const r of [header, ...rows]) r.forEach((c, i) => { if (c.trim() !== '') used.add(i) })
  const columns = [...used].sort((a, b) => a - b)
  return { header: columns.map((c, i) => header[c]?.trim() || `欄位 ${i + 1}`), rows: rows.map((r) => columns.map((c) => r[c] ?? '')) }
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
