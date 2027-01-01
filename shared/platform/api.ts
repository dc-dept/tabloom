import type { Policy, Registry } from '../database/registry.ts'
import type { FeedbackKind, Ideas, Inbox, Said, Verdict, Voices, Wish } from './feedback.ts'
import type { UsageItem, UsageReport } from './usage.ts'
import type { RestoredPage } from './restored.ts'
import type { HostProblems, Me } from '../types.ts'



export interface PlatformApi {
  'GET /version': {}
  'POST /feedback': { sends: { text: string; screen: string; named: boolean; shots?: string[]; steps?: string[]; pool?: boolean; /** 許願還沒有的功能。 */ wish?: boolean; /** 整理過的標題可以給大家看。 */ open?: boolean }; gives: Said }
  'GET /feedback': { gives: Voices }
  'GET /feedback/pool': { gives: { items: Wish[]; link: string | null } }
  'POST /feedback/seen': {}
  'GET /feedback/:id/shots/:n': { gives: { data: string } }
  'GET /feedback/inbox': { gives: Inbox }
  'POST /feedback/answer': { sends: { ids: string[]; state: Verdict; reply: string; /** 改好以後的畫面。 */ after?: string; /** 給大家看的標題；還沒放進待辦的幾則會成為一張。 */ title?: string } }
  'GET /feedback/ideas': { gives: Ideas }
  'POST /feedback/ideas/:id/want': { sends: { on: boolean } }
  'POST /feedback/ideas/:id/shown': { sends: { on: boolean } }
  'POST /feedback/:id/open': { sends: { on: boolean } }
  'POST /feedback/sort': { sends: { ids: string[]; kind: FeedbackKind | '' } }
  /** 讓自己的 AI 整理意見，或關掉。 */
  'POST /feedback/sorter': { sends: { on: boolean } }
  'POST /feedback/todos/:id/title': { sends: { title: string } }
  /** 合錯的從待辦拿出來。 */
  'POST /feedback/apart': { sends: { ids: string[] } }
  'POST /feedback/:id/solved': { sends: { solved: boolean; more: string } }
  'POST /feedback/keys': { sends: { name: string }; gives: { token: string } }
  'DELETE /feedback/keys/:id': {}
  'POST /v1/feedback': { sends: { text: string; from?: string; shots?: string[] } }
  'GET /v1/feedback/:id': {}
  'POST /auth/launch': { sends: { ticket: string }; gives: { me: Me | null; token: string } }
  'GET /backup': { gives: Blob }
  'PUT /backup': { sends: Blob }
  /** 還原備份之後，還沒有恢復、等我決定的。 */
  'GET /restored': { gives: RestoredPage }
  'POST /restored': { sends: { give: string[]; leave: string[]; /** 看過「還原到別的地方」的提醒。 */ seen?: boolean }; gives: { failed: { id: string; why: string }[] } }
  'POST /usage': { sends: { items: UsageItem[] } }
  'GET /usage': { gives: UsageReport }
  'GET /host': { gives: HostProblems }
  'GET /registry': { gives: Registry }
  'POST /registry/check': {}
  'PUT /registry/policy': { sends: Policy }
  'POST /registry/drill': { sends: { note: string } }
}
