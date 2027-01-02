import type { AccessEvent, AccessTodo, Review, ReviewAnswer, Whom } from '../account/org.ts'
import type { GradeAsks, Graded, GradePolicy, Level } from './grades.ts'
import type { Sees } from './sharing.ts'
import type { WhySees } from './why.ts'
import type { Access, AccessRequest, Awaiting, CellValue, Decided, GateConfig, GateSetup, Member, Members, MyRequest, RowLimit, Shared, StaleDraft, TableStage } from '../types.ts'

export type Terms = { access: Access; hidden?: string[]; until?: string | null }

/** 標成機密之後，現在正在用這一欄的會怎樣。不是管理者的只知道有幾個，名稱是空的。 */
export interface Sealing {
  /** 直接連資料庫的帳號：之後讀不到也寫不進這一欄。 */
  accounts: { count: number; names: string[] }
  /** 給其他系統的金鑰：之後拿不到這一欄。 */
  keys: { count: number; names: string[] }
  /** 送出這一欄的自動化，之後會停下來。 */
  sends: { count: number; names: string[] }
  /** 用這一欄算出來或帶出來的，也會一起。 */
  follows: string[]
}

export interface AccessApi {
  'GET /databases/:db/tables/:table/gate': { gives: GateSetup }
  'PUT /databases/:db/tables/:table/gate': { sends: GateConfig }
  'GET /databases/:db/tables/:table/fields/:field/sealed': { gives: Sealing }
  'PUT /databases/:db/tables/:table/fields/:field/sealed': { sends: { sealed: boolean } }
  'GET /databases/:db/proposals': { gives: { list: Awaiting[]; more: boolean } }
  'DELETE /databases/:db/proposals/:id': {}
  'POST /databases/:db/proposals/decide': { sends: { items: { id: string; version: string; seen?: Record<string, CellValue> }[]; ok: boolean; reason?: string }; gives: Decided }
  'GET /databases/:db/members': { gives: Members }
  'POST /databases/:db/members': { sends: { email: string } & Partial<Terms>; gives: Shared }
  'PATCH /databases/:db/members/:user': { sends: Omit<Terms, 'hidden'>; gives: Shared }
  'DELETE /databases/:db/members/:user': { gives: { leftover: string[] } }
  'POST /databases/:db/members/:user/follow': { gives: { leftover: string[] } }
  'POST /databases/:db/groups': { sends: { group: string; access: 'view' | 'edit'; hidden?: string[] }; gives: Omit<Shared, 'token'> }
  'PATCH /databases/:db/groups/:id': { sends: { access: 'view' | 'edit' }; gives: { unshared: string[]; /** 改成只能看時，先收起來了幾欄看起來敏感的。 */ covered?: number } }
  'DELETE /databases/:db/groups/:id': { gives: { leftover: string[] } }
  'GET /databases/:db/requests/mine': { gives: MyRequest }
  'POST /databases/:db/requests': { sends: { access: 'view' | 'edit'; note: string } }
  'DELETE /databases/:db/requests/mine': {}
  'GET /databases/:db/requests': { gives: AccessRequest[] }
  'POST /databases/:db/requests/:id/approve': { sends: { access: 'view' | 'edit'; hidden?: string[]; open?: string[]; until?: string | null }; gives: Shared }
  'POST /databases/:db/requests/:id/refuse': { sends: { reply: string } }
  'PUT /databases/:db/owner': { sends: { user: string }; gives: { kept: boolean; leftover: string[] } }
  'POST /databases/:db/owner/take': { gives: { leftover: string[] } }
  'POST /databases/:db/members/:user/limits/:table/preview': { sends: RowLimit; gives: { total: number; visible: number } }
  'PUT /databases/:db/members/:user/limits/:table': { sends: RowLimit }
  'GET /databases/:db/tables/:table/people': { gives: { members: Member[] } }
  /** 全公司的原則：哪幾類資料算敏感。只有系統管理員能看與改。 */
  'GET /grade-policy': { gives: GradePolicy }
  'PUT /grade-policy': { sends: GradePolicy; gives: GradePolicy }
  'GET /databases/:db/tables/:table/grades': { gives: GradeAsks }
  'POST /databases/:db/tables/:table/why': { sends: { who: string }; gives: WhySees }
  'PUT /databases/:db/tables/:table/grades': { sends: { levels: Record<string, Level> }; gives: Graded }
  'GET /databases/:db/sees': { gives: Sees }
  'POST /databases/:db/sees': { sends: { table: string; note: string } }
  'POST /databases/:db/sees/answer': { sends: { table: string; user: string; to: string; ok: boolean; reply?: string; limit?: RowLimit } }
  'POST /databases/:db/sees/still': { sends: { table: string; user: string; keep: boolean } }
  'GET /access/whom': { gives: Whom }
  'GET /access/todo': { gives: AccessTodo }
  'GET /databases/:db/review': { gives: Review }
  'POST /databases/:db/review': { sends: ReviewAnswer; gives: { leftover: string[] } }
  'GET /databases/:db/access-events': { asks: { person?: string; before?: string }; gives: AccessEvent[] }
  'GET /databases/:db/tables/:table/stage': { gives: TableStage }
  'PUT /databases/:db/tables/:table/stage': { sends: { draft: boolean; guests?: string[]; /** 一起變成正式的。 */ also?: string[]; /** 看過會影響誰，仍然要改回草稿。 */ agreed?: boolean } }
  'GET /databases/:db/drafts': { gives: StaleDraft[] }
  'POST /databases/:db/tables/:table/stage/wait': { sends: { /** 只給自己用，不再問。 */ alone?: boolean } | null }
}
