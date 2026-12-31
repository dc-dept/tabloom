import { useEffect, useLayoutEffect } from 'react'
import { sessionHeader } from './hosted.ts'
import { touring } from '../learn/touring.ts'
import { MAX_TRAIL, plainError } from '../../../shared/platform/feedback.ts'
import { CLICKS, DOING, type UsageItem } from '../../../shared/platform/usage.ts'

// 記下哪個功能用了幾次、每個畫面停留多久，隔一陣子一起送出；不包含是誰，也不包含資料內容。
const waiting = new Map<string, UsageItem>()
/** 最近用過的，新的在後面；給意見時附上，才知道卡在哪裡。 */
let steps: string[] = []
export const recentSteps = (now: string) => steps.filter((s) => s !== `screen.${now}`).slice(-MAX_TRAIL)
/** 剛跳出過的說明，過一會兒就不算；只在這一頁的記憶體裡，給意見時附上。 */
let failed = { at: 0, text: '' }
const RECENT = 10 * 60_000
export const recentError = () => (Date.now() - failed.at < RECENT ? failed.text : '')
/** code 與 request 查得到伺服器的紀錄，不是資料。 */
export const noteError = (text: string, code = '', request = '') => { failed = { at: Date.now(), text: [plainError(text), code && `代碼 ${code}`, request && `編號 ${request.slice(0, 40)}`].filter(Boolean).join('，') } }
function add(event: string, n: number, seconds: number) {
  // 導讀自動打開的不算有人用。
  if (touring.now) return
  const now = waiting.get(event) ?? { event, n: 0, seconds: 0 }
  waiting.set(event, { event, n: now.n + n, seconds: now.seconds + seconds })
}
/** 用到某個功能時也說一聲，第一次用的人才看得到相關的導讀。 */
export const USED = 'tabloom:used'
export const used = (event: string) => {
  add(event, 1, 0)
  if (touring.now) return
  steps = [...steps.filter((s) => s !== event), event].slice(-MAX_TRAIL - 1)
  dispatchEvent(new CustomEvent(USED, { detail: event }))
}

/** 正在做、打開過的功能。 */
const open = new Map<string, string>()
/** 打開一個功能；回傳關掉時要做的。 */
export function begin(task: string) {
  if (touring.now) return () => {}
  used(`open.${task}`)
  const visit = Math.random().toString(36).slice(2, 14) || '0'
  open.set(task, visit)
  return () => { if (open.get(task) === visit) open.delete(task) }
}
export const finish = (task: string) => { open.delete(task) }
/** 請求要帶的內容，讓伺服器分得出是哪一次打開做完的。 */
export const doingHeader = (): Record<string, string> => (open.size ? { [DOING]: [...open].map(([task, visit]) => `${task}.${visit}`).join(',') } : {})
/** 開著的時候算在做這件事。 */
export function useDoing(task: string | undefined, on = true) {
  useLayoutEffect(() => (task && on ? begin(task) : undefined), [task, on])
}

let screen = ''
export const currentScreen = () => screen
let active = 0

export async function send() {
  if (!waiting.size) return
  const items = [...waiting.values()]
  waiting.clear()
  // 統計失敗不能影響使用。離開頁面時也要送得出去。
  await fetch('api/usage', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', ...sessionHeader() }, body: JSON.stringify({ items }) }).catch(() => {})
}

const TICK = 5
function start() {
  const touch = () => { active = performance.now() }
  const click = (e: MouseEvent) => {
    const button = (e.target as Element).closest?.<HTMLElement>('[data-use], [data-guide]')
    const key = button?.dataset.use ?? button?.dataset.guide
    if (key && Object.hasOwn(CLICKS, key)) used(`click.${key}`)
  }
  const hide = () => { if (document.hidden) void send() }
  // 放著不動超過一分鐘就不算停留。
  const tick = setInterval(() => { if (screen && !document.hidden && performance.now() - active < 60_000) add(`screen.${screen}`, 0, TICK) }, TICK * 1000)
  const flush = setInterval(() => void send(), 30_000)
  for (const type of ['pointerdown', 'keydown', 'wheel', 'pointermove'] as const) addEventListener(type, touch, { capture: true, passive: true })
  document.addEventListener('click', click, true)
  document.addEventListener('visibilitychange', hide)
  return () => {
    clearInterval(tick)
    clearInterval(flush)
    for (const type of ['pointerdown', 'keydown', 'wheel', 'pointermove'] as const) removeEventListener(type, touch, true)
    document.removeEventListener('click', click, true)
    document.removeEventListener('visibilitychange', hide)
    waiting.clear()
    open.clear()
  }
}

/** 登入後開始統計；now 是現在的畫面。 */
export function useUsage(now: string | null) {
  useEffect(start, [])
  useEffect(() => {
    screen = now ?? ''
    active = performance.now()
    if (now) used(`screen.${now}`)
  }, [now])
}
