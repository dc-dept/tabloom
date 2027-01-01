// 每個資料庫由誰負責、保留多久、現在到哪一步，以及整個平台的狀況。

/** 使用中 → 停用（只能看）→ 封存（打不開，資料還在）；刪除之後就沒有這個資料庫了。 */
export type DbState = 'active' | 'readonly' | 'archived'
export const STATES: Record<DbState, string> = { active: '使用中', readonly: '已停用', archived: '已封存' }

/** 新的資料庫有沒有分享給「全公司」：shared 分享了；none 還沒有這個群組；tables 裡面已經有表，先不分享；failed 沒辦法建立帳號。 */
export type EveryoneShared = 'shared' | 'none' | 'tables' | 'failed'
/** 申請時說是公開或內部的，核准後直接給全公司看。 */
export const forEveryone = (secrecy: Secrecy | null) => secrecy === 'public' || secrecy === 'internal'

export const SECRECY = { public: '公開', internal: '內部', secret: '機密', top: '極機密' } as const
export type Secrecy = keyof typeof SECRECY

/** 有沒有規定要保存多久。until 是保存到某一天，在那之前不能刪除。 */
export type Keep = 'none' | 'until' | 'forever'

/** 系統管理員可以調整的天數。 */
export interface Policy {
  /** 這麼久沒人用，就問負責人還要不要。 */
  idle: number
  /** 停用多久才能封存；這段時間還要用的人可以反映。 */
  readonly: number
  /** 封存多久才能刪除。 */
  archived: number
  /** 一張表這麼久沒人用，就問負責它的人。 */
  table: number
  /** 問了以後多久沒有回答，就把那張表收進封存區。 */
  notice: number
  /** 多久要實際還原一次備份。 */
  drill: number
}
export const POLICY: Policy = { idle: 180, readonly: 30, archived: 90, table: 180, notice: 30, drill: 180 }
export const POLICY_RANGE: Record<keyof Policy, [number, number]> = { idle: [30, 3650], readonly: [1, 365], archived: [7, 3650], table: [30, 3650], notice: [7, 365], drill: [7, 730] }

/** 負責人要決定的事。 */
export type Question = 'idle' | 'expired' | 'archive' | 'delete' | 'objected'

export interface AboutInput {
  /** 哪個部門的。 */
  dept: string
  purpose: string
  secrecy: Secrecy | null
  keep: Keep | null
  /** keep 是 until 時的日期。 */
  keepUntil: string | null
  /** 成員的編號。 */
  deputy: string | null
}

export interface Objection { email: string; note: string; at: string }
export interface LifeEvent { id: string; name: string; action: LifeAction; who: string | null; note: string; at: string }
export const ACTIONS = {
  add: '加入', give: '核准申請並配發', about: '更新負責人資料', keep: '確認還要留著', readonly: '停用', resume: '恢復使用', archive: '封存', unarchive: '從封存取回，只能看', delete: '刪除全部資料', remove: '移除連線（資料還在 PostgreSQL）',
  hand: '換人負責', policy: '調整天數', drill: '實際還原過備份', play: '開始每天重建示範資料', reset: '重建示範資料',
} as const
export type LifeAction = keyof typeof ACTIONS

/** 依業務或部門申請一個新的資料庫。 */
export interface OrderInput { dept: string; /** 哪個業務。 */ name: string; purpose: string; secrecy: Secrecy | null }
export interface MyOrder extends OrderInput { id: string; state: 'waiting' | 'refused'; /** 沒有核准的原因。 */ reply: string }
/** 系統管理員看到的申請。 */
export interface Order extends OrderInput { id: string; at: string; email: string; owns: string[]; alike: { name: string; manager: string }[] }
/** auto 是核准後由系統建立；否則由管理員填連線。 */
export interface Orders { auto: boolean; orders: Order[] }

/** 一打開就問負責人的事。 */
export interface Asked { id: string; name: string; /** take 是負責人的帳號停用了，問代理人要不要接手；stuck 是沒有代理人，請系統管理員處理。 */ question: Question | 'take' | 'stuck'; /** 從什麼時候開始沒有人用。 */ since: string; manager: string }

/** 每位成員都看得到的部分，加上負責人才有的。 */
export interface About extends AboutInput {
  id: string
  name: string
  manager: string
  deputyEmail: string | null
  state: DbState
  stateAt: string
  /** 什麼時候可以進行下一步。 */
  next: string | null
  policy: Policy
  /** 負責人停用或封存時寫的原因。 */
  why: string
  /** 自己說過還要用。 */
  mine: string | null
  /** 能不能改這一頁、決定停用。 */
  can: { edit: boolean; keep: boolean; /** 負責人的帳號停用了，自己是代理人。 */ take: boolean }
  /** 只有負責人看得到。 */
  owner?: {
    question: Question | null
    usedAt: string | null
    changedAt: string | null
    size: number | null
    /** 圖片與附件的大小；存在 tabloom 裡，不在使用者的資料庫。 */
    stored: number
    rows: number | null
    largest: { name: string; size: number }[]
    outsideAt: string | null
    objections: Objection[]
    /** 用自己的資料庫帳號連線的成員。直接連線時，停用與封存擋不住他們。 */
    own: string[]
    people: { id: string; email: string }[]
    exports: { email: string | null; table: string; rows: number; at: string }[]
    events: LifeEvent[]
    risks: Risk[]
    /** 還不能刪除的原因；null 是可以。 */
    blocked: string | null
  }
}

export type RiskCode = 'down' | 'ownerGone' | 'noDeputy' | 'noAbout' | 'question' | 'superuser' | 'leavers' | 'staleKeys' | 'secretOut' | 'outside' | 'exports' | 'connections' | 'drafts'
/** n 是幾個；at 是從什麼時候；text 是補充。 */
export interface Risk { code: RiskCode; n?: number; at?: string; text?: string }
/** 會用不了或沒有人能處理的，排在前面。 */
export const URGENT: RiskCode[] = ['down', 'ownerGone', 'connections', 'superuser']

/** 系統管理員看到的一個資料庫。只有管理用的資訊，沒有表格名稱與內容。 */
export interface RegistryRow {
  id: string
  name: string
  /** 主機:連接埠/資料庫/schema。 */
  where: string
  /** 配發時的編號，也就是 schema 的名稱；自己加入的是 null。 */
  region: string | null
  dept: string
  manager: string
  managerActive: boolean
  deputy: string | null
  /** 代理人現在能不能接手。 */
  deputyReady: boolean
  purpose: string
  secrecy: Secrecy | null
  keep: Keep | null
  keepUntil: string | null
  state: DbState
  stateAt: string
  next: string | null
  question: Question | null
  usedAt: string | null
  changedAt: string | null
  /** 最近 7 天有幾個人用過；不到 FEW 位時是 null，不說。 */
  weekly: number | null
  members: number
  size: number | null
  /** 圖片與附件的大小。 */
  stored: number
  /** 和大約 30 天前比，多了多少；資料還不夠久時是 null。 */
  growth: number | null
  tables: number | null
  rows: number | null
  checkedAt: string | null
  risks: Risk[]
}

/** 每一類操作：幾次、幾次沒做成、幾次在一秒內完成、95% 在幾毫秒內。 */
export interface Speed { kind: SpeedKind; n: number; failed: number; quick: number; p95: number | null }
export const SPEED = { read: '打開與查詢', write: '存檔與修改', find: '找資料、問問看', load: '匯入與下載', other: '其他（設定、權限等）' } as const
export type SpeedKind = keyof typeof SPEED
/** 毫秒；最後一格是更久的。 */
export const BUCKETS = [100, 300, 1000, 3000, 10_000]

/** 人數不到這麼多就不說，免得猜得出是誰。 */
export const FEW = 5
/** 改好的往回看幾天。 */
export const FIX_DAYS = 30
/** 幾張表、其中幾張最近確認過、幾張沒有負責人；範例與約定不用確認的不算。 */
export interface Cared { all: number; sure: number; alone: number }
/** 系統有沒有發揮作用：有人管、有人用、問題有解決。只有整體的數量。 */
export interface Success {
  /** 還沒檢查過時是 null。 */
  care: Cared | null
  /** 每週（從星期一開始）回來用的人數，最後一個是還沒過完的這週；null 是人太少，不說。 */
  weeks: { week: string; people: number | null }[]
  /** took 是改好的件數，分成一天內、三天內、七天內、更久；half 是一半的件在幾天內改好；waiting 是還沒處理的，oldest 是最久的等了幾天。 */
  fixes: { took: number[]; half: number | null; waiting: number; oldest: number | null }
}

export interface Registry {
  databases: RegistryRow[]
  policy: Policy
  /** 最近 7 天；up 是 0 到 1，剛開始記錄時是 null。 */
  health: { up: number | null; speeds: Speed[] }
  /** 每台資料庫伺服器的連線數。 */
  servers: { host: string; used: number; max: number; version: number }[]
  /** tabloom 自己的設定、修改紀錄與刪除的資料。 */
  settingsSize: number
  people: { active: number; admins: number }
  success: Success
  backup: { /** 由誰備份：這台 VM、從畫面下載，或資料庫服務。 */ by: 'host' | 'screen' | 'service'; last: string | null; failed: boolean; drill: string | null }
  events: LifeEvent[]
}
