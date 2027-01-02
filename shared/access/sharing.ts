import type { Access } from '../types.ts'

// 一張表給誰看，由這張表的負責人決定，不用等資料庫的管理者。畫面與伺服器共用的形狀。

/** 有人想看一張他看不到的表。to 是同意之後開放給誰：他自己，或他所在的整個群組。 */
export interface SeeAsk { table: string; user: string; email: string; note: string; at: string; access: Access; to: string; group: { name: string; size: number } | null }
/** 調了部門或恢復帳號的人，原本看得到這張表，還要不要給他看。part 是他只看得到一部分。 */
export interface StillAsk { table: string; user: string; email: string; access: Access; why: 'moved' | 'back'; left: string[]; now: string[]; until: string; part: boolean }
/** 自己申請到哪裡了；同意之後表就出現在清單裡，所以這裡只有這兩種。 */
export interface MySee { table: string; state: 'waiting' | 'refused'; reply: string; by: string | null }
/** 系統覺得敏感、先對只能看的群組收起來，還沒有人決定過的欄位。 */
export interface CoveredAsk { table: string; fields: string[] }
export interface Sees { asked: SeeAsk[]; still: StillAsk[]; mine: MySee[]; covered?: CoveredAsk[] }
/** 負責人沒有回答，過這麼多天也請管理者看。 */
export const SEE_LATE_DAYS = 3
