import type { Grade, GradePolicy, Level } from '../database/grade.ts'

// 系統覺得敏感的欄位，由這張表的負責人確認。畫面與伺服器共用的形狀；怎麼判斷在 shared/database/grade.ts。

/** 一欄的建議與決定。decided 是負責人上次的決定，沒決定過是 null；ways 是這一欄做得到的。 */
export interface GradeAsk extends Pick<Grade, 'why' | 'look'> { name: string; level: Level; decided: Level | null; ways: Level[] }
/** pending 是建議遮住或看不到、負責人還沒決定的有幾欄。 */
export interface GradeAsks { fields: GradeAsk[]; pending: number }
/** 存好之後：changed 是有幾位（或幾個群組）看到的變了；skipped 是沒辦法照著做的，和原因。 */
export interface Graded { changed: number; skipped: { who: string; why: string }[] }
export type { GradePolicy, Level }

/** 建議遮住、但這一欄遮不了一部分時，改成看不到。 */
export const fitLevel = (level: Level, ways: Level[]): Level => (ways.includes(level) ? level : level === 'mask' ? 'hide' : level)

/** 回應的標頭：這次調整讓幾欄看起來敏感的欄位先對只能看的群組收起來了。內容是 CoveredNotice 的 JSON，再經過 encodeURIComponent。 */
export const COVERED_HEADER = 'x-tabloom-covered'
export interface CoveredNotice { count: number; first: { table: string; field: string; how: 'mask' | 'hide' } }
