// CSV 的解析、輸出與欄位類型判斷；沒有相依套件，前後端都能用。
import { refHash } from '../row/pictures.ts'
import { fileNames } from '../row/files.ts'
import type { EditableKind, FieldKind } from '../types.ts'
import { TIMES, isNothing, markPair, readDate, readMark, readNumber } from '../row/values.ts'

/** 哪個分隔符號讓最多行分成一樣多格；上面的標題或說明不影響。 */
function detectDelimiter(text: string) {
  let best = { mark: ',', score: 0 }
  for (const mark of [',', '\t', ';', '|']) {
    const widths = new Map<number, number>()
    for (const r of parseCsv(text.slice(0, 200_000), mark)) if (r.length > 1) widths.set(r.length, (widths.get(r.length) ?? 0) + 1)
    const score = Math.max(0, ...[...widths].map(([w, n]) => n * (1 + w / 1000)))
    if (score > best.score) best = { mark, score }
  }
  return best.mark
}

/** 空白的行也保留，才看得出中間隔開的是另一份表格。 */
export function parseCsvLines(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  // Excel 用這一行指定分隔符號。
  const given = /^sep=(.)\r?\n/i.exec(text)
  return parseCsv(given ? text.slice(given[0].length) : text, given?.[1] ?? detectDelimiter(text))
    // ="0012" 是為了讓 Excel 留住開頭的 0。
    .map((r) => r.map((c) => /^="(.*)"$/s.exec(c)?.[1] ?? c))
}

/** 指定分隔符號時（例如貼上），空白的行也保留，位置才不會跑掉。 */
export function parseCsv(input: string, fixed?: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const delimiter = fixed ?? detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false, opened = 0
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
    } else if (ch === '"' && cell === '') { quoted = true; opened = i }
    else if (ch === delimiter) { row.push(cell); cell = '' }
    else if (ch === '\n') endRow()
    else if (ch === '\r') { if (text[i + 1] !== '\n') endRow() }
    else cell += ch
  }
  // 引號忘了關：後面整份會變成一格，所以不當成引號。
  if (quoted && cell.includes('\n')) return parseCsv(text.slice(0, opened) + text.slice(opened + 1), delimiter).filter((r) => fixed || r.some((c) => c.trim() !== ''))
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

export const splitCell = (v: string) => [...new Set(v.split(/[、,，;；\n]/).map((o) => o.trim()).filter(Boolean))]

const DATE = /^\d{4}[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])$/
const DATE_TIME = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/

/** 名稱看得出是日期的欄位，1130501 這種寫法也當成日期。 */
const DATE_NAME = /日期?$|出生|生日|日期|時間|期限|到職|離職|效期|有效|到期|date|day$|deadline/i

/** 認得常見寫法；不認得時原樣回傳，交給後面的檢查回報。 */
export function normalizeCell(value: string, kind: string): string | null {
  const v = value.trim()
  if (kind === 'text' || kind === 'longtext') return value === '' ? null : unescapeFormula(value)
  if (v === '') return null
  if (kind === 'checkbox') { const m = readMark(v); return m === null ? (isNothing(v) ? null : v) : String(m) }
  if (kind === 'number') return readNumber(v.replace(/^0+(?=\d+$)/, ''), true)?.value ?? (isNothing(v) ? null : v)
  if (kind === 'date' || kind === 'datetime') {
    const d = readDate(v, { sure: true })
    return (kind === 'date' ? d?.replace(/ 00:00$/, '') : d) ?? (isNothing(v) ? null : v)
  }
  // 選項之間用頓號、逗號或分號隔開都可以。
  if (kind === 'multi') return splitCell(unescapeFormula(v)).join('\n') || null
  return kind === 'person' ? v.toLowerCase() : unescapeFormula(v)
}

/** 同一個單位的兩種寫法。 */
const SAME_UNIT: Record<string, string> = { 公分: 'cm', 公尺: 'm', 公里: 'km', 公斤: 'kg', 公克: 'g', 毫克: 'mg', 公升: 'l' }

const BOOLEAN = /^(true|false|yes|no|是|否)$/i
/** 代號與很長的編號照原樣留著。 */
const LONG = /^\d{16,}$/

/** Excel 算不出來的公式；判斷類型時不看，匯入前的檢查會列出來。 */
export const FORMULA_ERROR = /^#(N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA)$/

/** 通常不會重複、可以代表一筆資料的欄位名稱。 */
export const KEY_NAME = /編號|代號|工號|料號|統編|帳號|email|信箱/i

/** 看起來是數字，其實是代號的欄位名稱：不會拿來加總，也不該加上千分位。 */
export const CODE_NAME = /診間(?!數)|^(工廠|廠別|倉別|庫別)$|單據$|(?<!鞋)號(?![\u4e00-\u9fff])|號[碼次別牌]|碼$|統編|分機|電話(?!問安|訪|諮詢|關懷|費|數|量|通數)|手機|門號|傳真|[a-z]\s*no\.?$|郵遞區號|[\u4e00-\u9fff]\s?ID$|班級(?!數)|員編|齒位|階層|年月$|房間|病房|床位|座位(?=號|$)|教室(?![\u4e00-\u9fff])|會議室$|會計科目|^科目$|^isbn|^(id|ext|tel|phone|code|zip)\.?$/i

/** 尺寸與規格的單位不能拿掉。 */
const SPEC = /^(?!.*(重量|數量|價)).*(量級|規格|尺寸|型號|容量|厚度|記憶體|螢幕|硬碟)|^(size|spec|model)/i

/** 20270409 整欄都是真的日期；沒有欄位名稱的舊系統檔案，1070515 也算，但一路遞增的可能是編號。 */
const packedDates = (values: string[], label: string) => values.length > 2 && values.every((v) => readDate(v, { sure: true }))
  && (values.every((v) => /^(19|20)\d{6}$/.test(v)) || /^(欄位 \d+)?$/.test(label) && values.length > 4 && values.every((v) => /^[01]\d{6}$/.test(v)) && new Set(values).size > 2)

/** 3.2M、950K 是金額或數量；4K、10K 也可能是解析度、組別，看欄位名稱決定。 */
const SHORTENED = /金額|單價|數量|預算|營收|業績|營業額|成本|費用|花費|曝光|點擊|觸及|瀏覽|流量|人次|下載|moq|qty|amount|price|cost|budget|revenue|views|clicks/i
/** 固定寬度的舊系統檔案，數量前面會補 0。 */
const QUANTITY = /數量|數$|金額|單價|qty|quantity|amount/i

/** 所有值都符合才採用；0912 這類開頭是 0 的編號，以及分機、工號這類代號保留為文字。 */
export function guessKind(values: string[], name = ''): EditableKind {
  const written = values.map((v) => v.trim()).filter((v) => v && !FORMULA_ERROR.test(v))
  const filled = written.filter((v) => !isNothing(v))
  if (filled.length > 0) {
    if (filled.every((v) => fileNames(v))) return 'file'
    // 大多是圖片，偶爾寫「待補」，還是圖片欄位。
    if (filled.filter((v) => refHash(v)).length * 2 > filled.length) return 'image'
    // 「手機 購入價」說的是購入價，不是手機號碼。
    const label = name.trim().replace(/^手機\s+(?=\S*(價|保固|金額|費|數|日)$)/, '')
    // 計費月份 11301 是 113 年 1 月。
    // (1)、(2)、(3) 是分項，不是負數。
    if (filled.length > 1 && filled[0] === '(1)' && filled.every((v) => /^\(\d{1,2}\)$/.test(v))) return 'text'
    if (/月份?$/.test(label) && filled.length > 1 && filled.every((v) => /^1\d\d(0[1-9]|1[0-2])$/.test(v))) return 'text'
    // 打卡機的 0830、1730。
    if (/上班|下班|簽到|簽退|打卡|時間$/.test(label) && filled.every((v) => /^([01]\d|2[0-3])[0-5]\d$/.test(v))) return 'text'
    // 車次 1105 是代號；「車次 3」是跑了幾趟。
    const code = CODE_NAME.test(label) || /[車班航]次$/.test(label) && filled.every((v) => /^\d{3,}$/.test(v))
    // 53/5/2、50/2/17：前面不可能是月或日，整欄都是民國年的日期。
    const roc = filled.length > 3 && filled.every((v) => Number(/^(\d{2})([/.])\d{1,2}\2\d{1,2}$/.exec(v)?.[1]) > 39)
    // 名稱說是日期，內容也全部看得懂，才把 1130501 當成日期。
    // 大多是 115/1/30，偶爾寫成 1150130，也是日期。
    const mostly = filled.length > 3 && filled.filter((v) => readDate(v)).length >= filled.length * 0.6
    const dates = filled.map((v) => readDate(v, { sure: (DATE_NAME.test(label) && !/[薪金費]\S?$/.test(label) || mostly || roc || packedDates(filled, label)) && !code }))
    // 系統匯出的日期常帶著 00:00:00。
    if (dates.every((d) => d !== null)) return dates.some((d) => d!.length > 10 && !d!.endsWith(' 00:00')) || dates.every((d) => d!.length > 10) && filled.some((v) => !/[ T]0?0:00(:00)?/.test(v)) ? 'datetime' : 'date'
    if (filled.every((v) => DATE_TIME.test(v) || DATE.test(v))) return 'datetime'
    const padded = QUANTITY.test(label) && filled.every((v) => /^\d+$/.test(v))
    const strict = filled.map((v) => readNumber(padded ? v.replace(/^0+(?=\d)/, '') : v))
    // 沒看過的單位，整欄每一格都寫著同一個才算。
    const loose = strict.some((n) => n === null) && filled.length > 1 ? filled.map((v) => readNumber(v, true)) : strict
    const amounts = (loose.every((n) => n?.unit && n.unit === loose[0]!.unit) ? loose : strict).map((n) => n && { ...n, unit: SAME_UNIT[n.unit.toLowerCase()] ?? n.unit })
    // 幣別不同不能加在一起；單位不同也是。
    // 項次 1.1、1.10，版本 2.0：不是小數。
    const outline = /項次|編號|章節|版本|韌體|version|firmware|wbs/i.test(label) && filled.some((v) => /^\d+\.\d+$/.test(v))
    const shortened = amounts.some((n) => n && /^[KkM]$/.test(n.unit)) && !SHORTENED.test(label)
    if (!outline && !shortened && amounts.every((n) => n !== null) && !(SPEC.test(label) && amounts.some((n) => n!.unit)) && new Set(amounts.map((n) => n!.money)).size === 1 && new Set(amounts.flatMap((n) => (n!.unit && !(n!.unit in TIMES) ? [n!.unit] : []))).size <= 1 && !filled.some((v) => LONG.test(v)) && !(filled.length > 1 && filled.every((v) => /^\d{10,}$/.test(v) && v.length === filled[0]!.length))) {
      // 從 1 開始數的是流水號，當成文字的話 10 會排在 2 前面。
      if (!code || filled.includes('1') && filled.every((v) => /^\d+$/.test(v))) return 'number'
    }
    if (written.every((v) => BOOLEAN.test(v)) || markPair(filled) && !(/^(欄位 \d+)?$/.test(label) && written.every((v) => v === '★'))) return 'checkbox'
  }
  return written.some((v) => v.includes('\n') || v.length > 100) ? 'longtext' : 'text'
}

/** 每一欄的類型；「1 日」到「31 日」這種同一組的欄位要一起看，有一欄不是打勾，其他欄也不算。 */
export function guessKinds(header: string[], rows: string[][]): EditableKind[] {
  const kinds = header.map((h, i) => guessKind(rows.map((r) => r[i]!), h))
  const family = (h: string) => (/[（(]\d+\D{0,3}[)）]$/.test(h) ? `#${h.replace(/^.*[（(]\d+/, '')}` : /\d/.test(h) ? h.replace(/\d+/g, '#').replace(/[一二三四五六日]$/, '') : null)
  return kinds.map((k, i) => {
    const mine = family(header[i]!)
    // 9 月還沒有資料時，和 1 月到 8 月一樣。
    if (mine && rows.every((r) => !r[i])) {
      const others = new Set(kinds.filter((_, j) => family(header[j]!) === mine && rows.some((r) => r[j])))
      return others.size === 1 ? [...others][0]! : k
    }
    return k === 'checkbox' && mine && kinds.some((other, j) => other === 'text' && family(header[j]!) === mine && rows.some((r) => markPair([r[j]!]))) ? 'text' : k
  })
}

const SORT_NAME = /狀態|進度|階段|類別|分類|類型|種類|部門|單位|用途|等級|優先|性別|葷素|桌次|組別|班別|梯次|樓層|地區|地點|廠商|供應商|判定|結果|幣別|嚴重|尺寸|尺碼|血型|領取|補償/
/** 檢查與測試的結果，不管欄位叫什麼名字（v1.0、第一次）。 */
const VERDICT = /^(pass(ed)?|fail(ed)?|ok|ng|n\/?t|合格|不合格|通過|未通過|正常|異常|待測|未測)$/i

/** 建立新表時用的類型：名稱是分類、內容又只有幾種的欄位，直接當成單選，才能勾選篩選、做成看板。第一欄通常是每一筆的名稱，不算。 */
export function kindsForNew(header: string[], rows: string[][]): EditableKind[] {
  return guessKinds(header, rows).map((kind, i) => {
    const filled = rows.map((r) => r[i]!.trim()).filter(Boolean), different = new Set(filled)
    if (kind !== 'text' || i === 0 || !SORT_NAME.test(header[i]!) && !(different.size > 1 && [...different].every((v) => VERDICT.test(v)))) return kind
    // 「狀態」「類別」一定是挑的，剛開始只有兩三筆時也一樣；不然排不成看板。
    if (/狀態|階段|類別|分類/.test(header[i]!) && filled.length > 0 && filled.length < 5 && filled.every((v) => v.length <= 8 && !/[\d、,，]/.test(v))) return 'select'
    return filled.length >= 5 && different.size <= 12 && different.size <= filled.length / 2 && [...different].every((v) => v.length <= 20) ? 'select' : kind
  })
}

/**
 * 用哪一欄代表一筆資料：有姓名、名稱就用它，否則是第一個文字欄位。
 * 名冊常把工號放在最前面，但認人要看姓名。
 */
export function labelFieldOf(fields: { name: string; kind: FieldKind }[]): string | null {
  const texts = fields.filter((f) => f.kind === 'text' || f.kind === 'longtext').map((f) => f.name)
  const first = texts[0]
  if (first === undefined) return null
  return texts.find((n) => /^(姓名|名字|名稱|品名|標題|name|title)$/i.test(n.trim()))
    ?? (CODE_NAME.test(first.trim()) ? texts.find((n) => /(姓名|名稱|品名|標題)$/.test(n.trim())) : undefined) ?? first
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
