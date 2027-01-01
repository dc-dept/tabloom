// 系統對接：其他系統怎麼接、誰申請、誰核可，以及接好之後的狀況。網頁與 AI 用的是同一份。
import type { ProgramTable } from '../types.ts'
import type { AppConnection } from '../types.ts'

/** read 用金鑰查，write 用程式金鑰寫入，account 直接連資料庫，hook 是資料有變時由 tabloom 通知對方。 */
export const WAYS = { read: '查詢資料', write: '寫入資料', account: '資料庫帳號', hook: '有變動就通知' } as const
export type LinkKind = keyof typeof WAYS
/** 可以申請的；通知對方的在自動化設定。 */
export type AskKind = Exclude<LinkKind, 'hook'>
export const ASK_KINDS = ['read', 'write', 'account'] as const satisfies readonly AskKind[]

export const WAY_HINT: Record<AskKind, string> = { read: '對方用金鑰來查選好的表，不能修改', write: '對方的程式把資料寫進選好的表，每一筆都有紀錄', account: '報表工具直接連到資料庫，看得到所有的表' }
/** 放在網址裡，直接打開那一把金鑰；網址裡沒有金鑰，本人登入才看得到。 */
export const keyAt = (kind: string, id: string) => `key-${kind}-${id}`

/** 換金鑰時舊的還能用幾天，讓對方有時間換。 */
export const OVERLAP = 7

export interface LinkAsk {
  kind: AskKind
  /** 哪個系統，例如「每晚速度測試」。 */
  system: string
  purpose: string
  /** 從拿到金鑰那天開始算。 */
  days: number
  /** read 只看 fields；write 的 match 是用哪幾欄認出同一筆；account 不用選。 */
  tables: ProgramTable[]
  /** 只有 write：能不能建新表、能不能刪除。 */
  create: boolean
  remove: boolean
  /** 只有 account：能看還是能改。 */
  access: 'view' | 'edit'
  /** 只有 account：拿到的資料會不會再給別人看。會的不能用看得到所有表的帳號；沒有回答時不能送出。 */
  shown?: boolean
}

/** 看最近幾天拿了多少。 */
export const TOOK_DAYS = 30
/** 一把金鑰從一張表拿了幾次、幾筆；只算合計時有次數、沒有筆數。 */
export interface Took { table: string; times: number; rows: number }

/** 拿了名單的系統每天送來的。people 是看過的有幾個人，rows 是看過幾筆不同的，fields 是它存著哪些欄位；outside 是不在名單上的人看了幾次。 */
export interface SpotReport { day: string; tables: { name: string; people: number; rows: number; fields: string[] }[]; outside: { name: string; count: number }[] }
/** 核對出來的問題：給名單外的人看、還存著機密的欄位、還存著沒有開放的欄位、還存著沒有開放的表。 */
export interface SpotFound { why: 'outside' | 'sealed' | 'field' | 'table'; table: string; count?: number; fields?: string[] }
/** 最近一次回報；day 是 null 表示還沒有回報過。late 是該回報卻沒有。 */
export interface SpotCheck { day: string | null; tables: { name: string; people: number; rows: number }[]; found: SpotFound[]; late: boolean }

/** draft 是 AI 準備好、還沒送出的。 */
export type RequestState = 'draft' | 'waiting' | 'refused'
/** 要誰同意；table 是 null 時是整份資料的管理者。 */
export interface Approval { table: string | null; who: string[]; by: string | null }
export interface LinkRequest extends LinkAsk {
  id: string
  state: RequestState
  /** 申請的人。 */
  who: string
  mine: boolean
  at: string
  byAi: boolean
  reply: string
  approvals: Approval[]
  /** 現在輪到我決定。 */
  decide: boolean
  /** 只延長期限，範圍不變。 */
  extend: boolean
  /** 改的是已經接好的這一個；沒有就是新的。 */
  of: { kind: AskKind; id: string } | null
  /** 申請的人看得到、看的人看不到的表有幾張。 */
  unseen: number
}

/** fresh 核可了還沒拿金鑰；gone 負責的人離開了。 */
export type LinkState = 'fresh' | 'active' | 'soon' | 'expired' | 'paused' | 'gone'
export const LINK_STATES: Record<LinkState, string> = { fresh: '等著拿金鑰', active: '使用中', soon: '快到期', expired: '已到期', paused: '已停用', gone: '負責的人離開了' }
export type LinkAct = 'token' | 'pause' | 'resume' | 'extend' | 'change' | 'cut' | 'take' | 'remove' | 'keep'

export interface Link {
  kind: LinkKind
  id: string
  system: string
  purpose: string
  /** 負責的人；以前開的共用金鑰是管理者。 */
  who: string
  mine: boolean
  tables: ProgramTable[]
  unseen: number
  /** hook 通知到哪個網站。 */
  host?: string
  create: boolean
  remove: boolean
  access: 'view' | 'edit'
  usedAt: string | null
  expiresAt: string | null
  state: LinkState
  /** 換過之後，舊的能用到什麼時候。 */
  oldUntil: string | null
  /** 看的人現在可以做的。 */
  acts: LinkAct[]
  /** 接好之後才變成重要、負責的人還沒有說要留著的表。還沒決定之前照常能用，不能延長。 */
  unkept: { table: string; who: string[] }[]
  /** 申請的變更還在等。 */
  pending: boolean
  /** 最近 TOOK_DAYS 天拿了什麼，只列看的人看得到的表；null 是不經過 tabloom，記不到。 */
  took: Took[] | null
  /** 對方有沒有照名單；沒有拿過名單的是 null。看的人看不到的表不列，hiddenFound 是其中有問題的有幾項。 */
  spot: (SpotCheck & { hiddenFound: number }) | null
}

export interface Links {
  requests: LinkRequest[]
  links: Link[]
  /** 是不是看得到每一個人的。 */
  all: boolean
  /** 程式能寫、但重要的表，以及誰能同意。 */
  important: { table: string; who: string[]; mine: boolean }[]
  /** 用自己的資料庫帳號連線的是 false：不知道他看得到哪幾筆，查詢也要管理者同意。 */
  measured: boolean
  /** 整份資料的管理者，資料庫帳號由他同意。 */
  manager: string
  canCreate: boolean
  /** 現在能申請的；放在公司平台時，金鑰送不到 tabloom。 */
  kinds: AskKind[]
}

/** 要提醒的。 */
export interface LinkNews { why: 'decide' | 'ready' | 'refused' | 'draft' | 'soon' | 'expired' | 'paused' | 'gone' | /** 用到的表後來變成重要的，要不要留著。 */ 'review' | /** 沒有照名單，或該回報卻沒有。 */ 'astray' | 'silent'; id: string; kind: LinkKind; system: string; who: string; at: string | null; table?: string }

/** 只出現一次：金鑰，或資料庫帳號與密碼。 */
export type Handed = { token: string; connection?: undefined } | { connection: AppConnection; token?: undefined }

export const emptyAsk = (kind: AskKind): LinkAsk => ({ kind, system: '', purpose: '', days: 90, tables: [], create: false, remove: false, access: 'view' })
