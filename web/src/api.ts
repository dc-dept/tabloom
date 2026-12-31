import type { DirectoryState, Match, PeopleFound, Person } from '../../shared/account/people.ts'
import type { RelocateDone, RelocateRequest } from '../../shared/table/relocate.ts'
import type { Chapter, TourAt } from '../../shared/learn/tour.ts'
import type { Around, FeedbackKind, Verdict, Inbox, Said, Voices, Wish } from '../../shared/platform/feedback.ts'
import type { Sprout, Worn } from '../../shared/learn/sprout.ts'
import type { MadeAnswers, MadeField, MadeMarks, MadeReady } from '../../shared/table/project.ts'
import type { ReadersPage } from '../../shared/care/readers.ts'
import type { AccessEvent, AccessTodo, Whom, OrgNews, RegroupInput, RegroupPreview, RegroupStart, Review, ReviewAnswer, RosterInput, RosterPreview } from '../../shared/account/org.ts'
import type { AcrossConfig, AcrossGroups, AcrossPage } from '../../shared/view/across.ts'
import { createContext, useContext } from 'react'
import type { Impact, NewPlan, PlanNotice } from '../../shared/table/impact.ts'
import type { Duties, Guide, Handed, Leaving } from '../../shared/care/handoff.ts'
import type { Unseen } from '../../shared/table/similar.ts'
import type { Unsent, AnswerShown, Arrived, Attached, Settled, IdleAction, Missing, Care, Quiet, WideConfig, WideEdit, WidePage, WideResult, Automated, Automation, AutomationCheck, AutomationConfig, HookInfo, Notice, Channel, DeliveryInfo, DeliveryPlan, Awaiting, Decided, GateConfig, GateSetup, AccessRequest, MyRequest, PeopleGroups, OpenForm, SplitBack, Access, AccessKey, Advice, AiNews, Answer, AskPlan, AppAccount, AppConnection, Arrangement, AskedOf, AskProgress, Backlink, FamilyList, FamilyRows, CellValue, Change, ChangeResult, ChartConfig, ChartData, ChartPick, Clock, Freshness, CompareResult, Condition, ConnectPreview, ConvertPreview, Database, DatabaseContents, DeletedRow, EditableKind, Filter, FindResult, Formula, FormulaSample, GroupPath, HistoryEntry, TableHistory, ImportReverted, ImportResult, KeyChange, KeyPreview, KeySettings, MadeTable, MyAi, Program, ProgramNews, ProgramSettings, Look, FieldSet, Mark, MatchResult, Me, MemberKey, Members, Narrowing, NewRule, News, PasteResult, Reminder, Rollup, Proposal, Pin, ShelfItem, Row, RowLimit, RowPage, RuleCheck, SameAs, Shared, Split, SplitPreview, Spread, SpreadPreview, SpreadSuggestion, SplitSuggestion, SslMode, Suspect, TableCheck, TeamsNotice, TeamsPreview, User, View, ViewConfig, ViewKind, LinkCounts, HostProblems, Suggestion, Week, FieldHint, LinkBack, NameMatch, Numbering, PastQuery, PastTable, Report, Table, TableStage, Here, Other, Commenter, CommentTo, Mention, RowComment, SavedQuestion, PlaygroundPlan, WatchList, WatchMail, WatchNews, StaleDraft } from '../../shared/types.ts'

import type { BooksDone, BooksRequest } from '../../shared/import/moving.ts'
import type { Brand, Display } from '../../shared/account/theme.ts'
import type { About, AboutInput, Asked, DbState, MyOrder, OrderInput, Orders, Policy, Registry } from '../../shared/database/registry.ts'
import type { Practice } from '../../shared/learn/practice.ts'
import type { Again, Samples } from '../../shared/learn/templates.ts'
import { sessionHeader, startSession } from './platform/hosted.ts'
import { doingHeader, noteError } from './platform/usage.ts'
import { Unreachable } from './row/unsaved.ts'
import { isOld } from './platform/version.ts'
import type { SignInput } from '../../shared/row/sign.ts'
import type { UsageReport } from '../../shared/platform/usage.ts'

/** 登入過期時發出，讓畫面回到登入頁。 */
export const SIGNED_OUT = 'tabloom:signed-out'
/** 打開著的時候被移出這個資料庫：畫面上的內容要馬上收掉。 */
export const REMOVED = 'tabloom:removed'

/** 資料改變後發出，讓提醒重新計算。 */
export const CHANGED = 'tabloom:changed'
/** 有修改要等負責人同意時發出；detail 是送出幾筆、有沒有直接存好的。 */
export const PROPOSED = 'tabloom:proposed'
export interface ProposedDetail { count: number; some: boolean }
/** 在資料庫裡做完一個動作；動手練習用來看有沒有做對。 */
export const ACTED = 'tabloom:acted'
/** 只是讀取、試算或記住看到哪裡的，不算做了什麼。 */
const QUIET = /\/(query|chart|fresh|across|groups|narrow|reminders|read|preview|suggest|find|ask|weekly|seen|last|recent|folded|links|match|compare|suspects|past|check|practice|diagram|news)$/
const act = (method: string, path: string) => { if (method !== 'GET' && path.startsWith('/databases/') && !QUIET.test(path)) dispatchEvent(new Event(ACTED)) }
/** 存好的條件跟著改了名稱，要重新讀取。 */
export const FOLLOWED = 'tabloom:followed'
/** 剛才的修改自動做了什麼，內容在 detail。 */
export const AUTOMATED = 'tabloom:automated'
/** 自己的修改存好了；CHANGED 是連同事改的也會發出。 */
export const SAVED = 'tabloom:saved'
/** 還沒存完的修改。存檔途中就換到別張表時，那張表要等存完再查一次。 */
export const saving = new Set<Promise<unknown>>()
const changed = <T>(done: Promise<T>) => {
  saving.add(done)
  return done.finally(() => saving.delete(done)).then((r) => {
    dispatchEvent(new Event(CHANGED))
    dispatchEvent(new Event(SAVED))
    const { proposed, undo } = (r ?? {}) as { proposed?: number; undo?: { update?: unknown[]; remove?: unknown[] } | null }
    if (proposed) dispatchEvent(new CustomEvent<ProposedDetail>(PROPOSED, { detail: { count: proposed, some: !!(undo?.update?.length || undo?.remove?.length) } }))
    const automated = (r as { automated?: Automated[] } | null)?.automated
    if (automated) dispatchEvent(new CustomEvent(AUTOMATED, { detail: automated }))
    if ((r as { followed?: boolean } | null)?.followed) dispatchEvent(new Event(FOLLOWED))
    return r
  })
}

/** 結構改回去之後，每張表都要重新讀取。 */
const followed = <T>(done: Promise<T>) => changed(done).then((r) => { dispatchEvent(new Event(FOLLOWED)); return r })

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, /** 關掉分頁時也要送到。 */ keepalive = false): Promise<T> {
  let res: Response
  try {
    res = await fetch('api' + path, {
      method,
      signal,
      keepalive,
      // 錯誤訊息裡的時間要用使用者的時區。
      headers: { 'x-time-zone': Intl.DateTimeFormat().resolvedOptions().timeZone, ...doingHeader(), ...sessionHeader(), ...(body !== undefined && { 'content-type': body instanceof Blob ? 'application/gzip' : 'application/json' }) },
      ...(body !== undefined && { body: body instanceof Blob ? body : JSON.stringify(body) }),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Unreachable()
  }
  if (res.ok && res.headers.get('content-type')?.match(/^(text\/csv|application\/(gzip|octet-stream))/)) { const blob = await res.blob(); act(method, path); return blob as T }
  const data = await res.json().catch(() => undefined)
  if (res.status === 401 && path !== '/login') dispatchEvent(new Event(SIGNED_OUT))
  if (res.status === 404 && /^\/databases\/\d+\/(fresh|tables)(\?|$)/.test(path)) dispatchEvent(new Event(REMOVED))
  // 讀到一半被取消或斷線時沒有內容，不能當成成功，不然畫面會拿空的結果去畫。
  signal?.throwIfAborted()
  // 開著舊的一頁，送出新版看不懂的內容；原本的說明是給寫程式的人看的。
  if ((res.status === 400 && /^請求格式不正確/.test(data?.error ?? '') || res.status === 404 && /^(Not Found|找不到這個網址)/.test(data?.error ?? '')) && await isOld()) throw new Error('tabloom 剛換了新版，這一頁還是舊的，所以沒有做成。請按「更新」或重新整理，再試一次。')
  if (!res.ok && data?.error && res.status !== 401) noteError(data.error, res.status >= 500 ? data.code : '', res.status >= 500 ? data.requestId : '')
  // 前面的代理伺服器回的錯誤沒有說明，代表 tabloom 沒有收到。
  if (!res.ok || data === undefined) throw data?.error ? new Error(data.error + (res.status >= 500 && data.requestId ? `（代碼 ${data.code}，編號 ${data.requestId}）` : '')) : new Unreachable()
  act(method, path)
  return data as T
}

/** 「幾天內」要用使用者的今天來算，不是伺服器的。 */
export function clock(): Clock {
  const d = new Date(), pad = (n: number) => String(n).padStart(2, '0')
  return { today: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
}

const path = (...parts: string[]) => '/' + parts.map(encodeURIComponent).join('/')

export interface FieldPatch {
  name?: string
  kind?: EditableKind
  options?: { name: string; was?: string }[]
  acceptLoss?: number
  /** 看不懂的原文留在新的一欄。 */
  keepOriginal?: boolean
  timeZone?: string
}
export interface NewField { name: string; kind: EditableKind; options?: string[]; linkTable?: string }
interface ImportData { fields: string[]; rows: string[][]; match?: string; addNames?: boolean; seen?: Record<number, string>; check: boolean; acceptLoss: number; timeZone: string; /** 記在修改紀錄裡的檔名。 */ file?: string }
export type Query = Omit<ViewConfig, 'hidden' | 'by' | 'form' | 'widths' | 'order' | 'remind' | 'chart' | 'looks' | 'marks'> & { search: string; within?: Filter[]; picks?: ChartPick[]; toggled?: GroupPath[]; limit: number; offset: number }
type Values = Record<string, CellValue>

export interface NewConnection {
  host: string; port: number; database: string; schema: string; ssl: SslMode; username: string; password: string
}
export interface NewDatabase extends NewConnection { name: string }

/** 帳號與資料庫連線。 */
export const account = {
  me: () => request<{ me: Me | null; companySignIn: boolean; /** 資料庫要申請，不能自己加入。 */ ordering: boolean; /** 有語音辨識可以用。 */ voice: boolean; brand: Brand }>('GET', '/me'),
  saveDisplay: (display: Display) => request('PUT', '/me/display', display),
  /** 看完或跳過新手導覽，以後不再自動出現。 */
  toured: (chapter: Chapter | null, at: TourAt | null) => request('PUT', '/me/toured', { chapter, at }),
  saveBrand: (brand: Brand) => request('PUT', '/brand', brand),
  login: (email: string, password: string) => request<{ me: Me | null }>('POST', '/login', { email, password }).then((r) => r.me),
  /** 測試區重建示範資料之前，會清掉什麼。 */
  playground: () => request<PlaygroundPlan>('GET', '/playground'),
  resetPlayground: (tables: string[]) => request('POST', '/playground/reset', { tables }),
  /** 整個資料庫的備份；只有平台的負責人能用。 */
  backup: () => request<Blob>('GET', '/backup'),
  /** 還原後 tabloom 會重新啟動，等新的好了才算完成，否則重新整理會看到平台的錯誤頁。 */
  restore: async (file: Blob) => {
    await request('PUT', '/backup', file)
    for (let n = 0; n < 60 && !(await fetch('health', { cache: 'no-store' }).then((r) => r.ok, () => false)); n++) await new Promise((done) => setTimeout(done, 1000))
  },
  /** 放在平台時，用打開時拿到的票登入。 */
  launch: (ticket: string) => request<{ me: Me | null; token: string }>('POST', '/auth/launch', { ticket }).then((r) => { startSession(r.token); return r.me }),
  /** 用公司帳號登入時，回傳接著要前往的登出網址。 */
  logout: () => request<{ next: string | null }>('POST', '/logout', {}).then((r) => r.next),
  inviteEmail: (token: string) => request<{ email: string }>('POST', '/invite/check', { token }).then((r) => r.email),
  acceptInvite: (token: string, password: string) =>
    request<{ me: Me | null }>('POST', '/invite/accept', { token, password }).then((r) => r.me),

  searchPeople: (q: string) => request<PeopleFound>('POST', '/people/search', { q: q.slice(0, 200) }),
  findPeople: (items: string[]) => request<{ found: Match[]; directory: DirectoryState }>('POST', '/people/find', { items }),
  namesOf: (emails: string[]) => request<Person[]>('POST', '/people/names', { emails }),
  peopleBook: () => request<{ listed: number; named: number; directory: DirectoryState }>('GET', '/people/book'),
  fillBook: (people: Person[]) => request('POST', '/people/book', { people }),
  clearBook: () => request('DELETE', '/people/book'),

  users: () => request<User[]>('GET', '/users'),
  invite: (email: string, admin: boolean) => request<{ token: string; existing: boolean }>('POST', '/users/invite', { email, admin }),
  setActive: (id: string, active: boolean) => request('PATCH', path('users', id), { active }),
  setAdmin: (id: string, admin: boolean) => request('PATCH', path('users', id), { admin }),

  usage: () => request<UsageReport>('GET', '/usage'),
  host: () => request<HostProblems>('GET', '/host'),
  sendFeedback: (said: { text: string; screen: string; named: boolean; shots: string[]; steps?: string[]; around?: Omit<Around, 'site'>; pool: boolean }) => request<Said>('POST', '/feedback', said),
  wishes: () => request<{ items: Wish[]; link: string | null }>('GET', '/feedback/pool'),
  /** 自己提過的意見；waiting 是還沒看的有幾則，管理員才有。 */
  feedback: () => request<Voices>('GET', '/feedback'),
  sawReplies: () => request('POST', '/feedback/seen', {}),
  feedbackShot: (id: string, n: number) => request<{ data: string }>('GET', path('feedback', id, 'shots', String(n))).then((r) => r.data),
  inbox: () => request<Inbox>('GET', '/feedback/inbox'),
  answerFeedback: (ids: string[], state: Verdict, reply: string, after?: string) => request('POST', '/feedback/answer', { ids, state, reply, after }),
  sortFeedback: (ids: string[], kind: FeedbackKind | null) => request('POST', '/feedback/sort', { ids, kind: kind ?? '' }),
  settleFeedback: (id: string, solved: boolean, more: string) => request('POST', path('feedback', id, 'solved'), { solved, more }),
  addFeedbackKey: (name: string) => request<{ token: string }>('POST', '/feedback/keys', { name }).then((r) => r.token),
  dropFeedbackKey: (id: string) => request('DELETE', path('feedback', 'keys', id)),

  sprout: () => request<Sprout>('GET', '/sprout'),
  buySkin: (skin: string) => request<Sprout>('POST', '/sprout/skins', { skin }),
  wearSkins: (worn: Worn) => request<Sprout>('PUT', '/sprout/worn', worn),
  hideSprout: (off: boolean) => request<Sprout>('PUT', '/sprout/off', { off }),

  registry: () => request<Registry>('GET', '/registry'),
  checkRegistry: () => request('POST', '/registry/check'),
  setPolicy: (days: Policy) => request('PUT', '/registry/policy', days),
  recordDrill: (note: string) => request('POST', '/registry/drill', { note }),

  myOrders: () => request<MyOrder[]>('GET', '/orders/mine'),
  order: (order: OrderInput) => request('POST', '/orders', order),
  dropOrder: (id: string) => request('DELETE', path('orders', id)),
  orders: () => request<Orders>('GET', '/orders'),
  approveOrder: (id: string, connection?: NewConnection) => request('POST', path('orders', id, 'approve'), { ...(connection && { connection }) }),
  refuseOrder: (id: string, reply: string) => request('POST', path('orders', id, 'refuse'), { reply }),

  /** 自己負責的資料庫有哪些要決定。 */
  questions: () => request<Asked[]>('GET', '/questions'),
  duties: (id: string) => request<Duties>('GET', `/users/${id}/duties`),
  about: (id: string) => request<About>('GET', path('databases', id, 'about')),
  saveAbout: (id: string, about: AboutInput) => request('PUT', path('databases', id, 'about'), about),
  keepDatabase: (id: string) => request('POST', path('databases', id, 'kept')),
  /** 回傳改不了權限的帳號。objections 是決定時看到幾個人還要用。 */
  setState: (id: string, state: DbState, note: string, objections: number) => request<{ left: string[] }>('PUT', path('databases', id, 'state'), { state, note, objections }).then((r) => r.left),
  object: (id: string, note: string) => request('PUT', path('databases', id, 'objection'), { note }),
  dataOf: (id: string) => request<{ tables: string[] }>('GET', path('databases', id, 'data')).then((r) => r.tables),
  destroyData: (id: string, name: string, tables: string[]) => request<{ leftover: string[] }>('DELETE', path('databases', id, 'data'), { name: name.trim(), tables }).then((r) => r.leftover),

  databases: () => request<Database[]>('GET', '/databases'),
  openForm: (db: string, view: string) => request<OpenForm>('GET', path('databases', db, 'forms', view)),
  handOver: (db: string, user: string) => request<{ kept: boolean; leftover: string[] }>('PUT', path('databases', db, 'owner'), { user }),
  takeOver: (db: string) => request<{ leftover: string[] }>('POST', path('databases', db, 'owner', 'take')),
  sendForm: (db: string, view: string, values: Record<string, CellValue>) => request('POST', path('databases', db, 'forms', view), { values }),
  setAnyone: (db: string, view: string, anyone: boolean) => request<{ problem?: string; drop?: string[] }>('PUT', path('databases', db, 'views', view, 'anyone'), { anyone }),
  addDatabase: (d: NewDatabase) => request<Database>('POST', '/databases', d),
  renameDatabase: (id: string, name: string) => request('PATCH', path('databases', id), { name }),
  removeDatabase: (id: string) => request<{ leftover: string[] }>('DELETE', path('databases', id)).then((r) => r.leftover),
  setCredentials: (id: string, username: string, password: string) =>
    request('PUT', path('databases', id, 'credentials'), { username, password }),
  members: (id: string) => request<Members>('GET', path('databases', id, 'members')),
  addMember: (id: string, email: string, access: Access | null, hidden: string[] = [], until?: string) =>
    request<Shared>('POST', path('databases', id, 'members'), { email, ...(access && { access, hidden }), ...(until && { until }) }),
  /** until 是 null 時不再有期限；沒有寫就照原本的。 */
  setAccess: (id: string, user: string, access: Access, until?: string | null) => request<Shared>('PATCH', path('databases', id, 'members', user), { access, ...(until !== undefined && { until }) }),
  followGroup: (id: string, user: string) => request<{ leftover: string[] }>('POST', path('databases', id, 'members', user, 'follow'), {}).then((r) => r.leftover),
  shareGroup: (id: string, group: string, access: 'view' | 'edit', hidden: string[]) => request<Omit<Shared, 'token'>>('POST', path('databases', id, 'groups'), { group, access, hidden }),
  setGroupAccess: (id: string, share: string, access: 'view' | 'edit') => request<{ unshared: string[] }>('PATCH', path('databases', id, 'groups', share), { access }),
  unshareGroup: (id: string, share: string) => request<{ leftover: string[] }>('DELETE', path('databases', id, 'groups', share)).then((r) => r.leftover),
  withdrawRequest: (id: string) => request('DELETE', path('databases', id, 'requests', 'mine')),
  myRequest: (id: string) => request<MyRequest>('GET', path('databases', id, 'requests', 'mine')),
  ask: (id: string, access: 'view' | 'edit', note: string) => request('POST', path('databases', id, 'requests'), { access, note }),
  requests: (id: string) => request<AccessRequest[]>('GET', path('databases', id, 'requests')),
  approve: (id: string, ask: string, access: 'view' | 'edit', hidden: string[], open: string[], until?: string) => request<Shared>('POST', path('databases', id, 'requests', ask, 'approve'), { access, hidden, open, ...(until && { until }) }),
  refuse: (id: string, ask: string, reply: string) => request('POST', path('databases', id, 'requests', ask, 'refuse'), { reply }),

  /** 組織異動與權限檢查。 */
  orgNews: () => request<OrgNews>('GET', '/org'),
  acceptChange: (claim: string, change: 'lose' | 'gain') => request('POST', '/org/accept', { claim, change }),
  followClaim: (group: string, claim: string) => request('POST', '/org/follow', { group, claim }),
  previewRoster: (input: RosterInput) => request<RosterPreview>('POST', '/org/roster/preview', input),
  applyRoster: (input: RosterInput & { seen: string; sure: boolean }) => request('POST', '/org/roster', input),
  startRegroup: (from: string[]) => request<RegroupStart>('POST', '/org/regroup/start', { from }),
  previewRegroup: (input: RegroupInput) => request<RegroupPreview>('POST', '/org/regroup/preview', input),
  applyRegroup: (input: RegroupInput & { seen: string }) => request('POST', '/org/regroup', input),
  whom: () => request<Whom>('GET', '/access/whom'),
  accessTodo: () => request<AccessTodo>('GET', '/access/todo'),
  review: (id: string) => request<Review>('GET', path('databases', id, 'review')),
  answerReview: (id: string, answer: ReviewAnswer) => request<{ leftover: string[] }>('POST', path('databases', id, 'review'), answer).then((r) => r.leftover),
  /** 沒有寫資料庫時是全部的。 */
  accessEvents: (id: string | undefined, person: string, before?: string) =>
    request<AccessEvent[]>('GET', `${id ? path('databases', id, 'access-events') : '/org/events'}?${new URLSearchParams({ ...(person && { person }), ...(before && { before }) })}`),

  groups: () => request<PeopleGroups>('GET', '/groups'),
  addGroup: (name: string, claim?: string, code?: string) => request<{ id: string }>('POST', '/groups', { name, ...(claim && { claim }), ...(code && { code }) }),
  /** 貼上「代號、名稱」。 */
  fillGroups: (rows: { code: string; name: string }[]) => request('POST', '/groups/codes', { rows }),
  peekGroup: (id: string) => request<string[]>('GET', path('groups', id, 'peek')),
  renameGroup: (id: string, name: string, code: string) => request('PATCH', path('groups', id), { name, code }),
  removeGroup: (id: string) => request<{ leftover: string[] }>('DELETE', path('groups', id)).then((r) => r.leftover),
  groupPeople: (id: string) => request<{ id: string; email: string }[]>('GET', path('groups', id, 'people')),
  addToGroup: (id: string, emails: string[]) => request<{ links: { email: string; token: string }[]; failed: string[] }>('POST', path('groups', id, 'people'), { emails }),
  removeFromGroup: (id: string, user: string) => request('DELETE', path('groups', id, 'people', user)),
  previewLimit: (id: string, user: string, table: string, limit: RowLimit) =>
    request<{ total: number; visible: number }>('POST', path('databases', id, 'members', user, 'limits', table, 'preview'), limit),
  setLimit: (id: string, user: string, table: string, limit: RowLimit) => request('PUT', path('databases', id, 'members', user, 'limits', table), limit),
  accounts: (id: string) => request<{ accounts: AppAccount[]; canCreateAccounts: boolean }>('GET', path('databases', id, 'accounts')),
  addAccount: (id: string, name: string, access: AppAccount['access']) =>
    request<{ connection: AppConnection; unshared: string[] }>('POST', path('databases', id, 'accounts'), { name, access }),
  resetAccount: (id: string, account: string) => request<AppConnection>('POST', path('databases', id, 'accounts', account, 'password'), {}),
  changeAccount: (id: string, account: string, name: string, access: AppAccount['access'], open: string[] = []) => request<{ unshared: string[] }>('PATCH', path('databases', id, 'accounts', account), { name, access, ...(open.length && { open }) }),
  removeAccount: (id: string, account: string) => request('DELETE', path('databases', id, 'accounts', account)),
  keys: (id: string) => request<AccessKey[]>('GET', path('databases', id, 'keys')),
  addKey: (id: string, name: string, tables: string[], limits: Record<string, RowLimit>) => request<{ token: string }>('POST', path('databases', id, 'keys'), { name, tables, limits }),
  setKeyTables: (id: string, key: string, name: string, tables: string[], limits: Record<string, RowLimit>) => request('PUT', path('databases', id, 'keys', key), { name, tables, limits }),
  previewKeyLimit: (id: string, table: string, { match, filters }: RowLimit) => request<{ total: number; visible: number }>('POST', path('databases', id, 'keys', 'preview', table), { match, filters }),
  renewKey: (id: string, key: string) => request<{ token: string }>('POST', path('databases', id, 'keys', key, 'token'), {}),
  removeKey: (id: string, key: string) => request<{ leftover: string[] }>('DELETE', path('databases', id, 'keys', key)),
  myAi: () => request<MyAi>('GET', '/me/ai'),
  setMyAi: (on: boolean) => request('PUT', '/me/ai', { on }),
  myKeys: (id: string) => request<{ keys: MemberKey[]; changes: KeyChange[]; canCreate: boolean }>('GET', path('databases', id, 'my-keys')),
  addMyKey: (id: string, key: KeySettings, days: number) => changed(request<{ token: string }>('POST', path('databases', id, 'my-keys'), { ...key, days })),
  changeMyKey: (id: string, key: string, to: KeySettings) => request('PUT', path('databases', id, 'my-keys', key), to),
  renewMyKey: (id: string, key: string, days: number) => request<{ token: string }>('POST', path('databases', id, 'my-keys', key, 'token'), { days }),
  removeMyKey: (id: string, key: string) => changed(request('DELETE', path('databases', id, 'my-keys', key))),
  undoAiChange: (id: string, change: string) => changed(request<{ skipped: number }>('POST', path('databases', id, 'ai-changes', change, 'undo'))),
  programs: (id: string) => request<{ programs: Program[]; others: Program[]; made: MadeTable[]; canCreate: boolean }>('GET', path('databases', id, 'programs')),
  addProgram: (id: string, to: ProgramSettings, days: number) => changed(request<{ token: string }>('POST', path('databases', id, 'programs'), { ...to, days })),
  changeProgram: (id: string, key: string, { name, tables, create, remove }: ProgramSettings) => changed(request('PUT', path('databases', id, 'programs', key), { name, tables, create, remove })),
  renewProgram: (id: string, key: string, days: number) => changed(request<{ token: string }>('POST', path('databases', id, 'programs', key, 'token'), { days })),
  resumeProgram: (id: string, key: string, days: number) => changed(request('POST', path('databases', id, 'programs', key, 'resume'), { days })),
  pauseProgram: (id: string, key: string) => changed(request('POST', path('databases', id, 'programs', key, 'pause'))),
  takeProgram: (id: string, key: string) => changed(request('POST', path('databases', id, 'programs', key, 'take'))),
  removeProgram: (id: string, key: string) => changed(request('DELETE', path('databases', id, 'programs', key))),
  memberKeys: (id: string) => request<MemberKey[]>('GET', path('databases', id, 'member-keys')),
  removeMemberKey: (id: string, key: string) => request('DELETE', path('databases', id, 'member-keys', key)),
  removeMember: (id: string, user: string) =>
    request<{ leftover: string[] }>('DELETE', path('databases', id, 'members', user)).then((r) => r.leftover),
}

/** 遮住的欄位放回原本的位置來顯示；它不能搜尋、篩選、排序或修改，伺服器也不會收。 */
function withMasked(table: Table): Table {
  if (!table.masked) return table
  const fields = [...table.fields]
  for (const { name, note, after } of table.masked) {
    fields.splice(fields.findIndex((f) => f.name === after) + 1, 0, { name, ...(note && { note }), kind: 'masked', pgType: 'text', primaryKey: false, readonly: true, required: false })
  }
  return { ...table, fields }
}

/** 操作某一個資料庫裡的表格。 */
/** 圖片或檔案是在哪一筆看到的，伺服器依這個確認現在還看不看得到；不知道也可以，只是比較慢。 */
export interface Spot { table?: string; row?: string; /** 修改紀錄裡的舊內容。 */ past?: boolean; /** 哪一件等同意的修改。 */ asked?: string }

export const databaseApi = (db: string) => {
  const at = (...parts: string[]) => path('databases', db, ...parts)
  return {
    tables: () => request<DatabaseContents>('GET', at('tables')).then((c) => ({ ...c, tables: c.tables.map(withMasked) })),
    createTable: (name: string, fields: NewField[], stage: { draft?: boolean; hiddenFrom: string[] }) => request<{ name: string }>('POST', at('tables'), { name, fields, ...stage }),
    /** 是草稿還是正式、換過去會影響誰。 */
    stage: (table: string) => request<TableStage>('GET', at('tables', table, 'stage')),
    setStage: (table: string, to: { draft: boolean; guests?: string[]; also?: string[]; agreed?: boolean }) => request('PUT', at('tables', table, 'stage'), to),
    staleDrafts: () => request<StaleDraft[]>('GET', at('drafts')),
    waitDraft: (table: string) => changed(request<object>('POST', at('tables', table, 'stage', 'wait'))),
    useTemplate: (template: string, stage: { draft?: boolean; hiddenFrom: string[] }) => changed(request<{ table: string; tables: string[] }>('POST', at('templates'), { template, clock: clock(), ...stage })),
    practice: () => request<Practice>('GET', at('practice')),
    startPractice: (level: number) => request<{ table: string | null; practice: Practice }>('POST', at('practice'), { level, clock: clock() }),
    redoPractice: () => changed(request<Practice>('PUT', at('practice'))),
    endPractice: () => request<Practice>('DELETE', at('practice')),
    /** 還剩哪些範例；keep 是改過的也留著。 */
    /** 收起現在的，照範本重新建立一份。 */
    again: (table: string, edits: number) => changed(request<Again & { table: string }>('POST', at('again'), { table, changed: edits, clock: clock() })),
    undoAgain: (back: Again) => changed(request('POST', at('again', 'undo'), back)),
    samples: (table: string, keep: boolean, signal?: AbortSignal) => request<{ samples: Samples | null }>('GET', `${at('tables', table, 'samples')}?edited=${keep ? 'keep' : 'remove'}`, undefined, signal).then((r) => r.samples),
    renameTable: (table: string, name: string) => request<{ name: string }>('PATCH', at('tables', table), { name }),
    deleteTable: (table: string) => request('DELETE', at('tables', table)),
    restoreTable: (id: string) => request<{ name: string }>('POST', at('gone', id, 'restore')),
    /** 永久刪除，之後救不回來。 */
    dropTable: (id: string) => request('DELETE', at('gone', id)),

    /** 圖檔用 base64 傳；回傳要存進格子的代號。 */
    saveImage: (data: string, thumb?: string) => request<{ value: string }>('POST', at('images'), { data, thumb }),
    saveAttachment: (data: string) => request<{ hash: string }>('POST', at('files'), { data }),
    attachment: (hash: string, { table, row, past, asked }: Spot) => request<Blob>('GET', at('files', hash) + `?${new URLSearchParams({ ...(table !== undefined && { table }), ...(row !== undefined && { row }), ...(past && { past: '1' }), ...(asked && { asked }) })}`),
    /** 看不到或不存在的是 null。 */
    readImages: (images: (Spot & { hash: string })[], small: boolean) => request<{ images: (string | null)[] }>('POST', at('images', 'read'), { small, images }),
    saveNotes: (table: string, notes: { table?: string; fields: Record<string, string> }) => request('PUT', at('tables', table, 'notes'), notes),
    addField: (table: string, field: NewField) =>
      request<{ name: string }>('POST', at('tables', table, 'fields'), field),
    setLookups: (table: string, link: string, fields: string[]) => request('PUT', at('tables', table, 'fields', link, 'lookups'), { fields }),
    saveRollup: (table: string, name: string, rollup: Rollup, was?: string) => request<{ name: string }>('PUT', at('tables', table, 'rollups'), { name, was, rollup }),
    previewFormula: (table: string, formula: Formula) => request<FormulaSample[]>('POST', at('tables', table, 'formulas', 'preview'), formula),
    saveFormula: (table: string, name: string, formula: Formula, was?: string) => request<{ name: string }>('PUT', at('tables', table, 'formulas'), { name, was, formula }),
    addMade: (table: string, body: { field: string; instruction: string; fields: MadeField[] }) => request<{ id: string; fields: string[] }>('POST', at('tables', table, 'projections'), body),
    instructMade: (table: string, id: string, instruction: string) => request('PUT', at('tables', table, 'projections', id), { instruction }),
    madeReady: () => request<MadeReady[]>('GET', at('projections', 'ready')),
    madeAnswers: (table: string, id: string) => request<MadeAnswers>('GET', at('tables', table, 'projections', id, 'answers')),
    acceptMade: (table: string, id: string, rows: { id: string; seen: string }[]) => changed(request<ChangeResult & { unknown: number }>('POST', at('tables', table, 'projections', id, 'accept'), { rows })),
    rejectMade: (table: string, id: string, rows: { id: string; seen: string }[]) => changed(request('POST', at('tables', table, 'projections', id, 'reject'), { rows })),
    /** withFields 是連欄位一起拿掉；不然就變成一般的欄位，內容都留著。 */
    dropMade: (table: string, id: string, withFields = false) => request('DELETE', at('tables', table, 'projections', id) + (withFields ? '?fields=remove' : '')),
    madeMarks: (table: string, ids: string[]) => request<MadeMarks>('POST', at('tables', table, 'projections', 'marks'), { ids }),
    changeField: (table: string, field: string, patch: FieldPatch) =>
      request<{ name: string }>('PATCH', at('tables', table, 'fields', field), patch),
    impact: (table: string, field: string, signal?: AbortSignal) => request<Impact>('GET', at('tables', table, 'fields', field, 'impact'), undefined, signal),
    planField: (table: string, field: string, plan: NewPlan) => request<{ people: number }>('POST', at('tables', table, 'fields', field, 'plan'), plan),
    unplanField: (table: string, field: string) => request('DELETE', at('tables', table, 'fields', field, 'plan')),
    deleteField: (table: string, field: string) => request('DELETE', at('tables', table, 'fields', field)),
    previewConversion: (table: string, field: string, to: EditableKind) =>
      request<ConvertPreview>('GET', `${at('tables', table, 'fields', field, 'conversion')}?to=${to}`),

    previewConnect: (table: string, field: string, to: string, many: boolean, signal?: AbortSignal) =>
      request<ConnectPreview>('POST', at('tables', table, 'fields', field, 'connect', 'preview'), { to, many }, signal),
    connect: (table: string, field: string, body: { to: string; add: boolean; acceptLoss: number; same: SameAs[]; many: boolean; seenBy?: string[] }) => request('POST', at('tables', table, 'fields', field, 'connect'), body),
    disconnect: (table: string, field: string) => request<{ back?: LinkBack }>('POST', at('tables', table, 'fields', field, 'disconnect')),
    reconnect: (table: string, back: LinkBack) => followed(request('POST', at('tables', table, 'reconnect'), back)),
    decline: (table: string, keys: string[][]) => request<object>('POST', at('tables', table, 'advice', 'decline'), { keys }),
    matches: (table: string, field: string) => request<NameMatch[]>('GET', at('tables', table, 'fields', field, 'matches')),
    hint: (field: string) => request<{ hint: FieldHint | null }>('GET', `${at('hint')}?field=${encodeURIComponent(field)}`).then((r) => r.hint),
    advice: (table: string) => request<Advice[]>('GET', at('tables', table, 'advice')),
    fresh: (tables: string[]) => request<Freshness>('GET', at('fresh') + `?${tables.map((t) => `table=${encodeURIComponent(t)}`).join('&')}`),
    /** 看有沒有改過，順便說自己在哪一格、問同事在哪一格。 */
    together: (tables: string[], here: Here) => request<Freshness & { others: Other[] }>('POST', at('fresh'), { tables, here }),
    leave: (tab: string, turn: number) => request<unknown>('POST', at('fresh'), { tables: [], here: { tab, turn } }, undefined, true),
    splits: () => request<SplitSuggestion[]>('GET', at('splits')),
    previewSplit: (table: string, split: Split, signal?: AbortSignal) => request<SplitPreview>('POST', at('tables', table, 'split', 'preview'), split, signal),
    split: (table: string, split: Split & { name: string; acceptLoss: number }) => request<{ name: string; back?: SplitBack }>('POST', at('tables', table, 'split'), split),
    undoSplit: (table: string, back: SplitBack) => followed(request('POST', at('tables', table, 'split', 'undo'), back)),

    suggestSpread: (table: string, fields: string[]) => request<SpreadSuggestion>('POST', at('tables', table, 'spread', 'suggest'), { fields }),
    previewSpread: (table: string, spread: Spread, signal?: AbortSignal) => request<SpreadPreview>('POST', at('tables', table, 'spread', 'preview'), spread, signal),
    spread: (table: string, { columns, dated, by, values, name }: Spread & { name: string }) => request<{ name: string }>('POST', at('tables', table, 'spread'), { columns, dated, by, values, name }),
    addCell: (table: string, cell: { detail: string; name: string; at: string; value: string }) => request<{ name: string }>('POST', at('tables', table, 'cells'), cell),
    unspread: (table: string, detail: string) => request('POST', at('tables', table, 'unspread'), { detail }),

    checkRule: (table: string, rule: NewRule, signal?: AbortSignal) => request<RuleCheck>('POST', at('tables', table, 'rules', 'check'), rule, signal),
    changeRule: (table: string, was: string, rule: NewRule) => request('PUT', at('tables', table, 'rules', was), rule),
    addRule: (table: string, rule: NewRule) => request('POST', at('tables', table, 'rules'), rule),
    deleteRule: (table: string, name: string) => request('DELETE', at('tables', table, 'rules', name)),

    automations: (table: string) => request<{ automations: Automation[]; people: string[] }>('GET', at('tables', table, 'automations')),
    checkAutomation: (table: string, config: AutomationConfig, signal?: AbortSignal) => request<AutomationCheck>('POST', at('tables', table, 'automations', 'check'), config, signal),
    saveAutomation: (table: string, id: string | null, body: { name: string; config: AutomationConfig; url?: string }) =>
      request<{ id: string }>(id === null ? 'POST' : 'PUT', id === null ? at('tables', table, 'automations') : at('automations', id), body),
    turnAutomation: (id: string, active: boolean) => request('PATCH', at('automations', id), { active }),
    deleteAutomation: (id: string) => request('DELETE', at('automations', id)),
    hook: (id: string) => request<{ hook: HookInfo | null }>('GET', at('automations', id, 'hook')).then((r) => r.hook),
    testHook: (id: string) => request('POST', at('automations', id, 'test')),
    dropHook: (id: string) => request('POST', at('automations', id, 'drop')),
    unsent: () => request<Unsent[]>('GET', at('unsent')),
    retryHook: (id: string) => request('POST', at('automations', id, 'retry')),
    notices: () => request<{ notices: Notice[]; plans: PlanNotice[] }>('GET', at('notices')),
    sawNotices: (ids: string[], plans: string[] = []) => request('POST', at('notices', 'seen'), { ids, plans }),

    query: (table: string, q: Query, signal?: AbortSignal) =>
      request<RowPage>('POST', at('tables', table, 'query'), { ...q, clock: clock() }, signal),
    insert: (table: string, values: Values, number?: Numbering, form?: string) => changed(request<Row & { proposed?: number }>('POST', at('tables', table, 'rows'), { values, number, form })),
    mergeRows: (table: string, data: { keep: string; remove: string[]; values: Record<string, CellValue>; seen: Record<string, Values> }) => changed(request<ChangeResult>('POST', at('tables', table, 'merge'), data)),
    attached: (table: string, ids: string[]) => request<Attached[]>('POST', at('tables', table, 'attached', 'read'), { ids }),
    linkCounts: (table: string, ids: string[]) => request<LinkCounts>('POST', at('tables', table, 'links'), { ids }),
    change: (table: string, change: Change) => changed(request<ChangeResult>('POST', at('tables', table, 'changes'), change)),
    paste: (table: string, fields: string[], ids: string[], rows: string[][]) =>
      changed(request<PasteResult>('POST', at('tables', table, 'paste'), { fields, ids, rows, timeZone: clock().timeZone })),
    /** 沒有權限、但和要建的很像的表；find 是搜尋時打的一個詞。 */
    unseen: (name: string, fields: string[], find: boolean, signal: AbortSignal) => request<{ unseen: Unseen[] }>('POST', at('similar'), { name, fields, ...(find && { find }) }, signal).then((r) => r.unseen),
    match: (rows: string[][], headed: boolean | undefined, signal: AbortSignal) => request<MatchResult>('POST', at('match'), { rows, headed }, signal),
    compare: (table: string, fields: string[], rows: string[][], key: string[] | undefined, signal: AbortSignal) =>
      request<CompareResult>('POST', at('tables', table, 'compare'), { fields, rows, key, timeZone: clock().timeZone }, signal),
    merge: (table: string, data: { fields: string[]; ids: string[]; expect: Values[]; rows: string[][]; addNames: boolean }) =>
      changed(request<PasteResult>('POST', at('tables', table, 'paste'), { ...data, timeZone: clock().timeZone })),
    trash: (table: string) => request<DeletedRow[]>('GET', at('tables', table, 'trash')),
    exportCsv: (table: string, { match, filters, sorts, group, subgroup }: ViewConfig, search: string, fields: string[], within?: Filter[]) =>
      request<Blob>('POST', at('tables', table, 'export'), { within, match, filters, sorts, group, subgroup, search, fields, ...clock() }),
    importRows: (table: string, data: ImportData) => changed(request<ImportResult>('POST', at('tables', table, 'import'), data)),
    importTable: (data: ImportData & { name: string; kinds: EditableKind[]; units?: Record<string, string>; hiddenFrom?: string[]; draft?: boolean }) => request<ImportResult>('POST', at('import'), data),
    moveBooks: (data: BooksRequest & { check: boolean; acceptLoss?: number; timeZone: string; hiddenFrom: string[]; draft?: boolean }) => { const sent = request<BooksDone>('POST', at('books'), data); return data.check ? sent : changed(sent) },
    /** db 是要搬去的那一個。 */
    relocate: (data: RelocateRequest) => { const sent = request<RelocateDone>('POST', at('moves'), data); return data.check ? sent : changed(sent) },
    undoBooks: (tables: BooksDone['tables']) => changed(request<object>('POST', at('books', 'undo'), { tables })),
    familyList: (table: string, search: string, signal?: AbortSignal) => request<FamilyList>('GET', `${at('tables', table, 'family')}?search=${encodeURIComponent(search)}`, undefined, signal),
    familyRows: (table: string, id: string, signal?: AbortSignal) => request<FamilyRows>('GET', at('tables', table, 'rows', id, 'family'), undefined, signal),
    backlinks: (table: string, id: string) => request<Backlink[]>('GET', at('tables', table, 'rows', id, 'backlinks')),
    past: (table: string, q: PastQuery) => request<PastTable>('POST', at('tables', table, 'past'), q),
    recentEdits: (table: string) => request<TableHistory>('GET', at('tables', table, 'history')),
    revertImport: (table: string, id: string) => changed(request<ImportReverted>('POST', at('tables', table, 'history', 'revert'), { id })),
    rowHistory: (table: string, id: string) => request<HistoryEntry[]>('GET', at('tables', table, 'rows', id, 'history')),
    find: (text: string, near: boolean, signal?: AbortSignal) => request<FindResult>('POST', at('find'), { text, near }, signal),
    across: (table: string, q: { across: AcrossConfig; search: string; inside?: { key: string | null }; limit: number; offset: number }, signal?: AbortSignal) => request<AcrossPage>('POST', at('tables', table, 'across'), { ...q, clock: clock() }, signal),
    acrossGroups: (table: string, q: { across: AcrossConfig; search: string; offset: number }, signal?: AbortSignal) => request<AcrossGroups>('POST', at('tables', table, 'across', 'groups'), { ...q, clock: clock() }, signal),
    exportAcross: (table: string, across: AcrossConfig, search: string) => request<Blob>('POST', at('tables', table, 'across', 'export'), { across, search, clock: clock() }),
    narrow: (table: string, query: Pick<Query, 'match' | 'filters' | 'search'>, signal?: AbortSignal) => request<Narrowing[]>('POST', at('tables', table, 'narrow'), { ...query, clock: clock() }, signal),
    ask: (question: string, table?: string, plan?: AskPlan, limit?: number) => request<Answer>('POST', at('ask'), { question, table, plan, limit, clock: clock() }),
    hear: (data: string, hint: string) => request<{ text: string }>('POST', at('voice'), { data, hint }),
    readers: () => request<ReadersPage>('GET', at('readers')),
    questions: () => request<SavedQuestion[]>('GET', at('questions')),
    keepQuestion: (q: SavedQuestion, on: boolean) => request<object>('PUT', at('questions'), { ...q, on }),
    reminders: () => request<Reminder[]>('POST', at('reminders'), clock()),
    choices: (table: string, search: string, signal?: AbortSignal) =>
      request<{ id: string; label: string | null; code?: string }[]>('GET', `${at('tables', table, 'choices')}?search=${encodeURIComponent(search)}`, undefined, signal),

    createView: (table: string, kind: ViewKind, name: string, config: ViewConfig, mine = false, /** 放回剛刪掉的那一個，連結才接得回去。 */ was?: string) => request<View>('POST', at('tables', table, 'views'), { kind, name, config, ...(mine && { mine }), ...(was && { was }) }),
    checkers: (table: string) => request<{ people: string[] }>('GET', at('tables', table, 'check', 'people')).then((r) => r.people),
    saveSign: (table: string, sign: SignInput & { clock: Clock }) => request<object>('PUT', at('tables', table, 'sign'), sign),
    removeSign: (table: string) => request<object>('DELETE', at('tables', table, 'sign')),
    saveCheck: (table: string, check: TableCheck) => request<object>('PUT', at('tables', table, 'check'), check),
    confirmCheck: (table: string) => request<object>('POST', at('tables', table, 'check')),
    care: (table: string) => request<Care>('GET', at('tables', table, 'care')),
    programNews: () => request<ProgramNews>('GET', at('programs', 'news')),
    apart: (table: string) => changed(request('POST', at('tables', table, 'apart'))),
    quiet: () => request<Quiet[]>('GET', at('quiet')),
    guide: (table: string) => request<Guide>('POST', at('tables', table, 'guide'), clock()),
    handed: () => request<Handed[]>('GET', at('handed')),
    sawHanded: (table: string) => request<object>('POST', at('tables', table, 'handed')),
    leaving: () => request<Leaving[]>('GET', at('leaving')),
    heirs: (table: string) => request<Leaving>('GET', at('tables', table, 'heirs')),
    assign: (items: { table: string; to: string }[]) => changed(request<object>('PUT', at('leaving'), { items })),
    /** AI 送來、等本人確認的修改。 */
    aiChanges: (after?: string) => request<AiNews>('GET', `${at('ai-changes')}${after ? `?after=${after}` : ''}`),
    aiChange: (id: string) => request<KeyPreview>('GET', at('ai-changes', id)),
    acceptAiChange: (id: string, skip: number[], edit: { row: number; values: Record<string, CellValue> }[]) => changed(request<{ done: number; skipped: number; undo: Change }>('POST', at('ai-changes', id, 'accept'), { skip, edit })),
    retargetAiChange: (id: string, row: number, to: string) => request('POST', at('ai-changes', id, 'retarget'), { row, to }),
    refuseAiChange: (id: string) => changed(request('POST', at('ai-changes', id, 'refuse'))),
    suspects: (table: string) => request<Suspect[]>('POST', at('tables', table, 'suspects')),
    reports: () => request<Report[]>('GET', at('reports')),
    report: (table: string, row: string, note: string, changes: Proposal[]) => changed(request<object>('POST', at('tables', table, 'reports'), { row, note, changes })),
    settleReport: (id: string, how: Settled = 'done', reply = '') => changed(request<object>('POST', at('reports', id, 'done'), { how, reply })),
    /** 照他寫的改完又復原：這一件也回到還沒處理。 */
    reopenReport: (id: string) => changed(request<object>('POST', at('reports', id, 'done'), { undo: true })),
    /** 同事透過 AI 查不到的。 */
    missing: () => request<Missing[]>('GET', at('missing')),
    addMissing: (table: string | null, note: string) => changed(request<{ receipt: string }>('POST', at('missing'), { table, note })),
    arrivedMissing: (receipts: string[]) => request<Arrived[]>('POST', at('missing', 'arrived'), { receipts }),
    settleMissing: (id: string, undo = false) => changed(request<object>('POST', at('missing', id, 'done'), { undo })),
    sawReports: (ids: string[]) => changed(request<object>('POST', at('reports', 'seen'), { ids })),
    comments: (table: string, row: string) => request<RowComment[]>('GET', at('tables', table, 'rows', row, 'comments')),
    commenters: (table: string, row: string) => request<Commenter[]>('GET', at('tables', table, 'rows', row, 'readers')),
    comment: (table: string, row: string, text: string, to: CommentTo[]) => request<RowComment>('POST', at('tables', table, 'rows', row, 'comments'), { text, to }),
    editComment: (id: string, text: string, to: CommentTo[]) => request<RowComment>('PATCH', at('comments', id), { text, to }),
    removeComment: (id: string) => request<object>('DELETE', at('comments', id)),
    /** 同事在留言裡提到我、還沒看過的。 */
    mentions: () => request<Mention[]>('GET', at('mentions')),
    seenMentions: (ids: string[]) => changed(request<object>('POST', at('mentions', 'seen'), { ids })),
    gate: (table: string) => request<GateSetup>('GET', at('tables', table, 'gate')),
    saveGate: (table: string, gate: GateConfig) => changed(request<object>('PUT', at('tables', table, 'gate'), gate)),
    proposals: () => request<{ list: Awaiting[]; more: boolean }>('GET', at('proposals')),
    withdrawProposal: (id: string) => changed(request<object>('DELETE', at('proposals', id))),
    decide: (items: { id: string; version: string; seen?: Values }[], ok: boolean, reason?: string) => changed(request<Decided>('POST', at('proposals', 'decide'), { items, ok, reason })),
    pins: () => request<Pin[]>('GET', at('pins')),
    pin: (pin: Pin, on: boolean) => request<object>('PUT', at('pins'), { ...pin, on }),
    shelf: (only?: 'pins') => request<{ pins: ShelfItem[]; recent: ShelfItem[] }>('GET', at('shelf') + (only ? `?only=${only}` : '')),
    sawRow: (pin: Pin) => request<object>('POST', at('recent'), pin),
    groupTables: (tables: string[], group: string | null) => request<object>('PUT', at('groups'), { tables, group }),
    /** 沒人用的表要不要留。 */
    decideIdle: (table: string, to: IdleAction) => request<object>('PUT', at('tables', table, 'idle'), { to }),
    pinTable: (table: string, on: boolean) => request<object>('PUT', at('tables', table, 'pin'), { on }),
    fold: (groups: string[]) => request<object>('PUT', at('folded'), { groups }),
    sawView: (table: string, view: string | null) => request<object>('PUT', at('tables', table, 'last'), { view }),
    /** 我訂閱的，以及訂閱的東西從上次看過之後別人改了什麼。 */
    watches: () => request<WatchList>('GET', at('watches')),
    watch: (table: string, row: string | null, mail?: WatchMail) => request<object>('PUT', at('watches'), { table, row, mail, timeZone: clock().timeZone }),
    unwatch: (id: string) => request<object>('DELETE', at('watches', id)),
    watched: () => request<WatchNews[]>('GET', at('watched')),
    sawWatched: (items: { id: string; at: string }[]) => request<object>('POST', at('watched', 'seen'), { items }),
    /** 我的 AI 對可疑的資料提的建議，每張表一組。 */
    suggestions: () => request<Record<string, Suggestion[]>>('GET', at('suggestions')),
    settle: (table: string, keys: string[], undo = false) => request<object>('POST', at('tables', table, 'settle'), { keys, undo }),
    /** 一整個星期的變化；ago 是再往前幾週，unseen 是只有還沒看過才整理。 */
    week: (ago = 0, unseen = false) => request<Week>('POST', at('weekly'), { clock: clock(), ago, ...(unseen && { unseen }) }),
    sawWeek: () => request<object>('POST', at('weekly', 'seen'), clock()),
    news: () => request<News>('GET', at('news')),
    sawNews: (until: string) => request<object>('POST', at('news', 'seen'), { at: until }),
    myAsks: () => request<AskedOf[]>('GET', at('asks')),
    startAsk: (table: string, ask: { field: string; message: string }) => request<object>('PUT', at('tables', table, 'ask'), ask),
    /** 給欄位時，看會請到哪些人。 */
    askProgress: (table: string, field?: string) => request<AskProgress>('GET', at('tables', table, 'ask') + (field === undefined ? '' : `?field=${encodeURIComponent(field)}`)),
    stopAsk: (table: string) => request<object>('DELETE', at('tables', table, 'ask')),
    answerAsk: (table: string, answer: { row: string; ok: boolean; note: string; changes?: Proposal[] }) => changed(request<object>('POST', at('tables', table, 'ask', 'answers'), answer)),
    settleAsk: (table: string, row: string) => request<object>('POST', at('tables', table, 'ask', 'settle'), { row }),
    delivery: (what: string) => request<DeliveryInfo>('GET', at('deliveries', what)),
    previewDelivery: (what: string, plan: Pick<DeliveryPlan, 'span' | 'detail' | 'channel'>) => request<{ preview: TeamsPreview | null }>('POST', at('deliveries', what, 'preview'), { ...plan, timeZone: clock().timeZone }),
    saveDelivery: (what: string, plan: DeliveryPlan) => request<object>('PUT', at('deliveries', what), { ...plan, timeZone: clock().timeZone }),
    removeDelivery: (what: string) => request<object>('DELETE', at('deliveries', what)),
    addChannel: (name: string, url: string) => request<Channel>('POST', at('channels'), { name, url }),
    renameChannel: (id: string, name: string) => request<object>('PATCH', at('channels', id), { name }),
    removeChannel: (id: string) => request<object>('DELETE', at('channels', id)),
    teams: (view: string) => request<{ notice: TeamsNotice | null; preview: TeamsPreview }>('GET', at('views', view, 'teams')),
    saveTeams: (view: string, notice: { url?: string; hour: number }) => request<object>('PUT', at('views', view, 'teams'), { ...notice, timeZone: clock().timeZone }),
    removeTeams: (view: string) => request<object>('DELETE', at('views', view, 'teams')),
    updateView: (id: string, patch: { name?: string; config?: ViewConfig; mine?: false }) => request<View>('PATCH', at('views', id), patch),
    saveLayout: (table: string, layout: Arrangement) => request('PUT', at('tables', table, 'layout'), layout),
    answer: (table: string, code: string) => request<AnswerShown>('POST', at('tables', table, 'answer'), { code }),
    wide: (table: string, q: Condition & { within?: Filter[]; search: string; wide: WideConfig; sheet?: string | null; at?: string; limit: number; offset: number }, signal?: AbortSignal) => request<WidePage>('POST', at('tables', table, 'wide'), { ...q, clock: clock() }, signal),
    changeWide: (table: string, change: { wide: WideConfig; sheet?: string | null; fixed?: { field: string; value: string }[]; edits: WideEdit[] }) => changed(request<WideResult>('POST', at('tables', table, 'wide', 'changes'), { ...change, clock: clock() })),
    chart: (table: string, { match, filters, within }: Condition & { within?: Filter[] }, search: string, by: string, chart: Omit<ChartConfig, 'shape'>, signal?: AbortSignal) =>
      request<ChartData>('POST', at('tables', table, 'chart'), { match, filters, within, search, by, chart, clock: clock() }, signal),
    saveLook: (table: string, field: string, look: Look) => request('PUT', at('tables', table, 'fields', field, 'look'), look),
    saveMarks: (table: string, marks: Mark[]) => request('PUT', at('tables', table, 'marks'), { marks }),
    saveSets: (table: string, sets: FieldSet[]) => request('PUT', at('tables', table, 'sets'), { sets }),
    deleteView: (id: string) => request('DELETE', at('views', id)),
  }
}

export type DatabaseApi = ReturnType<typeof databaseApi>
export const ApiContext = createContext<DatabaseApi | null>(null)
export const useApi = () => useContext(ApiContext)!
