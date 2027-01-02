import type { PlanNotice } from '../table/impact.ts'
import type { AskProgress, AskedOf, Automation, AutomationCheck, AutomationConfig, Channel, Clock, CommentTo, Commenter, DeliveryInfo, DeliveryPlan, Freshness, Here, HookInfo, Mention, Notice, Other, Proposal, Reminder, RowComment, TeamsNotice, TeamsPreview, Unsent, WatchList, WatchMail, WatchNews } from '../types.ts'

export type AutomationBody = { name: string; config: AutomationConfig; url?: string }

export interface NotifyApi {
  'GET /databases/:db/tables/:table/automations': { gives: { automations: Automation[]; people: string[] } }
  'POST /databases/:db/tables/:table/automations/check': { sends: AutomationConfig; gives: AutomationCheck }
  'POST /databases/:db/tables/:table/automations': { sends: AutomationBody; gives: { id: string } }
  'PUT /databases/:db/automations/:id': { sends: AutomationBody; gives: { id: string } }
  'PATCH /databases/:db/automations/:id': { sends: { active: boolean } }
  'DELETE /databases/:db/automations/:id': {}
  'GET /databases/:db/automations/:id/hook': { gives: { hook: HookInfo | null } }
  'POST /databases/:db/automations/:id/test': {}
  'POST /databases/:db/automations/:id/retry': {}
  'POST /databases/:db/automations/:id/drop': {}
  'GET /databases/:db/unsent': { gives: Unsent[] }
  'GET /databases/:db/notices': { gives: { notices: Notice[]; plans: PlanNotice[] } }
  'POST /databases/:db/notices/seen': { sends: { ids: string[]; plans?: string[] } }
  'GET /databases/:db/tables/:table/rows/:id/comments': { gives: RowComment[] }
  'GET /databases/:db/tables/:table/rows/:id/readers': { gives: Commenter[] }
  'POST /databases/:db/tables/:table/rows/:id/comments': { sends: { text: string; to?: CommentTo[] }; gives: RowComment }
  'PATCH /databases/:db/comments/:id': { sends: { text: string; to?: CommentTo[] }; gives: RowComment }
  'DELETE /databases/:db/comments/:id': {}
  'GET /databases/:db/mentions': { gives: Mention[] }
  'POST /databases/:db/mentions/seen': { sends: { ids: string[] } }
  'GET /databases/:db/asks': { gives: AskedOf[] }
  'PUT /databases/:db/tables/:table/ask': { sends: { field: string; message: string } }
  'GET /databases/:db/tables/:table/ask': { asks: { field?: string }; gives: AskProgress }
  'DELETE /databases/:db/tables/:table/ask': {}
  'POST /databases/:db/tables/:table/ask/answers': { sends: { row: string; ok: boolean; note: string; changes?: Proposal[] } }
  'POST /databases/:db/tables/:table/ask/settle': { sends: { row: string } }
  'GET /databases/:db/views/:id/teams': { gives: { notice: TeamsNotice | null; preview: TeamsPreview } }
  'PUT /databases/:db/views/:id/teams': { sends: { url?: string; hour: number; timeZone: string; whole?: boolean } }
  'DELETE /databases/:db/views/:id/teams': {}
  'GET /databases/:db/deliveries/:what': { gives: DeliveryInfo }
  'POST /databases/:db/deliveries/:what/preview': { sends: Pick<DeliveryPlan, 'span' | 'detail' | 'channel' | 'whole'> & { timeZone: string }; gives: { preview: TeamsPreview | null } }
  'PUT /databases/:db/deliveries/:what': { sends: DeliveryPlan & { timeZone: string } }
  'DELETE /databases/:db/deliveries/:what': {}
  'POST /databases/:db/channels': { sends: { name: string; url: string }; gives: Channel }
  'PATCH /databases/:db/channels/:id': { sends: { name: string } }
  'DELETE /databases/:db/channels/:id': {}
  'GET /databases/:db/fresh': { asks: { table: string | string[] }; gives: Freshness }
  'POST /databases/:db/fresh': { sends: { tables: string[]; here: Here }; gives: Freshness & { others: Other[] } }
  'POST /databases/:db/reminders': { sends: Clock; gives: Reminder[] }
  'GET /databases/:db/watches': { gives: WatchList }
  'PUT /databases/:db/watches': { sends: { table: string; row: string | null; mail?: WatchMail; timeZone: string } }
  'DELETE /databases/:db/watches/:id': {}
  'GET /databases/:db/watched': { gives: WatchNews[] }
  'POST /databases/:db/watched/seen': { sends: { items: { id: string; at: string }[] } }
}
