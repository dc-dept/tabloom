import type { Duties } from '../care/handoff.ts'
import type { AccessEvent, OrgNews, RegroupInput, RegroupPreview, RegroupStart, RosterInput, RosterPreview } from './org.ts'
import type { DirectoryState, Match, PeopleFound, Person } from './people.ts'
import type { Brand, Display } from './theme.ts'
import type { Chapter, TourAt } from '../learn/tour.ts'
import type { Me, PeopleGroups, User } from '../types.ts'



export interface AccountApi {
  'GET /org': { gives: OrgNews }
  'POST /org/accept': { sends: { claim: string; change: 'lose' | 'gain' } }
  'POST /org/follow': { sends: { group: string; claim: string } }
  'POST /org/roster/preview': { sends: RosterInput; gives: RosterPreview }
  'POST /org/roster': { sends: RosterInput & { seen: string; sure: boolean } }
  'POST /org/regroup/start': { sends: { from: string[] }; gives: RegroupStart }
  'POST /org/regroup/preview': { sends: RegroupInput; gives: RegroupPreview }
  'POST /org/regroup': { sends: RegroupInput & { seen: string } }
  'GET /org/events': { asks: { person?: string; before?: string }; gives: AccessEvent[] }
  'POST /people/search': { sends: { q: string }; gives: PeopleFound }
  'POST /people/find': { sends: { items: string[] }; gives: { found: Match[]; directory: DirectoryState } }
  'POST /people/names': { sends: { emails: string[] }; gives: Person[] }
  'GET /people/book': { gives: { listed: number; named: number; directory: DirectoryState } }
  'POST /people/book': { sends: { people: Person[] } }
  'DELETE /people/book': {}
  'GET /users': { gives: User[] }
  'POST /users/invite': { sends: { email: string; admin: boolean }; gives: { token: string; existing: boolean } }
  'PATCH /users/:id': { sends: { active?: boolean; admin?: boolean } }
  'GET /users/:id/duties': { gives: Duties }
  'GET /groups': { gives: PeopleGroups }
  'POST /groups': { sends: { name: string; claim?: string; code?: string }; gives: { id: string } }
  'POST /groups/codes': { sends: { rows: { code: string; name: string }[] } }
  'PATCH /groups/:id': { sends: { name: string; code?: string } }
  'GET /groups/:id/peek': { gives: string[] }
  'DELETE /groups/:id': { gives: { leftover: string[] } }
  'GET /groups/:id/people': { gives: { id: string; email: string }[] }
  'POST /groups/:id/people': { sends: { emails: string[] }; gives: { links: { email: string; token: string }[]; failed: string[] } }
  'DELETE /groups/:id/people/:user': {}
  'GET /me': { gives: { me: Me | null; companySignIn: boolean; /** 資料庫要申請，不能自己加入。 */ ordering: boolean; /** 有語音辨識可以用。 */ voice: boolean; brand: Brand } }
  'PUT /me/display': { sends: Display }
  'PUT /me/toured': { sends: { chapter: Chapter | null; at?: TourAt | null } }
  'PUT /brand': { sends: Brand }
  'POST /login': { sends: { email: string; password: string }; gives: { me: Me | null } }
  'POST /logout': { gives: { next: string | null } }
  'GET /auth/oidc/login': { asks: { to?: string } }
  'GET /logout/company': {}
  'GET /auth/oidc/callback': { asks: { code?: string; error?: string } }
  'POST /invite/check': { sends: { token: string }; gives: { email: string } }
  'POST /invite/accept': { sends: { token: string; password: string }; gives: { me: Me | null } }
}
