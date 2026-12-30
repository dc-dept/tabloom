import { isBorrowed, type Field } from './types.ts'

// AI 看一欄自由填寫的文字，照一次指示產生好幾欄不同面向的內容，之後就能篩選、分組和畫圖。

/** 一次最多產生幾欄、每欄幾個選項。 */
export const MAX_MADE = 5, MAX_MADE_OPTIONS = 12
/** 先看幾筆，以及一次填幾筆；填到一半可以停，已經填好的留著。 */
export const TRY_ROWS = 5, FILL_ROWS = 20
/** 修改紀錄上寫是誰改的；開頭的空白讓它不會和金鑰的名稱一樣。 */
export const MADE_VIA = ' AI 看原文填的'

/** 能拿來給 AI 看的：自己打的文字，不能是算出來、帶出來或 AI 產生的。 */
export const canProject = (f: Field) => (f.kind === 'text' || f.kind === 'longtext') && !f.primaryKey && !f.formula && !isBorrowed(f) && !f.cell && !f.ai

/** 要產生的一欄。有選項的只能填其中一個；沒有選項的是一句短的文字。 */
export interface MadeField { name: string; options: string[] }
/** value 是 null 表示原文看不出來；quote 是依據原文的哪幾個字。 */
export interface MadeCell { value: string | null; quote?: string }

/** 存起來的設定；key 改名後不變。 */
export interface Projection { id: string; table: string; field: string; instruction: string; outputs: { key: number; name: string }[] }

export interface ProjectionTry { fields: MadeField[]; rows: { id: string; text: string; cells: MadeCell[] }[]; /** 有原文可以看的一共幾筆。 */ total: number }
/** 給畫面看的狀態。waiting 是還沒填的，stale 是原文或指示後來改過、要重算的；只有能調整表格的人才有指示與筆數。 */
export interface ProjectionState { id: string; from: string; fields: string[]; instruction?: string; waiting?: number; stale?: number }
/** 哪幾筆的哪幾欄現在還是 AI 填的；stale 是填好以後原文改過。 */
export interface MadeMarks { list: ProjectionState[]; rows: Record<string, { made: string[]; stale: string[] }> }
/** next 是接著從哪一筆之後找，null 是都填完了。unknown 是看不出來、留空白的格數。 */
export interface FillResult { filled: number; unknown: number; next: string | null }
