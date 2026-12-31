import type { Reminder } from '../types.ts'
import type { Readers } from './readers.ts'

// 接手一張表的人要知道的：誰在用、固定要做什麼、還有什麼沒處理。全部由現有的紀錄整理，不用原本的人另外寫。

/** 往回看幾個星期。 */
export const WEEKS = 26
/** 這麼多天沒進來，就問要不要換人負責。 */
export const AWAY_DAYS = 60
/** 說「還是由他負責」之後，隔這麼多天才再問。 */
export const STAY_DAYS = 90

export interface Rhythm { every: 'day' | 'week' | 'month'; /** 多半在星期幾，0 是星期日。 */ weekday?: number; /** 多半在月初或月底。 */ part?: 'start' | 'end' }

/** 從有人改過的日子（YYYY-MM-DD，不重複）看出多久改一次；看不出來的不猜。 */
export function rhythmOf(days: string[]): Rhythm | null {
  const at = [...new Set(days)].sort().map((d) => new Date(`${d}T00:00:00Z`))
  if (at.length < 3) return null
  const gaps = at.slice(1).map((d, i) => (d.getTime() - at[i]!.getTime()) / 86_400_000).sort((a, b) => a - b)
  const gap = gaps[gaps.length >> 1]!, span = (at.at(-1)!.getTime() - at[0]!.getTime()) / 86_400_000
  // 剛建好那幾天集中改的，看不出之後多久一次。
  if (span < 14) return null
  const most = (key: (d: Date) => number) => {
    const n = new Map<number, number>()
    for (const d of at) n.set(key(d), (n.get(key(d)) ?? 0) + 1)
    const [value, count] = [...n].sort((a, b) => b[1] - a[1])[0]!
    return count >= at.length * 0.6 ? value : undefined
  }
  if (gap <= 3) return { every: 'day' }
  if (gap <= 10) { const weekday = most((d) => d.getUTCDay()); return { every: 'week', ...(weekday !== undefined && { weekday }) } }
  if (gap > 45) return null
  const part = most((d) => (d.getUTCDate() <= 7 ? 1 : d.getUTCDate() >= 24 ? 3 : 2))
  return { every: 'month', ...(part === 1 ? { part: 'start' } : part === 3 && { part: 'end' }) }
}

/** 自動在做的事。view 是哪一個畫面。 */
export interface Job {
  kind: 'automation' | 'report' | 'teams'; name: string; on: boolean; /** 沒有做成。 */ failed: boolean; view?: string
  /** 定時送出的：每週（day 是星期幾）或每月（day 是幾號）；teams 是每個工作天。 */
  when?: { every: 'week' | 'month' | 'workday'; day: number; hour: number }
}
export interface Guide {
  total: number
  /** 每個星期改了幾次，最後一個是這個星期。 */
  weeks: number[]
  rhythm: Rhythm | null
  /** 最常改的幾位；left 是已經離開或停用。others 是其他還有幾位。 */
  people: { email: string; n: number; left: boolean }[]
  others: number
  readers: Readers
  /** 讀得到這張表的 AI 與其他程式；只有管理者看得到名稱。 */
  programs: { names: string[]; count: number }
  jobs: Job[]
  /** 還沒處理的。reports 是同事說有錯的、approvals 是等同意的修改、fixes 是本人回覆要改的。 */
  todo: { reports: number; approvals: number; fixes: number; dues: Reminder[] }
}

/** 交到我手上、還沒看過的表；from 是原本負責的人。 */
export interface Handed { table: string; from: string | null }

/** 負責的人離開或很久沒進來的表。to 是建議接手的人：最近最常改的，沒有的話是管理者。 */
export interface Leaving { table: string; who: string; /** null 是已經離開；數字是幾天沒進來。 */ days: number | null; to: string; people: { email: string; n: number }[] }
/** 停用一個人之前，先看他負責什麼。 */
export interface Duties { databases: { name: string; /** 能接手的代理人。 */ deputy: string | null }[]; tables: number; /** more 是問的人看不到名稱的。 */ list: { database: string; tables: string[]; more: number }[] }
