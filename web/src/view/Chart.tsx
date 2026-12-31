import { enter } from '../ui/focus.ts'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canChartTotal, canGroup, type CellValue, type ChartConfig, type ChartData, type ChartKey, type ChartPick, type ChartShape, type Condition, type Every, type Field, type Filter, halvesOf, periodRange, type RollupOp, type Table, type Row } from '../../../shared/types.ts'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { dateText, groupDigits, numberText } from '../../../shared/row/look.ts'
import { everyKey } from '../../../shared/view/wide.ts'
import { useApi } from '../api.ts'
import { display, groupText, noStars, optionHue, rowTitle, toLocalInput, totalLabel } from '../ui/format.ts'
import { Again, useRows, type LayoutProps } from './layout.ts'
import { happened, PLANNED } from '../ui/names.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { canEditHere, EditHere, EditRows } from './EditRows.tsx'
import { saveRows, saveSheet } from '../ui/files.ts'
import { useOrigin } from './origin.ts'
import { isPart } from '../../../shared/access/seen.ts'
import { holdDrag } from '../ui/hold.ts'
import { track } from '../ui/track.ts'
import { copyToClipboard, Hint, MenuItem, Popover, ViewTools } from '../ui/ui.tsx'
import { Editable } from './Editable.tsx'
import { ValueInput } from '../row/ValueInput.tsx'
import { usePhone } from '../ui/phone.ts'
import { dayKey, parseDay, plusDays } from './Calendar.tsx'

const SHAPES: [ChartShape, string][] = [['bar', '橫條'], ['column', '直條'], ['line', '折線'], ['pie', '圓餅'], ['table', '對照表']]
const EVERY: [Every, string][] = [['day', '每天'], ['week', '每週'], ['month', '每月'], ['quarter', '每季'], ['year', '每年']]
/** 一次先畫幾條；再多要捲很久才看得完。 */
const FIRST = 20
/** 顏色分得清楚的上限，其他的合成「其他」。 */
const MAX_SERIES = 7
const MAX_SLICES = 6
/** 交叉表一次最多幾欄。 */
const MAX_COLUMNS = 24
const STEP = 50

const isDated = (f: Field) => f.kind === 'date' || f.kind === 'datetime'
export const defaultChart = (by: Field): ChartConfig => (isDated(by) ? { shape: 'column', every: 'month' } : { shape: 'bar' })

const add = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0)

interface Series { name: string; hue: number | undefined; /** 並排比較的是不同欄位時，各自的寫法。 */ text?: (n: number | null) => string; /** 合成的「其他」沒有對應的條件。 */ key?: string | null }
interface Slot { name: string; key: string | null; /** 每一段的數字，null 是沒有資料。 */ values: (number | null)[]; total: number | null; counts: number; /** 並排比時，這一格算的是每個數字都有填的那幾筆，可以直接比。 */ even?: boolean; /** 這一格還有幾筆沒填齊，沒有算進去。 */ missing?: number; /** 兩邊都有數字卻不是同一筆的，不能比，畫淡一點。 */ pale?: boolean; /** 每一段底下有幾筆；只有一筆的才能直接拖。 */ n: number[] }

const niceStep = (rough: number) => {
  const power = 10 ** Math.floor(Math.log10(rough))
  return ([1, 2, 2.5, 5, 10].find((n) => n * power >= rough) ?? 10) * power
}
const compact = new Intl.NumberFormat('zh-TW', { notation: 'compact', maximumFractionDigits: 1 })
const tick = (n: number) => (Math.abs(n) < 10_000 ? groupDigits(String(Number(n.toFixed(6)))) : compact.format(n))
/** 大約的寬度：中文字是英數字的兩倍。 */
const widthOf = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 13 : 7.4), 0)
const cut = (s: string, width: number) => {
  if (widthOf(s) <= width) return s
  let text = ''
  for (const c of s) { if (widthOf(text + c) > width - 13) break; text += c }
  return `${text}…`
}

export function everyText(key: string, every: Every, by: Field) {
  if (every === 'year') return by.look?.style === 'roc' ? `民國 ${Number(key.slice(0, 4)) - 1911} 年` : `${key.slice(0, 4)} 年`
  const day = dateText(key, by.look?.style === 'roc' ? by.look : undefined)
  // 一月、四月、七月、十月開始的那一季。
  if (every === 'quarter') return `${day.split('/')[0]} 第 ${Math.ceil(Number(key.slice(5, 7)) / 3)} 季`
  return every === 'month' ? day.replace(/\/\d\d$/, '') : every === 'week' ? `${day} 起` : day
}

/** 把伺服器給的結果整理成要畫的樣子。 */
function arrange(data: ChartData, by: Field, split: Field | undefined, { shape, total, every = 'day' }: ChartConfig): { series: Series[]; slots: Slot[] } {
  const most = shape === 'table' ? MAX_COLUMNS : MAX_SERIES, adds = !total || total.op === 'sum'
  const amount = (c: ChartData['cells'][number]) => (total ? (c.value === null ? null : Number(c.value)) : c.count)
  const sums = data.splits.map((_, i) => data.cells.filter((c) => c.split === i).reduce((n, c) => n + Math.abs(amount(c) ?? 0), 0))
  const kept = data.splits.map((_, i) => i).toSorted((a, b) => sums[b]! - sums[a]!).slice(0, data.splits.length > most + 1 ? most : undefined).toSorted((a, b) => a - b)
  const nameOf = (f: Field, { key, label }: ChartKey) => (isDated(f) && key !== null ? everyText(key, every, by) : groupText(f, key, label))
  const series: Series[] = !split ? [{ name: '', hue: undefined }] : kept.map((i, n) => ({ name: nameOf(split, data.splits[i]!), key: data.splits[i]!.key, hue: hueOf(split, data.splits[i]!.key, n) }))
  // 顏色重複時就分不出來，改成依序上色。
  if (new Set(series.map((s) => s.hue)).size < series.length) series.forEach((s, i) => { if (s.key !== null) s.hue = i })
  // 平均不能再加起來，所以不合成「其他」。
  const others = split && adds && kept.length < data.splits.length
  if (others) series.push({ name: '其他', hue: undefined })
  const place = new Map(kept.map((i, n) => [i, n]))
  const empty = adds ? 0 : null
  const slot = (k: ChartKey): Slot => ({ name: nameOf(by, k), key: k.key, values: series.map(() => empty), total: empty, counts: 0, n: series.map(() => 0) })
  const slots = data.keys.map(slot)
  for (const c of data.cells) {
    const s = slots[c.key]!, at = place.get(c.split) ?? (others ? series.length - 1 : undefined), v = amount(c)
    s.counts += c.count
    if (v === null || at === undefined) continue
    s.values[at] = (s.values[at] ?? 0) + v
    s.n[at]! += c.count
    s.total = (s.total ?? 0) + v
  }
  const dates = slots.filter((s) => s.key !== null)
  if (!isDated(by) || dates.length < 2 || data.groups > data.keys.length) return { series, slots }
  const all = everyKey(dates[0]!.key!, dates.at(-1)!.key!, every)
  return { series, slots: all.length ? [...all.map((key) => dates.find((s) => s.key === key) ?? slot({ key, label: null })), ...slots.filter((s) => s.key === null)] : slots }
}

/** 把每月一格的結果折成 1 到 12 月，今年和去年並排；資料範圍以外的月份留空，不當成 0。 */
function foldYears(slots: Slot[], by: Field): { series: Series[]; slots: Slot[]; same: { now: number; old: number; months: string; /** 這個月還沒過完，比起來會偏少。 */ early: string } | null } {
  const dated = slots.filter((s) => s.key !== null), has = (y: string) => dated.some((s) => s.key!.startsWith(y))
  const now = String(new Date().getFullYear()), year = has(now) ? now : dated.at(-1)?.key!.slice(0, 4) ?? now, last = String(Number(year) - 1)
  const at = (y: string, m: string) => dated.find((s) => s.key!.startsWith(`${y}-${m}`))
  const rows = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m): Slot => {
    const [old, cur] = [at(last, m), at(year, m)]
    return { name: `${Number(m)} 月`, key: m, values: [old?.total ?? null, cur?.total ?? null], total: cur?.total ?? null, counts: (old?.counts ?? 0) + (cur?.counts ?? 0), n: [old?.counts ?? 0, cur?.counts ?? 0] }
  })
  // 今年還沒過完，只拿兩年都有的月份來比。
  const both = rows.filter((r) => r.values[0] !== null && r.values[1] !== null), sum = (i: number) => add(both.map((r) => r.values[i]!))
  const today = new Date(), month = both.at(-1)?.name, early = year === now && month === `${today.getMonth() + 1} 月` && new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getDate() !== 1 ? `${month}還沒過完，前一年算的是整個月。` : ''
  return {
    series: [{ name: everyText(`${last}-01-01`, 'year', by), key: last, hue: -1 }, { name: everyText(`${year}-01-01`, 'year', by), key: year, hue: 2 }], slots: rows,
    same: both.length ? { old: sum(0), now: sum(1), months: both.length === 1 ? both[0]!.name : `${both[0]!.key!.replace(/^0/, '')} 到 ${both.at(-1)!.name}`, early } : null,
  }
}
const hueOf = (f: Field, key: string | null, n: number) => (key === null ? undefined : f.options && f.kind !== 'person' && optionHue(f, key) !== 'none' ? Number(optionHue(f, key)) : n)

/** 剛建好的計畫，打開時直接可以拖。 */
let drawing_ = ''
export const drawNext = (view: string) => { drawing_ = view }

/** 圖改成別的間隔後，名稱還寫著原本的（例如每季一格卻叫「每月支出」），就給一個對的名稱。 */
export function betterName(name: string, chart: ChartConfig | undefined) {
  const word = EVERY.find(([k]) => k === chart?.every)?.[1], old = /每(?:天|日|週|月|季|年)/.exec(name)?.[0]
  return word && old && word !== old && !(old === '每日' && word === '每天') ? name.replace(old, word) : null
}

/** 只畫哪段時間：直接在圖的設定裡挑，不必去「篩選」找。存在同一份篩選條件裡，兩邊看到的一樣。 */
export function Between({ day, condition: { match, filters }, onChange }: { day?: Field; condition: Condition; onChange: (filters: Filter[]) => void }) {
  const mine = filters.filter((f) => f.field === day?.name), rest = filters.filter((f) => f.field !== day?.name)
  const [open, setOpen] = useState(false)
  const during = mine.length === 1 && mine[0]!.op === 'during' ? String(mine[0]!.value) : ''
  const at = (op: 'gte' | 'lte') => mine.find((f) => f.op === op && f.than === undefined)
  const range = mine.length > 0 && mine.every((f) => f === at('gte') || f === at('lte'))
  // 條件是「任一」或比較特別的，留給「篩選」改，免得改壞。
  if (!day || match === 'any' && rest.length > 0 || mine.length > 0 && !during && !range) return null
  const own = day.kind === 'date', set = (next: Filter[]) => onChange([...rest, ...next])
  const end = (op: 'gte' | 'lte', value: CellValue) => set((['gte', 'lte'] as const).flatMap((o) => { const v = o === op ? value : at(o)?.value; return v ? [{ field: day.name, op: o, value: String(v) }] : [] }))
  // 主管最常要的是「今年到現在，但不要沒過完的那一段」；選了就填好兩個日期。
  const today = dayKey(new Date()), year = today.slice(0, 4)
  const upTo = !own ? [] : ['上一季', '上個月'].flatMap((last) => {
    const to = dayKey(plusDays(parseDay(periodRange(last, today)!.to), -1)), month = Number(to.slice(5, 7))
    return to.startsWith(year) ? [{ text: `${year} 年 1 月到 ${month} 月底`, from: `${year}-01-01`, to }] : []
  }).filter((u, i, all) => all.findIndex((o) => o.to === u.to) === i)
  // 下半年還沒到就不列，選了也是空的。
  const halves = halvesOf(today).slice(0, today.slice(5, 7) > '06' ? 2 : 1)
  // 剛好是上面列的，就寫那一個，不必再列出兩個日期。
  const usual = open ? undefined : upTo.find((u) => at('gte')?.value === u.from && at('lte')?.value === u.to), custom = !usual && (range || open)
  return <>
    <label className="plain-label" data-set={mine.length > 0 || undefined} title={`依「${day.name}」；從和到可以只填一邊`}>畫哪段時間
      <select value={during || usual?.text || (custom ? 'own' : '')} onChange={(e) => { const v = e.target.value, ready = upTo.find((u) => u.text === v); setOpen(v === 'own'); if (v === 'own') { if (during) set([]); return } set(ready ? [{ field: day.name, op: 'gte', value: ready.from }, { field: day.name, op: 'lte', value: ready.to }] : v ? [{ field: day.name, op: 'during', value: v }] : []) }}>
        <option value="">全部時間</option>
        {own && <optgroup label="固定的日期">{upTo.map((u) => <option key={u.text}>{u.text}</option>)}{halves.map((p) => <option key={p}>{p}</option>)}<option value="own">自己選日期</option></optgroup>}
        {!own && range && <option value="own">篩選裡設定的</option>}
        <optgroup label="跟著今天走">{[...new Set(['今年', '去年', '這一季', '上一季', '這個月', '上個月', ...(during && !halves.includes(during) ? [during] : [])])].map((p) => <option key={p}>{p}</option>)}</optgroup>
      </select>
    </label>
    {custom && own && <span className="between" data-set={range || undefined} role="group" aria-label="自己選日期">
      <label>從<ValueInput label="從哪一天" field={day} value={at('gte')?.value ?? null} onChange={(v) => end('gte', v)} /></label>
      <label>到<ValueInput label="到哪一天" field={day} value={at('lte')?.value ?? null} onChange={(v) => end('lte', v)} /></label>
    </span>}
  </>
}

/** 依一個欄位分類，畫出每一類有幾筆或合計多少。按一下圖上的某一塊，就列出那些資料。 */
/** onSmall 有值時是「報告」裡的一格：只畫圖，按下去就打開原本的那張圖。 */
export function Chart(props: LayoutProps & { /** 報告正在改資料。 */ editing?: boolean; onSmall?: () => void; /** 報告裡的圖要不要列出數字。 */ smallNumbers?: boolean }) {
  const { table, by, query, onConfig, onOpen, onEdit } = props
  const canEdit = !!onEdit && canEditHere(table)
  const [on, setEditing] = useState(() => drawing_ !== '' && drawing_ === props.name)
  useEffect(() => { drawing_ = '' }, [])
  const editing = canEdit && (props.onSmall ? !!props.editing : on && !props.paper)
  const api = useApi()
  const origin = useOrigin()
  const saved = query.config.chart ?? defaultChart(by)
  const split = table.fields.find((f) => f.name === saved.split && f !== by && canGroup(f.kind))
  const dated = isDated(by)
  const every = saved.every ?? 'month'
  // 平均、最小與最大不能一段一段疊起來。
  const stackable = !saved.total || saved.total.op === 'sum'
  /** 和「算什麼」並排比的其他數字；圓餅只能畫一種。 */
  const others = !saved.total || saved.shape === 'pie' ? [] : (saved.also ?? []).flatMap((n) => table.fields.find((f) => f.name === n && n !== saved.total!.field && canChartTotal(f)) ?? [])
  const versus = others.length > 0
  const chart: ChartConfig = { shape: saved.shape, total: saved.total, ...(split && !versus && (stackable && saved.shape !== 'pie' || saved.shape === 'table') && { split: split.name }), ...(dated && { every }) }
  // 分段和去年比一次只能看一種，否則一格會有太多條。
  const canYears = dated && every === 'month' && !chart.split && !versus && (saved.shape === 'column' || saved.shape === 'line')
  /** 交叉表橫的可以列什麼，類別少的排前面。 */
  const crossable = table.fields.filter((f) => f !== by && ['select', 'person', 'link', 'checkbox'].includes(f.kind))
  const set = (patch: Partial<ChartConfig>) => onConfig({ chart: { ...saved, ...patch } })
  const [taking, setTaking] = useState(false)
  const [data, setData] = useState<{ key: string; by: Field; data: ChartData; more: ChartData[]; /** 只算每個數字都有填的那幾筆。 */ even: ChartData[] } | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  // 分段的圖看不出每一段多少，直接把數字列在下面。
  const [wantNumbers, setNumbers] = useState<boolean | null>(null)
  const again = useContext(Again)
  /** 手機上設定先收起來，圖才看得到。 */
  const phone = usePhone(), [tuning, setTuning] = useState(false)
  const [picked, setPicked] = useState<{ name: string; picks: ChartPick[]; /** 圖上只算了填齊的，列出來的也一樣。 */ even?: boolean } | null>(null)
  const { match, filters } = query.config
  const { shape: _, flip: __, ...asked } = chart
  const key = JSON.stringify({ condition: { match, filters, within: query.within }, search: query.search, by: by.name, chart: asked, also: others.map((f) => f.name), whole: !!saved.whole })
  useEffect(() => {
    const abort = new AbortController()
    const q = JSON.parse(key)
    const totals: ChartConfig['total'][] = [q.chart.total, ...q.also.map((field: string) => ({ ...q.chart.total, field }))]
    const ask = (condition: object) => Promise.all(totals.map((total) => api.chart(table.name, { ...q.condition, ...condition }, q.search, q.by, { ...q.chart, total }, abort.signal)))
    Promise.all([ask({}), q.also.length && !q.whole ? ask({ within: [...q.condition.within ?? [], ...filledIn(totals.map((t) => t!.field))] }) : []]).then(
      ([[d, ...more], even]) => { setData({ key, by, data: d!, more, even }); setError('') },
      (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table, key, query.version, again])
  // 換了分類方式，原本選的那一塊就不在了。
  useEffect(() => { setPicked(null); setAll(false) }, [by.name, chart.split, every, editing])

  // 資料還沒回來之前，不要用新的設定畫舊的資料。
  const current = data?.key === key ? data.data : null
  const single_ = current ? arrange(current, by, chart.split ? split : undefined, chart) : { series: [], slots: [] }
  const measured = saved.total && table.fields.find((f) => f.name === saved.total!.field)
  const saying = (f: Field | undefined) => (n: number | null) => (n === null ? '－' : f ? numberText(String(Number(n.toFixed(6))), noStars(f.look)) : `${groupDigits(String(n))} 筆`)
  const plain = current && versus ? sideBySide([measured!, ...others].map((f) => ({ name: f.name, text: saying(f) })), [[current, ...data!.more], data!.even].map((list) => list.map((d, i) => ({ data: d, slots: arrange(d, by, undefined, { ...chart, total: { ...saved.total!, field: [measured!, ...others][i]!.name } }).slots })))) : single_
  // 報告裡的圖還沒有前一年的資料時，照平常的樣子畫；明年有了就會自己並排。
  const wantYears = canYears && !!saved.years, years = wantYears && !(props.onSmall && current && !foldYears(plain.slots, by).same)
  // 交叉表本身就是數字。
  const numbers = chart.shape !== 'table' && (props.paper || (wantNumbers ?? (!!chart.split || years || versus)))

  const text = saying(measured || undefined)
  /** 有幾筆還沒填齊，沒有拿來比；全部都沒填齊時照原樣畫。 */
  const left = versus && current && data!.even[0]?.total ? current.total - data!.even[0].total : 0
  const gap = ([a, b]: (number | null)[]) => (a == null || b == null ? '－' : `${b > a ? '+' : ''}${text(Number((b - a).toFixed(6)))}`)
  const cross = chart.shape === 'table'
  const title = `${dated ? EVERY.find(([k]) => k === every)![1] : `每個「${by.name}」`}${cross && chart.split ? `、每個「${chart.split}」` : ''}${measured ? `的${[measured, ...others].map((f) => `「${f.name}」`).join('和')}${totalLabel(saved.total!.op, 'number')}` : '有幾筆'}${chart.split ? (cross ? '' : `，依「${chart.split}」分段`) : years ? '，和去年同月比' : ''}`
  /** 不是全部的資料算出來的，圖旁邊、下載的圖片都要說。 */
  const parts = [measured, ...others].filter((f) => f && isPart(table, f, props.tables))
  const partial = !current ? '' : table.limit ? `只算你看得到的 ${current.total.toLocaleString()} 筆` : parts.length ? `${parts.map((f) => `「${f!.name}」`).join('、')}只算你看得到的資料` : ''
  const lost = props.less && !measured
  const about = (partial || lost) && <p className="hint partial">{[partial, lost && '原本算的欄位你看不到，這裡改算有幾筆'].filter(Boolean).join('。')}。</p>
  const folded = years && current ? foldYears(plain.slots, by) : null
  /** 和去年比時只畫兩年，其他年份有幾筆要說一聲。 */
  const elsewhere = folded ? plain.slots.filter((s) => s.key !== null && !folded.series.some((y) => s.key!.startsWith(y.key!))) : []
  const { series, slots } = folded ?? plain
  // 交出去的圖要看得出是哪段時間；不是依日期畫的，看資料裡最早與最晚的一天。
  const when = dated || match === 'any' ? undefined : happened(table.fields)
  const [period, setPeriod] = useState<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!when) return
    const abort = new AbortController(), q = JSON.parse(key)
    const edge = (desc: boolean) => api.query(table.name, { match, filters: [...q.condition.filters, { field: when.name, op: 'notEmpty' }, ...(left ? filledIn([measured!, ...others].map((f) => f.name)) : [])], sorts: [{ field: when.name, desc }], search: q.search, offset: 0, limit: 1 }, abort.signal).then(({ rows: [r] }) => r?.values[when.name])
    Promise.all([edge(false), edge(true)]).then(([a, b]) => setPeriod(typeof a === 'string' && typeof b === 'string' ? { key, text: `（${[a, b].map((d) => dateText(when.kind === 'date' ? d : toLocalInput(d).slice(0, 10))).join(' 到 ')}）` } : null), () => {})
    return () => abort.abort()
  }, [api, table, key, query.version, left > 0, again])
  const spans = dated && !years ? slots.filter((s) => s.key !== null) : []
  const range = spans.length > 1 ? `（${spans[0]!.name} 到 ${spans.at(-1)!.name}）` : period?.key === key ? period.text : ''
  // 依時間排的留最近的，其他的留前面的。
  const most = props.onSmall ? 12 : FIRST
  const shown = all || chart.shape !== 'bar' ? slots : dated ? slots.slice(-most) : slots.slice(0, most)
  const aim = (slot: Slot, s?: Series): { name: string; picks: ChartPick[] } => {
    if (years) {
      const year = s ?? series[1]!
      return { name: `${year.name} ${slot.name}`, picks: [{ field: by.name, every, key: `${year.key}-${slot.key}-01` }] }
    }
    return { name: [slot.name, s?.name].filter(Boolean).join('、'), picks: [{ field: by.name, ...(dated && { every }), key: slot.key }, ...(s ? [{ field: chart.split!, key: s.key! }] : [])] }
  }
  const pick = (slot: Slot, s?: Series) => {
    if (props.onSmall && !editing) return props.onSmall()
    if (s && s.key === undefined && !versus) return
    setPicked({ ...aim(slot, versus ? undefined : s), even: left > 0 && !!slot.even })
  }
  // 每一格最多一筆的（例如每月計畫），空的月份拖出來就是新增；一筆一筆累積的表不能這樣加。
  const single = !!measured && dated && by.kind === 'date' && !years && slots.some((s) => s.counts) && slots.every((s) => s.n.every((n) => n <= 1)) && table.can.insert && !filters.length && !query.within?.length
  /** 並排比的時候，每一條改的是自己那個欄位。 */
  const target = (i: number) => (versus ? [measured!, ...others][i]! : measured!)
  const pull: Pull | undefined = !editing || !measured || measured.readonly || cross || chart.shape === 'pie' ? undefined : {
    can: (slot, i) => (series.length === 1 || versus && !target(i).readonly || series[i]!.key !== undefined) && (slot.n[i] === 1 || single && slot.n[i] === 0 && slot.key !== null),
    end: async (slot, i, value) => {
      const s = series.length > 1 && !versus ? series[i] : undefined, { name, picks } = aim(slot, s), field = target(i)
      const said = `已把「${name}」的「${field.name}」改成 ${saying(field)(value)}`
      const page = await api.query(table.name, { match, filters, sorts: [], search: query.search, within: query.within, picks, offset: 0, limit: 2 }).catch(() => null)
      // 拖的時候看到的數字和現在的不同，就是同事剛改過。
      const now = page?.rows[0]?.values[field.name] ?? null, shown = slot.values[i] ?? null, same = now === null || shown === null ? now === shown : Number(now) === shown
      if (page?.total === 1) await onEdit!(table, { update: [{ id: page.rows[0]!.id!, values: { [field.name]: value }, expect: { [field.name]: same ? now : shown } }] }, said)
      else if (page?.total === 0 && single) await onEdit!(table, { insert: { [by.name]: slot.key, [field.name]: value, ...(s && { [chart.split!]: s.key! }) } }, `${said}，表格裡也多了這一筆`)
      else pick(slot, s)
    },
  }
  // 只比有填齊的那幾格；還沒有實際的月份一起算，會以為省了很多。
  // 兩邊都有數字還不夠：可能總務只填了預算、資訊只填了實際，那是不同筆，不能比。
  const evenTotal = data?.even[0]?.total ?? 0
  const full = versus && !saved.whole ? slots.filter((s) => s.even) : [], partly = full.length > 0 && slots.some((s) => !s.even && s.values.some((v) => v !== null))
  /** 每個數字都有，卻來自不同筆的那幾格。 */
  const loose = (s: Slot) => full.length > 0 && !s.even && s.values.every((v) => v !== null), mixed = slots.filter(loose), short = full.filter((s) => s.missing)
  const lacking = (s: Slot) => (loose(s) ? '（還沒填齊）' : full.length && s.missing ? `（還有 ${s.missing} 筆沒填）` : '')
  const partlyText = `${full.length > 1 && dated && slots.indexOf(full.at(-1)!) - slots.indexOf(full[0]!) === full.length - 1 ? `${full[0]!.name} 到 ${full.at(-1)!.name}` : full.length === 1 ? full[0]!.name : `${full.length} 組`}`
  /** 下載畫出來的數字；和「下載 Excel 檔」的每一筆資料不同。 */
  const download = () => {
    const raw = (v: number | null) => (v === null ? '' : String(Number(v.toFixed(6)))), whole = stackable && !years && !versus, parts = series.length > 1 || cross && !!chart.split
    const head = [by.name, ...(parts ? series.map((s) => s.name) : []), years ? '多或少' : whole || !parts ? (parts ? '合計' : measured ? `${measured.name}（${totalLabel(saved.total!.op, 'number')}）` : '筆數') : null].filter((c) => c !== null)
    const line = (name: string, values: (number | null)[], total: number | null) => [name, ...(parts ? values.map(raw) : []), ...(years ? [values[0] === null || values[1] === null ? '' : raw(values[1]! - values[0]!)] : whole || !parts ? [raw(total)] : [])]
    const rows = [head, ...slots.map((s) => line(`${s.name}${lacking(s)}`, s.values, s.total)), ...(whole ? [line('合計', series.map((_, i) => add(slots.map((s) => s.values[i]!))), add(slots.map((s) => s.total)))] : [])]
    const table_ = saved.flip && cross ? head.map((_, i) => rows.map((r) => r[i]!)) : rows
    if (saved.flip && cross) table_[0]![0] = chart.split!
    void origin(table, { view: { name: props.name }, condition: { match, filters }, search: query.search, what: title }).then((from) => saveSheet(`${table.name} - ${props.name}`, table_[0]!.map((_, i) => (i ? 'number' as const : 'text' as const)), table_, from))
  }
  const plot = { series, slots: shown.map((s) => ({ ...s, pale: loose(s), missing: full.length ? s.missing : 0 })), text, onPick: pick, picked: years ? picked?.picks[0]?.key?.slice(5, 7) : picked?.picks[0]?.key, side: years || versus, hasPick: !!picked, pull, stamp: current }
  // 沒有按日期篩選時寫明是全部時間；報告裡的同一張圖可能只算今年，數字會不同。
  const days = table.fields.filter((f) => isDated(f)), whenever = !dated && days.length > 0 && !filters.some((f) => days.some((d) => d.name === f.field))
  const box = useRef<HTMLDivElement>(null)

  const drawing = current && (cross ? <Cross {...plot} by={by.name} split={chart.split} flip={saved.flip && !versus} adds={stackable} apart={versus} only={full.length ? { slots: full, text: partly ? `（${partlyText}）` : '' } : undefined} part={picked?.picks[1]} measure={measured ? `${measured.name}${totalLabel(saved.total!.op, 'number')}` : '筆數'} /> : chart.shape === 'pie' ? <Pie {...plot} whole={stackable} /> : chart.shape === 'bar' ? <Bars {...plot} /> : <Upright {...plot} line={chart.shape === 'line'} />)
  const legend = !cross && series.length > 1 && <div className="legend" aria-label="顏色的意思">{series.map((s) => <span key={s.name}><span className="dot" data-hue={s.hue} /> {s.name}</span>)}</div>
  const diff = folded?.same && stackable ? Number((folded.same.now - folded.same.old).toFixed(2)) : null
  const compared = folded && (folded.same === null ? <Hint>還沒有前一年同月的資料可以比。</Hint> : diff !== null && (
    <p className="compared">{folded.same.months}合計 <strong>{text(folded.same.now)}</strong>，{diff === 0 ? '和前一年同期一樣' : <>比前一年同期{diff > 0 ? '多' : '少'} <strong>{text(Math.abs(diff))}</strong>{folded.same.old > 0 && `（${diff > 0 ? '+' : '-'}${Math.round(Math.abs(diff) / folded.same.old * 100)}%）`}</>}。{folded.same.early && <span className="hint">{folded.same.early}</span>}</p>
  ))
  // 兩個數字並排時，差多少、是幾成才是要看的。
  const pair = versus && others.length === 1 && stackable ? (a: number | null, b: number | null) => ({ gap: a === null || b === null ? '－' : `${b > a ? '+' : ''}${text(Number((b - a).toFixed(6)))}`, share: a && b !== null && a > 0 ? `${Math.round(b / a * 100)}%` : '－' }) : null
  const top = pair && full.length > 1 ? full.toSorted((a, b) => (b.values[1]! - b.values[0]!) - (a.values[1]! - a.values[0]!))[0]! : null, most_ = top && top.values[1]! > top.values[0]! ? top : null
  const sums = versus && stackable ? series.map((_, i) => add((full.length ? full : slots).map((s) => s.values[i]!))) : [], [one, two] = [series[0]?.name, series[1]?.name]
  const each = versus && stackable && series.map((s, i) => <span key={s.name}>{i > 0 && '，'}「{s.name}」合計 <strong>{s.text!(sums[i]!)}</strong></span>)
  // 先說結論，再說怎麼算的，最後才是還不能比的。
  const weighed = versus && stackable && (
    <p className="compared">
      {pair ? <>{sums[0] === sums[1] ? `「${two}」和「${one}」一樣多` : <>「{two}」比「{one}」{sums[1]! > sums[0]! ? '多' : '少'} <strong>{text(Math.abs(Number((sums[1]! - sums[0]!).toFixed(6))))}</strong>{sums[0]! > 0 && `（是「${one}」的 ${pair(sums[0]!, sums[1]!).share}）`}</>}。{most_ && <>{PLANNED.test(one!) ? '超出' : '多'}最多的是<strong>{most_.name}</strong>，多 {text(Number((most_.values[1]! - most_.values[0]!).toFixed(6)))}。</>}</> : <>{each}。</>}
      {(pair || left > 0 || saved.whole) && <span className="short hint">{pair && each}{(left > 0 || saved.whole) && <>{pair && '，'}{saved.whole ? '還沒填齊的也算在內' : `只算都有填的 ${evenTotal.toLocaleString()} 筆${partly ? `（${partlyText}）` : ''}，另外 ${left.toLocaleString()} 筆還沒填齊`}</>}{(pair || left > 0 || saved.whole) && '。'}{(left > 0 || saved.whole) && !props.onSmall && !props.paper && <button className="link" onClick={() => set({ whole: saved.whole ? undefined : true })}>{saved.whole ? '只比都有填的' : '沒填齊的也算進去'}</button>}</span>}
      {!saved.whole && [...mixed, ...short].slice(0, 3).map((s) => <GapLine key={s.key} table={table} query={query} fields={[measured!, ...others].map((f) => f.name)} picks={aim(s).picks} name={s.name} compared={!!s.even} />)}
      {!saved.whole && mixed.length + short.length > 3 && <span className="short">另外還有 {mixed.length + short.length - 3} 組沒填齊。</span>}
    </p>
  )
  const versusFigures = () => (
    <table className="numbers" data-many={pair || series.length > 3 ? true : undefined}>
      <thead><tr><th>{by.name}</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}{pair && <><th>比{one}多或少</th><th>佔{one}</th></>}</tr></thead>
      <tbody>{slots.map((s) => <tr key={s.key}><td>{s.name}{lacking(s) && <span className="hint">{lacking(s)}</span>}</td>{s.values.map((v, i) => <td key={i} data-label={series[i]!.name}>{series[i]!.text!(v)}</td>)}{pair && <><td data-label={`比${one}`}>{loose(s) ? '－' : pair(s.values[0]!, s.values[1]!).gap}</td><td data-label={`佔${one}`}>{loose(s) ? '－' : pair(s.values[0]!, s.values[1]!).share}</td></>}</tr>)}</tbody>
      {stackable && <tfoot><tr><th>合計{partly && `（${partlyText}）`}</th>{sums.map((v, i) => <td key={i} data-label={series[i]!.name}>{series[i]!.text!(v)}</td>)}{pair && <><td data-label={`比${one}`}>{pair(sums[0]!, sums[1]!).gap}</td><td data-label={`佔${one}`}>{pair(sums[0]!, sums[1]!).share}</td></>}</tr></tfoot>}
    </table>
  )
  // 有那幾筆、只是數字還沒填的，圖上是空的；說一聲才不會以為壞了或是零。
  const empty = measured && dated && !years && !versus && !cross ? slots.filter((s) => s.key !== null && notFilled(s)) : []
  const unfilled = empty.length > 0 && <Hint>{empty.length > 3 ? `${empty[0]!.name} 到 ${empty.at(-1)!.name}有 ${empty.length} 格` : empty.map((s) => s.name).join('、')} 還沒有填「{measured!.name}」。</Hint>
  // 圖上那一段太窄時，手指點不到，所以按數字也能看是哪些資料。
  const open = (v: number | null, slot: Slot, part?: Series) => (!v || years || props.paper || (part && part.key === undefined) ? text(v) : <button className="plain" onClick={() => pick(slot, part)}>{text(v)}</button>)
  const figures = () => (versus ? versusFigures() :
    <table className="numbers" data-many={series.length > 2 || undefined} data-tight={series.length === 2 || undefined}>
      <thead><tr><th>{by.name}</th>{series.length > 1 && series.map((s) => <th key={s.name}>{s.name}</th>)}<th>{years ? '多或少' : measured ? `${measured.name}${totalLabel(saved.total!.op, 'number')}` : '筆數'}</th></tr></thead>
      <tbody>{slots.map((s) => <tr key={s.key}><td>{s.name}</td>{series.length > 1 && s.values.map((v, i) => <td key={i} data-label={series[i]!.name}>{open(v, s, series[i]!)}</td>)}<td data-label={series.length > 1 ? '合計' : undefined}>{years ? gap(s.values) : notFilled(s) ? '還沒填' : open(s.total, s)}</td></tr>)}</tbody>
      {stackable && folded?.same && <tfoot><tr><th>合計（{folded.same.months}）</th><td>{text(folded.same.old)}</td><td>{text(folded.same.now)}</td><td>{gap([folded.same.old, folded.same.now])}</td></tr></tfoot>}
      {stackable && !years && <tfoot><tr><th>合計</th>{series.length > 1 && series.map((s, i) => <td key={s.name} data-label={s.name}>{text(add(slots.map((x) => x.values[i]!)))}</td>)}<td data-label={series.length > 1 ? '合計' : undefined}>{text(add(slots.map((x) => x.total)))}</td></tr></tfoot>}
    </table>
  )
  const editor = editing && picked && <EditRows key={JSON.stringify(picked.picks)} table={table} query={query} {...picked} first={[measured?.name, ...others.map((f) => f.name), by.name, chart.split]} onEdit={onEdit!} onClose={() => setPicked(null)} /> || editing && !props.onSmall && !props.paper && <EditHere text="點圖上的一塊，就在這裡改。" />
  const direct = pull ? slots.flatMap((s) => s.n.flatMap((n, i) => (n ? [pull.can(s, i)] : []))) : []
  /** 一塊是好幾筆加起來的，不能拖；和能拖的混在一張圖上時，說清楚哪種是哪種。 */
  const mixedPull = direct.some((x) => x) && direct.some((x) => !x)
  const piece = chart.shape === 'line' ? '圓點' : '長條', across = chart.shape === 'bar'
  const how = editing && <p className="hint edit-how">{pull && slots.some((s) => s.n.some((_, i) => pull.can(s, i)))
    ? <><span className="mouse-only">{across ? '左右' : '上下'}拖{piece}改數字，或點一下直接打。</span><span className="finger-only">按住{piece}再{across ? '左右' : '上下'}拖，或點一下直接打。</span>{mixedPull && '沒有握把的是好幾筆加起來的，點開改。'}</>
    : '點一塊，在旁邊改那幾筆。'}</p>
  if (props.onSmall) {
    return error ? <p className="error" role="alert">{error}</p> : current && (current.total === 0 ? <Hint>沒有符合的資料。</Hint> : (
      <div className="chart">
        <p className="hint">{title}{range}</p>
        {about}
        {compared || weighed}
        {legend}
        {how}
        {drawing}
        {unfilled}
        {editor}
        {slots.length > shown.length && <Hint>只畫{dated ? '最近' : '前'} {shown.length} 組，共 {slots.length} 組<span className="screen-only">，打開看全部</span>。</Hint>}
        {!cross && (props.smallNumbers ?? (years || versus)) && figures()}
      </div>
    ))
  }
  // 手機上工具平常收著，所以和「哪些能改」放在同一行，說明寫的按鈕就在旁邊。
  const change = canEdit && <button data-set className={editing ? 'primary' : ''} aria-pressed={editing} onClick={() => setEditing(!on)}>{editing ? '改好了' : '改資料'}</button>
  const acts = <>
    {canYears && <label className="toggle" data-set={years || undefined}><input type="checkbox" checked={years} onChange={(e) => set({ years: e.target.checked || undefined })} />和去年同月比</label>}
    {!phone && change}
    {cross && chart.split && <button data-set={!!saved.flip && !phone || undefined} onClick={() => set({ flip: !saved.flip || undefined })}>直的橫的對調</button>}
  </>
  return (
    <>
      <div className="chart-page">
        <ViewTools inline={phone || props.paper}>
        <div className="chart-tools" data-tuning={phone && tuning || undefined} data-folded={!props.paper && !tuning || undefined}>
          <span className="shapes" role="group" aria-label="圖的種類">
            {SHAPES.map(([k, label]) => <button key={k} aria-pressed={chart.shape === k} onClick={() => set({ shape: k, ...(k === 'table' && !split && !versus && { split: crossable[0]?.name }) })}>{label}</button>)}
          </span>
          {!props.paper && <button aria-expanded={tuning} aria-label={tuning ? '收起設定' : '調整這張圖'} title="多久一格、分開看、畫哪段時間" onClick={() => setTuning(!tuning)}>{tuning ? '收起' : '調整'}</button>}
          <label className="plain-label" data-set={!phone || undefined}>算什麼
            <MeasureSelect table={table} value={saved.total} onChange={(total) => set({ total, also: total && saved.also?.filter((n) => n !== total.field) })} />
          </label>
          {measured && chart.shape !== 'pie' && [...others, undefined].slice(0, 3).map((now, i) => {
            const rest = numericOf(table).filter((f) => f !== measured && (f === now || !others.includes(f)))
            // 分段和並排比一次只能看一種，否則一格會有太多條。
            return rest.length > 0 && <label key={i} data-set={!!now && !phone || undefined}>{i ? '再加上' : '和哪一欄比'}<select value={now?.name ?? ''} onChange={(e) => { const next = others.map((f) => f.name).toSpliced(i, 1, ...(e.target.value ? [e.target.value] : [])); set({ also: next.length ? next : undefined, ...(next.length && { split: undefined, years: undefined }) }) }}>
              <option value="">{i ? '不加' : '不比'}</option>{rest.map((f) => <option key={f.name}>{f.name}</option>)}
            </select></label>
          })}
          {dated && <label className="plain-label">多久一格<select value={every} onChange={(e) => set({ every: e.target.value as Every })}>{EVERY.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>}
          {chart.shape !== 'pie' && !versus && (stackable || cross) && (
            <label className="plain-label" data-set={!!split && !phone || undefined}>{cross ? '橫的放' : '分開看'}
              <select value={split?.name ?? ''} onChange={(e) => set({ split: e.target.value || undefined })}>
                <option value="">{cross ? '橫的不放' : '不分開看'}</option>
                {table.fields.filter((f) => f !== by && canGroup(f.kind) && !f.primaryKey && !['number', 'date'].includes(f.kind)).map((f) => <option key={f.name} value={f.name}>{cross ? '橫的' : '分開'}：{f.name}</option>)}
              </select>
            </label>
          )}
          <Between day={dated ? by : table.fields.find(isDated)} condition={query.config} onChange={(filters) => onConfig({ filters })} />
          {!props.paper && acts}
        </div>
        </ViewTools>
        <Editable table={table} query={query} paper={props.paper} onNewField={props.onNewField} onShare={props.onShare} kind="chart" beside={phone && change} how={`拖${piece}改`} opens={editing ? '點開改' : '按「改資料」就能改'} drag={direct.some((x) => x) ? [measured, ...others] : []}
          open={[measured || undefined, ...others, by, split]} sums={measured ? (direct.length && direct.every((x) => x) ? undefined : totalLabel(saved.total!.op, 'number')) : '筆數'} now={{ by: by.name }} />
        {error && <p className="error" role="alert">{error}</p>}
        {current && (current.total === 0 ? <Hint>沒有符合的資料，畫不出圖。</Hint> : (
          <>
            <div className="chart" ref={box}>
              <h2>{title}{range && <span className="hint">{phone ? range.replace(/[（）]/g, '') : range}</span>}{whenever && !range && !query.within?.length && <span className="hint">（全部時間）</span>}</h2>
              {about}
              {compared || weighed}
              {legend}
              {how}
              {drawing}
              {unfilled}
              {measured && stackable && !cross && !years && !versus && chart.shape !== 'pie' && slots.length > 1 && <p className="compared">合計 <strong>{text(add(slots.map((s) => s.total)))}</strong></p>}
            </div>
            {shown.length < slots.length && <p><button className="link" onClick={() => setAll(true)}>再顯示 {slots.length - shown.length} 組</button></p>}
            {cross && !stackable && current.splits.length > series.length && chart.split && <p className="notice warn">「{chart.split}」有 {current.splits.length} 種，只列出 {series.length} 種。用篩選縮小範圍。</p>}
            {current.groups > current.keys.length && <p className="notice warn">共有 {current.groups.toLocaleString()} 組，只畫出{dated ? '最近的' : '前面'} {current.keys.length} 組。用篩選縮小範圍，或換一個欄位分類。</p>}
            <div className="chart-tools chart-takes">
              {elsewhere.length > 0 && <span className="hint">{[...new Set(elsewhere.map((s) => s.key!.slice(0, 4)))].join('、')} 年的 {elsewhere.reduce((n, s) => n + s.counts, 0).toLocaleString()} 筆沒有畫在這裡，取消「和去年同月比」就看得到。</span>}
              <span className="hint chart-count">共 {current.total.toLocaleString()} 筆，按{cross ? '數字' : '圖'}看是哪些</span>
              {cross ? <><button className="link" title="存成 Excel 檔，數字可以直接再計算" onClick={download}>下載這些數字</button><CopyTable box={box} /></> : <><button className="link" aria-expanded={numbers} onClick={() => setNumbers(!numbers)}>{numbers ? '收起數字' : '列出數字'}</button>
              <div className="anchor">
                <button className="link" aria-expanded={taking} onClick={() => setTaking(!taking)}>下載 ▾</button>
                {taking && <Popover className="menu" onClose={() => setTaking(false)}>
                  <MenuItem text="下載圖片" hint="貼到簡報或信裡" onClick={() => { setTaking(false); void savePicture(box.current!, `${title}${range}${partial && `，${partial.replace('你', '下載的人')}`}`, `${table.name} - ${title}`) }} />
                  <MenuItem text="下載這些數字" hint="Excel 檔，可以直接再計算" onClick={() => { setTaking(false); void download() }} />
                </Popover>}
              </div></>}
            </div>
            {numbers && !cross && figures()}
          </>
        ))}
      </div>
      {editor}
      {picked && !editing && !props.paper && <Picked {...props} fields={measured ? [measured, ...props.fields.filter((f) => f !== measured)] : props.fields} {...picked} query={picked.even ? { ...query, within: [...query.within ?? [], ...filledIn([measured!, ...others].map((f) => f.name))] } : query} key={JSON.stringify(picked.picks)} onOpen={onOpen} onClose={() => setPicked(null)} />}
    </>
  )
}

// 分機、年份這類代號加起來沒有意義。
const numericOf = (table: Table) => table.fields.filter((f) => canChartTotal(f) && !CODE_NAME.test(f.name))

const filledIn = (names: string[]): Filter[] => names.map((field) => ({ field, op: 'notEmpty' }))

/** 同一種分類的好幾個數字併在一起，一格裡並排。 */
function sideBySide(fields: { name: string; text: (n: number | null) => string }[], [parts, even_]: { data: ChartData; slots: Slot[] }[][]): { series: Series[]; slots: Slot[] } {
  // 整格都沒填的留空，不當成 0：還沒到的月份不是「花了 0 元」。
  const read = (list: { data: ChartData; slots: Slot[] }[]) => list.map(({ data, slots }) => {
    const filled = new Set(data.cells.filter((c) => c.value !== null).map((c) => data.keys[c.key]!.key))
    return new Map(slots.map((s) => [s.key, filled.has(s.key) ? s.total : null]))
  })
  const [all, matched] = [read(parts!), read(even_!)]
  return {
    series: fields.map((f, i) => ({ ...f, hue: PLANNED.test(f.name) ? -1 : [0, 2, 1, 3][i] })),
    // 有填齊的只拿那幾筆來比，否則實際還沒填的預算也算進去，看起來都沒有超支。
    slots: parts![0]!.slots.map((s) => { const even = matched[0]?.get(s.key) != null; return { ...s, even, missing: even ? s.counts - (even_![0]?.slots.find((e) => e.key === s.key)?.counts ?? 0) : 0, values: (even ? matched : all).map((m) => m.get(s.key) ?? null), n: fields.map(() => s.counts) } }),
  }
}

/** 圖上的數字：筆數，或某個欄位的加總、平均。 */
export function MeasureSelect({ table, value, onChange }: { table: Table; value: ChartConfig['total']; onChange: (total: ChartConfig['total']) => void }) {
  const numeric = numericOf(table)
  return (
    <select value={value ? `${value.op}:${value.field}` : ''} onChange={(e) => {
      const [op, ...field] = e.target.value.split(':')
      onChange(op ? { op: op as RollupOp, field: field.join(':') } : undefined)
    }}>
      <option value="">有幾筆</option>
      {numeric.flatMap((f) => (['sum', 'avg', 'min', 'max'] as const).map((op) => <option key={`${op}:${f.name}`} value={`${op}:${f.name}`}>{f.name}：{totalLabel(op, 'number')}</option>))}
    </select>
  )
}

/** 改資料時，哪一段可以拖、拖到多少。 */
interface Pull { can: (slot: Slot, i: number) => boolean; end: (slot: Slot, i: number, value: number) => Promise<void> }

interface PlotProps {
  pull?: Pull
  /** 重新讀到的資料；拖完等新的資料回來，才不會先跳回原本的高度。 */
  stamp?: unknown
  series: Series[]; slots: Slot[]; text: (n: number | null) => string
  onPick: (slot: Slot, series?: Series) => void
  picked: string | null | undefined; hasPick: boolean
  /** 每一段各自從 0 畫起、並排，不疊起來，也不能加總。 */
  side?: boolean
}

/** 手機上按住會跳出選單，擋住要拖的長條；滑鼠的右鍵照舊。 */
const noMenu = (e: React.MouseEvent) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') e.preventDefault() }

/** 拖曳一段到新的數字。at 把指標的位置換成數字，step 是刻度的大小。 */
function usePull({ slots, pull, stamp, series }: PlotProps, at: (e: { clientX: number; clientY: number }) => number, step: number) {
  const [pulled, setPulled] = useState<{ slot: string | null; i: number; value: number } | null>(null)
  const moved = useRef(false), ghost = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(false)
  useEffect(() => setPulled(null), [stamp])
  const which = (e: React.PointerEvent | React.TouchEvent, slot: Slot) => {
    if (!pull) return -1
    const named = (e.target as Element).closest('[data-series]')?.getAttribute('data-series')
    const i = named ? Number(named) : series.length === 1 ? 0 : -1
    return i >= 0 && pull.can(slot, i) ? i : -1
  }
  const start = (e: React.PointerEvent, slot: Slot) => {
    moved.current = false
    if (e.button !== 0 || e.pointerType === 'touch') return
    const i = which(e, slot), from = [e.clientX, e.clientY] as const, unit = step / 10
    if (i < 0) return
    e.preventDefault()
    let value = slot.values[i] ?? 0
    track((m) => {
      if (Math.hypot(m.clientX - from[0], m.clientY - from[1]) > 4) moved.current = true
      if (!moved.current) return
      value = Number((Math.max(0, Math.round(at(m) / unit)) * unit).toFixed(6))
      setPulled({ slot: slot.key, i, value })
    }, (done) => {
      if (!moved.current || !done || value === slot.values[i]) return setPulled(null)
      void pull!.end(slot, i, value).finally(() => setPulled(null))
    })
  }
  /** 手機上按住再拖，還沒按夠久就移動的是捲動。手指按在長條的哪裡都從原本的數字算起，才不會一按就跳。 */
  const hold = (e: React.TouchEvent, slot: Slot, box: HTMLElement) => {
    const i = which(e, slot), unit = step / 10
    if (i < 0) return
    const was = slot.values[i] ?? 0, from = at(e.touches[0]!)
    let value = was
    holdDrag(e, box, {
      onStart: () => { setHeld(true); setPulled({ slot: slot.key, i, value }) },
      onMove: (x, y) => {
        const by = Math.round((at({ clientX: x, clientY: y }) - from) / unit)
        value = by ? Number((Math.max(0, Math.round(was / unit + by) * unit)).toFixed(6)) : was
        if (ghost.current) ghost.current.style.translate = `${Math.min(Math.max(x, 66), innerWidth - 66)}px ${y}px`
        setPulled({ slot: slot.key, i, value })
      },
      onEnd: (done) => {
        setHeld(false)
        if (!done || value === was) return setPulled(null)
        void pull!.end(slot, i, value).finally(() => setPulled(null))
      },
    })
  }
  /** 手指會蓋住長條，新的數字寫在跟著手指走的卡片上。 */
  const card = (text: (n: number | null) => string) => held && pulled && (
    <div className="held card" ref={ghost} aria-hidden><strong>{[slots.find((s) => s.key === pulled.slot)?.name, series.length > 1 && series[pulled.i]!.name].filter(Boolean).join('，')}</strong><span>{(series[pulled.i]!.text ?? text)(pulled.value)}</span></div>
  )
  const shown = !pulled ? slots : slots.map((s) => (s.key !== pulled.slot ? s : { ...s, values: s.values.with(pulled.i, pulled.value), total: series.length === 1 ? pulled.value : s.total }))
  return { slots: shown, pulled, start, hold, card, /** 拖完放開時也會觸發點擊，不要再打開旁邊的清單。 */ dragged: () => { const was = moved.current; moved.current = false; return was } }
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)))
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  return [ref, width] as const
}

/** 有那幾筆、數字都還沒填的，不能寫成 0。 */
const notFilled = (s: Slot) => s.counts > 0 && s.n.every((n) => n === 0)

/** 每一塊的互動：滑過去看數字，點一下或按 Enter 看資料。 */
function useTip({ series, text, onPick, picked, hasPick, side }: PlotProps) {
  const [tip, setTip] = useState<{ slot: Slot; x: number; y: number } | null>(null)
  const handle = (slot: Slot, x: number, y: number) => ({
    role: 'button', tabIndex: 0, 'data-picked': hasPick && picked === slot.key,
    'aria-label': side ? `${slot.name}：${series.map((s, i) => `${s.name} ${(s.text ?? text)(slot.values[i]!)}`).join('，')}` : `${slot.name}：${notFilled(slot) ? '還沒填' : text(slot.total)}${series.length > 1 ? `（${series.map((s, i) => `${s.name} ${text(slot.values[i]!)}`).join('，')}）` : ''}`,
    onPointerEnter: () => setTip({ slot, x, y }), onPointerLeave: () => setTip(null),
    onFocus: () => setTip({ slot, x, y }), onBlur: () => setTip(null),
    onClick: (e: React.MouseEvent) => {
      const at = (e.target as Element).closest('[data-series]')?.getAttribute('data-series')
      onPick(slot, at && series.length > 1 ? series[Number(at)] : undefined)
    },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(slot) } },
  })
  const bubble = (width: number) => tip && (
    <div className="chart-tip" style={{ left: Math.max(0, Math.min(tip.x + 12, width - 220)), top: tip.y }}>
      <strong>{tip.slot.name}</strong>
      {series.length > 1 && series.map((s, i) => (tip.slot.values[i] ? <div key={s.name}><span className="dot" data-hue={s.hue} />{s.name}<b>{(s.text ?? text)(tip.slot.values[i]!)}</b></div> : null))}
      {!side && <div>{series.length > 1 && '合計'}<b>{notFilled(tip.slot) ? '還沒填' : text(tip.slot.total)}</b></div>}
    </div>
  )
  return { handle, bubble }
}

/** 只有一種顏色時用主色。 */
const hueProps = (s: Series, only: boolean) => (only ? { style: { '--c': 'var(--accent)' } as React.CSSProperties } : { 'data-hue': s.hue })

/** 一段長條：末端是圓角，靠著基準線的那一端是直的。 */
function blockPath(x: number, y: number, w: number, h: number, end: 'right' | 'left' | 'top' | 'bottom' | null) {
  const r = Math.min(4, w / 2, h / 2)
  const [tl, tr, br, bl] = [end === 'left' || end === 'top', end === 'right' || end === 'top', end === 'right' || end === 'bottom', end === 'left' || end === 'bottom'].map((on) => (on ? r : 0)) as [number, number, number, number]
  return `M${x + tl},${y}h${w - tl - tr}a${tr},${tr} 0 0 1 ${tr},${tr}v${h - tr - br}a${br},${br} 0 0 1 ${-br},${br}h${-(w - br - bl)}a${bl},${bl} 0 0 1 ${-bl},${-bl}v${-(h - bl - tl)}a${tl},${tl} 0 0 1 ${tl},${-tl}z`
}

/** 由基準線往兩邊疊：正的往上（右），負的往下（左）。 */
function stack(slot: Slot) {
  let up = 0, down = 0
  const parts = slot.values.flatMap((v, i) => {
    if (!v) return []
    const from = v > 0 ? up : down
    if (v > 0) up += v; else down += v
    return [{ i, from, to: from + v }]
  })
  return { parts, up, down }
}

/** 並排的每一段都從 0 畫起。 */
const apart = (slot: Slot) => ({ parts: slot.values.flatMap((v, i) => (v ? [{ i, from: 0, to: v }] : [])), up: Math.max(0, ...slot.values.map((v) => v ?? 0)), down: Math.min(0, ...slot.values.map((v) => v ?? 0)) })

function Bars(props: PlotProps) {
  const stackOf = props.side ? apart : stack
  const { series, text, pull, side } = props
  const [ref, width] = useWidth()
  const svg = useRef<SVGSVGElement>(null)
  const top = Math.max(0, ...props.slots.map((s) => stackOf(s).up)) * (pull ? 1.35 : 1)
  const pulling = usePull(props, (e) => (e.clientX - svg.current!.getBoundingClientRect().left - x(0)) / (x(high) - x(0) || 1) * high, niceStep((top || 1) / 4))
  const slots = pulling.slots
  const { handle, bubble } = useTip({ ...props, slots, onPick: (s, x) => { if (!pulling.dragged()) props.onPick(s, x) } })
  // 並排時每個數字各一條，後面寫自己的數字。
  const thick = side ? 15 : 20, row = side ? series.length * (thick + 2) + 14 : 34, lane = (i: number) => (side ? i * (thick + 2) : 0)
  const names = Math.min(Math.max(...slots.map((s) => widthOf(s.name))) + 14, width * 0.32)
  const stacks = slots.map(stackOf)
  const high = pull ? top : Math.max(0, ...stacks.map((s) => s.up)), low = Math.min(0, ...stacks.map((s) => s.down))
  const say = (i: number, v: number | null) => (series[i]!.text ?? text)(v)
  const tail = Math.max(...slots.flatMap((s) => (side ? s.values.map((v, i) => widthOf(say(i, v)) + (s.pale ? widthOf('（還沒填齊）') : 0)) : [widthOf(text(s.total))]))) + 12
  const before = low < 0 ? tail : 0
  const x = (v: number) => names + before + ((v - low) / (high - low || 1)) * Math.max(20, width - names - tail - before)
  return (
    <div ref={ref}>
      {width > 0 && (
        <svg ref={svg} data-pull={!!pull || undefined} width={width} height={slots.length * row + 4} role="group">
          {slots.map((s, i) => {
            const { parts, up, down } = stacks[i]!, y = i * row, at = y + (side ? 7 : (row - thick) / 2)
            const last = { up: parts.findLast((p) => p.to > p.from)?.i, down: parts.findLast((p) => p.to < p.from)?.i }
            return (
              <g key={s.key ?? '\0'} data-pale={s.pale || undefined} {...handle(s, x(up), y + row)} data-can={pull && s.n.some((_, i) => pull.can(s, i)) || undefined} onPointerDown={(e) => pulling.start(e, props.slots[i]!)} onTouchStart={pull && ((e) => pulling.hold(e, props.slots[i]!, ref.current!))} onContextMenu={pull && noMenu}>
                <rect className="hit" x={0} y={y} width={width} height={row} rx={5} />
                <text x={names - 10} y={y + row / 2} textAnchor="end" dominantBaseline="central">{cut(s.name, names - 14)}<title>{s.name}</title></text>
                {parts.map((p) => {
                  const [a, b] = [x(Math.min(p.from, p.to)), x(Math.max(p.from, p.to))]
                  // 相鄰的兩段中間留 2 px。
                  const gap = p.from === 0 ? 0 : 2
                  return <path key={p.i} data-series={p.i} className="fill" {...hueProps(series[p.i]!, series.length === 1)}
                    d={blockPath(p.to > p.from ? a + gap : a, at + lane(p.i), Math.max(1, b - a - gap), thick, (side || p.i === last.up) && p.to > p.from ? 'right' : (side || p.i === last.down) && p.to < p.from ? 'left' : null)} />
                })}
                {/* 每一段放得下就寫出數字，不必比長短。 */}
                {!side && series.length > 1 && parts.map((p) => x(Math.max(p.from, p.to)) - x(Math.min(p.from, p.to)) > widthOf(text(Math.abs(p.to - p.from))) + 6 && <text key={`數字 ${p.i}`} className="part" x={(x(p.from) + x(p.to)) / 2} y={at + thick / 2} textAnchor="middle" dominantBaseline="central">{text(s.values[p.i]!)}</text>)}
                {pull && parts.map((p) => pull.can(s, p.i) && p.to > p.from && <rect key={`握把 ${p.i}`} data-series={p.i} className="pull-grip" x={x(p.to) - 6} y={at + lane(p.i) + thick / 2 - 6} width={3} height={12} rx={1.5} />)}
                {side ? s.values.map((v, i) => <text key={i} className="tick" x={(v ?? 0) < 0 ? x(v!) - 7 : x(v ?? 0) + 7} y={at + lane(i) + thick / 2} textAnchor={(v ?? 0) < 0 ? 'end' : 'start'} dominantBaseline="central">{say(i, v)}{s.pale && i === s.values.length - 1 && '（還沒填齊）'}</text>) : <text className="tick" x={(s.total ?? 0) < 0 ? x(down) - 7 : x(up) + 7} y={y + row / 2} textAnchor={(s.total ?? 0) < 0 ? 'end' : 'start'} dominantBaseline="central">{text(s.total)}</text>}
              </g>
            )
          })}
          <line className="base" x1={x(0)} x2={x(0)} y1={0} y2={slots.length * row} />
        </svg>
      )}
      {pulling.card(text)}
      {!pull && bubble(width)}
    </div>
  )
}

/** 直條與折線共用同一組座標。 */
function Upright(props: PlotProps & { line: boolean }) {
  const { series, text, line, side, pull } = props
  const [ref, width] = useWidth()
  const svg = useRef<SVGSVGElement>(null)
  const scale = useRef<{ ticks: number[]; max: number; min: number }>({ ticks: [0, 1], max: 0, min: 0 })
  // 很寬的時候也高一點，才不會變成扁扁的一條。
  const height = width < 500 ? 250 : /* 寬螢幕的報告裡，圖和旁邊的清單一樣高。 */ innerWidth >= 1900 && width < 1400 ? Math.round(Math.max(350, Math.min(480, innerHeight * 0.34))) : Math.round(Math.max(300, width < 760 ? 0 : Math.min(620, width * 0.34, innerHeight * 0.46))), top = 22, bottom = width < 500 && props.slots.every((s) => /^\d{4}\/\d\d$/.test(s.name)) ? 44 : 30
  // 改資料時上面多留一點，才拖得比現在高；拖曳中刻度不變。
  const all = props.slots.flatMap((s) => [...(line || side ? s.values : [s.total])].filter((v) => v !== null)), peak = Math.max(0, ...all) * (pull ? 1.35 : 1)
  const rough = Math.max(niceStep((peak - Math.min(0, ...all) || 1) / 4), props.slots.every((s) => s.values.every((v) => v === null || Number.isInteger(v))) ? 1 : 0)
  const pulling = usePull(props, (e) => {
    const { ticks } = scale.current, box = svg.current!.getBoundingClientRect()
    return ticks[0]! + (1 - (e.clientY - box.top - top) / (height - top - bottom)) * (ticks.at(-1)! - ticks[0]!)
  }, rough)
  const slots = pulling.slots
  const { handle, bubble } = useTip({ ...props, slots, onPick: (s, x) => { if (!pulling.dragged()) props.onPick(s, x) } })
  const stacks = slots.map((s) => (side ? apart(s) : stack(s)))
  const values = line || side ? slots.flatMap((s) => s.values.filter((v) => v !== null)) : stacks.flatMap((s) => [s.up, s.down])
  const [max, min] = pulling.pulled && scale.current.max ? [scale.current.max, scale.current.min] : [Math.max(0, ...values) * (pull ? 1.35 : 1), Math.min(0, ...values)]
  // 筆數沒有小數。
  const step = Math.max(niceStep((max - min || 1) / 4), slots.every((s) => s.values.every((v) => v === null || Number.isInteger(v))) ? 1 : 0)
  const [high, low] = [Math.ceil(max / step) * step || step, Math.floor(min / step) * step]
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step)
  scale.current = { ticks, max, min }
  const left = Math.max(...ticks.map((t) => widthOf(tick(t)))) + 14
  // 太多格時可以左右捲動，不要擠到看不清楚。
  const inner = Math.max(width, left + slots.length * (line ? 6 : 14))
  const band = (inner - left - 8) / slots.length
  const x = (i: number) => left + band * (i + 0.5)
  const y = (v: number) => top + (1 - (v - low) / (high - low)) * (height - top - bottom)
  const thick = side ? Math.min(Math.max(20, band * 0.3 / series.length), 40, band * 0.8 / series.length) : Math.min(Math.max(24, band * 0.3), 56, band * 0.7)
  const shift = (i: number) => (side ? (i - (series.length - 1) / 2) * (thick + 1) : 0)
  const widest = Math.max(...slots.map((s) => widthOf(s.name)))
  // 窄的時候（例如印在紙上）月份只在第一格和一月寫年份，才放得下每個月。
  const monthly = widest + 10 > band && slots.every((s) => /^\d{4}\/\d\d$/.test(s.name))
  // 手機上每格只夠寫「8月」；年份寫在下面一行，只寫第一格和一月。
  const tiny = monthly && band < 46 && band >= 30
  const brief = (s: Slot, n: number) => (tiny ? `${Number(s.name.slice(5))}月` : !monthly ? s.name : n === 0 || s.name.endsWith('/01') ? s.name : `${Number(s.name.slice(5))}月`)
  const every = monthly && (band >= 46 || tiny) ? 1 : Math.max(1, Math.ceil(Math.min(widest + 10, 110) / band))
  // 每一根上面的數字放得下才寫。
  // 放不下時至少寫出最高的那一根，那通常就是要找的答案。
  const top1 = slots.reduce((a, b) => ((b.total ?? 0) > (a.total ?? 0) ? b : a), slots[0]!)
  const roomy = (all: string[]) => !line && !side && band > Math.max(...all.map(widthOf)) * 0.84 + 1
  const full = roomy(slots.map((s) => text(s.total))), capped = full || roomy(slots.map((s) => tick(s.total ?? 0)))
  const cap = (s: Slot) => (full ? text(s.total) : tick(s.total ?? 0))
  return (
    <div ref={ref}>
      <div style={{ overflowX: inner > width ? 'auto' : undefined }}>
        {width > 0 && (
          <svg ref={svg} width={inner} height={height} role="group" data-pull={!!pull || undefined} style={{ maxWidth: 'none' }}>
            {ticks.map((t) => <g key={t}><line className={t === 0 ? 'base' : 'rule'} x1={left} x2={inner} y1={y(t)} y2={y(t)} /><text className="tick" x={left - 8} y={y(t)} textAnchor="end" dominantBaseline="central">{tick(t)}</text></g>)}
            {line && series.map((s, i) => <path key={s.name} className="stroke" {...hueProps(s, series.length === 1)} d={linePath(slots.map((slot, n) => (slot.key === null || slot.values[i] === null ? null : [x(n), y(slot.values[i]!)])))} />)}
            {slots.map((s, n) => {
              const { parts, up, down } = stacks[n]!
              const last = { up: parts.findLast((p) => p.to > p.from)?.i, down: parts.findLast((p) => p.to < p.from)?.i }
              return (
                <g key={s.key ?? '\0'} data-pale={s.pale || undefined} {...handle(s, x(n), top)} data-can={pull && s.n.some((_, i) => pull.can(s, i)) || undefined} onPointerDown={(e) => pulling.start(e, props.slots[n]!)} onTouchStart={pull && ((e) => pulling.hold(e, props.slots[n]!, svg.current!.parentElement!))} onContextMenu={pull && noMenu}>
                  <rect className="hit" x={x(n) - Math.min(band, 140) / 2} y={0} width={Math.min(band, 140)} height={height} rx={5} />
                  {line ? s.values.map((v, i) => v !== null && (band > 14 || s.key === null) && <circle key={i} data-series={i} className="fill ring" {...hueProps(series[i]!, series.length === 1)} cx={x(n)} cy={y(v)} r={pull?.can(s, i) ? 7 : 5} />)
                    : parts.map((p) => {
                      const [a, b] = [y(Math.max(p.from, p.to)), y(Math.min(p.from, p.to))], gap = p.from === 0 ? 0 : 2
                      return <path key={p.i} data-series={p.i} className="fill" {...hueProps(series[p.i]!, series.length === 1)}
                        d={blockPath(x(n) + shift(p.i) - thick / 2, p.to > p.from ? a : a + gap, thick, Math.max(1, b - a - gap), (side || p.i === last.up) && p.to > p.from ? 'top' : (side || p.i === last.down) && p.to < p.from ? 'bottom' : null)} />
                    })}
                  {!line && !side && series.length > 1 && parts.map((p) => y(Math.min(p.from, p.to)) - y(Math.max(p.from, p.to)) > 17 && thick > widthOf(tick(s.values[p.i]!)) + 4 && <text key={`數字 ${p.i}`} className="part" x={x(n)} y={(y(p.from) + y(p.to)) / 2} textAnchor="middle" dominantBaseline="central">{tick(s.values[p.i]!)}</text>)}
                  {pull && !line && parts.map((p) => pull.can(s, p.i) && p.to > p.from && <rect key={`握把 ${p.i}`} data-series={p.i} className="pull-grip" x={x(n) + shift(p.i) - 7} y={y(p.to) + 4} width={14} height={3} rx={1.5} />)}
                  {(capped || (!line && !side && s === top1 && (s.total ?? 0) > 0)) && (s.counts > 0 || s.total === 0) && pulling.pulled?.slot !== s.key && <text className="tick" x={Math.min(Math.max(x(n), left + widthOf(cap(s)) / 2), inner - widthOf(cap(s)) / 2)} y={(s.total ?? 0) < 0 ? y(down) + 12 : y(up) - 10} textAnchor="middle" dominantBaseline="central">{cap(s)}</text>}
                  {side && !line && !pull && (s.pale || !!s.missing) && band > 40 && <text className="tick" x={x(n)} y={y(up) - 10} textAnchor="middle">{s.pale ? '沒填齊' : `${s.missing} 筆沒填`}</text>}
                  {pulling.pulled?.slot === s.key && <text className="pulled" x={x(n)} y={y(pulling.pulled.value) - 10} textAnchor="middle">{text(pulling.pulled.value)}</text>}
                  {n % every === 0 && <text className="tick" x={Math.max(x(n), widthOf(cut(monthly && every === 1 ? brief(s, n) : s.name, band * every - 4)) / 2)} y={height - (tiny ? 28 : 12)} textAnchor="middle">{monthly && every === 1 ? brief(s, n) : cut(s.name, band * every - 4)}<title>{s.name}</title></text>}
                  {tiny && (n === 0 || s.name.endsWith('/01')) && <text className="tick year" x={x(n)} y={height - 10} textAnchor="middle">{s.name.slice(0, 4)}</text>}
                </g>
              )
            })}
          </svg>
        )}
      </div>
      {pulling.card(text)}
      {!pull && bubble(width)}
    </div>
  )
}

/** 中間沒有資料的地方斷開。 */
function linePath(points: ([number, number] | null)[]) {
  let d = '', pen = false
  for (const p of points) { if (p) d += `${pen ? 'L' : 'M'}${p[0]},${p[1]}`; pen = !!p }
  return d
}

function Pie({ slots, text, onPick, picked, hasPick, whole }: PlotProps & { whole: boolean }) {
  const some = slots.filter((s) => s.total)
  if (!whole) return <Hint>圓餅看的是各占多少，只能用筆數或加總。請在「算什麼」換一個，或改用橫條。</Hint>
  if (some.some((s) => s.total! < 0)) return <Hint>有些是負數，畫不成圓餅。請改用橫條。</Hint>
  if (!some.length) return <Hint>加起來是 0，畫不成圓餅。</Hint>
  const sorted = some.toSorted((a, b) => b.total! - a.total!)
  const rest = sorted.length > MAX_SLICES + 1 ? sorted.slice(MAX_SLICES) : []
  const parts = [...sorted.slice(0, sorted.length - rest.length).map((s, i) => ({ name: s.name, value: s.total!, slot: s as Slot | null, hue: (s.key === null ? undefined : i) as number | undefined })),
    ...(rest.length ? [{ name: `其他 ${rest.length} 組`, value: rest.reduce((n, s) => n + s.total!, 0), slot: null, hue: undefined }] : [])]
  const sum = parts.reduce((n, p) => n + p.value, 0)
  const R = 110, r = 62
  let at = -Math.PI / 2
  const arcs = parts.map((p) => {
    const from = at, sweep = Math.min((p.value / sum) * Math.PI * 2, Math.PI * 2 - 1e-4)
    at += sweep
    const point = (radius: number, a: number) => `${(R + 4 + radius * Math.cos(a)).toFixed(2)},${(R + 4 + radius * Math.sin(a)).toFixed(2)}`
    const big = sweep > Math.PI ? 1 : 0
    return `M${point(R, from)}A${R},${R} 0 ${big} 1 ${point(R, at)}L${point(r, at)}A${r},${r} 0 ${big} 0 ${point(r, from)}z`
  })
  return (
    <div className="pie">
      <svg width={2 * R + 8} height={2 * R + 8} aria-hidden>
        {parts.map((p, i) => <path key={p.name} className="fill ring" data-hue={p.hue} d={arcs[i]} style={p.slot ? { cursor: 'pointer' } : undefined} onClick={() => p.slot && onPick(p.slot)}><title>{p.name}：{text(p.value)}</title></path>)}
        <text x={R + 4} y={R + 4} textAnchor="middle" dominantBaseline="central" style={{ fontSize: 18, fontWeight: 650 }}>{text(Number(sum.toFixed(6)))}</text>
      </svg>
      <ul>{parts.map((p) => (
        <li key={p.name}><button disabled={!p.slot} aria-pressed={hasPick && !!p.slot && p.slot.key === picked} onClick={() => p.slot && onPick(p.slot)}>
          <span className="dot" data-hue={p.hue} /><span className="ellipsis">{p.name}</span><b>{text(p.value)}</b><span className="hint">{((p.value / sum) * 100).toFixed(sum && p.value / sum < 0.1 ? 1 : 0)}%</span>
        </button></li>
      ))}</ul>
    </div>
  )
}

/** 交叉表，和試算表的樞紐分析一樣：直的一種分類、橫的一種分類，數字越大底色越深。 */
function Cross({ slots, series, text, onPick, picked, hasPick, part, by, split, flip, adds, apart, only, measure }: PlotProps & { /** 合計只算這幾格。 */ only?: { slots: Slot[]; text: string }; /** 每一欄是不同的數字，橫的不能加起來。 */ apart?: boolean; by: string; split?: string; flip?: boolean; /** 能不能加出合計；平均不行。 */ adds: boolean; /** 選的是哪一欄；選合計時沒有。 */ part?: ChartPick; measure: string }) {
  const high = Math.max(0, ...slots.flatMap((s) => s.values.map((v) => v ?? 0)))
  const many = series.length > 1 || !!split
  // 按第一下時旁邊打開明細，表格會移動；連按兩下的第二下會落在別格，所以不算。
  const cell = (slot: Slot, i: number) => {
    const v = slot.values[i]!
    return (
      <td key={`${slot.key} ${i}`} data-picked={hasPick && picked === slot.key && (!many || apart || part?.key === series[i]!.key && !!part) || undefined} style={many && high > 0 && v && v > 0 ? { background: `color-mix(in srgb, var(--accent) ${Math.round(4 + (v / high) * 26)}%, transparent)` } : undefined}>
        {v === null || v === 0 ? <span className="hint">{adds && !(apart && v === null) ? '0' : '－'}</span> : <button disabled={series[i]!.key === undefined && many && !apart} onClick={(e) => { if (e.detail < 2) onPick(slot, many ? series[i] : undefined) }}>{bare((series[i]!.text ?? text)(v))}</button>}
      </td>
    )
  }
  const sum = (list: (number | null)[]) => list.reduce<number>((n, v) => n + (v ?? 0), 0)
  const bare = (s: string) => s.replace(/ 筆$/, '')
  const whole = bare(text(sum(slots.map((s) => s.total))))
  const total = (s: Slot) => <td key={`${s.key} total`} className="sum" data-picked={hasPick && picked === s.key && !part || undefined}><button onClick={(e) => { if (e.detail < 2) onPick(s) }}>{bare(text(s.total))}</button></td>
  // 合計固定在右邊，剛好蓋滿後面的欄時，看起來像只有前面幾個；要說出還有幾個。
  const box = useRef<HTMLDivElement>(null), [behind, setBehind] = useState(0)
  useEffect(() => {
    const el = box.current!
    const count = () => {
      const heads = [...el.querySelectorAll('thead th')].slice(1), last = heads.at(-1)
      const stuck = !!last && getComputedStyle(last).position === 'sticky', edge = stuck ? last.getBoundingClientRect().left : el.getBoundingClientRect().right
      setBehind(el.scrollWidth <= el.clientWidth + 1 ? 0 : heads.filter((h) => !(stuck && h === last) && h.getBoundingClientRect().right > edge + 8).length)
    }
    count()
    el.addEventListener('scroll', count, { passive: true })
    const size = new ResizeObserver(count)
    size.observe(el); size.observe(el.firstElementChild!)
    return () => { el.removeEventListener('scroll', count); size.disconnect() }
  }, [slots.length, series.length, flip])
  return (
    <>
    {behind > 0 && <p className="hint more-right screen-only">右邊還有 {behind} 欄 →</p>}
    <div className="cross-box" ref={box}>
      <table className="cross">
        {flip && many ? (
          <>
            <thead><tr><th>{split} ＼ {by}</th>{slots.map((s) => <th key={s.key}>{s.name}</th>)}{adds && <th>合計</th>}</tr></thead>
            <tbody>
              {series.map((c, i) => <tr key={c.name}><th scope="row">{c.name}</th>{slots.map((s) => cell(s, i))}{adds && <td className="sum">{bare(text(sum(slots.map((s) => s.values[i]!))))}</td>}</tr>)}
              {adds && <tr className="sum"><th scope="row">合計</th>{slots.map(total)}<td>{whole}</td></tr>}
            </tbody>
          </>
        ) : (
          <>
            <thead><tr><th>{by}{many && !apart && ` ＼ ${split}`}</th>{series.map((c) => <th key={c.name}>{many ? c.name : measure}</th>)}{adds && many && !apart && <th>合計</th>}</tr></thead>
            <tbody>
              {slots.map((s) => <tr key={s.key}><th scope="row">{s.name}</th>{series.map((_, i) => cell(s, i))}{adds && many && !apart && total(s)}</tr>)}
              {adds && <tr className="sum"><th scope="row">合計{only?.text}</th>{many && series.map((c, i) => <td key={c.name}>{bare((c.text ?? text)(sum((only?.slots ?? slots).map((s) => s.values[i]!))))}</td>)}{!apart && <td>{whole}</td>}</tr>}
            </tbody>
          </>
        )}
      </table>
    </div>
    </>
  )
}

/** 複製後可以直接貼進試算表。 */
function CopyTable({ box }: { box: React.RefObject<HTMLDivElement | null> }) {
  const [done, setDone] = useState(false)
  return <button className="link" onClick={() => {
    const rows = [...box.current!.querySelectorAll('.cross tr')].map((tr) => [...tr.children].map((c) => c.textContent!.trim()).join('\t'))
    setDone(copyToClipboard(rows.join('\n')))
    setTimeout(() => setDone(false), 3000)
  }}>{done ? '已複製，可以貼進 Excel' : '複製這張表'}</button>
}

/** 圖上某一塊的資料。 */
/** 並排比時，哪一筆的哪一欄還沒填；只說「還沒填齊」的話，不知道要去找誰補。 */
function GapLine({ table, query, fields, picks, name, compared }: { table: Table; query: LayoutProps['query']; fields: string[]; picks: ChartPick[]; name: string; /** 填齊的那幾筆有拿來比。 */ compared: boolean }) {
  const api = useApi(), [gaps, setGaps] = useState<{ row: string; field: string }[] | null>(null)
  const { match, filters } = query.config
  const key = JSON.stringify(fields.map((field) => ({ match, filters, sorts: [], search: query.search, within: [...query.within ?? [], { field, op: 'empty' }], picks, limit: 3, offset: 0 })))
  useEffect(() => {
    const abort = new AbortController()
    Promise.all((JSON.parse(key) as Parameters<typeof api.query>[1][]).map((q) => api.query(table.name, q, abort.signal)))
      .then((pages) => setGaps(pages.flatMap((p, i) => p.rows.map((r) => ({ row: rowTitle(table, r), field: fields[i]! })))), () => {})
    return () => abort.abort()
  }, [api, table, key, query.version])
  return (
    <span className="short"><strong>「{name}」{compared ? '只比填齊的' : '還不能比'}</strong>{gaps?.length ? <>：{gaps.slice(0, 3).map((g) => `「${g.row}」沒填「${g.field}」`).join('，')}{gaps.length > 3 && '…'}</> : compared ? '，有的還沒填' : '，兩邊填的不是同一筆'}。</span>
  )
}

function Picked({ table, by, fields, query, name, picks, onOpen, onClose }: LayoutProps & { name: string; picks: ChartPick[]; onClose: () => void }) {
  const [limit, setLimit] = useState(STEP)
  const { page, error } = useRows(table, query, query.within ?? [], limit, picks)
  const api = useApi(), origin = useOrigin(), [saved, setSaved] = useState('')
  /** 點出來的名單多半要交給別人，不用回表格再篩一次。 */
  const save = async () => {
    const { match, filters, sorts } = query.config, rows: Row[] = []
    try {
      do rows.push(...(await api.query(table.name, { match, filters, sorts, search: query.search, within: query.within ?? [], picks, limit: 500, offset: rows.length })).rows)
      while (rows.length < page!.total && rows.length % 500 === 0)
      const file = saveRows(`${table.name} - ${name}`, table.fields.filter((f) => !query.config.hidden.includes(f.name) && !(f.primaryKey && f.readonly)), rows, await origin(table, { condition: { match, filters }, search: query.search, what: `圖上的「${name}」` }))
      setSaved(`已下載「${file}」，共 ${rows.length.toLocaleString()} 筆`)
    } catch (e) { setSaved((e as Error).message) }
  }
  const paintRow = usePaint(table), box = useRef<HTMLElement>(null)
  // 名單排在整張圖的後面，用鍵盤打開的直接停進去。
  useEffect(() => { enter(box.current, 'button') }, [name])
  // 手機上清單排在圖的下面，不捲過去會以為沒有反應。
  useEffect(() => { if (matchMedia('(max-width: 699px)').matches) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [name, !!page])
  return (
    <aside ref={box} className="pick" aria-label={`「${name}」的資料`} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <header><h2>{name}</h2><button className="icon" aria-label="關閉" onClick={onClose}>✕</button></header>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">{page ? `${page.total.toLocaleString()} 筆，點一下看完整內容` : '讀取中…'}</p>
      {!!page?.total && <button type="button" className="link" onClick={() => { void save() }}>{saved || `下載這 ${page.total.toLocaleString()} 筆`}</button>}
      <ul>{page?.rows.map((row) => (
        <li key={row.id}><button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}>
          <strong>{rowTitle(table, row)}</strong>
          {[...(isDated(by) ? [by] : []), ...fields].filter((f) => f.name !== table.labelField && f.kind !== 'checkbox' && display(f, row)).slice(0, isDated(by) ? 4 : 3).map((f) => <span key={f.name} className="ellipsis"><span className="hint">{f.name}</span> {display(f, row)}</span>)}
        </button></li>
      ))}</ul>
      {page && page.total > page.rows.length && <button className="link" onClick={() => setLimit(Math.min(500, limit + STEP))}>{limit < 500 ? `再顯示 ${Math.min(STEP, page.total - page.rows.length)} 筆` : '只列出前 500 筆'}</button>}
    </aside>
  )
}

/** 把圖存成 PNG，可以貼進簡報或信件。樣式要先寫進圖裡，存出來才會一樣。 */
async function savePicture(box: HTMLElement, title: string, file: string) {
  const svg = box.querySelector('svg')
  if (!svg) return
  const copy = svg.cloneNode(true) as SVGSVGElement
  const from = [...svg.querySelectorAll<SVGElement>('*')]
  copy.querySelectorAll<SVGElement>('*').forEach((el, i) => {
    const css = getComputedStyle(from[i]!)
    for (const name of ['fill', 'stroke', 'stroke-width', 'font-size', 'font-weight']) el.style.setProperty(name, css.getPropertyValue(name))
  })
  // 圓餅的說明在旁邊，不在圖裡，也要一起畫上去。
  const items = [...box.querySelectorAll('.pie li')].map((li) => ({ color: getComputedStyle(li.querySelector('.dot')!).backgroundColor, text: [...li.querySelectorAll('.ellipsis, b, .hint')].map((e) => e.textContent).join('　') }))
  const legend = [...box.querySelectorAll('.legend > span')].map((s) => ({ color: getComputedStyle(s.querySelector('.dot')!).backgroundColor, text: s.textContent!.trim() }))
  const { width, height } = svg.getBoundingClientRect()
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const page = getComputedStyle(document.documentElement)
  const family = page.fontFamily
  copy.style.fontFamily = family
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  await image.decode()
  const pad = 24, head = 40 + (legend.length ? 26 : 0), side = items.length ? 320 : 0
  const canvas = document.createElement('canvas')
  const w = Math.max(width + side, 360) + pad * 2, h = height + head + pad * 2
  canvas.width = w * 2; canvas.height = h * 2
  const g = canvas.getContext('2d')!
  g.scale(2, 2)
  g.fillStyle = page.backgroundColor; g.fillRect(0, 0, w, h)
  const write = (s: string, x: number, y: number, font: string) => { g.fillStyle = page.color; g.font = `${font} ${family}`; g.textBaseline = 'middle'; g.fillText(s, x, y) }
  const dot = (color: string, x: number, y: number) => { g.fillStyle = color; g.fillRect(x, y - 5, 11, 11) }
  write(title, pad, pad + 10, '650 17px')
  let x = pad
  for (const { color, text } of legend) { dot(color, x, pad + 40); write(text, x + 17, pad + 40, '13px'); x += g.measureText(text).width + 36 }
  g.drawImage(image, pad, pad + head, width, height)
  items.forEach(({ color, text }, i) => { const y = pad + head + 30 + i * 28; dot(color, pad + width + 30, y); write(text, pad + width + 48, y, '14px') })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png')))
  a.download = `${file.replace(/[\\/:*?"<>|]/g, '')}.png`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
