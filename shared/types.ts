// 前後端共用的型別與欄位規則。

export type FieldKind =
  | 'text' | 'longtext' | 'number' | 'checkbox' | 'date' | 'datetime' | 'select' | 'link'
  /** 認不得的 PostgreSQL 型別（json、陣列…）：以文字顯示，不能編輯。 */
  | 'other'

export type EditableKind = Exclude<FieldKind, 'other'>

export interface Field {
  name: string
  kind: FieldKind
  /** PostgreSQL 的實際型別，例如 numeric 或 character varying(20)。 */
  pgType: string
  primaryKey: boolean
  /** 自動編號、產生欄位等，由資料庫決定值。 */
  readonly: boolean
  /** 新增資料時一定要填。 */
  required: boolean
  options?: string[]
  /** 選項來自 PostgreSQL enum，不能在這裡修改。 */
  fixedOptions?: boolean
  linkTable?: string
}

export type CellValue = string | number | boolean | null

export type FilterOp =
  | 'contains' | 'notContains' | 'is' | 'isNot'
  | 'gt' | 'gte' | 'lt' | 'lte'
  | 'isTrue' | 'isFalse' | 'empty' | 'notEmpty'

export interface Filter { field: string; op: FilterOp; value?: string }
export interface Sort { field: string; desc: boolean }

export interface ViewConfig {
  match: 'all' | 'any'
  filters: Filter[]
  sorts: Sort[]
  hidden: string[]
}

export interface View { id: string; name: string; config: ViewConfig }

export interface Table {
  name: string
  /** 單一欄位的主鍵；沒有的話整張表唯讀。 */
  primaryKey: string | null
  /** 其他表連過來時，用哪個欄位代表這筆資料。 */
  labelField: string | null
  fields: Field[]
  views: View[]
  /** 目前的資料庫角色在這張表能做的事。 */
  can: { insert: boolean; update: boolean; delete: boolean; alter: boolean }
  /** 刪除一筆資料後可以復原。 */
  restorable: boolean
}

export interface DatabaseContents { tables: Table[]; canCreateTables: boolean }

export type SslMode = 'verify' | 'require' | 'disable'

export interface Me { id: string; email: string; admin: boolean }
export interface User extends Me { active: boolean }

export interface Database {
  id: string
  name: string
  host: string
  port: number
  database: string
  schema: string
  ssl: SslMode
  owner: boolean
  /** 自己用來連線的 PostgreSQL 帳號；null 表示還沒設定。 */
  username: string | null
}

export interface Member { userId: string; email: string; owner: boolean; connected: boolean }

export interface Row {
  id: string | null
  values: Record<string, CellValue>
  /** 連結欄位要顯示的文字。 */
  labels: Record<string, string | null>
}

export interface RowPage { rows: Row[]; total: number }

export interface Backlink { table: string; field: string; total: number; rows: { id: string; label: string | null }[] }

export interface DeletedRow { id: string; label: string | null; deletedAt: string }

/** 匯入前檢查與匯入完成後的結果；blanked 是格式不符、會變成空白的格數。 */
export interface ImportResult { table: string; rows: number; blanked: number; samples: { row: number; field: string; value: string }[] }

export interface ConvertPreview { total: number; failing: number; samples: string[] }

export const emptyConfig = (): ViewConfig => ({ match: 'all', filters: [], sorts: [], hidden: [] })

const text: FilterOp[] = ['contains', 'notContains', 'is', 'isNot', 'empty', 'notEmpty']
const ordered: FilterOp[] = ['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty']

export const OPS: Record<FieldKind, FilterOp[]> = {
  text,
  longtext: text,
  number: ordered,
  date: ordered,
  datetime: ['gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty'],
  checkbox: ['isTrue', 'isFalse'],
  select: ['is', 'isNot', 'empty', 'notEmpty'],
  link: ['contains', 'notContains', 'empty', 'notEmpty'],
  other: ['contains', 'notContains', 'empty', 'notEmpty'],
}

export const opNeedsValue = (op: FilterOp) => !['isTrue', 'isFalse', 'empty', 'notEmpty'].includes(op)

/** 可以互相轉換的欄位類型。連結要另外建立，不能由轉換得到。 */
export const CONVERTIBLE: FieldKind[] = ['text', 'longtext', 'number', 'checkbox', 'date', 'datetime', 'select']
