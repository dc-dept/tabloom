import { isBorrowed, type Field } from '../types.ts'

// 從一欄自由填寫的文字，整理出好幾欄不同面向的內容，之後就能篩選、分組和畫圖。
// 在 tabloom 定好要哪幾欄；內容由維護的人的 AI 透過 MCP 送回來，他看過才寫入。tabloom 自己不接模型。

/** 一次最多多出幾欄、每欄幾個選項。 */
export const MAX_MADE = 5, MAX_MADE_OPTIONS = 12
/** AI 一次拿幾筆、送回幾筆；確認時一次列幾筆。 */
export const FILL_ROWS = 50, REVIEW_ROWS = 50
/** 沒有固定選項的，一句話最多幾個字。 */
export const MAX_SHORT = 100
/** 修改紀錄上寫是誰改的；開頭的空白讓它不會和金鑰的名稱一樣。 */
export const MADE_VIA = ' AI 看原文填的'

/** 能拿來整理的：自己打的文字，不能是算出來、帶出來或 AI 填的。 */
export const canProject = (f: Field) => (f.kind === 'text' || f.kind === 'longtext') && !f.primaryKey && !f.formula && !isBorrowed(f) && !f.cell && !f.ai

/** 要多出的一欄。有選項的只能填其中一個；沒有選項的是一句短的文字。 */
export interface MadeField { name: string; options: string[] }
/** value 是 null 表示原文看不出來；quote 是依據原文的哪幾個字。kept 是有人填過，不會動。 */
export interface MadeCell { value: string | null; quote?: string; kept?: boolean }

/** 存起來的設定；key 改名後不變。instruction 是怎麼判斷的說明，可以是空的。 */
export interface Projection { id: string; table: string; field: string; instruction: string; outputs: { key: number; name: string }[] }

/** 給畫面看的狀態。waiting 是還沒填的，stale 是原文或說明後來改過、要重填的，ready 是 AI 送回來、等人確認的；只有能調整表格的人才有說明與筆數。 */
export interface ProjectionState { id: string; from: string; fields: string[]; instruction?: string; waiting?: number; stale?: number; ready?: number }
/** 哪幾筆的哪幾欄現在還是 AI 填的；stale 是填好以後原文改過。 */
export interface MadeMarks { list: ProjectionState[]; rows: Record<string, { made: string[]; stale: string[] }> }
/** 等著確認的；cells 照 fields 的順序，total 是一共幾筆；seen 是他看到的是哪一份，按下時換了別份就不算。 */
export interface MadeAnswers { fields: string[]; total: number; rows: { id: string; seen: string; text: string; cells: MadeCell[] }[] }
/** 「要處理的」列出來的：哪張表、哪一組有幾筆等我確認。 */
export interface MadeReady { table: string; id: string; fields: string[]; ready: number }
/** 給 AI 的題目。 */
export interface ToFill { set: string; readFrom: string; how?: string; fields: { field: string; options?: string[] }[]; left: number }
/** AI 送回來的；value 是空字串表示看不出來。 */
export interface Filled { id: string; values: { field: string; value: string; quote?: string }[] }
