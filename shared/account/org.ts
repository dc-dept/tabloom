import { half } from './emails.ts'
import type { Duties } from '../care/handoff.ts'
import type { Access } from '../types.ts'

// 部門調整、名單更新、權限檢查與變動紀錄，畫面與伺服器共用的形狀。

/** 他在這個資料庫能做什麼：owner 是管理者，own 是用自己的資料庫帳號。 */
export type Reach = Access | 'owner' | 'own'
export const REACH: Record<Reach, string> = { view: '可以看', edit: '可以改', owner: '管理者', own: '用自己的資料庫帳號' }

/** 一個人在一個資料庫的差別。range 是能做的一樣，但看得到的範圍不同。 */
export interface Shift { email: string; database: string; kind: 'gain' | 'lose' | 'more' | 'less' | 'range'; from: Reach | null; to: Reach | null }
/** 套用時要帶著 seen：和預覽時不一樣就不套用。alarms 是看起來不對勁的地方，要另外確認。 */
export interface Preview { seen: string; shifts: Shift[]; alarms: string[] }

// ---- 貼上名單 ----

export interface RosterRow { email: string; groups: string[]; /** 名單上寫著離職或停用。 */ gone: boolean }
export interface RosterInput { rows: RosterRow[]; /** 還沒有、這次要建立的群組。 */ create: string[] }
export interface RosterPreview extends Preview {
  groups: { name: string; join: string[]; leave: string[]; size: number }[]
  /** 名單上有、這裡沒有的部門。 */ unknown: { name: string; size: number }[]
  /** 跟著公司帳號的，名單改不了。 */ company: string[]
  /** 名單沒有提到的群組，這次不動。 */ untouched: string[]
  /** 這次加入別的部門，卻還留在名單沒提到的部門的人。 */ stay: { email: string; groups: string[] }[]
  /** 第一次出現的人。 */ added: string[]
  /** 名單上寫著離職，要停用的人。 */ stop: string[]
  /** 要停用的人負責什麼。 */ duties: Duties
  /** 不能這樣停用的（系統管理員）。 */ spared: string[]
  /** 帳號早就停用、名單上卻還在的；不會自己恢復。 */ stopped: string[]
  /** 正在用、名單上卻沒有的人；只列出來，不會停用。 */ missing: string[]
}
export interface Roster { rows: RosterRow[]; /** 看不懂的那幾行。 */ skipped: string[] }

const EMAIL = /[^\s@,;<>、，；（）()"']+@[^\s@,;<>、，；（）()"']+\.[^\s@,;<>、，；（）()"']+/
const TEAM_HEAD = /部門|單位|群組|組別|處別|department|dept|group|team/i, STATE_HEAD = /狀態|在職|離職|status/i
const GONE = /離職|停用|退休|解聘|inactive|disabled|terminated|resigned|^left$/i

/** 從人事系統、Excel 或信件貼過來的名單。一個人有好幾列時合在一起；一格可以寫好幾個部門。 */
export function readRoster(text: string): Roster {
  const lines = half(text).split(/\r?\n/).filter((l) => l.trim())
  const cut = lines.some((l) => l.includes('\t')) ? '\t' : ','
  const table = lines.map((l) => l.split(cut).map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim()))
  const head = table[0] && !table[0].some((c) => EMAIL.test(c)) ? table[0] : null
  const body = head ? table.slice(1) : table
  let at = head?.findIndex((h) => TEAM_HEAD.test(h)) ?? -1
  const state = head?.findIndex((h, i) => i !== at && STATE_HEAD.test(h)) ?? -1
  // 沒有標題時，剛好兩欄才看得出另一欄是部門；欄位更多就不猜，免得把姓名或職稱當成部門。
  if (at < 0 && !head && body.length && body.every((r) => r.length === 2)) at = body.every((r) => EMAIL.test(r[0]!)) ? 1 : body.every((r) => EMAIL.test(r[1]!)) ? 0 : -1
  const found = new Map<string, RosterRow>(), skipped: string[] = []
  body.forEach((cells, i) => {
    const email = cells.map((c) => EMAIL.exec(c)?.[0]).find(Boolean)?.toLowerCase()
    if (!email) { skipped.push(lines[i + (head ? 1 : 0)]!.slice(0, 80)); return }
    const row = found.get(email) ?? { email, groups: [], gone: false }
    for (const name of at < 0 ? [] : (cells[at] ?? '').split(/[、;；|\n]/).map((n) => n.trim()).filter(Boolean)) if (!row.groups.includes(name)) row.groups.push(name)
    if (state >= 0 && GONE.test(cells[state] ?? '')) row.gone = true
    found.set(email, row)
  })
  return { rows: [...found.values()], skipped }
}

// ---- 部門合併、拆分 ----

/** 分享到的一個資料庫。shut 是停用或封存中，不能再分享給新的群組。 */
export interface TeamShare { id: string; group: string; database: string; databaseId: string; access: 'view' | 'edit'; /** 有設定看不到的內容。 */ limited: boolean; owner: string; shut: boolean }
export interface RegroupStart { groups: { id: string; name: string; claim: string | null; people: { id: string; email: string }[] }[]; shares: TeamShare[] }
export interface RegroupInput {
  from: string[]
  /** people 是 null 時是全部的人。 */
  to: { name: string; claim: string | null; people: string[] | null }[]
  /** 每一份分享：給哪幾個新的部門（to 的順序），以及要不要讓原本的人先照舊。 */
  shares: { id: string; to: number[]; keep: boolean }[]
}
export interface RegroupPreview extends Preview { /** 沒有分到任何一個新部門的人。 */ unplaced: string[]; /** 留給原本的人的群組。 */ leftover: string[] }

// ---- 登入系統帶來的變動 ----

export interface OrgNews {
  /** 變動太大，先停下來的。 */
  held: { claim: string; change: 'lose' | 'gain'; group: string; people: string[]; /** 已經套用的人數。 */ done: number; since: string; /** 最晚到什麼時候失效；多出來的還沒給，所以沒有。 */ until: string | null }[]
  /** 看起來是同一個部門換了名稱。 */
  renamed: { group: string; name: string; from: string; to: string; people: number }[]
  /** 登入系統有沒有給部門；fields 是最近一次給了哪些欄位，只有名稱。 */
  source: { reads: string | null; fields: string[]; latest: string | null }
}

// ---- 權限檢查 ----

export type Doubt = 'moved' | 'back' | 'gone' | 'idle' | 'old'
export interface ReviewPerson { /** 調了部門的人：幾張表已經有負責人說要留、幾張在等負責人，以及要由管理者決定的。 */ tables?: { kept: number; asked: number; yours: string[] }; id: string; email: string; access: Reach; why: Doubt; /** 沒有人確認的話，哪一天停。 */ until: string | null; /** 離開了哪些群組。 */ left: string[]; /** 現在在哪些群組。 */ now: string[]; /** 改成跟著群組時的權限。 */ follow: 'view' | 'edit' | null; usedOn: string | null }
export interface ReviewTeam { id: string; name: string; access: 'view' | 'edit'; size: number; /** 部門調整前的人。 */ leftover: boolean }
export interface Review { people: ReviewPerson[]; teams: ReviewTeam[] }
export interface ReviewAnswer { keep: string[]; remove: string[]; follow: string[]; keepTeams: string[]; stopTeams: string[] }
/** 期限到了、現在打不開的資料庫；at 是停止的時間。 */
export interface Ended { id: string; name: string; at: string; /** 要找誰。 */ manager: string }
/** 單獨給的「可以改」期限到了，現在只剩下部門給的「可以看」。 */
export type Less = Ended
/** 沒有資料可以看的人，為什麼、可以找誰。 */
export interface Whom { ended: Ended[]; less: Less[]; admins: string[] }
export interface AccessTodo { /** 自己管理的資料庫有幾項要確認。 */ reviews: { id: string; name: string; count: number; until: string | null }[]; /** 系統管理員要看的。 */ held: number; renamed: number }
/** 這麼多天沒有打開過，就請負責人看看。 */
export const IDLE_DAYS = 90
/** 個別開的權限，這麼多天沒有人確認過就再問一次。 */
export const RECHECK_DAYS = 180

// ---- 變動紀錄 ----

export interface AccessEvent {
  id: string; at: string; what: string; person: string | null; team: string | null; place: string | null
  about: Record<string, unknown>; by: string | null; why: string | null
}
type Held = { access?: Reach; group?: number } | undefined
const can = (h: Held) => (h?.access ? REACH[h.access] : '')
const listed = (v: unknown) => (Array.isArray(v) ? v.map((x) => `「${String(x)}」`).join('') : '')

const named = (v: unknown) => (Array.isArray(v) ? v.join('、') : '')

/** 一句話說發生了什麼事。 */
export function eventText({ what, person, team, place, about }: AccessEvent): string {
  const who = person ?? '（已刪除的帳號）', group = `群組「${team ?? '（已刪除）'}」`, db = `「${place ?? '（已移除）'}」`
  const from = about.from as Held, to = about.to as Held, table = `「${String(about.table ?? '')}」`
  const linked = { keys: '查詢金鑰', programs: '程式金鑰', accounts: '資料庫帳號' }[String(about.kind)] ?? '程式'
  switch (what) {
    case 'account': return `${who} 有了帳號${about.admin ? '，是系統管理員' : ''}`
    case 'on': return `${who} 的帳號恢復使用`
    case 'off': return `${who} 的帳號停用`
    case 'admin': return `${who} 成為系統管理員`
    case 'not-admin': return `${who} 不再是系統管理員`
    case 'company': return `${who} 登入時帶來的部門變了：${[listed(about.left) && `少了${listed(about.left)}`, listed(about.joined) && `多了${listed(about.joined)}`].filter(Boolean).join('，')}`
    case 'join': return `${who} 加入${group}`
    case 'leave': return `${who} 離開${group}`
    case 'group-new': return `建立${group}`
    case 'group-gone': return `刪除${group}`
    case 'group-changed': return about.from !== about.to ? `群組「${String(about.from)}」改名為「${String(about.to)}」` : `${group}改成${about.claimTo ? `跟著公司帳號的「${String(about.claimTo)}」` : '自己加人'}`
    case 'get': return `${who} 可以用${db}：${can(to)}${team ? `，因為在${group}` : ''}`
    case 'lose': return `${who} 不能再用${db}${team ? `，原本是透過${group}` : `，原本${can(from)}`}`
    case 'change': return `${who} 在${db}從${can(from)}${from?.group ? '（群組）' : ''}改成${can(to)}${to?.group ? `（${group}）` : ''}`
    case 'share': return `${db}分享給${group}：${REACH[about.to as Reach] ?? ''}`
    case 'unshare': return `${db}停止分享給${group}`
    case 'share-changed': return about.wasGroup ? `${db}的分享換成給${group}` : about.from !== about.to ? `${group}在${db}改成${REACH[about.to as Reach] ?? ''}` : `${group}在${db}看得到的範圍改了${listed(about.tables) && `：${listed(about.tables)}`}`
    case 'limit': return `${who} 在${table}${about.how === 'all' ? '看得到全部' : about.how === 'hidden' ? '整張看不到' : '只看得到一部分'}`
    case 'still': return `${who} 可以繼續看${table}`
    case 'manage': return `${who} 可以調整${table}`
    case 'not-manage': return `${who} 不能再調整${table}`
    case 'draft': return `${table}改成草稿，${named(about.added) ? `另外給 ${named(about.added)} 看` : '只有負責的人看得到'}`
    case 'draft-guests': return `草稿${table}${[named(about.added) && `開始給 ${named(about.added)} 看`, named(about.removed) && `不再給 ${named(about.removed)} 看`].filter(Boolean).join('，') || '能看的人改了'}`
    case 'not-draft': return `${table}不再是草稿`
    case 'program': return `開放${db}給${linked}「${String(about.name)}」`
    case 'not-program': return `收回${linked}「${String(about.name)}」`
    case 'program-changed': return `${linked}「${String(about.name)}」的範圍改了`
    case 'program-token': return `換了${linked}「${String(about.name)}」${about.kept ? '，舊的還能用幾天' : ''}`
    case 'program-cut': return `提早停掉${linked}「${String(about.name)}」舊的那一把`
    case 'program-off': return `停用${linked}「${String(about.name)}」`
    case 'program-on': return `恢復${linked}「${String(about.name)}」`
    case 'program-term': return `${linked}「${String(about.name)}」${about.until ? `可以用到 ${new Date(String(about.until)).toLocaleDateString('zh-TW')}` : '改成沒有期限'}`
    case 'program-keeper': return `${linked}「${String(about.name)}」換人負責`
    case 'hook': return `「${String(about.table)}」有變動時開始通知 ${String(about.host)}`
    case 'hook-changed': return `「${String(about.table)}」有變動時改成通知 ${String(about.host)}`
    case 'hook-on': return `恢復「${String(about.table)}」對 ${String(about.host)} 的通知`
    case 'hook-off': return `停止「${String(about.table)}」對 ${String(about.host)} 的通知`
    case 'not-hook': return `「${String(about.table)}」不再通知 ${String(about.host)}`
    case 'owner': return `${who} 成為${db}的管理者${about.from ? `，原本是 ${String(about.from)}` : ''}`
    default: return what
  }
}
const REASONS: Record<string, string> = { 'sign-in': '登入時部門變了', roster: '貼上名單更新', regroup: '部門調整', review: '權限檢查', overdue: '期限到了，沒有人確認', group: '跟著群組', source: '確認登入系統的變動', restore: '還原備份之後' }
/** 為什麼、是誰。 */
export const reasonText = ({ by, why }: Pick<AccessEvent, 'by' | 'why'>) => [why && REASONS[why], by ? `由 ${by}` : !why && '系統自動'].filter(Boolean).join('，')
