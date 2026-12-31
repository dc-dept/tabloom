import { useEffect, useState } from 'react'
import { SIDE, type Display } from '../../../shared/account/theme.ts'
import { account } from '../api.ts'
import { show, useLook } from '../account/theme.ts'
import { track } from './track.ts'

/** 拖到比這還窄就收起來。 */
const SHUT = 130
const scale = () => Number(document.documentElement.style.getPropertyValue('--fs')) || 1
const within = (width: number) => Math.round(Math.max(SIDE.min, Math.min(SIDE.max, width)))

/** 左側欄的寬度與收起，跟著帳號，換一台電腦也一樣。存不了就只影響這一次，不必打斷人。 */
function useSide() {
  const { display } = useLook()
  const set = (part: Pick<Display, 'side' | 'sideShut'>, keep = true) => {
    const next = { ...display, ...part }
    show({ display: next })
    if (keep) account.saveDisplay(next).catch(() => {})
  }
  return { width: display.side ?? SIDE.usual, shut: !!display.sideShut, set }
}

/** 收起或打開左側欄；Ctrl+\ 也可以。 */
export function SideToggle() {
  const { shut, set } = useSide()
  const text = shut ? '打開左側欄' : '隱藏左側欄'
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); set({ sideShut: !shut }) } }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })
  return <button className="side-toggle" aria-label={text} title={`${text}（Ctrl+\\）`} aria-expanded={!shut} onClick={() => set({ sideShut: !shut })}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden><path d="M4 5h16v14H4zM9.500 5v14" /></svg>
  </button>
}

/** 左側欄右邊的邊界：拖曳改寬窄，按兩下剛好放得下最長的名稱，鍵盤用左右鍵。 */
export function SideGrip() {
  const { width, shut, set } = useSide()
  const [moving, setMoving] = useState(false)
  // 工具列放不放得下看的是右邊剩多少，不是視窗多寬。
  useEffect(() => {
    const main = document.querySelector('.app > main')
    if (!main) return
    const watch = new ResizeObserver(() => document.documentElement.toggleAttribute('data-tight', innerWidth > 760 && main.clientWidth < 1120 * scale()))
    watch.observe(main)
    return () => watch.disconnect()
  }, [])
  const start = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    let to = { side: width, sideShut: shut }, moved = false
    const x = e.clientX, edge = e.currentTarget.parentElement!.getBoundingClientRect().right
    setMoving(true)
    track((m) => {
      if (!moved && Math.abs(m.clientX - x) < 3) return
      moved = true
      const next = (edge + m.clientX - x) / scale()
      // 收起時記住原本的寬度，打開才會回到同樣的地方。
      to = next < SHUT ? { side: width, sideShut: true } : { side: within(next), sideShut: false }
      set(to, false)
    }, (done) => { setMoving(false); if (moved) set(done ? to : { side: width, sideShut: shut }, done) })
  }
  const fit = () => {
    const over = [...document.querySelectorAll<HTMLElement>('.side-tables .ellipsis')].map((el) => el.scrollWidth - el.clientWidth)
    const more = Math.max(0, ...over)
    set({ side: more ? within(width + more / scale() + 2) : SIDE.usual, sideShut: false })
  }
  const press = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
    if (!step) return
    e.preventDefault()
    set(shut ? { sideShut: step < 0 } : width + step < SIDE.min ? { sideShut: true } : { side: within(width + step) })
  }
  return <div className="side-grip" role="separator" tabIndex={0} aria-label="左側欄的寬度" aria-orientation="vertical" aria-valuemin={SIDE.min} aria-valuemax={SIDE.max} aria-valuenow={shut ? 0 : width}
    title="拖曳改寬窄，按兩下剛好放得下名稱" data-moving={moving || undefined} onPointerDown={start} onDoubleClick={fit} onKeyDown={press} />
}
