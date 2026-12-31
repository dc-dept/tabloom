import type { Suspect } from '../types.ts'

// 團隊任務：一起把一張表可能有錯的處理完。只說全組做到哪裡，不說誰做了幾項。

/** 少於這麼多項，一個人順手就做完了，不必請大家。 */
export const LEAST = 5
/** 一次最多這麼多項，才看得到做完的一天。 */
export const MOST = 100
/** 放著沒做完的，過這麼多天就自己收掉，沒有人會被記一筆。 */
export const LASTS = 30
/** 完成後，還沒看到的人這幾天內打開都看得到。 */
export const TOLD = 14

/** 這兩種要先問清楚是誰改的，不是補一補就好。 */
export const joins = (kind: Suspect['kind']) => kind !== 'tug' && kind !== 'zeros'

export interface MissionItem { key: string; field: string; row: string; /** 這一筆叫什麼。 */ label: string }
export interface Mission {
  id: string
  table: string
  total: number
  left: number
  /** 每一種問題各剩幾項；說法和「可能有錯的」相同。 */
  parts: (Pick<Suspect, 'kind' | 'field' | 'other'> & { total: number; left: number })[]
  /** 還沒處理的。 */
  open: MissionItem[]
  /** 標了「查不到」，內容還沒改的；不說是誰標的。 */
  unknown: MissionItem[]
  done: boolean
  /** 他可以提早結束。 */
  mine: boolean
  /** 他收起來了，首頁不再出現。 */
  folded: boolean
}
