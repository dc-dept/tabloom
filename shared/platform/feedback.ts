// 大家的意見：同事在 tabloom 裡寫，或由其他系統送進來；管理員決定改不改，並回覆提的人。前後端共用。
import { CLICKS, SCREENS, TASKS } from './usage.ts'

export type FeedbackState = 'new' | 'planned' | 'done' | 'declined'
/** 提的人看到的說法。 */
export const STATES: Record<FeedbackState, string> = { new: '收到了', planned: '會改', done: '改好了', declined: '這次不改' }
export type Verdict = Exclude<FeedbackState, 'new'>

export const MAX_SHOTS = 3
export const MAX_FEEDBACK = 2000
export const MAX_REPLY = 1000
/** 附上最近用過的幾個功能；自己寫的要留位置給它。 */
export const MAX_TRAIL = 4
export const MAX_WRITTEN = MAX_FEEDBACK - 200

const stepName = (event: string) => { const [kind, key = ''] = event.split('.'); return (kind === 'screen' ? SCREENS : kind === 'open' ? TASKS : CLICKS)[key] }
/** 附在意見後面的一句，讓看的人知道卡在哪裡；只有畫面與功能的名稱，不含表格名稱與內容。送出前的畫面顯示的也是這一句。 */
export function contextOf(screen: string, steps: string[], version: string | null) {
  const names = steps.map(stepName).filter(Boolean)
  return `（在「${SCREENS[screen] ?? screen}」${names.length ? `，剛才用過：${names.join('、')}` : ''}${version ? `，tabloom ${version.slice(0, 40)}` : ''}）`
}

/** 送出之後：pool 是放進收需求的服務了，link 是打開那一份的網址；missed 是那邊沒有收到，改由 tabloom 收。 */
export interface Said { pool?: { link: string | null }; missed?: true }
/** 在收需求的服務裡，自己送出過的一件。waiting 是在等他回覆。 */
export interface Wish { title: string; on: string; progress: string; waiting: boolean }
export interface Voices { mine: MyFeedback[]; waiting: number; /** 收需求的服務叫什麼；沒有接是 null。 */ pool: string | null; version: string | null }

/** 自己提過的。fresh 是有還沒看過的回覆。 */
export interface MyFeedback { id: string; text: string; at: string; shots: number; state: FeedbackState; reply: string | null; repliedAt: string | null; fresh: boolean }
/** source 是送進來的系統，reporter 是那個系統說的提的人；在 tabloom 裡寫的兩個都沒有。 */
export interface Feedback extends Omit<MyFeedback, 'fresh'> { screen: string | null; email: string | null; source: string | null; reporter: string | null }
/** 只能送意見進來的金鑰，給其他系統用。 */
export interface FeedbackKey { id: string; name: string; usedAt: string | null }
export interface Inbox { items: Feedback[]; keys: FeedbackKey[] }

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
export const placeOf = (f: Pick<Feedback, 'screen' | 'source'>) => (f.source !== null ? `從「${f.source}」送來` : `在「${SCREENS[f.screen ?? ''] ?? f.screen}」`)

/** 交給開發的文字：不附截圖，也不寫是誰提的；內文裡的 email 先拿掉，其他的由管理員自己看過。 */
export const briefOf = (items: Feedback[]) => [
  `tabloom 使用者提的 ${items.length} 則意見。請依 docs/feedback.md 判斷每一則該不該做，再照裡面的格式寫回覆。`,
  ...items.map((f) => `#${f.id}（${f.at.slice(0, 10)}，${f.source === null ? placeOf(f) : '從其他系統送來'}${f.shots ? `，有 ${f.shots} 張截圖沒有附上` : ''}）\n${f.text.replace(EMAIL, '（email）')}`),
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
