import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { DiagramPlaces } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { BOX, placed, routeAll, type Box, type Diagram as Arranged, type Edge } from './diagram.ts'
import { fieldIcon } from './format.ts'

export const keyOf = (e: Edge) => JSON.stringify([e.from, e.field])
export type Focus = { table?: string; edge?: string } | null

/** 對齊格子，自己排也容易排整齊。 */
const STEP = 10
const [SMALLEST, LARGEST] = [0.2, 1.6]
const snap = (n: number) => Math.min(20_000, Math.max(0, Math.round(n / STEP) * STEP))

/** 一端可以有很多筆時畫成叉開的樣子，只有一筆時畫一條短線。 */
export function End({ x, y, side, many }: { x: number; y: number; side: number; many: boolean }) {
  return <path d={many ? `M${x + side * 12} ${y} L${x} ${y - 6} M${x + side * 12} ${y} L${x} ${y + 6}` : `M${x + side * 8} ${y - 6} V${y + 6}`} />
}

/** 可以拖曳與縮放的關係圖；自己排的位置跟著帳號。 */
export function Diagram({ diagram, focus, onFocus, onOpen }: { diagram: Arranged; focus: Focus; onFocus: (f: Focus) => void; onOpen: (table: string) => void }) {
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
  const { boxes, edges, width, height } = shown
  const routes = useMemo(() => routeAll(boxes, edges), [boxes, edges])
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
  /** 按過「全部看到」之後，搬動了也維持看得到全部，直到自己縮放。 */
  const fitted = useRef(false)
  const fit = () => { const v = view.current!; fitted.current = true; setScale(Math.max(SMALLEST, Math.min(1, v.clientWidth / width, v.clientHeight / height))) }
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
  // 一打開就看得到整張圖；放得下時就是原本的大小。
  useLayoutEffect(() => { if (ready) fit() }, [ready])
  const [dropped, setDropped] = useState(0)
  useEffect(() => { if (fitted.current && !drag.current) fit() }, [width, height, dropped])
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

  const isOn = (e: Edge) => focus !== null && (focus.edge === keyOf(e) || focus.table === e.from || focus.table === e.to)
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
        <span className="hint" id="diagram-how">按住表格可以移動，自己排的位置會記住。</span>
      </div>
      <div className="diagram" ref={view} onPointerDown={(e) => start(e, null)} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
        <div style={{ width: width * scale, height: height * scale }}>
          <div className="diagram-canvas" style={{ width, height, transform: `scale(${scale})` }}>
            <svg width={width} height={height} aria-hidden>
              {edges.map((e, i) => {
                const r = routes[i]!
                return (
                  <g key={keyOf(e)} className="edge" data-on={isOn(e)}>
                    <path d={r.path} /><End x={r.x1} y={r.y1} side={r.d1} many /><End x={r.x2} y={r.y2} side={r.d2} many={e.many} />
                  </g>
                )
              })}
            </svg>
            {boxes.map((b) => (
              <div key={b.table.name} className="table-box" style={{ left: b.x, top: b.y, width: BOX.width, height: b.height }} data-on={focus?.table === b.table.name}
                onPointerDown={(e) => start(e, b.table.name)} onMouseEnter={() => onFocus({ table: b.table.name })} onMouseLeave={() => onFocus(null)} onFocus={() => onFocus({ table: b.table.name })} onBlur={() => onFocus(null)}>
                <button className="ellipsis" title={`打開「${b.table.name}」`} aria-describedby="diagram-how" style={{ height: BOX.head }} onClick={() => { if (!justDragged.current) onOpen(b.table.name) }} onKeyDown={(e) => nudge(e, b.table.name)}>{b.table.name}</button>
                <ul>
                  {b.fields.map((f) => <li key={f.name} style={{ height: BOX.row }} data-link={!!f.linkTable} data-name={f.name === b.table.labelField}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span><span className="ellipsis" title={f.name}>{f.name}</span></li>)}
                  {b.more > 0 && <li className="hint" style={{ height: BOX.row }}>還有 {b.more} 欄</li>}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
