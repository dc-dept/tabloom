import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canGroup, splitMulti, type CellValue, type Field, type Row, type TimelineConfig } from '../../shared/types.ts'
import { alsoBusy, between, dayKey, onDay, parseDay, plusDays, rowDay, slashed, sortedBy, Undated } from './Calendar.tsx'
import { display, optionHue, rowTitle } from './format.ts'
import { useApi } from './api.ts'
import { useRows, type FollowUp, type LayoutProps } from './layout.ts'
import { Dialog } from './ui.tsx'
import { WHO } from './names.ts'
import { cardColor, usePaint } from './marks.ts'
import { usePhone } from './phone.ts'
import { track } from './track.ts'

/** 伺服器一次最多給的筆數。 */
const MAX = 500
/** 一次最多畫幾天，再長就只畫今天附近。 */
const MAX_DAYS = 1500
const ZOOMS = [['全部', 0], ['週', 34], ['月', 13], ['季', 4.5]] as const
/** 這幾種欄位分的是類別，同時有好幾件很正常，不必說重疊。 */
const CATEGORY = /狀態|進度|階段|類|優先|等級|標籤|部門|地點/
const BAR = 26, GAP = 6

export const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

interface Bar { row: Row; start: string; /** 包含這一天。 */ end: string; wrong: boolean; level: number }
interface Lane { key: string; name: string; row?: Row; bars: Bar[]; levels: number; clashes: Clash[] }
/** 同一個人的兩件事在這幾天撞在一起。 */
interface Clash { a: Bar; b: Bar; start: string; end: string }

const listed = (names: string[]) => (names.length <= 3 ? `「${names.join('、')}」` : `「${names[0]}」和後面共 ${names.length} 件`)
const spanText = (b: Bar, days = 0) => { const at = (d: string) => slashed(dayKey(plusDays(parseDay(d), days))); return b.end === b.start ? at(b.start) : `${at(b.start)} 到 ${at(b.end)}` }

/** 每一筆是一條橫線，從開始到結束；拖曳就能改日期。 */
export function Timeline(props: LayoutProps) {
  const { table, by, query, onOpen, onAdd, onChange, onConfig } = props
  const api = useApi()
  const phone = usePhone()
  const saved = query.config.timeline ?? {}
  const pick = (name: string | undefined, ok: (f: Field) => boolean) => table.fields.find((f) => f.name === name && ok(f))
  const end = pick(saved.end, (f) => isDay(f) && f !== by)
  const lane = pick(saved.lane, (f) => canGroup(f.kind))
  // 沒有依人分列時，把負責人寫在日期後面，印出來才知道是誰的。
  const who = lane ? undefined : table.fields.find((f) => f.kind === 'person') ?? table.fields.find((f) => WHO.test(f.name) && f.name !== table.labelField && ['text', 'select', 'link'].includes(f.kind))
  const color = pick(saved.color, (f) => f.kind === 'select')
  const set = (patch: TimelineConfig) => onConfig({ timeline: { ...saved, ...patch } })
  const { page, error } = useRows(table, sortedBy(query, { field: by.name, desc: false }), [{ field: by.name, op: 'notEmpty' }], MAX)
  const paintRow = usePaint(table)
  const [chosen, setZoom] = useState<number | null>(null)
  const [moving, setMoving] = useState<{ id: string; start: number; end: number } | null>(null)
  const [shifting, setShifting] = useState(false)
  /** 剛點過的那一件，按「延後」時就不必再選。 */
  const [touched, setTouched] = useState('')
  const dragged = useRef(false)
  const box = useRef<HTMLDivElement>(null), tools = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const see = new ResizeObserver(([e]) => { if (e!.contentRect.width > 0) setRoom(Math.floor(e!.contentRect.width)) })
    see.observe(tools.current!)
    return () => see.disconnect()
  }, [])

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
  const whole = between(first, last) <= MAX_DAYS
  const near = !whole && today >= first && today <= last
  // 前後各留一點空間，才拖得出去；今天就在附近時一起畫進來。
  let from = plusDays(parseDay(whole ? first : near ? dayKey(plusDays(parseDay(today), -500)) : first), -4)
  let to = plusDays(parseDay(whole ? last : dayKey(plusDays(from, MAX_DAYS))), 12)
  if (whole && today < first && between(today, first) <= 120) from = plusDays(parseDay(today), -7)
  if (whole && today > last && between(last, today) <= 120) to = plusDays(parseDay(today), 14)
  // 橫條右邊還要寫日期和負責人，最後一件也要放得下。
  const label = phone ? 104 : 190, beside = lane ? 0 : who ? 190 : 120, space = room - label - 4
  if (space > beside * 2) { const least = Math.ceil(beside * between(dayKey(from), last) / (space - beside)); if (whole && between(last, dayKey(to)) < least) to = plusDays(parseDay(last), least) }
  const origin = dayKey(from), days = between(origin, dayKey(to)) + 1
  // 先試著一次看到全部；擠到看不清楚時，才改成要左右捲的比例。
  const fit = Math.min(34, space / days)
  // 只在剛打開時決定一次：旁邊打開一筆資料時，圖不會自己換比例。
  const opened = useRef<number | null>(null)
  if (opened.current === null && page && room) opened.current = fit >= 9 ? 0 : between(first, last) <= 45 ? 1 : between(first, last) <= 300 ? 2 : 3
  const zoom = props.paper ? 0 : chosen ?? opened.current ?? 0
  const width = zoom ? ZOOMS[zoom]![1] : Math.max(2, fit)
  const x = (day: string) => between(origin, day) * width

  const lanes: Lane[] = []
  if (!lane) for (const b of bars) lanes.push({ key: b.row.id!, name: rowTitle(table.labelField, b.row), row: b.row, bars: [b], levels: 1, clashes: [] })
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
      const clashes = !name || CATEGORY.test(lane.name) ? [] : list.flatMap((a, i) => list.slice(i + 1).flatMap((b): Clash[] => {
        if (a.wrong || b.wrong || b.start > a.end || a.start > b.end) return []
        // 有寫幾點的，同一天前後接著用不算重疊。
        const time = (bar: Bar, f: Field | undefined) => (f?.kind === 'datetime' && bar.row.values[f.name] ? Date.parse(String(bar.row.values[f.name])) : NaN)
        if (time(a, end) <= time(b, by) || time(b, end) <= time(a, by)) return []
        return [{ a, b, start: a.start > b.start ? a.start : b.start, end: a.end < b.end ? a.end : b.end }]
      }))
      lanes.push({ key: `:${name}`, name: name || `沒有填「${lane.name}」`, bars: list, levels: ends.length, clashes })
    }
  }

  // 剛打開或換比例時，把今天（或第一筆）放在看得到的地方。
  const ready = page !== null
  useLayoutEffect(() => {
    if (!ready || !box.current) return
    const target = today >= origin && today <= dayKey(to) ? today : first
    box.current.scrollLeft = Math.max(0, x(target) - box.current.clientWidth * 0.3)
  }, [ready, zoom, origin, room > 0])

  const clashes = lanes.flatMap((l) => l.clashes.map((c) => ({ ...c, who: l.name })))
  const showDay = (day: string) => box.current?.scrollTo({ left: Math.max(0, x(day) - box.current.clientWidth * 0.3), behavior: 'smooth' })

  const canMove = table.can.update && !by.readonly
  const picked = bars.find((b) => b.row.id === touched && !b.wrong)
  const canStretch = table.can.update && !!end && !end.readonly
  const byId = (list: Bar[], b: Bar) => list.some((o) => o.row.id === b.row.id)
  /** 排在這一件後面的；依人分列時只看同一個人的。資料沒有全部讀進來時不知道，就不列。 */
  const behind = (b: Bar) => !page || page.total > page.rows.length ? [] : (lane ? lanes.find((l) => byId(l.bars, b))?.bars ?? [] : bars)
    .filter((o) => o.row.id !== b.row.id && !o.wrong && o.start > b.end).toSorted((x, y) => (x.start < y.start ? -1 : 1))
  const later = (f: Field, d: string, row: Row, days: number) => ({ [f.name]: onDay(f, dayKey(plusDays(parseDay(d), days)), row.values[f.name]) })
  const shifted = (o: Bar, days: number) => ({ id: o.row.id!, values: { ...later(by, o.start, o.row, days), ...(end && !end.readonly && o.row.values[end.name] !== null && later(end, o.end, o.row, days)) } })
  /** 延後之後撞到原本排在後面的事：問要不要一起延。依人分列時只看同一個人的。 */
  const followers = (b: Bar, until: string, days: number): FollowUp | undefined => {
    const after = behind(b)
    const hit = after.filter((o) => o.start <= until)
    if (!hit.length) return
    const who = listed(after.map((o) => rowTitle(table.labelField, o.row)))
    return {
      why: `現在和後面的「${rowTitle(table.labelField, hit[0]!.row)}」時間重疊`, text: `${who}也延 ${days} 天`, done: `已把${who}延後 ${days} 天`,
      update: after.map((o) => shifted(o, days)),
    }
  }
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
      const next = n > 0 ? followers(b, day(b.end, n), n) : undefined, said = `已把「${rowTitle(table.labelField, b.row)}」改成 ${now}`
      // 依人分列時，上面已經列出誰的時間重疊。
      void (next || lane ? Promise.resolve('') : alsoBusy(api, table, by, end, b.row, day(b.start, s), day(b.end, n), values)).then((busy) => onChange(b.row, values, said + busy, next))
    })
  }

  const months: { at: number; width: number; text: string }[] = []
  // 太窄的月份不寫；年份寫在第一個放得下的月份。
  let year = 0
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); dayKey(d) <= dayKey(to); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const at = Math.max(0, x(dayKey(d)))
    const room = Math.min(days * width, x(dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 1)))) - at, month = `${d.getMonth() + 1} 月`
    const text = room < 40 ? '' : year === d.getFullYear() ? month : room < 100 ? `${d.getFullYear()}/${d.getMonth() + 1}` : `${d.getFullYear()} 年 ${month}`
    if (text && (room >= 62 || year === d.getFullYear())) year = d.getFullYear()
    months.push({ at, width: room, text: text.includes('/') && room < 62 ? '' : text })
  }
  // 放得下就每天一格，擠一點只寫每個星期一，再擠只有月份。
  const daily = width >= 21
  const ticks = width < 9 ? [] : Array.from({ length: days }, (_, i) => plusDays(from, i)).flatMap((d, i) => (daily || d.getDay() === 1 ? [{ at: i * width, text: String(d.getDate()), off: daily && [0, 6].includes(d.getDay()) }] : []))
  const hue = (b: Bar) => cardColor(paintRow(b.row)) ?? (color && b.row.values[color.name] ? optionHue(color, String(b.row.values[color.name])) : undefined)
  const used = color?.options?.filter((o) => bars.some((b) => b.row.values[color.name] === o)) ?? []

  return (
    <>
      <div className="timeline" ref={tools}>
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
              <option value="">一件事</option>
              {table.fields.filter((f) => ['select', 'multi', 'person', 'link', 'text'].includes(f.kind) && f.name !== table.labelField).map((f) => <option key={f.name} value={f.name}>同一個「{f.name}」的事</option>)}
            </select>
          </label>
          <label>顏色
            <select value={color?.name ?? ''} onChange={(e) => set({ color: e.target.value || undefined })}>
              <option value="">都一樣</option>
              {table.fields.filter((f) => f.kind === 'select').map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}
            </select>
          </label>
          {canMove && !end?.readonly && bars.some((b) => !b.wrong) && <button onClick={() => setShifting(true)}>{picked ? `延後或提前「${rowTitle(table.labelField, picked.row)}」` : '延後或提前幾天'}</button>}
        </div>
        {used.length > 0 && <div className="legend" aria-label="顏色的意思">{used.map((o) => <span key={o}><span className="dot" data-hue={optionHue(color!, o)} /> {o}</span>)}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {page && page.total > page.rows.length && <p className="notice warn">共 {page.total.toLocaleString()} 筆，只畫出開始日最早的 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>}
        {page && !whole && <p className="notice warn">日期跨得太久，只畫出 {slashed(origin)} 到 {slashed(dayKey(to))}。用篩選縮小範圍，就能看到其他的。</p>}
        {page && !bars.length && <p className="hint">還沒有資料填了「{by.name}」。</p>}
        {clashes.length > 0 && (
          <div className="notice warn clashes" role="status">
            <strong>有 {clashes.length} 處時間重疊</strong>
            <ul>{clashes.slice(0, 5).map((c) => (
              <li key={`${c.who} ${c.a.row.id} ${c.b.row.id}`}><button className="link" title="在圖上找到這幾天" onClick={() => showDay(c.start)}>{c.who}：「{rowTitle(table.labelField, c.a.row)}」和「{rowTitle(table.labelField, c.b.row)}」，{slashed(c.start)}{c.end !== c.start && ` 到 ${slashed(c.end)}`}</button></li>
            ))}</ul>
            {clashes.length > 5 && <span>還有 {clashes.length - 5} 處，圖上用紅色標出來。</span>}
          </div>
        )}
        {bars.length > 0 && (
          <div className="time-box" ref={box}>
            <div className="time-grid" style={{ width: label + days * width, '--label': `${label}px` } as React.CSSProperties}>
              <div className="time-head">
                <div className="time-corner">{lane ? lane.name : table.labelField ?? ''}</div>
                <div className="time-scale" aria-hidden>
                  {months.map((m) => <span key={m.at} className="time-month" style={{ left: m.at, width: m.width }}><span>{m.text}</span></span>)}
                  {ticks.map((t) => <span key={t.at} className="time-day" data-off={t.off} style={{ left: t.at, width: daily ? width : undefined }}>{t.text}</span>)}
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
                    {l.clashes.map((c) => <i key={`${c.a.row.id} ${c.b.row.id}`} className="time-clash" style={{ left: x(c.start), width: (between(c.start, c.end) + 1) * width - 2 }} />)}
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
                            onPointerDown={(e) => canMove && startDrag(e, b, 'move')} onClick={() => { if (!dragged.current) onOpen(b.row); setTouched(b.row.id!); dragged.current = false }}
                            onContextMenu={(e) => { if (!canMove || end?.readonly || b.wrong) return; e.preventDefault(); setTouched(b.row.id!); setShifting(true) }}>
                            {wide && <span className="ellipsis">{title}</span>}
                          </button>
                          {!lane && !b.wrong && !shift.start && !shift.end && <span className="time-name">{slashed(b.start).slice(5)}{b.end !== b.start && ` 到 ${slashed(b.end).slice(5)}`}{who && display(who, b.row) && `　${display(who, b.row)}`}</span>}
                          {(shift.start !== 0 || shift.end !== 0) && <span className="time-name time-moving">{slashed(dayKey(plusDays(parseDay(b.start), shift.start))).slice(5)}{end && ` 到 ${slashed(dayKey(plusDays(parseDay(b.end), shift.end))).slice(5)}`}</span>}
                          {!shift.start && !shift.end && (b.wrong || !wide && lane && l.bars.every((o) => o === b || o.level !== b.level || o.start < b.start || x(o.start) - right > 90))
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
          {page && <span className="hint">共 {page.total.toLocaleString()} 筆。{canMove && !phone && (canStretch ? '拖曳橫條改日期，拉兩端改長短；在橫條上按右鍵可以直接打天數。' : '拖曳就能改日期。')}</span>}
          {table.can.insert && <button className="link" onClick={() => onAdd({ [by.name]: onDay(by, today) })}>＋ 新增一筆</button>}
        </div>
      </div>
      {shifting && <ShiftDialog first={picked?.row.id ?? ''} bars={bars.filter((b) => !b.wrong)} title={(b) => rowTitle(table.labelField, b.row)} behind={behind} onClose={() => setShifting(false)}
        onShift={(list, days) => { const said = `已把${listed(list.map((b) => rowTitle(table.labelField, b.row)))}${days > 0 ? '延後' : '提前'} ${Math.abs(days)} 天`; void props.onShift(list.map((b) => shifted(b, days)), said) }} />}
      <Undated {...props} dragged={null} onDrag={null} onDrop={() => {}} />
    </>
  )
}

/** 直接打天數：不必拖曳，手機和鍵盤也能用。 */
function ShiftDialog({ first, bars, title, behind, onClose, onShift }: { first: string; bars: Bar[]; title: (b: Bar) => string; behind: (b: Bar) => Bar[]; onClose: () => void; onShift: (list: Bar[], days: number) => void }) {
  const amount = useRef<HTMLInputElement>(null)
  // 對話框打開時游標會在第一格；已經知道是哪一件，就移到天數。
  useEffect(() => { if (first) amount.current!.focus() }, [])
  const [id, setId] = useState(first)
  const [back, setBack] = useState(false), [text, setText] = useState(''), [all, setAll] = useState(false)
  const chosen = bars.find((b) => b.row.id === id)
  const count = Number(text), ok = Number.isInteger(count) && count > 0 && count <= 3650, days = back ? -count : count
  const rest = chosen ? behind(chosen) : []
  const list = chosen ? [chosen, ...(all ? rest : [])] : []
  const until = chosen && ok && dayKey(plusDays(parseDay(chosen.end), days))
  const hit = !all && !back && until ? rest.find((o) => o.start <= until) : undefined
  return (
    <Dialog title="延後或提前幾天" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!ok || !chosen) return; onShift(list, days); onClose() }}>
        <label>哪一件<select value={id} onChange={(e) => { setId(e.target.value); setAll(false) }}><option value="" disabled>請選擇</option>{bars.map((b) => <option key={b.row.id} value={b.row.id!}>{title(b)}（{spanText(b)}）</option>)}</select></label>
        {rest.length > 0 && <label className="toggle"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />排在後面的{listed(rest.map(title))}也一起</label>}
        <label>往哪邊<select value={back ? 'back' : 'later'} onChange={(e) => setBack(e.target.value === 'back')}><option value="later">延後</option><option value="back">提前</option></select></label>
        <label>幾天<input ref={amount} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value.trim())} /></label>
        {text && !ok && <p className="error" role="alert">請填 1 到 3650 的整數。</p>}
        <div className="shift-result">
        {hit && <p className="notice warn">只改這一件的話，會和「{title(hit)}」（{spanText(hit)}）時間重疊。</p>}
        {!chosen || !ok ? <p className="hint">選好哪一件、填好幾天，這裡會列出改完的日期。</p> : <div><strong>改完會是</strong><ul>{list.slice(0, 6).map((b) => <li key={b.row.id}>{title(b)}：{spanText(b, days)}</li>)}{list.length > 6 && <li>還有 {list.length - 6} 件</li>}</ul></div>}
        </div>
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!ok || !chosen}>{ok ? `${list.length > 1 ? `${list.length} 件都` : ''}${back ? '提前' : '延後'} ${count} 天` : '儲存'}</button></div>
      </form>
    </Dialog>
  )
}
