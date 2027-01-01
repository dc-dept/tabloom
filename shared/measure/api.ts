import type { Clock } from '../types.ts'
import type { Condition, Recipe, Result, Scope } from './recipe.ts'

/** 一份算法裡可以改的內容；改了就是新的一版。 */
export interface Content { recipe: Recipe; /** 例如「元」。 */ unit: string; /** 不包含什麼、要注意什麼。 */ note: string; /** 大家也叫它。 */ also: string[] }
/** 只有自己看得到的說法。filters 是另外多加的條件，例如「我的實際工時」只算自己部門的。 */
export interface Word { word: string; measure: string; filters: Condition[]; /** false 是 AI 替他記的，他還沒確認，所以還不會用。 */ sure: boolean }
export interface MeasureItem extends Content {
  id: string; name: string
  /** 第幾版；0 是 AI 準備好、還沒有人確認的。 */
  n: number
  /** 用一句話說怎麼算。 */
  text: string
  by: string | null; at: string
  owner: string | null
  /** 用到的重要的表，負責人與他指定的代理人也能同意或反對。 */
  helpers: string[]
  /** change 是改了馬上生效，ask 是改了要等負責人，none 是只能看。 */
  can: 'change' | 'ask' | 'none'
  /** 有一個修改在等。 */
  waiting: boolean
  /** 等他決定或處理的有幾件。 */
  todo: number
  /** 用到的表或欄位已經不在，現在算不出來；只有能處理的人看得到。 */
  broken?: true
}
export interface Version extends Content { n: number; text: string; by: string | null; ai: boolean; why: string; at: string }
export type Held = 'worse' | 'broken'
export interface Change extends Content {
  id: string; /** 從第幾版改的。 */ base: number; text: string; by: string | null; ai: boolean; why: string; at: string
  /** auto 是三個工作天沒有人反對就換新；yes 是要有人按同意：用到重要的表，或 AI 替負責人提的。 */
  needs: 'auto' | 'yes'
  /** 到這個時候換新；沒有就是通知還沒有送到，還沒開始算。 */
  due: string | null
  /** 到期了但沒有換：改了以後，原本對的題目變錯，或算不出來。 */
  held: Held | null
  mine: boolean
  /** 他可以同意或反對。 */
  decide: boolean
}
/** 一個問題和它的正確答案；改算法時拿來重測。 */
export interface Check { id: string; scope: Scope; note: string; /** 應該是多少。 */ expected: string | null; /** open 是有人說不對、還沒處理；kept 是題目。 */ state: 'open' | 'kept'; by: string | null; ai: boolean; at: string }
export interface MeasureDetail extends MeasureItem {
  /** 新的在前；用到他看不到的資料的那幾版不列。 */
  versions: Version[]
  change: Change | null
  /** 有人提出修改，但用到他看不到的資料。 */
  unseen?: true
  /** 我提的上一次沒有換，以及為什麼。 */
  last: { state: 'refused' | 'stale'; said: string; at: string } | null
  checks: Check[]
  /** 他看到的不是全部，所以不能決定正確答案。 */
  partial: boolean
}
export interface Tested { id: string; scope: Scope; expected: string; now: string | null; next: string | null; wasRight: boolean; right: boolean }
export interface Compared { now: Result | null; next: Result; tests: Tested[]; /** 原本對、改了變錯的有幾題。 */ worse: number }
/** 從一句話聽出來的。unsure 是沒有用到的字。 */
export interface Heard { id: string; name: string; /** 他用的說法。 */ said: string; own: boolean; scope: Scope; unsure: string[]; result: Result; text: string; unit: string; percent?: true }

type New = Content & { name: string }
type Edit = Content & { base: number; why: string }
export interface MeasureApi {
  'GET /databases/:db/measures': { gives: { measures: MeasureItem[]; words: Word[]; canAdd: boolean } }
  'POST /databases/:db/measures': { sends: New; gives: { id: string } }
  'POST /databases/:db/measures/preview': { sends: { recipe: Recipe; scope: Scope; clock: Clock }; gives: { result: Result; text: string } }
  'POST /databases/:db/measures/ask': { sends: { text: string; clock: Clock }; gives: { heard: Heard | null } }
  'PUT /databases/:db/measures/words': { sends: { word: string; measure: string; filters: Condition[]; /** 改掉原本的哪一個。 */ was?: string } }
  'POST /databases/:db/measures/words/forget': { sends: { word: string } }
  'GET /databases/:db/measures/:id': { gives: MeasureDetail }
  'POST /databases/:db/measures/:id/work': { sends: { scope: Scope; clock: Clock }; gives: Result }
  'PUT /databases/:db/measures/:id': { sends: Edit; gives: { state: 'saved' } | { state: 'asked' } }
  'PATCH /databases/:db/measures/:id': { sends: { name?: string; owner?: string } }
  'DELETE /databases/:db/measures/:id': {}
  'POST /databases/:db/measures/:id/restore': {}
  'POST /databases/:db/measures/:id/compare': { sends: { scope: Scope; clock: Clock; /** 還沒有送出的改法；沒有就是比等著決定的那一個。 */ recipe?: Recipe }; gives: Compared }
  'POST /databases/:db/measures/:id/decide': { sends: { change: string; ok: boolean; said: string } }
  'POST /databases/:db/measures/:id/checks': { sends: { scope: Scope; expected: string | null; note: string } }
  'PUT /databases/:db/measures/:id/checks/:check': { sends: { expected: string } }
  'DELETE /databases/:db/measures/:id/checks/:check': {}
}
