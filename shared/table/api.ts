import type { Impact, NewPlan } from './impact.ts'
import type { MadeAnswers, MadeField, MadeMarks, MadeReady } from './project.ts'
import type { RelocateDone, RelocateRequest } from './relocate.ts'
import type { Unseen } from './similar.ts'
import type { ChangeResult, ConnectPreview, ConvertPreview, DatabaseContents, EditableKind, FieldHint, Formula, FormulaSample, LinkBack, NameMatch, NewRule, Rollup, RuleCheck, SameAs, Split, SplitBack, SplitPreview, SplitSuggestion, Spread, SpreadPreview, SpreadSuggestion } from '../types.ts'

export interface NewField { name: string; kind: EditableKind; options?: string[]; linkTable?: string }
export interface FieldChange {
  name?: string
  kind?: EditableKind
  /** was 是改名前的選項，已填的資料會跟著改。 */
  options?: { name: string; was?: string }[]
  /** 使用者看過預檢後同意清空的筆數。 */
  acceptLoss?: number
  /** 看不懂或會少掉單位的，把原文留在新的一欄。 */
  keepOriginal?: boolean
}
export type MadeRows = { rows: { id: string; seen: string }[] }

export interface TableApi {
  'POST /databases/:db/tables/:table/fields': { sends: NewField; gives: { name: string; /** 看起來敏感，先對分享到的群組收起來了。 */ covered?: 'mask' | 'hide' } }
  'POST /databases/:db/tables/:table/formulas/preview': { sends: Formula; gives: FormulaSample[] }
  'PUT /databases/:db/tables/:table/formulas': { sends: { name: string; was?: string; formula: Formula }; gives: { name: string } }
  'GET /databases/:db/tables/:table/fields/:field/conversion': { asks: { to: EditableKind }; gives: ConvertPreview }
  'PATCH /databases/:db/tables/:table/fields/:field': { sends: FieldChange & { timeZone?: string }; gives: { name: string } }
  'PUT /databases/:db/tables/:table/fields/:field/lookups': { sends: { fields: string[] } }
  'PUT /databases/:db/tables/:table/rollups': { sends: { name: string; was?: string; rollup: Rollup }; gives: { name: string } }
  'GET /databases/:db/tables/:table/fields/:field/impact': { gives: Impact }
  'POST /databases/:db/tables/:table/fields/:field/plan': { sends: NewPlan; gives: { people: number } }
  'DELETE /databases/:db/tables/:table/fields/:field/plan': {}
  'DELETE /databases/:db/tables/:table/fields/:field': {}
  'POST /databases/:db/tables/:table/projections': { sends: { field: string; instruction: string; fields: MadeField[] }; gives: { id: string; fields: string[] } }
  'PUT /databases/:db/tables/:table/projections/:id': { sends: { instruction: string } }
  'GET /databases/:db/projections/ready': { gives: MadeReady[] }
  'GET /databases/:db/tables/:table/projections/:id/answers': { gives: MadeAnswers }
  'POST /databases/:db/tables/:table/projections/:id/reject': { sends: MadeRows }
  'POST /databases/:db/tables/:table/projections/:id/accept': { sends: MadeRows; gives: ChangeResult & { unknown: number } }
  'DELETE /databases/:db/tables/:table/projections/:id': { asks: { fields?: string } }
  'POST /databases/:db/tables/:table/projections/marks': { sends: { ids: string[] }; gives: MadeMarks }
  'POST /databases/:db/tables/:table/fields/:field/connect/preview': { sends: { to: string; many?: boolean }; gives: ConnectPreview }
  'POST /databases/:db/tables/:table/fields/:field/connect': { sends: { to: string; add?: boolean; acceptLoss?: number; same?: SameAs[]; many?: boolean; seenBy?: string[] } }
  'POST /databases/:db/tables/:table/fields/:field/disconnect': { gives: { back?: LinkBack } }
  'POST /databases/:db/tables/:table/reconnect': { sends: LinkBack }
  'GET /databases/:db/tables/:table/fields/:field/matches': { gives: NameMatch[] }
  'GET /databases/:db/hint': { asks: { field: string }; gives: { hint: FieldHint | null } }
  'GET /databases/:db/splits': { gives: SplitSuggestion[] }
  'POST /databases/:db/tables/:table/split/preview': { sends: Split; gives: SplitPreview }
  'POST /databases/:db/tables/:table/split': { sends: Split & { name: string; acceptLoss?: number }; gives: { name: string; back?: SplitBack } }
  'POST /databases/:db/tables/:table/split/undo': { sends: SplitBack }
  'POST /databases/:db/tables/:table/spread/suggest': { sends: { fields: string[] }; gives: SpreadSuggestion }
  'POST /databases/:db/tables/:table/spread/preview': { sends: Spread; gives: SpreadPreview }
  'POST /databases/:db/tables/:table/spread': { sends: Spread & { name: string }; gives: { name: string } }
  'POST /databases/:db/tables/:table/cells': { sends: { detail: string; name: string; at: string; value: string }; gives: { name: string } }
  'POST /databases/:db/tables/:table/tidied': {}
  'POST /databases/:db/tables/:table/unspread': { sends: { detail: string } }
  'POST /databases/:db/moves': { sends: RelocateRequest; gives: RelocateDone }
  'POST /databases/:db/tables/:table/rules/check': { sends: NewRule; gives: RuleCheck }
  'PUT /databases/:db/tables/:table/rules/:rule': { sends: NewRule }
  'POST /databases/:db/tables/:table/rules': { sends: NewRule }
  'DELETE /databases/:db/tables/:table/rules/:rule': {}
  'GET /databases/:db/tables': { gives: DatabaseContents }
  'PUT /databases/:db/groups': { sends: { tables: string[]; group: string | null } }
  'PUT /databases/:db/tables/:table/pin': { sends: { on: boolean } }
  'PUT /databases/:db/folded': { sends: { groups: string[] } }
  'POST /databases/:db/tables': { sends: { name: string; fields?: NewField[]; hiddenFrom?: string[]; draft?: boolean }; gives: { name: string } }
  'PATCH /databases/:db/tables/:table': { sends: { name: string }; gives: { name: string } }
  'DELETE /databases/:db/tables/:table': {}
  'POST /databases/:db/gone/:id/restore': { gives: { name: string } }
  'DELETE /databases/:db/gone/:id': {}
  'PUT /databases/:db/tables/:table/notes': { sends: { table?: string; fields?: Record<string, string> } }
  'POST /databases/:db/similar': { sends: { name: string; fields: string[]; find?: boolean }; gives: { unseen: Unseen[] } }
}
