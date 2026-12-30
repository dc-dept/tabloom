import { CODE_NAME } from '../../shared/csv.ts'
import { dateText, groupDigits, numberText } from '../../shared/look.ts'
import { fileNames } from '../../shared/files.ts'
import { withoutRefs } from '../../shared/pictures.ts'
import { noStars, totalLabel } from '../../shared/report.ts'
import { opNeedsValue, type Condition, formulaText, splitMulti, type CellValue, type EditableKind, type Field, type FieldKind, type Filter, type FilterOp, type Rollup, type Row, type Table, type Total } from '../../shared/types.ts'

export { noStars, totalLabel }

export const KIND_LABEL: Record<FieldKind, string> = {
  text: '單行文字', longtext: '多行文字', number: '數字', checkbox: '勾選（是或否）', date: '日期',
  datetime: '日期時間', select: '單選（從自己列的選項挑一個）', multi: '複選（可以挑好幾個選項）', person: '人員（只能挑有 tabloom 帳號的同事）', image: '圖片（上傳、拍照或貼上）', file: '附件（PDF、Word、規格書等檔案）', link: '從另一張表挑一筆', links: '從另一張表挑好幾筆', other: '其他（唯讀）', masked: '管理者把內容遮住了，只看得到一部分',
}

const KIND_ICON: Record<FieldKind, string> = {
  text: 'A', longtext: '¶', number: '#', checkbox: '✓', date: '日', datetime: '時', select: '◉', multi: '☰', person: '人', image: '▣', file: '⎘', link: '⇄', links: '⇶', other: '…', masked: '▒',
}

/** 不是自己填的欄位，用不同的符號與說明。 */
export const fieldIcon = (f: Field) => (f.formula ? '＝' : f.lookup ? '↗' : f.rollup ? 'Σ' : KIND_ICON[f.kind])
export const fieldText = (f: Field) => (f.formula ? `自動計算：${formulaText(f.formula)}`
  : f.lookup ? `從「${f.lookup.link}」帶出來的「${f.lookup.field}」` : f.rollup ? rollupText(f.rollup, f.kind) : KIND_LABEL[f.kind])
/** 統計欄自己取了名字，看不出只算今年或某一種時，要另外寫出來，不能只放在滑鼠移過去才看得到的說明裡。 */
export const onlyText = ({ name, rollup }: Pick<Field, 'name' | 'rollup'>) => {
  const { during, only } = rollup ?? {}
  const when = during && ![during.value, during.value.replace(/^這(個|一)?/, '本')].some((w) => name.includes(w)) ? during.value : ''
  const which = !only || name.includes(only.value === 'true' || only.value === 'false' ? only.field : only.value) ? '' : only.value === 'true' ? `「${only.field}」的` : only.value === 'false' ? `沒有「${only.field}」的` : `「${only.value}」的`
  return when || which ? `只算${when}${which || '的'}` : ''
}
/** 欄位名稱；上面那種的後面加上算的是哪些。 */
export const fullName = (f: Pick<Field, 'name' | 'rollup'>) => { const only = onlyText(f); return only ? `${f.name}（${only}）` : f.name }
const rollupText = ({ table, total, during, only }: Rollup, kind: FieldKind) => {
  const which = `${during?.value ?? ''}${!only ? '' : only.value === 'true' || only.value === 'false' ? `${only.value === 'true' ? '勾了' : '沒有勾'}「${only.field}」的` : `「${only.field}」是「${only.value}」的`}`
  return total ? `「${table}」裡${which}「${total.field}」的${totalLabel(total.op, kind)}` : `「${table}」裡${which}有幾筆`
}

export const KINDS: EditableKind[] = ['text', 'longtext', 'number', 'select', 'multi', 'person', 'checkbox', 'date', 'datetime', 'image', 'file', 'link', 'links']

export const sortLabel = (kind: FieldKind, desc: boolean) => (kind === 'date' || kind === 'datetime' ? desc ? '從晚到早' : '從早到晚' : desc ? '由大到小' : '由小到大')

const TEXT_OPS: Record<FilterOp, string> = {
  contains: '包含', notContains: '不包含', is: '是', isNot: '不是', oneOf: '是其中一個（用、隔開）',
  gt: '大於', gte: '大於或等於', lt: '小於', lte: '小於或等於',
  isTrue: '已勾選', isFalse: '未勾選', empty: '是空白', notEmpty: '不是空白',
  during: '在這段時間裡', notDuring: '不在這段時間裡（還沒填的也算）', within: '幾天內到期（含已過期）', past: '已經過了（今天以前）', isMe: '是我自己',
}
const DATE_OPS: Partial<Record<FilterOp, string>> = { gt: '晚於', gte: '從這天起', lt: '早於', lte: '到這天為止' }

export const opLabel = (op: FilterOp, kind: FieldKind) =>
  (kind === 'date' || kind === 'datetime' ? DATE_OPS[op] : undefined) ?? TEXT_OPS[op]

/** 可以選顯示方式的欄位。 */
export const canDress = (f: Field) => ['number', 'date', 'datetime', 'select', 'multi'].includes(f.kind) && !f.primaryKey
export const dressLabel = (f: Field) => (f.options ? '標籤的顏色' : f.kind === 'number' ? '顯示成金額、百分比…' : '日期的寫法')

export const totalText = (field: Field, total: Total, value: string | null | undefined) =>
  value === undefined ? '' : ['checked', 'filled', 'empty'].includes(total) ? `${groupDigits(value ?? '0')} 筆`
    : display({ ...field, look: noStars(field.look) }, { id: null, values: { [field.name]: value }, labels: {} }) || '－'

const dateTime = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

/** 連到的每一筆的名稱，和編號的順序相同。 */
export const linkedNames = (field: Field, row: Row) => {
  if (row.labels[field.name] === undefined) return splitMulti(row.values[field.name])
  const names = splitMulti(row.labels[field.name])
  return splitMulti(row.values[field.name]).map((id, i) => names[i] || `#${id}`)
}

export function display(field: Field, row: Row): string {
  const v = row.values[field.name]
  if (v === null || v === undefined) return ''
  switch (field.kind) {
    // 剛從打字改成用挑的、還沒重新讀取時，內容仍然是原本打的字。
    case 'link': return row.labels[field.name] === undefined ? String(v) : row.labels[field.name] || `#${v}`
    case 'links': return linkedNames(field, row).join('、')
    case 'number': return !field.look && CODE_NAME.test(field.name) ? String(v) : numberText(String(v), field.look)
    case 'date': return dateText(String(v), field.look)
    case 'datetime': {
      const d = new Date(String(v))
      if (Number.isNaN(d.getTime())) return String(v)
      return field.look?.style ? `${dateText(toLocalInput(String(v)).slice(0, 10), field.look)} ${toLocalInput(String(v)).slice(11)}` : dateTime.format(d)
    }
    case 'multi': return String(v).replaceAll('\n', '、')
    // 代號對人沒有意義；畫得出圖的地方會另外畫。
    case 'file': return fileNames(v)
    case 'image': return withoutRefs(String(v))
    default: return String(v)
  }
}

/** 離今天還有幾天，以日曆上的日期計算；負數是已經過了。 */
export function daysLeft(field: Field, v: CellValue | undefined, now = new Date()): number | null {
  if (!v) return null
  const d = field.kind === 'datetime' ? new Date(String(v)) : null
  const [year, month, day] = d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : String(v).split('-').map(Number)
  const days = Math.round((Date.UTC(year!, month! - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000)
  return Number.isNaN(days) ? null : days
}
export const daysText = (days: number) => (days === 0 ? '今天' : days > 0 ? `剩 ${days} 天` : `過了 ${-days} 天`)

/** 複製到試算表的內容：數字不加千分位，日期不加星期，才能直接計算。 */
export const copyText = (field: Field, row: Row) =>
  field.kind === 'checkbox' ? (row.values[field.name] === true ? 'TRUE' : 'FALSE')
    // 圖片與附件複製的是代號，貼到別格還是同一個。
    : field.kind === 'number' || field.kind === 'image' || field.kind === 'file' ? String(row.values[field.name] ?? '') : display({ ...field, look: undefined }, row)

/** 這一欄為什麼不能改；內容遮住的和自動算的，原因不一樣。 */
export const whyFixed = (f: Field) =>
  f.kind === 'masked' ? `「${f.name}」的內容遮住了，你不能修改` : `「${f.name}」是自動產生的，不能直接改`

/** timestamptz 轉成 <input type="datetime-local"> 要的本地時間。 */
export function toLocalInput(v: CellValue): string {
  const d = new Date(String(v ?? ''))
  if (v === null || Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const fromLocalInput = (s: string) => {
  const d = new Date(s)
  return s && !Number.isNaN(d.getTime()) ? d.toISOString() : ''
}

/** 「操作說明書 https://…」：網址前面寫的是名稱，畫面上只顯示名稱，網址不佔位子。存的還是一般文字，匯出和串接都看得懂。 */
export function namedLink(field: Field, v: CellValue | undefined): { name: string; url: string } | null {
  const m = field.kind === 'text' && typeof v === 'string' ? /^([^\n]{1,60}?)[ \t\u3000]+(https?:\/\/\S+)$/i.exec(v.trim()) : null
  return m && !/https?:\/\//i.test(m[1]!) ? { name: m[1]!, url: m[2]! } : null
}
/** 整格是網址、Email 或電話時，回傳可以打開的連結。 */
export function linkOf(field: Field, v: CellValue | undefined): string | null {
  if (field.kind !== 'text' && field.kind !== 'longtext' || typeof v !== 'string') return null
  const t = namedLink(field, v)?.url ?? v.trim()
  if (/^(https?:\/\/|www\.)[^\s]+$/i.test(t)) return /^www\./i.test(t) ? `https://${t}` : t
  // 編號也常是一串數字，欄位名稱說是電話才算。
  if (/電話|手機|行動/.test(field.name) && /^\+?[\d\s()-]{7,}$/.test(t)) return `tel:${t.replace(/[^\d+]/g, '')}`
  return /^[^\s@:/?]+@[^\s@:/?]+\.[^\s@:/?]+$/.test(t) ? `mailto:${t}` : null
}

export const optionHue = (field: Field, value: string) => {
  const chosen = field.look?.colors?.[value]
  if (chosen !== undefined) return String(chosen)
  const i = field.options?.indexOf(value) ?? -1
  return i < 0 ? 'none' : String(i % 8)
}

/** Email 只顯示 @ 前面；有人同名時才顯示全部。 */
export function personName(field: Field, email: string) {
  const short = (e: string) => e.split('@')[0]!
  return field.options!.some((o) => o !== email && short(o) === short(email)) ? email : short(email)
}

/** 一張表只有備註是文字時（例如值班表），備註認不出是哪一筆，改用挑的那一欄，例如值班人。 */
export const titleField = ({ labelField, fields }: Pick<Table, 'labelField' | 'fields'>) =>
  labelField && !/^(備註|說明|備考|附註|註記)$/.test(labelField.trim()) ? labelField : fields.find((f) => f.kind === 'select' || f.kind === 'person')?.name ?? labelField

/** 稱呼一筆資料；by 是畫面上已經看得到的日期欄位，不用再說一次。 */
export const rowTitle = (table: Pick<Table, 'labelField' | 'fields'>, row: Row, by?: string) => {
  const name = titleField(table), said = (f: Field | undefined) => (f ? display(f, row) : '')
  const own = said(table.fields.find((f) => f.name === name))
  if (own && name === table.labelField) return own
  const day = said(table.fields.find((f) => f.kind === 'date' && f.name !== by && row.values[f.name]))
  // 沒填名稱的紀錄（領用人空白），用它連到的對象稱呼，才認得出是哪一筆。
  return own ? [day, own].filter(Boolean).join(' ') : Object.values(row.labels).find(Boolean) || day || '未命名'
}

/** 一組的名稱；label 是連結對象的名稱。 */
export const groupText = (field: Field, key: string | null, label: string | null) =>
  field.kind === 'checkbox' ? (key === 'true' ? '已勾選' : '未勾選') : key === null ? '（還沒填）'
    : display(field, { id: null, values: { [field.name]: key }, labels: { [field.name]: label } })

/** 篩選或限制的條件，用一句話說明。 */
/** 直接指定的那幾筆，例如剛改好的；不是就是 null。 */
export const pickedCount = (f: Filter, fields: Field[]) => (f.op === 'oneOf' && f.value && fields.find((x) => x.name === f.field)?.primaryKey ? f.value.split('、').length : null)
export const conditionText = ({ match, filters }: Condition, fields: Field[]) => filters.map((f) => {
  const field = fields.find((x) => x.name === f.field), picked = pickedCount(f, fields)
  if (picked) return `挑出來的 ${picked.toLocaleString()} 筆`
  if (f.than !== undefined) return `${f.field}${field ? opLabel(f.op, field.kind) : ''}「${f.than.field}」那一欄`
  if (f.op === 'oneOf' && field?.kind === 'select') return `${f.field}是「${f.value!.split('、').join('」或「')}」`
  if (f.op === 'within') return `${f.field} ${f.value} 天內到期`
  if (f.op === 'past') return `${f.field}已經過了`
  if (f.op === 'during' || f.op === 'notDuring') return `${f.field}${f.op === 'during' ? '是' : '不是'}「${f.value}」`
  return `${f.field}${field ? opLabel(f.op, field.kind) : ''}${opNeedsValue(f.op) ? `「${f.value}」` : ''}`
}).join(match === 'any' ? '，或 ' : '，而且 ')

/** 存好一筆後的提示：說出哪一筆、改成什麼，不必再打開確認。 */
export function savedText(title: string, changed: Field[], row: Row): string {
  const said = changed.map((f) => { const now = display(f, row); return !now ? `「${f.name}」改成空白` : now.length > 20 ? `改了「${f.name}」` : `「${f.name}」改成 ${now}` })
  return `已儲存${title ? `「${title}」` : ''}${!said.length ? '' : said.length > 2 ? `，改了 ${said.length} 個欄位` : `：${said.join('、')}`}`
}
