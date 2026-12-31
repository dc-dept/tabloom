import { useEffect, useRef, useState } from 'react'
import type { Chapter } from '../../../shared/learn/tour.ts'
import { HINTS } from './chapters.ts'
import { USED } from '../platform/usage.ts'

/** 提示過哪幾章、上一次是哪一天。只記在這個瀏覽器，沒記到頂多再提示一次。 */
const KEY = 'tabloom:nudged'
const read = (): { told: string[]; day: string } => { try { return { told: [], day: '', ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return { told: [], day: '' } } }
const SHOW = 15_000

/** 第一次用到某個功能時，在「怎麼用」旁邊提一次有哪一章可以看。每章只提一次，一天最多一次，不擋住正在做的事。 */
export function Nudge({ chapters, onTour }: { /** 還沒看過、而且這個人看得到的。 */ chapters: { id: Chapter; name: string; steps: unknown[] }[]; onTour: (chapter: Chapter) => void }) {
  const [waiting, setWaiting] = useState<Chapter | null>(null)
  const [shown, setShown] = useState<{ chapter: Chapter; right: number; top: number } | null>(null)
  const open = useRef(chapters)
  open.current = chapters
  useEffect(() => {
    const hear = (e: Event) => {
      const chapter = HINTS[(e as CustomEvent<string>).detail]
      if (chapter && open.current.some((c) => c.id === chapter)) setWaiting((now) => now ?? chapter)
    }
    addEventListener(USED, hear)
    return () => removeEventListener(USED, hear)
  }, [])
  useEffect(() => {
    if (!waiting) return
    const { told, day } = read(), today = new Date().toDateString()
    if (told.includes(waiting) || day === today) return setWaiting(null)
    // 等他把打開的視窗用完再提。
    const timer = setInterval(() => {
      if (document.querySelector('dialog[open], .popover')) return
      const help = [...document.querySelectorAll<HTMLElement>('.help-button')].find((e) => e.checkVisibility())
      if (!help) return
      const at = help.getBoundingClientRect()
      localStorage.setItem(KEY, JSON.stringify({ told: [...told, waiting], day: today }))
      setShown({ chapter: waiting, right: Math.max(8, Math.min(innerWidth - at.right, innerWidth - 268)), top: at.bottom + 8 })
      setWaiting(null)
    }, 400)
    return () => clearInterval(timer)
  }, [waiting])
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(null), SHOW)
    return () => clearTimeout(timer)
  }, [shown])
  const chapter = shown && chapters.find((c) => c.id === shown.chapter)
  return chapter && (
    <div className="nudge" role="status" style={{ right: shown.right, top: shown.top }}>
      <button className="link" onClick={() => { setShown(null); onTour(chapter.id) }}>帶我看「{chapter.name}」（{chapter.steps.length} 步）</button>
      <button className="icon" aria-label="不用了" onClick={() => setShown(null)}>✕</button>
    </div>
  )
}
