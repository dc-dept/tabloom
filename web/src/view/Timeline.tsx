import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canGroup, sortIds, splitMulti, type CellValue, type Field, type Row, type TimelineConfig } from '../../../shared/types.ts'
import { Editable } from './Editable.tsx'
import { BarCard } from './BarCard.tsx'
import { PlanMarks, type Marking } from './PlanMarks.tsx'
import { alsoBusy, between, dayKey, dayName, onDay, parseDay, plusDays, rowDay, slashed, sortedBy, Undated, UndatedButton, useListing } from './Calendar.tsx'
import { display, optionHue, rowTitle } from '../ui/format.ts'
import { useApi } from '../api.ts'
import { WaitsDialog } from './WaitsDialog.tsx'
import { awayFrom, HOWS, joinOf, LineCard, linesAt, pathOf, sayLine, type How, type Point, type Side, type WaitLine } from './WaitLines.tsx'
import { useRows, type FollowUp, type LayoutProps } from './layout.ts'
import { did, GanttTry, useTry, type SkillStep } from './GanttTry.tsx'
import { Dialog, Hint, LayoutSet, ViewTools } from '../ui/ui.tsx'
import { ENDS, WHO } from '../ui/names.ts'
import { cardColor, usePaint } from './marks.ts'
import { holdDrag } from '../ui/hold.ts'
import { usePhone } from '../ui/phone.ts'
import { SayBar } from '../ask/Say.tsx'
import { saidText, sayFields, storedOf } from '../ask/sayFields.ts'
import type { SayChange } from '../../../shared/ask/say.ts'
import { canListen } from '../ask/listen.ts'
import { track } from '../ui/track.ts'
import { byKey } from '../ui/focus.ts'

/** 伺服器一次最多給的筆數。 */
const MAX = 500
/** 一次最多畫幾天，再長就只畫今天附近。 */
/** 依人分列時，一列在這個件數以內，每一件的名稱都寫得出來。 */
const NAMED = 12
/** 名稱大約多寬，用來排開橫條。 */
const textWidth = (text: string) => [...text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 13 : 7.5), 0)
const MAX_DAYS = 1500
/** 看名稱就知道是「要先做完的那幾件」；「相關工作」這種只是有關聯，不能當成先後。 */
const WAITS = /等|先做|先完成|前置|前面|前一|依賴|相依|depend|block|predecessor/i
const ZOOMS = [['全部', 0], ['週', 34], ['月', 13], ['季', 4.5]] as const
/** 這幾種欄位分的是類別，同時有好幾件很正常，不必說重疊。 */
const CATEGORY = /狀態|進度|階段|類|優先|等級|標籤|部門|地點/
const BAR = 26, GAP = 6
/** 手機上點選後，橫條左右各要多少像素才放得下把手。 */
const GRAB = 34
/** 這樣的狀態算做完，大項上寫「做完幾件」。 */
const DONE = /^已?(完成|結束|結案|做完|驗收)/

export const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

interface Place { left: number; right: number; y: number }
/** 一條先後的兩頭和接法。 */
interface Tie { from: Bar; to: Bar; how: How }
interface Bar { row: Row; start: string; /** 包含這一天。 */ end: string; wrong: boolean; level: number; /** 底下的小項；有的話，起訖由它們決定。 */ kids: Bar[]; mark: boolean; /** 原定的日期。 */ was?: { start: string; end: string } }
interface Lane { key: string; name: string; row?: Row; bars: Bar[]; levels: number; clashes: Clash[]; depth?: number }
/** 同一個人的兩件事在這幾天撞在一起。 */
interface Clash { a: Bar; b: Bar; start: string; end: string }

const listed = (names: string[]) => (names.length <= 3 ? `「${names.join('、')}」` : `「${names[0]}」和後面共 ${names.length} 件`)
const spanText = (b: Bar, days = 0) => { const at = (d: string) => slashed(dayKey(plusDays(parseDay(d), days))); return b.end === b.start ? at(b.start) : `${at(b.start)} 到 ${at(b.end)}` }

const leaves = (b: Bar): Bar[] => (b.kids.length ? b.kids.flatMap(leaves) : [b])
const family = (b: Bar): Bar[] => [b, ...b.kids.flatMap(family)]
const span = (list: { start: string; end: string }[]) => ({ start: list.reduce((a, b) => (b.start < a ? b.start : a), list[0]!.start), end: list.reduce((a, b) => (b.end > a ? b.end : a), list[0]!.end) })
const moreLess = (days: number) => (days > 0 ? `晚 ${days} 天` : `早 ${-days} 天`)

/** 手指移動多少算幾天。整份計畫擠在一個畫面時一天只有幾個像素，手指拖不準，所以前七天每天至少 18 像素，再遠就照圖上的寬度。 */
const fingerDays = (px: number, width: number) => {
  const step = Math.max(width, 18), near = step * 7, far = Math.abs(px)
  return Math.sign(px) * (far <= near ? far / step : 7 + (far - near) / width)
}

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
  /** 表裡本來就有、又只有一欄說得通時，不必自己去設定打開。有兩欄以上就不猜；關掉過的存成空字串，不會又打開。 */
  const sole = (now: string | undefined, fits: Field[]) => (now === undefined && fits.length === 1 ? fits[0] : undefined)
  const wait = pick(saved.wait, (f) => ownLinks.includes(f)) ?? sole(saved.wait, ownLinks.filter((f) => f.kind === 'links' && WAITS.test(f.name)))
  const waitStart = pick(saved.waitStart, (f) => f.kind === 'links' && ownLinks.includes(f)), waitEnd = pick(saved.waitEnd, (f) => f.kind === 'links' && ownLinks.includes(f))
  /** 每一種接法記在哪一欄。 */
  const tieFields = ([['after', wait], ['start', waitStart], ['end', waitEnd]] as [How, Field | undefined][]).filter((x): x is [How, Field] => !!x[1])
  const part = pick(saved.part, (f) => f.kind === 'link' && ownLinks.includes(f))
  const mark = pick(saved.mark, (f) => f.kind === 'checkbox') ?? sole(saved.mark, table.fields.filter((f) => f.kind === 'checkbox' && /里程碑/.test(f.name)))
  const planStart = pick(saved.planStart, (f) => isDay(f) && f !== by), planEnd = pick(saved.planEnd, (f) => isDay(f) && f !== end)
  const [marking, setMarking] = useState(false)
  /** 旁邊列出能做的每一件事。 */
  const [trying, setTrying] = useTry(!!table.sampled && table.can.update && !!onEdit && !props.paper)
  const [undated, setUndated] = useState(0), [listing, setListing] = useListing()
  const [ordering, setOrdering] = useState(false)
  /** 手機上按了「連線」，正在等他點後面那一件。 */
  const [tying, setTying] = useState<Bar | null>(null)
  /** 收起來的大項，只影響自己的畫面。 */
  const [folded, setFolded] = useState<string[]>([])
  /** 直接在圖上改或新增時，旁邊那張小卡片。 */
  const [card, setCard] = useState<{ row: Row | null; preset: Record<string, CellValue>; labels?: Record<string, string | null>; at: { x: number; y: number }; /** 拖出了好幾天，但這張表沒有結束日可以記。 */ until?: string } | null>(null)
  const [drawn, setDrawn] = useState<{ lane: string; from: number; to: number } | null>(null)
  /** 正在拉的線：from 是固定的那一頭，over 是放開就會接到的那一件。 */
  const [joining, setJoining] = useState<{ from: Point; x: number; y: number; /** 手指或滑鼠在畫面上的位置；說明跟著它，不會把圖撐大。 */ at: Point; over: string | null; /** 會接在那一件的哪一端。 */ side: Side; /** 放開就會變成怎樣。 */ text: string } | null>(null)
  /** 選到的線；疊在一起的好幾條時先挑一條。keyed 是用鍵盤打開的，關掉後游標要回到線上。 */
  const [line, setLine] = useState<{ keys: string[]; at: Point; keyed?: boolean } | null>(null)
  /** 滑鼠或游標指著的線。 */
  const [aimed, setAimed] = useState<string | null>(null), [stop, setStop] = useState('')
  /** 滑鼠停在線上時，旁邊出現「刪線」。 */
  const [cut, setCut] = useState<{ keys: string[]; at: Point } | null>(null)
  const pressed = useRef<Point>({ x: 0, y: 0 })
  /** 用說的改：剛改到的那幾件亮一下，旁邊寫原本是哪天。 */
  const [saying, setSaying] = useState(false), [fresh, setFresh] = useState<Map<string, string> | null>(null)
  useEffect(() => { if (!fresh) return; const timer = setTimeout(() => setFresh(null), 9000); return () => clearTimeout(timer) }, [fresh])
  const set = (patch: TimelineConfig) => onConfig({ timeline: { ...saved, ...patch } })
  const { page, setPage, error, read, calm } = useRows(table, sortedBy(query, { field: by.name, desc: false }), [{ field: by.name, op: 'notEmpty' }], MAX)
  // 大項可以不填日期，照底下的小項算。
  const blank = useRows(table, query, part ? [{ field: by.name, op: 'empty' }] : null, MAX).page
  const paintRow = usePaint(table)
  const [chosen, setZoom] = useState<number | null>(null)
  const [moving, setMoving] = useState<{ id: string; start: number; end: number } | null>(null)
  const [shifting, setShifting] = useState(false), [alone, setAlone] = useState(false)
  /** 剛點過的那一件，按「延後」時就不必再選。 */
  const [touched, setTouched] = useState('')
  // 改完或換了資料就放掉，按鈕上才不會留著上一件的名字。手機上留著，才能接著拉另一頭。
  useEffect(() => { if (!phone) setTouched('') }, [query.version])
  const dragged = useRef(false)
  const box = useRef<HTMLDivElement>(null), tools = useRef<HTMLDivElement>(null)
  // 上面的說明很多、畫面又矮時，圖至少留這麼高，放不下就捲動。
  useLayoutEffect(() => { const el = box.current; if (el) el.style.minHeight = `${Math.min(phone ? 320 : 260, el.scrollHeight + 2)}px` })
  const [room, setRoom] = useState(0), [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const see = new ResizeObserver(([e]) => { if (e!.contentRect.width > 0) setRoom(Math.floor(e!.contentRect.width)); setWide(tools.current!.clientWidth >= 900) })
    see.observe(tools.current!)
    return () => see.disconnect()
  }, [])

  const all = new Map([...page?.rows ?? [], ...blank?.rows ?? []].map((r) => [r.id!, r]))
  const above = (row: Row) => { const id = part && row.values[part.name]; return id === null || id === undefined ? undefined : all.get(String(id)) }
  /** 一路往上的大項；填成一圈的（甲屬於乙、乙又屬於甲）當作沒有大項。 */
  const chain = (row: Row): Row[] => { const list: Row[] = []; for (let up = above(row); up; up = above(up)) { if (up === row) return []; if (list.includes(up)) break; list.push(up) } return list }
  const under = new Map<string, Row[]>()
  if (part) for (const row of all.values()) { const up = chain(row)[0]; if (up) under.set(up.id!, [...under.get(up.id!) ?? [], row]) }
  const barsOf = (row: Row): Bar[] => {
    const marked = !!mark && row.values[mark.name] === true
    const kids = (under.get(row.id!) ?? []).flatMap(barsOf).toSorted((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    if (kids.length) { const before = kids.flatMap((k) => k.was ?? []); return [{ row, ...span(kids), wrong: false, level: 0, kids, mark: false, was: before.length ? span(before) : undefined }] }
    const start = rowDay(by, row)
    if (!start || !/^\d{4}-/.test(start)) return []
    const plan = planStart && rowDay(planStart, row), until = (planEnd && rowDay(planEnd, row)) || plan
    const was = plan && until && until >= plan ? { start: plan, end: until } : undefined
    const last = end && rowDay(end, row)
    const wrong = !!last && last < start
    return [{ row, start, end: last && !wrong && /^\d{4}-/.test(last) ? last : start, wrong, level: 0, kids: [], mark: marked && !wrong, was }]
  }
  const roots = [...all.values()].filter((r) => !chain(r).length).flatMap(barsOf).toSorted((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  const bars = roots.flatMap(family)
  const drawnDays = bars.flatMap((b) => (b.was ? [b, b.was] : [b]))
  const today = dayKey(new Date())
  const first = drawnDays.reduce((a, b) => (b.start < a ? b.start : a), bars[0]?.start ?? today)
  const last = drawnDays.reduce((a, b) => (b.end > a ? b.end : a), bars[0]?.end ?? today)
  const whole = between(first, last) <= MAX_DAYS
  const near = !whole && today >= first && today <= last
  // 前後各留一點空間，才拖得出去；今天就在附近時一起畫進來。
  let from = plusDays(parseDay(whole ? first : near ? dayKey(plusDays(parseDay(today), -500)) : first), -4)
  let to = plusDays(parseDay(whole ? last : dayKey(plusDays(from, MAX_DAYS))), 12)
  // 只在剛打開時決定一次：旁邊打開一筆資料時，圖不會自己換比例。
  const opened = useRef<number | null>(null)
  // 橫條右邊還要寫日期和負責人，最後一件也要放得下。
  const label = phone ? 104 : 190, beside = lane ? (phone ? 84 : 0) : phone ? (who ? 140 : 100) : who ? 190 : 150, space = room - label - 4
  // 手機上點選了最前面的一件時，左邊才多留一點放把手；一直留著會讓整張圖更擠。
  const grabbed = phone && bars.find((b) => b.row.id === touched)
  if (grabbed && whole && space - beside > GRAB * 2) {
    const z = chosen ?? opened.current, lead = z ? GRAB / ZOOMS[z]![1] : GRAB * (between(grabbed.start, last) + 1) / (space - beside - GRAB), at = plusDays(parseDay(grabbed.start), -Math.ceil(lead))
    if (at < from) from = at
  }
  if (whole && today < first && between(today, first) <= 120) from = plusDays(parseDay(today), -7)
  if (whole && today > last && between(last, today) <= 120) to = plusDays(parseDay(today), 14)
  if (space > beside * (phone ? 1.4 : 2)) { const least = Math.ceil(beside * between(dayKey(from), last) / (space - beside)); if (whole && between(last, dayKey(to)) < least) to = plusDays(parseDay(last), least) }
  if (!bars.length) to = plusDays(parseDay(today), 45)
  const origin = dayKey(from), days = between(origin, dayKey(to)) + 1
  // 先試著一次看到全部；擠到看不清楚時，才改成要左右捲的比例。
  const fit = Math.min(34, space / days)
  if (opened.current === null && page && room) opened.current = fit >= (phone ? 1 : 4.5) ? 0 : between(first, last) <= 45 ? 1 : between(first, last) <= 300 ? 2 : 3
  const zoom = props.paper ? 0 : chosen ?? opened.current ?? 0
  const width = zoom ? ZOOMS[zoom]![1] : Math.max(phone ? 1.2 : 2, fit)
  const x = (day: string) => between(origin, day) * width

  const lanes: Lane[] = []
  const list = (b: Bar, depth: number) => {
    lanes.push({ key: b.row.id!, name: rowTitle(table, b.row), row: b.row, bars: [b], levels: 1, clashes: [], depth })
    if (props.paper || !folded.includes(b.row.id!)) for (const k of b.kids) list(k, depth + 1)
  }
  if (!lane) for (const b of roots) list(b, 0)
  else {
    const byName = new Map<string, Bar[]>()
    // 大項只是把小項包起來，依人分列時不必再畫一次。
    for (const b of bars.filter((x) => !x.kids.length)) {
      const names = lane.kind === 'multi' ? splitMulti(b.row.values[lane.name] ?? null) : [display(lane, b.row)]
      for (const name of names.length ? names : ['']) byName.set(name, [...byName.get(name) ?? [], { ...b }])
    }
    const rank = (name: string) => (name === '' ? Infinity : lane.options ? lane.options.indexOf(name) : 0)
    for (const [name, list] of [...byName].toSorted(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'zh-TW', { numeric: true }))) {
      // 時間重疊的往下疊，不會互相蓋住。
      // 名稱寫在短的橫條旁邊，也算進去，才不會有的有名字、有的沒有；一列太多件時就不算，免得拉得太高。
      const ends: string[] = [], edge: number[] = [], roomy = list.length <= NAMED
      for (const b of list) {
        const right = x(b.end) + width, short = right - x(b.start) <= 70 || b.mark
        const free = ends.findIndex((e, i) => e < b.start && (!roomy || edge[i]! < x(b.start)))
        b.level = free < 0 ? ends.length : free
        ends[b.level] = b.end
        edge[b.level] = right + (short ? 10 + textWidth(rowTitle(table, b.row)) : 0)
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
    // 剛改過或點過某一件，換比例後還要看得到它。
    const target = picked?.start ?? (today >= origin && today <= dayKey(to) ? today : first)
    // 從星期一開始，左邊才不會露出半個日期。
    const lead = Math.max(0, Math.floor((x(target) - box.current.clientWidth * 0.3) / width))
    box.current.scrollLeft = Math.max(0, lead - (plusDays(from, lead).getDay() + 6) % 7) * width - 4
  }, [ready, zoom, origin, room > 0])

  const clashes = lanes.flatMap((l) => l.clashes.map((c) => ({ ...c, who: l.name })))
  const showDay = (day: string) => box.current?.scrollTo({ left: Math.max(0, x(day) - box.current.clientWidth * 0.3), behavior: 'smooth' })

  const canMove = table.can.update && !by.readonly
  const picked = bars.find((b) => b.row.id === touched && !b.wrong)
  /** 依人分列時每一列的橫條是另外排的，所以比編號。 */
  const isPicked = (b: Bar) => !!picked && picked.row.id === b.row.id
  const canStretch = table.can.update && !!end && !end.readonly
  /** 沒有選結束日時：表裡已經有就用它，沒有就加一個。 */
  const spareEnd = end ? undefined : table.fields.find((f) => isDay(f) && f !== by && !f.readonly && ENDS.test(f.name))
  const canEnd = !end && !props.paper && table.can.update && !!onEdit && (!!spareEnd || !!props.onNewField)
  const byId = (list: Bar[], b: Bar) => list.some((o) => o.row.id === b.row.id)
  /** 排在這一件後面的；依人分列時只看同一個人的。資料沒有全部讀進來時不知道，就不列。 */
  const behind = (b: Bar) => !page || page.total > page.rows.length ? [] : (lane ? lanes.find((l) => byId(l.bars, b))?.bars ?? [] : bars)
    .filter((o) => o.row.id !== b.row.id && !o.wrong && o.start > b.end && !o.kids.length).toSorted((x, y) => (x.start < y.start ? -1 : 1))
  /** 這幾件連同底下的小項都移動幾天。 */
  const shifted = (list: Bar[], days: number) => [...new Set(list.flatMap(family).map((b) => b.row))].flatMap((row) => {
    const values = Object.fromEntries([by, ...(end && !end.readonly ? [end] : [])].flatMap((f) => { const d = rowDay(f, row); return d ? [[f.name, onDay(f, dayKey(plusDays(parseDay(d), days)), row.values[f.name])]] : [] }))
    return Object.keys(values).length ? [{ id: row.id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, row.values[n] ?? null])) }] : []
  })
  const newDays = (list: Bar[], start: number, end = start) => new Map(list.flatMap(leaves).map((b) => [b.row.id!, { start: dayKey(plusDays(parseDay(b.start), start)), end: dayKey(plusDays(parseDay(b.end), end)) }]))
  /** 延後之後撞到原本排在後面的事：問要不要一起延。依人分列時只看同一個人的。 */
  const followers = (b: Bar, until: string, days: number): FollowUp | undefined => {
    const after = behind(b)
    const hit = after.filter((o) => o.start <= until)
    if (!hit.length) return
    const who = listed(after.map((o) => rowTitle(table, o.row)))
    return {
      why: `現在和後面的「${rowTitle(table, hit[0]!.row)}」時間重疊`, text: `${who}也延 ${days} 天`, done: `已把${who}延後 ${days} 天`,
      update: shifted(after, days),
    }
  }
  const known = new Map(bars.map((b) => [b.row.id!, b]))
  /** 這一欄連到的，被篩選掉、沒有畫出來的也在裡面，改線時不能不見。 */
  const idsIn = (b: Bar, f: Field) => splitMulti(String(b.row.values[f.name] ?? '') || null)
  const ties = (b: Bar) => tieFields.flatMap(([how, f]) => idsIn(b, f).flatMap((id) => { const p = known.get(id); return p && p !== b ? [{ p, how }] : [] }))
  const waitsFor = (b: Bar) => ties(b).map((t) => t.p)
  /** 前面的延後了，要等它的也往後推；一路推到沒有撞到為止。moved 是已經決定好的新日期。 */
  const pushed = (moved: Map<string, { start: string; end: string }>) => {
    const extra = new Map<string, { bar: Bar; days: number }>()
    if (!tieFields.length) return extra
    const now = (b: Bar): { start: string; end: string } => (b.kids.length ? span(b.kids.map(now)) : moved.get(b.row.id!) ?? b)
    // 先後繞成一圈時不會無止境地推。
    for (let round = 0, again = true; again && round < bars.length; round++) {
      again = false
      for (const b of bars) {
        const free = leaves(b).filter((l) => !l.wrong && (!moved.has(l.row.id!) || extra.has(l.row.id!)))
        if (b.wrong || !free.length) continue
        const at = now(b)
        const need = Math.max(0, ...ties(b).filter(({ p }) => leaves(p).some((l) => moved.has(l.row.id!))).map(({ p, how }) => {
          const { start, end } = now(p)
          if (how !== 'after') return how === 'start' ? between(at.start, start) : between(at.end, end)
          // 原本就在同一天交接的，維持同一天。
          return at.start > end || b.start === p.end && at.start === end ? 0 : between(at.start, end) + (b.start === p.end ? 0 : 1)
        }))
        if (!need) continue
        for (const l of free) {
          const days = (extra.get(l.row.id!)?.days ?? 0) + need
          extra.set(l.row.id!, { bar: l, days })
          moved.set(l.row.id!, newDays([l], days).get(l.row.id!)!)
        }
        again = true
      }
    }
    return extra
  }
  const alsoSaid = (extra: ReturnType<typeof pushed>) => {
    if (!extra.size) return ''
    // 自動往後排時不會跳過假日，原本不在週末的要說一聲。
    const off = (day: string, by = 0) => [0, 6].includes(plusDays(parseDay(day), by).getDay())
    const weekend = [...extra.values()].filter(({ bar: b, days }) => !off(b.start) && !off(b.end) && (off(b.start, days) || off(b.end, days)))
    const names = [...extra.values()].map((e) => rowTitle(table, e.bar.row))
    return `，要等它的${names.length > 2 ? ` ${names.length} 件` : listed(names)}也往後排好了${weekend.length ? `，有 ${weekend.length} 件碰到週末` : ''}`
  }
  /**
   * 往後排之後落在週末的，接著可以一次改到平日：從下一個平日開始，要做的平日天數不變，後面等它的再往後讓。
   * 開始日與完成日都能改才行。
   */
  const toWeekdays = (extra: ReturnType<typeof pushed>): FollowUp | undefined => {
    if (!end || end.readonly || by.readonly) return
    const next = (day: string, by: number) => dayKey(plusDays(parseDay(day), by)), off = (day: string) => [0, 6].includes(parseDay(day).getDay())
    const was = (b: Bar) => { const days = extra.get(b.row.id!)?.days ?? 0; return { start: next(b.start, days), end: next(b.end, days) } }
    const placed = new Map<string, { start: string; end: string }>(), changed: Bar[] = []
    for (const b of bars.filter((x) => !x.wrong && !x.kids.length).toSorted((a, z) => was(a).start.localeCompare(was(z).start))) {
      const tied = [b, ...uppers(b)].flatMap(ties).flatMap(({ p, how }) => leaves(p).map((l) => ({ p: l, how }))).filter(({ p }) => p !== b)
      const all = tied.map((t) => t.p), before = tied.filter(({ p }) => placed.has(p.row.id!)), old = was(b)
      if (!extra.has(b.row.id!) && !before.length) continue
      let start = before.reduce((day, { p, how }) => { const at = placed.get(p.row.id!)!, free = how === 'after' ? next(at.end, b.start === p.end ? 0 : 1) : how === 'start' ? at.start : next(at.end, -between(b.start, b.end)); return free > day ? free : day }, /* 等的都重新排過時，不必停在剛才被推到的地方。 */ before.length && before.length === all.length ? b.start : old.start)
      // 沒有被往後推、也沒有撞到的，照原本的。
      if (!extra.has(b.row.id!) && start === old.start) continue
      while (off(start)) start = next(start, 1)
      let work = Array.from({ length: Math.min(between(b.start, b.end) + 1, MAX_DAYS) }, (_, i) => next(b.start, i)).filter((d) => !off(d)).length, last = start
      if (!work) last = next(start, between(b.start, b.end))
      while (--work > 0) do last = next(last, 1); while (off(last))
      placed.set(b.row.id!, { start, end: last })
      if (start !== old.start || last !== old.end) changed.push(b)
    }
    if (!changed.length) return
    const dates = (b: Bar, at: { start: string; end: string }) => ({ [by.name]: onDay(by, at.start, b.row.values[by.name]), ...(b.row.values[end.name] != null && { [end.name]: onDay(end, at.end, b.row.values[end.name]) }) })
    return { why: '', text: '改排到平日', done: `已把${changed.length > 2 ? ` ${changed.length} 件` : listed(changed.map((b) => rowTitle(table, b.row)))}改排到平日，工作天數不變`, update: changed.map((b) => ({ id: b.row.id!, values: dates(b, placed.get(b.row.id!)!), expect: dates(b, was(b)) })) }
  }
  const offWeekend = (extra: ReturnType<typeof pushed>) => (/碰到週末/.test(alsoSaid(extra)) ? toWeekdays(extra) : undefined)
  /** 還沒等到前面做完就開始的。 */
  const early = bars.flatMap((b) => (b.wrong ? [] : ties(b).filter(({ p, how }) => !p.wrong && (how === 'after' ? b.start < p.end : how === 'start' ? b.start < p.start : b.end < p.end)).map(({ p, how }) => ({ b, p, how }))))
  const extraMoves = (extra: ReturnType<typeof pushed>) => [...extra.values()].flatMap((e) => shifted([e.bar], e.days))
  const uppers = (b: Bar) => chain(b.row).flatMap((r) => known.get(r.id!) ?? [])
  /** 大項要等小項都做完；小項也要等大項在等的事。 */
  const circles = (from: Bar, target: Bar, /** 正要拿掉的那一條，不算。 */ except?: { from: Bar; to: Bar }): boolean => {
    const before = (b: Bar) => waitsFor(b).filter((p) => !(except && b === except.to && p === except.from))
    const seen = new Set<Bar>(), go = (b: Bar): boolean => b === target || !seen.has(b) && (seen.add(b), [...before(b), ...b.kids, ...uppers(b).flatMap(before)].some(go))
    return go(from)
  }
  /**
   * 畫一條線、改接、對調或刪掉，都在這裡存：was 是原本的那一條，now 是改成的樣子。
   * 沒有存成時回傳原因，或 false（原因已經在別處說了）。
   */
  const saveLine = async (was: Tie | null, now: Tie | null): Promise<string | boolean> => {
    const me = await steady()
    // 剛復原或剛改完，圖上已經不是拉線時的那一份：用最新的再做一次，不必請他重拉。
    if (me.page !== page) {
      const again = (t: Tie | null) => { const [from, to] = [t && me.known.get(t.from.row.id!), t && me.known.get(t.to.row.id!)]; return t && from && to ? { from, to, how: t.how } : null }
      const [a, b] = [again(was), again(now)]
      if (was && !(a && me.ties(a.to).some((t) => t.p === a.from && t.how === a.how)) || now && !b) return '圖上剛換成最新的，這條線已經不一樣了，請再看一次。'
      return me.saveLine(a, b)
    }
    const name = (b: Bar) => rowTitle(table, b.row), next = new Map<Bar, Record<string, string[]>>(), fieldOf = (how: How) => tieFields.find(([h]) => h === how)?.[1]
    const has = (b: Bar, f: Field) => next.get(b)?.[f.name] ?? idsIn(b, f), put = (b: Bar, field: string, ids: string[]) => next.set(b, { ...next.get(b), [field]: ids })
    const drop = (t: Tie) => { const f = fieldOf(t.how)!; put(t.to, f.name, has(t.to, f).filter((id) => id !== t.from.row.id)) }
    if (was) drop(was)
    let instead = '', fresh: string | undefined
    if (now) {
      const { from, to, how } = now, same = ties(to).find((t) => t.p === from && !(was && was.to === to && was.from === from && was.how === t.how))
      if (from === to) return '同一件事不能等自己，請換一件。'
      if (same?.how === how) return how === 'after' ? `「${name(to)}」本來就在等「${name(from)}」了。` : `${sayLine(name(from), name(to), how)}，本來就是這樣了。`
      if (uppers(from).includes(to) || uppers(to).includes(from)) return `「${name(from)}」和「${name(to)}」是大項和它底下的小項，不必再標先後`
      if (circles(from, to, was ?? undefined)) return `「${name(from)}」已經在等「${name(to)}」，不能反過來再等一次`
      let field = fieldOf(how)?.name ?? ownLinks.find((f) => f.kind === 'links' && !f.readonly && f.name === HOWS[how].field)?.name
      if (!field && !props.onNewField) return `這張表還沒有地方記「${HOWS[how].name}」。請能改欄位的人先接一次，之後大家都能用。`
      const ids = [...next.keys()].concat(to).map((b) => b.row.id!), text = await outdated(ids, '再改一次')
      if (text) return text
      // 同樣兩件之間只留一條線，換一種接法就是取代。
      if (same) drop({ from, to, how: same.how })
      if (!fieldOf(how)) { field ??= (await make(HOWS[how].field, 'links')) ?? undefined; if (!field) return false; fresh = field }
      const f = fieldOf(how), others = f ? has(to, f) : splitMulti(String(to.row.values[field!] ?? '') || null)
      if (f && f.kind !== 'links' && others.length) instead = '，取代原本等的那一件'
      put(to, field!, f && f.kind !== 'links' ? [from.row.id!] : [...new Set([...others, from.row.id!])])
    } else { const text = await outdated([...next.keys()].map((b) => b.row.id!), '再改一次'); if (text) return text }
    const said = !now ? (was!.how === 'after' ? `「${name(was!.to)}」不用再等「${name(was!.from)}」` : `「${name(was!.to)}」不再跟著「${name(was!.from)}」`) : `${was ? '改好了：' : ''}${sayLine(name(now.from), name(now.to), now.how)}${now.how === 'after' ? '做完' : ''}${instead}`
    // 先記住用哪一欄再存，最後留在畫面上的才是這一條線的「復原」。
    if (fresh) await share({ [now!.how === 'start' ? 'waitStart' : now!.how === 'end' ? 'waitEnd' : 'wait']: fresh })
    const ok = await onEdit!(table, { update: [...next].map(([b, fields]) => ({ id: b.row.id!, values: Object.fromEntries(Object.entries(fields).map(([n, ids]) => [n, sortIds(ids).join('\n') || null])), expect: Object.fromEntries(Object.keys(fields).map((n) => [n, b.row.values[n] ?? null])) })) }, said)
    if (ok) did(was ? 'cut' : 'line')
    return ok
  }
  /** 在圖上拉的，沒有存成就在圖的上方說。 */
  const pullTo = (was: Tie | null, now: Tie) => {
    if (was ? was.from === now.from && was.to === now.to && was.how === now.how : now.from === now.to) return
    setSaid(''); void saveLine(was, now).then((text) => { if (typeof text === 'string') setSaid(text) })
  }
  const [said, setSaid] = useState('')
  /** 自己剛存、剛復原的都讀回來以後，圖上最新的那一份。網路慢時按得比較快，手上的還是舊的。 */
  const live = useRef({ page, calm, known, ties, saveLine })
  live.current = { page, calm, known, ties, saveLine }
  const steady = async () => {
    // 剛存好時要等畫面知道該重讀，才看得出還沒讀回來。
    if (await props.settled?.()) await new Promise((done) => setTimeout(done, 60))
    for (let i = 0; i < 200 && !live.current.calm; i++) await new Promise((done) => setTimeout(done, 50))
    return live.current
  }
  /**
   * 畫面打開後同事可能改過日期，照舊的日期往後推會蓋掉。存之前重讀一次：會被牽動的有變，就換成最新的、說出改了哪一件，讓人再決定一次。
   * 回傳要說的話；沒有變就是空的。連不上時照樣往下走，由存檔回報。
   */
  const outdated = async (ids: string[], retry: string) => {
    const mine = await steady(), now = await read().catch(() => null)
    if (!now) return ''
    const near = new Set(ids), size = () => near.size
    for (let was = -1; was !== size();) {
      was = size()
      for (const b of bars) if (waitsFor(b).some((p) => near.has(p.row.id!)) || [...b.kids, ...uppers(b)].some((x) => near.has(x.row.id!))) near.add(b.row.id!)
    }
    const watched = [by, end, ...tieFields.map(([, f]) => f), part].filter((f): f is Field => !!f), latest = new Map(now.rows.map((r) => [r.id!, r]))
    const differs = (from: Map<string, Bar>) => (r: Row) => {
      const old = from.get(r.id!)?.row
      return (near.has(r.id!) || tieFields.some(([, f]) => splitMulti(String(r.values[f.name] ?? '') || null).some((id) => near.has(id)))) && (!old || watched.some((f) => String(old.values[f.name] ?? '') !== String(r.values[f.name] ?? '')))
    }
    // 按下去之後，自己前一步的修改或復原才讀回來：不是同事改的。
    if (mine.page !== page && [...mine.known.values()].some((b) => differs(known)(b.row))) return `還沒改。你剛才的修改或復原剛更新好，圖上已經是最新的，要照樣改，${retry}。`
    const moved = [...latest.values()].filter(differs(mine.known))
    // 自己沒有日期的大項本來就不在這次讀到的裡面。
    const gone = now.total <= now.rows.length ? bars.filter((b) => near.has(b.row.id!) && rowDay(by, b.row) && !latest.has(b.row.id!)) : []
    if (!moved.length && !gone.length) return ''
    setPage(now)
    const days = (r: Row) => { const a = rowDay(by, r), b = end && rowDay(end, r); return `「${rowTitle(table, r)}」${a ? `（現在是 ${slashed(a)}${b && b !== a ? ` 到 ${slashed(b)}` : ''}）` : '（現在沒有日期）'}` }
    return `還沒改。同事剛改了${[...moved.slice(0, 3).map(days), ...gone.slice(0, 2).map((b) => `「${rowTitle(table, b.row)}」（已經不在這張圖上）`)].join('、')}${moved.length > 3 ? `等 ${moved.length} 件` : ''}。圖上已經換成最新的，要照樣改，${retry}。`
  }
  /** 確認過是最新的才改；不是的話在圖上方說明。 */
  const whenFresh = (ids: string[], retry: string, go: () => void) => { setSaid(''); void outdated(ids, retry).then((text) => (text ? setSaid(text) : go())) }
  /** 先後是工作內容的一部分，標了就讓大家都看到，不必再存一次畫面。 */
  const share = (patch: TimelineConfig, said?: string) => (props.onShare ? props.onShare({ timeline: { ...saved, ...patch } }, said) : set(patch))
  const canLine = !!wait && tieFields.every(([, f]) => !f.readonly) && table.can.update && !!onEdit && !props.paper
  const canJoin = canLine && !phone
  /** 這個位置的那一件：在橫條上，或那一列只有一件時整列都算，不必對得很準。 */
  const barAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y), row = el?.closest('.time-row')?.querySelectorAll('[data-bar]')
    if (!grid.current?.contains(el)) return null
    const b = known.get((el!.closest('[data-bar]') ?? (row?.length === 1 ? row[0]! : null))?.getAttribute('data-bar') ?? '')
    return b && !b.wrong ? b : null
  }
  /** 指著那一件的頭還是尾。在橫條上靠近另一端，或直接放在那一端的圓點上才換；離得遠的照平常的那一端。 */
  const sideAt = (b: Bar, x: number, usual: Side): Side => {
    const at = places.get(b.row.id!)!, size = at.right - at.left, off = (x - at.left) / size
    if (x < at.left - 28 || x > at.right + 28) return usual
    const edge = size < 30 ? 0.5 : 0.33
    return usual === 'start' ? (off > 1 - edge ? 'end' : 'start') : off < edge ? 'start' : 'end'
  }
  const tieText = (t: Tie) => (t.from === t.to ? '同一件事不能接自己' : `${sayLine(rowTitle(table, t.from.row), rowTitle(table, t.to.row), t.how)}${t.how === 'after' ? '做完' : ''}`)
  /** 從固定的一頭拉線到另一件；拉到邊緣時跟著捲，畫面外的也接得到。 */
  const pullLine = (e: React.PointerEvent, from: Point, /** 沒有特別對準哪一端時，接在這一端。 */ usual: Side, tell: (b: Bar, side: Side) => string, drop: (b: Bar, side: Side) => void) => {
    if (e.button !== 0) return
    e.stopPropagation(); e.preventDefault()
    const start = { x: e.clientX, y: e.clientY }, frameBox = box.current!
    let { x, y } = start, far = false, frame = 0
    const see = () => { const area = grid.current!.getBoundingClientRect(); const b = barAt(x, y), side = b ? sideAt(b, x - area.left, usual) : usual; setJoining({ from, x: x - area.left, y: y - area.top, at: { x, y }, over: b?.row.id ?? null, side, text: b ? tell(b, side) : '拉到另一條橫條的頭或尾' }) }
    const scroll = () => {
      const r = frameBox.getBoundingClientRect(), bottom = Math.min(r.bottom, innerHeight)
      // 本來就按在邊緣的，往那邊移動才捲。
      const side = (v: number, low: number, high: number, moved: number) => (v < low && moved < -12 ? -1 : v > high && moved > 12 ? 1 : 0)
      const dx = side(x, r.left + label + 24, r.right - 24, x - start.x), dy = side(y, r.top + 48 + 16, bottom - 20, y - start.y)
      if (far && (dx || dy)) { frameBox.scrollBy(dx * 8, dy * 6); see() }
      frame = requestAnimationFrame(scroll)
    }
    frame = requestAnimationFrame(scroll)
    track((m) => { x = m.clientX; y = m.clientY; far ||= Math.hypot(x - start.x, y - start.y) > 4; if (far) see() }, (done) => {
      cancelAnimationFrame(frame); setJoining(null)
      if (!done || !far) return
      const to = barAt(x, y)
      if (to) drop(to, sideAt(to, x - grid.current!.getBoundingClientRect().left, usual))
      else setSaid('沒有接到任何一件，先後沒有變。把線拉到另一件事的那一列再放開。')
    })
  }
  const free = (name: string) => { let own = name; for (let n = 2; table.fields.some((f) => f.name === own); n++) own = `${name} ${n}`; return own }
  // 卡片上先放最常改的：名稱、負責人、進度、起訖、要等誰。
  const owner = lane && lane.kind !== 'multi' && !lane.readonly ? lane : who ?? table.fields.find((f) => f.kind === 'person')
  const state = color ?? table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name))
  /** 沒有名稱欄的表：卡片上先給一格打名稱，存的時候才真的加上這一欄。 */
  const titling: Field | null = !table.labelField && !!props.onNewField && !!onEdit && !props.paper ? { ...by, name: free('名稱'), kind: 'text', required: false, readonly: false, primaryKey: false } : null
  /** 沒有記負責人的表：卡片上也先給一格，填了才加上這一欄，不用先去別處打開。 */
  const owning: Field | null = !owner && !table.fields.some((f) => WHO.test(f.name)) && !!props.onNewField && !!onEdit && !props.paper ? { ...by, name: free('負責人'), kind: 'text', required: false, readonly: false, primaryKey: false } : null
  const quick = [titling ?? table.fields.find((f) => f.name === table.labelField), owner ?? owning, state, by, end, mark, part, wait].filter((f, i, all): f is Field => !!f && !f.readonly && !f.primaryKey && all.indexOf(f) === i)
  /** 這一件還沒打名稱，而且可以在小卡片上補。 */
  const naming = table.fields.find((f) => f.name === table.labelField), nameless = (row: Row) => !!titling || !props.paper && !!onEdit && table.can.update && naming?.kind === 'text' && !naming.readonly && !row.values[naming.name]
  const quickFor = (row: Row | null) => (row && known.get(row.id!)?.kids.length ? quick.filter((f) => f !== by && f !== end && f !== mark) : quick)
  const canAdd = table.can.insert && !!onEdit && !by.readonly
  const showCard = (row: Row, at: { x: number; y: number }) => { if (!table.can.update || !onEdit || !quick.length) return onOpen(row); setCard({ row, preset: Object.fromEntries(quickFor(row).map((f) => [f.name, row.values[f.name] ?? null])), labels: row.labels, at }) }
  const canOrder = !!wait && !wait.readonly && table.can.update && !!onEdit && !props.paper && bars.length > 1
  /** 沒畫出來的（例如被篩選掉的）前置工作要留著。 */
  const saveWaits = (list: { id: string; waits: string[] }[]) => onEdit!(table, { update: list.map(({ id, waits }) => {
    const hidden = splitMulti(String(known.get(id)!.row.values[wait!.name] ?? '')).filter((x) => !known.has(x))
    return { id, values: { [wait!.name]: sortIds([...waits, ...hidden]).join('\n') || null } }
  }) }, `已存好 ${list.length} 件的先後`)
  /** 沒有名稱或負責人的表：打了就先加上那一欄。沒加成是 null。 */
  const withTitle = async (values: Record<string, CellValue>) => {
    let all: Record<string, CellValue> = values
    for (const [field, base, kind] of [[titling, '名稱', 'text'], [owning, '負責人', 'select']] as const) {
      if (!field || !(field.name in all)) continue
      const { [field.name]: given, ...rest } = all, text = String(given ?? '').trim()
      if (!text) { all = rest; continue }
      const name = await make(base, kind, kind === 'select' ? [text] : undefined)
      if (!name) return null
      all = { ...rest, [name]: text }
    }
    return all
  }
  const saveCard = async (given: Record<string, CellValue>) => {
    const fresh = !card!.row, ok = await storeCard(given)
    if (ok === true) { if (Object.keys(given).length) did(fresh ? 'add' : 'edit'); if (part && given[part.name]) did('part'); if (mark && given[mark.name]) did('mark') }
    return ok
  }
  const storeCard = async (given: Record<string, CellValue>) => {
    const row = card!.row, values = await withTitle(given)
    if (!values) return false
    const called = titling && values[titling.name]
    if (!row && end && values[by.name] && values[end.name] && rowDay(end, { values } as Row)! < rowDay(by, { values } as Row)!) return `「${end.name}」比「${by.name}」早，請改一下。`
    if (!row) return onEdit!(table, { insert: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== '')) }, `已新增「${String(values[table.labelField ?? titling?.name ?? ''] ?? '一件事')}」`)
    const self = known.get(row.id!), up = part && values[part.name]
    if (up && (String(up) === row.id || chain(all.get(String(up)) ?? row).some((r) => r.id === row.id))) { setSaid(`「${rowTitle(table, row)}」不能屬於自己或自己底下的小項`); return false }
    const b = self?.kids.length ? undefined : self, next = { ...self?.row ?? row, values: { ...(self?.row ?? row).values, ...values } }
    const start = rowDay(by, next), last = (end && rowDay(end, next)) || start
    if (start && last && last < start && (by.name in values || end!.name in values)) return `「${end!.name}」${slashed(last)} 比「${by.name}」${slashed(start)} 早，請改一下。`
    if ([by, end, wait, part].some((f) => f && f.name in values)) { const text = await outdated([row.id!], '再按一次「儲存」'); if (text) return text }
    const extra = b && start && last && last >= start ? pushed(new Map([[row.id!, { start, end: last }]])) : pushed(new Map())
    // 圖上不一定看得到改了什麼（例如負責人），所以說出來。
    const edited = Object.keys(values).flatMap((n) => table.fields.find((f) => f.name === n && f.name !== table.labelField) ?? []), one = edited.length === 1 && !/^links?$/.test(edited[0]!.kind) && display(edited[0]!, next)
    const what = one ? `的「${edited[0]!.name}」改成「${one}」` : edited.length && edited.length < 4 ? `的${edited.map((f) => `「${f.name}」`).join('、')}改好` : '改好'
    if (!Object.keys(values).length) return true
    return onEdit!(table, { update: [{ id: row.id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, (self?.row ?? row).values[n] ?? null])) }, ...extraMoves(extra)] }, `${called ? `這件事叫做「${String(called)}」了` : `已把「${rowTitle(table, next)}」${what}`}${alsoSaid(extra)}`, offWeekend(extra))
  }
  /** 在空白處拖出一條，就是一件新的事。 */
  const startDraw = (e: React.PointerEvent, l?: Lane) => {
    if (!canAdd || e.button !== 0 || e.pointerType === 'touch' || e.target !== e.currentTarget) return
    const edge = e.currentTarget.getBoundingClientRect().left, dayAt = (px: number) => Math.min(days - 1, Math.max(0, Math.floor((px - edge) / width)))
    const first = dayAt(e.clientX), at = e.clientX
    let last = first, far = false, y = e.clientY, px = e.clientX
    const before = card && !card.row ? drawn : null
    e.preventDefault()
    track((m) => {
      if (Math.abs(m.clientX - at) > 5) far = true
      last = dayAt(m.clientX); y = m.clientY; px = m.clientX
      if (far) setDrawn({ lane: l?.key ?? '', from: Math.min(first, last), to: Math.max(first, last) })
    }, (done) => {
      // 在最下面的空白列點一下，就是只有一天的事。
      // 沒有真的畫出新的一段時，卡片還開著就留住原本的虛線框。
      if (!done || !far && l) return setDrawn(before)
      if (!far) setDrawn({ lane: '', from: first, to: first })
      const day = (n: number) => dayKey(plusDays(from, n)), like = l && lane && l.bars[0]?.row
      setCard({
        row: null, until: !end && last !== first ? day(Math.max(first, last)) : undefined, at: { x: px, y }, labels: like ? { [lane!.name]: like.labels[lane!.name] ?? null } : part && l ? { [part.name]: l.name } : {},
        preset: { [by.name]: onDay(by, day(Math.min(first, last))), ...(end && { [end.name]: onDay(end, day(Math.max(first, last))) }), ...(part && l?.bars[0]?.kids.length && { [part.name]: l.key }), ...(like && { [lane!.name]: lane!.kind === 'multi' ? l!.key.slice(1) : like.values[lane!.name] ?? null }) },
      })
    })
  }
  /** 在這個大項底下加一件；接在最後一件小項後面。 */
  const addUnder = (b: Bar, at: { x: number; y: number }) => {
    const day = b.kids.length ? dayKey(plusDays(parseDay(b.end), 1)) : b.start
    setCard({ row: null, at, labels: { [part!.name]: rowTitle(table, b.row) }, preset: { [part!.name]: b.row.id!, [by.name]: onDay(by, day), ...(end && { [end.name]: onDay(end, b.kids.length ? day : b.end) }) } })
  }
  const closeCard = () => { setCard(null); setDrawn(null) }

  /** 這樣拖到第幾天，開始與結束各要移動幾天；拉兩端時至少留一天。 */
  const stretched = (b: Bar, part: 'move' | 'start' | 'end', shift: number): [number, number] => {
    const length = between(b.start, b.end)
    return part === 'move' ? [shift, shift] : part === 'start' ? [Math.min(shift, length), 0] : [0, Math.max(shift, -length)]
  }
  const dropped = (b: Bar, part: 'move' | 'start' | 'end', moved: [number, number], y: number) => {
    const last = dayKey(plusDays(parseDay(b.end), moved[1]))
    // 還沒有結束日就拉長：問要不要加上，不能默默改成搬走。
    if (part === 'end' && !end) return void (moved[1] > 0 && setCard({ row: b.row, preset: Object.fromEntries(quickFor(b.row).map((f) => [f.name, b.row.values[f.name] ?? null])), labels: b.row.labels, until: last, at: { x: x(last) + width + (grid.current?.getBoundingClientRect().left ?? 0) + label, y } }))
    landed(b, part, ...moved)
  }
  const startDrag = (e: React.PointerEvent, b: Bar, part: 'move' | 'start' | 'end') => {
    if (e.button !== 0 || e.pointerType === 'touch') return
    e.stopPropagation()
    const at = e.clientX
    let shift = 0
    dragged.current = false
    const moved = () => stretched(b, part, shift)
    track((m) => {
      shift = Math.round((m.clientX - at) / width)
      if (Math.abs(m.clientX - at) > 3) dragged.current = true
      if (dragged.current) setMoving({ id: b.row.id!, start: moved()[0], end: moved()[1] })
    }, (done) => {
      setMoving(null)
      if (done) dropped(b, part, moved(), e.clientY)
    })
  }
  /** 移動或拉長後的日期，寫給人看的。 */
  const newSpan = (b: Bar, s: number, n: number) => {
    const day = (d: string, by: number) => slashed(dayKey(plusDays(parseDay(d), by)))
    return `${day(b.start, s)}${end && between(b.start, b.end) + n - s ? ` 到 ${day(b.end, n)}` : ''}`
  }
  /** 手機上先點選一條才拖得動，沒點選時手指滑過去只是捲動，不會不小心改到日期。 */
  const grabs = phone && canMove && !props.paper
  const pickBar = (b: Bar) => {
    setTouched(b.row.id!); setSaid('')
    const el = box.current!, left = x(b.start) - el.scrollLeft
    if (left > el.clientWidth - label - 40 || x(b.end) + width < el.scrollLeft + 8) showDay(b.start)
  }
  const tapBar = (b: Bar, at: { x: number; y: number }) => {
    if (!tying) return pressBar(b, at)
    const from = known.get(tying.row.id!)
    setTying(null)
    if (from && !b.wrong && b.row.id !== from.row.id) pullTo(null, { from, to: b, how: 'after' })
  }
  const pressBar = (b: Bar, at: { x: number; y: number }) => (grabs && !b.wrong && !isPicked(b) ? pickBar(b) : showCard(b.row, at))
  // 手指會蓋住橫條，所以把新的日期寫在跟著手指走的卡片上。
  const ghost = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<{ bar: Bar; part: 'move' | 'start' | 'end' } | null>(null)
  const startHold = (e: React.TouchEvent, b: Bar, part: 'move' | 'start' | 'end') => {
    const box = grid.current!.parentElement!, at = e.touches[0]!.clientX, was = box.scrollLeft
    let shift = 0
    e.stopPropagation()
    holdDrag(e, box, {
      onStart: () => { setHeld({ bar: b, part }); setMoving({ id: b.row.id!, start: 0, end: 0 }) },
      onMove: (x, y) => {
        shift = Math.round(fingerDays(x - at, width) + (box.scrollLeft - was) / width)
        if (ghost.current) ghost.current.style.translate = `${Math.min(Math.max(x, 104), innerWidth - 104)}px ${y}px`
        const [s, n] = stretched(b, part, shift)
        setMoving({ id: b.row.id!, start: s, end: n })
      },
      onEnd: (done) => { setHeld(null); setMoving(null); if (done) dropped(b, part, stretched(b, part, shift), done.y) },
    }, part === 'move' ? 'across' : 'now')
  }
  const landed = (b: Bar, part: 'move' | 'start' | 'end', s: number, n: number) => { if (s || n) whenFresh([b.row.id!], '再拖一次', () => moveBar(b, part, s, n)) }
  const moveBar = (b: Bar, part: 'move' | 'start' | 'end', s: number, n: number) => {
    if (b.kids.length) {
      const extra = pushed(newDays([b], s))
      did('move', ...(extra.size ? ['push' as const] : []))
      return void onEdit!(table, { update: [...shifted([b], s), ...extraMoves(extra)] }, `已把「${rowTitle(table, b.row)}」和底下 ${leaves(b).length} 件一起${s > 0 ? '延後' : '提前'} ${Math.abs(s)} 天${alsoSaid(extra)}`, offWeekend(extra))
    }
    const day = (d: string, by: number) => dayKey(plusDays(parseDay(d), by))
    const values: Record<string, CellValue> = {}
    if (s) values[by.name] = onDay(by, day(b.start, s), b.row.values[by.name])
    // 只有開始日的也一起搬；沒有填結束日的，拉長時才填上。
    if (n && end && (part === 'end' || (b.row.values[end.name] !== null && !b.wrong && !end.readonly))) values[end.name] = onDay(end, day(b.end, n), b.row.values[end.name])
    const now = newSpan(b, s, n)
    const extra = n ? pushed(newDays([b], s, n)) : new Map()
    did('move', ...(extra.size ? ['push' as const] : []))
    if (extra.size && onEdit) return void onEdit(table, { update: [{ id: b.row.id!, values }, ...extraMoves(extra)] }, `已把「${rowTitle(table, b.row)}」改成 ${now}${alsoSaid(extra)}`, offWeekend(extra))
    const next = n > 0 && !wait && !(part === 'end' && end && b.row.values[end.name] == null) /* 第一次填上結束日不是延後。 */ ? followers(b, day(b.end, n), n) : undefined, said = `已把「${rowTitle(table, b.row)}」改成 ${now}`
    // 依人分列時，上面已經列出誰的時間重疊。
    void (next || lane ? Promise.resolve('') : alsoBusy(api, table, by, end, b.row, day(b.start, s), day(b.end, n), values)).then((busy) => onChange(b.row, values, said + busy, next))
  }

  // ---- 用說的改 ----
  const sayable = (b: Bar) => !b.wrong && !!rowTitle(table, b.row)
  const applySaid = async (list: SayChange[], spoken: boolean): Promise<string> => {
    const text = await outdated(list.map((c) => c.id), '再說一次')
    if (text) return text
    const days = (b: Bar, at: { start: string; end: string }) => { const gap = between(b.start, at.start); return gap === between(b.end, at.end) ? gap : null }
    const whole = list.find((c) => { const b = known.get(c.id)!; return c.start && b.kids.length > 0 && days(b, c as { start: string; end: string }) === null })
    if (whole) return `「${rowTitle(table, known.get(whole.id)!.row)}」的日期照底下的小項算，只能整個延後或提前。`
    if (!end && list.some((c) => c.start && c.start !== c.end)) return '這張表還沒有結束日，每件只能有一天。'
    const locked = list.some((c) => { const b = known.get(c.id)!; return c.start && (c.start !== b.start && by.readonly || c.end !== b.end && end?.readonly) })
    if (locked) return '日期是自動算出來的，不能改。'
    /** 每一件會變成哪天到哪天，連同跟著往後排的。 */
    const placed = (dates: { id: string; start: string; end: string }[]) => {
      const to = new Map(dates.flatMap((c): [string, { start: string; end: string }][] => { const b = known.get(c.id)!; return b.kids.length ? [...newDays([b], days(b, c)!)] : [[c.id, { start: c.start, end: c.end }]] }))
      const extra = pushed(to)
      return { to, extra }
    }
    const dated = list.flatMap((c) => (c.start && c.end ? [{ id: c.id, start: c.start, end: c.end }] : []))
    const { to, extra } = placed(dated)
    const asValues = (b: Bar, at: { start: string; end: string }): Record<string, CellValue> => ({ ...(at.start !== b.start && { [by.name]: onDay(by, at.start, b.row.values[by.name]) }), ...(end && at.end !== b.end && { [end.name]: onDay(end, at.end, b.row.values[end.name]) }) })
    const now = (b: Bar) => Object.fromEntries([by, end].flatMap((f) => (f ? [[f.name, b.row.values[f.name] ?? null]] : [])))
    const values = new Map([...to].map(([id, at]) => [id, asValues(known.get(id)!, at)]))
    for (const c of list) if (c.values) values.set(c.id, { ...values.get(c.id), ...storedOf(table.fields, c.values) })
    const update = [...values].filter(([, v]) => Object.keys(v).length).map(([id, v]) => ({ id, values: v, expect: Object.fromEntries(Object.keys(v).map((n) => [n, known.get(id)!.row.values[n] ?? null])) }))
    if (!update.length) return '本來就是這樣，沒有改。'
    const short = (at: { start: string; end: string }) => (at.start === at.end ? dayName(at.end) : `${dayName(at.start)}到 ${dayName(at.end)}`)
    const done = list.map((c) => { const b = known.get(c.id)!; return `「${rowTitle(table, b.row)}」${[c.start && c.end && `從 ${short(b)}改成 ${short({ start: c.start, end: c.end })}`, ...Object.entries(c.values ?? {}).map(([n, v]) => `${n}改成「${saidText(v)}」`)].filter(Boolean).join('，')}` }).join('；')
    // 另一種意思：從剛改好的樣子換過去，跟著動的也一起換。
    const only = list.length === 1 ? list[0]! : null, other = only?.other
    const swap = other && (() => {
      const next = placed([{ id: only!.id, start: other.start, end: other.end }]).to
      return { why: '', text: other.text, done: `改成${short(other)}`, update: [...new Set([...to.keys(), ...next.keys()])].flatMap((id) => {
        const b = known.get(id)!, was = { ...now(b), ...asValues(b, to.get(id) ?? b) }, will = { ...now(b), ...asValues(b, next.get(id) ?? b) }, names = Object.keys(will).filter((n) => will[n] !== was[n])
        return names.length ? [{ id, values: Object.fromEntries(names.map((n) => [n, will[n]!])), expect: Object.fromEntries(names.map((n) => [n, was[n]!])) }] : []
      }) }
    })()
    const saved = await onEdit!(table, { update, spoken }, `${done}${alsoSaid(extra)}`, swap ?? offWeekend(extra))
    if (!saved) return '沒有存成，請看畫面上的說明。'
    did('say')
    setFresh(new Map([...to].map(([id]) => [id, spanText(known.get(id)!).replace(/\d{4}\//g, '')]).concat(list.filter((c) => !c.start).map((c) => [c.id, ''])) as [string, string][]))
    setTouched(list.length === 1 ? list[0]!.id : '')
    if (dated.length) showDay(dated[0]!.start)
    return ''
  }

  const counted = (b: Bar) => {
    const list = leaves(b), done = state?.options?.some((o) => DONE.test(o)) ? list.filter((l) => DONE.test(display(state!, l.row))).length : null
    return <span className="hint" title={done === null ? `底下有 ${list.length} 件` : `底下 ${list.length} 件，做完 ${done} 件`}>{done === null ? list.length : `${done}/${list.length}`}</span>
  }
  /** 加一個這份時程要用的欄位；同名的已經有了就加上數字。 */
  const make = (name: string, kind: 'links' | 'link' | 'checkbox' | 'date' | 'text' | 'select', options?: string[]) => {
    return props.onNewField!({ name: free(name), kind, ...((kind === 'links' || kind === 'link') && { linkTable: table.name }), ...(options && { options }) })
  }
  const addEnd = async (until?: string) => {
    const name = spareEnd?.name ?? await make('結束日', 'date')
    if (!name) return
    // 剛拖出的那一段，結束日直接填好。
    if (until && card?.row) {
      // 拉長已經有的那一件：順手就存好。
      const row = card.row
      setCard(null)
      await onEdit!(table, { update: [{ id: row.id!, values: { [name]: onDay(spareEnd ?? { kind: 'date' } as Field, until, row.values[name] ?? null) } }] }, `已把「${rowTitle(table, row)}」記到 ${dayName(until)}`)
    } else if (until) setCard((c) => c && { ...c, until: undefined, preset: { ...c.preset, [name]: onDay(spareEnd ?? { kind: 'date' } as Field, until) } })
    await share({ end: name }, spareEnd ? undefined : `已加上「${name}」這一欄`)
  }
  const remember = async (from: string, until: string | undefined) => {
    const rows = page!.rows
    await onEdit!(table, { update: rows.map((row) => { const s = rowDay(by, row), e = (end && rowDay(end, row)) || s; return { id: row.id!, values: { [from]: s, ...(until && { [until]: e }) } } }) }, `已把 ${rows.length} 件現在的日期記成原定計畫，之後改了日期就看得出差幾天`)
  }
  const markings: Marking[] = (() => {
    const blocked = !props.onNewField ? '要由能改欄位的人打開' : undefined
    const one = (key: 'wait' | 'part' | 'mark', now: Field | undefined, fits: Field[], name: string, title: string, what: string, kind: 'links' | 'link' | 'checkbox', also: TimelineConfig = {}): Marking => ({
      name: title, what, on: !!now, next: key === 'wait' && canOrder ? { text: '一次設好哪件要等哪件', run: () => { setMarking(false); setOrdering(true) } } : undefined, blocked: fits.length ? undefined : blocked, choices: { value: now?.name ?? '', names: fits.map((f) => f.name), pick: (v) => void share({ [key]: v }) },
      turn: async (on) => { if (!on) return share({ [key]: key === 'part' ? undefined : '' }); const field = fits[0]?.name ?? await make(name, kind); if (field) await share({ ...also, [key]: field }) },
    })
    const spare = table.fields.filter((f) => isDay(f) && f !== by && f !== end && /^(原定|原本|原訂|預定|預計|計畫)/.test(f.name))
    const [oldStart, oldEnd] = [spare.find((f) => /開始|起/.test(f.name)), spare.find((f) => /完成|結束|迄|到/.test(f.name))]
    const tooMany = page && page.total > page.rows.length ? `超過 ${MAX} 筆，先篩選再記` : undefined
    const people = owner
    return [
      { name: '負責人', what: people ? `用「${people.name}」這一欄，寫在日期旁邊。` : '每件事誰做，寫在日期旁邊。', on: !!people, always: !!people, blocked, turn: async () => { const field = await make('負責人', 'select'); if (field && !saved.color) await share({ color: field }) } },
      one('wait', wait, ownLinks.filter((f) => f !== part && f !== waitStart && f !== waitEnd && f.name !== '跟著開始' && f.name !== '跟著做完' && (f.kind === 'links' || f.name !== '屬於哪個大項')), '要等哪幾件', '先後', '前面延後了，後面跟著延。', 'links'),
      one('mark', mark, table.fields.filter((f) => f.kind === 'checkbox' && /里程碑|重要|關鍵/.test(f.name)), '里程碑', '里程碑', '重要的日子，畫成 ◆。', 'checkbox'),
      one('part', lane ? undefined : part, ownLinks.filter((f) => f.kind === 'link' && f !== wait), '屬於哪個大項', '大項小項', `${phone ? '點一下橫條，選它屬於哪個大項。' : '按名稱旁邊的「＋」加小項。'}${lane ? '每一列會改回一件事。' : ''}`, 'link', { lane: undefined }),
      { name: '和原定計畫比', what: planStart && bars.some((b) => b.was) ? '原定的日期已經記好了。' : '記下現在的日期，之後看得出晚了幾天。', on: !!planStart, blocked: oldStart ? undefined : blocked ?? tooMany,
        turn: async (on) => {
          if (!on) return share({ planStart: undefined, planEnd: undefined })
          const from = oldStart?.name ?? await make('原定開始日', 'date'), until = !end ? undefined : oldEnd?.name ?? await make('原定完成日', 'date') ?? undefined
          if (!from) return
          await share({ planStart: from, planEnd: until })
          if (!tooMany && onEdit && table.can.update && page!.rows.every((r) => (r.values[from] ?? null) === null)) await remember(from, until)
        },
        ...(planStart && !planStart.readonly && !tooMany && onEdit && table.can.update && { again: { text: '重新記一次，用現在的日期當原定計畫', run: () => remember(planStart.name, planEnd?.name) } }) },
    ]
  })()
  /** 和原定計畫比，一排小標籤一眼看完。 */
  const compared = (() => {
    const list = bars.filter((b) => !b.kids.length && !b.wrong), known = list.flatMap((b) => (b.was ? [{ b, days: between(b.was.end, b.end) }] : []))
    if (!planStart || !known.length) return null
    const late = known.filter((k) => k.days > 0).toSorted((a, b) => b.days - a.days), soon = known.filter((k) => k.days < 0), whole = between(span(known.map((k) => k.b.was!)).end, span(list).end)
    return ([
      late.length ? [`${late.length} 件晚了`, true] : [soon.length ? '沒有晚的' : '每件的完成日都一樣'], soon.length > 0 && [`${soon.length} 件提早`],
      late.length > 0 && [`晚最多：${listed(late.filter((k) => k.days === late[0]!.days).map((k) => rowTitle(table, k.b.row)))}${late[0]!.days} 天`],
      whole ? [`全部做完${whole > 0 ? '晚' : '早'} ${Math.abs(whole)} 天`, whole > 0] : ['全部做完的日子不變'], list.length > known.length && [`${list.length - known.length} 件後來加的`],
    ] as (false | [text: string, late?: boolean])[]).filter((x) => x !== false)
  })()

  const months: { at: number; width: number; text: string }[] = []
  // 太窄的月份不寫；年份寫在第一個放得下的月份。
  let year = 0
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); dayKey(d) <= dayKey(to); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const at = Math.max(0, x(dayKey(d)))
    const room = Math.min(days * width, x(dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 1)))) - at, month = `${d.getMonth() + 1} 月`
    const text = room < 40 ? '' : year === d.getFullYear() ? month : room < 100 ? `${d.getFullYear()}/${d.getMonth() + 1}` : `${d.getFullYear()} 年 ${month}`
    if (text && (room >= 62 || year === d.getFullYear())) year = d.getFullYear()
    months.push({ at, width: room, text: text.includes('/') && room < 62 ? (width < 2 ? month : '') : text })
  }
  // 放得下就每天一格，擠一點只寫每個星期一，再擠只有月份。
  const daily = width >= 21
  const ticks = width < (phone ? 9 : 4.5) ? [] : Array.from({ length: days }, (_, i) => plusDays(from, i)).flatMap((d, i) => (daily || d.getDay() === 1 ? [{ at: i * width, text: String(d.getDate()), off: daily && [0, 6].includes(d.getDay()) }] : []))
  const hue = (b: Bar) => cardColor(paintRow(b.row)) ?? (!color ? undefined : b.row.values[color.name] ? optionHue(color, String(b.row.values[color.name])) : /* 沒填的用灰色，才不會像是某一個選項。 */ '-1')
  // 每一條的位置，畫先後的線要用。
  const grid = useRef<HTMLDivElement>(null)
  /** 正在拖的那一件和它底下的小項，一起移動。 */
  const movedBy = (b: Bar) => (moving && (moving.id === b.row.id || uppers(b).some((u) => u.row.id === moving.id)) ? moving : { start: 0, end: 0 })
  /** 里程碑只有一個點，畫在完成的那一天。 */
  const edges = (b: Bar) => { const s = movedBy(b), left = b.mark ? x(b.end) + s.end * width + width / 2 - BAR / 2 : x(b.start) + s.start * width; return { left, right: b.mark ? left + BAR : x(b.end) + (s.end + 1) * width } }
  const places = new Map<string, Place>()
  let below = 48
  for (const l of lanes) {
    for (const b of l.bars) {
      const at = edges(b)
      if (!places.has(b.row.id!)) places.set(b.row.id!, { left: label + at.left, right: label + at.right - 2, y: below + GAP + b.level * (BAR + GAP) + BAR / 2 })
    }
    below += l.levels * (BAR + GAP) + GAP
  }
  const arrow = (a: Place, b: Place, how: How): Point[] => {
    const mid = a.y + (b.y > a.y ? 1 : -1) * (BAR / 2 + GAP / 2)
    let turns: [number, number][]
    if (how === 'after') {
      const out = a.right + 8, into = b.left - 9
      turns = into >= out ? [[a.right, a.y], [out, a.y], [out, b.y], [b.left - 2, b.y]] : [[a.right, a.y], [out, a.y], [out, mid], [into, mid], [into, b.y], [b.left - 2, b.y]]
    } else {
      // 頭接頭、尾接尾：從同一側繞過去。
      const way = how === 'start' ? -1 : 1, [p, q] = how === 'start' ? [a.left, b.left] : [a.right, b.right], far = way * Math.max(way * p, way * q) + way * 12
      turns = a.y === b.y ? [[p, a.y], [p + way * 9, a.y], [p + way * 9, mid], [q + way * 9, mid], [q + way * 9, b.y], [q + way * 2, b.y]] : [[p, a.y], [far, a.y], [far, b.y], [q + way * 2, b.y]]
    }
    return turns.map(([x, y]) => ({ x, y }))
  }
  const lines: WaitLine[] = bars.flatMap((b) => ties(b).flatMap(({ p, how }) => { const [a, z] = [places.get(p.row.id!), places.get(b.row.id!)]; return a && z ? [{ key: `${p.row.id} ${b.row.id}${how === 'after' ? '' : ` ${how}`}`, how, from: p.row.id!, to: b.row.id!, names: [rowTitle(table, p.row), rowTitle(table, b.row)] as [string, string], points: arrow(a, z, how), bad: early.some((e) => e.b === b && e.p === p && e.how === how) }] : [] }))
  const chosenLines = line ? lines.filter((l) => line.keys.includes(l.key)) : []
  const only = chosenLines.length === 1 ? chosenLines[0]! : null
  /** 畫在最上面的那一條：選到的，或清單上正指著的。 */
  const shown = only ?? lines.find((l) => l.key === aimed && line)
  // 刪掉、改接或篩選後就沒有這條線了；復原回來時不要自己又打開。
  useEffect(() => { if (line && page && !chosenLines.length) setLine(null) }, [line, page, chosenLines.length])
  /** 點在橫條、把手與名稱上的不算點線。 */
  const linesUnder = (at: Point, target: Element, touch = false) => {
    // 手機瀏覽器會把點在旁邊的算成點到最近的按鈕，所以看手指真正的位置。
    const on = touch ? document.elementFromPoint(at.x, at.y) : target
    if (!lines.length || props.paper || !on || on.closest('.time-bar > button, .time-grip, .time-end, .time-cut, .time-label, .time-head')) return []
    const area = grid.current!.getBoundingClientRect(), here = { x: at.x - area.left, y: at.y - area.top }, found = linesAt(lines, here, touch)
    // 手機上橫條可能只有幾個像素寬，按在旁邊一點的是要點橫條；別件的線剛好從旁邊經過時，看哪個比較近。
    const thin = touch && on.closest('.time-row')?.querySelectorAll('[data-bar]')
    if (thin && thin.length === 1) { const r = thin[0]!.getBoundingClientRect(); if (r.width < 24 && at.x > r.left - 10 && at.x < r.right + 6) { const id = thin[0]!.getAttribute('data-bar'), off = Math.max(r.left - at.x, at.x - r.right); return found.filter((l) => l.from !== id && l.to !== id && awayFrom(l, here) < off) } }
    return found
  }
  const openLine = (l: WaitLine, el: Element) => { const r = el.getBoundingClientRect(), view = box.current!.getBoundingClientRect(); setLine({ keys: [l.key], keyed: true, at: { x: Math.min(Math.max(r.right, view.left + label), view.right), y: Math.min(r.bottom, view.bottom) } }) }
  /** 用鍵盤走到畫面外的線時，捲過去。 */
  const reveal = (l: WaitLine) => {
    const el = box.current!, end = l.points.at(-1)!
    if (end.x < el.scrollLeft + label + 20 || end.x > el.scrollLeft + el.clientWidth - 20) el.scrollLeft = end.x - label - el.clientWidth * 0.3
    if (end.y < el.scrollTop + 70 || end.y > el.scrollTop + el.clientHeight - 20) el.scrollTop = end.y - el.clientHeight / 2
  }
  const staying = useRef(false)
  const closeLine = () => {
    // 用滑鼠或手指點開、按 Esc 關掉的也停回線上，不然焦點會回到上面的按鈕，畫面跟著跳走。
    const back = line?.keyed || (line && byKey()), key = line?.keys[0]
    // 卡片還在的時候就先停回去；等它不見了，焦點會被放到別的地方，畫面就跳走了。只是回到原處，不用再捲過去。
    const home = () => { const all = [...grid.current?.querySelectorAll<SVGElement>('.time-waits [data-line]') ?? []]; staying.current = true; (all.find((g) => g.dataset.line === key) ?? all.find((g) => g.tabIndex === 0))?.focus({ preventScroll: true }); staying.current = false }
    if (back) home()
    setLine(null); setAimed(null)
    if (back) setTimeout(home)
  }
  const both = (l: WaitLine): Tie => ({ from: known.get(l.from)!, to: known.get(l.to)!, how: l.how })
  /** 用 Tab 走到線只停一次，再用方向鍵換一條。 */
  const resting = lines.find((l) => l.key === stop) ?? lines[0]
  const used = color?.options?.filter((o) => bars.some((b) => b.row.values[color.name] === o)) ?? []

  const unset = !!color && used.length > 0 && bars.some((b) => hue(b) === '-1')

  // 剛標出負責人時，接著要填誰；按了就打開還沒填的第一件。
  const unowned = who && table.can.update && !!onEdit && !props.paper ? bars.filter((b) => !display(who, b.row)) : []
  const fill = <>
    {unowned.length > 0 && <button data-use="owner" onClick={() => onOpen(unowned[0]!.row)}>{unowned.length} 件還沒填「{who!.name}」</button>}
  </>
  const marks = <>
    {markings.some((m) => m.on || !m.blocked) && !props.paper && <button onClick={() => setMarking(true)}>標出負責人、先後、里程碑</button>}
    {canOrder && <button onClick={() => setOrdering(true)}>一次設好先後</button>}
  </>
  const shift = canMove && !end?.readonly && bars.some((b) => !b.wrong) && <button onClick={() => setShifting(true)}>{picked && !phone ? `延後或提前「${rowTitle(table, picked.row)}」` : '挑幾件延後或提前'}</button>
  const canSay = canMove && !!onEdit && !props.paper && bars.some(sayable)
  const sayOpen = canSay && <button data-use="say" aria-pressed={saying} onClick={() => setSaying(!saying)}>{canListen() ? '用說的改' : '打一句話改'}</button>
  const legend = used.length > 0 && <div className="legend" aria-label="顏色的意思">{used.map((o) => <span key={o}><span className="dot" data-hue={optionHue(color!, o)} /> {o}</span>)}{unset && <span><span className="dot" data-hue="-1" /> 沒填「{color!.name}」</span>}</div>

  /** 能做的每一件事，用圖上真的那一條當例子。 */
  const steps = (): SkillStep[] => {
    const plain = bars.filter((b) => !b.kids.length && !b.wrong && !b.mark), undone = plain.filter((b) => b.end >= today), tied = new Set(bars.flatMap((b) => waitsFor(b)))
    const one = undone.find((b) => tied.has(b)) ?? undone[0] ?? plain[0]
    // 還沒有先後、排得又近的兩件，才適合拿來試連線。
    const [free, other] = undone.flatMap((a, i) => undone.flatMap((b, k) => (b !== a && b.start > a.end && !circles(b, a) && !circles(a, b) ? [{ pair: [a, b], far: Math.abs(i - k) }] : []))).toSorted((a, b) => a.far - b.far)[0]?.pair ?? [one, undone.find((b) => b !== one)]
    const name = (b: Bar | undefined) => (b ? `「${rowTitle(table, b.row)}」` : '一條橫條'), on = (b: Bar | undefined) => b && `[data-bar="${b.row.id}"]`
    const missing = (what: string) => (phone ? `這張圖還沒有「${what}」。按「其他工具」，打開它就能用。` : `這張圖還沒有「${what}」。按「設定」，打開它就能用。`)
    const line = '.time-waits [data-line]', fold = bars.find((b) => b.kids.length), star = bars.find((b) => b.mark)
    return [
      { key: 'move', group: '排時程', name: '改日期、拉長或縮短', at: on(one), how: phone ? `點一下${name(one)}，再拖中間搬走，拖兩端的圓點改長短。` : `左右拖${name(one)}，日期就改了。拖它的頭或尾，改長短。` },
      { key: 'edit', group: '排時程', name: '改名稱、負責人、進度', at: on(one), how: phone ? `點一下${name(one)}，按「改內容」。` : `點一下${name(one)}，改好按「儲存」。` },
      { key: 'add', group: '排時程', name: '拖出一件新工作', at: phone ? undefined : '.time-new .time-track', how: phone ? '按圖下面的「＋ 新增一筆」，填名稱和日期。' : '在圖的最下面一列按住，往右拖出幾天，打上名稱。' },
      { key: 'say', group: '排時程', name: canListen() ? '用說的改' : '打一句話改', at: '[data-use=say]', how: `按圖下面的「${canListen() ? '用說的改' : '打一句話改'}」，例如「${one ? rowTitle(table, one.row) : '某件事'}延後三天」。` },
      { key: 'line', group: '看關係', name: '把兩件事連起來', at: on(free), how: !wait ? missing('先後') : phone ? `點一下${name(free)}，按「連線」，再點後面那一件。` : `滑到${name(free)}上，從尾巴的圓點拉到${name(other)}的頭。\n頭拉到頭是一起開始，尾拉到尾是一起做完。` },
      { key: 'cut', group: '看關係', name: '改線、刪線', at: line, how: !wait ? missing('先後') : phone ? '點一條線，可以換成別件、換接法，或刪掉。' : '滑到線上，按「刪線」就刪掉。點線可以換成別件或換接法。' },
      { key: 'push', group: '看關係', name: '前面延後，後面跟著動', at: on(one), how: !wait ? missing('先後') : `把${name(one)}往後拖幾天，接在後面的會一起延後。` },
      { key: 'part', group: '看關係', name: '大項底下分小項', at: fold && !phone ? '.time-fold' : undefined, how: !part ? missing('大項小項') : phone ? '按名稱左邊的「▾」收起來或展開。' : '按名稱左邊的「▾」收起來，按右邊的「＋」加小項。' },
      { key: 'mark', group: '看狀況', name: '標出重要的日子', at: on(star), look: !!star, how: !mark ? missing('里程碑') : star ? `${name(star)}畫成 ◆。點別的橫條，勾「${mark.name}」也會變成 ◆。` : `點一條橫條，勾「${mark.name}」，就畫成 ◆。` },
      { key: 'clash', group: '看狀況', name: '看誰的工作撞在一起', how: !owner ? missing('負責人') : lane ? (clashes.length ? '同一個人排成一列，紅色的那幾天同時有兩件事。' : '同一個人排成一列，現在沒有人撞在一起。') : '換成一個人一列，撞在一起的日子會標成紅色。',
        act: !owner ? undefined : lane ? { text: '換回一件一列', run: () => set({ lane: undefined }) } : { text: '換成一人一列', run: () => { did('clash'); set({ lane: owner.name }) } } },
      { key: 'plan', group: '看狀況', name: '和原定比，晚了幾天', at: compared ? '.time-compared' : undefined, look: !!compared, how: !planStart ? missing('和原定計畫比') : '灰色細線是原定的日期。按圖下面的「幾件晚了」，看晚最多的是哪一件。' },
    ]
  }
  const editable = <Editable {...props} kind="timeline" how="拖橫條改" first="點一下，再" opens={grabs ? '點橫條，按「改內容」' : '點橫條改'} drag={canMove ? [by, end] : []} open={[...(quick.filter((f) => f !== titling && f !== owning)), by, end, who, lane, color, ...table.fields.filter((f) => f.readonly && props.fields.includes(f))]} now={{ by: by.name, end: end?.name, color: color?.name }}
          beside={phone ? undefined : <div className="time-actions">{legend}{sayOpen}{!saying && fill}{!saying && shift}</div>}
          onExtra={(x) => (x.slot === 'end' ? canEnd ? () => addEnd() : undefined : undefined)} />
  return (
    <>
      <div className="timeline" ref={tools} data-beside={trying && !phone && wide || undefined}>
        <ViewTools inline={phone || props.paper}>
        <div className="chart-tools">
          <span className="shapes" role="group" aria-label="一次看多久">{ZOOMS.map(([text], i) => <button key={text} aria-pressed={zoom === i} onClick={() => setZoom(i)}>{text}</button>)}</span>
          {!phone && <LayoutSet now={[`${by.name}${end ? `到${end.name}` : ''}`, ...(lane ? [`依「${lane.name}」排`] : []), ...(color ? [`顏色看「${color.name}」`] : [])]}>
          <label>從哪天開始
            <select value={by.name} onChange={(e) => onConfig({ by: e.target.value })}>{table.fields.filter(isDay).map((f) => <option key={f.name}>{f.name}</option>)}</select>
          </label>
          <label>到哪天結束
            <select value={end?.name ?? ''} onChange={(e) => (e.target.value === '＋' ? void addEnd() : set({ end: e.target.value || undefined }))}>
              <option value="">沒有，只標一天</option>
              {canEnd && !spareEnd && <option value="＋">＋ 加上「結束日」，畫成好幾天</option>}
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
          {!props.paper && marks}
          </LayoutSet>}
          {bars.length > 0 && canMove && !props.paper && !trying && <button type="button" className="tool try-open" onClick={() => setTrying(true)}>能做什麼</button>}
          {phone ? <>{shift}{!props.paper && <span className="in-more">{marks}</span>}</> : !props.paper && <UndatedButton count={undated} open={listing} onToggle={setListing} dragged={null} onDrop={() => {}} />}
        </div>
        </ViewTools>
        {trying && bars.length > 0 && canMove && !props.paper && <GanttTry steps={steps()} phone={phone} onClose={() => setTrying(false)} />}
        {props.paper && legend}
        {error && <p className="error" role="alert">{error}</p>}
        {page && page.total > page.rows.length && <p className="notice warn">共 {page.total.toLocaleString()} 筆，只畫出開始日最早的 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>}
        {page && !whole && <p className="notice warn">日期跨得太久，只畫出 {slashed(origin)} 到 {slashed(dayKey(to))}。用篩選縮小範圍，就能看到其他的。</p>}
        {page && !bars.length && <Hint>還沒有資料填了「{by.name}」。{canAdd && !phone && '在下面按住拖出一條，就是第一件事。'}</Hint>}
        {saying && canSay && <SayBar example={`${rowTitle(table, (picked && sayable(picked) ? picked : bars.find((b) => sayable(b) && !b.kids.length) ?? bars[0]!).row)}延後三天`} onChange={applySaid} onUndo={props.onUndo ? () => { setFresh(null); props.onUndo!() } : null} onClose={() => setSaying(false)}
          on={{ today, dates: true, focus: picked?.row.id ?? undefined,
            items: bars.filter(sayable).map((b) => ({ id: b.row.id!, name: rowTitle(table, b.row), start: b.start, end: b.end, tags: [owner && display(owner, b.row), ...uppers(b).map((u) => rowTitle(table, u.row))].filter((t): t is string => !!t) })),
            fields: sayFields(table.fields.filter((f) => f !== by && f !== end && f.name !== table.labelField)) }} />}
        {said && <p className="notice warn" role="status">{said}</p>}
        {held && <div className="held card" ref={ghost} aria-hidden><strong>{rowTitle(table, held.bar.row)}</strong><span className="hint">{moving?.start || moving?.end ? `放開就改成 ${(end ? newSpan(held.bar, moving.start, moving.end) : `${slashed(dayKey(plusDays(parseDay(held.bar.start), moving.start)))}${held.part === 'end' ? ` 到 ${slashed(dayKey(plusDays(parseDay(held.bar.end), moving.end)))}` : ''}`).split(' 到 ').map((d) => dayName(d.replaceAll('/', '-'))).join('到 ')}，${held.part === 'move' ? `${moving.start > 0 ? '延後' : '提前'} ${Math.abs(moving.start)} 天` : `共 ${between(held.bar.start, held.bar.end) + 1 + moving.end - moving.start} 天`}` : '左右拖，就能改日期'}</span></div>}
        {(bars.length > 0 || page && canAdd && !phone) && (
          <div className="time-box" ref={box}>
            <div className="time-grid" ref={grid} data-line-near={aimed && !line ? '' : undefined}
              onPointerDownCapture={(e) => { pressed.current = { x: e.clientX, y: e.clientY } }}
              onPointerMove={(e) => { if (e.pointerType !== 'mouse' || e.buttons || line) return
                const area = grid.current!.getBoundingClientRect(), x = e.clientX - area.left, y = e.clientY - area.top
                // 往「刪線」移過去的路上，先不要讓它不見。
                if (cut && aimed === cut.keys[0] && x > cut.at.x - 16 && x < cut.at.x + 84 && y > cut.at.y - 14 && y < cut.at.y + 46) return
                const keys = linesUnder({ x: e.clientX, y: e.clientY }, e.target as Element).map((l) => l.key), at = keys[0] ?? null
                if (at === aimed) return
                setAimed(at); setCut(at ? { keys, at: { x: x + 8, y: y - 36 } } : null)
              }}
              onPointerLeave={() => { if (!line) setAimed(null) }}
              onClickCapture={(e) => {
                // 小卡片還有沒存的內容時先不換；拖曳放開時也會收到 click，那不是要點線。click 的位置在手機上會被瀏覽器挪到按鈕上，所以用按下去的位置。
                const at = pressed.current, touch = phone || (e.nativeEvent as PointerEvent).pointerType === 'touch'
                if (card || tying || !e.detail || !touch && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 4) return
                const hit = linesUnder(at, e.target as Element, touch)
                if (!hit.length) return
                e.stopPropagation(); setAimed(null); setSaid(''); setLine({ keys: hit.map((l) => l.key), at })
              }} data-waits={wait ? (phone ? 'near' : 'far') : undefined} style={{ width: label + days * width, '--label': `${label}px` } as React.CSSProperties}>
              <div className="time-head">
                <div className="time-corner">{lane ? lane.name : table.labelField ?? '名稱'}</div>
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
                  <div className="time-label" title={l.name} style={l.depth ? { paddingLeft: 10 + Math.min(l.depth, 4) * 18 } : undefined}>
                    {l.row ? <>
                      {l.bars[0]!.kids.length > 0 && !props.paper && <button className="time-fold" aria-expanded={!folded.includes(l.key)} aria-label={`${folded.includes(l.key) ? '展開' : '收起'}「${l.name}」`} onClick={() => { did('part'); setFolded((f) => (f.includes(l.key) ? f.filter((k) => k !== l.key) : [...f, l.key])) }}>{folded.includes(l.key) ? '▸' : '▾'}</button>}
                      <button data-whole={l.bars[0]!.kids.length > 0 || undefined} data-unnamed={nameless(l.row) || undefined} aria-label={nameless(l.row) ? '打上名稱' : undefined} onClick={(e) => (tying ? tapBar(l.bars[0]!, { x: e.clientX, y: e.clientY }) : phone || nameless(l.row!) ? showCard(l.row!, { x: e.clientX, y: e.clientY }) : onOpen(l.row!))}>{nameless(l.row) ? '＋ 打上名稱' : l.name}</button>
                      {l.bars[0]!.kids.length > 0 && counted(l.bars[0]!)}
                      {part && canAdd && !phone && !props.paper && !part.readonly && !l.bars[0]!.mark && (l.depth === 0 || l.bars[0]!.kids.length > 0) && <button className="time-under" aria-label={`在「${l.name}」底下加一件`} title={`在「${l.name}」底下加一件`} onClick={(e) => addUnder(l.bars[0]!, { x: e.clientX, y: e.clientY })}>＋</button>}
                    </> : <><span className="ellipsis">{l.name}</span><span className="hint">{l.bars.length}</span></>}
                  </div>
                  <div className="time-track" data-draw={canAdd || undefined} onPointerDown={(e) => startDraw(e, l)}
                    // 一天的橫條在手機上只有幾個像素寬，點那一列的任何地方都算；已經點選的，點旁邊就是放掉。
                    onClick={phone && l.bars.length === 1 ? (e) => { if ((e.target as HTMLElement).closest('.time-bar button, .time-grab')) return; if (!tying && grabs && isPicked(l.bars[0]!)) setTouched(''); else tapBar(l.bars[0]!, { x: e.clientX, y: e.clientY }) } : undefined}>
                    {drawn?.lane === l.key && <i className="time-drawn" style={{ left: drawn.from * width, width: (drawn.to - drawn.from + 1) * width - 2 }} />}
                    {planStart && l.bars.map((b) => b.was && <i key={`${b.row.id} 原定`} className="time-plan" style={{ left: x(b.was.start), width: (between(b.was.start, b.was.end) + 1) * width - 2, top: (b.level + 1) * (BAR + GAP) - 1 }} />)}
                    {l.clashes.map((c) => <i key={`${c.a.row.id} ${c.b.row.id}`} className="time-clash" style={{ left: x(c.start), width: (between(c.start, c.end) + 1) * width - 2 }} />)}
                    {l.bars.map((b) => {
                      const shift = movedBy(b), { left, right } = edges(b)
                      const late = b.was ? between(b.was.end, b.end) : 0
                      const title = rowTitle(table, b.row)
                      const span = `${slashed(b.start)}${b.end !== b.start ? ` 到 ${slashed(b.end)}，共 ${between(b.start, b.end) + 1} 天` : ''}${b.mark ? '，里程碑' : ''}${b.was ? `，原定 ${spanText({ ...b, ...b.was })}${late ? `，${moreLess(late)}` : ''}` : ''}`
                      const wide = right - left > 70 && !b.mark
                      return (
                        <div key={b.row.id} className="time-bar" data-bar={b.row.id} data-hue={hue(b)} data-touched={touched === b.row.id || undefined} data-fresh={fresh?.has(b.row.id!) || undefined} data-mark={b.mark || undefined} data-whole={b.kids.length > 0 || undefined} data-wrong={b.wrong || undefined} data-moving={!!(shift.start || shift.end) || undefined} data-can={canMove || undefined} data-grab={grabs && isPicked(b) || undefined} data-tied={only && !joining && (only.from === b.row.id || only.to === b.row.id) || joining?.over === b.row.id || undefined}
                          style={{ left, width: Math.max(8, right - left - 2), top: GAP + b.level * (BAR + GAP), height: BAR }}>
                          <button aria-label={`${title}，${span}`} title={`${title}\n${span}${b.wrong ? `\n「${end!.name}」比「${by.name}」早，請檢查` : ''}`} style={{ cursor: canMove ? 'grab' : undefined }}
                            onPointerDown={(e) => canMove && startDrag(e, b, 'move')} aria-pressed={grabs && !b.wrong ? isPicked(b) : undefined} onClick={(e) => { if (!dragged.current) tapBar(b, { x: e.clientX || e.currentTarget.getBoundingClientRect().left, y: e.clientY || e.currentTarget.getBoundingClientRect().top }); setTouched(b.row.id!); dragged.current = false }}
                            onContextMenu={(e) => { if (phone) return e.preventDefault(); if (!canMove || end?.readonly || b.wrong) return; e.preventDefault(); setTouched(b.row.id!); setShifting(true) }}>
                            {wide && !!lane && <span className="ellipsis">{title}</span>}
                          </button>
                          {!lane && !b.wrong && !shift.start && !shift.end && <span className="time-name">{slashed(b.mark ? b.end : b.start).slice(5)}{b.end !== b.start && !b.mark && `${phone && who ? '~' : ' 到 '}${slashed(b.end).slice(5)}${phone || who ? '' : `，${between(b.start, b.end) + 1} 天`}`}{who && display(who, b.row) && `　${display(who, b.row)}`}{fresh?.get(b.row.id!) && <b className="time-was">　原本 {fresh.get(b.row.id!)}</b>}{late !== 0 && <b data-late={late > 0}>　{moreLess(late)}</b>}</span>}
                          {(shift.start !== 0 || shift.end !== 0) && <span className="time-name time-moving">{slashed(dayKey(plusDays(parseDay(b.start), shift.start))).slice(5)}{(end || shift.end !== shift.start) && ` 到 ${slashed(dayKey(plusDays(parseDay(b.end), shift.end))).slice(5)}`}</span>}
                          {!shift.start && !shift.end && (b.wrong || !wide && lane && (l.bars.length <= NAMED || l.bars.every((o) => o === b || o.level !== b.level || o.start < b.start || x(o.start) - right > 90)))
                            && <span className="time-name" onClick={() => onOpen(b.row)}>{[!wide && lane && title, b.wrong && '⚠ 結束比開始早'].filter(Boolean).join('　')}</span>}
                          {canMove && canStretch && !phone && !b.mark && !b.kids.length && right - left > 28 && <i className="time-grip" data-side="start" onPointerDown={(e) => startDrag(e, b, 'start')} />}
                          {(canStretch || canEnd) && !phone && !b.mark && !b.kids.length && <i className="time-grip" data-side="end" data-thin={right - left <= 28 || undefined} onPointerDown={(e) => startDrag(e, b, 'end')} />}
                          {grabs && isPicked(b) && <>
                            <i className="time-grab" onTouchStart={(e) => startHold(e, b, 'move')} onClick={(e) => showCard(b.row, { x: e.clientX, y: e.clientY })} />
                            {canStretch && !b.mark && !b.kids.length && <i className="time-grab" data-side="start" onTouchStart={(e) => startHold(e, b, 'start')} />}
                            {(canStretch || canEnd) && !b.mark && !b.kids.length && <i className="time-grab" data-side="end" onTouchStart={(e) => startHold(e, b, 'end')} />}
                          </>}
                          {canJoin && !b.wrong && (['end', 'start'] as const).map((side) => (
                            <i key={side} className={side === 'end' ? 'time-join' : 'time-tie'} title={side === 'end' ? '從這一件的尾巴拉線，接到另一條的頭或尾' : '從這一件的頭拉線，接到另一條的頭或尾'}
                              onPointerDown={(e) => { const at = places.get(b.row.id!)!; pullLine(e, { x: side === 'end' ? at.right : at.left, y: at.y }, 'start', (to, on) => tieText(joinOf(b, side, to, on)), (to, on) => pullTo(null, joinOf(b, side, to, on))) }} />
                          ))}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              {/* 畫在每一列之後、橫條底下；用 z-index 決定上下。 */}
              {(lines.length > 0 || joining) && <svg className="time-waits" role="group" aria-label="先後的線，用方向鍵換一條" width={label + days * width} height={below}>
                <defs>{['ok', 'bad', 'on'].map((k) => <marker key={k} id={`wait-${k}`} data-look={k} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0L8,4L0,8z" /></marker>)}</defs>
                {lines.map((l, i) => (
                  <g key={l.key} data-line={l.key} data-near={aimed === l.key || undefined} {...(!props.paper && {
                    role: 'button', tabIndex: l === resting ? 0 : -1, 'aria-label': `${sayLine(l.names[0], l.names[1], l.how)}${l.bad ? (l.how === 'after' ? '，但還沒做完就開始' : '，但比它早') : ''}`,
                    onFocus: () => { setStop(l.key); setAimed(l.key); if (!staying.current) reveal(l) }, onBlur: () => setAimed(null),
                    onKeyDown: (e: React.KeyboardEvent<SVGGElement>) => {
                      const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key]
                      if (step) { e.preventDefault(); grid.current!.querySelectorAll<SVGElement>('.time-waits [data-line]')[(i + step + lines.length) % lines.length]!.focus() }
                      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLine(l, e.currentTarget) }
                      else if (canLine && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); setSaid(''); void saveLine(both(l), null).then((text) => { if (typeof text === 'string') setSaid(text) }) }
                    },
                  })}><path d={pathOf(l.points)} data-bad={l.bad || undefined} markerEnd={`url(#wait-${l.bad ? 'bad' : 'ok'})`} /></g>
                ))}
              </svg>}
              {(shown || joining) && <svg className="time-waits" data-top aria-hidden width={label + days * width} height={below}>
                {shown && <g data-off={!!joining || undefined}><path className="halo" d={pathOf(shown.points)} /><path d={pathOf(shown.points)} markerEnd="url(#wait-on)" /></g>}
                {joining && (() => { const on = joining.over ? places.get(joining.over) : undefined, to = on ? { x: joining.side === 'start' ? on.left : on.right, y: on.y } : joining; return <><path className="joining" d={`M${joining.from.x},${joining.from.y}L${to.x},${to.y}`} />{on && <circle className="join-at" cx={to.x} cy={to.y} r={6} />}</> })()}
              </svg>}
              {joining && <span className="join-says" role="status" style={{ ...(joining.at.x > innerWidth - 300 ? { right: innerWidth - joining.at.x + 14 } : { left: joining.at.x + 14 }), top: Math.min(joining.at.y + 16, innerHeight - 40) }}>{joining.text}</span>}
              {cut && aimed === cut.keys[0] && canLine && !line && !joining && <button className="time-cut" tabIndex={-1} style={{ left: cut.at.x, top: cut.at.y }} title={cut.keys.length > 1 ? '這裡有好幾條疊在一起，先選是哪一條' : '刪掉這條線，可以復原'} onClick={(e) => {
                // 疊在一起時不替他決定刪哪一條。
                if (cut.keys.length > 1) { setLine({ keys: cut.keys, at: { x: e.clientX, y: e.clientY } }); return setCut(null) }
                const l = lines.find((x) => x.key === cut.keys[0]); setCut(null); setAimed(null)
                if (l) { setSaid(''); void saveLine(both(l), null).then((text) => { if (typeof text === 'string') setSaid(text) }) }
              }}>✕ 刪線</button>}
              {only && canLine && (['from', 'to'] as const).map((side) => {
                const at = side === 'from' ? only.points[0]! : only.points.at(-1)!, fixed = side === 'from' ? only.points.at(-1)! : only.points[0]!
                return <i key={side} className="time-end" data-side={side} data-off={!!joining || undefined} title="拖到別件的頭或尾，就改接到那裡" style={{ left: at.x, top: at.y }}
                  onPointerDown={(e) => {
                    const was = both(only), made = (b: Bar, at: Side) => (side === 'from' ? joinOf(b, at, was.to, HOWS[was.how].to) : joinOf(was.from, HOWS[was.how].from, b, at))
                    pullLine(e, fixed, HOWS[was.how][side], (b, at) => tieText(made(b, at)), (b, at) => { setLine(null); pullTo(was, made(b, at)) })
                  }} />
              })}
              {canAdd && !phone && !props.paper && (
                <div className="time-row time-new" style={{ height: BAR + GAP * 2 }}>
                  <div className="time-label"><button className="link" onClick={() => onAdd({})}>＋ 新的事</button></div>
                  <div className="time-track" data-draw onPointerDown={(e) => startDraw(e)}>
                    {drawn?.lane === '' && <i className="time-drawn" style={{ left: drawn.from * width, width: (drawn.to - drawn.from + 1) * width - 2 }} />}
                    {!drawn && <span className="time-invite">往右拖出一條，就是一件新的事</span>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        {/* 要留意的收成一行放在圖的下面，按了才列出來，打開時先看到圖。 */}
        {(compared || clashes.length > 0 || early.length > 0) && <div className="time-notes">
        {compared && (
          <details className="time-compared" role="status" aria-label="和原定計畫比" data-late={compared[0]![1] || undefined} open={!!props.paper || undefined}>
            <summary><i className="time-plan-key" aria-hidden /><strong>{compared[0]![1] ? `比原定：${compared[0]![0]}` : `和原定比，${compared[0]![0]}`}</strong></summary>
            <ul>{compared.slice(1).map(([text, late]) => <li key={text} data-late={late || undefined}>{text}</li>)}</ul>
          </details>
        )}
        {clashes.length > 0 && (
          <details className="notice warn clashes" role="status" open={!!props.paper}>
            <summary><strong>有 {clashes.length} 處時間重疊</strong></summary>
            <ul>{clashes.slice(0, 5).map((c) => (
              <li key={`${c.who} ${c.a.row.id} ${c.b.row.id}`}><button className="link" title="在圖上找到這幾天" onClick={() => showDay(c.start)}>{c.who}：「{rowTitle(table, c.a.row)}」和「{rowTitle(table, c.b.row)}」，{slashed(c.start)}{c.end !== c.start && ` 到 ${slashed(c.end)}`}</button></li>
            ))}</ul>
            {clashes.length > 5 && <span>還有 {clashes.length - 5} 處，圖上用紅色標出來。</span>}
          </details>
        )}
        {early.length > 0 && (
          <details className="notice warn clashes" role="status" open={!!props.paper}>
            <summary><strong>有 {early.length} 件{early.every((e) => e.how === 'after') ? '在前面做完之前就開始' : '沒有等到前面的'}</strong></summary>
            <ul>{early.slice(0, 5).map(({ b, p, how }) => <li key={`${b.row.id} ${p.row.id} ${how}`}><button className="link" title="在圖上找到這幾天" onClick={() => showDay(b.start)}>「{rowTitle(table, b.row)}」{how === 'end' ? `${slashed(b.end)} 做完` : `${slashed(b.start)} 開始`}，但「{rowTitle(table, p.row)}」{how === 'start' ? `${slashed(p.start)} 才開始` : `${slashed(p.end)} 才做完`}</button></li>)}</ul>
            {canMove && !end?.readonly && onEdit && <button onClick={() => whenFresh(early.flatMap(({ b, p }) => [b.row.id!, p.row.id!]), '再按一次', () => {
              const extra = pushed(newDays(early.map(({ p }) => p), 0))
              // 前面的自己也要等別件時，它也可能需要往後。
              void onEdit(table, { update: extraMoves(extra) }, `已把${listed([...extra.values()].map((x) => rowTitle(table, x.bar.row)))}往後排，接在前面做完之後`)
            })}>都往後排，接在前面做完之後</button>}
          </details>
        )}
        </div>}
        {!props.paper && (phone ? <>{legend}<div className="in-more">{editable}</div></> : editable)}
        {phone && table.can.update && !!onEdit && bars.length > 0 && <Hint>{canMove ? '點一條橫條，就能拖著改日期或改內容' : '點一下改內容'}{canLine && lines.length > 0 && '，點線可以改接或刪掉'}。</Hint>}{phone && table.can.insert && bars.length > 0 && <button className="link" onClick={() => onAdd({})}>＋ 新增一筆</button>}
        {canMove && !phone && !props.paper && !trying && bars.length > 0 && <Hint className="hint time-how">{canMove && !phone && titling ? '點一下打名稱，拖曳改日期。' : (canStretch ? '拖曳改日期，點一下改內容。拉兩端可以改長短。' + (canJoin ? '滑到橫條上，兩端會出現圓點，從圓點拉到另一條的頭或尾就接起來。滑到線上按「刪線」就刪掉，點線可以改接。' : '') : '拖曳就能改日期。')}</Hint>}
        {grabs && picked && !card && !line && !saying && <div className="bar-picked" role="group" aria-label={`點選的「${rowTitle(table, picked.row)}」`}>
          {tying ? <><span><strong>點後面那一件</strong><span className="hint">要等「{rowTitle(table, tying.row)}」做完才開始的</span></span><button onClick={() => setTying(null)}>取消</button></> : <>
          <span><strong className="ellipsis">{rowTitle(table, picked.row)}</strong>{/* 圖的上方可能捲走了，沒做成的原因在手指旁邊也說。 */}{said ? <span className="bar-said">{said}</span> : <span className="hint">{picked.mark || picked.kids.length || !canStretch && !canEnd ? '左右拖，改日期' : '拖中間搬走，拖兩端改長短'}</span>}</span>
          <button onClick={(e) => showCard(picked.row, { x: e.clientX, y: e.clientY })}>改內容</button>
          {canLine && <button onClick={() => { setSaid(''); setTying(picked) }}>連線</button>}
          <button className="icon" aria-label="不選了" onClick={() => setTouched('')}>✕</button></>}
        </div>}
        <div className="chart-tools">
          {page && <span className="hint">共 {page.total.toLocaleString()} 筆。</span>}
          {table.can.insert && !(phone && table.can.update && !!onEdit && bars.length > 0) && <button className="link" onClick={() => onAdd({})}>＋ 新增一筆</button>}
          {phone && <>{sayOpen}{!saying && fill}</>}
        </div>
      </div>
      {shifting && phone && !alone && <ShiftMany bars={bars.filter((b) => !b.wrong && !b.kids.length)} title={(b) => rowTitle(table, b.row)} onClose={() => setShifting(false)} onOne={() => setAlone(true)}
        onSave={async (list) => {
          const text = await outdated(list.map(({ b }) => b.row.id!), '再按一次')
          if (text) return text
          const extra = pushed(new Map(list.flatMap(({ b, days }) => [...newDays([b], days)])))
          const said = `已改好 ${list.length} 件的日期${alsoSaid(extra)}`
          if (extra.size) did('push')
          void props.onShift([...list.flatMap(({ b, days }) => shifted([b], days)), ...extraMoves(extra)], said, offWeekend(extra))
          return ''
        }} />}
      {shifting && (!phone || alone) && <ShiftDialog first={picked?.row.id ?? ''} bars={bars.filter((b) => !b.wrong)} title={(b) => rowTitle(table, b.row)} behind={behind} onClose={() => { setShifting(false); setAlone(false) }}
        onShift={async (list, days) => {
          const text = await outdated(list.map((b) => b.row.id!), '再按一次')
          if (text) return text
          const extra = pushed(newDays(list, days))
          const said = `已把${listed(list.map((b) => rowTitle(table, b.row)))}${days > 0 ? '延後' : '提前'} ${Math.abs(days)} 天${alsoSaid(extra)}`
          if (extra.size) did('push')
          void props.onShift([...shifted(list, days), ...extraMoves(extra)], said, offWeekend(extra))
          return ''
        }} />}
      {marking && <PlanMarks list={markings} onClose={() => setMarking(false)} />}
      {ordering && canOrder && <WaitsDialog list={[...bars].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end)).map((b) => ({ id: b.row.id!, name: rowTitle(table, b.row), when: spanText(b).replace(/\d{4}\//g, ''), waits: ties(b).filter((t) => t.how === 'after').map((t) => t.p.row.id!), also: ties(b).filter((t) => t.how !== 'after').map((t) => t.p.row.id!) }))} onClose={() => setOrdering(false)} onSave={saveWaits} />}
      {line && chosenLines.length > 0 && !joining && <LineCard lines={chosenLines} at={line.at} locked={canLine ? undefined : !table.can.update || wait?.readonly ? '你可以看，但不能改先後。' : '按「改資料」後才能改先後。'}
        bars={bars.filter((b) => !b.wrong || b.row.id === only?.from || b.row.id === only?.to).map((b) => ({ id: b.row.id!, name: rowTitle(table, b.row), when: spanText(b).replace(/\d{4}\//g, '') }))}
        onPick={(key) => { setAimed(null); setLine({ ...line, keys: [key] }) }} onPoint={setAimed} onClose={closeLine}
        onSave={(from, to, how) => saveLine(both(only!), { from: known.get(from)!, to: known.get(to)!, how })} onRemove={() => saveLine(both(only!), null)} />}
      {card && <BarCard key={card.row?.id ?? 'new'} table={table} by={by} end={end} fields={quickFor(card.row)} {...card} more={card.until && canEnd ? { until: card.until, name: spareEnd?.name, add: () => addEnd(card.until) } : undefined} part={part && { name: part.name, first: bars.filter((b) => b.kids.length && b.row.id !== card.row?.id).map((b) => ({ id: b.row.id!, label: rowTitle(table, b.row) })) }}
        onShift={card.row && known.get(card.row.id!)?.kids.length && canMove && !end?.readonly ? () => { setTouched(card.row!.id!); setCard(null); setAlone(true); setShifting(true) } : undefined} onSave={saveCard} onClose={closeCard} onOpen={(values) => { closeCard(); if (card.row) onOpen(card.row); else void withTitle(values).then((all) => { if (all) onAdd(all) }) }} />}
      <Undated {...props} shut={!phone && !props.paper && !listing} onCount={setUndated} skip={bars.filter((b) => b.kids.length && rowDay(by, b.row) === null).map((b) => b.row.id!)} dragged={null} onDrag={null} onDrop={() => {}} />
    </>
  )
}

/** 手機上一次改好幾件：每一件按「提前」「延後」，按一下是一天，最後一起存。 */
function ShiftMany({ bars, title, onClose, onOne, onSave }: { bars: Bar[]; title: (b: Bar) => string; onClose: () => void; /** 改成一件一件打天數。 */ onOne: () => void; /** 沒有改成時回傳原因。 */ onSave: (list: { b: Bar; days: number }[]) => Promise<string> }) {
  const [moves, setMoves] = useState<Record<string, number>>({}), [typing, setTyping] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const list = bars.flatMap((b) => { const days = moves[b.row.id!]; return days ? [{ b, days }] : [] })
  return (
    <Dialog title="延後或提前幾天" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); setBusy(true); void onSave(list).then((text) => { setBusy(false); setError(text); if (!text) onClose() }) }}>
        <Hint>按一下是一天，中間的字按了可以直接打天數。改好幾件再一起存。<button type="button" className="link" onClick={onOne}>只改一件，後面的一起動</button></Hint>
        <ul className="shift-many">{bars.map((b) => {
          const id = b.row.id!, days = moves[id] ?? 0, by = (n: number) => setMoves({ ...moves, [id]: days + n })
          return (
            <li key={id} data-changed={days !== 0 || undefined}>
              <strong className="ellipsis">{title(b)}</strong>
              <span className="when">{days !== 0 && '改成 '}{spanText(b, days).replace(/\d{4}\//g, '')}</span>
              <button type="button" aria-label={`「${title(b)}」提前一天`} onClick={() => by(-1)}>提前</button>
              {typing === id
                ? <input autoFocus inputMode="numeric" aria-label={`「${title(b)}」${days < 0 ? '提前' : '延後'}幾天`} value={days ? Math.abs(days) : ''} onBlur={() => setTyping('')}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setTyping('') } }}
                  onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '').slice(0, 4)); setMoves({ ...moves, [id]: days < 0 ? -n : n }) }} />
                : <button type="button" className="count" title="按一下直接打天數" aria-label={`「${title(b)}」${days ? `${days > 0 ? '延後' : '提前'} ${Math.abs(days)} 天` : '不變'}，按一下直接打天數`} onClick={() => setTyping(id)}>{days ? `${days > 0 ? '延後' : '提前'} ${Math.abs(days)} 天` : '不變'}</button>}
              <button type="button" aria-label={`「${title(b)}」延後一天`} onClick={() => by(1)}>延後</button>
            </li>
          )
        })}</ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!list.length || busy}>{list.length ? `儲存這 ${list.length} 件` : '儲存'}</button></div>
      </form>
    </Dialog>
  )
}

/** 直接打天數：不必拖曳，手機和鍵盤也能用。 */
function ShiftDialog({ first, bars, title, behind, onClose, onShift }: { first: string; bars: Bar[]; title: (b: Bar) => string; behind: (b: Bar) => Bar[]; onClose: () => void; /** 沒有改成時回傳原因。 */ onShift: (list: Bar[], days: number) => Promise<string> }) {
  const amount = useRef<HTMLInputElement>(null)
  // 對話框打開時游標會在第一格；已經知道是哪一件，就移到天數。
  useEffect(() => { if (first) amount.current!.focus() }, [])
  const [id, setId] = useState(first)
  const [back, setBack] = useState(false), [text, setText] = useState(''), [all, setAll] = useState(false), [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const save = async () => { setBusy(true); const text = await onShift(list, days); setBusy(false); setError(text); return !text }
  const chosen = bars.find((b) => b.row.id === id)
  const count = Number(text), ok = Number.isInteger(count) && count > 0 && count <= 3650, days = back ? -count : count
  const rest = chosen ? behind(chosen) : []
  const list = chosen ? [chosen, ...(all ? rest : [])] : []
  /** 大項會帶著底下的小項一起動。 */
  const inside = list.flatMap((b) => (b.kids.length ? leaves(b).filter((l) => !list.includes(l)) : [])), shown = [...list, ...inside], total = shown.filter((b) => !b.kids.length).length
  const until = chosen && ok && dayKey(plusDays(parseDay(chosen.end), days))
  const hit = !all && !back && until ? rest.find((o) => o.start <= until) : undefined
  return (
    <Dialog title="延後或提前幾天" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!ok || !chosen) return; void save().then((done) => done && onClose()) }}>
        <label>哪一件<select value={id} onChange={(e) => { setId(e.target.value); setAll(false) }}><option value="" disabled>請選擇</option>{bars.map((b) => <option key={b.row.id} value={b.row.id!}>{title(b)}（{spanText(b)}）</option>)}</select></label>
        {rest.length > 0 && <label className="toggle"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />排在後面的{listed(rest.map(title))}也一起</label>}
        <div className="way" role="group" aria-label="往哪邊">{[false, true].map((b) => <button type="button" key={String(b)} aria-pressed={back === b} onClick={() => setBack(b)}>{b ? '提前' : '延後'}</button>)}</div>
        <label>幾天<input ref={amount} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value.trim())} /></label>
        {text && !ok && <p className="error" role="alert">請填 1 到 3650 的整數。</p>}
        <div className="shift-result">
        {hit && <p className="notice warn">{chosen!.kids.length ? `「${title(chosen!)}」這樣改` : '只改這一件的話'}，會和「{title(hit)}」（{spanText(hit)}）時間重疊。{!back && rest.length > 0 && '上面沒有勾的話，它的日期不會動。'}</p>}
        {!chosen || !ok ? <Hint>選好哪一件、填好幾天，這裡會列出改完的日期。</Hint> : <div>{inside.length > 0 && <p>底下的 {inside.length} 件（{inside.map(title).slice(0, 6).join('、')}{inside.length > 6 && '…'}）一起{back ? '提前' : '延後'} {count} 天。</p>}<strong>改完會是</strong><ul>{shown.slice(0, 6).map((b) => <li key={b.row.id}>{title(b)}：{spanText(b, days)}</li>)}{shown.length > 6 && <li>還有 {shown.length - 6} 件</li>}</ul></div>}
        </div>
        {error ? <p className="error" role="alert">{error}</p> : saved && <p className="hint" role="status">{saved}</p>}
        <div className="actions"><button type="button" onClick={onClose}>{saved ? '關閉' : '取消'}</button>{ok && chosen && <button type="button" disabled={busy} onClick={() => void save().then((done) => { if (!done) return; setSaved(`已把「${title(chosen)}」${back ? '提前' : '延後'} ${count} 天，再選下一件。`); setId(''); setText(''); setBack(false); setAll(false) })}>改好，再改一件</button>}<button className="primary" disabled={!ok || !chosen || busy}>{ok ? `${total > 1 ? `${total} 件都` : ''}${back ? '提前' : '延後'} ${count} 天` : '儲存'}</button></div>
      </form>
    </Dialog>
  )
}
