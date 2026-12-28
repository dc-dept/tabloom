import { useLayoutEffect, useRef, useState } from 'react'
import { canGroup, splitMulti, type CellValue, type Field, type Row, type TimelineConfig } from '../../shared/types.ts'
import { dayKey, onDay, parseDay, plusDays, rowDay, slashed, sortedBy, Undated } from './Calendar.tsx'
import { display, optionHue, rowTitle } from './format.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, usePaint } from './marks.ts'
import { usePhone } from './phone.ts'
import { track } from './track.ts'

/** 伺服器一次最多給的筆數。 */
const MAX = 500
/** 一次最多畫幾天，再長就只畫今天附近。 */
const MAX_DAYS = 1500
const ZOOMS = [['週', 34], ['月', 13], ['季', 4.5]] as const
const BAR = 26, GAP = 6
const DAY = 86_400_000

export const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'
/** 兩天相差幾天；用正午算，換日光節約時間也不會差一天。 */
const between = (a: string, b: string) => Math.round((parseDay(b).setHours(12) - parseDay(a).setHours(12)) / DAY)

interface Bar { row: Row; start: string; /** 包含這一天。 */ end: string; wrong: boolean; level: number }
interface Lane { key: string; name: string; row?: Row; bars: Bar[]; levels: number }

/** 每一筆是一條橫線，從開始到結束；拖曳就能改日期。 */
export function Timeline(props: LayoutProps) {
  const { table, by, query, onOpen, onAdd, onChange, onConfig } = props
  const phone = usePhone()
  const saved = query.config.timeline ?? {}
  const pick = (name: string | undefined, ok: (f: Field) => boolean) => table.fields.find((f) => f.name === name && ok(f))
  const end = pick(saved.end, (f) => isDay(f) && f !== by)
  const lane = pick(saved.lane, (f) => canGroup(f.kind))
  const color = pick(saved.color, (f) => f.kind === 'select')
  const set = (patch: TimelineConfig) => onConfig({ timeline: { ...saved, ...patch } })
  const { page, error } = useRows(table, sortedBy(query, { field: by.name, desc: false }), [{ field: by.name, op: 'notEmpty' }], MAX)
  const paintRow = usePaint(table)
  const [chosen, setZoom] = useState<number | null>(null)
  const [moving, setMoving] = useState<{ id: string; start: number; end: number } | null>(null)
  const dragged = useRef(false)
  const box = useRef<HTMLDivElement>(null)

  const bars = (page?.rows ?? []).flatMap((row): Bar[] => {
    const start = rowDay(by, row)
    if (!start || !/^\d{4}-/.test(start)) return []
    const last = end && rowDay(end, row)
    const wrong = !!last && last < start
    return [{ row, start, end: last && !wrong && /^\d{4}-/.test(last) ? last : start, wrong, level: 0 }]
  })
  const today = dayKey(new Date())
  const first = bars.reduce((a, b) => (b.start < a ? b.start : a), bars[0]?.start ?? today)
  const last = bars.reduce((a, b) => (b.end > a ? b.end : a), bars[0]?.end ?? today)
  const zoom = chosen ?? (between(first, last) <= 45 ? 0 : between(first, last) <= 300 ? 1 : 2)
  const width = ZOOMS[zoom]![1]
  const whole = between(first, last) <= MAX_DAYS
  const near = !whole && today >= first && today <= last
  // 前後各留一點空間，才拖得出去；今天就在附近時一起畫進來。
  let from = plusDays(parseDay(whole ? first : near ? dayKey(plusDays(parseDay(today), -500)) : first), -7)
  let to = plusDays(parseDay(whole ? last : dayKey(plusDays(from, MAX_DAYS))), 21)
  if (whole && today < first && between(today, first) <= 120) from = plusDays(parseDay(today), -7)
  if (whole && today > last && between(last, today) <= 120) to = plusDays(parseDay(today), 14)
  const origin = dayKey(from), days = between(origin, dayKey(to)) + 1
  const x = (day: string) => between(origin, day) * width

  const lanes: Lane[] = []
  if (!lane) for (const b of bars) lanes.push({ key: b.row.id!, name: rowTitle(table.labelField, b.row), row: b.row, bars: [b], levels: 1 })
  else {
    const byName = new Map<string, Bar[]>()
    for (const b of bars) {
      const names = lane.kind === 'multi' ? splitMulti(b.row.values[lane.name] ?? null) : [display(lane, b.row)]
      for (const name of names.length ? names : ['']) byName.set(name, [...byName.get(name) ?? [], { ...b }])
    }
    const rank = (name: string) => (name === '' ? Infinity : lane.options ? lane.options.indexOf(name) : 0)
    for (const [name, list] of [...byName].toSorted(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'zh-TW', { numeric: true }))) {
      // 時間重疊的往下疊，不會互相蓋住。
      const ends: string[] = []
      for (const b of list) {
        const free = ends.findIndex((e) => e < b.start)
        b.level = free < 0 ? ends.length : free
        ends[b.level] = b.end
      }
      lanes.push({ key: `:${name}`, name: name || `沒有填「${lane.name}」`, bars: list, levels: ends.length })
    }
  }

  // 剛打開或換比例時，把今天（或第一筆）放在看得到的地方。
  const ready = page !== null
  useLayoutEffect(() => {
    if (!ready || !box.current) return
    const target = today >= origin && today <= dayKey(to) ? today : first
    box.current.scrollLeft = Math.max(0, x(target) - box.current.clientWidth * 0.3)
  }, [ready, zoom, origin])

  const canMove = table.can.update && !by.readonly
  const canStretch = table.can.update && !!end && !end.readonly
  const startDrag = (e: React.PointerEvent, b: Bar, part: 'move' | 'start' | 'end') => {
    if (e.button !== 0 || e.pointerType === 'touch') return
    e.stopPropagation()
    const at = e.clientX
    let shift = 0
    dragged.current = false
    const length = between(b.start, b.end)
    const moved = () => (part === 'move' ? [shift, shift] : part === 'start' ? [Math.min(shift, length), 0] : [0, Math.max(shift, -length)]) as [number, number]
    track((m) => {
      shift = Math.round((m.clientX - at) / width)
      if (Math.abs(m.clientX - at) > 3) dragged.current = true
      if (dragged.current) setMoving({ id: b.row.id!, start: moved()[0], end: moved()[1] })
    }, (done) => {
      setMoving(null)
      const [s, n] = moved()
      if (!done || (!s && !n)) return
      const day = (d: string, by: number) => dayKey(plusDays(parseDay(d), by))
      const values: Record<string, CellValue> = {}
      if (s) values[by.name] = onDay(by, day(b.start, s), b.row.values[by.name])
      // 只有開始日的也一起搬；沒有填結束日的，拉長時才填上。
      if (n && end && (part === 'end' || (b.row.values[end.name] !== null && !b.wrong && !end.readonly))) values[end.name] = onDay(end, day(b.end, n), b.row.values[end.name])
      const now = `${slashed(day(b.start, s))}${end && between(b.start, b.end) + n - s ? ` 到 ${slashed(day(b.end, n))}` : ''}`
      void onChange(b.row, values, `已把「${rowTitle(table.labelField, b.row)}」改成 ${now}`)
    })
  }

  const months: { at: number; width: number; text: string }[] = []
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); dayKey(d) <= dayKey(to); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const at = Math.max(0, x(dayKey(d)))
    months.push({ at, width: Math.min(days * width, x(dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 1)))) - at, text: d.getMonth() === 0 || !months.length ? `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` : `${d.getMonth() + 1} 月` })
  }
  // 「週」每天一格；「月」只寫每個星期一；「季」只有月份。
  const ticks = zoom === 2 ? [] : Array.from({ length: days }, (_, i) => plusDays(from, i)).flatMap((d, i) => (zoom === 0 || d.getDay() === 1 ? [{ at: i * width, text: String(d.getDate()), off: zoom === 0 && [0, 6].includes(d.getDay()) }] : []))
  const label = phone ? 104 : 190
  const hue = (b: Bar) => cardColor(paintRow(b.row)) ?? (color && b.row.values[color.name] ? optionHue(color, String(b.row.values[color.name])) : undefined)
  const used = color?.options?.filter((o) => bars.some((b) => b.row.values[color.name] === o)) ?? []

  return (
    <>
      <div className="timeline">
        <div className="chart-tools">
          <span className="shapes" role="group" aria-label="一次看多久">{ZOOMS.map(([text], i) => <button key={text} aria-pressed={zoom === i} onClick={() => setZoom(i)}>{text}</button>)}</span>
          <label>到哪天結束
            <select value={end?.name ?? ''} onChange={(e) => set({ end: e.target.value || undefined })}>
              <option value="">沒有，只標一天</option>
              {table.fields.filter((f) => isDay(f) && f !== by).map((f) => <option key={f.name}>{f.name}</option>)}
            </select>
          </label>
          <label>每一列
            <select value={lane?.name ?? ''} onChange={(e) => set({ lane: e.target.value || undefined })}>
              <option value="">放一筆</option>
              {table.fields.filter((f) => ['select', 'multi', 'person', 'link', 'text'].includes(f.kind) && f.name !== table.labelField).map((f) => <option key={f.name} value={f.name}>放同一個「{f.name}」</option>)}
            </select>
          </label>
          <label>顏色
            <select value={color?.name ?? ''} onChange={(e) => set({ color: e.target.value || undefined })}>
              <option value="">都一樣</option>
              {table.fields.filter((f) => f.kind === 'select').map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}
            </select>
          </label>
        </div>
        {used.length > 0 && <div className="legend" aria-label="顏色的意思">{used.map((o) => <span key={o}><span className="dot" data-hue={optionHue(color!, o)} /> {o}</span>)}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {page && page.total > page.rows.length && <p className="notice warn">共 {page.total.toLocaleString()} 筆，只畫出開始日最早的 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>}
        {page && !whole && <p className="notice warn">日期跨得太久，只畫出 {slashed(origin)} 到 {slashed(dayKey(to))}。用篩選縮小範圍，就能看到其他的。</p>}
        {page && !bars.length && <p className="hint">還沒有資料填了「{by.name}」。</p>}
        {bars.length > 0 && (
          <div className="time-box" ref={box}>
            <div className="time-grid" style={{ width: label + days * width, '--label': `${label}px` } as React.CSSProperties}>
              <div className="time-head">
                <div className="time-corner">{lane ? lane.name : table.labelField ?? ''}</div>
                <div className="time-scale" aria-hidden>
                  {months.map((m) => <span key={m.at} className="time-month" style={{ left: m.at, width: m.width }}><span>{m.width > 34 ? m.text : ''}</span></span>)}
                  {ticks.map((t) => <span key={t.at} className="time-day" data-off={t.off} style={{ left: t.at, width: zoom === 0 ? width : undefined }}>{t.text}</span>)}
                  {today >= origin && today <= dayKey(to) && <span className="time-now" style={{ left: x(today) + width / 2 }}>今天</span>}
                </div>
              </div>
              <div className="time-lines" aria-hidden>
                {ticks.map((t) => <i key={t.at} data-off={t.off} style={{ left: t.at, width: t.off ? width : 1 }} />)}
                {months.slice(1).map((m) => <i key={m.at} className="time-line-month" style={{ left: m.at }} />)}
                {today >= origin && today <= dayKey(to) && <i className="time-today" style={{ left: x(today) + width / 2 }} />}
              </div>
              {lanes.map((l) => (
                <div className="time-row" key={l.key} role="group" aria-label={l.name} style={{ height: l.levels * (BAR + GAP) + GAP }}>
                  <div className="time-label" title={l.name}>
                    {l.row ? <button onClick={() => onOpen(l.row!)}>{l.name}</button> : <><span className="ellipsis">{l.name}</span><span className="hint">{l.bars.length}</span></>}
                  </div>
                  <div className="time-track">
                    {l.bars.map((b) => {
                      const shift = moving?.id === b.row.id ? moving : { start: 0, end: 0 }
                      const left = x(b.start) + shift.start * width, right = x(b.end) + (shift.end + 1) * width
                      const title = rowTitle(table.labelField, b.row)
                      const span = `${slashed(b.start)}${b.end !== b.start ? ` 到 ${slashed(b.end)}，共 ${between(b.start, b.end) + 1} 天` : ''}`
                      const wide = right - left > 70
                      return (
                        <div key={b.row.id} className="time-bar" data-hue={hue(b)} data-wrong={b.wrong || undefined} data-moving={!!(shift.start || shift.end) || undefined}
                          style={{ left, width: Math.max(8, right - left - 2), top: GAP + b.level * (BAR + GAP), height: BAR }}>
                          <button aria-label={`${title}，${span}`} title={`${title}\n${span}${b.wrong ? `\n「${end!.name}」比「${by.name}」早，請檢查` : ''}`} style={{ cursor: canMove ? 'grab' : undefined }}
                            onPointerDown={(e) => canMove && startDrag(e, b, 'move')} onClick={() => { if (!dragged.current) onOpen(b.row); dragged.current = false }}>
                            {wide && <span className="ellipsis">{title}</span>}
                          </button>
                          {(b.wrong || !wide && lane && l.bars.every((o) => o === b || o.level !== b.level || o.start < b.start || x(o.start) - right > 90))
                            && <span className="time-name" onClick={() => onOpen(b.row)}>{[!wide && lane && title, b.wrong && '⚠ 結束比開始早'].filter(Boolean).join('　')}</span>}
                          {canMove && canStretch && <i className="time-grip" data-side="start" onPointerDown={(e) => startDrag(e, b, 'start')} />}
                          {canStretch && <i className="time-grip" data-side="end" onPointerDown={(e) => startDrag(e, b, 'end')} />}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="chart-tools">
          {page && <span className="hint">共 {page.total.toLocaleString()} 筆。{canMove && !phone && (canStretch ? '拖曳橫條改日期，拉兩端改長短。' : '拖曳就能改日期。')}</span>}
          {table.can.insert && <button className="link" onClick={() => onAdd({ [by.name]: onDay(by, today) })}>＋ 新增一筆</button>}
        </div>
      </div>
      <Undated {...props} dragged={null} onDrag={null} onDrop={() => {}} />
    </>
  )
}
