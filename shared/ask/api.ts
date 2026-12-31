import type { RowQuery } from '../row/api.ts'
import type { Answer, AnswerShown, AskPlan, Clock, FindResult, Narrowing, SavedQuestion } from '../types.ts'

export interface AskRequest {
  question: string
  /** 指定要問哪張表。 */
  table?: string
  /** 提問的人調整過的查詢；有的話就不再解讀問題。 */
  plan?: AskPlan
  /** 一次列出幾筆。 */
  limit?: number
  clock?: Clock
}

export interface AskApi {
  'POST /databases/:db/tables/:table/answer': { sends: { code: string }; gives: AnswerShown }
  'POST /databases/:db/find': { sends: { text: string; near?: boolean }; gives: FindResult }
  'POST /databases/:db/tables/:table/narrow': { sends: Pick<RowQuery, 'match' | 'filters' | 'search'> & { clock?: Clock }; gives: Narrowing[] }
  'POST /databases/:db/ask': { sends: AskRequest; gives: Answer }
  'POST /databases/:db/voice': { sends: { data: string; hint?: string }; gives: { text: string } }
  'GET /databases/:db/questions': { gives: SavedQuestion[] }
  'PUT /databases/:db/questions': { sends: SavedQuestion & { on: boolean } }
}
