import { Editable } from './Editable.tsx'
import { Hint, LayoutSet, ViewTools } from '../ui/ui.tsx'
import { useEffect, useRef, useState } from 'react'
import type { CellValue, Field, Row, Sort, Table } from '../../../shared/types.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { holdDrag } from '../ui/hold.ts'
import { usePhone } from '../ui/phone.ts'
import { display, optionHue, personName, rowTitle, titleField } from '../ui/format.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { ENDS, STARTS, WHO } from '../ui/names.ts'

/** 伺服器一次最多給的筆數。 */
const MAX = 500
/** 一天最多列幾筆：照視窗高度算，整個月盡量一眼看完；其餘的按「還有 N 筆」。長條比較矮，可以多列幾件。 */
const perDay = (weeks: number, bars: boolean) => Math.max(bars ? 3 : 2, Math.min(bars ? 5 : 4, Math.floor(((innerHeight - 250) / weeks - 56) / (bars ? 28 : 31))))
/** 一次可以看幾個月。 */
const SPANS = [1, 3, 6]
const DAY = 86_400_000
const STEP = 50
/** 12/28（一） */
export const dayName = (key: string) => { const d = parseDay(key); return `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）` }
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
/** 本地時間的日期，格式和 PostgreSQL 的 date 相同。 */
export const dayKey = (d: Date) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}
export const slashed = (key: string) => key.replaceAll('-', '/')
export const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** 兩天相差幾天；用正午算，換日光節約時間也不會差一天。 */
export const between = (a: string, b: string) => Math.round((parseDay(b).setHours(12) - parseDay(a).setHours(12)) / DAY)
const plusMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1)

export function rowDay(by: Field, row: Row): string | null {
  const v = row.values[by.name]
  if (v === null || v === undefined) return null
  if (by.kind === 'date') return String(v)
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : dayKey(d)
}

/** 改到某一天要寫入的值。日期時間只換日期，保留原本的時刻；沒有時刻就用早上九點。 */
export function onDay(by: Field, day: string, was: CellValue = null): CellValue {
  if (by.kind === 'date') return day
  const d = parseDay(day)
  const old = new Date(String(was ?? ''))
  if (Number.isNaN(old.getTime())) d.setHours(9)
  else d.setHours(old.getHours(), old.getMinutes(), old.getSeconds(), old.getMilliseconds())
  return d.toISOString()
}

/** 某一天開始的時刻，當作篩選的界線。 */
const boundary = (by: Field, d: Date) => (by.kind === 'date' ? dayKey(d) : d.toISOString())

interface Dragging { row: Row; /** 從哪一天抓起；跨日的可以抓中間。 */ from: string | null }
interface DragProps { dragged: Dragging | null; onDrag: ((d: Dragging | null) => void) | null; onDrop: (to: string | null) => void; /** 手機上按住再拖。 */ onHold?: ((e: React.TouchEvent, d: Dragging) => void) | null }

/** 每個日曆上次看到哪個月；換到別頁再回來，不必重新翻。 */
const seen = new Map<string, Date>()

/** 改完日期後，同一個人（或場地、設備）那幾天還有哪些事；沒有就是空白。查不到時不擋住修改。 */
export async function alsoBusy(api: DatabaseApi, table: Table, by: Field, end: Field | undefined, row: Row, start: string, last: string, next: Record<string, CellValue>) {
  const who = table.fields.find((f) => f.kind === 'person') ?? table.fields.find((f) => WHO.test(f.name) && f.name !== table.labelField && ['select', 'text', 'link'].includes(f.kind))
  const name = who && row.values[who.name]
  if (!who || !name || !end) return ''
  try {
    const { rows } = await api.query(table.name, { match: 'all', search: '', sorts: [{ field: by.name, desc: false }], limit: 50, offset: 0,
      filters: [{ field: who.name, op: 'is', value: who.kind === 'link' ? display(who, row) : String(name) }, by.kind === 'date' ? { field: by.name, op: 'lte', value: last } : { field: by.name, op: 'lt', value: dayKey(plusDays(parseDay(last), 1)) }, { field: end.name, op: 'gte', value: start }] })
    // 有寫幾點的，同一天前後接著用不算重疊。
    const time = (values: Record<string, CellValue>, f: Field) => (f.kind === 'datetime' && values[f.name] ? Date.parse(String(values[f.name])) : NaN), mine = { ...row.values, ...next }
    const hit = rows.filter((o) => o.id !== row.id && !(time(o.values, end) <= time(mine, by) || time(mine, end) <= time(o.values, by)))
    if (!hit.length) return ''
    return `。${display(who, row)}這幾天還有「${hit.slice(0, 2).map((o) => rowTitle(table, o)).join('、')}」${hit.length > 2 ? `等 ${hit.length} 件` : ''}`
  } catch { return '' }
}

export function Calendar(props: LayoutProps) {
  const api = useApi()
  const { table, by, onChange, onConfig, query } = props
  const saved = query.config.timeline ?? {}
  const ends = table.fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && f !== by)
  // 沒有選過時，「開始日」會自動找對應的「結束日」；選「只標一天」時記成同一欄。
  const end = ends.find((f) => f.name === saved.end) ?? (saved.end === by.name || !STARTS.test(by.name) || ENDS.test(by.name) ? undefined : ends.find((f) => f.kind === by.kind && ENDS.test(f.name)))
  const colors = table.fields.filter((f) => f.kind === 'select' || f.kind === 'person')
  // 卡片上寫的是值班人這種挑的內容時，直接用它的顏色；選「顏色都一樣」時記成日期那一欄。
  const color = saved.color === undefined ? colors.find((f) => f.name === titleField(table) && f.name !== table.labelField) : colors.find((f) => f.name === saved.color)
  const [count, setCount] = useState(1)
  const place = `${table.name}\0${props.name}\0${by.name}`, left = seen.get(place)
  const [month, setMonth] = useState(() => left ?? plusMonths(new Date(), 0))
  /** 手機上這幾個設定先收起來，月曆才看得完整。 */
  const [tuning, setTuning] = useState(false)
  const [dragged, setDragged] = useState<Dragging | null>(null)
  // 剛打開時這個月沒有資料，就直接翻到最近有資料的月份。
  const opening = useRef(!left)
  useEffect(() => { seen.set(place, month) }, [month])
  const turn = (n: number) => { opening.current = false; setMonth((m) => plusMonths(m, n)) }

  const drop = async (to: string | null, held = dragged) => {
    setDragged(null)
    if (!held || held.from === to) return
    const { row } = held
    // 跨日的整條一起移，天數不變。
    const start = rowDay(by, row), last = end && rowDay(end, row), days = to && held.from ? between(held.from, to) : 0
    const moved = (day: string) => dayKey(plusDays(parseDay(day), days))
    if (to && start && days) to = moved(start)
    const values = { [by.name]: to && onDay(by, to, row.values[by.name]), ...(days && end && last && !end.readonly && { [end.name]: onDay(end, moved(last), row.values[end.name]) }) }
    const until = last && days ? moved(last) : last || to
    const busy = to && until && until >= to ? await alsoBusy(api, table, by, end, row, to, until, values) : ''
    void onChange(row, values,
      `已把「${rowTitle(table, row)}」${to ? `改到 ${slashed(to)}${days && last && last !== start ? ` 到 ${slashed(moved(last))}` : ''}` : '移到「還沒有日期」'}${busy}`)
  }
  // 手機上用手指拖：手指會蓋住那一格，所以把日期寫在跟著手指走的卡片上。
  const phone = usePhone()
  const box = useRef<HTMLDivElement>(null), ghost = useRef<HTMLDivElement>(null)
  const [aim, setAim] = useState<string | null>(null), [landed, setLanded] = useState<{ day: string } | null>(null)
  /** 月曆的上緣，換月的按鈕放在它上面，不蓋住日期。 */
  const [top, setTop] = useState(0), [missed, setMissed] = useState(false)
  const under = (x: number, y: number) => document.elementFromPoint(x, y)
  const dayAt = (x: number, y: number) => under(x, y)?.closest<HTMLElement>('[data-day]')?.dataset.day ?? null
  const hold = (e: React.TouchEvent, held: Dragging) => holdDrag(e, box.current!, {
    onStart: () => { setTop(box.current!.getBoundingClientRect().top); setMissed(false); setDragged(held) },
    onMove: (x, y) => { if (ghost.current) ghost.current.style.translate = `${Math.min(Math.max(x, 104), innerWidth - 104)}px ${y}px`; setAim(under(x, y)?.closest<HTMLElement>('[data-turn]')?.dataset.turn ?? dayAt(x, y)) },
    onEnd: (at) => {
      const to = at && dayAt(at.x, at.y)
      setDragged(null); setAim(null)
      if (to && to !== held.from) { setLanded({ day: to }); void drop(to, held) } else if (at && !to) setMissed(true)
    },
  })
  /** 還沒有日期的在月曆下面，手機上要捲才看得到，所以在上面先說有幾件。 */
  const [undated, setUndated] = useState(0), [listing, setListing] = useListing()
  const heading = (to: string) => { const start = rowDay(by, dragged!.row), day = parseDay(start && dragged!.from ? dayKey(plusDays(parseDay(start), between(dragged!.from, to))) : to); return `${day.getMonth() + 1}/${day.getDate()}（${WEEKDAYS[day.getDay()]}）` }
  const drag: DragProps = { onHold: phone && table.can.update && !by.readonly ? hold : null,  dragged, onDrag: table.can.update && !by.readonly ? setDragged : null, onDrop: drop }
  const legend = color?.options && color.options.length > 0 && color.options.length <= 8 && <div className="legend" aria-label="顏色的意思">{color.options.map((o) => <span key={o}><span className="dot" data-hue={optionHue(color, o)} /> {color.kind === 'person' ? personName(color, o) : o}</span>)}</div>
  const choices = <>
    <select aria-label="一次看幾個月" value={count} onChange={(e) => setCount(Number(e.target.value))}>{SPANS.map((n) => <option key={n} value={n}>一次看 {n} 個月</option>)}</select>
    {ends.length > 0 && <select aria-label="到哪天結束" value={end?.name ?? ''} onChange={(e) => onConfig({ timeline: { ...saved, end: e.target.value || by.name } })}>
      <option value="">只標一天</option>
      {ends.map((f) => <option key={f.name} value={f.name}>畫到「{f.name}」</option>)}
    </select>}
    {colors.length > 0 && <select aria-label="顏色" value={color?.name ?? ''} onChange={(e) => onConfig({ timeline: { ...saved, color: e.target.value || by.name } })}>
      <option value="">顏色都一樣</option>
      {colors.map((f) => <option key={f.name} value={f.name}>依「{f.name}」分顏色</option>)}
    </select>}
    {phone && legend}
  </>
  const tools = !phone ? <LayoutSet now={[`${by.name}${end ? `到${end.name}` : ''}`, ...(count > 1 ? [`一次 ${count} 個月`] : []), ...(color ? [`顏色看「${color.name}」`] : [])]}>
    <select aria-label="依哪個日期欄位排列" value={by.name} onChange={(e) => onConfig({ by: e.target.value })}>{table.fields.filter((f) => f.kind === 'date' || f.kind === 'datetime').map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}</select>
    {choices}
  </LayoutSet> : undated > 0 && <button className="link" onClick={() => box.current!.querySelector('.undated')?.scrollIntoView({ behavior: 'smooth', block: 'end' })}>還有 {undated.toLocaleString()} 筆沒有日期 ↓</button>
  // 手機上先看到月曆，改顯示方式放在月曆下面。
  const tune = phone && <><button className="link" aria-expanded={tuning} onClick={() => setTuning(!tuning)}>{tuning ? '收起設定' : '改顯示方式'}</button>{tuning && choices}</>
  const editable = <Editable {...props} beside={props.paper ? undefined : phone ? tune : legend} kind="calendar" how="拖到別天改" opens="點一件改" drag={[by, end]} open={[table.fields.find((f) => f.name === table.labelField), ...props.fields]} now={{ by: by.name, end: end?.name, color: color?.name }} />
  const nav = <header className="month-nav">
    <Turn label="上個月" text="‹" aimed={false} dragging={dragged !== null} onTurn={() => turn(-1)} />
    <h2 aria-live="polite">{month.getFullYear()} 年 {month.getMonth() + 1} 月</h2>
    <Turn label="下個月" text="›" aimed={false} dragging={dragged !== null} onTurn={() => turn(1)} />
    <button onClick={() => { opening.current = false; setMonth(plusMonths(new Date(), 0)) }}>今天</button>
    {phone && table.can.insert && !by.readonly && <button onClick={() => props.onAdd({})}>＋ 新增</button>}
  </header>
  return (
    <div className="calendar" ref={box} data-holding={phone && dragged ? '' : undefined}>
      {phone && dragged && <div className="turns" style={{ top: Math.max(0, top - 62) }}>
        <Turn label="上個月" text="‹ 上個月" aimed={aim === '翻上個月'} dragging onTurn={() => turn(-1)} />
        <Turn label="下個月" text="下個月 ›" aimed={aim === '翻下個月'} dragging onTurn={() => turn(1)} />
      </div>}
      {missed && <Hint className="notice missed" role="status">沒有改到日期。請拖到月曆上的某一天，那一格亮起來再放開；也可以點一下，直接改日期。<button className="link" onClick={() => setMissed(false)}>知道了</button></Hint>}
      {phone && dragged && <div className="held card" ref={ghost} aria-hidden><strong>{rowTitle(table, dragged.row)}</strong><span className="hint">{aim?.startsWith('翻') ? `停著就會翻到${aim.slice(1)}（現在 ${month.getMonth() + 1} 月）` : !aim || aim === dragged.from ? '拖到別天再放開' : `放開就改到 ${heading(aim)}`}</span></div>}
      <div className="month" data-one={count === 1 || undefined}>
        {(phone || props.paper) && nav}
        {phone && !props.paper && tools && <p className="month-left">{tools}</p>}
        {!phone && !props.paper && <ViewTools><div className="chart-tools">{nav}{tools}<UndatedButton count={undated} open={listing} onToggle={setListing} {...drag} /></div></ViewTools>}
        {props.paper && legend}
        {Array.from({ length: count }, (_, i) => plusMonths(month, i)).map((m, i) => <Month key={`${by.name}/${dayKey(m)}`} {...props} {...drag} aim={aim} landed={landed} end={end} color={color} month={m} alone={count === 1} title={i > 0} opening={opening} onGo={(day) => { opening.current = false; setMonth(plusMonths(parseDay(day), 0)) }} />)}
        {!props.paper && editable}
      </div>
      <Undated {...props} {...drag} shut={!phone && !listing} onCount={setUndated} />
    </div>
  )
}

/** 換月的按鈕；拖著資料停在上面也會換月，才能改到別的月份。 */
function Turn({ label, text, aimed, dragging, onTurn }: { label: string; text: string; /** 手指拖到這裡。 */ aimed: boolean; dragging: boolean; onTurn: () => void }) {
  const [over, setOver] = useState(false)
  const active = (over || aimed) && dragging
  useEffect(() => {
    if (!active) return
    const timer = setInterval(onTurn, 800)
    return () => clearInterval(timer)
  }, [active])
  return (
    <button data-turn={`翻${label}`} aria-label={label} title={dragging ? `停在這裡會翻到${label}` : label} data-over={active} onClick={onTurn}
      onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>{text}</button>
  )
}

function Month({ month, end, color, alone, title, opening, onGo, dragged, onDrag, onDrop, onHold, aim, landed, ...props }: LayoutProps & DragProps & { /** 手指正停在哪一天。 */ aim: string | null; /** 剛用手指搬到哪一天。 */ landed: { day: string } | null; month: Date; end?: Field; color?: Field; /** 只看一個月時，前後幾天也列出來。 */ alone: boolean; title: boolean; opening: React.RefObject<boolean>; onGo: (day: string) => void }) {
  const { table, by, query, onAdd } = props
  const start = plusDays(month, -month.getDay())
  const weeks = Math.ceil((month.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7)
  const days = Array.from({ length: weeks * 7 }, (_, i) => plusDays(start, i))
  const [from, to] = [boundary(by, start), boundary(by, plusDays(start, weeks * 7))]
  // 筆數超過上限時，先依日期排序，少掉的才會集中在最後幾天。
  const { page, error } = useRows(table, sortedBy(query, { field: by.name, desc: false }),
    [{ field: by.name, op: 'gte', value: from }, { field: by.name, op: 'lt', value: to }], MAX)
  // 上個月開始、這個月還沒結束的。
  const earlier = useRows(table, sortedBy(query, { field: by.name, desc: false }),
    end ? [{ field: by.name, op: 'lt', value: from }, { field: end.name, op: 'gte', value: boundary(end, start) }] : null, MAX).page
  const [open, setOpen] = useState<string | null>(null)
  // 一次讀不完時，每天有幾筆另外算，後面的日子才不會看起來沒有事。
  const api = useApi()
  const capped = !!page && page.total > page.rows.length
  const { match, filters } = query.config
  const counting = capped ? JSON.stringify({ match, filters, within: [...query.within ?? [], { field: by.name, op: 'gte', value: from }, { field: by.name, op: 'lt', value: to }] }) : ''
  const [counts, setCounts] = useState<{ of: string; days: Map<string, number> } | null>(null)
  useEffect(() => {
    if (!counting) return
    const abort = new AbortController()
    api.chart(table.name, JSON.parse(counting), query.search, by.name, { every: 'day' }, abort.signal).then(
      ({ keys, cells }) => setCounts({ of: counting, days: new Map(cells.map((c) => [keys[c.key]!.key ?? '', c.count])) }), () => { /* 只是少了筆數，讀到的照樣列出來。 */ })
    return () => abort.abort()
  }, [api, table.name, counting, query.search, by.name, query.version])
  // 手機的格子很窄，「還有 135 筆」會蓋到隔壁那一天。
  const phone = usePhone()
  const loaded = new Map<string | null, number>()
  for (const row of page?.rows ?? []) { const day = rowDay(by, row); loaded.set(day, (loaded.get(day) ?? 0) + 1) }
  const missing = (day: string) => (capped && counts?.of === counting ? Math.max(0, (counts.days.get(day) ?? 0) - (loaded.get(day) ?? 0)) : 0)
  // 打開還沒讀完的那一天時，才把那一天的讀進來。
  const whole = useRows(table, query, open && missing(open) ? [{ field: by.name, op: 'gte', value: boundary(by, parseDay(open)) }, { field: by.name, op: 'lt', value: boundary(by, plusDays(parseDay(open), 1)) }] : null, MAX).page
  const have = new Set(page?.rows.map((r) => r.id))
  const extra = open && missing(open) ? (whole?.rows ?? []).filter((r) => rowDay(by, r) === open && !have.has(r.id)) : []
  // 剛搬來的不能藏在「還有幾筆」裡。
  useEffect(() => { if (landed) setOpen(landed.day) }, [landed])
  const [over, setOver] = useState<string | null>(null)
  const [fits, setFits] = useState(() => perDay(weeks, !!end))
  useEffect(() => {
    const measure = () => setFits(perDay(weeks, !!end))
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [weeks, !!end])
  useEffect(() => {
    if (!page?.total) return
    // 只有角落裡的下個月有資料時，也直接翻過去。
    const days = page.rows.map((r) => rowDay(by, r) ?? ''), next = days.at(-1)!
    if (opening.current && alone && !end && !capped && days.every((d) => d >= dayKey(plusMonths(month, 1)))) return onGo(next)
    opening.current = false
  }, [page])
  const byDay = new Map<string | null, Row[]>()
  // 跨日的每一週各排一次，同一條在每一天都在同一行。
  const bars = weeksOf(weeks), most = fits
  const first = dayKey(start)
  // 好幾個月排在一起時，只畫這個月的那幾天。
  const edge = alone ? [0, weeks * 7 - 1] as const : [month.getDay(), month.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() - 1] as const
  for (const row of [...earlier?.rows ?? [], ...page?.rows ?? []]) {
    const day = rowDay(by, row), until = end && rowDay(end, row)
    // 有選結束日時，一天的事也畫成一樣的長條。
    const last = until && day && until > day ? until : day
    if (!day || !last || !end) { byDay.set(day, [...byDay.get(day) ?? [], row]); continue }
    const [a, b] = [Math.max(edge[0], between(first, day)), Math.min(edge[1], between(first, last))]
    // 跨週的放在和上一週同一行，眼睛才接得起來；放不下、會被收進「還有幾筆」時才換行。
    let held = -1
    for (let w = Math.floor(a / 7); w <= Math.floor(b / 7); w++) {
      const [left, right] = [Math.max(a, w * 7), Math.min(b, w * 7 + 6)], levels = bars[w]!
      const clear = (l: Span[] | undefined) => !l || l.every((x) => x.right < left || x.left > right)
      const free = held >= 0 && held < most && clear(levels[held]) ? held : levels.findIndex(clear)
      const bar = { row, left, right, start: day, last }
      held = free < 0 ? levels.length : free
      while (levels.length <= held) levels.push([])
      levels[held]!.push(bar)
    }
  }
  const today = dayKey(new Date())
  const canAdd = table.can.insert && !by.readonly
  // 有結束日的先填同一天，只有一天的事就不必再填。
  const add = (day: string) => onAdd({ [by.name]: onDay(by, day), ...(end && end.kind === 'date' && !end.readonly && { [end.name]: day }) })
  const last = page?.rows.at(-1)

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {title && <h2>{month.getFullYear()} 年 {month.getMonth() + 1} 月</h2>}
      {alone && page?.total === 0 && (!end || earlier?.total === 0) && <Nearest {...props} opening={opening} from={from} to={to} onGo={onGo} />}
      {page && last && page.total > page.rows.length && (
        <p className="notice warn">這個月有 {page.total.toLocaleString()} 筆，{counts?.of === counting ? <>按每一天的「{phone ? '＋' : '還有幾筆'}」看全部。{end && '跨好幾天的可能沒有畫完，請先篩選。'}</> : <>先列出到 {slashed(rowDay(by, last)!)} 為止的前 {MAX} 筆。</>}</p>
      )}
      <div className="weekdays" aria-hidden>{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
      <ol className="days" data-dense={[...byDay.values()].some((r) => r.length > 2) || undefined}>
        {days.map((date, i) => {
          const day = dayKey(date)
          const outside = date.getMonth() !== month.getMonth()
          // 好幾個月排在一起時，前後幾天會重複，留空就好。
          if (outside && !alone) return <li key={day} data-outside aria-hidden />
          const rows = [...byDay.get(day) ?? [], ...(open === day ? extra : [])], unread = missing(day) - (open === day ? extra.length : 0)
          const lines = bars[Math.floor(i / 7)]!.map((l) => l.find((b) => b.left <= i && i <= b.right))
          const used = lines.findLastIndex((b) => b) + 1, all = open === day
          const long = lines.slice(0, all ? used : Math.min(used, most)), shown = all ? rows : rows.slice(0, Math.max(0, most - used))
          const total = rows.length + lines.filter((b) => b).length + unread, hidden = total - shown.length - long.filter((b) => b).length
          const more = `${total > hidden ? '還有' : '有'} ${hidden.toLocaleString()} 筆`
          return (
            <li key={day} data-day={day} aria-label={slashed(day)} aria-current={day === today ? 'date' : undefined}
              data-outside={outside} data-over={(over === day || aim === day && dragged?.from !== day) && dragged !== null}
              onClick={phone && canAdd ? (e) => { if (!(e.target as Element).closest('button')) add(day) } : undefined}
              onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(day) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}
              onDrop={(e) => { e.preventDefault(); setOver(null); onDrop(day); /* 剛搬來的不能藏在「還有幾筆」裡。 */ setOpen(day) }}>
              <div className="day">
                <span>{date.getDate() === 1 ? `${date.getMonth() + 1}/1` : date.getDate()}</span>
                {canAdd && (
                  <button className="icon" aria-label={`新增到 ${slashed(day)}`} title="新增到這一天" onClick={() => add(day)}>＋</button>
                )}
              </div>
              {long.map((b, n) => (b ? <Span key={b.row.id} {...props} color={color} bar={b} day={day} at={i} onDrag={onDrag} onHold={onHold} /> : <div key={`:${n}`} className="span-gap" />))}
              {shown.map((row) => <Entry key={row.id} {...props} color={color} row={row} onDrag={onDrag} onHold={onHold} />)}
              {(hidden > 0 || all && total > most) && (
                <>{open === day && unread > 0 && <span className="hint">{whole && extra.length ? `這一天只列得出前 ${MAX} 筆` : '讀取中…'}</span>}<button className="link" aria-label={phone && open !== day ? more : undefined} onClick={() => setOpen(open === day ? null : day)}>{open === day ? '收合' : phone ? `＋${hidden.toLocaleString()}` : more}</button></>
              )}
            </li>
          )
        })}
      </ol>
    </>
  )
}

export const sortedBy = (query: LayoutProps['query'], sort: Sort) =>
  ({ ...query, config: { ...query.config, sorts: [sort, ...query.config.sorts.filter((s) => s.field !== sort.field)] } })

/** 這個月是空的時候，帶使用者到最近有資料的日子，才不會以為資料不見了。 */
function Nearest({ table, by, query, opening, from, to, onGo }: LayoutProps & { opening: React.RefObject<boolean>; from: string; to: string; onGo: (day: string) => void }) {
  const before = useRows(table, sortedBy(query, { field: by.name, desc: true }), [{ field: by.name, op: 'lt', value: from }], 1).page
  const after = useRows(table, sortedBy(query, { field: by.name, desc: false }), [{ field: by.name, op: 'gte', value: to }], 1).page
  const nearest = after?.rows[0] ?? before?.rows[0]
  useEffect(() => {
    const day = before && after && opening.current && nearest && rowDay(by, nearest)
    if (day && /^\d{4}-\d\d-\d\d$/.test(day)) onGo(day)
  }, [before, after])
  if (!before || !after) return null
  const link = (row: Row | undefined, text: string) => {
    const day = row && rowDay(by, row)
    return day && /^\d{4}-\d\d-\d\d$/.test(day) && <button className="link" onClick={() => onGo(day)}>{text} {slashed(day)}</button>
  }
  return (
    <Hint className="notice nearest">
      這個月沒有資料。{link(before.rows[0], '看前一筆')}{link(after.rows[0], '看下一筆')}
    </Hint>
  )
}

const colorOf = (f: Field | undefined, row: Row) => { const hue = f && row.values[f.name] ? Number(optionHue(f, String(row.values[f.name]))) : NaN; return Number.isNaN(hue) ? undefined : hue }

function Entry({ bare, table, color, by, fields, row, onOpen, onDrag, onHold }: LayoutProps & Pick<DragProps, 'onDrag' | 'onHold'> & { color?: Field; row: Row; /** 只寫名稱，一行一筆。 */ bare?: boolean }) {
  const title = rowTitle(table, row, by.name)
  const more = fields.filter((f) => f.name !== titleField(table) && !['checkbox', 'image'].includes(f.kind) && display(f, row))
  const at = new Date(String(row.values[by.name] ?? ''))
  const time = by.kind === 'datetime' && !Number.isNaN(at.getTime()) ? [`${pad(at.getHours())}:${pad(at.getMinutes())}`] : []
  const line = [...time, ...more.slice(0, 2).map((f) => display(f, row))].join('・')
  return (
    <button className={bare ? 'entry' : 'card entry'} {...tint(cardColor(usePaint(table)(row)) ?? colorOf(color, row))} draggable={onDrag !== null && !onHold} title={[title, ...more.map((f) => `${f.name}：${display(f, row)}`)].join('\n')}
      onClick={() => onOpen(row)} onTouchStart={onHold ? (e) => onHold(e, { row, from: rowDay(by, row) }) : undefined} onContextMenu={onHold ? (e) => e.preventDefault() : undefined} onDragEnd={() => onDrag?.(null)}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', title); e.dataTransfer.effectAllowed = 'move'; onDrag!({ row, from: rowDay(by, row) }) }}>
      <strong className="ellipsis">{title}</strong>
      {line && !bare && <span className="ellipsis hint">{line}</span>}
    </button>
  )
}

interface Span { row: Row; /** 這一週裡從第幾格到第幾格。 */ left: number; right: number; start: string; last: string }
const weeksOf = (n: number): Span[][][] => Array.from({ length: n }, () => [])

/** 跨日的事，每一天各畫一段，接起來是一條。 */
function Span({ table, by, fields, color, bar, day, at, onOpen, onDrag, onHold }: LayoutProps & Pick<DragProps, 'onDrag' | 'onHold'> & { color?: Field; bar: Span; day: string; at: number }) {
  const { row, start, last } = bar, title = rowTitle(table, row, by.name), span = last === start ? slashed(start) : `${slashed(start)} 到 ${slashed(last)}`
  // 手機一格大約寫得下四個半字。寫不下兩樣時，顏色已經說了是誰，就只寫是什麼事。
  const phone = usePhone(), narrow = (text: string) => phone && text.length > (bar.right - bar.left + 1) * 4.5
  // 只看得到設備，看不出是誰借的，就得一條一條點開。
  const more = fields.filter((f) => f.name !== table.labelField && f !== by && !['date', 'datetime', 'checkbox', 'image'].includes(f.kind) && display(f, row))
  return (
    <button className="span" data-more={start < day && at === bar.left || undefined} {...tint(cardColor(usePaint(table)(row)) ?? colorOf(color, row))} data-first={day === start || undefined} data-last={day === last || undefined} draggable={onDrag !== null && !onHold}
      tabIndex={at === bar.left ? 0 : -1} aria-label={at === bar.left ? `${title}，${span}` : undefined} aria-hidden={at !== bar.left || undefined} title={[title, span, ...more.map((f) => `${f.name}：${display(f, row)}`)].join('\n')}
      onClick={() => onOpen(row)} onTouchStart={onHold ? (e) => onHold(e, { row, from: day }) : undefined} onContextMenu={onHold ? (e) => e.preventDefault() : undefined} onDragEnd={() => onDrag?.(null)}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', title); e.dataTransfer.effectAllowed = 'move'; onDrag!({ row, from: day }) }}>
      {at === bar.left && <span className="ellipsis" style={{ width: `${(bar.right - bar.left + 1) * 100}%` }}>{more[0] && !(more[0] === color && narrow(`${title}・${display(more[0], row)}`)) && start === day ? `${title}・${display(more[0], row)}` : start < day ? `↳ ${title}` : title}</span>}
    </button>
  )
}

/** 電腦上「還沒有日期」平常收著，圖才是主角；打開過的人之後都打開。 */
const LISTING = 'tabloom:undated-open'
export function useListing() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(LISTING) !== null } catch { return false } })
  return [open, (on: boolean) => { setOpen(on); try { if (on) localStorage.setItem(LISTING, '1'); else localStorage.removeItem(LISTING) } catch { /* 存不了就只算這一次。 */ } }] as const
}

/** 收著時的入口；拖著一件事停在上面放開，日期就清空。 */
export function UndatedButton({ count, open, onToggle, dragged, onDrop }: Pick<DragProps, 'dragged' | 'onDrop'> & { count: number; open: boolean; onToggle: (on: boolean) => void }) {
  const [over, setOver] = useState(false)
  if (count <= 0 && !dragged) return null
  return <button className="undated-open" aria-expanded={open} data-over={over && dragged !== null || undefined} onClick={() => onToggle(!open)}
    onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); onDrop(null) }}>還沒有日期 {count > 0 && count.toLocaleString()} {open ? '▾' : '▸'}</button>
}

/** 還沒填日期的資料，拖到月曆上就排好了。 */
export function Undated({ dragged, onDrag, onDrop, onHold, onCount, shut, skip = [], ...props }: LayoutProps & DragProps & { onCount?: (n: number) => void; /** 收起來，只數有幾筆。 */ shut?: boolean; /** 不必填日期的，例如照小項算的大項。 */ skip?: string[] }) {
  const { table, by, query } = props
  const [limit, setLimit] = useState(STEP)
  const [over, setOver] = useState(false)
  const { page, error } = useRows(table, query, [{ field: by.name, op: 'empty' }], limit)
  const left = (page?.total ?? 0) - skip.length
  useEffect(() => { if (page) onCount?.(left) }, [page, left])
  if (error) return <p className="error" role="alert">{error}</p>
  if (!page || left <= 0 || shut) return null
  const accepts = dragged !== null && !by.required
  return (
    <section className="undated" aria-label="還沒有日期" data-over={over && accepts}
      onDragOver={(e) => { if (accepts) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (accepts) onDrop(null) }}>
      <h2>還沒有日期 <span className="hint">{left.toLocaleString()}</span></h2>
      {onDrag && <Hint>{onHold ? '按住再拖到' : '拖到'}某一天，就填好「{by.name}」。</Hint>}
      {page.rows.filter((r) => !skip.includes(r.id!)).map((row) => <Entry bare key={row.id} {...props} row={row} onDrag={onDrag} onHold={onHold} />)}
      {page.total > page.rows.length && <button className="link" onClick={() => setLimit(limit + STEP)}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
    </section>
  )
}
