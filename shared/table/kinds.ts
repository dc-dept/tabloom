// 每一種欄位的規定都寫在這裡。要加一種，在 KINDS 加一行，漏了哪一項就通不過型別檢查。
// 只屬於某個功能的（怎麼篩選、怎麼畫、怎麼互相換）留在那個功能裡。

/** 這種欄位可以拿來做什麼。 */
type Can =
  /** 分組：看板、圖表與小計。 */
  | 'group'
  /** 不能重複。 */
  | 'unique'
  /** 匯入時用來找出同一筆。 */
  | 'match'
  /** 遮住一部分。 */
  | 'mask'
  /** 和其他類型互相換。 */
  | 'convert'

interface Kind {
  /** 畫面上的名稱。 */
  label: string
  icon: string
  /** 存成哪一種 PostgreSQL 型別；null 是存法要看另一張表，或不是人建立的。 */
  pg: string | null
  /** 只看 PostgreSQL 的型別分不出來，要另外記在設定資料庫。 */
  saved: boolean
  /** 給 AI 看的說明；null 是 AI 建表時不能選。 */
  ai: string | null
  can: readonly Can[]
}

/** 依選單上的順序。 */
export const KINDS = {
  text: { label: '單行文字', icon: 'A', pg: 'text', saved: false, ai: '文字', can: ['group', 'unique', 'match', 'mask', 'convert'] },
  longtext: { label: '多行文字', icon: '¶', pg: 'text', saved: true, ai: '長文字', can: ['match', 'mask', 'convert'] },
  number: { label: '數字', icon: '#', pg: 'numeric', saved: false, ai: '數字', can: ['group', 'unique', 'match', 'mask', 'convert'] },
  select: { label: '單選（從自己列的選項挑一個）', icon: '◉', pg: 'text', saved: true, ai: '單選', can: ['group', 'unique', 'match', 'mask', 'convert'] },
  multi: { label: '複選（可以挑好幾個選項）', icon: '☰', pg: 'text[]', saved: true, ai: '複選', can: ['mask', 'convert'] },
  person: { label: '人員（只能挑有 tabloom 帳號的同事）', icon: '人', pg: 'text', saved: true, ai: '同事的帳號，只能填成員的 email；要提醒那個人、或讓每個人只看得到自己的資料時用。寫的是姓名，或有人沒有帳號時用 text', can: ['group', 'unique', 'match', 'mask', 'convert'] },
  checkbox: { label: '勾選（是或否）', icon: '✓', pg: 'boolean', saved: false, ai: '勾選', can: ['group', 'convert'] },
  date: { label: '日期', icon: '日', pg: 'date', saved: false, ai: '日期', can: ['group', 'unique', 'match', 'mask', 'convert'] },
  datetime: { label: '日期時間', icon: '時', pg: 'timestamptz', saved: false, ai: '日期和時間', can: ['unique', 'match', 'mask', 'convert'] },
  /** 一張圖：上傳的代號或網址，見 pictures.ts。 */
  image: { label: '圖片（上傳、拍照或貼上）', icon: '▣', pg: 'text', saved: true, ai: '圖片（填圖片的網址）', can: ['convert'] },
  /** 附件：一行一個，寫著代號與檔名，見 files.ts。 */
  file: { label: '附件（PDF、Word、規格書等檔案）', icon: '⎘', pg: 'text', saved: true, ai: '附件（顯示檔名；只能在畫面上放，不能用寫的）', can: [] },
  link: { label: '從另一張表挑一筆', icon: '⇄', pg: null, saved: false, ai: '連到另一張表的一筆', can: ['group', 'unique'] },
  /** 連到好幾筆：編號用換行隔開，和複選一樣。 */
  links: { label: '從另一張表挑好幾筆', icon: '⇶', pg: null, saved: true, ai: '連到另一張表的好幾筆', can: [] },
  /** 認不得的 PostgreSQL 型別（json、陣列…）：以文字顯示，不能編輯。 */
  other: { label: '其他（唯讀）', icon: '…', pg: null, saved: false, ai: null, can: [] },
  /** 管理的人把內容遮住的欄位：只有畫面用來顯示，不能搜尋、篩選、排序或修改。 */
  masked: { label: '管理者把內容遮住了，只看得到一部分', icon: '▒', pg: null, saved: false, ai: null, can: [] },
} as const satisfies Record<string, Kind>

type All = typeof KINDS
export type FieldKind = keyof All
export type EditableKind = Exclude<FieldKind, 'other' | 'masked'>
/** 自己有一欄、存得進去的類型。 */
export type StoredKind = { [K in FieldKind]: All[K]['pg'] extends null ? never : K }[FieldKind]
type RecordedKind = { [K in FieldKind]: All[K]['saved'] extends true ? K : never }[FieldKind]

const all = Object.keys(KINDS) as FieldKind[]
export const EDITABLE = all.filter((k): k is EditableKind => k !== 'other' && k !== 'masked')
export const kindCan = (kind: FieldKind, what: Can) => (KINDS[kind].can as readonly Can[]).includes(what)
export const kindsThatCan = (what: Can) => all.filter((k) => kindCan(k, what))

/** 內容是算出來或從別處來的欄位，也記在設定資料庫。 */
const DERIVED = ['formula', 'lookup', 'rollup', 'cell'] as const
export type SavedKind = RecordedKind | typeof DERIVED[number]
export const SAVED_KINDS: SavedKind[] = [...all.filter((k): k is RecordedKind => KINDS[k].saved), ...DERIVED]
