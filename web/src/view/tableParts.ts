import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { AnswerShown, Attachment, Change, Quiet, StaleDraft, Advice, Split, Group, Arrangement, CellValue, Condition, NewRule, Field, Filter, GroupPath, Row, RowPage, Table, View, ViewConfig, ViewKind, SpreadSuggestion, KeyChange, Database, Sort, Total } from '../../../shared/types.ts'
import type { useApi } from '../api.ts'
import type { Gone } from './gone.ts'
import type { useOrigin } from './origin.ts'
import type { Gain } from './gains.ts'
import type { useMade } from '../table/Made.tsx'
import type { useHistory, Stepped, Aim } from '../row/history.ts'
import type { FollowUp, Layout } from './layout.ts'
import type { Draft } from '../row/drafts.ts'
import type { Numbered } from '../row/serial.ts'
import type { InviteStart } from '../database/DatabaseDialogs.tsx'
import type { Tool } from './Toolbar.tsx'
import type { Handed } from '../../../shared/care/handoff.ts'
import type { Series } from '../row/series.ts'
import type { useEdits } from './tableEdits.ts'
import type { useGains } from './tableGains.tsx'
import type { placesOf } from './tablePlaces.tsx'

export const PAGE = 100
export const samePath = (a: GroupPath, b: GroupPath) => a.length === b.length && a.every((k, i) => k === b[i])
/** 訊息旁邊接著可以做的事。 */
export type Next = { text: string; href: string } | { text: string; copy: string } | { text: string; run: () => Promise<void>; /** 還有內容沒放進去，等他決定，不會自己消失。 */ stay?: boolean; /** 剛加好的欄位整欄空著，接著就是要填，做成明顯的按鈕。 */ fill?: boolean; /** 哪幾格沒有貼上，原本要貼的是什麼。 */ cells?: ReadonlyMap<string, string> }
export type Modal = { type: 'make'; field?: Field } | { type: 'howMade' | 'review'; id: string } | { type: 'hand-draft' } | { type: 'sign' } | { type: 'guide' } | { type: 'fill'; field: Field; rows: Row[] } | { type: 'automate' } | { type: 'readers' } | { type: 'watch' } | { type: 'gate'; field?: Field } | { type: 'seal'; field: Field } | { type: 'cross'; by: string; sub: string; groups: Group[]; title: string } | { type: 'lowest'; by: string; price: string; limits: Field[] } | { type: 'hand'; field: Field; name: string; since?: string } | { type: 'handAll'; name: string; others: string[] } | { type: 'part'; field: Field } | { type: 'copy' | 'merge'; rows: Row[] } | { type: 'plan'; into?: boolean } | { type: 'series' } | { type: 'spread'; start?: SpreadSuggestion; field?: Field; /** 正要畫圖：整理好就接著畫。 */ draw?: boolean } | { type: 'unspread'; field: Field } | { type: 'field'; field: Field | null; name?: string; computing?: boolean; bringing?: string; remove?: boolean; tell?: boolean; connect?: { to: string; many?: boolean; typed?: boolean } } | { type: 'rules'; field?: Field; kind?: NewRule['kind'] } | { type: 'layout'; kind: ViewKind; by?: string; lane?: string; /** 畫成對照表：上面那一排是什麼、加總哪一欄。 */ cross?: { split: string; sum?: string }; /** 建好後放進正在看的報告。 */ into?: boolean; /** 有明細時，畫這張表自己的。 */ own?: boolean } | { type: 'look'; field: Field } | { type: 'notes'; field?: Field } | { type: 'marks'; field?: Field } | { type: 'next'; rows: Row[] } | { type: 'bulk'; rows: Row[]; field?: Field; /** 要新增來編號的那一欄。 */ name?: string; /** 直接登記成繳清了。 */ settle?: boolean } | { type: 'split'; field?: Field; start?: Split } | { type: 'fields' | 'renameTable' | 'deleteTable' | 'renameView' | 'deleteView' | 'goneViews' | 'handWho' | 'import' | 'trash' | 'newForm' | 'editForm' | 'shareForm' } | { type: 'newView'; /** 不是存目前的畫面，而是存這樣的篩選。 */ name?: string; config?: ViewConfig } | { type: 'remind'; date?: string } | { type: 'teams' } | { type: 'delivery' } | { type: 'print' } | { type: 'replace'; field?: Field; dropped?: string[] } | { type: 'check' } | { type: 'askPeople'; /** 剛改好的內容要再看一眼的地方。 */ note?: { text: string; row: Row } } | { type: 'myRows' } | { type: 'stage' } | { type: 'relocate'; rows?: Row[] } | { type: 'recent' } | { type: 'past' }
/** 哪一欄的合計、照哪個日期算哪段時間。 */
export type Month = { by: string; total: string; during: string }
/** 剛好同時改到的不蓋掉，但要說出來。 */
export const leftOut = (skipped = 0) => (skipped ? `。其中 ${skipped} 筆剛被同事改過，沒有動` : '')

export interface TableViewProps {
  /** 可以把表搬過去的其他資料庫。 */
  elsewhere: Database[]
  /** 打開關係圖，先亮出這張表。 */
  onMap: () => void
  /** 放了一陣子的草稿，要我決定。 */
  stale?: StaleDraft
  /** 從提醒或信裡的連結進來，直接問要不要變成正式。 */
  staging?: boolean
  /** 剛交到我手上。 */
  handed?: Handed
  onSaw: () => void
  /** 停下來沒人改，要問負責的我。 */
  quiet?: Quiet
  /** AI 想在這張表做、等我確認的。 */
  waiting: KeyChange[]
  onReview: (c: KeyChange) => void
  onMyAi: () => void
  /** 只有管理者能邀請。 */
  onInvite: ((start?: InviteStart) => void) | null
  /** 自己的 email。 */
  me: string
  canCreate: boolean
  /** 一打開就套用的條件與搜尋，只影響自己的畫面。 */
  start?: { condition?: Condition; search?: string; checked?: boolean }
  /** AI 的回答附的連結：打開就是算進去的那幾筆。 */
  answer?: string
  /** 改到所有表格裡找；只有一張表時是 null。 */
  onFind: ((text: string) => void) | null
  db: string
  /** 從連結打開的那一筆。 */
  openId?: string
  /** 要看那一筆的哪一欄。 */
  openField?: string
  /** 自己就是管理者時是 null。 */
  manager: string | null
  table: Table
  view?: View
  tables: Table[]
  reload: () => Promise<void>
  onPasteData: (text?: string, how?: 'here' | 'check') => void
}

type Put<T> = Dispatch<SetStateAction<T>>

/** `TableView` 算好、每一塊畫面共用的東西。要多共用一樣，先在這裡寫清楚，再到 `TableView` 的 `core` 加上。 */
export interface CoreParts extends TableViewProps {
  api: ReturnType<typeof useApi>
  origin: ReturnType<typeof useOrigin>
  phone: boolean
  side: '「所有表格」裡' | '左邊'
  head: RefObject<HTMLElement | null>
  cards: boolean
  added: string[]
  setAdded: Put<CoreParts['added']>
  saved: ViewConfig
  aim: Aim | null
  joins: boolean
  draft: ViewConfig | null
  setDraft: Put<CoreParts['draft']>
  search: string
  setSearch: Put<CoreParts['search']>
  whoSees: ((field?: string) => void) | null
  offset: number
  setOffset: Put<CoreParts['offset']>
  page: RowPage | null
  setPage: Put<CoreParts['page']>
  /** 按了一個建議以後，其他的還列著，不必先回到全部資料。 */
  lasting: boolean
  setLasting: Put<CoreParts['lasting']>
  /** 手機上按了「選取」才出現勾選的格子。 */
  picking: boolean
  setPicking: Put<CoreParts['picking']>
  error: string
  setError: Put<CoreParts['error']>
  modal: Modal | null
  setModal: Put<CoreParts['modal']>
  menu: boolean
  setMenu: Put<CoreParts['menu']>
  /** 表單改過幾次；改完重新開始填。 */
  formed: number
  setFormed: Put<CoreParts['formed']>
  panel: { row: Row | null; preset?: Record<string, CellValue>; labels?: Record<string, string | null>; showHistory?: boolean; settle?: string; walk?: string[]; paged?: boolean } | null
  setPanel: Put<CoreParts['panel']>
  /** 看著一筆時按「＋ 新增欄位」，加好以後回到那一筆，直接填。 */
  reopen: RefObject<Row | null>
  notice: { text: string; undo: boolean | (() => Promise<unknown>); next?: Next; other?: Extract<Next, { run: unknown }>; gain?: Gain; review?: boolean; redo?: boolean; also?: FollowUp } | null
  setNotice: Put<CoreParts['notice']>
  arrived: string[] | undefined
  checked: ReadonlySet<string>
  setChecked: Put<CoreParts['checked']>
  setFar: Put<Row[]>
  /** 在格子上選到的好幾列，可以改成勾選。 */
  ranged: string[]
  setRanged: Put<CoreParts['ranged']>
  confirming: ({ rows: Row[] } & Attachment) | null
  setConfirming: Put<CoreParts['confirming']>
  dueBy: string | undefined
  next: '更新好了，排下一次' | '做好了，排下一次' | null
  history: ReturnType<typeof useHistory>
  printing: { page: RowPage; title: string; note: string; groupBy: Field[]; each: boolean; sign: boolean } | null
  setPrinting: Put<CoreParts['printing']>
  drafts: Draft[]
  openRow: (row: Row, showHistory?: boolean) => void
  version: number
  fresh: string | null
  setFresh: Put<CoreParts['fresh']>
  adding: boolean
  setAdding: Put<CoreParts['adding']>
  tool: Tool | null
  setTool: Put<CoreParts['tool']>
  fixing: { field?: Field; kind: NewRule['kind'] } | null
  setFixing: Put<CoreParts['fixing']>
  closeAdding: () => void
  layout: Layout | undefined
  shared: boolean
  keeper: boolean
  /** 能不能更動正在看的這個畫面：大家的要有權限，自己存的都可以。 */
  own: boolean
  editable: boolean
  isForm: boolean
  /** 有可以拿來對名單的欄位，也有地方寫結果。 */
  checkable: boolean
  splittable: boolean
  closeMenu: () => void
  advice: Advice[]
  setAdvice: Put<CoreParts['advice']>
  /** 剛按「先不要」的；按之前就送出的查詢晚一點才回來時，不能又問一次。 */
  refused: RefObject<Set<string>>
  refusal: (a: Advice) => string
  /** 這張表攤開的欄位存在哪裡。 */
  details: Table[]
  question: Advice | undefined
  config: ViewConfig
  dirty: boolean
  /** 還是報告上那個數字的那幾筆；改了條件就不是了。 */
  aiming: Aim | null
  totals: Record<string, Total> | undefined
  arrangement: Arrangement
  arrange: (patch: Arrangement) => void
  saveTiles: (change: Partial<ViewConfig> | ((now: ViewConfig) => Partial<ViewConfig>)) => Promise<boolean>
  refresh: () => void
  /** 範例還在時，先不建議怎麼整理編造的內容。 */
  sampling: boolean
  setSampling: Put<CoreParts['sampling']>
  match: 'all' | 'any'
  filters: Filter[]
  sorts: Sort[]
  group: string | undefined
  subgroup: string | undefined
  folded: boolean | undefined
  grouping: string
  setToggles: Put<{ grouping: string; paths: GroupPath[] }>
  toggled: GroupPath[]
  /** 只看剛複製出來的那幾筆；條件一改就回到平常的樣子。 */
  only: { count: number; within: Filter[] } | null
  setOnly: Put<CoreParts['only']>
  /** 從 AI 附的連結進來時：答案是什麼，以及照它篩選好的樣子。 */
  answered: { shown: AnswerShown; config: ViewConfig; only: { count: number; within: Filter[] } | null } | null
  unanswered: string
  within: Filter[] | undefined
  queryKey: string
  holding: RefObject<boolean>
  /** 每個月輪一次的工作（例如點檢），這個月還有幾筆沒做。有兩個月以前的，就不是每個月做的，不說。 */
  routine: { field: string; left: number } | null
  /** 接著編的號碼：新增時先填好，漏掉的可以一次補上。只看得到部分資料的人不知道編到幾號，就不猜。 */
  serial: (Numbered & { blanks: Row[] }) | null
  setSerial: Put<CoreParts['serial']>
  readSerial: () => Promise<CoreParts['serial']>
  unsaved: boolean
  /** 存的時候，同事剛把同一格改成別的內容。 */
  clash: { row: Row; field: Field; mine: CellValue; label?: string | null; by: string } | null
  setClash: Put<CoreParts['clash']>
  /** 等在後面的修改要和剛存好的比，不是和畫面上的比；saved 是這一輪存好的內容。 */
  queue: { saved: Map<string, Row>; last: Promise<void>; waiting: number; turn: number; ids: Map<string, string>; keys: Map<string, string> }
  /** 下載過了；之後才加的欄位，那份檔案裡沒有。 */
  taken: RefObject<boolean>
  /** 同事改了內容，但正在操作，等他自己按才重新排列。 */
  news: boolean
  setNews: Put<CoreParts['news']>
  now: RefObject<{ page: RowPage | null; queryKey: string; occupied: () => boolean }>
  fail: (e: Error) => void
  made: ReturnType<typeof useMade>
  makeable: boolean
  say: (text: string, undo?: boolean | (() => Promise<unknown>), next?: Next, other?: Extract<Next, { run: unknown }>) => void
  /** 複製貼給 AI 的那句話；我的 AI 還看不到這張表時，說要先開放。 */
  askAi: (made: { fields: string[] }) => void
  remove: (rows: Row[], change?: Pick<Change, 'remove' | 'also'>, along?: number) => Promise<void>
  series: Series | null
  /** 只看得到一部分的人搬過去會少，所以不能搬。 */
  relocatable: boolean
  /** 看過的每一筆，同一筆用最新的內容。 */
  known: () => Row[]
  check: (ids: ReadonlySet<string>) => void
  /** 篩選與搜尋出來的每一筆，不只這一頁。 */
  everyRow: () => Promise<Row[]>
  /** 一張表只有一個先看到的畫面。 */
  showFirst: (to: View | null) => Promise<void>
  pickLowest: (by: string, price: string, fits?: (_: Row) => boolean, said?: string) => Promise<void>
  /** 還有別頁時，選到的每一筆一起選。 */
  chooseAll: () => Promise<void>
  askRemove: (rows: Row[]) => void
  /** 整組表格換過了：重新讀，打開同一張、同名的畫面。 */
  reopenAt: (to: { table: string; view?: string }, text: string, undo: true | null) => Promise<void>
  step: (run: () => Promise<Stepped | null>) => void
  undo: (() => Promise<Stepped | null>) | null
  redo: (() => Promise<Stepped | null>) | null
  /** 單選直接打字就能新增選項。 */
  addOption: (field: Field, option: string) => Promise<void>
  /** 要改的剛好都被同事改過：沒有蓋掉，畫面換成最新的，讓人再決定一次。 */
  overtaken: (name?: string) => void
  change: (next: ViewConfig) => void
  gone: Gone[]
  ordered: Field[]
  fields: Field[]
  total: number
  items: number
  groupBy: Field[]
  /** 目前留下了哪些，寫在紙上與檔名裡。 */
  narrowed: string
  replaceable: boolean
  paper: boolean
  printLayout: () => void
  exportCsv: () => undefined
  gateable: boolean
}
export type EditParts = ReturnType<typeof useEdits>
export type GainParts = ReturnType<typeof useGains>
export type PlaceParts = ReturnType<typeof placesOf>
export type TableParts = CoreParts & EditParts & GainParts & PlaceParts
