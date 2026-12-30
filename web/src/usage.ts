import { useEffect } from 'react'
import { sessionHeader } from './hosted.ts'
import { touring } from './touring.ts'
import { CLICKS, type UsageItem } from '../../shared/usage.ts'

// 記下哪個功能用了幾次、每個畫面停留多久，隔一陣子一起送出；不包含是誰，也不包含資料內容。
const waiting = new Map<string, UsageItem>()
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
  if (!touring.now) dispatchEvent(new CustomEvent(USED, { detail: event }))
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
