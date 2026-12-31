import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GRID, mapOf, type Bond } from './diagram.ts'

/** 關係圖：由左讀到右，左邊的一筆有很多筆右邊的。位置自動排，每個人看到的都一樣。 */
export function Diagram({ names, bonds, label, picked, near, onPick }: {
  names: string[]; bonds: Bond[]; label: string; /** 點了哪一張；只亮出和它有關的。 */ picked: string | null; /** 一打開先捲到哪一張。 */ near: string | null; onPick: (table: string | null) => void
}) {
  const view = useRef<HTMLDivElement>(null), [room, setRoom] = useState(0), [over, setOver] = useState<string | null>(null)
  useLayoutEffect(() => {
    const v = view.current!, size = () => setRoom(v.clientWidth), watch = new ResizeObserver(size)
    size(); watch.observe(v)
    return () => watch.disconnect()
  }, [])
  const map = useMemo(() => (room ? mapOf(names, bonds, room) : null), [names, bonds, room])
  const ready = !!map
  useEffect(() => { if (near) view.current?.querySelector(`[data-table="${CSS.escape(near)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [ready])
  const at = over ?? (picked && names.includes(picked) ? picked : null)
  const mine = bonds.filter((b) => at === b.one || b.kids.some((k) => k.name === at))
  const lit = (one: string, both: boolean, kid?: string) => mine.some((b) => b.one === one && b.both === both) && (kid === undefined || at === one || at === kid)
  const close = new Set([at, ...mine.flatMap((b) => (b.one === at ? b.kids.map((k) => k.name) : [b.one]))])
  /** 沒有在看哪一張時都一樣；在看時，有關的亮，其他的淡。 */
  const tone = (on: boolean) => (at === null ? undefined : on ? 'on' : 'off')
  return (
    <div className="diagram" role="group" aria-label={label} ref={view} onClick={(e) => { if (!(e.target as Element).closest('button')) onPick(null) }}>
      {map && <div className="diagram-canvas" style={{ width: map.width, height: map.height }}>
        {map.frames.map((f) => <div key={f.names[0]} className="diagram-frame" style={{ left: f.x, top: f.y, width: f.width, height: f.height }} />)}
        <svg width={map.width} height={map.height} aria-hidden>
          {/* 亮的最後畫，才不會被淡的蓋住。 */}
          {map.wires.toSorted((a, b) => Number(lit(a.one, a.both, a.kid)) - Number(lit(b.one, b.both, b.kid))).map((w) => (
            <g key={`${w.one}\n${w.kid}\n${w.both}`} className="wire" data-tone={tone(lit(w.one, w.both, w.kid))} data-from={w.one} data-to={w.kid}><path d={w.path} />{w.tips.map((t) => <path key={t} className="tip" d={t} />)}</g>
          ))}
          {map.words.map((w) => <text key={`${w.one}\n${w.both}`} className="wire-word" data-tone={tone(lit(w.one, w.both))} x={w.x} y={w.y + (w.below ? 12 : -6)}>{w.text}</text>)}
        </svg>
        {map.spots.map((s) => (
          <button key={s.name} className="table-box" data-table={s.name} data-tone={tone(close.has(s.name))} aria-pressed={picked === s.name} title={s.name} style={{ left: s.x, top: s.y, width: s.width, height: GRID.box }}
            onClick={() => onPick(picked === s.name ? null : s.name)} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOver(s.name) }} onPointerLeave={() => setOver(null)}>
            <span>{s.name}</span>{s.note && <small>{s.note}</small>}
          </button>
        ))}
      </div>}
    </div>
  )
}
