import type { Handed, LinkAsk, LinkNews, Links } from './integration.ts'
import type { Ask } from './ask.ts'
import type { AccessKey, AiNews, AppAccount, AppConnection, Arrived, CellValue, Change, KeyChange, KeyPreview, KeySettings, MadeTable, MemberKey, Missing, MyAi, Program, ProgramNews, ProgramSettings, RowLimit } from '../types.ts'

export type KeyBody = { name?: string; tables: string[]; limits?: Record<string, RowLimit> }

export interface AiApi {
  'GET /databases/:db/accounts': { gives: { accounts: AppAccount[]; canCreateAccounts: boolean } }
  'POST /databases/:db/accounts': { sends: { name: string; access: AppAccount['access']; /** 沒有寫就沒有期限。 */ days?: number }; gives: { connection: AppConnection; unshared: string[] } }
  'POST /databases/:db/accounts/:id/password': { gives: AppConnection }
  'PATCH /databases/:db/accounts/:id': { sends: { name: string; access: AppAccount['access']; /** 原本不給它看，現在開放的表。 */ open?: string[] }; gives: { unshared: string[] } }
  'DELETE /databases/:db/accounts/:id': {}
  'GET /databases/:db/keys': { gives: AccessKey[] }
  'POST /databases/:db/keys': { sends: KeyBody & { name: string; /** 沒有寫就沒有期限。 */ days?: number }; gives: { token: string } }
  'POST /databases/:db/keys/preview/:table': { sends: RowLimit; gives: { total: number; visible: number } }
  'PUT /databases/:db/keys/:id': { sends: KeyBody }
  'POST /databases/:db/keys/:id/token': { gives: { token: string } }
  'DELETE /databases/:db/keys/:id': { gives: { leftover: string[] } }
  'GET /databases/:db/ai-changes': { asks: { after?: string }; gives: AiNews }
  /** 打開 AI 給的連結裡的提議。 */
  'POST /databases/:db/ai-asks/open': { sends: { ask: string }; gives: Ask }
  /** 本人看過，把 AI 準備好的話送給維護的人；送的就是連結裡的內容。again 是之前送過、還沒處理。 */
  'POST /databases/:db/ai-asks/send': { sends: { ask: string }; gives: { again: boolean } }
  'POST /databases/:db/ai-changes/:id/seen': {}
  'GET /databases/:db/ai-changes/:id': { gives: KeyPreview }
  'POST /databases/:db/ai-changes/:id/accept': { sends: { skip?: number[]; edit?: { row: number; values: Record<string, CellValue> }[] } | null; gives: { done: number; skipped: number; undo: Change; /** 寫入的這一次，改回去時用。 */ id: string; /** 還沒決定的那幾筆換了編號。 */ left: string | null; /** 送給負責人、同意後才生效的件數。 */ proposed?: number; /** 一起先新增的。 */ first?: { table: string; ids: string[] }[] } }
  'POST /databases/:db/ai-changes/:id/retarget': { sends: { row: number; to: string } }
  'POST /databases/:db/ai-changes/:id/refuse': { sends: { rows?: number[] } | null; gives: { left: string | null } }
  'POST /databases/:db/ai-changes/:id/undo': { sends: { rows?: string[] } | null; gives: { skipped: number } }
  'GET /me/ai': { gives: MyAi }
  'PUT /me/ai': { sends: { on: boolean; /** 沒有寫就不變。 */ auto?: boolean } }
  'GET /databases/:db/my-keys': { gives: { keys: MemberKey[]; changes: KeyChange[]; canCreate: boolean; /** 這裡准不准讓 AI 直接寫入。 */ canAuto: boolean } }
  'POST /databases/:db/my-keys': { sends: KeySettings & { days: number }; /** 放在平台時用平台的身分，沒有金鑰。 */ gives: { token?: string } }
  'PUT /databases/:db/my-keys/:id': { sends: KeySettings }
  'POST /databases/:db/my-keys/:id/token': { sends: { days: number }; gives: { token: string } }
  'DELETE /databases/:db/my-keys/:id': {}
  'GET /databases/:db/member-keys': { gives: MemberKey[] }
  'DELETE /databases/:db/member-keys/:id': {}
  'GET /databases/:db/missing': { gives: Missing[] }
  'POST /databases/:db/missing': { sends: { table: string | null; note: string }; gives: { receipt: string } }
  'POST /databases/:db/missing/arrived': { sends: { receipts: string[] }; gives: Arrived[] }
  'POST /databases/:db/missing/:id/done': { sends: { undo?: boolean } }
  'GET /databases/:db/programs': { gives: { programs: Program[]; others: Program[]; made: MadeTable[]; canCreate: boolean } }
  'GET /databases/:db/programs/news': { gives: ProgramNews }
  'POST /databases/:db/programs': { sends: ProgramSettings & { days: number }; gives: { token: string } }
  'PUT /databases/:db/programs/:id': { sends: ProgramSettings }
  'POST /databases/:db/programs/:id/token': { sends: { days: number }; gives: { token: string } }
  'POST /databases/:db/programs/:id/resume': { sends: { days?: number } }
  'POST /databases/:db/programs/:id/pause': {}
  'DELETE /databases/:db/programs/:id': {}
  'POST /databases/:db/programs/:id/take': {}
  'POST /databases/:db/tables/:table/apart': {}
  'GET /databases/:db/integrations': { gives: Links }
  'GET /databases/:db/integrations/news': { gives: LinkNews[] }
  /** of 是改已經接好的那一個；made 是當場就做好的。 */
  'POST /databases/:db/integrations': { sends: { ask: LinkAsk; of?: string }; gives: { id: string; made: string | null } }
  'PUT /databases/:db/integrations/:id': { sends: { ask: LinkAsk }; gives: { id: string; made: string | null } }
  'DELETE /databases/:db/integrations/:id': {}
  'POST /databases/:db/integrations/:id/approve': { gives: { made: string | null } }
  'POST /databases/:db/integrations/:id/refuse': { sends: { reply: string } }
  /** 金鑰只在這裡出現一次，而且只給保管的人。 */
  'POST /databases/:db/links/:kind/:id/token': { sends: { keep: boolean }; gives: Handed }
  'POST /databases/:db/links/:kind/:id/extend': { sends: { days: number }; gives: { waiting: boolean } }
  'POST /databases/:db/links/:kind/:id/:act': {}
  'DELETE /databases/:db/links/:kind/:id': { gives: { leftover: string[] } }
}
