// 大家的意見：同事在 tabloom 裡寫，或由其他系統送進來；管理員決定改不改，並回覆提的人。前後端共用。
import { CLICKS, SCREENS, TASKS } from './usage.ts'

export type FeedbackState = 'new' | 'planned' | 'done' | 'declined'
/** 提的人看到的說法。 */
export const STATES: Record<FeedbackState, string> = { new: '收到了', planned: '會改', done: '改好了', declined: '這次不改' }
export type Verdict = Exclude<FeedbackState, 'new'>
/** 還沒有的新功能（提的人自己選「許願」）、要改做法的，和把現有的磨順的；後兩種由管理員分。 */
export type FeedbackKind = 'wish' | 'change' | 'polish'
export const KINDS: Record<FeedbackKind, string> = { wish: '新功能', change: '需求變更', polish: '細節打磨' }

export const MAX_SHOTS = 3
export const MAX_FEEDBACK = 2000
export const MAX_REPLY = 1000
/** 附上最近用過的幾個功能；自己寫的要留位置給它。 */
export const MAX_TRAIL = 4
export const MAX_WRITTEN = MAX_FEEDBACK - 500
/** 逛幾頁一起送時，最多幾個畫面；每個畫面是一則。 */
export const MAX_SCREENS = 6
/** 改好以後的畫面，和提的人附的放在一起，用這個編號。 */
export const AFTER = 9
/** 還沒解決時補一句，最多幾個字。 */
export const MAX_MORE = 300

const stepName = (event: string) => { const [kind, key = ''] = event.split('.'); return (kind === 'screen' ? SCREENS : kind === 'open' ? TASKS : CLICKS)[key] }
/** 附在意見後面的一句，site 是布在哪裡（部署時取的名字）；讓看的人知道卡在哪裡；只有畫面與功能的名稱，不含表格名稱與內容。送出前的畫面顯示的也是這一句。 */
export function contextOf(screen: string, steps: string[], version: string | null, site: string | null = null) {
  const names = steps.map(stepName).filter(Boolean)
  return `（在「${SCREENS[screen] ?? screen}」${names.length ? `，剛才用過：${names.join('、')}` : ''}${site || version ? `，${[site, version && `tabloom ${version.slice(0, 40)}`].filter(Boolean).join('的 ')}` : ''}）`
}

const ROUND = '①②③④⑤⑥⑦⑧⑨⑩'
export const MAX_MARKS = ROUND.length
/** 一個畫面寫成一段文字：圈了哪裡、每一處寫了什麼，再接上他寫的。圖上的編號和這裡一樣。 */
export const writtenOf = (marks: { part: string | null; note: string }[], text: string) =>
  [marks.map((m, i) => `${ROUND[i]} ${[m.part, m.note.trim()].filter(Boolean).join('：') || '圈起來的地方'}`).join('\n'), text.trim()].filter(Boolean).join('\n\n')

/** 許願寫成一段文字：先寫想完成的事，再寫現在怎麼做，才判斷得出要不要做、怎麼做。 */
export const wishOf = (goal: string, now: string) => `許願新功能：${goal.trim()}${now.trim() && `\n現在怎麼做：${now.trim()}`}`

/** 送出之後：pool 是放進收需求的服務了，link 是打開那一份的網址；missed 是那邊沒有收到，改由 tabloom 收。 */
export interface Said { pool?: { link: string | null }; missed?: true }
/** 在收需求的服務裡，自己送出過的一件。waiting 是在等他回覆。 */
export interface Wish { title: string; on: string; progress: string; waiting: boolean }
export interface Voices { mine: MyFeedback[]; waiting: number; /** 收需求的服務叫什麼；沒有接是 null。 */ pool: string | null; version: string | null; /** 布在哪裡；部署時沒有取名字是 null。 */ site: string | null; /** 只有管理員有：幾張待辦等他決定、是不是該整理了。 */ todos?: number; due?: true }

/** 自己提過的。fresh 是有還沒看過的回覆。 */
export interface MyFeedback { id: string; text: string; at: string; shots: number; state: FeedbackState; reply: string | null; repliedAt: string | null; fresh: boolean; /** 附了改好以後的畫面。 */ after: boolean; /** 在哪一版改好的。 */ fixedIn: string | null; /** 提的人說解決了沒；還沒說是 null。 */ solved: boolean | null; /** 同意把整理過的標題給大家看。 */ open: boolean }
/** source 是送進來的系統，reporter 是那個系統說的提的人；在 tabloom 裡寫的兩個都沒有。 */
export interface Feedback extends Omit<MyFeedback, 'fresh'> { /** 放在哪一張待辦。 */ todo: string | null; screen: string | null; email: string | null; source: string | null; reporter: string | null; kind: FeedbackKind | null }
/** 只能送意見進來的金鑰，給其他系統用。 */
export interface FeedbackKey { id: string; name: string; usedAt: string | null }
export interface Inbox { items: Feedback[]; keys: FeedbackKey[]; todos: FeedbackTodo[]; /** 誰的 AI 在整理；沒有打開是 null。 */ sorter: Sorter | null }

/** 同一件事的意見合成的一張待辦，由管理員的 AI 整理，管理員決定做不做。state 是決定的結果，底下又有新的意見時仍留著。標題之後可能給同事看，不寫人名與資料內容。 */
export interface FeedbackTodo { id: string; title: string; kind: FeedbackKind; why: string; /** 擬好的回覆；決定之後是真的送出的那一句。 */ reply: string; advice: 'do' | 'skip'; state: FeedbackState; fixedIn: string | null; /** 有幾個人想要。 */ wants: number; /** 大家現在看得到；null 是提的人都沒有同意公開。 */ shown: boolean | null }
/** 大家看得到的一件：只有標題、分類與進度。wants 是有幾個人想要，thanks 是做出來以後要感謝的人。 */
export interface Idea { id: string; title: string; kind: FeedbackKind; state: FeedbackState; fixedIn: string | null; wants: number; wanted: boolean; /** 自己也提過這一件。 */ mine: boolean; thanks: string[] }
/** count 是他提的做出來幾件；一樣多的名次相同。 */
export interface Thanked { place: number; name: string; count: number }
export interface Ideas { items: Idea[]; /** 這一季。 */ quarter: Thanked[]; ever: Thanked[] }
export interface Sorter { who: string; mine: boolean; sortedAt: string | null; unsorted: number; /** 滿一週，又有還沒整理的。 */ due: boolean }
/** 幾天整理一次；AI 一次讀幾則。 */
export const SORT_DAYS = 7, FEEDBACK_BATCH = 100
export const MAX_TODO = 40
/** 要對自己的 AI 說的話。 */
export const SORT_NOW = '請用 tabloom 的 sort_feedback 整理大家的意見，做完告訴我有幾張待辦等我決定。'
export const SORT_WEEKLY = `每週一早上 9 點做一次：${SORT_NOW}`
/** 這張待辦要回覆哪幾則：還沒回覆的；都回覆過時，除了他說解決了的都算。 */
export const askedIn = (items: Feedback[], todo: string) => {
  const all = items.filter((f) => f.todo === todo), fresh = all.filter((f) => f.state === 'new')
  return fresh.length ? fresh : all.filter((f) => f.solved !== true)
}

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
export const withoutEmail = (text: string) => text.replace(EMAIL, '（email）')
export const placeOf = (f: Pick<Feedback, 'screen' | 'source'>) => (f.source !== null ? `從「${f.source}」送來` : `在「${SCREENS[f.screen ?? ''] ?? f.screen}」`)

const titled = (todos: FeedbackTodo[], f: Feedback) => { const t = todos.find((x) => x.id === f.todo); return t ? `，待辦「${withoutEmail(t.title)}」` : '' }
/** 交給開發的文字：不附截圖，也不寫是誰提的；內文裡的 email 先拿掉，其他的由管理員自己看過。 */
export const briefOf = (items: Feedback[], todos: FeedbackTodo[] = []) => [
  `tabloom 使用者提的 ${items.length} 則意見。請依 docs/feedback.md 判斷每一則該不該做，再照裡面的格式寫回覆。`,
  ...items.map((f) => `#${f.id}（${f.at.slice(0, 10)}，${f.source === null ? placeOf(f) : '從其他系統送來'}${f.kind ? `，${KINDS[f.kind]}` : ''}${f.solved === false ? '，改過一次但他說還沒解決' : ''}${f.shots ? `，有 ${f.shots} 張截圖沒有附上` : ''}${titled(todos, f)}）\n${withoutEmail(f.text)}`),
].join('\n\n')

export interface ParsedAnswer { id: string; state: Verdict; reply: string }
/** 讀開發寫回來的「#12 會改：下個月會加上」，一則一行；其他的字略過。 */
export function answersIn(text: string): ParsedAnswer[] {
  const found = new Map<string, ParsedAnswer>()
  for (const line of text.split('\n')) {
    const m = /^[\s*-]*#(\d{1,18})\**\s*(會改|改好了|這次不改)\**\s*[：:]\s*(.*\S)\s*$/.exec(line)
    const state = m && (Object.keys(STATES) as FeedbackState[]).find((s) => STATES[s] === m[2])
    if (state && state !== 'new') found.set(m[1]!, { id: m[1]!, state, reply: m[3]!.slice(0, MAX_REPLY) })
  }
  return [...found.values()]
}
