import type { BomList, BomTree } from './bom.ts'
import type { RowQuery } from '../row/api.ts'
import type { Arrangement, CellValue, ChartConfig, ChartData, Clock, Condition, FamilyList, FamilyRows, FieldSet, Filter, GoneView, Look, Mark, OpenForm, View, ViewConfig, ViewKind, WideConfig, WideEdit, WidePage, WideResult } from '../types.ts'
import type { AcrossConfig, AcrossGroups, AcrossPage } from './across.ts'

export type ChartQuery = Omit<RowQuery, 'sorts' | 'group' | 'subgroup' | 'picks' | 'toggled' | 'limit' | 'offset'> & { by: string; chart: Omit<ChartConfig, 'shape'> }
export interface AcrossQuery {
  across: AcrossConfig
  search: string
  /** 只看某一組；值是 null 表示空白的那一組。 */
  inside?: { key: string | null }
}
export type WideQuery = Condition & { within?: Filter[]; search: string; wide: WideConfig; /** 看哪一頁；沒有給就是第一頁。 */ sheet?: string | null; /** 一次看一段時間時，看包含哪一天的那一段。 */ at?: string; limit: number; offset: number }
export interface WideAsk {
  wide: WideConfig; edits: WideEdit[]
  /** 正在看的那一頁。 */
  sheet?: string | null
  /** 畫面篩選成固定的內容，例如「類別是差旅」；新增的那一筆也要是，不然填完就不見了。 */
  fixed?: { field: string; value: string }[]
}

export interface ViewApi {
  'POST /databases/:db/tables/:table/across': { sends: AcrossQuery & { limit: number; offset: number; clock?: Clock }; gives: AcrossPage }
  'POST /databases/:db/tables/:table/across/groups': { sends: AcrossQuery & { offset: number; clock?: Clock }; gives: AcrossGroups }
  'POST /databases/:db/tables/:table/across/export': { sends: AcrossQuery & { clock: Clock }; gives: Blob }
  'GET /databases/:db/tables/:table/family': { asks: { search?: string; limit?: number }; gives: FamilyList }
  'GET /databases/:db/tables/:table/rows/:id/family': { gives: FamilyRows }
  'GET /databases/:db/tables/:table/bom': { asks: { by?: string; search?: string; limit?: number }; gives: BomList }
  'GET /databases/:db/tables/:table/rows/:id/bom': { asks: { by?: string; up?: '1' }; gives: BomTree }
  'PUT /databases/:db/views/:id/anyone': { sends: { anyone: boolean }; gives: { problem?: string; drop?: string[] } }
  'GET /databases/:db/forms/:id': { gives: OpenForm }
  'POST /databases/:db/forms/:id': { sends: { values: Record<string, CellValue> } }
  'POST /databases/:db/tables/:table/chart': { sends: ChartQuery & { clock?: Clock }; gives: ChartData }
  'POST /databases/:db/tables/:table/views': { sends: { kind?: ViewKind; name: string; config: ViewConfig; mine?: boolean; was?: string }; gives: View }
  'PUT /databases/:db/tables/:table/layout': { sends: Arrangement }
  'PUT /databases/:db/tables/:table/fields/:field/look': { sends: Look }
  'PUT /databases/:db/tables/:table/marks': { sends: { marks: Mark[] } }
  'PUT /databases/:db/tables/:table/sets': { sends: { sets: FieldSet[] } }
  'PATCH /databases/:db/views/:id': { sends: { name?: string; config?: ViewConfig; mine?: false }; gives: View }
  'DELETE /databases/:db/views/:id': {}
  'GET /databases/:db/tables/:table/views/gone': { gives: GoneView[] }
  'POST /databases/:db/tables/:table/views/gone/:id': { gives: View }
  'POST /databases/:db/tables/:table/wide': { sends: WideQuery & { clock?: Clock }; gives: WidePage }
  'POST /databases/:db/tables/:table/wide/changes': { sends: WideAsk & { clock: Clock }; gives: WideResult }
}
