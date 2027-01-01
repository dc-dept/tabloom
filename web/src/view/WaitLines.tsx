import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Hint } from '../ui/ui.tsx'
import { floorOf } from '../ui/phone.ts'

export interface Point { x: number; y: number }
/** 圖上的一條先後：from 做完，to 才開始。points 是折線的每個轉角。 */
/** 兩件怎麼接：after 是前面做完、後面才開始；start 是跟著開始；end 是跟著做完。 */
export type How = 'after' | 'start' | 'end'
export type Side = 'start' | 'end'
/** 每一種接法接在哪一端，以及記在哪一欄。 */
export const HOWS: Record<How, { name: string; from: Side; to: Side; field: string; labels: [string, string] }> = {
  after: { name: '一件接一件', from: 'end', to: 'start', field: '要等哪幾件', labels: ['先做', '做完才開始'] },
  start: { name: '一起開始', from: 'start', to: 'start', field: '跟著開始', labels: ['先開始', '跟著開始'] },
  end: { name: '一起做完', from: 'end', to: 'end', field: '跟著做完', labels: ['先做完', '跟著做完'] },
}
/** 從 a 的哪一端拉到 b 的哪一端，是哪一種接法。從頭拉到另一件的尾，就是那一件做完才開始自己。 */
export const joinOf = <T,>(a: T, from: Side, b: T, to: Side): { from: T; to: T; how: How } =>
  from === to ? { from: a, to: b, how: from } : from === 'end' ? { from: a, to: b, how: 'after' } : { from: b, to: a, how: 'after' }
/** 這條線的意思，寫給人看的。 */
export const sayLine = (from: string, to: string, how: How) => (how === 'after' ? `「${to}」要等「${from}」` : `「${to}」跟著「${from}」${how === 'start' ? '開始' : '做完'}`)
/** 三種接法的小圖：兩條橫條和中間的線。 */
const HowPic = ({ how }: { how: How }) => <svg viewBox="0 0 44 24" width="44" height="24" aria-hidden><rect x="6" y="2" width="18" height="6" rx="2" /><rect x={how === 'after' ? 24 : how === 'start' ? 6 : 16} y="16" width={how === 'end' ? 8 : 14} height="6" rx="2" /><path d={how === 'after' ? 'M24 5h4v7H20v7h4' : how === 'start' ? 'M6 5H2v14h4' : 'M24 5h5v14h-5'} /></svg>

export interface WaitLine { key: string; how: How; from: string; to: string; names: [from: string, to: string]; points: Point[]; bad: boolean }

export const pathOf = (points: Point[]) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('')

/** 線只有一兩個像素寬，靠近到這個距離就算點到；手指比較粗。 */
const REACH = { mouse: 6, touch: 10 }

/** 離這一點夠近的線，最近的在前面。用算的而不是看點到哪個元素，疊在一起或被文字蓋住的才找得到。 */
export function linesAt<T extends Pick<WaitLine, 'points'>>(lines: T[], at: Point, touch = false): T[] {
  const reach = touch ? REACH.touch : REACH.mouse
  return lines.map((l) => ({ l, d: awayFrom(l, at) })).filter((x) => x.d <= reach).toSorted((a, b) => a.d - b.d).map((x) => x.l)
}

/** 這一點離線多遠。 */
export function awayFrom(l: Pick<WaitLine, 'points'>, at: Point) {
  return Math.min(...l.points.slice(1).map((b, i) => {
    const a = l.points[i]!, [dx, dy] = [b.x - a.x, b.y - a.y], size = dx * dx + dy * dy
    const t = size ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / size)) : 0
    return Math.hypot(at.x - a.x - t * dx, at.y - a.y - t * dy)
  }))
}

/** 點一條線：改接到別件、前後對調，或刪掉。好幾條疊在一起時先挑一條。 */
export function LineCard({ lines, bars, at, locked, onPick, onPoint, onSave, onRemove, onClose }: {
  lines: WaitLine[]; /** 可以改接的每一件。 */ bars: { id: string; name: string; when: string }[]; at: Point
  /** 不能改的原因；可以改時是空的。 */ locked?: string
  onPick: (key: string) => void; /** 清單上指著哪一條，圖上跟著標出來。 */ onPoint: (key: string | null) => void
  /** 沒有存成時回傳原因，或 false（原因已經在別處說了）。 */ onSave: (from: string, to: string, how: How) => Promise<string | boolean>; onRemove: () => Promise<string | boolean>; onClose: () => void
}) {
  const one = lines.length === 1 ? lines[0]! : null
  const [ends, setEnds] = useState({ from: one?.from ?? '', to: one?.to ?? '' }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { if (one) setEnds({ from: one.from, to: one.to }); setError('') }, [one?.key])
  const box = useRef<HTMLFormElement>(null), [place, setPlace] = useState({ left: at.x, top: at.y })
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect()
    // 手機上小卡片幾乎和畫面一樣寬，放到另外半邊，才看得到選的是哪一條。
    if (innerWidth < 700) return setPlace({ left: (innerWidth - width) / 2, top: at.y > innerHeight / 2 ? 8 : Math.min(innerHeight - height - 76, floorOf() - height - 12) })
    setPlace({ left: Math.max(8, Math.min(at.x + 12, innerWidth - width - 12)), top: Math.max(8, at.y + 20 + height > innerHeight ? at.y - height - 20 : at.y + 20) })
  }, [at, one?.key, error])
  // 選到就能直接按 Delete、Esc 或 Tab。
  useEffect(() => { box.current!.focus({ preventScroll: true }) }, [one?.key])
  useEffect(() => {
    const away = (e: PointerEvent) => { const to = e.target as Element; if (!box.current?.contains(to) && !to.closest?.('.time-end')) onClose() }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])
  const run = (work: Promise<string | boolean>) => { setBusy(true); setError(''); void work.then((ok) => { setBusy(false); if (ok === true) onClose(); else if (ok) setError(ok) }) }
  const changed = !!one && (ends.from !== one.from || ends.to !== one.to), can = !!one && !locked && !busy
  const choose = (side: 'from' | 'to', label: string) => (
    <div className="bar-line"><label htmlFor={`line-${side}`}>{label}</label>
      <select id={`line-${side}`} value={ends[side]} disabled={busy} onChange={(e) => { setError(''); setEnds({ ...ends, [side]: e.target.value }) }}>{bars.map((b) => <option key={b.id} value={b.id}>{b.name}（{b.when}）</option>)}</select></div>
  )
  return (
    <form className="bar-card line-card" ref={box} tabIndex={-1} style={place} aria-label={one ? sayLine(one.names[0], one.names[1], one.how) : '要改哪一條線'}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose() }
        if (can && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); run(onRemove()) }
      }}
      onSubmit={(e) => { e.preventDefault(); if (can && changed) run(onSave(ends.from, ends.to, one.how)) }}>
      <header><strong>{!one ? `這裡有 ${lines.length} 條線，要改哪一條？` : locked ? '先後' : '改這條線'}</strong><button type="button" className="icon" aria-label="關閉" onClick={onClose}>✕</button></header>
      {!one ? <ul className="line-list">{lines.map((l) => <li key={l.key}><button type="button" onClick={() => onPick(l.key)} onPointerEnter={() => onPoint(l.key)} onPointerLeave={() => onPoint(null)} onFocus={() => onPoint(l.key)} onBlur={() => onPoint(null)}>{l.names[0]} → {l.names[1]}</button></li>)}</ul>
        : locked ? <><p>{one.how === 'after' ? `「${one.names[0]}」做完，才開始「${one.names[1]}」。` : `${sayLine(one.names[0], one.names[1], one.how)}。`}</p><Hint>{locked}</Hint></>
        : <>{choose('from', HOWS[one.how].labels[0])}{choose('to', HOWS[one.how].labels[1])}
          <div className="line-how" role="group" aria-label="怎麼接">{(Object.keys(HOWS) as How[]).map((h) => <button key={h} type="button" aria-pressed={one.how === h} disabled={busy} onClick={() => { if (one.how !== h) run(onSave(ends.from, ends.to, h)) }}><HowPic how={h} />{HOWS[h].name}</button>)}</div></>}
      {one?.bad && !changed && <p className="line-bad">{one.how === 'after' ? `「${one.names[1]}」開始時，「${one.names[0]}」還沒做完。` : `「${one.names[1]}」比「${one.names[0]}」還早${one.how === 'start' ? '開始' : '做完'}。`}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {one && !locked && <div className="actions">
        <button type="button" className="line-cut" disabled={busy} onClick={() => run(onRemove())}>✕ 刪掉這條線</button>
        <span>{!changed && <button type="button" disabled={busy} onClick={() => run(onSave(one.to, one.from, one.how))}>前後對調</button>}
        {changed && <button className="primary" disabled={busy}>儲存</button>}</span>
      </div>}
    </form>
  )
}
