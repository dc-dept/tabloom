import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { DiagramPlaces } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { BOX, LABEL, labelsOf, lineKey, neighborsOf, placed, READABLE, routeAll, type Box, type Diagram as Arranged, type Edge, type Line } from './diagram.ts'
import { fieldIcon } from './format.ts'

export const keyOf = (e: Edge) => JSON.stringify([e.from, e.field])
/** 滑過的表格或線。 */
export type Focus = { table?: string; edge?: string } | null

/** 對齊格子，自己排也容易排整齊。 */
const STEP = 10
const [SMALLEST, LARGEST] = [0.2, 1.6]
const snap = (n: number) => Math.min(20_000, Math.max(0, Math.round(n / STEP) * STEP))

/** 可以拖曳與縮放的關係圖；自己排的位置跟著帳號。 */
export function Diagram({ diagram, near: center, focus, picked, line, open, onFocus, onPick, onLine, onToggle }: {
  diagram: Arranged; /** 一打開先看到哪一張；沒有就從連最多的開始。 */ near: string | null; focus: Focus; /** 點了哪一張；只亮出和它有關的。 */ picked: string | null; /** 點了哪一條線。 */ line: string | null; /** 列出欄位的表格。 */ open: ReadonlySet<string>
  onFocus: (f: Focus) => void; onPick: (table: string | null) => void; onLine: (l: Line) => void; onToggle: (table: string) => void
}) {
  const api = useApi()
  // null 表示還在讀，讀到了才畫，免得位置跳一下。
  const [places, setPlaces] = useState<DiagramPlaces | null>(null)
  const [before, setBefore] = useState<DiagramPlaces | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    api.places().then((p) => { if (current) setPlaces(p) }, () => { if (current) setPlaces({}) })
    return () => { current = false }
  }, [api])
  const shown = useMemo(() => placed(diagram, places ?? {}), [diagram, places])
  const { boxes, edges, lines, width, height } = shown
  const routes = useMemo(() => routeAll(shown), [shown])
  const own = !!places && diagram.boxes.some((b) => places[b.table.name])

  // 連按方向鍵時，停下來才存；離開這一頁前也要存好。
  const pending = useRef<{ next: DiagramPlaces; timer: ReturnType<typeof setTimeout> } | null>(null)
  const flush = () => {
    const p = pending.current
    if (!p) return
    clearTimeout(p.timer)
    pending.current = null
    api.place(p.next).then(() => setFailed(false), () => setFailed(true))
  }
  const save = (next: DiagramPlaces) => {
    setPlaces(next)
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = { next, timer: setTimeout(flush, 300) }
  }
  useEffect(() => flush, [api])
  /** 動了一張，其他的也停在 from 的位置，才不會跟著跑；往左或往上超出邊界時，其他的往另一邊讓出位置。 */
  const moved = (from: Box[], name: string, x: number, y: number): DiagramPlaces => {
    const [left, top] = [Math.min(0, x), Math.min(0, y)]
    return Object.fromEntries(from.map((b) => [b.table.name, b.table.name === name ? [snap(x - left), snap(y - top)] : [snap(b.x - left), snap(b.y - top)]]))
  }

  const view = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  // 縮放後，原本在 at 的內容要留在同一個地方。
  const keep = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const zoom = (to: number, at?: { x: number; y: number }) => {
    const v = view.current!, next = Math.min(LARGEST, Math.max(SMALLEST, to)), { x, y } = at ?? { x: v.clientWidth / 2, y: v.clientHeight / 2 }
    fitted.current = false
    keep.current = { x, y, left: (v.scrollLeft + x) / scale, top: (v.scrollTop + y) / scale }
    setScale(next)
  }
  useLayoutEffect(() => {
    const k = keep.current, v = view.current
    if (!k || !v) return
    v.scrollLeft = k.left * scale - k.x; v.scrollTop = k.top * scale - k.y
    keep.current = null
  }, [scale])
  /** 看得到全部時，搬動了也維持看得到全部，直到自己縮放；按過「全部看到」才會縮到字看不清楚。 */
  const fitted = useRef<false | 'open' | 'all'>(false)
  const whole = () => { const v = view.current!; return Math.max(SMALLEST, Math.min(1, v.clientWidth / width, v.clientHeight / height)) }
  const fit = () => { fitted.current = 'all'; setScale(whole()) }
  // 觸控板兩指縮放和 Ctrl 加滾輪；要擋掉瀏覽器自己的縮放，所以不能用 onWheel。
  const wheel = useRef<(e: WheelEvent) => void>(undefined)
  useEffect(() => { wheel.current = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const r = view.current!.getBoundingClientRect()
    zoom(scale * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 200), { x: e.clientX - r.left, y: e.clientY - r.top })
  } })
  const ready = places !== null
  useEffect(() => {
    const v = view.current, on = (e: WheelEvent) => wheel.current?.(e)
    v?.addEventListener('wheel', on, { passive: false })
    return () => v?.removeEventListener('wheel', on)
  }, [ready])

  const drag = useRef<{ name: string | null; x: number; y: number; left: number; top: number; from: Box[]; going: boolean; next?: DiagramPlaces } | null>(null)
  // 一打開字就要看得清楚；放不下整張圖時，從正在看的那張表開始，其他的拖著看。
  useLayoutEffect(() => {
    if (!ready) return
    const to = whole(), v = view.current!
    if (to >= READABLE) { fitted.current = 'open'; setScale(to); return }
    const links = (b: Box) => lines.filter((l) => l.from === b.table.name || l.to === b.table.name).length
    const b = boxes.find((x) => x.table.name === center) ?? boxes.reduce((a, x) => (links(x) > links(a) ? x : a))
    keep.current = { x: v.clientWidth / 2, y: v.clientHeight / 2, left: b.x + BOX.width / 2, top: b.y + b.height / 2 }
    setScale(READABLE)
  }, [ready])
  const [dropped, setDropped] = useState(0)
  useEffect(() => { if (fitted.current && !drag.current) setScale(fitted.current === 'all' ? whole() : Math.max(READABLE, whole())) }, [width, height, dropped])
  /** 剛拖完放開時，瀏覽器還會送出一次點擊。 */
  const justDragged = useRef(false)
  const start = (e: PointerEvent, name: string | null) => {
    if (e.button !== 0) return
    e.stopPropagation()
    justDragged.current = false
    // 手指在圖上滑是捲動；只有按著表格名稱才是移動。
    if (e.pointerType !== 'mouse' && !(name && (e.target as Element).closest('button'))) return
    const b = boxes.find((x) => x.table.name === name), v = view.current!
    drag.current = { name, x: e.clientX, y: e.clientY, left: b ? b.x : v.scrollLeft, top: b ? b.y : v.scrollTop, from: boxes, going: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.going && Math.hypot(dx, dy) < 5) return
    if (!d.going) { d.going = true; view.current!.setPointerCapture(e.pointerId) }
    if (d.name === null) { view.current!.scrollLeft = d.left - dx; view.current!.scrollTop = d.top - dy; return }
    d.next = moved(d.from, d.name, d.left + dx / scale, d.top + dy / scale)
    setPlaces(d.next)
  }
  const stop = () => {
    const d = drag.current
    drag.current = null
    if (!d?.going) return
    justDragged.current = true
    setTimeout(() => { justDragged.current = false })
    if (d.next) { setBefore(null); save(d.next); setDropped((n) => n + 1) }
  }
  const nudge = (e: KeyboardEvent, name: string) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], b = boxes.find((x) => x.table.name === name)!
    if (!by || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    setBefore(null); save(moved(boxes, name, b.x + by[0]! * STEP * 2, b.y + by[1]! * STEP * 2))
    const box = e.currentTarget.parentElement!
    requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }

  const near = useMemo(() => { const n = picked ? neighborsOf(picked, edges) : null; return n && new Set([picked!, ...n.to, ...n.from]) }, [picked, edges])
  const isOn = (l: Line) => line === lineKey(l) || [picked, focus?.table].some((t) => t && (t === l.from || t === l.to)) || l.fields.some((field) => focus?.edge === keyOf({ from: l.from, to: l.to, many: l.many, field }))
  const isDim = (l: Line) => picked !== null && l.from !== picked && l.to !== picked
  if (!ready) return null
  return (
    <>
      <div className="diagram-tools">
        <button aria-label="縮小" title="縮小" disabled={scale <= SMALLEST} onClick={() => zoom(scale / 1.25)}>－</button>
        <span aria-live="polite">{Math.round(scale * 100)}%</span>
        <button aria-label="放大" title="放大" disabled={scale >= LARGEST} onClick={() => zoom(scale * 1.25)}>＋</button>
        <button onClick={fit}>全部看到</button>
        {own && <button className="link" onClick={() => { setBefore(places); save({}) }}>排回原本的樣子</button>}
        {before && <span role="status">已排回原本的樣子　<button className="link" onClick={() => { save(before); setBefore(null) }}>復原</button></span>}
        {failed && <span className="error" role="alert">連不上伺服器，剛才排的位置還沒存好。<button className="link" onClick={() => save(places)}>再存一次</button></span>}
        <span className="hint" id="diagram-how">按一張表，只看和它有關的；按一條線，下面說明誰對誰。按住表名可以移動，位置會記住。</span>
      </div>
      <div className="diagram" ref={view} onPointerDown={(e) => start(e, null)} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}
        onClick={(e) => { if (!justDragged.current && !(e.target as Element).closest('.table-box, .edge-label, .edge-hit')) onPick(null) }}>
        <div style={{ width: width * scale, height: height * scale }}>
          <div className="diagram-canvas" style={{ width, height, transform: `scale(${scale})` }}>
            <svg width={width} height={height} aria-hidden>
              <defs>{['off', 'on'].map((k) => <marker key={k} id={`arrow-${k}`} data-on={k === 'on'} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L8 4 L0 8 Z" /></marker>)}</defs>
              {lines.map((l, i) => <path key={i} className="edge" data-on={isOn(l)} data-dim={isDim(l)} d={routes[i]!.path} markerEnd={`url(#arrow-${isOn(l) ? 'on' : 'off'})`} />)}
              {lines.map((l, i) => <path key={i} className="edge-hit" d={routes[i]!.path} onClick={() => { if (!justDragged.current) onLine(l) }} />)}
            </svg>
            {lines.map((l, i) => (
              <button key={i} className="edge-label" aria-pressed={line === lineKey(l)} aria-label={`${l.from}和${l.to}：${labelsOf(l).join('，')}`} onClick={() => { if (!justDragged.current) onLine(l) }} data-on={isOn(l)} data-dim={isDim(l)} title={l.fields.map((f) => `「${l.from}」的「${f}」`).join('、')} style={{ left: routes[i]!.x, top: routes[i]!.y, maxWidth: LABEL.width }}>
                {labelsOf(l).map((t) => <span key={t}>{t}</span>)}
              </button>
            ))}
            {boxes.map((b) => {
              const { name, labelField } = b.table, wide = open.has(name)
              return (
                <div key={name} className="table-box" style={{ left: b.x, top: b.y, width: BOX.width, height: b.height }} data-on={focus?.table === name || picked === name} data-dim={!!near && !near.has(name)} data-open={wide}
                  onPointerDown={(e) => start(e, name)} onMouseEnter={() => onFocus({ table: name })} onMouseLeave={() => onFocus(null)} onFocus={() => onFocus({ table: name })} onBlur={() => onFocus(null)}>
                  <button title={name} aria-describedby="diagram-how" aria-pressed={picked === name} style={{ height: BOX.head }} onClick={() => { if (!justDragged.current) onPick(picked === name ? null : name) }} onKeyDown={(e) => nudge(e, name)}><span>{name}</span></button>
                  <button className="icon" aria-label={`${wide ? '收起' : '看'}「${name}」的欄位`} title={wide ? '收起欄位' : '看欄位'} aria-expanded={wide} style={{ height: BOX.head }} onClick={() => { if (!justDragged.current) onToggle(name) }}>{wide ? '▴' : '▾'}</button>
                  {wide && <ul>
                    {b.fields.map((f) => <li key={f.name} style={{ height: BOX.row }} data-link={!!f.linkTable} data-name={f.name === labelField}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span><span className="ellipsis" title={f.name}>{f.name}</span></li>)}
                    {b.more > 0 && <li className="hint" style={{ height: BOX.row }}>還有 {b.more} 欄</li>}
                  </ul>}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </>
  )
}
