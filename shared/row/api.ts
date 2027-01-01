import type { SignInput } from './sign.ts'
import type { AttachmentBasis, Found, Original, Piece, Shelf } from './originals.ts'
import type { Attached, Backlink, CellValue, Change, ChangeResult, ChartPick, Clock, CompareResult, DeletedRow, Filter, GroupPath, HistoryEntry, ImportReverted, LinkCounts, Numbering, PastQuery, PastTable, PasteResult, Pin, Row, RowPage, ShelfItem, Sort, TableHistory, Total } from '../types.ts'

export interface RowQuery {
  match: 'all' | 'any'
  filters: Filter[]
  sorts: Sort[]
  search: string
  /** 版面自己的條件，例如看板的某一欄；一定要符合，不受 match 影響。 */
  within?: Filter[]
  /** 圖上某一塊的資料。 */
  picks?: ChartPick[]
  group?: string
  subgroup?: string
  folded?: boolean
  /** 和預設相反的組：平常展開的收合，平常收合的展開。 */
  toggled?: GroupPath[]
  totals?: Record<string, Total>
  /** 收合的組也算一列。 */
  limit: number
  offset: number
  /** 改讀這一筆所在的那一頁；分組時，或看不到那一筆時不變。 */
  at?: string
}
export interface Wanted { hash: string; table?: string; row?: string; /** 從修改紀錄打開的舊內容。 */ past?: boolean; /** 在哪一件等同意的修改裡看到的（proposals.ts 的 showing）。 */ asked?: string }
export interface PasteRequest {
  fields: string[]
  /** 要覆蓋的資料；rows 比較多時，多出來的新增在後面。 */
  ids: string[]
  rows: string[][]
  /** 比對過才貼上時，每一筆當時的內容。有給的話，空白的格子不會清掉原本的內容，後來被別人改過的也會跳過。 */
  expect?: Record<string, CellValue>[]
  /** 連結的欄位裡對方還沒有的名稱，一起加進去。 */
  addNames?: boolean
}
export interface MergeRequest {
  keep: string
  remove: string[]
  values: Record<string, CellValue>
  /** 挑選的時候，每一筆（用編號找）當時的內容；後來有人改過就先不合併，免得蓋掉。 */
  seen?: Record<string, Record<string, CellValue>>
}
export interface CompareRequest { fields: string[]; rows: string[][]; key?: string[] }

export interface RowApi {
  'POST /databases/:db/images': { sends: { data: string; thumb?: string }; gives: { value: string } }
  'POST /databases/:db/images/read': { sends: { small: boolean; images: Wanted[] }; gives: { images: (string | null)[] } }
  'POST /databases/:db/files': { sends: { data: string }; gives: { hash: string } }
  'GET /databases/:db/files/:hash': { asks: { table?: string; row?: string; past?: string; asked?: string }; gives: Blob }
  'GET /databases/:db/originals': { asks: { /** 放進這張表的；沒有寫是自己上傳的。 */ table?: string }; gives: Shelf }
  'POST /databases/:db/originals': { sends: { name: string; data: string; /** 圖片縮小後的代號，才能放進圖片欄位。 */ picture?: string }; gives: { id: string } }
  'POST /databases/:db/originals/find': { sends: { search: string }; gives: { found: Found[] } }
  'GET /databases/:db/originals/:id': { asks: { from?: string }; gives: { file: Original; pieces: Piece[]; next: number | null } }
  'GET /databases/:db/originals/:id/content': { gives: Blob }
  'POST /databases/:db/originals/:id/clear': {}
  'GET /databases/:db/tables/:table/rows/:id/originals': { gives: Basis[] }
  'POST /databases/:db/tables/:table/attached/read': { sends: { ids: string[] }; gives: Attachment }
  'GET /databases/:db/tables/:table/history': { gives: TableHistory }
  'POST /databases/:db/tables/:table/past': { sends: PastQuery; gives: PastTable }
  'POST /databases/:db/tables/:table/history/revert': { sends: { id: string }; gives: ImportReverted }
  'GET /databases/:db/tables/:table/trash': { gives: DeletedRow[] }
  'GET /databases/:db/tables/:table/rows/:id/history': { gives: HistoryEntry[] }
  'GET /databases/:db/pins': { gives: Pin[] }
  'PUT /databases/:db/pins': { sends: Pin & { on: boolean } }
  'POST /databases/:db/recent': { sends: Pin }
  'GET /databases/:db/shelf': { asks: { only?: 'pins' }; gives: { pins: ShelfItem[]; recent: ShelfItem[] } }
  'PUT /databases/:db/tables/:table/last': { sends: { view: string | null } }
  'POST /databases/:db/tables/:table/query': { sends: RowQuery & { clock?: Clock }; gives: RowPage }
  'POST /databases/:db/tables/:table/rows': { sends: { values: Record<string, CellValue>; number?: Numbering; /** 照哪一份表單填的，要符合它的規定。 */ form?: string }; gives: Row & { proposed?: number } }
  'POST /databases/:db/tables/:table/changes': { sends: Change; gives: ChangeResult }
  'POST /databases/:db/tables/:table/paste': { sends: PasteRequest & { timeZone: string }; gives: PasteResult }
  'POST /databases/:db/tables/:table/merge': { sends: MergeRequest; gives: ChangeResult }
  'POST /databases/:db/tables/:table/links': { sends: { ids: string[] }; gives: LinkCounts }
  'POST /databases/:db/tables/:table/compare': { sends: CompareRequest & { timeZone: string }; gives: CompareResult }
  'GET /databases/:db/tables/:table/rows/:id/backlinks': { gives: Backlink[] }
  'GET /databases/:db/tables/:table/choices': { asks: { search?: string }; gives: { id: string; label: string | null; code?: string }[] }
  'PUT /databases/:db/tables/:table/sign': { sends: SignInput & { clock: Clock } }
  'DELETE /databases/:db/tables/:table/sign': {}
}
