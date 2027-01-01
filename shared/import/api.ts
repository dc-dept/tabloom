import type { BooksDone, BooksRequest } from './moving.ts'
import type { RowQuery } from '../row/api.ts'
import type { EditableKind, ImportResult, MatchResult } from '../types.ts'

export interface ImportRequest {
  /** 每一欄要寫入的欄位名稱，和 rows 的每一列對應。 */
  fields: string[]
  rows: string[][]
  /** 依這個欄位找出同一筆並更新；沒有的話全部新增。 */
  match?: string
  /** 連結的欄位裡對方還沒有的名稱，一起加進去。 */
  addNames?: boolean
  check?: boolean
  /** 不要放進去的列，從 0 開始。 */
  skip?: number[]
  /** 檢查時回傳的 merge.seen。 */
  seen?: Record<number, string>
  /** 從哪個檔案匯入，記在修改紀錄裡。 */
  file?: string
  /** 留下的那份原檔（originals.ts），匯入後每一筆都查得到是從它來的。 */
  original?: string
}
export type ImportBody = { check: boolean; acceptLoss?: number; timeZone: string }
export interface NewTableImport extends ImportRequest { name: string; kinds: EditableKind[] }

export interface ImportApi {
  'POST /databases/:db/match': { sends: { rows: string[][]; headed?: boolean }; gives: MatchResult }
  'POST /databases/:db/tables/:table/export': { sends: Omit<RowQuery, 'limit' | 'offset'> & { fields: string[]; timeZone: string; today?: string }; gives: Blob }
  'POST /databases/:db/tables/:table/import': { sends: ImportRequest & ImportBody; gives: ImportResult }
  'POST /databases/:db/import': { sends: NewTableImport & ImportBody & { /** 數字欄位的單位，寫在數字後面。 */ units?: Record<string, string> }; gives: ImportResult }
  'POST /databases/:db/books': { sends: BooksRequest & ImportBody & { hiddenFrom?: string[]; draft?: boolean }; gives: BooksDone }
  'POST /databases/:db/books/undo': { sends: { tables: { name: string; rows: number }[] } }
}
