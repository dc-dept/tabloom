import type { Chapter, TourProgress } from './learn/tour.ts'
// 前後端共用的型別與欄位規則。
import type { DbState } from './database/registry.ts'

import type { AcrossConfig } from './view/across.ts'

import type { Sign } from './row/sign.ts'

import type { Display } from './account/theme.ts'
import type { Tidied } from './table/tidied.ts'
import { kindCan, kindsThatCan, type EditableKind, type FieldKind } from './table/kinds.ts'

export type { EditableKind, FieldKind }

export interface Field {
  name: string
  /** 建立表格的人寫的說明。 */
  note?: string
  kind: FieldKind
  /** PostgreSQL 的實際型別，例如 numeric 或 character varying(20)。 */
  pgType: string
  primaryKey: boolean
  /** 自動編號、產生欄位等，由資料庫決定值。 */
  readonly: boolean
  /** 新增資料時一定要填。 */
  required: boolean
  /** 單選與複選的選項；人員欄位則是可以挑選的成員。 */
  options?: string[]
  /** 選項來自 PostgreSQL enum，不能在這裡修改。 */
  fixedOptions?: boolean
  linkTable?: string
  /** 連到好幾筆時，配對存在這張表；from 是這邊的編號，to 是對方的。 */
  via?: { table: string; from: string; to: string; was?: number }
  /** 內容存在明細表的一格，例如「1月」：table 裡用 link 連到這一筆、by 是 at 的那一筆的 value。 */
  cell?: Cell
  /** 由其他欄位算出來的。 */
  formula?: Formula
  /** 算式用到別張表的內容，讀取時才算，資料庫裡沒有這一欄。near 只用到帶出來的，還可以再加總。 */
  live?: 'near' | 'far'
  /** 從連結對象帶出來的內容，只是顯示，資料仍然在對方的表格。 */
  lookup?: Lookup
  /** 統計有哪些資料連過來。 */
  rollup?: Rollup
  /** 只為這次查詢算的：從 from 到 to 相差幾天，兩邊是欄位名稱或固定的日期（at）。不會存起來。 */
  days?: { from: DayPoint; to: DayPoint }
  /** 只為這次查詢算的：把 of 這個文字欄位讀成數字（amounts.ts）。times 是要換算的單位：前面的幣別、後面的單位、乘上多少。 */
  amount?: { of: string; times: [string, string, number][] }
  /** 只為這次查詢算的：把這個文字欄位讀成日期（textDates.ts）。 */
  dated?: string
  /** 只為這次查詢加上的欄位，搜尋文字時不看。 */
  temporary?: true
  /** 管理的人選的顯示方式；資料本身不變。 */
  look?: Look
  /** 內容由 AI 看 from 那一欄產生（project.ts）；人還是可以改。 */
  ai?: { id: string; from: string }
  /** 機密：不給其他系統與 AI。own 是標在這一欄，made 是用到機密的欄位算出來或帶出來的。 */
  sealed?: 'own' | 'made'
}

export type DayPoint = { field: string } | { at: string }

/** 數字怎麼顯示：ratio 是 0.25 顯示成 25%，percent 是 25 顯示成 25%。bar 是 0 到 100 的進度條。 */
export type NumberStyle = 'plain' | 'percent' | 'ratio' | 'bar' | 'stars'
/** weekday 加上星期，roc 是民國年。 */
export type DateStyle = 'plain' | 'weekday' | 'roc'
export interface Look {
  style?: NumberStyle | DateStyle
  /** 固定顯示幾位小數；沒有就照原本的。 */
  decimals?: number
  /** 寫在數字前後，例如 NT$ 與「件」。 */
  prefix?: string
  unit?: string
  /** 選項的顏色，是 COLORS 的位置；沒選的依選項順序。 */
  colors?: Record<string, number>
}
/** 選項、上色與圖表共用的顏色。順序經過檢查，相鄰的兩色在色覺異常的人眼中也分得開，不要任意調換。 */
export const COLORS = ['藍', '橘', '青', '黃', '粉紅', '綠', '紫', '紅'] as const

/** 符合條件的資料標上顏色。 */
export interface Mark extends Filter {
  /** 還要同時符合的條件，例如過期了「而且」還沒處理。 */
  and?: Filter[]
  color: number
  /** 整列上色；否則只有這一格。 */
  row: boolean
  /** 這個顏色怎麼稱呼，例如「超過規格」；內容空白時也寫在格子裡，例如「還沒指定」。 */
  says?: string
}
/** 這個顏色的說法最多幾個字；要放得進格子裡。 */
export const MAX_SAYS = 12

/** 寫在同一格的幾個欄位，例如「最小 / 典型 / 最大」；每一欄仍然分開存。一欄最多在一組裡。 */
export interface FieldSet { id: string; name: string; /** 照寫出來的順序。 */ parts: SetPart[] }
/** before、after 是前後的字，例如「 / 」或「（±」與「）」。 */
export interface SetPart { field: string; before?: string; after?: string }
/** 一格最多幾段；再多就看不出哪個是哪個。 */
export const MAX_PARTS = 5

/** key 用來找出修改紀錄：原本就有的是那一欄改存之前的編號，後來加的是建立的時間。 */
export interface Cell { table: string; link: string; by: string; at: string; value: string; key: number }
/** link 是這張表的連結欄位，field 是對方的欄位。 */
export interface Lookup { link: string; field: string }
/** 從 table 用 link 連過來的資料；沒有 total 就是算筆數。 */
export interface Rollup {
  table: string
  link: string
  total?: { op: RollupOp; field: string }
  /** 只算這段時間的，例如今年；時區決定今天是哪一天。 */
  during?: { field: string; value: string; timeZone: string }
  /** 只算某一欄是這個內容的，例如「證照」是「急救人員」；勾選欄位的內容是 true 或 false。 */
  only?: { field: string; value: string }
}
/** 可以拿來只算其中一種的欄位。 */
export const canSingleOut = (f: Field) => !isBorrowed(f) && ['select', 'text', 'checkbox', 'person'].includes(f.kind)
/** 統計時可以只算哪一段。 */
export const ROLLUP_PERIODS = ['今年', '去年', '這一季', '上一季', '這個月', '上個月']
export type RollupOp = 'sum' | 'avg' | 'min' | 'max'
export const rollupOps = (f: Field): RollupOp[] => (f.cell || f.days || f.primaryKey ? [] : totalsFor(f.kind).filter((t) => t === 'sum' || t === 'avg' || t === 'min' || t === 'max'))
/** 內容在別張表，查詢時才取得，不是這張表的欄位。攤開的欄位（cell）雖然可以改，內容也不在這張表。 */
export const isBorrowed = (f: Field) => !!(f.lookup || f.rollup || f.cell || f.live || f.days || f.amount || f.dated)
/** 可以設定要負責人同意才能改的欄位；算出來與帶出來的跟著原本的那一欄。 */
export const canGate = (f: Field) => !!f.cell || (!isBorrowed(f) && !f.formula)
/** 可以從連結對象帶出來的欄位。對方也是帶出來或統計來的也可以，所以能一層一層往外接。 */
export const canLookUp = (f: Field) => !f.primaryKey && !f.cell && !f.days && !['other', 'masked', 'image', 'file'].includes(f.kind)

/** 加、減、乘、除；日期的加減是天數，to 是到另一個日期相差多久（日期算天數，日期時間算小時）。 */
export type FormulaOp = '+' | '-' | '*' | '/' | 'to'
/** 每一步用一個欄位或一個固定的數字，由前往後依序計算。 */
export interface FormulaStep { op: FormulaOp; field?: string; number?: string; /** 只算這一欄的百分之幾，用來照比重算總分。 */ percent?: string; /** 相差幾天時，那一天還空白（或沒有選是哪一欄）就算到這個時區的今天，例如還沒結案的已經幾天。 */ untilToday?: string; /** 日期加減的是幾個月、幾年，或相差滿幾個月、滿幾年；沒有時是天數。 */ unit?: 'month' | 'year' }
/** 由高到低比，到了 from 就是 label。 */
export interface Band { from: string; label: string }
export interface Formula { first: string; steps: FormulaStep[]; /** 有一格空白就不算；沒有時，加減把空白當成 0。 */ needAll?: boolean; /** 第一個欄位只算百分之幾。 */ percent?: string; /** 算完照分數分等級，結果是文字；都不到的是 below。 */ bands?: Band[]; below?: string; /** 一筆一筆往下累加，算到這一筆為止一共多少，例如零用金還剩多少。 */ running?: Running; /** 把這個總數照 first 的比例分給每一筆，加起來剛好等於總數，例如照人數分攤電費。 */ share?: string; /** 把文字和幾個欄位的內容接成一段話，例如給每個人的通知；日期時間照 timeZone 寫。 */ text?: { parts: TextPart[]; timeZone: string; /** 這一欄大於 0 才寫，例如只寫給還沒繳清的人。 */ over?: string } }
export interface TextPart { field?: string; text?: string }
/** 照 by 的日期往下加，同一天照登記的先後；each 是分開累加，例如每張卡各算各的；start 是一開始就有多少。 */
export interface Running { by: string; each?: string; start?: string }
export interface FormulaSample { row: Row; kind: 'number' | 'date' | 'select' | 'text' | 'longtext'; result: string }

/** 算到這裡是哪一種類型時，下一步可以做什麼。 */
export const formulaOps = (kind: FieldKind): FormulaOp[] =>
  kind === 'number' ? ['+', '-', '*', '/'] : kind === 'date' ? ['to', '+', '-'] : kind === 'datetime' ? ['to'] : []
export const formulaFields = ({ first, steps, running, text }: Formula) => [...new Set([first, ...(text?.parts ?? []).flatMap((p) => p.field ?? []), ...(text?.over ? [text.over] : []), ...steps.flatMap((s) => s.field ?? []), ...(running ? [running.by, running.each ?? running.by] : [])])]
/** 這個算式最後會用到的所有欄位，包括它用到的算式裡面的。 */
export function formulaDepends(fields: Field[], formula: Formula): Set<string> {
  const all = new Set<string>()
  const add = (f: Formula) => { for (const n of formulaFields(f)) if (!all.has(n)) { all.add(n); const inner = fields.find((x) => x.name === n)?.formula; if (inner) add(inner) } }
  add(formula)
  return all
}
/** 算出來的類型；算式還沒完成或類型不合時是 null。 */
const NUMBER = /^-?\d{1,15}(\.\d{1,10})?$/
/** 接著編的號碼由哪一欄、哪種寫法來編。 */
export interface Numbering { field: string; prefix: string; width: number }
/** 每天都會變的算式，例如到今天幾天。 */
/** 每一筆的結果和別筆有關，改一筆其他的也會變。 */
export const isShared = (f: Formula) => !!f.running || f.share !== undefined
export const isDaily = (f: Formula) => f.steps.some((s) => s.untilToday !== undefined)
export function formulaKind(fields: Field[], { first, steps, percent, bands, running, share, text }: Formula): FieldKind | null {
  const kindOf = (name: string) => fields.find((f) => f.name === name)?.kind ?? null
  if (text) return !steps.length && !bands && !running && share === undefined && text.parts.some((p) => p.field === first) && (text.over === undefined || kindOf(text.over) === 'number') && text.parts.every((p) => p.field === undefined || ![null, 'image', 'other', 'masked'].includes(kindOf(p.field))) ? (text.parts.some((p) => p.text?.includes('\n')) ? 'longtext' : 'text') : null
  let kind = kindOf(first)
  if ([percent, ...steps.map((s) => s.percent)].some((p) => p !== undefined && !NUMBER.test(p)) || (percent !== undefined && kind !== 'number') || steps.some((s) => s.percent !== undefined && (kind !== 'number' || s.field === undefined || !['+', '-'].includes(s.op)))) return null
  for (const { op, field, number, untilToday, unit } of steps) {
    if (unit && kind !== 'date') return null
    if (!kind || !formulaOps(kind).includes(op) || (untilToday !== undefined && (op !== 'to' || number !== undefined))) return null
    if (untilToday === undefined && (field === undefined) === (number === undefined)) return null
    if (field !== undefined ? kindOf(field) !== (op === 'to' ? kind : 'number') : op === 'to' ? untilToday === undefined : !NUMBER.test(number!)) return null
    if (op === 'to') kind = 'number'
  }
  if (bands) return kind === 'number' && bands.length && bands.every((b) => NUMBER.test(b.from) && b.label.trim()) && new Set(bands.map((b) => Number(b.from))).size === bands.length ? 'select' : null
  if (share !== undefined) return kind === 'number' && !steps.length && !running && !bands && percent === undefined && NUMBER.test(share) ? kind : null
  if (running) return kind === 'number' && ['date', 'datetime'].includes(kindOf(running.by) ?? '') && (!running.each || kindOf(running.each)) && (running.start === undefined || NUMBER.test(running.start)) ? kind : null
  return steps.length ? kind : null
}
/** 分出來的等級，由高到低；用挑的就能篩選。 */
export const bandNames = ({ bands = [], below = '' }: Formula) => [...new Set([...sortBands(bands).map((b) => b.label), below].map((l) => l.trim()).filter(Boolean))]
export const sortBands = (bands: Band[]) => bands.toSorted((a, b) => Number(b.from) - Number(a.from))
export function formulaText({ first, steps, percent, bands, below, running, share: whole, text: said }: Formula, quote = (name: string) => name): string {
  if (said) return said.parts.map((p) => (p.field === undefined ? p.text : `【${quote(p.field)}】`)).join('')
  if (whole !== undefined) return `把 ${whole ? Number(whole).toLocaleString('en-US', { maximumFractionDigits: 6 }) : '？'} 照「${quote(first)}」分攤`
  if (running) return `${running.start ? `一開始的 ${running.start}，再` : ''}照「${running.by}」一筆一筆加上 ${formulaText({ first, steps }, quote)}，算到這一筆還有多少${running.each ? `（每個「${running.each}」分開算）` : ''}`
  if (bands) return `${formulaText({ first, steps, percent }, quote)}：${sortBands(bands).map((b) => `${b.from || '？'} 以上是 ${b.label || '？'}`).join('，')}${below ? `，其他是 ${below}` : ''}`
  const part = (name: string, share?: string) => quote(name) + (share === undefined ? '' : ` × ${share || '？'}%`)
  let text = part(first, percent)
  let sum = false
  for (const { op, field, number, percent: share, untilToday, unit } of steps) {
    const said = field === undefined ? '' : part(field, share)
    // 帶入實際的內容時，空白的那一格就是今天。
    const value = untilToday !== undefined ? (field !== undefined && said === field ? `${field}（還空白的算到今天）` : said.trim() || '今天') : field === undefined ? number || '？' : said
    if (op === 'to') { text = `從 ${text} 到 ${value} ${unit ? `滿${unit === 'year' ? '幾年' : '幾個月'}` : '相差多久'}`; sum = true; continue }
    // 由前往後算，所以先加減、再乘除時要加括號。
    if (sum && (op === '*' || op === '/')) text = `（${text}）`
    text += ` ${{ '+': '＋', '-': '－', '*': '×', '/': '÷' }[op]} ${value}${unit && !/[年月]）?$/.test(value) ? (unit === 'year' ? ' 年' : ' 個月') : ''}`
    sum = op === '+' || op === '-'
  }
  return text
}

/** 複選是用換行隔開的選項；選項名稱不會有換行。 */
export type CellValue = string | number | boolean | null
export const splitMulti = (v: CellValue | undefined) => (v ? String(v).split('\n') : [])
/** 同樣幾筆連結的寫法固定，比較與復原才不會出錯；順序和資料庫讀出來的相同。 */
export const sortIds = (ids: string[]) => {
  const numbers = ids.every((id) => /^-?\d+$/.test(id))
  return [...new Set(ids)].sort((a, b) => (numbers ? (BigInt(a) < BigInt(b) ? -1 : 1) : a < b ? -1 : 1))
}

export type FilterOp =
  | 'contains' | 'notContains' | 'is' | 'isNot'
  /** 是其中一個，值用頓號隔開。 */
  | 'oneOf'
  | 'gt' | 'gte' | 'lt' | 'lte'
  | 'isTrue' | 'isFalse' | 'empty' | 'notEmpty'
  /** 幾天內到期，包含已經過期的。 */
  | 'within'
  /** 在這段時間裡，value 是 PERIODS 的其中一個。 */
  | 'during'
  /** 不在這段時間裡，還沒填的也算，例如這個月還沒點檢的。 */
  | 'notDuring'
  /** 今天以前，不包含今天。 */
  | 'past'
  /** 人員欄位是正在看的這個人。 */
  | 'isMe'

export interface Filter { field: string; op: FilterOp; value?: string; /** 不和固定的內容比，而是和同一筆的另一個欄位比，例如剩下的數量小於安全存量。 */ than?: { field: string } }
export interface Sort { field: string; desc: boolean }

/** 欄位下方可以顯示的合計。 */
export type Total = 'sum' | 'avg' | 'min' | 'max' | 'checked' | 'filled' | 'empty'
export const totalsFor = (kind: FieldKind): Total[] => [
  ...(kind === 'number' ? ['sum', 'avg', 'min', 'max'] as const : kind === 'date' || kind === 'datetime' ? ['min', 'max'] as const : kind === 'checkbox' ? ['checked'] as const : []),
  ...(kind === 'checkbox' || kind === 'masked' ? [] : ['filled', 'empty'] as const),
]

/** 可以用來分組的欄位；多行文字和精確的時間幾乎每筆都不同。 */
export const canGroup = (kind: FieldKind) => kindCan(kind, 'group')

/** 表格的排版。調整後直接存起來，不必按儲存。 */
export interface Arrangement {
  widths?: Record<string, number>
  /** 欄位順序；沒列到的排在後面。 */
  order?: string[]
  totals?: Record<string, Total>
}

export interface ViewConfig extends Arrangement {
  /** 存的時候正在搜尋的字；打開時放回搜尋框。 */
  search?: string
  match: 'all' | 'any'
  filters: Filter[]
  sorts: Sort[]
  hidden: string[]
  /** 版面依據的欄位，例如看板的狀態。表格檢視不使用。 */
  by?: string
  form?: FormConfig
  /** 表單開放給每個登入的人填，不必先受邀。只有管理者能開關，存的是他當時同意給大家看的題目；後來加的不算。 */
  anyone?: AgreedField[]
  /** 哪幾樣是表的負責人設定的；每次用到都要確認全公司仍然看得到。只存在設定裡，不給畫面。 */
  keeper?: { anyone?: true; teams?: true; delivery?: true }
  /** 表格依這個欄位分組。 */
  group?: string
  /** 每一組裡面再依這個欄位分組。 */
  subgroup?: string
  /** 每一組先收合，只看幾筆與合計。 */
  folded?: boolean
  /** 在側欄提醒有幾筆。 */
  remind?: boolean
  /** 每個人下次打開這張表，先看到這個畫面；看過一次以後停在自己上次看的地方。 */
  first?: boolean
  chart?: ChartConfig
  wide?: WideConfig
  timeline?: TimelineConfig
  /** 「報告」放了哪些圖、數字與清單，以及最上面的說明。 */
  tiles?: Tile[]
  note?: string
  /** 跨表畫面挑了哪些表的哪些欄位；它的條件與排序也放在裡面。 */
  across?: AcrossConfig
  /** 只存在「全部資料」：各欄位的顯示方式與上色的條件，每個檢視都相同。 */
  looks?: Record<string, Look>
  marks?: Mark[]
  /** 只存在「全部資料」：哪幾欄可以寫在同一格。 */
  sets?: FieldSet[]
  /** 只存在「全部資料」：從範本建立時放進來的範例是哪幾筆；group 相同的是同一次建立的。 */
  sample?: Sample
  /** 這張表已經刪除，7 天內還救得回來。 */
  deleted?: Deleted
  /** 只存在「全部資料」：系統自己把攤開的月份改成一格一筆，做到哪裡。 */
  tidied?: Tidied
  /** 改回原本的樣子時重新建立的欄位，從哪個編號換成哪個。 */
  relaid?: [number, number][]
  /** 看不到這張表的程式帳號；只存在設定裡。 */
  closed?: string[]
  /** 只存在「全部資料」：哪幾欄是機密，不給其他系統與 AI。 */
  sealed?: string[]
  /** 7 天內刪除的畫面；只存在設定裡。 */
  goneViews?: GoneViewSaved[]
}
/** 示範資料整份都是編造的，不是要換成自己資料的範本，畫面不請人清掉範例。 */
export const DEMO = 'demo'
export interface Sample { template: string; group: string; ids: string[]; practice?: Practiced }
/** 動手練習用的表格是誰的、在練習裡是哪一張、什麼時候開始的；只有本人看得到。 */
export interface Practiced { user: string; part: string; at: string }

/** 寬表：長表的每一筆放進一格。同一張長表可以有好幾種排法，存的仍然是一筆一筆。 */
export interface WideConfig {
  /** 用哪幾欄當列。帶出來的欄位（例如品名）只是跟著顯示。 */
  rows: string[]
  /** 用哪一欄的內容當欄，例如月份、週次、人員。 */
  column: string
  /** 格子裡放什麼；兩種以上時，每一欄再並排分開，例如預計與實際。 */
  cells: string[]
  /** 其中哪幾組寫在同一格，是表格上 sets 的 id；cells 仍然列出每一欄。 */
  sets?: string[]
  /** 日期多長的時間算一格。 */
  every?: Every
  /** 只列已經有資料的，不把名單與選項裡其他的也列出來。 */
  only?: boolean
  /** 依這一欄分成好幾頁，像 Excel 的工作表，例如年度或產品。 */
  sheet?: string
  /** 數字的合計；單價這種加起來沒有意思的不列。 */
  sums?: boolean
  /** 排班格：一筆畫成一塊，拖到別格就換日期或換班；沒有就是直接打字的格子。 */
  blocks?: boolean
  /** 日期當欄時一次看多長，前後翻；沒有就是有資料的全部列出來。 */
  span?: Span
}
export type Span = 'week' | 'month' | 'year'
/** 寬表的一格。只有一筆時直接改它；好幾筆時 rows 只有前幾筆，sums 是數字欄位的加總。 */
export interface WideCell { count: number; rows: Row[]; sums: Record<string, string | null> }
/** sums 是整列的合計，沒有列出來的欄也算在內。 */
export interface WideLine { keys: ChartKey[]; cells: (WideCell | null)[]; sums: Record<string, string | null> }
/** total 是總共幾列；left 是欄太多、沒有列出來的有幾欄；sheet 是正在看哪一頁。 */
export interface WidePage { columns: ChartKey[]; left: number; lines: WideLine[]; total: number; sheets?: ChartKey[]; sheet?: string | null
  /** 每一欄的合計，不只這一頁；最後面的 all 是全部。 */ sums: Record<string, string | null>[]; all: Record<string, string | null> }
/** 改一格。seen 是改的人看到的：沒有資料時是 null。text 是貼上的文字，由伺服器換成欄位的類型。 */
export interface WideEdit { row: (string | null)[]; column: string | null; field: string; value?: CellValue; text?: string; seen: { id: string; value: CellValue } | null; /** 這一格已經有了，還要再多一筆，例如同一班有兩個人。 */ more?: boolean }
/** taken 是別人先填了、或被篩選藏起來而沒有放進去的格子。 */
export interface WideResult extends ChangeResult { taken: number; rejected: number; samples: { field: string; value: string }[] }
/** 可以當列或欄的欄位。 */
export const canBeAxis = (f: Field) => canGroup(f.kind) && !(f.primaryKey && f.readonly)
/** 有時間的也能當欄，例如會議室的開始時間；那時候新增要另外填幾點。 */
export const canBeColumn = (f: Field) => canBeAxis(f) || f.kind === 'datetime'
/** 可以放在格子裡的欄位。 */
export const canBeInCell = (f: Field) => !f.primaryKey && !f.cell && f.kind !== 'other' && f.kind !== 'masked'

export type ChartShape = 'bar' | 'column' | 'line' | 'pie' | 'table'
/** 日期依多長的時間合在一起。 */
export type Every = 'day' | 'week' | 'month' | 'quarter' | 'year'
/** 依 by 分組；沒有 total 就是算筆數。 */
export interface ChartConfig {
  shape: ChartShape
  total?: { op: RollupOp; field: string }
  /** 和 total 並排比較的其他數字欄位，算法和 total 相同，例如「預算」旁邊放「實際」。 */
  also?: string[]
  /** 並排比時，還沒填齊的資料也算進去，例如整年的預算和到目前為止的支出。 */
  whole?: boolean
  /** 每一條再依這個欄位分成幾段。 */
  split?: string
  every?: Every
  /** 交叉表的直欄與橫列對調。 */
  flip?: boolean
  /** 每月一格時，和前一年的同一個月並排。 */
  years?: boolean
}
/** 時間軸與日曆從 by 開始；沒有 end 就只有一天。日曆只用到 end。 */
export interface TimelineConfig {
  end?: string
  /** 相同內容的放在同一列，例如會議室；沒有就是一筆一列。看板用它再分成幾排，例如負責人。 */
  lane?: string
  color?: string
  /** 連到自己這張表的欄位：這一件要等哪幾件做完。 */
  wait?: string
  /** 同樣連到自己這張表：跟著哪幾件開始、跟著哪幾件做完。 */
  waitStart?: string
  waitEnd?: string
  /** 連到自己這張表的欄位：屬於哪個大項。大項的日期由底下的小項決定。 */
  part?: string
  /** 勾選欄位：里程碑，畫成菱形。 */
  mark?: string
  /** 原定計畫的起訖，和現在的日期比。 */
  planStart?: string
  planEnd?: string
}
/** 報告裡的一塊：已經存好的圖（view 是圖表）、一個數字，或一份清單；沒有 view 就是整張表。 */
export interface Tile { table: string; view?: string; total?: ChartConfig['total']; /** 只算這段時間的。 */ during?: { field: string; value: string }; wide?: boolean; /** 列出前幾筆，而不是只看數字。 */ list?: boolean; /** 圖下面列出數字；沒有設定時，和去年比的圖會列。 */ numbers?: boolean; /** 清單要列哪些欄位；沒有挑過時列前幾個。 */ fields?: string[]; /** 自己取的標題；沒有取時用檢視或表格的名稱。 */ title?: string; /** 寫在數字後面。 */ unit?: string; goal?: Goal }
/** 至少要到（least），或不能超過（most）。 */
export interface Goal { kind: 'least' | 'most'; value: number }
export const canChartTotal = (f: Field) => f.kind === 'number' && !f.primaryKey && !f.formula?.running
/** 數得出有幾種不同的，例如幾家客戶。 */
export const canDistinct = (f: Field) => !f.primaryKey && ['text', 'select', 'link', 'person', 'date', 'number'].includes(f.kind)
export const canChart = (kind: FieldKind) => canGroup(kind) || kind === 'datetime'

/** key 是 null 表示空白；日期是那一段時間的第一天。label 是連結對象的名稱。 */
export interface ChartKey { key: string | null; label: string | null }
export interface ChartData {
  keys: ChartKey[]
  splits: ChartKey[]
  /** 對應 keys 與 splits 的位置；沒有 split 時 split 都是 0。 */
  cells: { key: number; split: number; count: number; value: string | null }[]
  /** 全部加起來有幾組、幾筆；組數太多時 keys 只有前面一部分。 */
  groups: number
  total: number
}
/** 圖上的某一塊有哪些資料。 */
export interface ChartPick { field: string; every?: Every; key: string | null }

/** 表單要問哪些欄位，以及哪些一定要填。之後新增的欄位不會自動出現在表單上。 */
export interface FormConfig {
  intro: string; fields: string[]; required: string[]
  /** 符合時才問這一題；沒有列到的一直都問。判斷寫在 formRules.ts。 */
  when?: Record<string, FormRule>
  /** 符合時才必填；一直都必填的放在 required。 */
  must?: Record<string, FormRule>
}
/** 看 field 那一題的答案：is 是其中一個選項，gte 是多少以上，lt 是不到多少，filled 是有填。 */
export interface FormRule { field: string; op: 'is' | 'isTrue' | 'isFalse' | 'gte' | 'lt' | 'filled'; values?: string[] }

/** 管理者同意給每個人看的一題；類型變了，或多出沒看過的選項，都要再同意一次。 */
export interface AgreedField { name: string; kind: FieldKind; options?: string[] }
export const isAgreed = (f: Pick<Field, 'name' | 'kind' | 'options'>, agreed: AgreedField[]) => {
  const was = agreed.find((a) => a.name === f.name && a.kind === f.kind)
  return !!was && (f.options ?? []).every((o) => was.options?.includes(o))
}

/** 開放給每個人填的表單；沒受邀的人只拿得到這些。 */
export interface OpenForm { name: string; intro: string; questions: { name: string; kind: FieldKind; required: boolean; options?: string[] }[]; when?: Record<string, FormRule>; must?: Record<string, FormRule> }

export type ViewKind = 'grid' | 'kanban' | 'calendar' | 'timeline' | 'gallery' | 'chart' | 'overview' | 'form' | 'across' | 'wide'

export interface View { id: string; kind: ViewKind; name: string; config: ViewConfig; /** 只有自己看得到。 */ mine?: boolean; /** 有些內容用到他看不到的欄位，已經拿掉；不說是哪一欄。 */ less?: true; /** 篩選的條件用到他看不到的欄位，已經拿掉，列出來的和原本不同。 */ loose?: true; /** 這個提醒工作天幾點送到 Teams。 */ teams?: number | null; /** 這份報告什麼時候會自動送出。 */ delivery?: Pick<DeliveryPlan, 'every' | 'day' | 'hour'> | null }
/** 提醒送到 Teams 的時間與上一次的結果；網址不會傳回畫面。 */
/** 現在送出的話，頻道裡會看到的內容。 */
export interface TeamsPreview { title: string; lines: string[]; /** 這個資料庫有分享給全公司，頻道裡預設只出現全公司看得到的。 */ everyone?: true; /** 管理者可以例外：勾了之後頻道裡會看到的內容。 */ whole?: { title: string; lines: string[] } }
/** 一個加過的 Teams 頻道；網址不會傳回畫面。 */
export interface Channel { id: string; name: string }
/** 每週或每月幾點，把一份報告（或每週整理）送到哪裡。 */
export interface DeliveryPlan {
  every: 'week' | 'month'
  /** 每週是星期幾（1 到 7，7 是星期日），每月是幾號（1 到 28）。 */
  day: number
  hour: number
  /** 每一塊改算哪段時間；null 是照報告原本的。 */
  span: '上個星期' | '上個月' | null
  /** 也列出是哪幾筆的名稱。 */
  detail: boolean
  channel: string | null
  /** 管理者確定頻道裡都是該看的人：照他看得到的送，不只送全公司看得到的。只有管理者能開。 */
  whole?: boolean
  /** 寄給哪些同事，是帳號的編號。 */
  people: string[]
}
/** sent 是上次送出幾份；error 是哪裡沒有送成功，一行一個。 */
export interface Delivery extends DeliveryPlan { at: string | null; sent: number | null; error: string | null }
/** mail 是有沒有設定郵件伺服器。 */
export interface DeliveryInfo { /** 這個資料庫有分享給全公司，頻道裡預設只出現全公司看得到的。 */ everyone?: true; saved: Delivery | null; channels: Channel[]; people: { id: string; email: string }[]; mail: boolean }
export interface TeamsNotice { hour: number; at: string; count: number | null; error: string | null; /** 管理者說過頻道裡都是該看的人。 */ whole: boolean }

/** 由資料庫擋下的規則：內容不能重複，或同一個對象的時段不能重疊。 */
export type NewRule =
  | { kind: 'unique'; fields: string[] }
  /** resource 是不能同時使用的東西，例如會議室；null 表示整張表只有一個。 */
  | { kind: 'overlap'; resource: string | null; start: string; end: string; /** 結束還沒填的，算還在使用中；結束那一天就可以再登記。 */ open?: boolean }
/** own 是 tabloom 建立的；其他的是資料庫裡原本就有的，不在這裡移除。 */
export type Rule = NewRule & { name: string; own: boolean }

export const canBeUnique = (f: Field) => !f.primaryKey && !isBorrowed(f) && kindCan(f.kind, 'unique')
export const canBeResource = (f: Field) => canBeUnique(f) && f.kind !== 'date' && f.kind !== 'datetime'
export const canBePeriod = (f: Field) => !isBorrowed(f) && (f.kind === 'date' || f.kind === 'datetime')

export const ruleFields = (r: NewRule) => (r.kind === 'unique' ? r.fields : [r.resource, r.start, r.end].filter((f) => f !== null))

const quoted = (names: string[]) => names.map((n) => `「${n}」`).join('、')
export const ruleText = (r: NewRule) => (r.kind === 'overlap' && r.open
  ? `${r.resource === null ? '' : `同一個「${r.resource}」，`}還沒填「${r.end}」之前不能再登記`
  : r.kind === 'overlap'
  ? `${r.resource === null ? '' : `同一個「${r.resource}」，`}「${r.start}」到「${r.end}」的時段不能重疊`
  : r.fields.length > 1 ? `${quoted(r.fields)}不能全部相同` : `${quoted(r.fields)}不能重複`)

/** 現有的資料裡違反規則的部分。groups 只列出前幾組，每組的 count 可能比 rows 多。 */
export interface RuleCheck {
  total: number
  groups: { count: number; rows: Row[] }[]
  /** 結束早於開始的資料。 */
  reversed: { total: number; rows: Row[] }
}

/** 某位同事在一張表裡只看得到符合條件的資料。 */
export interface Condition { match: 'all' | 'any'; filters: Filter[] }

/** mask 是只看得到遮住一部分的內容，hide 是連有這個欄位都不知道。 */
export type ColumnLimit = 'mask' | 'hide'

export interface RowLimit extends Condition {
  /** 整張表都看不到。 */
  hidden?: boolean
  /** 看不到或遮住的欄位；沒有寫的都看得到。 */
  columns?: Record<string, ColumnLimit>
}
/** 內容已經遮住的欄位；after 是它前面那一欄，null 表示放在最前面。 */
export interface MaskedField { name: string; kind: FieldKind; note?: string; after: string | null }

/** 請每個人確認自己那一筆；field 是用來找到本人的欄位，by 是發起的人。 */
export interface Ask { id: string; field: string; message: string; by: string | null }
/** sent 是已經回報、對方還沒改好的。 */
export interface AskedOf { table: string; rows: Row[]; sent: string[] }
/** 看的人說某一筆有錯。label 是 null 表示那一筆已經刪除；keep 表示由我處理。 */
export interface Report {
  id: string; table: string; row: string; label: string | null; note: string; by: string | null; at: string; done: string | null; mine: boolean; keep: boolean
  /** 他直接填好的內容。before 是現在的；was 是他寫的時候看到的，後來又被改過才有。 */
  edits: (FieldEdit & { was?: CellValue })[]
  /** 照他寫的改了、維護的人自己改好，還是看過決定不改（reply 是原因）；這個功能出現以前處理的是 null。 */
  how: Settled | null; reply: string
  /** 說的人看過結果了。 */
  seen: boolean
  /** 由他的 AI 替他送的。 */
  ai: boolean
}
/** 透過 AI 查不到的：缺哪一類資料。不帶是誰問的，也不帶時間；table 是 null 表示沒有哪張表合適，只有管理者看得到。 */
export interface Missing { id: string; table: string | null; note: string; /** 他自己在畫面上寫的，不是 AI 替他說的。 */ person?: boolean }
/** 我說過少了的，現在找得到了；at 是第幾張收據。 */
export interface Arrived { at: number; table: string; note: string }
/** 打開 AI 附的連結時看到的：那個答案怎麼說，以及算進去的是哪幾筆。 */
export interface AnswerShown {
  said: string; /** 分組時每一組的結果。 */ groups: string[]; total: number
  match: 'all' | 'any'; filters: Filter[]; search: string; sorts: Sort[]; group?: string
  /** 畫面上的篩選做不到的條件，直接指定是哪幾筆。 */ ids?: string[]
  /** 筆數太多，指定不了，下面是整張表。 */ whole?: true
}
export type Settled = 'applied' | 'done' | 'kept'
/** 留言時要讓誰看到、要不要通知他。fields 是寫的人知道對方看不到、也確認過沒有寫到的欄位。 */
export interface CommentTo { user: string; mention: boolean; fields: string[] }
/** 一筆資料上的留言。mentions 是提到的同事的 email。 */
export interface RowComment { id: string; by: string | null; at: string; text: string; mine: boolean; mentions: string[]; /** 送出以後又改過。 */ edited?: boolean; /** 提到我，還沒看過。 */ unseen?: boolean }
/** 留言時可以提到的同事；missing 是我看得到、他看不到的欄位。 */
export interface Commenter { id: string; email: string; missing: string[] }
/** 有人在留言裡提到我，還沒看過。 */
export interface Mention { id: string; table: string; row: string; label: string; by: string | null; at: string }
/** 哪些修改要負責人同意。only 是 null 表示每個人改都要，否則只有這些人；people 是管理者與建立這張表的人以外，可以同意的人。 */
export interface GateConfig { fields: 'all' | string[]; add: boolean; del: boolean; only: string[] | null; people: string[] }
/** 對目前這個人來說：holds 表示他改的要先經過同意，approve 表示他可以同意別人改的。who 是可以同意的人。 */
export interface Gate { fields: string[]; add: boolean; del: boolean; holds: boolean; approve: boolean; /** 我是負責人或管理者，可以改這些設定。 */ lead?: true; who: string[] }
/** why 是不能同意的原因；always 是一定可以同意的人。 */
export interface GateMember { id: string; email: string; always: boolean; why: string | null; /** 整個群組，或透過群組進來的人；要先問的時候只能選整個群組。 */ team?: boolean }
export interface GateSetup { config: GateConfig | null; members: GateMember[]; /** 給其他程式用、能修改的帳號有幾個。 */ accounts: number; /** 管理者；負責人不能改成只有某幾位要先同意。 */ whole: boolean }
/** 送出、等負責人同意的修改。不是我送的、我也不能同意的，只看得到是哪幾格，不列出內容（open 是 false）。 */
export interface Awaiting {
  id: string; /** 對方再改內容就會不同；決定時要附上看到的是哪一版。 */ version: string; table: string; action: 'edit' | 'add' | 'del'
  /** 新增的還沒有編號。 */
  row: string | null
  label: string | null
  /** before 是現在的內容；was 是送出當時的，和現在不同時才有。 */
  edits: (FieldEdit & { was?: CellValue })[]
  by: string | null; at: string; mine: boolean; approve: boolean; open: boolean
  /** 要改的那一筆已經刪除。 */
  gone?: true
  state: 'waiting' | 'done' | 'refused'; reason: string | null; decider: string | null
}
/** 經過同意的修改，紀錄上寫「誰 同意」。 */
export const AGREED = ' 同意'
/** 沒有做成的那幾件，以及為什麼。 */
export interface Decided { done: number; left: { id: string; why: string }[]; followed?: boolean; automated?: Automated[] }

export interface AskProgress {
  /** 有幾位要確認。 */
  total: number
  waiting: { email: string; /** 還沒確認的是哪幾筆，最多三筆。 */ rows: string[]; member: boolean; /** 是同事，但這張表沒有給他看。 */ blind?: true; /** 邀請了，還沒打開自己的連結。 */ pending?: true; left: number }[]
  /** 本人說哪裡不對，還沒改好的。 */
  fixes: { row: string; label: string; note: string; email: string; /** 他直接填好的新內容。 */ changes: { field: string; before: CellValue; after: CellValue }[] }[]
  /** 不知道是誰的有幾筆。 */
  unknown: number
}
/** 本人可以直接填新內容的欄位；連到別張表的要由維護的人挑。只能看的人每一欄都是 readonly，所以不看它。 */
export const canPropose = (f: Field) => !f.primaryKey && !f.formula && !isBorrowed(f) && !f.linkTable && f.kind !== 'masked'
/** 說「這筆有錯」時可以直接填的欄位。圖片與檔案用文字說，才不必另外管誰打得開。 */
export const canCorrect = (f: Field) => canPropose(f) && f.kind !== 'image' && f.kind !== 'file' && f.kind !== 'other'
export interface Proposal { field: string; value: CellValue }
export const canBeAsked = (f: Field) => !isBorrowed(f) && (f.kind === 'person' || (f.kind === 'text' && /e-?mail|信箱|電子郵件/i.test(f.name)))

/** 每隔幾天確認一次。 */
export const CHECK_EVERY: Record<number, string> = { 7: '每週', 30: '每個月', 90: '每三個月', 180: '每半年', 365: '每年' }
/** 很少改的表，不用請人確認；存成一百年。 */
export const NEVER = 36_500
/** 表名旁邊的一句：誰負責、最後一次修改的時間（看不到全部的人沒有）；outside 是還有其他程式直接寫入，那些不算在內。 */
export interface Care { /** 是哪支程式建的、誰開的金鑰。 */ made?: { program: string; by: string }; who: string; mine: boolean; at: string | null; outside: boolean; /** 原本負責的人離開了，先由管理者顧著；nobody 是連管理者的帳號都停用了。 */ left?: 'keeper' | 'nobody' }
/** 以前常常在改、現在停下來的表格：幾天沒有人改了，之後適合多久確認一次。 */
export interface Quiet { table: string; days: number; every: number }
/** 放了一陣子、還沒變成正式的草稿。mine 是由我負責；again 是問過又沒有動，也讓管理者決定。who 是負責的人。 */
export interface StaleDraft { table: string; days: number; mine: boolean; again: boolean; who: string }
/** 草稿放幾天問一次負責的人，再過幾天還沒動就再問一次並告訴管理者；說「還在準備」就再等幾天才問。只問，不會自動公開。 */
export const DRAFT_ASK = 7, DRAFT_AGAIN = 14, DRAFT_WAIT = 14
/** 一年內有幾個星期改過、第一次到最後一次隔幾天、到現在幾天。 */
interface Pace { weeks: number; span: number; days: number }
/** 平常多久改一次的三倍，至少兩個月。 */
const patience = ({ weeks, span }: Pace) => Math.max(60, 3 * span / (weeks - 1))
/** 四個星期以上有人改過，才看得出平常多久改一次；剛建好時集中改的幾天不算。 */
export const isQuiet = (p: Pace) => p.weeks >= 4 && p.days >= patience(p)
/** 之後多久確認一次：比平常改的間隔長，才不會一直問。 */
export const sureEvery = (p: Pace) => Object.keys(CHECK_EVERY).map(Number).find((n) => n >= patience(p)) ?? 365
export interface TableCheck { every: number; /** 負責的人的 email。 */ who: string }

/** 為什麼看不出有沒有人用：別的程式可能直接讀、報告會定時送出、有自動化、表單開放給大家填、有人設了提醒。 */
export type IdleWhy = 'direct' | 'report' | 'automation' | 'form' | 'remind'
/** due 是哪一天自動封存；null 是看不出有沒有人用，所以只問、不自動封存。mine 是由目前這個人決定。 */
export interface IdleTable { since: string; due: string | null; why: IdleWhy[]; mine: boolean }
/** by 是 null 表示自動封存的。can 是能不能拿回來或刪除；ask 是封存很久了，該決定要不要刪除。 */
export interface ArchivedTable { at: string; by: string | null; can: boolean; mine: boolean; ask: boolean }
/** use 是還在用，之後再問；keep 是一直留著；free 是不用特別留著了。 */
export type IdleAction = 'use' | 'keep' | 'free' | 'archive' | 'restore'

export interface Table {
  name: string
  /** 這張表記了什麼。 */
  note?: string
  /** 管理者替目前這個人設定的範圍；沒有就是每一筆都看得到。 */
  limit?: Condition
  /** 有些欄位看不到；不說是哪幾欄。 */
  partial?: true
  /** 代表每一筆的那一欄看不到，所以連過來的只顯示編號。 */
  unnamed?: true
  /** 標成機密，所以沒有給其他系統與 AI 的欄位；只有從外面來查時才有。 */
  withheld?: string[]
  /** 遮住的欄位不在 fields 裡，所以篩選、排序、統計等都用不到；只在顯示時補上。 */
  masked?: MaskedField[]
  /** 單一欄位的主鍵；沒有的話整張表唯讀。 */
  primaryKey: string | null
  /** 其他表連過來時，用哪個欄位代表這筆資料。 */
  labelField: string | null
  fields: Field[]
  views: View[]
  rules: Rule[]
  /** 「全部資料」的排版。 */
  layout: Arrangement
  /** 依序比對，先符合的先上色。 */
  marks: Mark[]
  /** 哪幾欄可以寫在同一格。 */
  sets: FieldSet[]
  /** 約定多久確認一次內容；at 是上次確認的時間，mine 表示由目前這個人負責。 */
  check?: TableCheck & { at: string | null; by: string | null; mine: boolean }
  /** 貼在整張表上、會到期的告示。 */
  sign?: Sign
  /** 正在請每個人確認自己的資料。 */
  ask?: Ask
  /** 這張表有些修改要負責人同意才會生效。 */
  gate?: Gate
  /** 由目前這個人決定：管理者，或這張表的負責人。 */
  keeps?: true
  /** 能直接決定給誰看；負責人的這一項可以關掉。 */
  shares?: true
  /** 還是草稿：只有負責人與受邀的人看得到。沒有就是正式。of 是跟著哪一張表。 */
  draft?: { by: string | null; at: string; of?: string }
  /** 從範本建立的，可能還有範例。 */
  sampled?: true
  /** 很久沒有人用，正在問負責人；只有能調整這張表的人看得到。 */
  idle?: IdleTable
  /** 已經收進封存區：只能看，也不列在平常的清單裡。 */
  archived?: ArchivedTable
  /** 說好一直留著，沒人用也不封存。 */
  kept?: true
  /** 自己動手練習用的，換一關就會換新。 */
  practice?: Practiced
  /** 系統剛把攤開的月份改成一格一筆，或要先問；只有被告訴的那個人看得到。 */
  tidied?: Pick<Tidied, 'state' | 'why'>
  /** 重新建立過的欄位，以前的編號換成哪個。 */
  relaid?: [number, number][]
  /** 目前的資料庫角色在這張表能做的事。 */
  can: { insert: boolean; update: boolean; delete: boolean; alter: boolean }
  /** 刪除一筆資料後可以復原。 */
  restorable: boolean
  /** 可能有他看不到的資料連到這裡；刪除時由系統一起備份。 */
  unseen?: true
}

/** 檢視、提醒與「全部資料」的排版大家共用，只來查資料的人不能更動。沒有主鍵的表格不能改資料，但擁有的人仍然可以調整。 */
export const canArrange = ({ can }: Table) => can.update || can.alter

/** 能替整張表負責：說內容都對、請大家確認。只看得到一部分的人不知道其他的對不對。 */
export const canKeep = (table: Table) => canArrange(table) && seesAll(table)

/** 這張表的結構與權限由他決定；封存時不能調整，但仍然由他負責。 */
export const ownsTable = (table: Table) => table.can.alter || !!table.archived?.can

/** 每一筆的每一欄都看得到。 */
export const seesAll = (table: Table) => !table.limit && !table.partial

/** 搜尋的文字用空格隔開，每一段都要找到。 */
export const searchTerms = (search: string) => search.split(/\s+/).filter(Boolean)

/** 刪除的表格：oid 是它的編號，name 是原本的名稱，who 是當時已經在這個資料庫裡的人、群組與程式帳號，of 是它屬於哪一張（明細表）。 */
export interface Deleted { oid: string; name: string; at: string; by: string; email: string; who: string[]; of?: string }
/** 刪除的畫面原本的樣子；owner 是只給自己看的那個人。 */
export interface GoneViewSaved { id: string; kind: ViewKind; name: string; config: ViewConfig; owner: string | null; at: string }
/** 救得回來的畫面；mine 是只有自己看得到的。 */
export interface GoneView { id: string; kind: ViewKind; name: string; at: string; mine?: true }
/** 自己救得回來的表格；by 是別人刪除的。 */
export interface GoneTable { id: string; name: string; at: string; by?: string }

export interface DatabaseContents { /** 7 天內刪除、還救得回來的表格。 */ gone: GoneTable[]; tables: Table[]; canCreateTables: boolean; /** 本人在每張表上次停在哪裡。 */ last: Record<string, LastViews>
  /** 左側清單的分組：表格名稱對應到組名，大家一樣。 */ groups: Record<string, string>; /** 本人釘選在最上面的表格。 */ pinned: string[]; /** 本人收起來的分組。 */ folded: string[] }
/** 上次停在哪個畫面（null 是全部資料），以及看過哪些。 */
export interface LastViews { view: string | null; seen: string[]; /** 上次打開的時間。 */ at: string }
/** 常問的問題，和它問的是哪張表。 */
export interface SavedQuestion { table: string; text: string }

export type SslMode = 'verify' | 'require' | 'disable'

export interface Me { id: string; email: string; admin: boolean; display: Display; /** 走完的導讀章節；沒有的話就是還沒看過也沒跳過。 */ toured?: Chapter[]; /** 導讀每章看過幾次、停在哪裡。 */ tour?: TourProgress; /** 這個應用程式在平台上的負責人。 */ owner?: true }
export interface User extends Omit<Me, 'owner' | 'display' | 'toured' | 'tour'> { active: boolean }

export interface Database {
  id: string
  name: string
  host: string
  port: number
  database: string
  schema: string
  ssl: SslMode
  owner: boolean
  /** 管理者的 email，需要別人幫忙時才知道要找誰。 */
  manager: string
  /** 自己用來連線的 PostgreSQL 帳號；null 表示還沒設定。 */
  username: string | null
  access: Access | null
  /** 可以用到什麼時候。 */
  until?: string | null
  /** 有幾個人申請使用，只有管理者看得到。 */
  asking: number
  /** 停用之後只能看，封存之後打不開。 */
  state: DbState
  /** 測試區大家共用的示範資料：每天重建，或管理員按了才重建。 */
  playground?: 'daily' | 'manual'
  /** 由系統管理員配發的，連線的密碼只有 tabloom 知道。 */
  given: boolean
}

/** 按下重建之前要看清楚的。 */
export interface PlaygroundPlan { /** 會清掉的表格。 */ tables: string[]; /** 除了自己，還有誰在這裡改過資料，最近的在前。 */ others: string[]; /** 重建前的內容留給誰看。 */ manager: string; /** 已經有上一次留下的。 */ before: boolean }

/** tabloom 替成員建立帳號時給的權限；null 表示成員使用自己的 PostgreSQL 帳號。 */
/** edit 的人也能建立新表，並管理自己建立的。 */
export type Access = 'view' | 'edit'

/** 在一個群組裡、卻不照這一組的人。 */
export interface Away { email: string; follows: string }

export interface Member {
  userId: string
  email: string
  owner: boolean
  /** 帳號停用了，不能登入。 */
  off?: boolean
  connected: boolean
  access: Access | null
  /** 還有沒用過的設定連結，通常是還沒設定密碼。 */
  pending: boolean
  /** 只看得到部分資料的表格。 */
  limits: MemberLimit[]
  /** 群組：裡面不照這一組的人（同時在別的群組而照那一組，或個別邀請）。follows 是他照的那一列的 userId。在這裡擋不住他們。 */
  away?: Away[]
  /** 個別邀請的期限；沒有就是一直可以用。 */
  until: string | null
  /** 也在這個分享到的群組裡，但照個別的設定。 */
  group: string | null
}
/** 分享給整個群組，裡面的人看到的都一樣。company 是跟著公司帳號的（包含全公司）；removed 是在群組裡、但以前移除過的人。 */
export interface GroupShare { id: string; name: string; company: boolean; /** 「全公司」：只能看，另外在別的群組的人照那個群組。 */ everyone: boolean; access: 'view' | 'edit'; limits: MemberLimit[]; people: { id: string; email: string }[]; removed: { id: string; email: string }[]; /** 也在別的群組，照那邊的設定。 */ elsewhere: { email: string; group: string }[]; /** 不照這一組的人，含個別邀請的。 */ away: Away[] }
/** 系統管理員維護的群組。claim 有值的，成員跟著公司帳號裡的這個部門或群組。used 是分享了幾個資料庫，databases 是它們的名稱，只有系統管理員看得到。 */
export interface PeopleGroup { id: string; name: string; /** 公司裡用的代號，選填。 */ code: string | null; claim: string | null; /** 部門調整前的人暫時留著的。 */ leftover: boolean; size: number; used: number; databases: string[] }
/** company 是大家用公司帳號登入時帶來的部門或群組，還沒有設定時是空的。 */
export interface PeopleGroups { groups: PeopleGroup[]; company: { value: string; size: number }[] }
/** 有人申請使用資料庫。has 是他現在的權限。 */
export interface AccessRequest { id: string; email: string; access: 'view' | 'edit'; note: string; at: string; has: Access | null; /** 以前用過：當時看不到、或只看得到部分的表，以及是不是期限到了才停的。 */ before: { hidden: string[]; part: string[]; ended: string | null } | null }
/** 自己申請到哪裡了。member 表示已經可以用。 */
export interface MyRequest { state: 'none' | 'waiting' | 'refused' | 'member'; reply: string }
/** 一張表是草稿還是正式，以及切換之後會怎樣。名單只給管理資料庫的人；其他負責人只看得到有哪些同事可以邀請。 */
export interface TableStage {
  draft: { by: string | null; at: string; guests: string[] } | null
  /** 一直看得到的：資料庫的負責人。 */
  owner: string
  /** 可以邀請的同事與群組；sees 是現在看得到，will 是變成正式之後（草稿）或之前（正式）看不看得到，不知道的不寫。 */
  people: { user: string; name: string; group: boolean; sees: boolean; will?: 'all' | 'part' | 'none' }[]
  /** 用自己的資料庫帳號的人：資料庫另外開放的，tabloom 擋不住。 */
  outside: string[]
  /** 給其他程式的帳號與金鑰有幾個；草稿時都停用，變成正式時恢復。names 只有管理者看得到。 */
  apps: { count: number; names: string[] }
  /** 和這張表相連、也還是草稿的。 */
  linked: string[]
  /** 改回草稿會停下來的：開放填寫的表單、送到 Teams 或寄出的。 */
  stops: string[]
  /** 正式的表連到它，改回草稿後其他人在那裡看不到這幾欄。 */
  from: string[]
  /** 最近 30 天有幾位別的同事改過。 */
  busy: number
}
/** 給其他程式或 AI 助理直接連線的 PostgreSQL 帳號。 */
export interface AppAccount { id: string; name: string; username: string; access: Access; /** 還沒開放給它的表：刪除又救回來的，刪除之後才開的帳號先不給看。 */ closed: string[] }
/** 密碼只在建立或更換時出現一次，tabloom 不保存。 */
export interface AppConnection { name: string; host: string; port: number; database: string; schema: string; ssl: SslMode; username: string; password: string }

/** 給 AI 助理或其他系統查詢用的金鑰，只能讀選好的表格。usedAt 是最近一次使用。 */
export interface AccessKey { id: string; name: string; tables: string[]; usedAt: string | null; /** 只開放一部分的表格。 */ limits: MemberLimit[]; /** 以前選過、後來拿掉的表格原本的限制；再選回來時沿用。 */ past: MemberLimit[] }

/** 個人金鑰：能做的是本人的權限，再減去沒勾選的。who 是誰的，只有管理者看別人的時候才有。 */
export interface MemberKey { id: string; name: string; tables: string[]; write: boolean; create: boolean; auto?: boolean; usedAt: string | null; expiresAt: string; who?: string }
/** 平台的 AI 和我看到的一樣時的設定：before 是以前選過範圍、還沒改成一樣的，chosen 是那時選的（到期或刪除的是 null）。recent 是 AI 最近查過的表。 */
export interface MyAi { state: 'same' | 'off' | 'before'; /** 一般的表直接寫入；canAuto 是這裡准不准。 */ auto: boolean; canAuto: boolean; chosen: { database: string; tables: string[] } | null; recent: { database: string; table: string; at: string }[] }
export interface KeySettings { name: string; tables: string[]; write: boolean; create: boolean; /** 一般的表直接寫入，不先等本人。 */ auto?: boolean }
export const KEY_DAYS = [30, 90, 365]
/** 程式用的金鑰剩這麼多天時提醒。 */
export const KEY_SOON = 14
/** 一把程式用的金鑰最多留幾張它建的表。 */
export const PROGRAM_TABLES = 30
/** 程式能寫的一張表：靠 match 認出同一筆，能寫的只有 fields；兩個都空的只能查。 */
export interface ProgramTable { table: string; match: string[]; fields: string[] }
export interface ProgramSettings { name: string; tables: ProgramTable[]; /** 可以建表、把自己建的變成正式。 */ create: boolean; /** 可以刪除資料。 */ remove: boolean }
/** stopped 是現在為什麼不能用；gone 是開的人離開了。who 只有管理者看別人的時候才有。 */
export interface Program extends ProgramSettings { id: string; usedAt: string | null; expiresAt: string; stopped: 'gone' | 'paused' | 'expired' | null; who?: string }
/** 程式建的表：誰、用哪一把、什麼時候建的。like 是很像的另一張。 */
export interface MadeTable { table: string; program: string; by: string; at: string; keeper: string; mine: boolean; draft: boolean; noNote: boolean; like?: string }
export interface ProgramNews { due: { id: string; name: string; why: 'soon' | 'expired' | 'paused' | 'gone'; expiresAt: string }[]; tables: MadeTable[] }
/** AI 用個人金鑰送來的一次修改。table 是 null 時，那張表已經刪除或看不到了。 */
export interface KeyChange { id: string; key: string; table: string | null; action: 'insert' | 'update' | 'create'; rows: number; state: 'waiting' | 'done' | 'undone' | 'refused'; at: string; undoable: boolean }
/** 畫面定時來問的。active 是有沒有還能用的金鑰，沒有就不必一直問；fresh 是上次問過之後，AI 直接改好的。 */
export interface AiNews { active: boolean; /** AI 改過、建過，或有在等確認的。 */ used: boolean; latest: string; /** 最新的一則建議，變了才需要重新讀。 */ advised: string | null; waiting: KeyChange[]; /** AI 直接寫入，本人還沒說對也沒改回去的。 */ written: KeyChange[]; fresh: KeyChange[] }
/** 等確認的內容。name 是哪一筆，新增的沒有；stale 是送來之後有人改過，確認時會跳過；repeat 是要新增的，表裡已經有一樣的；doubt 是 AI 說哪裡不確定，check 是 tabloom 覺得要留意的，都要本人決定。 */
export interface KeyPreview { change: KeyChange; fields: string[]; rows: { /** 表裡的哪一筆；要新增的還沒有。 */ id?: string; name: string | null; /** 代號，名稱很像時才分得出是哪一筆。 */ code?: string; stale: boolean; repeat?: boolean; doubt?: string; check?: string; /** AI 抄下的原文，給本人核對。 */ source?: string; /** 依據哪幾份原檔。 */ files?: string[]; edits: FieldEdit[] }[]; /** 用到的原檔；本人自己傳的。 */ files?: { id: string; name: string; picture: boolean; cleared?: true }[]; /** AI 附上的整份原文裡，還沒有對應到任何一筆的句子。 */ missed?: string[]; /** 一起先新增的，例如新客戶和他的訂單；一起決定，不能只要其中幾筆。 */ first?: { table: string; rows: KeyPreview['rows'] }[] }

/** active 是 false 表示有人在 tabloom 之外移除了限制，對方看得到全部。 */
export interface MemberLimit extends RowLimit { table: string; active: boolean; /** 用到負責人看不到的欄位，所以只有管理者能改。 */ beyond?: true }
/** superuser 是管理者的連線用了超級使用者帳號。 */
export interface Members { members: Member[]; groups: GroupShare[]; canCreateAccounts: boolean; superuser: boolean; /** 系統管理員的 email；群組要請他們建立。 */ admins: string[] }
/** unshared 是目前的帳號沒有資格分享的表格。 */
/** restored 是沿用他上次被移除時的限制的表格。 */
export interface Shared { token: string | null; unshared: string[]; restored?: string[]; /** 看起來敏感、還沒有人決定過而先收起來的有幾欄。 */ covered?: number }

export interface Row {
  id: string | null
  /** 剛在畫面上新增、還在存檔的資料；存好後保留，畫面才不會跳動。 */
  key?: string
  values: Record<string, CellValue>
  /** 連結欄位要顯示的文字。 */
  labels: Record<string, string | null>
  /** 分組時，讀取當下屬於哪一組。 */
  group?: GroupPath
}

/** labels 是連結對象的名稱，用編號查。 */
export interface FieldEdit { field: string; before: CellValue; after: CellValue; labels: Record<string, string | null>; /** 連到這一次才要新增的那一筆。 */ fresh?: true }
/** 整張表最近的一項修改；latest 表示之後沒有人再改過這一格，可以直接改回去。 */
export interface TableEdit extends FieldEdit { id: string; row: string; name: string | null; at: string; by: string; via: string | null; latest: boolean }
/** 整張表最近新增、現在還在的一筆。 */
export interface TableAdd { id: string; row: string; name: string | null; at: string; by: string; via: string | null }
/**
 * 最近匯入的一個檔案，只算讀取者看得到、現在還在的。added 與 updated 是筆數，names 是新增的前幾筆。
 * edits 是改到的內容，太多時只有前幾項。
 */
export interface TableImport { id: string; at: string; by: string; file: string; added: number; names: { row: string; name: string | null }[]; updated: number; edits: TableEdit[] }
export interface TableHistory { edits: TableEdit[]; added: TableAdd[]; imports: TableImport[] }
/** 整批改回的結果；changed 是新增後又有人改過、linked 是有別的資料連到，所以整筆留著的筆數；cells 是更新過的資料裡沒有改回的格數，first 是其中第一格。 */
export interface ImportReverted { removed: number; reverted: number; changed: number; linked: number; cells: number; first: { name: string | null; field: string } | null; /** 筆數太多時不能復原。 */ undo: Change | null; followed?: true }
/** via 是透過哪一把金鑰改的，本人自己改的是 null；file 是匯入的檔名。 */
export interface HistoryEntry { id: string; at: string; by: string; via: string | null; file?: string; action: 'insert' | 'update' | 'delete' | 'restore'; changes: FieldEdit[] }

/** 整張表在某一刻的樣子。show 是改過的、之後才新增的、之後刪除的，或那一刻的整張表。 */
export interface PastQuery { at: string; show: 'changed' | 'added' | 'removed' | 'all'; search?: string; offset?: number }
/** 一筆資料當時與現在的樣子；null 是當時還沒有，或現在已經刪除。unsure 是中間有沒記到的修改、當時的內容不一定對的欄位。 */
export interface PastRow { id: string; was: Row | null; now: Row | null; changed: string[]; unsure: string[] }
export interface PastTable {
  /** 列出來的欄位；left 是從別張表帶來或讀取時才算的，沒有當時的內容。 */
  fields: string[]
  left: string[]
  /** 那一刻有幾筆，以及之後改過、新增、刪除了幾筆。 */
  count: { then: number; changed: number; added: number; removed: number }
  /** 當時有、但列不出內容的：gone 是後來刪除的，lost 是不經過 tabloom 刪除的。 */
  missing: { gone: number; lost: number }
  /** 符合的筆數，rows 是其中一頁。 */
  found: number
  rows: PastRow[]
  /** 這張表最早的紀錄。 */
  first: string | null
  /** 每一筆、每一欄都看得到。 */
  whole: boolean
  /** 有別的程式可以直接寫進這個資料庫。 */
  outside: boolean
}

/** 使用者的今天與時區，用來判斷幾天內到期。 */
export interface Clock { today: string; timeZone: string }

export interface Reminder { view: string; table: string; name: string; count: number }

export type Totals = Record<string, string | null>
/** 從外層到內層，每一層是哪一組；null 是空白的那一組。 */
export type GroupPath = (string | null)[]
/** label 是連結對象的名稱。 */
export interface Group { path: GroupPath; label: string | null; open: boolean; count: number; totals: Totals }
/** 內容或結構改過時，對應的記號就會不同；記號本身沒有意思。 */
export interface Freshness { data: string; shape: string }
/** 自己在哪裡：哪個分頁、哪張表、哪一格。沒有 table 就是離開了。turn 是這個分頁第幾次說，晚到的舊消息才分得出來。 */
export interface Here { tab: string; turn?: number; table?: string; row?: string; field?: string; editing?: boolean }
/** 也在看這張表的同事。row 與 field 只有自己也看得到那一格時才有。 */
export interface Other { who: string; row?: string; field?: string; editing?: boolean }

/**
 * total、totals 與每一組的數字包含所有頁，不只這一頁；groups 只有這一頁看得到的組。
 * 收合的組在分頁時算一列，所以 items 是要分頁的列數，first 是這一頁之前有幾筆展開的資料。
 */
export interface RowPage { rows: Row[]; total: number; totals: Totals; groups: Group[]; items: number; first: number }

/** 「問問看」的條件比篩選多幾種，都只用來查詢，不能存成檢視。 */
export interface AskFilter extends Filter {
  /** field 是用這個連結欄位連到的那張表的欄位。 */
  link?: string
  /** 從 field 到這個日期欄位相差幾天。 */
  to?: string
  /** 和同一筆的另一個欄位比，例如「訂的數量比庫存多」「業務和客戶的業務不同」；有 link 時是連結對象的欄位。 */
  than?: { field: string; link?: string; /** 先乘上這張表的這個數字欄位，例如「售價 × 數量」。 */ times?: string; /** 再乘上這個數，例如九五折是 0.95。 */ rate?: number }
  /** 有沒有（isTrue、isFalse）別張表的資料連過來；field 是那張表的名稱。op 是大小時，比的是那些資料的筆數，或 sum 那個欄位的合計。 */
  from?: string
  /** 有 from 時，那張表的資料還要符合這些條件，例如「沒有已出貨的單」。 */
  where?: (Filter & { link?: string })[]
  /** 有 from 時，把那張表的這個數字欄位加起來再比；沒有就是比筆數。 */
  sum?: string
}
/** 沒有 field 就是算筆數；to 是算兩個日期相差幾天。 */
export interface AskCalc {
  /** distinct 是有幾種不同的內容，spread 是最大與最小相差多少。 */
  op: 'count' | 'distinct' | 'spread' | RollupOp
  field?: string
  to?: string
  /** 到今天過了幾天（since）或離今天還有幾天（until）；只有一筆符合時才有意義。 */
  days?: 'since' | 'until'
  /** 乘上這個數，例如「買 3 台要多少錢」。 */
  copies?: number
  /** 合計再除以這個欄位的合計，例如「平均一台多少錢」。 */
  per?: string
  /** 先乘上這個欄位再算，例如「庫存 × 售價」；有 link 時是連結對象的欄位。 */
  times?: { field: string; link?: string }
  /** 符合這些條件的占全部的百分之幾；op 只能是 count 或 sum。 */
  share?: AskFilter[]
  /** 每一筆算完再減掉這個欄位，例如「售價 × 數量 − 金額」。 */
  minus?: string
  /** 同時算另一個欄位，並排著比；只算兩個都有填的，例如「預算和實際支出各多少」。 */
  also?: string
  /** 和連過來的資料的合計比，例如「庫存 − 已下單的數量」。left 是扣掉後剩多少，over 是反過來多出多少，times 是合計為這個欄位的幾倍，cover 是這個欄位為合計的幾倍。 */
  against?: { field: string; from: string; sum: string; where?: (Filter & { link?: string })[]; as: 'left' | 'over' | 'times' | 'cover' }
  /** 合計或筆數再除以有資料的月（季、年）數，例如「平均一個月花多少」；field 是日期欄位。 */
  each?: { field: string; every: 'week' | 'month' | 'quarter' | 'year' }
  /** 答案換成這個單位，例如欄位是「重量（公斤）」、要看公克；有 per 時只能是 %，表示占那個欄位合計的百分之幾。 */
  unit?: string
  /** 每一種各多少。 */
  by?: { field: string; link?: string; every?: Every }
  /** 只要最多或最少的幾組。 */
  top?: { desc: boolean; n: number }
  /** 只要算出來符合的那幾組，例如「超過 100 萬的客戶」。 */
  having?: { op: 'is' | 'gt' | 'gte' | 'lt' | 'lte'; value: string }
}
export interface AskSide { label: string; filters: AskFilter[] }
/** 一句話被理解成的查詢。 */
export interface AskPlan {
  match: 'all' | 'any'
  filters: AskFilter[]
  /** 有 to 時，依兩個日期相差幾天排列。 */
  sorts: (Sort & { to?: string; /** 先乘上這個欄位再排。 */ times?: string })[]
  /** 依 sorts 只取前幾筆；同樣大小的一起列出。 */
  take: number | null
  calc: AskCalc | null
  /** 拿這幾邊的 calc 互相比較；desc 是在問哪一邊比較大。 */
  versus: { sides: AskSide[]; desc: boolean } | null
}

/** by 是寫用量的表。names 是名稱很像、要先挑的；row 是挑好的那一筆。 */
export interface BomAnswer { by: string; up: boolean; n: string; row?: string; say: string; /** 一起說的限制。 */ notes: string[]; items: { id: string; name: string; total: string }[]; more: number; names?: { id: string; name: string }[] }

/** 用一句話問資料的結果。filters 是問題被理解成的條件，提問的人可以拿掉。 */
export interface Answer extends AskPlan {
  /** 看不出在問哪張表時是 null。 */
  table: string | null
  /** 問題裡沒有用到的內容。 */
  unsure: string[]
  /** 說明前因後果、不像條件，所以沒有拿來查的話。 */
  aside?: string[]
  /** 好幾張表都說得通，先問要查哪一張；這時沒有列出資料。 */
  which?: string[]
  /** 模型與內建的規則讀出不同的結果時，另一種讀法。 */
  other?: AskPlan & { table: string; unsure: string[] }
  /** fallback 是模型暫時不能用，改用內建的規則。 */
  by: 'ai' | 'rules' | 'fallback'
  rows: Row[]
  total: number
  /** calc 的結果；分組或比較時是 null。 */
  value: string | null
  groups: { label: string | null; value: string | null; count: number; also?: string | null }[] | null
  /** calc.also 的結果；分組時在 groups 裡。 */
  also?: string | null
  /** calc 有 also 或 minus 時，少填其中一個而沒有算進去的筆數。 */
  skipped?: number
  /** diff 是兩邊相差多少；一樣時沒有 winner。 */
  sides: { items: { label: string; value: string | null; count: number }[]; diff: string | null; winner: string | null } | null
  /** 一筆都沒有時，拿掉第幾個條件就會有幾筆。 */
  near: { without: number; count: number }[]
  /** 沒用到的內容可能是在說這個勾選欄位。 */
  maybe: { word: string; field: string }[]
  /** 問的是料件結構：說出答案，整份在結構那一頁看。 */
  bom?: BomAnswer
}

/** 一次找遍看得到的每張表。 */
export interface FindResult {
  /** exact 是真的有這些字；near 是沒有一模一樣的，改列讀音或寫法很像的；fewer 是少看了一個詞（fewer 的第一項）。 */
  how: 'exact' | 'near' | 'fewer'
  /** 最像的在前面。search 是在那張表裡搜尋時要打的字，null 表示寫法很像、照原本的字找不到。 */
  tables: { table: string; total: number; rows: Row[]; search: string | null; /** 這張表的資料只是連到它，不是它本身。 */ mentions: boolean }[]
  /** 名稱裡有這些字的表格。 */
  named: string[]
  /** 幾個詞沒有同時出現時，少看第幾個詞（從 0 開始，重複的詞算一次）就有幾筆。 */
  fewer: { without: number; total: number }[]
  /** 沒用到的那個詞，可能是在說這些選項。 */
  maybe: string[]
  /** 時間不夠或出錯，沒有找完的表格；不能說成沒有。 */
  unfinished: string[]
}

/** 結果太多時，挑哪個欄位的哪個內容最快縮小範圍。 */
export interface Narrowing {
  field: string
  /** 總共有幾種內容；choices 只列最多的幾種。 */
  kinds: number
  choices: { text: string; count: number; filters: Filter[] }[]
}

/** 這一筆有加總對方的欄位時，sums 是加總的欄位與日期，每一筆的 values 就是那兩格，看得出合計怎麼來的。 */
export interface Backlink { table: string; field: string; total: number; sums?: { amount: string; day?: string }; /** 用這幾欄的內容認出是哪一筆。 */ about?: string[]; rows: { id: string; label: string | null; values?: Record<string, CellValue> }[] }

/** 整組一起改時左邊的清單；counts 和 familyOf 的順序一樣。 */
export interface FamilyList { total: number; rows: { id: string; label: string | null; counts: number[] }[] }
export interface FamilyRows { row: Row; parts: { table: string; total: number; rows: Row[] }[] }

/** 好幾筆各有幾筆連過來，和每張表一共幾筆（不重複算）。 */
export interface LinkCounts { each: number[]; tables: { table: string; total: number }[] }

export interface DeletedRow { id: string; label: string | null; deletedAt: string; /** 別人刪除的才有；只有管理者看得到。 */ by?: string }

/** 一次可以復原的修改。套用後會得到另一個 Change，用來還原。 */
export interface Change {
  /** expect 是預期的目前內容；別人改過就跳過這一筆，不蓋掉。 */
  update?: { id: string; values: Record<string, CellValue>; expect?: Record<string, CellValue> }[]
  remove?: string[]
  /** 新增的內容；只有伺服器自己組的修改會用到。 */
  insert?: Record<string, CellValue>[]
  /** 最近刪除的資料的編號。 */
  restore?: string[]
  /** 牽連太多筆、備份不了時還是要刪；已經確認過刪了就沒了。 */
  forever?: boolean
  /** 救回時，當時連著一起刪掉的也跟著救回。 */
  whole?: boolean
  /** 改回以前的內容時，已經拿掉的選項一起加回來。 */
  revive?: boolean
  /** 合併兩筆時，別張表連過來的資料跟著改；和這張表的修改一起成功或一起不改。 */
  others?: { table: string; update: NonNullable<Change['update']> }[]
  /** 合併到哪一筆：他看不到的連結由系統改到這一筆，復原時改回來。 */
  into?: string
  /** 別張表連著的資料一起刪除，或一起救回；和這張表的一起成功或一起不改。 */
  also?: { table: string; remove?: string[]; restore?: string[] }[]
  /** 這一欄填的是接著編的號碼；有人先用掉時，從最後一號接著編。 */
  number?: Numbering[]
  /** 按「復原」或「重做」來的；AI 填的那幾格跟著回到之前的狀態。 */
  back?: boolean
  /** 用說的改的，記在修改紀錄上。 */
  spoken?: boolean
  /** 這一欄只是換了寫法，或把選項併在一起，不是內容變了；用到原本寫法的條件跟著改。 */
  same?: string
}

/** 刪除之前，別的資料有哪些連著要刪的這幾筆。 */
export interface Attached {
  table: string
  /** 用哪幾欄連過來。 */
  fields: string[]
  total: number
  /** 一定要挑一筆，不能變空白的那一欄。 */
  required?: string
  /** 資料庫設定成跟著刪除，不能留下來；救回時也跟著回來。 */
  falls?: true
  /** 不能一起刪除的原因：沒有權限、要先經過同意、刪了救不回來。 */
  blocked?: 'can' | 'gate' | 'lost'
  /** 認得出是哪一筆的內容；太多筆時只有前面的。deeper 是還有別的資料連著它。 */
  rows: { id: string; label: string | null; about: Record<string, CellValue>; deeper?: true }[]
  /** 其餘的編號，不列出內容。 */
  rest: string[]
}

/** 刪除之前先看會牽連什麼。 */
export interface Attachment {
  found: Attached[]
  /** 還有他看不到的資料連著；不說是什麼、有幾筆。 */
  unseen?: true
  /** 牽連太多筆，系統備份不了；要確認過刪了就沒了才能刪，看不到全部的人不能刪。 */
  many?: true
}

export interface ChangeResult {
  rows: Row[]
  /** 已經無法還原時是 null。 */
  undo: Change | null
  /** 後來被別人改過，所以沒有套用的筆數。 */
  skipped: number
  /** 跟著救回的，和救不回來的；沒有 table 的是他看不到的。 */
  along?: { table: string; label: string | null }[]
  left?: { table?: string; label?: string | null; why: string }[]
  /** 改了名單上的名稱，用到它的條件也跟著改了。 */
  followed?: boolean
  /** 有幾件送給負責人，同意之後才會改。 */
  proposed?: number
  /** 因為這次修改，自動做了什麼。 */
  automated?: Automated[]
}

export interface PasteResult extends ChangeResult {
  linked: AddedNames[]
  /** 名單裡還沒有的名稱；那幾格沒有貼上。 */
  newNames: NewNames[]
  /** rejected 裡面，把名稱加進名單就能用的是哪幾格。 */
  missing: { row: number; field: string }[]
  /** 貼上的每一列是哪一筆；整列都空白或貼不上時沒有新增，是 null。 */
  ids: (string | null)[]
  rejected: number; samples: { field: string; value: string }[] }

/** 貼上的內容適合放進哪些表；依適合的程度排列。 */
export interface TableMatch {
  table: string
  /** 貼上的每一欄對到哪個欄位。 */
  map: (string | null)[]
  /** 貼上的哪幾欄打的是這張表的編號：第幾欄、哪一個欄位、幾筆找得到。 */
  codes: { at: number; field: string; known: number }[]
  /** 大約有幾筆可能已經在表裡。 */
  known: number
  score: number
}
export interface MatchResult { headed: boolean; tables: TableMatch[] }

/** 貼上的一筆和表格裡的資料比對後的結果。 */
export interface CompareRow {
  /** 每一格轉成欄位類型後的值，空白是 null。 */
  values: CellValue[]
  /** 不符合欄位類型的格子。 */
  bad: number[]
  /** bad 裡面，只要把沒有的名稱加進對方那張表就能用的。 */
  fresh: number[]
  /** exact 時 matches 是同一筆，否則是很像的。 */
  exact: boolean
  /** 判斷的欄位對不到，是用名稱找到的。 */
  named?: true
  matches: Row[]
  /** 和貼上的前面第幾筆是同一筆。 */
  repeats: number | null
}
export interface CompareResult {
  /** 用來判斷是不是同一筆的欄位；空的表示不比對。 */
  key: string[]
  rows: CompareRow[]
  newNames: NewNames[]
  /** 表格太大，只找了完全相同的。 */
  exactOnly: boolean
}

/** 可以跟著搬到新表的欄位；連結與算出來的不行。 */
export const canSplit = (f: Field) => !f.primaryKey && !f.readonly && !f.linkTable && !f.cell && f.kind !== 'other' && f.kind !== 'masked'
/** 可以用來代表新表每一筆的欄位，例如客戶名稱。 */
export const canSplitBy = (f: Field) => canSplit(f) && (f.kind === 'text' || f.kind === 'select')

/** 把一直重複的內容搬到新的表：by 相同的算同一筆，fields 跟著搬過去。 */
export interface Split { by: string; fields: string[]; /** 內容不一致時要留下哪一個；沒有挑的留最常出現的。 */ keep?: SplitKeep[] }
/** key 是 SplitPreview.conflicts 的 key。文字欄位可以自己打，其他的要是原本就有的內容。 */
export interface SplitKeep { key: string; field: string; value: string }
/** 復原拆開時要用的：會和拆開後不一樣的格子原本是什麼，內容都用 PostgreSQL 的文字寫法。 */
export interface SplitBack {
  created: string; link: string
  fields: { name: string; type: string; kind: FieldKind; options: string[]; required: boolean }[]
  cells: { id: string; field: string; now: string | null; was: string | null }[]
  forms: { view: string; form: FormConfig }[]
}
/** 改回自己打字之前的樣子，用來整次復原。 */
export interface LinkBack {
  field: string; to: string; many: boolean
  /** 當時一起改了名稱的話，原本的名稱。 */
  was: string
  /** 從對方帶出來的欄位：name 是這張表上的名稱。 */
  lookups: { name: string; field: string }[]
  /** now 是改成的文字，links 是原本挑了對方的哪幾筆。 */
  cells: { id: string; now: string | null; links: string[] }[]
}
export interface SplitSuggestion extends Split { table: string }
export interface SplitChoice { value: string; count: number; /** 編號最大的那一筆寫的。 */ last?: boolean }
export interface SplitPreview {
  /** 有填 by 的筆數，以及會變成新表的幾筆。 */
  rows: number
  groups: number
  /** 原本的表用哪一欄連過去；那一欄顯示新表的名稱欄位。 */
  link: string
  /** 每個可以搬的欄位，有幾組的內容前後不一致。 */
  differing: Record<string, number>
  /** 選到的欄位裡內容不一致的，最常出現的排前面，沒有另外挑時留第一個；太多時只列前面的。 */
  conflicts: { key: string; by: string; field: string; choices: SplitChoice[] }[]
  /** 沒有填 by、卻填了其他選到的欄位的筆數；這些內容搬不過去。 */
  orphans: number
  /** 會消失的內容有幾處：不一致的加上搬不過去的。 */
  lost: number
  /** 原本空白、會補上內容的格數。 */
  filled: number
  /** 只差大小寫或前後空白、會合併成一筆的，例如「ABC、abc」。 */
  merged: string[]
  /** 新表的前幾筆，依 by 與 fields 的順序。 */
  samples: (string | null)[][]
  /** samples 每一筆的 key，和 conflicts 的 key 相同。 */
  keys: string[]
}

/** 哪一張表的哪一筆。 */
export interface Pin { table: string; row: string }
export interface ShelfItem { table: string; row: Row }

/** 更新時用來找出同一筆的欄位；連結、勾選與複選不能代表一筆資料。 */
export const canMatch = (f: Field) => !f.cell && kindCan(f.kind, 'match')

/** 連結的欄位裡，對方那張表還沒有的名稱。 */
export interface NewNames { field: string; table: string; /** 其中幾個。 */ names: string[]; count: number; /** 能不能只用名稱加進去。 */ canAdd: boolean }
/** 一起加進別張表的資料，用來復原。 */
export interface AddedNames { table: string; ids: string[] }
/** 只有名稱也能加一筆：其他欄位都不是一定要填，也看得到全部，才知道是不是真的沒有。 */
export const canAddName = (t: Table) => t.can.insert && !t.limit && !!t.primaryKey && !!t.labelField && !t.fields.some((f) => (f.name === t.labelField ? f.readonly : f.required && !f.readonly))

/** 匯入前檢查與匯入完成後的結果。 */
export interface ImportResult {
  /** 送出、等負責人同意的筆數。 */
  proposed?: number
  table: string
  rows: number
  /** 格式不符、會變成空白的格數。 */
  blanked: number
  samples: { row: number; field: string; value: string }[]
  newNames?: NewNames[]
  linked?: AddedNames[]
  /** 直接新增時，檔案裡有幾筆看起來已經在表格裡。 */
  existing?: { /** 沒有時，是整筆都一樣，而且沒有欄位認得出是哪一筆。 */ field?: string; count: number }
  /** 依某個欄位更新原有資料時的結果。 */
  merge?: {
    added: number; updated: number; same: number
    /** 格式不符，所以保留原本內容的格數。 */
    kept: number
    /** 檔案裡整筆都一樣、只留一筆的，拿掉了幾筆。 */
    repeated?: number
    /** 表格裡有、檔案裡沒有的筆數；不會動到。 */
    untouched: number
    /** 其中幾筆的名稱，讓人知道是誰。 */
    untouchedNames: string[]
    /** 每個欄位改到幾筆。 */
    touched: { field: string; count: number }[]
    /** 只有檢查時有：哪幾筆不一樣（row 是原本的內容）、哪幾列是新的；at 是檔案裡的第幾列，從 0 開始。 */
    changes?: { at: number; row: Row; fields: string[] }[]
    fresh?: number[]
    /** 只有檢查時有：判斷的欄位一樣，這幾欄卻不像同一筆。畫面上先不更新，由人決定。 */
    doubts?: { at: number; fields: string[] }[]
    /** 只有檢查時有：要新增的裡面，表裡已經有很像的。 */
    alike?: { at: number; name: string }[]
    /** 只有檢查時有：每一列要更新的那一筆當時的樣子，寫入時送回來，才知道看過之後有沒有被別人改過。 */
    seen?: Record<number, string>
  }
  /** 看過之後又被別人改過、新增或刪掉的是檔案裡的哪幾列；有的話什麼都沒有寫入。 */
  moved?: number[]
  /** 筆數太多時不能一次復原，就沒有這個欄位。 */
  undo?: Change | null
}

/** 一次最多可以修改或復原的筆數。 */
export const MAX_CHANGES = 5000

export interface ConvertPreview {
  total: number; failing: number; samples: string[]
  /** 換了寫法的例子：114/3/1 讀成 2025-03-01。 */
  read?: { from: string; to: string }[]
  /** 會拿掉的單位，以及因為單位或時間而少掉一點內容的筆數。 */
  units?: string[]; trimmed?: number
}

/** 可以改成從另一張表挑選的欄位。 */
export const canConnect = (f: Field) => !f.primaryKey && !f.readonly && !f.linkTable && !f.cell && ['text', 'select'].includes(f.kind)

/** 用名稱對應到另一張表的結果；rows 是這張表的筆數。 */
export interface ConnectPreview {
  /** 用對方的哪一欄對應。 */
  label: string
  /** 名稱對不到時，也拿對方的這幾欄（編號）來對。 */
  codes: string[]
  /** 對方還沒有任何內容。 */
  empty: boolean
  found: number
  /** 對到的名稱，舉幾個。 */
  names: string[]
  /** 對方沒有的；values 是不同的名稱有幾個。 */
  missing: { rows: number; values: number; samples: { value: string; rows: number; /** 寫法很像的那一筆。 */ like?: { id: string; name: string } }[] }
  /** 對方有好幾筆同名，不知道是哪一筆。 */
  ambiguous: { rows: number; samples: string[] }
  /** 目前填的內容，用來畫改完的樣子。 */
  cells: string[]
  /** 對不到的裡面，有幾筆像是一格寫了好幾個。 */
  several: number
  /** 能不能把沒有的直接加到對方那張表。 */
  canAdd: boolean
  /** 加過去之後，誰會看到原本看不到的內容。 */
  seenBy: string[]
  /** 兩邊都有的欄位（例如部門），自己填的和對方的有幾筆不一樣。 */
  twins: { field: string; differ: number; samples: { name: string; mine: string; theirs: string | null }[] }[]
}
/** 這一欄打的內容，大多已經在另一張表裡；values 是不同的內容有幾個。 */
export interface ConnectSuggestion { field: string; to: string; values: number; found: number; example: string; /** 一格裡寫了好幾個。 */ many?: boolean }
/** 這張表最值得整理的一件事。count 是同樣的內容最多抄了幾次，example 是哪一個。 */
/** 哪幾欄改成一格存一筆；at 是那一欄代表哪個月。measure 相同的是同一種內容，存在明細表的 value 那一欄。 */
export interface Spread {
  columns: { field: string; at: string; measure: string }[]
  /** at 是不是日期。 */
  dated: boolean
  by: string
  values: { measure: string; value: string }[]
}
/** name 是明細表的名稱。 */
export interface SpreadSuggestion extends Spread { table: string; name: string; unit: string }
export interface SpreadPreview {
  rows: number
  /** 會存成幾筆。 */
  cells: number
  /** 明細表用這個欄位連回來。 */
  link: string
  /** 內容剛好是加總的欄位，之後會自動加總。 */
  totals: { field: string; value: string }[]
  samples: { name: string | null; values: Record<string, string | null> }[]
}

/** declined 是他自己按過「先不要」的，不再主動問。 */
export type Advice = ({ spread: SpreadSuggestion } | { connect: ConnectSuggestion } | { split: Split & { example: string; count: number } }) & { declined?: boolean }

const thing = (s: string) => s.trim().replace(/(名稱|姓名|名字)$/, '').toLowerCase()
const list = (s: string) => s.trim().replace(/(資料表|清單|名單|名冊|列表|主檔|資料|表)$/, '').toLowerCase()

/** 欄位取的名稱正好是哪張表裡的東西，例如「客戶」或「客戶名稱」對應到「客戶名單」。 */
export function tableNamed(field: string, tables: Table[]) {
  const name = thing(field)
  return name ? tables.find((t) => t.primaryKey && t.labelField && [t.name.trim().toLowerCase(), list(t.name)].includes(name)) : undefined
}

/** 這一欄就是這張表自己在記的東西，例如「設備清單」裡的「設備名稱」，不是從別張表挑的。 */
export const ownName = (field: string, table: string) => thing(field) !== '' && list(table).endsWith(thing(field))

/** 名稱只有後半段相同，例如「承辦廠商」和「廠商」、「客戶」和「往來客戶」。不一定是同一件事，所以光憑名稱只用來問，不先選好。 */
export function tablesLike(field: string, tables: Table[]) {
  const name = thing(field)
  return tables.filter((t) => {
    const other = list(t.name)
    return t.primaryKey && t.labelField && Math.min(name.length, other.length) >= 2 && (name.endsWith(other) || other.endsWith(name))
  })
}
export function tableLike(field: string, tables: Table[]) {
  const like = tablesLike(field, tables)
  return like.length === 1 ? like[0] : undefined
}
/** 兩個欄位記的是同一種內容，例如「承辦廠商」和「承辦廠商名稱」。 */
export const sameThing = (a: string, b: string) => thing(a) !== '' && thing(a) === thing(b)

/** 這一欄打的 values 個名稱裡，有 found 個已經在 to 這張表。 */
export interface NameMatch { to: string; values: number; found: number }
/** 剛好有一兩個相同不算，大部分都要對得到。 */
export const mostlyIn = ({ found, values }: { found: number; values: number }) => found >= 2 && found * 10 >= values * 6
/** 別張表同樣名稱的欄位是怎麼填的，用來判斷新的欄位該不該從 to 挑選；linked 表示那一欄就是從 to 挑的。 */
export interface FieldHint extends NameMatch { table: string; field: string; linked: boolean }

/** 每個人自己按了「先不要」的建議；內容不同就算另一件。 */
export const adviceKey = (a: Advice): string[] => ('connect' in a ? ['connect', a.connect.field, a.connect.to] : 'spread' in a ? ['spread', a.spread.unit, a.spread.columns[0]!.field] : ['split', a.split.by])

/** 寫法不同時，由使用者指出這個內容就是對方的哪一筆。 */
export interface SameAs { value: string; id: string }

export const emptyConfig = (): ViewConfig => ({ match: 'all', filters: [], sorts: [], hidden: [] })

const text: FilterOp[] = ['contains', 'notContains', 'is', 'isNot', 'oneOf', 'empty', 'notEmpty']
const ordered: FilterOp[] = ['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty']

export const OPS: Record<FieldKind, FilterOp[]> = {
  text,
  longtext: text,
  number: ordered,
  // 最常問的是「從哪天起」，包含當天。
  date: ['gte', 'lte', 'is', 'isNot', 'gt', 'lt', 'empty', 'notEmpty', 'during', 'notDuring', 'within', 'past'],
  datetime: ['gte', 'lte', 'gt', 'lt', 'empty', 'notEmpty', 'during', 'notDuring', 'within', 'past'],
  checkbox: ['isTrue', 'isFalse'],
  select: ['is', 'isNot', 'oneOf', 'empty', 'notEmpty'],
  multi: ['contains', 'notContains', 'empty', 'notEmpty'],
  person: ['isMe', 'is', 'isNot', 'empty', 'notEmpty'],
  // 用對方的名稱比對，不是編號。
  link: ['contains', 'notContains', 'is', 'isNot', 'oneOf', 'empty', 'notEmpty'],
  links: ['contains', 'notContains', 'empty', 'notEmpty'],
  other: ['contains', 'notContains', 'empty', 'notEmpty'],
  image: ['empty', 'notEmpty'],
  // 用檔名找。
  file: ['contains', 'notContains', 'empty', 'notEmpty'],
  masked: [],
}

/** 內容是不是一樣，照文字比；選項和文字也可以互相比。人只和人比。 */
const WORDS: FieldKind[] = ['text', 'select']
export const comparesText = (kind: FieldKind) => WORDS.includes(kind) || kind === 'person'
/** 可以拿來和這個條件比的其他欄位：同樣是數字、同樣是日期，或看文字是不是一樣。 */
export const comparable = <T extends Pick<Field, 'name' | 'kind'>>(fields: T[], { field, op }: Filter): T[] => {
  const kind = fields.find((f) => f.name === field)?.kind
  if (kind && comparesText(kind)) return op === 'is' || op === 'isNot' ? fields.filter((f) => f.name !== field && (kind === 'person' ? f.kind === kind : WORDS.includes(f.kind))) : []
  return ['is', 'isNot', 'gt', 'gte', 'lt', 'lte'].includes(op) && ['number', 'date', 'datetime'].includes(kind!) ? fields.filter((f) => f.kind === kind && f.name !== field) : []
}
/** 一個顏色的全部條件，都符合才上色。 */
export const markFilters = ({ field, op, value, than, and = [] }: Mark): Filter[] => [{ field, op, ...(value !== undefined && { value }), ...(than !== undefined && { than }) }, ...and]
/** 條件填完了沒有。 */
export const isComplete = (f: Filter) => !opNeedsValue(f.op) || !!f.value || f.than !== undefined
export const opNeedsValue = (op: FilterOp) => !['isTrue', 'isFalse', 'empty', 'notEmpty', 'isMe', 'past'].includes(op)

/** 可以互相轉換的欄位類型。改成連結要對應到另一張表，見 canConnect。 */
export const CONVERTIBLE = kindsThatCan('convert')

type PeriodUnit = 'day' | 'week' | 'month' | 'quarter' | 'year'
const PERIOD_OF: Record<string, [PeriodUnit, number]> = {
  今天: ['day', 0], 這個星期: ['week', 0], 上個星期: ['week', -1], 下個星期: ['week', 1], 這個月: ['month', 0], 上個月: ['month', -1], 下個月: ['month', 1],
  這一季: ['quarter', 0], 上一季: ['quarter', -1], 下一季: ['quarter', 1], 今年: ['year', 0], 去年: ['year', -1], 明年: ['year', 1],
}
/** 不管哪一年，只看月份；生日、到職週年都是這樣找。 */
const ANNUAL = /^(這個月|下個月|上個月|(1[0-2]|[1-9]) 月)（每年）$/
export const ANNUALS = ['這個月', '下個月', '上個月', ...Array.from({ length: 12 }, (_, i) => `${i + 1} 月`)].map((m) => `${m}（每年）`)
export const annualMonth = (value: string, today: string): number | null => {
  const found = ANNUAL.exec(value)
  if (!found) return null
  return found[2] ? Number(found[2]) : (Number(today.slice(5, 7)) + { 這個月: 0, 下個月: 1, 上個月: -1 }[found[1] as '這個月']! + 11) % 12 + 1
}
/** 每天打開都會跟著今天改變的時間範圍。 */
export const PERIODS = Object.keys(PERIOD_OF)

/** 固定的半年，例如「2026 年上半年」。 */
const HALF = /^(\d{4}) 年(上|下)半年$/
/** 今年和明年的上、下半年。 */
export const halvesOf = (today: string) => [0, 1].flatMap((n) => ['上', '下'].map((h) => `${Number(today.slice(0, 4)) + n} 年${h}半年`))

/** 固定的某一季，例如「2027 年第 1 季」。 */
const QUARTER = /^(\d{4}) 年第 ([1-4]) 季$/
/** 今年和明年的每一季。 */
export const quartersOf = (today: string) => [0, 1].flatMap((n) => [1, 2, 3, 4].map((q) => `${Number(today.slice(0, 4)) + n} 年第 ${q} 季`))

/** 這段時間從哪天開始、到哪天之前（不含）；shift 是再往前或往後幾段，例如 -1 是前一個月。星期從星期一開始。 */
export function periodRange(period: string, today: string, shift = 0): { from: string; to: string } | null {
  const quarter = QUARTER.exec(period), half = HALF.exec(period), fixed = quarter ?? half
  if (fixed) {
    const months = quarter ? 3 : 6, nth = quarter ? Number(quarter[2]) - 1 : half![2] === '上' ? 0 : 1
    const at = (n: number) => new Date(Date.UTC(Number(fixed[1]), (nth + n) * months, 1)).toISOString().slice(0, 10)
    return { from: at(shift), to: at(shift + 1) }
  }
  const found = Object.hasOwn(PERIOD_OF, period) ? PERIOD_OF[period] : undefined
  if (!found) return null
  const [unit, offset] = found, [y, m, d] = today.split('-').map(Number) as [number, number, number]
  const start = (n: number) => {
    const date = unit === 'day' ? Date.UTC(y, m - 1, d + n) : unit === 'week' ? Date.UTC(y, m - 1, d - (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 + n * 7)
      : unit === 'month' ? Date.UTC(y, m - 1 + n, 1) : unit === 'quarter' ? Date.UTC(y, Math.floor((m - 1) / 3) * 3 + n * 3, 1) : Date.UTC(y + n, 0, 1)
    return new Date(date).toISOString().slice(0, 10)
  }
  return { from: start(offset + shift), to: start(offset + shift + 1) }
}

// ---- 可疑的資料 ----

/**
 * 和其他筆不一樣、可能打錯的資料，同一欄同一種問題放在一起。
 * blank 平常都會填；number 差很多；date 年份不對；order 比 other 早；shape 樣子不同；spelling 同一個東西兩種寫法；repeat 可能登記了兩次。
 */
export interface Suspect {
  /** 後四種是從最近兩週的修改看出來的：被清空、差一個零、兩個人改來改去、新增時漏填。 */
  kind: 'blank' | 'number' | 'date' | 'order' | 'shape' | 'spelling' | 'repeat' | 'cleared' | 'zeros' | 'tug' | 'missing'
  field: string
  /** order 是應該比較早的那一欄；number 是依哪一欄分開看。 */
  other?: string
  /** 平常的範圍，或平常的樣子。 */
  usual?: [string, string]
  /** shape：每一筆的長度都一樣，所以說得出少了幾個字。 */
  fixed?: boolean
  total: number
  items: SuspectItem[]
}
export interface SuspectItem {
  /** 標成「這是對的」時用的代號。 */
  key: string
  /** 先給看的幾筆；ids 是全部。 */
  rows: Row[]
  ids: string[]
  usual?: [string, string]
  /** 建議改成什麼；sure 是可以整批照改的。 */
  fix?: { field: string; value: string; sure: boolean; /** 連結欄位對方的名稱。 */ label?: string }
  /** 這一格最近是怎麼改的，由早到晚。 */
  past?: (FieldEdit & { at: string; by: string })[]
  /** spelling：現在的寫法，以及建議的寫法有幾筆。 */
  from?: string
  count?: number
}

/** AI 對一項可疑的資料提的建議：改成什麼、覺得是對的，或看不出來要問人。labels 是連結欄位的編號對應名稱。 */
export interface Suggestion {
  key: string; by: string; do: 'fix' | 'right' | 'ask'
  field?: string; value?: CellValue; labels?: FieldEdit['labels']
  /** 重複的那一組裡，要改的是哪一筆。 */
  row?: string
  /** 依據；ask 是要問的話。 */
  basis: string
  /** 依據在哪幾筆，讓人打開核對；看不到的不列。 */
  see: { table: string; id: string; name: string }[]
  /** 依據的那幾筆裡找不到建議的內容。 */
  unseen?: boolean
  /** 依據寫的是另一個編號。 */
  stray?: string
}

/** 別人在 since 之後改了什麼，每張表一項；at 是查的時間，看完後從這裡接著算。 */
export interface News { since: string; at: string; tables: { table: string; edits: TableEdit[] }[] }

/** 一張表在一週裡的變化。edits 是每一格這週開始和結束時的內容，中間改了又改回的不算；removed 只有看得到整張表的人才有。 */
export interface WeekTable {
  table: string
  added: number; names: { row: string; name: string | null }[]
  changed: number; fields: { field: string; rows: number }[]; edits: (FieldEdit & { row: string; name: string | null; at: string; by: string; /** 透過什麼改的；自己動手改的沒有。 */ via?: string })[]
  removed: number; people: string[]
  /** 改得太多，沒有整理。 */
  tooMany?: true
}
/** from 到 to 都是日期，包含頭尾。seen 是這個人看過了。 */
export interface Week { from: string; to: string; seen: boolean; tables: WeekTable[] }

/** 正式站的 VM 需要管理員處理的事；沒有問題的就沒有那一項。 */
export interface HostProblems {
  /** 昨晚沒有備份成功；last 是最近一次成功的時間。 */
  backup?: { last: string | null }
  /** 最近一次還原演練沒有成功，備份可能不能用。 */
  drill?: true
  /** 磁碟剩下幾 GB。 */
  free?: number
  /** 網站的憑證到什麼時候。 */
  cert?: string
}

// ---- 自動化 ----

/** 自動新增的一筆裡，這一欄要填什麼：來源那一筆的欄位、固定的內容、連回來源那一筆、今天起幾天後，或接著編號。 */
export interface Fill { field: string; from?: string; value?: string; self?: true; days?: number; serial?: true }
export interface AutomationConfig extends Condition {
  /** fields 是這張表的人員欄位，people 是固定的同事。 */
  notify?: { fields: string[]; people: string[] }
  create?: { table: string; values: Fill[] }
  /** 通知其他系統時送出哪些欄位；網址另外存，只有管理者能設定。 */
  send?: { fields: string[] }
  /** 算「今天」用的時區。 */
  zone: string
  /** 會因此看到原本看不到的內容的人；設定的人同意過。 */
  seenBy?: string[]
}
/** config 是 null 表示它會新增到讀的人看不到的表。 */
export interface Automation {
  id: string; name: string; config: AutomationConfig | null; active: boolean
  /** 用誰的權限做；已經離開的是 null。 */
  by: string | null
  /** 看不到新增到哪裡的人，沒有 made。 */
  last: { at: string; made?: number; told: number; sent?: number; note?: string } | null
  error: string | null
  /** 要通知其他系統的，有幾筆沒送到。 */
  unsent?: number
  /** 還沒送到、之後會再試的；error 是上次沒送到的原因，還沒試過的是 null。 */
  trying?: { count: number; error: string | null } | null
}
export interface HookSend { id: string; row: string; /** 看得到時才有名稱。 */ label?: string; /** dropped 是沒送到，管理者說不用再送。 */ state: 'waiting' | 'sent' | 'failed' | 'dropped'; tries: number; at: string; error: string | null }
/** 一個自動化有幾筆沒送到其他系統，也不會再自動試；error 是最近一次的原因。 */
export interface Unsent { id: string; name: string; table: string; count: number; error: string | null }
/** host 是網址的主機；secret 是對方用來驗證簽章的密鑰。 */
export interface HookInfo { host: string; secret: string; sends: HookSend[] }
/** 儲存前先看會怎樣。now 是現在就符合的筆數；sample 是拿其中一筆當例子，會新增什麼。 */
export interface AutomationCheck { seenBy: string[]; now: number; sample: { label: string; values: { field: string; text: string }[] } | null }
/** 一次修改之後自動做了什麼。 */
export interface Automated { name: string; made?: { table: string; ids: string[] }; /** 通知了幾個人。 */ told: number; /** 要通知的就是改的人自己。 */ self?: true; /** 有幾筆會通知其他系統。 */ sent?: number; note?: string }
export interface Notice { id: string; /** 看不到條件用的欄位時是 null。 */ name: string | null; table: string; row: string; label: string; by: string | null; at: string }

/** 訂閱之後要不要寄信：不寄、改了就寄（一小時最多一封），或每天早上一封。 */
export type WatchMail = 'no' | 'soon' | 'day'
/** 自己訂閱的一張表，或其中一筆。label 是 null 表示那一筆已經刪除，或現在看不到。 */
export interface Watch { id: string; table: string; row: string | null; label: string | null; mail: WatchMail }
export interface WatchList { /** 能不能寄信。 */ mail: boolean; watches: Watch[] }
/** 訂閱的東西從上次看過之後，別人改了什麼；at 是算到什麼時候。 */
export interface WatchNews { id: string; table: string; row: string | null; label: string | null; at: string; news: WeekTable; /** 這段時間別人貼了告示。 */ sign?: Pick<Sign, 'text' | 'until' | 'by'>; /** 這段時間別人怎麼改了欄位。 */ columns?: ColumnNews[] }
/** was 是原本的名稱；kinds 是換類型之前與之後。by 是改的人，照先後。 */
export interface ColumnNews { how: 'added' | 'deleted' | 'changed'; name: string; was: string; kinds?: [FieldKind, FieldKind]; by: string[] }

/** 能用來判斷「變成」的欄位：內容存在這張表，由人填的。 */
export const canTrigger = (f: Field) => !f.readonly && !f.primaryKey && !isBorrowed(f) && !f.via && !f.formula && OPS[f.kind].length > 0 && f.kind !== 'other' && f.kind !== 'masked'
/** 能送給其他系統的欄位。 */
export const canSend = (f: Field) => f.kind !== 'other' && f.kind !== 'masked' && !f.sealed
/** 能標成機密的欄位。算出來與帶出來的跟著原本的那一欄；編號用來分辨每一筆，沒有它對方什麼都對不起來。 */
export const canSeal = (f: Field) => !f.primaryKey && !isBorrowed(f) && !f.cell
/** 每天都會變的，沒有人修改就不會觸發；那種用提醒。 */
export const TRIGGER_OPS = (kind: FieldKind) => OPS[kind].filter((op) => !['within', 'past', 'during', 'notDuring', 'isMe'].includes(op))
/** 自動新增時填得進去的欄位。 */
export const canFill = (f: Field) => !f.readonly && !isBorrowed(f) && !f.formula && f.kind in FILLS
const words: FieldKind[] = ['text', 'longtext', 'number', 'date', 'select', 'multi', 'person', 'link']
const FILLS: Partial<Record<FieldKind, FieldKind[]>> = {
  text: words, longtext: words, number: ['number'], checkbox: ['checkbox'], date: ['date'], datetime: ['datetime'],
  select: ['select', 'text'], multi: ['multi', 'select'], person: ['person'], link: ['link'], links: ['link', 'links'],
}
/** 來源的這一欄能不能填進去。 */
export const fitsFill = (to: Field, from: Field) => !isBorrowed(from) && !!FILLS[to.kind]?.includes(from.kind) && (!to.linkTable || to.linkTable === from.linkTable)
