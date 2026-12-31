import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fit, FURNITURE, ME, ROOM, ROOMS, sizeOf, spotOfMe, type Furniture, type Spots } from '../../../shared/learn/room.ts'
import { stageOf, type Sprout } from '../../../shared/learn/sprout.ts'
import { account } from '../api.ts'
import { Hint } from '../ui/ui.tsx'
import { DRAWINGS } from './furniture.ts'
import { SproutArt } from './SproutArt.tsx'

const STEP = 12
const KEYS: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }
const Piece = ({ item }: { item: Pick<Furniture, 'id' | 'w'> }) => { const [w, art] = DRAWINGS[item.id]!; return <g transform={`scale(${item.w / w})`} dangerouslySetInnerHTML={{ __html: art }} /> }

/** 小房間：拖著擺，或用方向鍵。還沒換的先擺進去看看，換了才留下。 */
export function Room({ sprout, day, busy, error, act }: { sprout: Sprout; day: string; busy: boolean; error: string; act: (run: Promise<Sprout>) => Promise<unknown> }) {
  const { owned, left, worn, total } = sprout, size = sizeOf(owned), { w: width } = ROOMS[size]!, next = ROOMS[size + 1]
  /** 正在移動的；放開才存。 */
  const [moving, setMoving] = useState<{ id: string; at: [number, number] } | null>(null)
  const [picked, setPicked] = useState('')
  /** 還沒換、先看看的家具，或 room-size。 */
  const [trying, setTrying] = useState('')
  const svg = useRef<SVGSVGElement>(null), grab = useRef<[number, number]>([0, 0])
  const spots: Spots = moving ? { ...sprout.room, [moving.id]: moving.at } : sprout.room
  const wanted = FURNITURE.find((f) => f.id === trying), price = wanted?.price ?? next?.price ?? 0
  const shownWidth = trying === 'room-size' && next ? next.w : width

  const save = (room: Spots) => act(account.placeRoom(room)).then(() => setMoving(null))
  const toRoom = (e: PointerEvent): [number, number] => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse()); return [p.x, p.y] }
  /** 拖曳與方向鍵，家具和絨絨獸都一樣。 */
  const hold = (item: Pick<Furniture, 'id' | 'name' | 'w' | 'h' | 'wall'>, at: [number, number]) => ({
    role: 'button', tabIndex: 0, 'aria-label': `${item.name}，用方向鍵移動`, 'aria-pressed': picked === item.id,
    onFocus: () => setPicked(item.id),
    onPointerDown: (e: PointerEvent<SVGGElement>) => {
      if (busy || e.button) return
      const [x, y] = toRoom(e)
      grab.current = [x - at[0], y - at[1]]
      e.currentTarget.setPointerCapture(e.pointerId); setPicked(item.id); setMoving({ id: item.id, at })
    },
    onPointerMove: (e: PointerEvent<SVGGElement>) => {
      if (moving?.id !== item.id || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      const [x, y] = toRoom(e)
      setMoving({ id: item.id, at: fit(item, [x - grab.current[0], y - grab.current[1]], width) })
    },
    onPointerUp: () => { if (moving) { if (String(moving.at) === String(at) && String(sprout.room[item.id] ?? at) === String(at)) setMoving(null); else void save(spots) } },
    onPointerCancel: () => setMoving(null),
    onKeyDown: (e: KeyboardEvent) => {
      const by = KEYS[e.key]
      if (!by || busy) return
      e.preventDefault()
      setMoving({ id: item.id, at: fit(item, [at[0] + by[0], at[1] + by[1]], width) })
    },
    onKeyUp: (e: KeyboardEvent) => { if (KEYS[e.key] && moving && !busy) void save(spots) },
  })

  const placed = FURNITURE.filter((f) => owned.includes(f.id) && spots[f.id]).map((f) => ({ f, at: fit(f, spots[f.id]!, width), ghost: false }))
  if (wanted) placed.push({ f: wanted, at: fit(wanted, wanted.at, width), ghost: true })
  const me = spotOfMe(spots, width), low = ({ f, at }: (typeof placed)[number]) => (f.wall ? 0 : f.flat ? 1 : at[1] + f.h)
  const pieces = placed.toSorted((a, b) => low(a) - low(b)), front = pieces.findIndex((p) => low(p) > me[1] + ME.h * 0.92)
  const draw = (list: typeof placed) => list.map(({ f, at, ghost }) => (
    <g key={f.id} transform={`translate(${at[0]} ${at[1]})`} data-ghost={ghost || undefined} {...(ghost ? {} : hold(f, at))}><rect width={f.w} height={f.h} rx="8" fill="transparent" /><Piece item={f} /></g>
  ))
  const on = FURNITURE.find((f) => f.id === picked && owned.includes(f.id) && sprout.room[f.id])
  return (
    <div className="room">
      <div className="room-view">
        <svg ref={svg} viewBox={`0 0 ${shownWidth} ${ROOM.h}`} style={{ aspectRatio: `${shownWidth} / ${ROOM.h}` }} role="group" aria-label="絨絨獸的小房間">
          <rect width={shownWidth} height={ROOM.h} fill="#f6e6cf" />
          {Array.from({ length: Math.ceil(shownWidth / 46) }, (_, i) => <path key={i} d={`M${i * 46 + 20} 0V${ROOM.floor}`} stroke="#efdabb" strokeWidth="10" />)}
          <rect y={ROOM.floor} width={shownWidth} height={ROOM.h - ROOM.floor} fill="#d9ab78" /><path d={`M0 352H${shownWidth}M0 392H${shownWidth}M0 430H${shownWidth}`} stroke="#c9975f" strokeWidth="2" />
          <rect y={ROOM.floor - 8} width={shownWidth} height="12" fill="#fff6e6" />
          {draw(front < 0 ? pieces : pieces.slice(0, front))}
          <g transform={`translate(${me[0]} ${me[1]})`} {...hold(ME, me)}><rect x="40" y="30" width={ME.w - 80} height={ME.h - 40} fill="transparent" /><SproutArt worn={worn} stage={stageOf(total)} bare={{ x: 0, y: 0, width: ME.w, height: ME.h }} /></g>
          {front >= 0 && draw(pieces.slice(front))}
        </svg>
      </div>
      <div className="room-bar" role="status">
        <b>陽光 {left.toLocaleString()}</b>
        {trying ? <>
          {left >= price ? <button className="primary" disabled={busy} onClick={() => void act(account.buyFurniture(trying)).then(() => setTrying(''))}>用 {price.toLocaleString()} 點{wanted ? `換「${wanted.name}」` : '把房間換大'}</button> : <span>還差 {(price - left).toLocaleString()} 點</span>}
          <button className="link" onClick={() => setTrying('')}>先不要</button>
        </> : on ? <button className="link" disabled={busy} onClick={() => { const { [on.id]: _, ...rest } = sprout.room; setPicked(''); void save(rest) }}>把「{on.name}」收起來</button>
          : <Hint>拖著家具和絨絨獸，擺成你喜歡的樣子。</Hint>}
        {!trying && next && <button className="link room-bigger" onClick={() => setTrying('room-size')}>房間換大一點，{next.price.toLocaleString()} 點</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="sprout-skins">{FURNITURE.filter((f) => day >= f.since || owned.includes(f.id)).map((f) => {
        const mine = owned.includes(f.id), here = !!sprout.room[f.id], side = Math.max(f.w, f.h) + 16
        return <li key={f.id}><button aria-pressed={trying === f.id || (mine && here)} data-mine={mine || undefined} disabled={busy} onClick={() => {
          if (!mine) return setTrying(trying === f.id ? '' : f.id)
          setTrying('')
          if (here) setPicked(f.id); else { setPicked(f.id); void save({ ...sprout.room, [f.id]: fit(f, f.at, width) }) }
        }}><svg className="sprout-art" viewBox={`${(f.w - side) / 2} ${(f.h - side) / 2} ${side} ${side}`} aria-hidden><rect x={-side} y={-side} width={side * 3} height={side * 3} fill="#f6e6cf" /><Piece item={f} /></svg><b>{f.name}</b><span className="hint">{mine ? (here ? '擺著' : '收著') : `${f.price} 點`}</span></button></li>
      })}</ul>
    </div>
  )
}
