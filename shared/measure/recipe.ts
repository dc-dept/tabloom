import type { Every, FilterOp } from '../types.ts'

// 一個數字怎麼算。網頁、AI 與其他系統都用同一份，不各自再算一次。

export interface Condition { field: string; op: FilterOp; value?: string; /** 寫成「連結欄位.對方的欄位」時，對方是哪一張表；存的時候由伺服器補上，改名才跟得到。 */ of?: string }
/** 從一張表算出來的一個數字。 */
export interface Piece {
  table: string
  /** distinct 是有幾種不同的，例如幾家客戶。 */
  total: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct'
  /** 算哪一欄；算筆數時沒有。 */
  field?: string
  /** 每一筆先算好再加總：times 是乘上另一欄；since 是 field 這個日期離另一個日期幾天。 */
  with?: { op: 'times' | 'since'; field: string }
  /** 上面的欄位寫成「連結欄位.對方的欄位」時，各是哪一張表；和 Condition 的 of 相同。 */
  of?: Record<string, string>
  match: 'all' | 'any'
  /** 只算符合的。 */
  filters: Condition[]
  /** 依哪個日期算在哪個月；沒有就不能問某一段時間。 */
  date?: string
}
export interface Recipe {
  first: Piece
  /** minus 是減掉另一個數字，over 是除以另一個數字。 */
  then?: { op: 'minus' | 'over'; piece: Piece }
  /** 相除的結果乘上 100，寫成百分之幾。 */
  percent?: true
}
/** 問的是哪一段時間、哪些資料、要怎麼分。 */
export interface Scope {
  /** 從哪一天，包含這一天。 */
  from?: string
  /** 到哪一天以前，不包含這一天。 */
  until?: string
  /** 每一張用到的表都要有同名的欄位。 */
  filters?: Condition[]
  by?: { every: Every } | { field: string }
}

/** 算不出來的原因：沒有符合的資料、除數是 0、符合的都沒有填。 */
export type Why = 'none' | 'zero' | 'blank'
export interface Worked { value: string | null; why?: Why; /** 依序是第一個與第二個數字。 */ pieces: (string | null)[] }
export interface Result extends Worked {
  groups?: (Worked & { label: string | null })[]
  /** 共有幾組；比 groups 多時，表示沒有全部列出。 */
  groupCount?: number
  /** 有些資料他看不到，所以這只是一部分。 */
  partial?: true
  /** 沒有算進去的：那一欄沒有填，或沒有日期。 */
  left: { table: string; field: string; count: number }[]
}
/** 這個數字用到的欄位，不含條件裡的。 */
export const fieldsIn = (p: Piece) => [p.field, p.with?.field, p.date].filter((f) => f !== undefined)
export const piecesIn = (r: Recipe) => [r.first, ...(r.then ? [r.then.piece] : [])]
