import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canGroup, splitMulti, type CellValue, type Field, type Row, type TimelineConfig } from '../../shared/types.ts'
import { BarCard } from './BarCard.tsx'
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
const NEW_WAIT = '\0new'

export const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

interface Bar { row: Row; start: string; /** 包含這一天。 */ end: string; wrong: boolean; level: number }
interface Lane { key: string; name: string; row?: Row; bars: Bar[]; levels: number; clashes: Clash[] }
/** 同一個人的兩件事在這幾天撞在一起。 */
interface Clash { a: Bar; b: Bar; start: string; end: string }

const listed = (names: string[]) => (names.length <= 3 ? `「${names.join('、')}」` : `「${names[0]}」和後面共 ${names.length} 件`)
const spanText = (b: Bar, days = 0) => { const at = (d: string) => slashed(dayKey(plusDays(parseDay(d), days))); return b.end === b.start ? at(b.start) : `${at(b.start)} 到 ${at(b.end)}` }

/** 每一筆是一條橫線，從開始到結束；拖曳就能改日期。 */
export function Timeline(props: LayoutProps) {
  const { table, by, query, onOpen, onAdd, onChange, onConfig, onEdit } = props
  const api = useApi()
  const phone = usePhone()
  const saved = query.config.timeline ?? {}
  const pick = (name: string | undefined, ok: (f: Field) => boolean) => table.fields.find((f) => f.name === name && ok(f))
  const end = pick(saved.end, (f) => isDay(f) && f !== by)
  const lane = pick(saved.lane, (f) => canGroup(f.kind))
  // 沒有依人分列時，把負責人寫在日期後面，印出來才知道是誰的。
  const who = lane ? undefined : table.fields.find((f) => f.kind === 'person') ?? table.fields.find((f) => WHO.test(f.name) && f.name !== table.labelField && ['text', 'select', 'link'].includes(f.kind))
  const color = pick(saved.color, (f) => f.kind === 'select')
  const ownLinks = table.fields.filter((f) => (f.kind === 'links' || f.kind === 'link') && f.linkTable === table.name && !f.lookup)
  const wait = pick(saved.wait, (f) => ownLinks.includes(f))
  /** 直接在圖上改或新增時，旁邊那張小卡片。 */
  const [card, setCard] = useState<{ row: Row | null; preset: Record<string, CellValue>; labels?: Record<string, string | null>; at: { x: number; y: number } } | null>(null)
  const [drawn, setDrawn] = useState<{ lane: string; from: number; to: number } | null>(null)
  const [joining, setJoining] = useState<{ id: string; x: number; y: number } | null>(null)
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
  if (!bars.length) to = plusDays(parseDay(today), 45)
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
  const known = new Map(bars.map((b) => [b.row.id!, b]))
  const waitsFor = (b: Bar) => (wait ? splitMulti(b.row.values[wait.name] === null ? null : String(b.row.values[wait.name] ?? '')).flatMap((id) => known.get(id) ?? []) : [])
  /** 前面的延後了，要等它的也往後推；一路推到沒有撞到為止。moved 是已經決定好的新日期。 */
  const pushed = (moved: Map<string, { start: string; end: string }>) => {
    const extra = new Map<string, { bar: Bar; days: number }>()
    if (!wait) return extra
    const now = (b: Bar) => moved.get(b.row.id!) ?? { start: b.start, end: b.end }
    // 先後繞成一圈時不會無止境地推。
    for (let round = 0, again = true; again && round < bars.length; round++) {
      again = false
      for (const b of bars) {
        if (b.wrong || moved.has(b.row.id!) && !extra.has(b.row.id!)) continue
        const at = now(b)
        const need = Math.max(0, ...waitsFor(b).filter((p) => moved.has(p.row.id!) && p !== b).map((p) => {
          const end = now(p).end
          // 原本就在同一天交接的，維持同一天。
          return at.start > end || b.start === p.end && at.start === end ? 0 : between(at.start, end) + (b.start === p.end ? 0 : 1)
        }))
        if (!need) continue
        const days = (extra.get(b.row.id!)?.days ?? 0) + need
        extra.set(b.row.id!, { bar: b, days })
        moved.set(b.row.id!, { start: dayKey(plusDays(parseDay(b.start), days)), end: dayKey(plusDays(parseDay(b.end), days)) })
        again = true
      }
    }
    return extra
  }
  const alsoSaid = (extra: ReturnType<typeof pushed>) => (extra.size ? `，要等它的${listed([...extra.values()].map((e) => rowTitle(table.labelField, e.bar.row)))}也跟著往後` : '')
  /** 還沒等到前面做完就開始的。 */
  const early = bars.flatMap((b) => (b.wrong ? [] : waitsFor(b).filter((p) => p !== b && !p.wrong && b.start < p.end).map((p) => ({ b, p }))))
  const circles = (from: Bar, target: Bar): boolean => { const seen = new Set<Bar>(), go = (b: Bar): boolean => b === target || !seen.has(b) && (seen.add(b), waitsFor(b).some(go)); return go(from) }
  const join = (first: Bar, then: Bar) => {
    const [a, b] = [first, then].map((x) => rowTitle(table.labelField, x.row)), list = waitsFor(then)
    if (first === then || list.includes(first)) return
    if (circles(first, then)) return setSaid(`「${a}」已經在等「${b}」，不能反過來再等一次`)
    setSaid('')
    void onEdit!(table, { update: [{ id: then.row.id!, values: { [wait!.name]: wait!.kind === 'links' ? [...list.map((x) => x.row.id!), first.row.id!].join('\n') : first.row.id! } }] }, `「${b}」要等「${a}」做完`)
  }
  const [said, setSaid] = useState('')
  /** 先後是工作內容的一部分，標了就讓大家都看到，不必再存一次畫面。 */
  const share = (patch: TimelineConfig) => (props.onShare ? props.onShare({ timeline: { ...saved, ...patch } }) : set(patch))
  const canJoin = !!wait && !wait.readonly && table.can.update && !!onEdit && !phone && !props.paper
  const startJoin = (e: React.PointerEvent, b: Bar) => {
    if (e.button !== 0) return
    e.stopPropagation(); e.preventDefault()
    const area = grid.current!.getBoundingClientRect()
    let over: Element | null = null
    track((m) => { over = document.elementFromPoint(m.clientX, m.clientY); setJoining({ id: b.row.id!, x: m.clientX - area.left, y: m.clientY - area.top }) }, (done) => {
      setJoining(null)
      const then = known.get(over?.closest('[data-bar]')?.getAttribute('data-bar') ?? '')
      if (done && then) join(b, then)
    })
  }

  // 卡片上先放最常改的：名稱、負責人、進度、起訖、要等誰。
  const owner = lane && lane.kind !== 'multi' && !lane.readonly ? lane : who ?? table.fields.find((f) => f.kind === 'person')
  const state = color ?? table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name))
  const quick = [table.fields.find((f) => f.name === table.labelField), owner, state, by, end, wait].filter((f, i, all): f is Field => !!f && !f.readonly && !f.primaryKey && all.indexOf(f) === i)
  const canAdd = table.can.insert && !!onEdit && !by.readonly
  const showCard = (row: Row, at: { x: number; y: number }) => { if (!table.can.update || !onEdit || !quick.length) return onOpen(row); setCard({ row, preset: Object.fromEntries(quick.map((f) => [f.name, row.values[f.name] ?? null])), labels: row.labels, at }) }
  const saveCard = async (values: Record<string, CellValue>) => {
    const row = card!.row
    if (!row) return onEdit!(table, { insert: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== '')) }, `已新增「${String(values[table.labelField ?? ''] ?? '')}」`)
    const b = known.get(row.id!), next = { ...row, values: { ...row.values, ...values } }
    const start = rowDay(by, next), last = (end && rowDay(end, next)) || start
    const extra = b && start && last && last >= start ? pushed(new Map([[row.id!, { start, end: last }]])) : pushed(new Map())
    return onEdit!(table, { update: [{ id: row.id!, values }, ...[...extra.values()].map((e) => shifted(e.bar, e.days))] }, `已把「${rowTitle(table.labelField, next)}」改好${alsoSaid(extra)}`)
  }
  /** 在空白處拖出一條，就是一件新的事。 */
  const startDraw = (e: React.PointerEvent, l?: Lane) => {
    if (!canAdd || e.button !== 0 || e.pointerType === 'touch' || e.target !== e.currentTarget) return
    const edge = e.currentTarget.getBoundingClientRect().left, dayAt = (px: number) => Math.min(days - 1, Math.max(0, Math.floor((px - edge) / width)))
    const first = dayAt(e.clientX), at = e.clientX
    let last = first, far = false, y = e.clientY, px = e.clientX
    e.preventDefault()
    track((m) => {
      if (Math.abs(m.clientX - at) > 5) far = true
      last = dayAt(m.clientX); y = m.clientY; px = m.clientX
      if (far) setDrawn({ lane: l?.key ?? '', from: Math.min(first, last), to: Math.max(first, last) })
    }, (done) => {
      if (!done || !far) return setDrawn(null)
      const day = (n: number) => dayKey(plusDays(from, n)), like = l && lane && l.bars[0]?.row
      setCard({
        row: null, at: { x: px, y }, labels: like ? { [lane!.name]: like.labels[lane!.name] ?? null } : {},
        preset: { [by.name]: onDay(by, day(Math.min(first, last))), ...(end && { [end.name]: onDay(end, day(Math.max(first, last))) }), ...(like && { [lane!.name]: lane!.kind === 'multi' ? l!.key.slice(1) : like.values[lane!.name] ?? null }) },
      })
    })
  }
  const closeCard = () => { setCard(null); setDrawn(null) }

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
      const extra = n ? pushed(new Map([[b.row.id!, { start: day(b.start, s), end: day(b.end, n) }]])) : new Map()
      if (extra.size && onEdit) return void onEdit(table, { update: [{ id: b.row.id!, values }, ...[...extra.values()].map((x) => shifted(x.bar, x.days))] }, `已把「${rowTitle(table.labelField, b.row)}」改成 ${now}${alsoSaid(extra)}`)
      const next = n > 0 && !wait ? followers(b, day(b.end, n), n) : undefined, said = `已把「${rowTitle(table.labelField, b.row)}」改成 ${now}`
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
  // 每一條的位置，畫先後的線要用。
  const grid = useRef<HTMLDivElement>(null)
  const places = new Map<string, { left: number; right: number; y: number }>()
  let below = 48
  for (const l of lanes) {
    for (const b of l.bars) {
      const s = moving?.id === b.row.id ? moving : { start: 0, end: 0 }
      if (!places.has(b.row.id!)) places.set(b.row.id!, { left: label + x(b.start) + s.start * width, right: label + x(b.end) + (s.end + 1) * width - 2, y: below + GAP + b.level * (BAR + GAP) + BAR / 2 })
    }
    below += l.levels * (BAR + GAP) + GAP
  }
  const arrow = (a: { right: number; y: number }, b: { left: number; y: number }) => {
    const out = a.right + 8, into = b.left - 9, mid = a.y + (b.y > a.y ? 1 : -1) * (BAR / 2 + GAP / 2)
    return into >= out ? `M${a.right},${a.y}H${out}V${b.y}H${b.left - 2}` : `M${a.right},${a.y}H${out}V${mid}H${into}V${b.y}H${b.left - 2}`
  }
  const lines = !wait ? [] : bars.flatMap((b) => waitsFor(b).flatMap((p) => { const [a, z] = [places.get(p.row.id!), places.get(b.row.id!)]; return a && z && p !== b ? [{ key: `${p.row.id} ${b.row.id}`, d: arrow(a, z), bad: early.some((e) => e.b === b && e.p === p) }] : [] }))
  const pulling = joining && places.get(joining.id)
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
          {(ownLinks.length > 0 || props.onNewField) && <label>先後順序
            <select value={wait?.name ?? ''} onChange={(e) => {
              if (e.target.value !== NEW_WAIT) return void share({ wait: e.target.value || undefined })
              let name = '要等哪幾件'
              for (let n = 2; table.fields.some((f) => f.name === name); n++) name = `要等哪幾件 ${n}`
              void props.onNewField!({ name, kind: 'links', linkTable: table.name }).then((made) => { if (made) share({ wait: made }) })
            }}>
              <option value="">不標</option>
              {ownLinks.map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}
              {props.onNewField && !ownLinks.length && <option value={NEW_WAIT}>＋ 開始標哪件要等哪件</option>}
            </select>
          </label>}
          {canMove && !end?.readonly && bars.some((b) => !b.wrong) && <button onClick={() => setShifting(true)}>{picked ? `延後或提前「${rowTitle(table.labelField, picked.row)}」` : '延後或提前幾天'}</button>}
        </div>
        {used.length > 0 && <div className="legend" aria-label="顏色的意思">{used.map((o) => <span key={o}><span className="dot" data-hue={optionHue(color!, o)} /> {o}</span>)}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {page && page.total > page.rows.length && <p className="notice warn">共 {page.total.toLocaleString()} 筆，只畫出開始日最早的 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>}
        {page && !whole && <p className="notice warn">日期跨得太久，只畫出 {slashed(origin)} 到 {slashed(dayKey(to))}。用篩選縮小範圍，就能看到其他的。</p>}
        {page && !bars.length && <p className="hint">還沒有資料填了「{by.name}」。{canAdd && !phone && '在下面按住拖出一條，就是第一件事。'}</p>}
        {said && <p className="notice warn" role="status">{said}</p>}
        {clashes.length > 0 && (
          <div className="notice warn clashes" role="status">
            <strong>有 {clashes.length} 處時間重疊</strong>
            <ul>{clashes.slice(0, 5).map((c) => (
              <li key={`${c.who} ${c.a.row.id} ${c.b.row.id}`}><button className="link" title="在圖上找到這幾天" onClick={() => showDay(c.start)}>{c.who}：「{rowTitle(table.labelField, c.a.row)}」和「{rowTitle(table.labelField, c.b.row)}」，{slashed(c.start)}{c.end !== c.start && ` 到 ${slashed(c.end)}`}</button></li>
            ))}</ul>
            {clashes.length > 5 && <span>還有 {clashes.length - 5} 處，圖上用紅色標出來。</span>}
          </div>
        )}
        {early.length > 0 && (
          <div className="notice warn clashes" role="status">
            <strong>有 {early.length} 件在前面做完之前就開始</strong>
            <ul>{early.slice(0, 5).map(({ b, p }) => <li key={`${b.row.id} ${p.row.id}`}><button className="link" title="在圖上找到這幾天" onClick={() => showDay(b.start)}>「{rowTitle(table.labelField, b.row)}」{slashed(b.start)} 開始，但「{rowTitle(table.labelField, p.row)}」{slashed(p.end)} 才做完</button></li>)}</ul>
            {canMove && !end?.readonly && onEdit && <button onClick={() => {
              const extra = pushed(new Map(early.map(({ p }) => [p.row.id!, { start: p.start, end: p.end }])))
              // 前面的自己也要等別件時，它也可能需要往後。
              void onEdit(table, { update: [...extra.values()].map((x) => shifted(x.bar, x.days)) }, `已把${listed([...extra.values()].map((x) => rowTitle(table.labelField, x.bar.row)))}往後排，接在前面做完之後`)
            }}>都往後排，接在前面做完之後</button>}
          </div>
        )}
        {(bars.length > 0 || page && canAdd && !phone) && (
          <div className="time-box" ref={box}>
            <div className="time-grid" ref={grid} data-waits={!!wait || undefined} style={{ width: label + days * width, '--label': `${label}px` } as React.CSSProperties}>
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
              {(lines.length > 0 || pulling) && <svg className="time-waits" aria-hidden width={label + days * width} height={below}>
                <defs>{['ok', 'bad'].map((k) => <marker key={k} id={`wait-${k}`} data-bad={k === 'bad' || undefined} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" /></marker>)}</defs>
                {lines.map((l) => <path key={l.key} d={l.d} data-bad={l.bad || undefined} markerEnd={`url(#wait-${l.bad ? 'bad' : 'ok'})`} />)}
                {pulling && <path className="joining" d={`M${pulling.right},${pulling.y}L${joining!.x},${joining!.y}`} />}
              </svg>}
              {lanes.map((l) => (
                <div className="time-row" key={l.key} role="group" aria-label={l.name} style={{ height: l.levels * (BAR + GAP) + GAP }}>
                  <div className="time-label" title={l.name}>
                    {l.row ? <button onClick={() => onOpen(l.row!)}>{l.name}</button> : <><span className="ellipsis">{l.name}</span><span className="hint">{l.bars.length}</span></>}
                  </div>
                  <div className="time-track" data-draw={canAdd || undefined} onPointerDown={(e) => startDraw(e, l)}>
                    {drawn?.lane === l.key && <i className="time-drawn" style={{ left: drawn.from * width, width: (drawn.to - drawn.from + 1) * width - 2 }} />}
                    {l.clashes.map((c) => <i key={`${c.a.row.id} ${c.b.row.id}`} className="time-clash" style={{ left: x(c.start), width: (between(c.start, c.end) + 1) * width - 2 }} />)}
                    {l.bars.map((b) => {
                      const shift = moving?.id === b.row.id ? moving : { start: 0, end: 0 }
                      const left = x(b.start) + shift.start * width, right = x(b.end) + (shift.end + 1) * width
                      const title = rowTitle(table.labelField, b.row)
                      const span = `${slashed(b.start)}${b.end !== b.start ? ` 到 ${slashed(b.end)}，共 ${between(b.start, b.end) + 1} 天` : ''}`
                      const wide = right - left > 70
                      return (
                        <div key={b.row.id} className="time-bar" data-bar={b.row.id} data-hue={hue(b)} data-wrong={b.wrong || undefined} data-moving={!!(shift.start || shift.end) || undefined}
                          style={{ left, width: Math.max(8, right - left - 2), top: GAP + b.level * (BAR + GAP), height: BAR }}>
                          <button aria-label={`${title}，${span}`} title={`${title}\n${span}${b.wrong ? `\n「${end!.name}」比「${by.name}」早，請檢查` : ''}`} style={{ cursor: canMove ? 'grab' : undefined }}
                            onPointerDown={(e) => canMove && startDrag(e, b, 'move')} onClick={(e) => { if (!dragged.current) showCard(b.row, { x: e.clientX || e.currentTarget.getBoundingClientRect().left, y: e.clientY || e.currentTarget.getBoundingClientRect().top }); setTouched(b.row.id!); dragged.current = false }}
                            onContextMenu={(e) => { if (!canMove || end?.readonly || b.wrong) return; e.preventDefault(); setTouched(b.row.id!); setShifting(true) }}>
                            {wide && <span className="ellipsis">{title}</span>}
                          </button>
                          {!lane && !b.wrong && !shift.start && !shift.end && <span className="time-name">{slashed(b.start).slice(5)}{b.end !== b.start && ` 到 ${slashed(b.end).slice(5)}`}{who && display(who, b.row) && `　${display(who, b.row)}`}</span>}
                          {(shift.start !== 0 || shift.end !== 0) && <span className="time-name time-moving">{slashed(dayKey(plusDays(parseDay(b.start), shift.start))).slice(5)}{end && ` 到 ${slashed(dayKey(plusDays(parseDay(b.end), shift.end))).slice(5)}`}</span>}
                          {!shift.start && !shift.end && (b.wrong || !wide && lane && l.bars.every((o) => o === b || o.level !== b.level || o.start < b.start || x(o.start) - right > 90))
                            && <span className="time-name" onClick={() => onOpen(b.row)}>{[!wide && lane && title, b.wrong && '⚠ 結束比開始早'].filter(Boolean).join('　')}</span>}
                          {canMove && canStretch && <i className="time-grip" data-side="start" onPointerDown={(e) => startDrag(e, b, 'start')} />}
                          {canStretch && <i className="time-grip" data-side="end" onPointerDown={(e) => startDrag(e, b, 'end')} />}
                          {canJoin && !b.wrong && <i className="time-join" title="拖到要等這件做完的那一條" onPointerDown={(e) => startJoin(e, b)} />}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              {canAdd && !phone && !props.paper && (
                <div className="time-row time-new" style={{ height: BAR + GAP * 2 }}>
                  <div className="time-label"><span className="hint">＋ 新的事</span></div>
                  <div className="time-track" data-draw onPointerDown={(e) => startDraw(e)}>
                    {drawn?.lane === '' && <i className="time-drawn" style={{ left: drawn.from * width, width: (drawn.to - drawn.from + 1) * width - 2 }} />}
                    {!drawn && <span className="time-invite">按住這裡往右拖，拖出一條就是新增一件事</span>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        <div className="chart-tools">
          {page && <span className="hint">共 {page.total.toLocaleString()} 筆。{canMove && !phone && (canStretch ? '拖曳橫條改日期，拉兩端改長短；點一下改名稱、負責人與進度。' + (canJoin ? '把右邊的小圓點拖到另一條，就是「那一件要等這件做完」。' : '') : '拖曳就能改日期。')}</span>}
          {table.can.insert && <button className="link" onClick={() => onAdd({ [by.name]: onDay(by, today) })}>＋ 新增一筆</button>}
        </div>
      </div>
      {shifting && <ShiftDialog first={picked?.row.id ?? ''} bars={bars.filter((b) => !b.wrong)} title={(b) => rowTitle(table.labelField, b.row)} behind={behind} onClose={() => setShifting(false)}
        onShift={(list, days) => {
          const extra = pushed(new Map(list.map((b) => [b.row.id!, { start: dayKey(plusDays(parseDay(b.start), days)), end: dayKey(plusDays(parseDay(b.end), days)) }])))
          const said = `已把${listed(list.map((b) => rowTitle(table.labelField, b.row)))}${days > 0 ? '延後' : '提前'} ${Math.abs(days)} 天${alsoSaid(extra)}`
          void props.onShift([...list.map((b) => shifted(b, days)), ...[...extra.values()].map((x) => shifted(x.bar, x.days))], said)
        }} />}
      {card && <BarCard key={card.row?.id ?? 'new'} table={table} fields={quick} {...card} onSave={saveCard} onClose={closeCard} onOpen={(values) => { closeCard(); if (card.row) onOpen(card.row); else onAdd(values) }} />}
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
