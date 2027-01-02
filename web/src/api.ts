import { COVERED_HEADER, type CoveredNotice } from '../../shared/access/grades.ts'
import type { AskKind, LinkAsk } from '../../shared/ai/integration.ts'
import type { SkillText } from '../../shared/ai/skills.ts'
import type { MeasureApi } from '../../shared/measure/api.ts'
import type { Recipe, Scope } from '../../shared/measure/recipe.ts'
import type { Asks, Call, Gives, In, Sends } from '../../shared/api.ts'
import type { Person } from '../../shared/account/people.ts'
import type { RelocateRequest } from '../../shared/table/relocate.ts'
import type { Chapter, TourAt } from '../../shared/learn/tour.ts'
import type { FeedbackKind, Verdict } from '../../shared/platform/feedback.ts'
import type { Spots } from '../../shared/learn/room.ts'
import type { Reason, Worn } from '../../shared/learn/sprout.ts'
import type { MadeField } from '../../shared/table/project.ts'
import type { RegroupInput, ReviewAnswer, RosterInput } from '../../shared/account/org.ts'
import type { AcrossConfig } from '../../shared/view/across.ts'
import { createContext, useContext } from 'react'
import type { NewPlan } from '../../shared/table/impact.ts'
import type { Settled, IdleAction, WideConfig, WideEdit, Automated, AutomationConfig, DeliveryPlan, GateConfig, SplitBack, Access, AskPlan, AppAccount, Arrangement, CellValue, Change, ChartConfig, ChartPick, Clock, Condition, EditableKind, Filter, Formula, GroupPath, KeySettings, ProgramSettings, Look, FieldSet, Mark, NewRule, Rollup, Proposal, Pin, RowLimit, SameAs, Split, Spread, SslMode, TableCheck, ViewConfig, ViewKind, LinkBack, Numbering, PastQuery, Table, Here, CommentTo, SavedQuestion, WatchMail } from '../../shared/types.ts'

import type { BooksDone, BooksRequest } from '../../shared/import/moving.ts'
import type { Brand, Display } from '../../shared/account/theme.ts'
import type { AboutInput, DbState, OrderInput, Policy } from '../../shared/database/registry.ts'
import type { Again } from '../../shared/learn/templates.ts'
import { sessionHeader, startSession } from './platform/hosted.ts'
import { doingHeader } from './platform/usage.ts'
import { Unreachable } from './row/unsaved.ts'
import { isOld } from './platform/version.ts'
import type { SignInput } from '../../shared/row/sign.ts'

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
const QUIET = /\/(query|chart|fresh|across|groups|narrow|reminders|read|preview|suggest|find|ask|work|weekly|seen|last|recent|folded|links|match|compare|suspects|past|check|practice|diagram|news)$/
const act = (method: string, path: string) => { if (method !== 'GET' && path.startsWith('/databases/') && !QUIET.test(path)) dispatchEvent(new Event(ACTED)) }
/** 存好的條件跟著改了名稱，要重新讀取。 */
export const FOLLOWED = 'tabloom:followed'
/** 剛才的修改自動做了什麼，內容在 detail。 */
export const AUTOMATED = 'tabloom:automated'
/** 新增的欄位看起來敏感，先對分享到的群組收起來了；正在看的畫面要告訴加欄位的人。 */
export const COVERED = 'tabloom:covered'
export type CoveredDetail = CoveredNotice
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

interface Options<K extends Call> { query?: Asks<K>; signal?: AbortSignal; /** 關掉分頁時也要送到。 */ keepalive?: boolean }
/** 網址、要送什麼與回傳什麼都照 shared/api.ts；網址裡的 :table 由 params 填進去。 */
async function request<K extends Call>(call: K, ...[params, body, { query, signal, keepalive = false } = {}]:
  undefined extends Sends<K> ? [params?: In<K>, body?: Sends<K> | object, options?: Options<K>] : [params: In<K>, body: Sends<K>, options?: Options<K>]): Promise<Gives<K>> {
  const [method, pattern] = call.split(' ') as [string, string], given = Object.entries(query ?? {}).filter(([, v]) => v !== undefined).flatMap(([k, v]) => [v].flat().map((x) => [k, String(x)]))
  const path = pattern.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent((params as Record<string, string>)[name]!)) + (given.length ? `?${new URLSearchParams(given)}` : '')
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
  if (res.ok && res.headers.get('content-type')?.match(/^(text\/csv|application\/(gzip|octet-stream))/)) { const blob = await res.blob(); act(method, path); return blob as Gives<K> }
  const covered = res.ok && res.headers.get(COVERED_HEADER)
  if (covered) try { dispatchEvent(new CustomEvent<CoveredDetail>(COVERED, { detail: JSON.parse(decodeURIComponent(covered)) })) } catch { /* 讀不懂就不說，不影響這次的結果。 */ }
  const data = await res.json().catch(() => undefined)
  if (res.status === 401 && path !== '/login') dispatchEvent(new Event(SIGNED_OUT))
  if (res.status === 404 && /^\/databases\/\d+\/(fresh|tables)(\?|$)/.test(path)) dispatchEvent(new Event(REMOVED))
  // 讀到一半被取消或斷線時沒有內容，不能當成成功，不然畫面會拿空的結果去畫。
  signal?.throwIfAborted()
  // 開著舊的一頁，送出新版看不懂的內容；原本的說明是給寫程式的人看的。
  if ((res.status === 400 && /^請求格式不正確/.test(data?.error ?? '') || res.status === 404 && /^(Not Found|找不到這個網址)/.test(data?.error ?? '')) && await isOld()) throw new Error('tabloom 剛換了新版，這一頁還是舊的，所以沒有做成。請按「更新」或重新整理，再試一次。')
  // 前面的代理伺服器回的錯誤沒有說明，代表 tabloom 沒有收到。
  if (!res.ok || data === undefined) throw data?.error ? new Error(data.error + (res.status >= 500 && data.requestId ? `（代碼 ${data.code}，編號 ${data.requestId}）` : '')) : new Unreachable()
  act(method, path)
  return data as Gives<K>
}

/** 「幾天內」要用使用者的今天來算，不是伺服器的。 */
export function clock(): Clock {
  const d = new Date(), pad = (n: number) => String(n).padStart(2, '0')
  return { today: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
}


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
interface ImportData { fields: string[]; rows: string[][]; match?: string; addNames?: boolean; seen?: Record<number, string>; check: boolean; acceptLoss: number; timeZone: string; /** 記在修改紀錄裡的檔名。 */ file?: string; /** 留下的那份原檔。 */ original?: string }
export type Query = Omit<ViewConfig, 'hidden' | 'by' | 'form' | 'widths' | 'order' | 'remind' | 'chart' | 'looks' | 'marks'> & { search: string; within?: Filter[]; picks?: ChartPick[]; toggled?: GroupPath[]; limit: number; offset: number }
type Values = Record<string, CellValue>

export interface NewConnection {
  host: string; port: number; database: string; schema: string; ssl: SslMode; username: string; password: string
}
export interface NewDatabase extends NewConnection { name: string; /** 同時分享給「全公司」，只能看。 */ everyone?: boolean }

/** 帳號與資料庫連線。 */
export const account = {
  me: () => request('GET /me'),
  saveDisplay: (display: Display) => request('PUT /me/display', {}, display),
  /** 看完或跳過新手導覽，以後不再自動出現。 */
  toured: (chapter: Chapter | null, at: TourAt | null) => request('PUT /me/toured', {}, { chapter, at }),
  saveBrand: (brand: Brand) => request('PUT /brand', {}, brand),
  login: (email: string, password: string) => request('POST /login', {}, { email, password }).then((r) => r.me),
  /** 測試區重建示範資料之前，會清掉什麼。 */
  playground: () => request('GET /playground'),
  resetPlayground: (tables: string[]) => request('POST /playground/reset', {}, { tables }),
  /** 整個資料庫的備份；只有平台的負責人能用。 */
  backup: () => request('GET /backup'),
  /** 還原後 tabloom 會重新啟動，等新的好了才算完成，否則重新整理會看到平台的錯誤頁。 */
  restore: async (file: Blob) => {
    await request('PUT /backup', {}, file)
    for (let n = 0; n < 60 && !(await fetch('health', { cache: 'no-store' }).then((r) => r.ok, () => false)); n++) await new Promise((done) => setTimeout(done, 1000))
  },
  /** 放在平台時，用打開時拿到的票登入。 */
  launch: (ticket: string) => request('POST /auth/launch', {}, { ticket }).then((r) => { startSession(r.token); return r.me }),
  /** 用公司帳號登入時，回傳接著要前往的登出網址。 */
  logout: () => request('POST /logout', {}, {}).then((r) => r.next),
  inviteEmail: (token: string) => request('POST /invite/check', {}, { token }).then((r) => r.email),
  acceptInvite: (token: string, password: string) =>
    request('POST /invite/accept', {}, { token, password }).then((r) => r.me),

  searchPeople: (q: string) => request('POST /people/search', {}, { q: q.slice(0, 200) }),
  findPeople: (items: string[]) => request('POST /people/find', {}, { items }),
  namesOf: (emails: string[]) => request('POST /people/names', {}, { emails }),
  peopleBook: () => request('GET /people/book'),
  fillBook: (people: Person[]) => request('POST /people/book', {}, { people }),
  clearBook: () => request('DELETE /people/book'),

  users: () => request('GET /users'),
  invite: (email: string, admin: boolean) => request('POST /users/invite', {}, { email, admin }),
  setActive: (id: string, active: boolean) => request('PATCH /users/:id', { id }, { active }),
  setAdmin: (id: string, admin: boolean) => request('PATCH /users/:id', { id }, { admin }),

  usage: () => request('GET /usage'),
  host: () => request('GET /host'),
  sendFeedback: (said: { text: string; screen: string; named: boolean; shots: string[]; steps?: string[]; pool: boolean; wish?: boolean; open: boolean }) => request('POST /feedback', {}, said),
  wishes: () => request('GET /feedback/pool'),
  /** 自己提過的意見；waiting 是還沒看的有幾則，管理員才有。 */
  feedback: () => request('GET /feedback'),
  sawReplies: () => request('POST /feedback/seen', {}, {}),
  feedbackShot: (id: string, n: number) => request('GET /feedback/:id/shots/:n', { id, n: String(n) }).then((r) => r.data),
  inbox: () => request('GET /feedback/inbox'),
  answerFeedback: (ids: string[], state: Verdict, reply: string, after?: string, title = '') => request('POST /feedback/answer', {}, { ids, state, reply, ...(title.trim() && { title }), ...(after !== undefined && { after }) }),
  sortFeedback: (ids: string[], kind: FeedbackKind | null) => request('POST /feedback/sort', {}, { ids, kind: kind ?? '' }),
  setSorter: (on: boolean) => request('POST /feedback/sorter', {}, { on }),
  renameTodo: (id: string, title: string) => request('POST /feedback/todos/:id/title', { id }, { title }),
  ideas: () => request('GET /feedback/ideas'),
  wantIdea: (id: string, on: boolean) => request('POST /feedback/ideas/:id/want', { id }, { on }),
  showIdea: (id: string, on: boolean) => request('POST /feedback/ideas/:id/shown', { id }, { on }),
  openFeedback: (id: string, on: boolean) => request('POST /feedback/:id/open', { id }, { on }),
  takeApart: (ids: string[]) => request('POST /feedback/apart', {}, { ids }),
  settleFeedback: (id: string, solved: boolean, more: string) => request('POST /feedback/:id/solved', { id }, { solved, more }),
  addFeedbackKey: (name: string) => request('POST /feedback/keys', {}, { name }).then((r) => r.token),
  dropFeedbackKey: (id: string) => request('DELETE /feedback/keys/:id', { id }),

  sprout: () => request('GET /sprout'),
  buySkin: (skin: string) => request('POST /sprout/skins', {}, { skin }),
  wearSkins: (worn: Worn) => request('PUT /sprout/worn', {}, worn),
  sproutThanks: () => request('GET /sprout/thanks'),
  thank: (to: string, why: Reason) => request('POST /sprout/thanks', {}, { to, why }),
  sproutMonths: () => request('GET /sprout/months'),
  buyFurniture: (item: string) => request('POST /sprout/furniture', {}, { item }),
  placeRoom: (room: Spots) => request('PUT /sprout/room', {}, room),
  hideSprout: (off: boolean) => request('PUT /sprout/off', {}, { off }),

  registry: () => request('GET /registry'),
  checkRegistry: () => request('POST /registry/check'),
  setPolicy: (days: Policy) => request('PUT /registry/policy', {}, days),
  recordDrill: (note: string) => request('POST /registry/drill', {}, { note }),

  myOrders: () => request('GET /orders/mine'),
  order: (order: OrderInput) => request('POST /orders', {}, order),
  dropOrder: (id: string) => request('DELETE /orders/:id', { id }),
  orders: () => request('GET /orders'),
  approveOrder: (id: string, connection?: NewConnection) => request('POST /orders/:id/approve', { id }, { ...(connection && { connection }) }),
  refuseOrder: (id: string, reply: string) => request('POST /orders/:id/refuse', { id }, { reply }),

  /** 自己負責的資料庫有哪些要決定。 */
  questions: () => request('GET /questions'),
  duties: (id: string) => request('GET /users/:id/duties', { id }),
  about: (id: string) => request('GET /databases/:db/about', { db: id }),
  saveAbout: (id: string, about: AboutInput) => request('PUT /databases/:db/about', { db: id }, about),
  keepDatabase: (id: string) => request('POST /databases/:db/kept', { db: id }),
  /** 回傳改不了權限的帳號。objections 是決定時看到幾個人還要用。 */
  setState: (id: string, state: DbState, note: string, objections: number) => request('PUT /databases/:db/state', { db: id }, { state, note, objections }).then((r) => r.left),
  object: (id: string, note: string) => request('PUT /databases/:db/objection', { db: id }, { note }),
  dataOf: (id: string) => request('GET /databases/:db/data', { db: id }).then((r) => r.tables),
  destroyData: (id: string, name: string, tables: string[]) => request('DELETE /databases/:db/data', { db: id }, { name: name.trim(), tables }).then((r) => r.leftover),

  databases: () => request('GET /databases'),
  openForm: (db: string, view: string) => request('GET /databases/:db/forms/:id', { db, id: view }),
  handOver: (db: string, user: string) => request('PUT /databases/:db/owner', { db }, { user }),
  takeOver: (db: string) => request('POST /databases/:db/owner/take', { db }),
  sendForm: (db: string, view: string, values: Record<string, CellValue>) => request('POST /databases/:db/forms/:id', { db, id: view }, { values }),
  setAnyone: (db: string, view: string, anyone: boolean) => request('PUT /databases/:db/views/:id/anyone', { db, id: view }, { anyone }),
  addDatabase: (d: NewDatabase) => request('POST /databases', {}, d),
  renameDatabase: (id: string, name: string) => request('PATCH /databases/:db', { db: id }, { name }),
  removeDatabase: (id: string) => request('DELETE /databases/:db', { db: id }).then((r) => r.leftover),
  setCredentials: (id: string, username: string, password: string) =>
    request('PUT /databases/:db/credentials', { db: id }, { username, password }),
  members: (id: string) => request('GET /databases/:db/members', { db: id }),
  addMember: (id: string, email: string, access: Access | null, hidden: string[] = [], until?: string) =>
    request('POST /databases/:db/members', { db: id }, { email, ...(access && { access, hidden }), ...(until && { until }) }),
  /** until 是 null 時不再有期限；沒有寫就照原本的。 */
  setAccess: (id: string, user: string, access: Access, until?: string | null) => request('PATCH /databases/:db/members/:user', { db: id, user }, { access, ...(until !== undefined && { until }) }),
  followGroup: (id: string, user: string) => request('POST /databases/:db/members/:user/follow', { db: id, user }, {}).then((r) => r.leftover),
  shareGroup: (id: string, group: string, access: 'view' | 'edit', hidden: string[]) => request('POST /databases/:db/groups', { db: id }, { group, access, hidden }),
  setGroupAccess: (id: string, share: string, access: 'view' | 'edit') => request('PATCH /databases/:db/groups/:id', { db: id, id: share }, { access }),
  unshareGroup: (id: string, share: string) => request('DELETE /databases/:db/groups/:id', { db: id, id: share }).then((r) => r.leftover),
  withdrawRequest: (id: string) => request('DELETE /databases/:db/requests/mine', { db: id }),
  myRequest: (id: string) => request('GET /databases/:db/requests/mine', { db: id }),
  ask: (id: string, access: 'view' | 'edit', note: string) => request('POST /databases/:db/requests', { db: id }, { access, note }),
  requests: (id: string) => request('GET /databases/:db/requests', { db: id }),
  approve: (id: string, ask: string, access: 'view' | 'edit', hidden: string[], open: string[], until?: string) => request('POST /databases/:db/requests/:id/approve', { db: id, id: ask }, { access, hidden, open, ...(until && { until }) }),
  refuse: (id: string, ask: string, reply: string) => request('POST /databases/:db/requests/:id/refuse', { db: id, id: ask }, { reply }),

  /** 組織異動與權限檢查。 */
  orgNews: () => request('GET /org'),
  acceptChange: (claim: string, change: 'lose' | 'gain') => request('POST /org/accept', {}, { claim, change }),
  followClaim: (group: string, claim: string) => request('POST /org/follow', {}, { group, claim }),
  previewRoster: (input: RosterInput) => request('POST /org/roster/preview', {}, input),
  applyRoster: (input: RosterInput & { seen: string; sure: boolean }) => request('POST /org/roster', {}, input),
  startRegroup: (from: string[]) => request('POST /org/regroup/start', {}, { from }),
  previewRegroup: (input: RegroupInput) => request('POST /org/regroup/preview', {}, input),
  applyRegroup: (input: RegroupInput & { seen: string }) => request('POST /org/regroup', {}, input),
  whom: () => request('GET /access/whom'),
  restored: () => request('GET /restored'),
  decideRestored: (answer: { give: string[]; leave: string[]; seen?: boolean }) => request('POST /restored', {}, answer),
  accessTodo: () => request('GET /access/todo'),
  review: (id: string) => request('GET /databases/:db/review', { db: id }),
  answerReview: (id: string, answer: ReviewAnswer) => request('POST /databases/:db/review', { db: id }, answer).then((r) => r.leftover),
  /** 沒有寫資料庫時是全部的。 */
  accessEvents: (id: string | undefined, person: string, before?: string) =>
    (id ? request('GET /databases/:db/access-events', { db: id }, undefined, { query: { person: person || undefined, before: before || undefined } }) : request('GET /org/events', {}, undefined, { query: { person: person || undefined, before: before || undefined } })),

  groups: () => request('GET /groups'),
  gradePolicy: () => request('GET /grade-policy'),
  setGradePolicy: (policy: Sends<'PUT /grade-policy'>) => request('PUT /grade-policy', {}, policy),
  addGroup: (name: string, claim?: string, code?: string) => request('POST /groups', {}, { name, ...(claim && { claim }), ...(code && { code }) }),
  /** 貼上「代號、名稱」。 */
  fillGroups: (rows: { code: string; name: string }[]) => request('POST /groups/codes', {}, { rows }),
  peekGroup: (id: string) => request('GET /groups/:id/peek', { id }),
  renameGroup: (id: string, name: string, code: string) => request('PATCH /groups/:id', { id }, { name, code }),
  removeGroup: (id: string) => request('DELETE /groups/:id', { id }).then((r) => r.leftover),
  groupPeople: (id: string) => request('GET /groups/:id/people', { id }),
  addToGroup: (id: string, emails: string[]) => request('POST /groups/:id/people', { id }, { emails }),
  removeFromGroup: (id: string, user: string) => request('DELETE /groups/:id/people/:user', { id, user }),
  /** 這張表每個人看得到多少；表的負責人也查得到。 */
  tablePeople: (id: string, table: string) => request('GET /databases/:db/tables/:table/people', { db: id, table }),
  previewLimit: (id: string, user: string, table: string, limit: RowLimit) =>
    request('POST /databases/:db/members/:user/limits/:table/preview', { db: id, user, table }, limit),
  setLimit: (id: string, user: string, table: string, limit: RowLimit) => request('PUT /databases/:db/members/:user/limits/:table', { db: id, user, table }, limit),
  accounts: (id: string) => request('GET /databases/:db/accounts', { db: id }),
  addAccount: (id: string, name: string, access: AppAccount['access'], days?: number) =>
    request('POST /databases/:db/accounts', { db: id }, { name, access, ...(days && { days }) }),
  resetAccount: (id: string, account: string) => request('POST /databases/:db/accounts/:id/password', { db: id, id: account }, {}),
  changeAccount: (id: string, account: string, name: string, access: AppAccount['access'], open: string[] = []) => request('PATCH /databases/:db/accounts/:id', { db: id, id: account }, { name, access, ...(open.length && { open }) }),
  removeAccount: (id: string, account: string) => request('DELETE /databases/:db/accounts/:id', { db: id, id: account }),
  keys: (id: string) => request('GET /databases/:db/keys', { db: id }),
  addKey: (id: string, name: string, tables: string[], limits: Record<string, RowLimit>, days?: number) => request('POST /databases/:db/keys', { db: id }, { name, tables, limits, ...(days && { days }) }),
  setKeyTables: (id: string, key: string, name: string, tables: string[], limits: Record<string, RowLimit>) => request('PUT /databases/:db/keys/:id', { db: id, id: key }, { name, tables, limits }),
  previewKeyLimit: (id: string, table: string, { match, filters }: RowLimit) => request('POST /databases/:db/keys/preview/:table', { db: id, table }, { match, filters }),
  renewKey: (id: string, key: string) => request('POST /databases/:db/keys/:id/token', { db: id, id: key }, {}),
  removeKey: (id: string, key: string) => request('DELETE /databases/:db/keys/:id', { db: id, id: key }),
  myAi: () => request('GET /me/ai'),
  setMyAi: (on: boolean, auto?: boolean) => request('PUT /me/ai', {}, { on, auto }),
  myKeys: (id: string) => request('GET /databases/:db/my-keys', { db: id }),
  addMyKey: (id: string, key: KeySettings, days: number) => changed(request('POST /databases/:db/my-keys', { db: id }, { ...key, days })),
  changeMyKey: (id: string, key: string, to: KeySettings) => request('PUT /databases/:db/my-keys/:id', { db: id, id: key }, to),
  renewMyKey: (id: string, key: string, days: number) => request('POST /databases/:db/my-keys/:id/token', { db: id, id: key }, { days }),
  removeMyKey: (id: string, key: string) => changed(request('DELETE /databases/:db/my-keys/:id', { db: id, id: key })),
  undoAiChange: (id: string, change: string, rows?: string[]) => changed(request('POST /databases/:db/ai-changes/:id/undo', { db: id, id: change }, { rows })),
  programs: (id: string) => request('GET /databases/:db/programs', { db: id }),
  addProgram: (id: string, to: ProgramSettings, days: number) => changed(request('POST /databases/:db/programs', { db: id }, { ...to, days })),
  changeProgram: (id: string, key: string, { name, tables, create, remove }: ProgramSettings) => changed(request('PUT /databases/:db/programs/:id', { db: id, id: key }, { name, tables, create, remove })),
  renewProgram: (id: string, key: string, days: number) => changed(request('POST /databases/:db/programs/:id/token', { db: id, id: key }, { days })),
  resumeProgram: (id: string, key: string, days: number) => changed(request('POST /databases/:db/programs/:id/resume', { db: id, id: key }, { days })),
  pauseProgram: (id: string, key: string) => changed(request('POST /databases/:db/programs/:id/pause', { db: id, id: key })),
  takeProgram: (id: string, key: string) => changed(request('POST /databases/:db/programs/:id/take', { db: id, id: key })),
  removeProgram: (id: string, key: string) => changed(request('DELETE /databases/:db/programs/:id', { db: id, id: key })),
  memberKeys: (id: string) => request('GET /databases/:db/member-keys', { db: id }),
  removeMemberKey: (id: string, key: string) => request('DELETE /databases/:db/member-keys/:id', { db: id, id: key }),
  removeMember: (id: string, user: string) =>
    request('DELETE /databases/:db/members/:user', { db: id, user }).then((r) => r.leftover),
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
  return {
    tables: () => request('GET /databases/:db/tables', { db }).then((c) => ({ ...c, tables: c.tables.map(withMasked) })),
    createTable: (name: string, fields: NewField[], stage: { draft?: boolean; hiddenFrom: string[] }) => request('POST /databases/:db/tables', { db }, { name, fields, ...stage }),
    /** 是草稿還是正式、換過去會影響誰。 */
    stage: (table: string) => request('GET /databases/:db/tables/:table/stage', { db, table }),
    grades: (table: string) => request('GET /databases/:db/tables/:table/grades', { db, table }),
    whySees: (table: string, who: string) => request('POST /databases/:db/tables/:table/why', { db, table }, { who }),
    decideGrades: (table: string, levels: Sends<'PUT /databases/:db/tables/:table/grades'>['levels']) => changed(request('PUT /databases/:db/tables/:table/grades', { db, table }, { levels })),
    setStage: (table: string, to: { draft: boolean; guests?: string[]; also?: string[]; agreed?: boolean }) => request('PUT /databases/:db/tables/:table/stage', { db, table }, to),
    staleDrafts: () => request('GET /databases/:db/drafts', { db }),
    waitDraft: (table: string, alone = false) => changed(request('POST /databases/:db/tables/:table/stage/wait', { db, table }, { alone })),
    useTemplate: (template: string, stage: { draft?: boolean; hiddenFrom: string[] }) => changed(request('POST /databases/:db/templates', { db }, { template, clock: clock(), ...stage })),
    practice: () => request('GET /databases/:db/practice', { db }),
    startPractice: (level: number) => request('POST /databases/:db/practice', { db }, { level, clock: clock() }),
    redoPractice: () => changed(request('PUT /databases/:db/practice', { db })),
    endPractice: () => request('DELETE /databases/:db/practice', { db }),
    /** 還剩哪些範例；keep 是改過的也留著。 */
    /** 收起現在的，照範本重新建立一份。 */
    again: (table: string, edits: number) => changed(request('POST /databases/:db/again', { db }, { table, changed: edits, clock: clock() })),
    undoAgain: (back: Again) => changed(request('POST /databases/:db/again/undo', { db }, back)),
    samples: (table: string, keep: boolean, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/samples', { db, table }, undefined, { query: { edited: keep ? 'keep' : 'remove' }, signal }).then((r) => r.samples),
    renameTable: (table: string, name: string) => request('PATCH /databases/:db/tables/:table', { db, table }, { name }),
    deleteTable: (table: string) => request('DELETE /databases/:db/tables/:table', { db, table }),
    restoreTable: (id: string) => request('POST /databases/:db/gone/:id/restore', { db, id }),
    /** 永久刪除，之後救不回來。 */
    dropTable: (id: string) => request('DELETE /databases/:db/gone/:id', { db, id }),

    /** 圖檔用 base64 傳；回傳要存進格子的代號。 */
    saveImage: (data: string, thumb?: string) => request('POST /databases/:db/images', { db }, { data, thumb }),
    saveAttachment: (data: string) => request('POST /databases/:db/files', { db }, { data }),
    attachment: (hash: string, { table, row, past, asked }: Spot) => request('GET /databases/:db/files/:hash', { db, hash }, undefined, { query: { table, row, past: past ? '1' : undefined, asked: asked || undefined } }),
    /** 自己上傳的原檔。 */
    originals: () => request('GET /databases/:db/originals', { db }),
    keepOriginal: (name: string, data: string, picture?: string) => request('POST /databases/:db/originals', { db }, { name, data, picture }),
    findOriginals: (search: string) => request('POST /databases/:db/originals/find', { db }, { search }),
    originalText: (id: string, from = 0) => request('GET /databases/:db/originals/:id', { db, id }, undefined, { query: { from: String(from) } }),
    original: (id: string) => request('GET /databases/:db/originals/:id/content', { db, id }),
    clearOriginal: (id: string) => request('POST /databases/:db/originals/:id/clear', { db, id }),
    rowOriginals: (table: string, id: string) => request('GET /databases/:db/tables/:table/rows/:id/originals', { db, table, id }),
    /** 看不到或不存在的是 null。 */
    readImages: (images: (Spot & { hash: string })[], small: boolean) => request('POST /databases/:db/images/read', { db }, { small, images }),
    saveNotes: (table: string, notes: { table?: string; fields: Record<string, string> }) => request('PUT /databases/:db/tables/:table/notes', { db, table }, notes),
    addField: (table: string, field: NewField) =>
      request('POST /databases/:db/tables/:table/fields', { db, table }, field),
    setLookups: (table: string, link: string, fields: string[]) => request('PUT /databases/:db/tables/:table/fields/:field/lookups', { db, table, field: link }, { fields }),
    saveRollup: (table: string, name: string, rollup: Rollup, was?: string) => request('PUT /databases/:db/tables/:table/rollups', { db, table }, { name, was, rollup }),
    previewFormula: (table: string, formula: Formula) => request('POST /databases/:db/tables/:table/formulas/preview', { db, table }, formula),
    saveFormula: (table: string, name: string, formula: Formula, was?: string) => request('PUT /databases/:db/tables/:table/formulas', { db, table }, { name, was, formula }),
    addMade: (table: string, body: { field: string; instruction: string; fields: MadeField[] }) => request('POST /databases/:db/tables/:table/projections', { db, table }, body),
    instructMade: (table: string, id: string, instruction: string) => request('PUT /databases/:db/tables/:table/projections/:id', { db, table, id }, { instruction }),
    madeReady: () => request('GET /databases/:db/projections/ready', { db }),
    madeAnswers: (table: string, id: string) => request('GET /databases/:db/tables/:table/projections/:id/answers', { db, table, id }),
    acceptMade: (table: string, id: string, rows: { id: string; seen: string }[]) => changed(request('POST /databases/:db/tables/:table/projections/:id/accept', { db, table, id }, { rows })),
    rejectMade: (table: string, id: string, rows: { id: string; seen: string }[]) => changed(request('POST /databases/:db/tables/:table/projections/:id/reject', { db, table, id }, { rows })),
    /** withFields 是連欄位一起拿掉；不然就變成一般的欄位，內容都留著。 */
    dropMade: (table: string, id: string, withFields = false) => request('DELETE /databases/:db/tables/:table/projections/:id', { db, table, id }, undefined, { query: { fields: withFields ? 'remove' : undefined } }),
    madeMarks: (table: string, ids: string[]) => request('POST /databases/:db/tables/:table/projections/marks', { db, table }, { ids }),
    changeField: (table: string, field: string, patch: FieldPatch) =>
      request('PATCH /databases/:db/tables/:table/fields/:field', { db, table, field }, patch),
    impact: (table: string, field: string, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/fields/:field/impact', { db, table, field }, undefined, { signal }),
    planField: (table: string, field: string, plan: NewPlan) => request('POST /databases/:db/tables/:table/fields/:field/plan', { db, table, field }, plan),
    unplanField: (table: string, field: string) => request('DELETE /databases/:db/tables/:table/fields/:field/plan', { db, table, field }),
    deleteField: (table: string, field: string) => request('DELETE /databases/:db/tables/:table/fields/:field', { db, table, field }),
    previewConversion: (table: string, field: string, to: EditableKind) =>
      request('GET /databases/:db/tables/:table/fields/:field/conversion', { db, table, field }, undefined, { query: { to } }),

    previewConnect: (table: string, field: string, to: string, many: boolean, signal?: AbortSignal) =>
      request('POST /databases/:db/tables/:table/fields/:field/connect/preview', { db, table, field }, { to, many }, { signal }),
    connect: (table: string, field: string, body: { to: string; add: boolean; acceptLoss: number; same: SameAs[]; many: boolean; seenBy?: string[] }) => request('POST /databases/:db/tables/:table/fields/:field/connect', { db, table, field }, body),
    disconnect: (table: string, field: string) => request('POST /databases/:db/tables/:table/fields/:field/disconnect', { db, table, field }),
    reconnect: (table: string, back: LinkBack) => followed(request('POST /databases/:db/tables/:table/reconnect', { db, table }, back)),
    decline: (table: string, keys: string[][]) => request('POST /databases/:db/tables/:table/advice/decline', { db, table }, { keys }),
    matches: (table: string, field: string) => request('GET /databases/:db/tables/:table/fields/:field/matches', { db, table, field }),
    hint: (field: string) => request('GET /databases/:db/hint', { db }, undefined, { query: { field } }).then((r) => r.hint),
    advice: (table: string) => request('GET /databases/:db/tables/:table/advice', { db, table }),
    fresh: (tables: string[]) => request('GET /databases/:db/fresh', { db }, undefined, { query: { table: tables } }),
    /** 看有沒有改過，順便說自己在哪一格、問同事在哪一格。 */
    together: (tables: string[], here: Here) => request('POST /databases/:db/fresh', { db }, { tables, here }),
    leave: (tab: string, turn: number) => request('POST /databases/:db/fresh', { db }, { tables: [], here: { tab, turn } }, { keepalive: true }),
    splits: () => request('GET /databases/:db/splits', { db }),
    previewSplit: (table: string, split: Split, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/split/preview', { db, table }, split, { signal }),
    split: (table: string, split: Split & { name: string; acceptLoss: number }) => request('POST /databases/:db/tables/:table/split', { db, table }, split),
    undoSplit: (table: string, back: SplitBack) => followed(request('POST /databases/:db/tables/:table/split/undo', { db, table }, back)),

    suggestSpread: (table: string, fields: string[]) => request('POST /databases/:db/tables/:table/spread/suggest', { db, table }, { fields }),
    previewSpread: (table: string, spread: Spread, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/spread/preview', { db, table }, spread, { signal }),
    spread: (table: string, { columns, dated, by, values, name }: Spread & { name: string }) => request('POST /databases/:db/tables/:table/spread', { db, table }, { columns, dated, by, values, name }),
    addCell: (table: string, cell: { detail: string; name: string; at: string; value: string }) => request('POST /databases/:db/tables/:table/cells', { db, table }, cell),
    sawTidied: (table: string) => request('POST /databases/:db/tables/:table/tidied', { db, table }),
    unspread: (table: string, detail: string) => request('POST /databases/:db/tables/:table/unspread', { db, table }, { detail }),

    checkRule: (table: string, rule: NewRule, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/rules/check', { db, table }, rule, { signal }),
    changeRule: (table: string, was: string, rule: NewRule) => request('PUT /databases/:db/tables/:table/rules/:rule', { db, table, rule: was }, rule),
    addRule: (table: string, rule: NewRule) => request('POST /databases/:db/tables/:table/rules', { db, table }, rule),
    deleteRule: (table: string, name: string) => request('DELETE /databases/:db/tables/:table/rules/:rule', { db, table, rule: name }),

    automations: (table: string) => request('GET /databases/:db/tables/:table/automations', { db, table }),
    checkAutomation: (table: string, config: AutomationConfig, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/automations/check', { db, table }, config, { signal }),
    saveAutomation: (table: string, id: string | null, body: { name: string; config: AutomationConfig; url?: string }) =>
      (id === null ? request('POST /databases/:db/tables/:table/automations', { db, table }, body) : request('PUT /databases/:db/automations/:id', { db, id }, body)),
    turnAutomation: (id: string, active: boolean) => request('PATCH /databases/:db/automations/:id', { db, id }, { active }),
    deleteAutomation: (id: string) => request('DELETE /databases/:db/automations/:id', { db, id }),
    hook: (id: string) => request('GET /databases/:db/automations/:id/hook', { db, id }).then((r) => r.hook),
    testHook: (id: string) => request('POST /databases/:db/automations/:id/test', { db, id }),
    dropHook: (id: string) => request('POST /databases/:db/automations/:id/drop', { db, id }),
    unsent: () => request('GET /databases/:db/unsent', { db }),
    retryHook: (id: string) => request('POST /databases/:db/automations/:id/retry', { db, id }),
    notices: () => request('GET /databases/:db/notices', { db }),
    sawNotices: (ids: string[], plans: string[] = []) => request('POST /databases/:db/notices/seen', { db }, { ids, plans }),

    query: (table: string, q: Query, signal?: AbortSignal) =>
      request('POST /databases/:db/tables/:table/query', { db, table }, { ...q, clock: clock() }, { signal }),
    insert: (table: string, values: Values, number?: Numbering, form?: string) => changed(request('POST /databases/:db/tables/:table/rows', { db, table }, { values, number, form })),
    mergeRows: (table: string, data: { keep: string; remove: string[]; values: Record<string, CellValue>; seen: Record<string, Values> }) => changed(request('POST /databases/:db/tables/:table/merge', { db, table }, data)),
    attached: (table: string, ids: string[]) => request('POST /databases/:db/tables/:table/attached/read', { db, table }, { ids }),
    linkCounts: (table: string, ids: string[]) => request('POST /databases/:db/tables/:table/links', { db, table }, { ids }),
    change: (table: string, change: Change) => changed(request('POST /databases/:db/tables/:table/changes', { db, table }, change)),
    paste: (table: string, fields: string[], ids: string[], rows: string[][]) =>
      changed(request('POST /databases/:db/tables/:table/paste', { db, table }, { fields, ids, rows, timeZone: clock().timeZone })),
    /** 沒有權限、但和要建的很像的表；find 是搜尋時打的一個詞。 */
    unseen: (name: string, fields: string[], find: boolean, signal: AbortSignal) => request('POST /databases/:db/similar', { db }, { name, fields, ...(find && { find }) }, { signal }).then((r) => r.unseen),
    match: (rows: string[][], headed: boolean | undefined, signal: AbortSignal) => request('POST /databases/:db/match', { db }, { rows, headed }, { signal }),
    compare: (table: string, fields: string[], rows: string[][], key: string[] | undefined, signal: AbortSignal) =>
      request('POST /databases/:db/tables/:table/compare', { db, table }, { fields, rows, key, timeZone: clock().timeZone }, { signal }),
    merge: (table: string, data: { fields: string[]; ids: string[]; expect: Values[]; rows: string[][]; addNames: boolean }) =>
      changed(request('POST /databases/:db/tables/:table/paste', { db, table }, { ...data, timeZone: clock().timeZone })),
    trash: (table: string) => request('GET /databases/:db/tables/:table/trash', { db, table }),
    exportCsv: (table: string, { match, filters, sorts, group, subgroup }: ViewConfig, search: string, fields: string[], within?: Filter[]) =>
      request('POST /databases/:db/tables/:table/export', { db, table }, { within, match, filters, sorts, group, subgroup, search, fields, ...clock() }),
    importRows: (table: string, data: ImportData) => changed(request('POST /databases/:db/tables/:table/import', { db, table }, data)),
    importTable: (data: ImportData & { name: string; kinds: EditableKind[]; units?: Record<string, string>; hiddenFrom?: string[]; draft?: boolean }) => request('POST /databases/:db/import', { db }, data),
    moveBooks: (data: BooksRequest & { check: boolean; acceptLoss?: number; timeZone: string; hiddenFrom: string[]; draft?: boolean }) => { const sent = request('POST /databases/:db/books', { db }, data); return data.check ? sent : changed(sent) },
    /** db 是要搬去的那一個。 */
    relocate: (data: RelocateRequest) => { const sent = request('POST /databases/:db/moves', { db }, data); return data.check ? sent : changed(sent) },
    undoBooks: (tables: BooksDone['tables']) => changed(request('POST /databases/:db/books/undo', { db }, { tables })),
    bomList: (table: string, by: string, search: string, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/bom', { db, table }, undefined, { query: { by, search }, signal }),
    bom: (table: string, id: string, by: string, up: boolean, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/rows/:id/bom', { db, table, id }, undefined, { query: { by, ...(up && { up: '1' as const }) }, signal }),
    familyList: (table: string, search: string, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/family', { db, table }, undefined, { query: { search }, signal }),
    familyRows: (table: string, id: string, signal?: AbortSignal) => request('GET /databases/:db/tables/:table/rows/:id/family', { db, table, id }, undefined, { signal }),
    backlinks: (table: string, id: string) => request('GET /databases/:db/tables/:table/rows/:id/backlinks', { db, table, id }),
    past: (table: string, q: PastQuery) => request('POST /databases/:db/tables/:table/past', { db, table }, q),
    recentEdits: (table: string) => request('GET /databases/:db/tables/:table/history', { db, table }),
    revertImport: (table: string, id: string) => changed(request('POST /databases/:db/tables/:table/history/revert', { db, table }, { id })),
    rowHistory: (table: string, id: string) => request('GET /databases/:db/tables/:table/rows/:id/history', { db, table, id }),
    find: (text: string, near: boolean, signal?: AbortSignal) => request('POST /databases/:db/find', { db }, { text, near }, { signal }),
    across: (table: string, q: { across: AcrossConfig; search: string; inside?: { key: string | null }; limit: number; offset: number }, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/across', { db, table }, { ...q, clock: clock() }, { signal }),
    acrossGroups: (table: string, q: { across: AcrossConfig; search: string; offset: number }, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/across/groups', { db, table }, { ...q, clock: clock() }, { signal }),
    exportAcross: (table: string, across: AcrossConfig, search: string) => request('POST /databases/:db/tables/:table/across/export', { db, table }, { across, search, clock: clock() }),
    narrow: (table: string, query: Pick<Query, 'match' | 'filters' | 'search'>, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/narrow', { db, table }, { ...query, clock: clock() }, { signal }),
    ask: (question: string, table?: string, plan?: AskPlan, limit?: number) => request('POST /databases/:db/ask', { db }, { question, table, plan, limit, clock: clock() }),
    hear: (data: string, hint: string) => request('POST /databases/:db/voice', { db }, { data, hint }),
    readers: () => request('GET /databases/:db/readers', { db }),
    questions: () => request('GET /databases/:db/questions', { db }),
    keepQuestion: (q: SavedQuestion, on: boolean) => request('PUT /databases/:db/questions', { db }, { ...q, on }),
    reminders: () => request('POST /databases/:db/reminders', { db }, clock()),
    choices: (table: string, search: string, signal?: AbortSignal) =>
      request('GET /databases/:db/tables/:table/choices', { db, table }, undefined, { query: { search }, signal }),

    createView: (table: string, kind: ViewKind, name: string, config: ViewConfig, mine = false, /** 放回剛刪掉的那一個，連結才接得回去。 */ was?: string) => request('POST /databases/:db/tables/:table/views', { db, table }, { kind, name, config, ...(mine && { mine }), ...(was && { was }) }),
    checkers: (table: string) => request('GET /databases/:db/tables/:table/check/people', { db, table }).then((r) => r.people),
    saveSign: (table: string, sign: SignInput & { clock: Clock }) => request('PUT /databases/:db/tables/:table/sign', { db, table }, sign),
    removeSign: (table: string) => request('DELETE /databases/:db/tables/:table/sign', { db, table }),
    saveCheck: (table: string, check: TableCheck) => request('PUT /databases/:db/tables/:table/check', { db, table }, check),
    confirmCheck: (table: string) => request('POST /databases/:db/tables/:table/check', { db, table }),
    care: (table: string) => request('GET /databases/:db/tables/:table/care', { db, table }),
    programNews: () => request('GET /databases/:db/programs/news', { db }),
    links: () => request('GET /databases/:db/integrations', { db }),
    linkNews: () => request('GET /databases/:db/integrations/news', { db }),
    askLink: (ask: LinkAsk, { id, of }: { id?: string; of?: string } = {}) => changed(id ? request('PUT /databases/:db/integrations/:id', { db, id }, { ask }) : request('POST /databases/:db/integrations', { db }, { ask, ...(of && { of }) })),
    dropAsk: (id: string) => changed(request('DELETE /databases/:db/integrations/:id', { db, id })),
    approveLink: (id: string) => changed(request('POST /databases/:db/integrations/:id/approve', { db, id }, {})),
    refuseLink: (id: string, reply: string) => changed(request('POST /databases/:db/integrations/:id/refuse', { db, id }, { reply })),
    linkToken: (kind: AskKind, id: string, keep: boolean) => changed(request('POST /databases/:db/links/:kind/:id/token', { db, kind, id }, { keep })),
    extendLink: (kind: AskKind, id: string, days: number) => changed(request('POST /databases/:db/links/:kind/:id/extend', { db, kind, id }, { days })),
    actLink: (kind: AskKind, id: string, act: 'got' | 'keep' | 'pause' | 'resume' | 'cut' | 'take') => changed(request('POST /databases/:db/links/:kind/:id/:act', { db, kind, id, act }, {})),
    removeLink: (kind: AskKind, id: string) => changed(request('DELETE /databases/:db/links/:kind/:id', { db, kind, id })),
    apart: (table: string) => changed(request('POST /databases/:db/tables/:table/apart', { db, table })),
    quiet: () => request('GET /databases/:db/quiet', { db }),
    guide: (table: string) => request('POST /databases/:db/tables/:table/guide', { db, table }, clock()),
    handed: () => request('GET /databases/:db/handed', { db }),
    sawHanded: (table: string) => request('POST /databases/:db/tables/:table/handed', { db, table }),
    leaving: () => request('GET /databases/:db/leaving', { db }),
    heirs: (table: string) => request('GET /databases/:db/tables/:table/heirs', { db, table }),
    assign: (items: { table: string; to: string }[]) => changed(request('PUT /databases/:db/leaving', { db }, { items })),
    /** AI 送來、等本人確認的修改。 */
    aiChanges: (after?: string) => request('GET /databases/:db/ai-changes', { db }, undefined, { query: { after: after || undefined } }),
    openAsk: (ask: string) => request('POST /databases/:db/ai-asks/open', { db }, { ask }),
    sendAsk: (ask: string) => changed(request('POST /databases/:db/ai-asks/send', { db }, { ask })),
    aiChange: (id: string) => request('GET /databases/:db/ai-changes/:id', { db, id }),
    acceptAiChange: (id: string, skip: number[], edit: { row: number; values: Record<string, CellValue> }[]) => changed(request('POST /databases/:db/ai-changes/:id/accept', { db, id }, { skip, edit })),
    retargetAiChange: (id: string, row: number, to: string) => request('POST /databases/:db/ai-changes/:id/retarget', { db, id }, { row, to }),
    /** 直接寫入的，看過說對。 */
    sawAiChange: (id: string) => changed(request('POST /databases/:db/ai-changes/:id/seen', { db, id })),
    refuseAiChange: (id: string, rows?: number[]) => changed(request('POST /databases/:db/ai-changes/:id/refuse', { db, id }, { rows })),
    suspects: (table: string) => request('POST /databases/:db/tables/:table/suspects', { db, table }),
    reports: () => request('GET /databases/:db/reports', { db }),
    report: (table: string, row: string, note: string, changes: Proposal[]) => changed(request('POST /databases/:db/tables/:table/reports', { db, table }, { row, note, changes })),
    settleReport: (id: string, how: Settled = 'done', reply = '') => changed(request('POST /databases/:db/reports/:id/done', { db, id }, { how, reply })),
    /** 照他寫的改完又復原：這一件也回到還沒處理。 */
    reopenReport: (id: string) => changed(request('POST /databases/:db/reports/:id/done', { db, id }, { undo: true })),
    /** 同事透過 AI 查不到的。 */
    skills: () => request('GET /databases/:db/skills', { db }),
    builtInSkills: () => request('GET /databases/:db/built-in-skills', { db }),
    skill: (id: string) => request('GET /databases/:db/skills/:id', { db, id }),
    addSkill: (text: SkillText) => changed(request('POST /databases/:db/skills', { db }, text)),
    changeSkill: (id: string, base: number, { name, when, steps }: SkillText) => changed(request('PUT /databases/:db/skills/:id', { db, id }, { base, name, when, steps })),
    turnSkill: (id: string, state: 'trial' | 'on' | 'off') => changed(request('PATCH /databases/:db/skills/:id', { db, id }, { state })),
    removeSkill: (id: string) => changed(request('DELETE /databases/:db/skills/:id', { db, id })),
    restoreSkill: (id: string) => changed(request('POST /databases/:db/skills/:id/restore', { db, id })),
    refuseSkill: (id: string) => changed(request('DELETE /databases/:db/skills/:id/draft', { db, id })),
    shareSkill: (id: string, emails: string[]) => changed(request('PUT /databases/:db/skills/:id/readers', { db, id }, { emails })),
    joinSkill: (id: string, n: number) => changed(request('POST /databases/:db/skills/:id/join', { db, id }, { n })),
    copySkill: (id: string) => changed(request('POST /databases/:db/skills/:id/copy', { db, id })),
    measures: () => request('GET /databases/:db/measures', { db }),
    measure: (id: string) => request('GET /databases/:db/measures/:id', { db, id }),
    addMeasure: (m: MeasureApi['POST /databases/:db/measures']['sends']) => changed(request('POST /databases/:db/measures', { db }, m)),
    previewMeasure: (recipe: Recipe, scope: Scope) => request('POST /databases/:db/measures/preview', { db }, { recipe, scope, clock: clock() }),
    askMeasure: (text: string) => request('POST /databases/:db/measures/ask', { db }, { text, clock: clock() }),
    workMeasure: (id: string, scope: Scope) => request('POST /databases/:db/measures/:id/work', { db, id }, { scope, clock: clock() }),
    compareMeasure: (id: string, scope: Scope, recipe?: Recipe) => request('POST /databases/:db/measures/:id/compare', { db, id }, { scope, clock: clock(), ...(recipe && { recipe }) }),
    changeMeasure: (id: string, edit: MeasureApi['PUT /databases/:db/measures/:id']['sends']) => changed(request('PUT /databases/:db/measures/:id', { db, id }, edit)),
    manageMeasure: (id: string, to: { name?: string; owner?: string }) => changed(request('PATCH /databases/:db/measures/:id', { db, id }, to)),
    removeMeasure: (id: string) => changed(request('DELETE /databases/:db/measures/:id', { db, id })),
    restoreMeasure: (id: string) => changed(request('POST /databases/:db/measures/:id/restore', { db, id })),
    decideMeasure: (id: string, change: string, ok: boolean, said: string) => changed(request('POST /databases/:db/measures/:id/decide', { db, id }, { change, ok, said })),
    sayMeasure: (word: MeasureApi['PUT /databases/:db/measures/words']['sends']) => changed(request('PUT /databases/:db/measures/words', { db }, word)),
    forgetMeasureWord: (word: string) => changed(request('POST /databases/:db/measures/words/forget', { db }, { word })),
    doubtMeasure: (id: string, scope: Scope, expected: string | null, note: string) => changed(request('POST /databases/:db/measures/:id/checks', { db, id }, { scope, expected, note })),
    keepMeasureCheck: (id: string, check: string, expected: string) => changed(request('PUT /databases/:db/measures/:id/checks/:check', { db, id, check }, { expected })),
    dropMeasureCheck: (id: string, check: string) => changed(request('DELETE /databases/:db/measures/:id/checks/:check', { db, id, check })),
    sees: () => request('GET /databases/:db/sees', { db }),
    askSee: (table: string, note: string) => changed(request('POST /databases/:db/sees', { db }, { table, note })),
    answerSee: (answer: Sends<'POST /databases/:db/sees/answer'>) => changed(request('POST /databases/:db/sees/answer', { db }, answer)),
    stillSee: (answer: Sends<'POST /databases/:db/sees/still'>) => changed(request('POST /databases/:db/sees/still', { db }, answer)),
    missing: () => request('GET /databases/:db/missing', { db }),
    addMissing: (table: string | null, note: string) => changed(request('POST /databases/:db/missing', { db }, { table, note })),
    arrivedMissing: (receipts: string[]) => request('POST /databases/:db/missing/arrived', { db }, { receipts }),
    settleMissing: (id: string, undo = false) => changed(request('POST /databases/:db/missing/:id/done', { db, id }, { undo })),
    sawReports: (ids: string[]) => changed(request('POST /databases/:db/reports/seen', { db }, { ids })),
    comments: (table: string, row: string) => request('GET /databases/:db/tables/:table/rows/:id/comments', { db, table, id: row }),
    commenters: (table: string, row: string) => request('GET /databases/:db/tables/:table/rows/:id/readers', { db, table, id: row }),
    comment: (table: string, row: string, text: string, to: CommentTo[]) => request('POST /databases/:db/tables/:table/rows/:id/comments', { db, table, id: row }, { text, to }),
    editComment: (id: string, text: string, to: CommentTo[]) => request('PATCH /databases/:db/comments/:id', { db, id }, { text, to }),
    removeComment: (id: string) => request('DELETE /databases/:db/comments/:id', { db, id }),
    /** 同事在留言裡提到我、還沒看過的。 */
    mentions: () => request('GET /databases/:db/mentions', { db }),
    seenMentions: (ids: string[]) => changed(request('POST /databases/:db/mentions/seen', { db }, { ids })),
    sealing: (table: string, field: string) => request('GET /databases/:db/tables/:table/fields/:field/sealed', { db, table, field }),
    saveSealed: (table: string, field: string, sealed: boolean) => request('PUT /databases/:db/tables/:table/fields/:field/sealed', { db, table, field }, { sealed }),
    gate: (table: string) => request('GET /databases/:db/tables/:table/gate', { db, table }),
    saveGate: (table: string, gate: GateConfig) => changed(request('PUT /databases/:db/tables/:table/gate', { db, table }, gate)),
    proposals: () => request('GET /databases/:db/proposals', { db }),
    withdrawProposal: (id: string) => changed(request('DELETE /databases/:db/proposals/:id', { db, id })),
    decide: (items: { id: string; version: string; seen?: Values }[], ok: boolean, reason?: string) => changed(request('POST /databases/:db/proposals/decide', { db }, { items, ok, reason })),
    pins: () => request('GET /databases/:db/pins', { db }),
    pin: (pin: Pin, on: boolean) => request('PUT /databases/:db/pins', { db }, { ...pin, on }),
    shelf: (only?: 'pins') => request('GET /databases/:db/shelf', { db }, undefined, { query: { only } }),
    sawRow: (pin: Pin) => request('POST /databases/:db/recent', { db }, pin),
    groupTables: (tables: string[], group: string | null) => request('PUT /databases/:db/groups', { db }, { tables, group }),
    /** 沒人用的表要不要留。 */
    decideIdle: (table: string, to: IdleAction) => request('PUT /databases/:db/tables/:table/idle', { db, table }, { to }),
    pinTable: (table: string, on: boolean) => request('PUT /databases/:db/tables/:table/pin', { db, table }, { on }),
    fold: (groups: string[]) => request('PUT /databases/:db/folded', { db }, { groups }),
    sawView: (table: string, view: string | null) => request('PUT /databases/:db/tables/:table/last', { db, table }, { view }),
    /** 我訂閱的，以及訂閱的東西從上次看過之後別人改了什麼。 */
    watches: () => request('GET /databases/:db/watches', { db }),
    watch: (table: string, row: string | null, mail?: WatchMail) => request('PUT /databases/:db/watches', { db }, { table, row, mail, timeZone: clock().timeZone }),
    unwatch: (id: string) => request('DELETE /databases/:db/watches/:id', { db, id }),
    watched: () => request('GET /databases/:db/watched', { db }),
    sawWatched: (items: { id: string; at: string }[]) => request('POST /databases/:db/watched/seen', { db }, { items }),
    /** 我的 AI 對可疑的資料提的建議，每張表一組。 */
    suggestions: () => request('GET /databases/:db/suggestions', { db }),
    settle: (table: string, keys: string[], undo = false) => request('POST /databases/:db/tables/:table/settle', { db, table }, { keys, undo }),
    /** 全組一起處理的那一件；沒有就是空的。 */
    missions: () => request('GET /databases/:db/missions', { db }),
    startMission: (table: string) => changed(request('POST /databases/:db/tables/:table/mission', { db, table })),
    endMission: (id: string) => changed(request('DELETE /databases/:db/missions/:id', { db, id })),
    markUnknown: (id: string, key: string, on: boolean) => changed(request('PUT /databases/:db/missions/:id/unknown', { db, id }, { key, on })),
    foldMission: (id: string) => changed(request('POST /databases/:db/missions/:id/seen', { db, id })),
    /** 一整個星期的變化；ago 是再往前幾週，unseen 是只有還沒看過才整理。 */
    week: (ago = 0, unseen = false) => request('POST /databases/:db/weekly', { db }, { clock: clock(), ago, ...(unseen && { unseen }) }),
    sawWeek: () => request('POST /databases/:db/weekly/seen', { db }, clock()),
    news: () => request('GET /databases/:db/news', { db }),
    sawNews: (until: string) => request('POST /databases/:db/news/seen', { db }, { at: until }),
    myAsks: () => request('GET /databases/:db/asks', { db }),
    startAsk: (table: string, ask: { field: string; message: string }) => request('PUT /databases/:db/tables/:table/ask', { db, table }, ask),
    /** 給欄位時，看會請到哪些人。 */
    askProgress: (table: string, field?: string) => request('GET /databases/:db/tables/:table/ask', { db, table }, undefined, { query: { field } }),
    stopAsk: (table: string) => request('DELETE /databases/:db/tables/:table/ask', { db, table }),
    answerAsk: (table: string, answer: { row: string; ok: boolean; note: string; changes?: Proposal[] }) => changed(request('POST /databases/:db/tables/:table/ask/answers', { db, table }, answer)),
    settleAsk: (table: string, row: string) => request('POST /databases/:db/tables/:table/ask/settle', { db, table }, { row }),
    delivery: (what: string) => request('GET /databases/:db/deliveries/:what', { db, what }),
    previewDelivery: (what: string, plan: Pick<DeliveryPlan, 'span' | 'detail' | 'channel' | 'whole'>) => request('POST /databases/:db/deliveries/:what/preview', { db, what }, { ...plan, timeZone: clock().timeZone }),
    saveDelivery: (what: string, plan: DeliveryPlan) => request('PUT /databases/:db/deliveries/:what', { db, what }, { ...plan, timeZone: clock().timeZone }),
    removeDelivery: (what: string) => request('DELETE /databases/:db/deliveries/:what', { db, what }),
    addChannel: (name: string, url: string) => request('POST /databases/:db/channels', { db }, { name, url }),
    renameChannel: (id: string, name: string) => request('PATCH /databases/:db/channels/:id', { db, id }, { name }),
    removeChannel: (id: string) => request('DELETE /databases/:db/channels/:id', { db, id }),
    teams: (view: string) => request('GET /databases/:db/views/:id/teams', { db, id: view }),
    saveTeams: (view: string, notice: { url?: string; hour: number; whole?: boolean }) => request('PUT /databases/:db/views/:id/teams', { db, id: view }, { ...notice, timeZone: clock().timeZone }),
    removeTeams: (view: string) => request('DELETE /databases/:db/views/:id/teams', { db, id: view }),
    updateView: (id: string, patch: { name?: string; config?: ViewConfig; mine?: false }) => request('PATCH /databases/:db/views/:id', { db, id }, patch),
    saveLayout: (table: string, layout: Arrangement) => request('PUT /databases/:db/tables/:table/layout', { db, table }, layout),
    answer: (table: string, code: string) => request('POST /databases/:db/tables/:table/answer', { db, table }, { code }),
    wide: (table: string, q: Condition & { within?: Filter[]; search: string; wide: WideConfig; sheet?: string | null; at?: string; limit: number; offset: number }, signal?: AbortSignal) => request('POST /databases/:db/tables/:table/wide', { db, table }, { ...q, clock: clock() }, { signal }),
    changeWide: (table: string, change: { wide: WideConfig; sheet?: string | null; fixed?: { field: string; value: string }[]; edits: WideEdit[] }) => changed(request('POST /databases/:db/tables/:table/wide/changes', { db, table }, { ...change, clock: clock() })),
    chart: (table: string, { match, filters, within }: Condition & { within?: Filter[] }, search: string, by: string, chart: Omit<ChartConfig, 'shape'>, signal?: AbortSignal) =>
      request('POST /databases/:db/tables/:table/chart', { db, table }, { match, filters, within, search, by, chart, clock: clock() }, { signal }),
    saveLook: (table: string, field: string, look: Look) => request('PUT /databases/:db/tables/:table/fields/:field/look', { db, table, field }, look),
    saveMarks: (table: string, marks: Mark[]) => request('PUT /databases/:db/tables/:table/marks', { db, table }, { marks }),
    saveSets: (table: string, sets: FieldSet[]) => request('PUT /databases/:db/tables/:table/sets', { db, table }, { sets }),
    deleteView: (id: string) => request('DELETE /databases/:db/views/:id', { db, id }),
    goneViews: (table: string) => request('GET /databases/:db/tables/:table/views/gone', { db, table }),
    restoreView: (table: string, id: string) => request('POST /databases/:db/tables/:table/views/gone/:id', { db, table, id }),
  }
}

export type DatabaseApi = ReturnType<typeof databaseApi>
export const ApiContext = createContext<DatabaseApi | null>(null)
export const useApi = () => useContext(ApiContext)!
