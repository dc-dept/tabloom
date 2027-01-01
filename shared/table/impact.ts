// 改或刪一個欄位之前，先看哪些地方在用。看不到的地方只說數量，不說名稱。

/** 怎麼用到這一欄。 */
export const HOW = {
  filter: '篩選', sort: '排序', group: '分組', date: '日期', picture: '封面照片', chart: '畫圖', total: '合計', color: '上色', question: '表單的題目',
  tile: '裡面的數字或清單', graph: '裡面的圖', column: '其中一欄', link: '連到別張表', when: '判斷要不要做', notify: '通知誰', send: '送出的內容', fill: '自動填寫',
} as const
export type How = keyof typeof HOW
/** 換類型時會拿掉的；其他的（例如分組）照樣能用。 */
const RESET: How[] = ['filter', 'color', 'chart']

export type UseKind = 'view' | 'report' | 'form' | 'across' | 'base' | 'automation' | 'field' | 'ask' | 'gate' | 'measure'
/** 用到這一欄的地方。base 是「全部資料」自己的設定；ask 是請大家確認，gate 是修改要先經過同意，measure 是大家共用的算法。 */
export interface Use {
  kind: UseKind; table: string; name: string; how: How[]
  /** 不是直接用到，而是用到會跟著刪除的這一欄；空白是看不到它叫什麼。 */
  through?: string
  /** 會定時送到頻道或信箱。 */
  sends?: true
}
/** 讀得到這一欄的 AI 或其他系統；有沒有真的用到，從這裡看不出來。 */
export interface Reader { name: string; kind: 'key' | 'account'; usedAt?: string | null }

export interface Impact {
  uses: Use[]
  readers: Reader[]
  /** 這幾種只說有幾個。 */
  unseen: { /** 同事只給自己看的畫面。 */ mine: number; /** 同事自己的 AI。 */ ai: number; /** 你看不到的表格裡的，或管理者開給其他系統的。 */ other: number }
  /** 沒有特別用到，只是會顯示這一欄的畫面。 */
  shown: number
  /** 現在不能刪除的原因。 */
  blocked: string | null
  /** 可以通知幾位同事；只說級距，見 about。 */
  people: number
  /** 已經告訴過同事，還沒改。 */
  plan: Plan | null
}

const STEPS = [5, 10, 20, 30, 50, 100, 200, 500, 1000]
/** 人數只說到哪一級，免得只差一位就猜得出是誰；1 是不到 5 位。 */
export const about = (n: number) => (n === 0 ? 0 : STEPS.findLast((s) => s <= n) ?? 1)
export const aboutText = (n: number) => (n < 5 ? '不到 5 位' : `${n} 位以上`)

/** 換類型時會受影響的。 */
export const resetBy = (uses: Use[]) => uses.flatMap((u): Use[] => {
  if (u.through !== undefined || u.kind === 'field' || u.kind === 'ask' || u.kind === 'gate') return []
  const how = u.kind === 'automation' || u.kind === 'measure' ? u.how : u.how.filter((h) => RESET.includes(h))
  return how.length || u.kind === 'across' ? [{ ...u, how: how.length ? how : u.how }] : []
})
export const outsiders = (i: Impact) => i.readers.length + i.unseen.ai
export const isUsed = (i: Impact) => !!(i.uses.length || i.readers.length || i.unseen.mine || i.unseen.ai || i.unseen.other)

export type PlanAction = 'delete' | 'rename' | 'kind'
/** 先告訴同事之後要怎麼改；on 是哪一天，沒寫就是最近。 */
export interface NewPlan { action: PlanAction; to?: string; on?: string; note?: string }
/** 已經送出的；people 是告訴了幾位（級距）。 */
export interface Plan extends NewPlan { at: string; by: string | null; people: number }
/** 收到的人看到的。done 是已經改了。 */
export interface PlanNotice extends NewPlan { id: string; table: string; field: string; by: string | null; at: string; done: boolean }

const day = (on: string) => on.slice(5).split('-').map(Number).join('/')
/** 收到的人看到的那一句。 */
export function planText({ action, to, on, done, table, field }: Pick<PlanNotice, 'action' | 'to' | 'on' | 'done' | 'table' | 'field'>) {
  const what = action === 'delete' ? '刪除' : action === 'rename' ? `改名成「${to}」` : '換成另一種類型'
  return `「${table}」的「${field}」${done ? '已經' : on ? `${day(on)} 要` : '最近要'}${what}`
}
export const MAX_PLAN_NOTE = 100
