import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { emptyConfig, periodRange, PERIODS, type Arrangement, type Field, type Filter, type RowPage, type Table, type Goal, type Tile, type View, type ViewConfig } from '../../../shared/types.ts'
import { fullName, noStars } from '../ui/format.ts'
import { numberText } from '../../../shared/row/look.ts'
import { BEFORE, datesOf as dates, goalText, isMoneyTile, spelled as spelledOn, usualTitle } from '../../../shared/view/report.ts'
import { Chart, MeasureSelect } from './Chart.tsx'
import { clean } from '../ui/config.ts'
import { canEditHere, EditCell, EditRows } from './EditRows.tsx'
import { Cell } from './Grid.tsx'
import { cellPaint, tint, usePaint } from './marks.ts'
import { useRows, type Edit, type LayoutProps } from './layout.ts'
import { isPart, partsOf } from '../../../shared/access/seen.ts'
import { dayKey, parseDay } from './Calendar.tsx'
import { usePhone } from '../ui/phone.ts'
import { LinkedTables } from '../row/ValueInput.tsx'
import { usePrinting } from './printing.ts'
import { ReportPrint, type PaperChoice } from './ReportPrint.tsx'
import { Dialog, LockIcon, MenuItem, Popover, Hint } from '../ui/ui.tsx'

const spelled = (period: string) => spelledOn(period, dayKey(new Date()))

/** 整份報告一起看的時間；before 是拿來比的前一段。 */
interface Span { from: string; to: string; text: string; before: { from: string; to: string; text: string }; months: number }
const LASTING: Record<string, number> = { 這個月: 1, 上個月: 1, 這一季: 3, 上一季: 3, 今年: 12, 去年: 12 }
const monthKey = (back: number) => { const now = new Date(); return dayKey(new Date(now.getFullYear(), now.getMonth() - back, 1)).slice(0, 7) }
const monthName = (key: string) => `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月`

/** 選單的值是「上個月」這類說法，或「2026-08」這樣的月份。 */
function spanOf(key: string): Span | null {
  const today = dayKey(new Date())
  if (LASTING[key]) {
    const now = periodRange(key, today)!, old = periodRange(key, today, -1)!
    return { ...now, text: spelled(key), before: { ...old, text: BEFORE[key] ?? '前一段時間' }, months: LASTING[key] }
  }
  if (!/^\d{4}-\d{2}$/.test(key)) return null
  const [now, old] = [periodRange('這個月', `${key}-01`)!, periodRange('這個月', `${key}-01`, -1)!]
  return { ...now, text: monthName(key), before: { ...old, text: ` ${Number(old.from.slice(5, 7))} 月` }, months: 1 }
}

const inside = (day: Field, { from, to }: { from: string; to: string }): Filter[] => {
  const at = (d: string) => (day.kind === 'date' ? d : parseDay(d).toISOString())
  return [{ field: day.name, op: 'gte', value: at(from) }, { field: day.name, op: 'lt', value: at(to) }]
}

/** 清單在畫面上先列幾筆；印出來時多列一些。 */
const ON_SCREEN = 8, ON_PAPER = 200

/** 這張表新增報告時先放什麼：有幾筆、需要注意的，以及已經畫好的圖。 */
export const starterTiles = (table: Table, sum?: Tile['total'], day?: Field): Tile[] => [
  ...(sum && day ? [{ table: table.name, total: sum, during: { field: day.name, value: '這個月' } }] : []),
  ...(sum && day ? [] : [{ table: table.name }]),
  ...(sum ? [{ table: table.name, total: sum, ...(day && { during: { field: day.name, value: '今年' } }) }] : []),
  ...table.views.filter((v) => v.config.remind && !v.mine).map((v) => ({ table: table.name, view: v.id })),
  ...table.views.filter((v) => v.kind === 'chart' && !v.mine).map((v) => ({ table: table.name, view: v.id })),
  ...table.views.filter((v) => v.kind === 'grid' && !v.mine).toSorted((a, b) => Number(!!b.config.remind) - Number(!!a.config.remind)).slice(0, 1).map((v) => ({ table: table.name, view: v.id, list: true })),
]

/** 新的圖放在清單前面：先看到圖，再看細節。 */
export const withChart = (tiles: Tile[], chart: Tile) => { const i = tiles.findIndex((t) => t.list); return tiles.toSpliced(i < 0 ? tiles.length : i, 0, chart) }

/** 同一格的記號；搬動位置後不會變。 */
const same = (t: Tile) => JSON.stringify([t.table, t.view, t.total, t.list, t.during])

/** 把數字、圖和清單放在同一頁；可以放別張表的。 */
export function Overview({ delivery, name, table, tables, query, onConfig, onVisit, onNewChart, onNewList, onEdit, onNewPlan, less }: LayoutProps) {
  const saved = query.config.tiles ?? []
  // 看不到的表格、已經刪掉的檢視就略過，但保留設定。
  const tiles = saved.flatMap((tile, i) => {
    const t = tables.find((x) => x.name === tile.table), view = tile.view === undefined ? undefined : t?.views.find((v) => v.id === tile.view)
    return t && (view || tile.view === undefined) && !view?.loose ? [{ tile, i, t, view }] : []
  })
  // 少了條件的數字會誤導，所以那一塊不列，但要說一聲。
  const lost = less || saved.some((tile) => tables.find((x) => x.name === tile.table)?.views.find((v) => v.id === tile.view)?.loose)
  const editable = onNewChart !== null
  const [adding, setAdding] = useState(false)
  /** 按了「寫一段說明」，還沒寫。 */
  const [noting, setNoting] = useState(false)
  /** 手機上不常用的收著。 */
  const [more, setMore] = useState(false)
  // 平常打開只是看；按了「改資料」才能改，離開這一頁就回到只看。
  const [on, setOn] = useState(false)
  const [rows, setRows] = useState<{ table: Table; config: ViewConfig; within: Filter[]; name: string; first: (string | undefined)[] } | null>(null)
  const { version } = query
  const [from, setFrom] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const save = (next: Tile[]) => onConfig({ tiles: next })
  /** 搬完要看得到搬到哪裡了，所以捲過去並標出來。 */
  const move = (i: number, to: number) => { const rest = saved.toSpliced(i, 1); setFresh({ tile: same(saved[i]!), pair: to > i }); save(rest.toSpliced(to, 0, saved[i]!)) }
  const isNumber = ({ tile, view }: (typeof tiles)[number]) => view?.kind !== 'chart' && !tile.list
  const numbers = tiles.filter(isNumber), blocks = tiles.filter((x) => !isNumber(x))
  // 兩張圖並排；旁邊沒有東西的，沒特別設定就放大成整排，不留空白。
  const wide = new Set<number>()
  // 清單與交叉表欄位多、附數字的圖要左右並排，預設就是整排。
  const whole = ({ tile, view }: (typeof tiles)[number]) => tile.list || (tile.wide ?? (view?.config.chart?.shape === 'table' || (tile.numbers ?? !!view?.config.chart?.years)))
  for (let n = 0, half = false; n < blocks.length; n++) {
    const { tile, i } = blocks[n]!, next = blocks[n + 1]
    if (half && !whole(blocks[n]!)) half = false
    else if (whole(blocks[n]!) || tile.wide === undefined && (!next || whole(next))) { wide.add(i); half = false }
    else half = true
  }
  // 剛放進來的捲到看得到的地方，並標出來。
  const [fresh, setFresh] = useState<{ tile: string; /** 往後搬的，從跟它對調的那一塊開始看，才看得出新的順序。 */ pair?: boolean } | null>(null)
  const phone = usePhone()
  const page = useRef<HTMLDivElement>(null)
  const add = (next: Tile[]) => {
    const old = new Set(saved.map(same))
    const tile = next.map(same).find((t) => !old.has(t))
    setFresh(tile ? { tile } : null)
    save(next)
  }
  useEffect(() => {
    if (!fresh) return
    const at = page.current?.querySelector('[data-new]')
    ;(fresh.pair && at?.previousElementSibling || at)?.scrollIntoView({ block: fresh.pair ? 'start' : 'nearest', behavior: 'smooth' })
    const timer = setTimeout(() => setFresh(null), 2500)
    return () => clearTimeout(timer)
  }, [fresh])
  /** 每份清單實際列出來的欄位；內容讀到之後才知道。 */
  const [seen, setSeen] = useState<Record<number, string[]>>({})
  const saw = (i: number, names: string[]) => setSeen((now) => (now[i]?.join('\n') === names.join('\n') ? now : { ...now, [i]: names }))
  const [choosing, setChoosing] = useState<number | null>(null)
  const chosen = tiles.find((x) => x.i === choosing)
  // 只換自己現在看的，不改大家看到的報告；印出來也照這個。
  const [when, setWhen] = useState('')
  const span = spanOf(when)
  /** 每張表依哪個日期算：放數字時選過的優先，不然用第一個日期欄位。 */
  const dayOf = (t: Table) => { const used = saved.find((x) => x.table === t.name && x.during)?.during?.field; return dates(t).find((f) => f.name === used) ?? dates(t)[0] }
  const cutBy = [...new Set(tiles.flatMap(({ t }) => dayOf(t)?.name ?? []))]
  const [labelling, setLabelling] = useState<number | null>(null)
  const labelled = tiles.find((x) => x.i === labelling)
  const [printed, print] = usePrinting(true, () => !!document.querySelector('.overview [data-loading]'))
  // 印之前先看紙上的樣子；這時畫面底下已經換成紙的寬度。
  const [paper, setPaper] = useState<PaperChoice & { look: boolean } | null>(null)
  const printing = printed || !!paper
  useEffect(() => { if (!printed) setPaper(null) }, [printed])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setAdding(false) }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const changeable = !!onEdit && tiles.some(({ t }) => canEditHere(t)), editing = on && changeable && !printing
  const editFor = (t: Table) => (editing && canEditHere(t) ? onEdit! : undefined)

  const block = ({ tile, i, t, view }: (typeof tiles)[number], n: number, group: typeof tiles) => (
    <section key={`${same(tile)} ${saved.slice(0, i).filter((x) => same(x) === same(tile)).length}`} className={view?.kind === 'chart' ? 'tile' : tile.list ? 'tile tile-list' : 'tile tile-number'} data-wide={wide.has(i)} data-new={same(tile) === fresh?.tile || undefined} data-over={over === i && from !== i || undefined} aria-label={view?.name ?? tile.table}
      data-locked={editing && !canEditHere(t) || undefined} draggable={editable && !editing} onDragStart={(e) => { e.dataTransfer.setData('text/plain', ''); setFrom(i) }} onDragEnd={() => { setFrom(null); setOver(null) }}
      onDragOver={(e) => { if (from !== null && group.some((g) => g.i === from)) { e.preventDefault(); setOver(i) } }}
      onDrop={(e) => { e.preventDefault(); if (from !== null && from !== i) move(from, i); setFrom(null); setOver(null) }}>
      {editing && !canEditHere(t) && <span className="tile-locked"><LockIcon />只能看</span>}
      {editable && !editing && <TileMenu name={view?.name ?? tile.table} items={[
        n > 0 && { text: phone && !isNumber(group[n]!) ? '往上移' : '往前移', run: () => move(i, group[n - 1]!.i) },
        n < group.length - 1 && { text: phone && !isNumber(group[n]!) ? '往下移' : '往後移', run: () => move(i, group[n + 1]!.i) },
        view?.kind === 'chart' && { text: wide.has(i) ? '縮成一半' : '放大成整排', run: () => save(saved.with(i, { ...tile, wide: !wide.has(i) })) },
        !!tile.list && { text: '挑要列哪些欄位', run: () => setChoosing(i) },
        view?.kind === 'chart' && view.config.chart?.shape !== 'table' && (tile.numbers ?? !!view.config.chart?.years ? { text: '不要在圖下面列出數字', run: () => save(saved.with(i, { ...tile, numbers: false })) } : { text: '在圖下面列出數字', run: () => save(saved.with(i, { ...tile, numbers: true })) }),
        { text: isNumber({ tile, i, t, view }) ? '改標題、時間、單位或預算' : dates(t).length ? '改標題或時間' : '改標題', run: () => setLabelling(i) },
        { text: '從這一頁拿掉', hint: '原本的資料與圖都還在', run: () => save(saved.toSpliced(i, 1)) },
      ]} />}
      {view?.kind === 'chart' ? <ChartTile version={version} onEdit={onEdit} editing={editing} numbers={tile.numbers} during={tile.during} span={span} day={dayOf(t)} title={tile.title} table={t} view={view} tables={tables} onVisit={onVisit} home={t === table} /> : tile.list ? <ListTile version={version} onEdit={editFor(t)} during={tile.during} span={span} day={dayOf(t)} title={tile.title} table={t} view={view} picked={tile.fields} seen={(names) => saw(i, names)} limit={printing ? paper?.rows ?? ON_PAPER : ON_SCREEN} onVisit={onVisit} /> : <NumberTile version={version} onRows={editFor(t) && ((config, within, title) => setRows({ table: t, config, within, name: title, first: [tile.total?.field, tile.during?.field] }))} span={span} usualDay={dayOf(t)} tile={tile} table={t} view={view} total={tile.total} during={tile.during} whole={!view && saved.some((x) => x.table === tile.table && x.during)} onVisit={onVisit} />}
    </section>
  )

  return (
    <>
    <div className="overview" ref={page} data-printing={printing || undefined} data-one={new Set(tiles.map(({ t }) => t.name)).size === 1 || undefined} data-editing={editing || undefined} style={printed && paper ? { zoom: paper.zoom } : undefined}>
      <div className="report-head"><h1>{name}{span && `：${span.text}`}</h1><p>{new Date().toLocaleDateString('zh-TW')}</p></div>
      {(
        <div className="chart-tools">
          {changeable && <button className={editing ? 'primary' : ''} aria-pressed={editing} onClick={() => { setOn(!on); setAdding(false); setRows(null) }}>{editing ? '改好了' : '改資料'}</button>}
          {editable && !editing && <button aria-expanded={adding} onClick={() => setAdding(!adding)}>{phone ? '＋ 放進圖或清單' : '＋ 放進數字、圖或清單'}</button>}
          {phone && <button className="tool" data-guide={more ? undefined : delivery ? 'paper deliver' : 'paper'} aria-expanded={more} onClick={() => setMore(!more)}>{more ? '收起工具' : '其他工具'}</button>}
          {(!phone || more) && <><button data-guide="paper" onClick={() => { setAdding(false); setPaper({ look: true, zoom: 1 }) }}>列印或存成 PDF</button>
          {cutBy.length > 0 && <label title="只換你看到的，同事看到的不變">只看某段時間
            <select value={when} onChange={(e) => setWhen(e.target.value)}>
              <option value="">照原本的</option>
              <optgroup label="常用">{Object.keys(LASTING).map((p) => <option key={p} value={p}>{spelled(p)}</option>)}</optgroup>
              <optgroup label="某一個月">{Array.from({ length: 24 }, (_, i) => monthKey(i + 2)).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</optgroup>
            </select>
          </label>}
          {delivery}</>}
        </div>
      )}
      {editing && <p className="notice screen-only editing" role="status"><strong>正在改資料。</strong>點格子就能改；點數字或圖，會列出那幾筆。</p>}
      {span && <Hint className="hint screen-only">現在只看 {span.text}（依「{cutBy.join('、')}」），印出來也是。同事看到的不變，<button className="link" onClick={() => setWhen('')}>回到原本的設定</button></Hint>}
      {editable && (noting || query.config.note) ? <Note autoFocus={noting} value={query.config.note ?? ''} onSave={(note) => onConfig({ note: note || undefined })} /> : query.config.note && <p className="report-note">{query.config.note}</p>}
      {lost && <Hint>有些數字用到你看不到的欄位，沒有列出來。</Hint>}
      {!tiles.length && <Hint>這一頁還是空的。{editable && `按「${phone ? '放進圖或清單' : '放進數字、圖或清單'}」，挑選要放在一起看的內容。`}</Hint>}
      {numbers.length > 0 && <div className="tiles-numbers">{numbers.map(block)}</div>}
      {blocks.length > 0 && <div className="tiles">{blocks.map(block)}</div>}
      {!blocks.length && editable && <button className="tile tile-empty" onClick={onNewChart}>＋ 畫第一張圖</button>}
    </div>
    {editing && rows && <EditRows key={rows.name} table={rows.table} query={{ config: rows.config, search: '', version, within: rows.within }} name={rows.name} first={rows.first} onEdit={onEdit!} onClose={() => setRows(null)} />}
    {paper?.look && <ReportPrint page={() => page.current} lists={tiles.some(({ tile }) => tile.list)} rows={paper.rows} onRows={(rows) => setPaper({ ...paper, rows })} onClose={() => setPaper(null)} onPrint={(zoom) => { setPaper({ ...paper, zoom, look: false }); print() }} />}
    {chosen && (chosen.tile.fields ?? seen[chosen.i]) && <FieldsDialog table={chosen.t} view={chosen.view} picked={chosen.tile.fields ?? seen[chosen.i]} onClose={() => setChoosing(null)} onSave={(fields) => save(saved.with(chosen.i, { ...chosen.tile, fields }))} />}
    {labelled && <LabelDialog days={dates(labelled.t)} tile={labelled.tile} number={isNumber(labelled)} usual={usualTitle(labelled.t, labelled.view, labelled.tile.total)} onClose={() => setLabelling(null)} onSave={(tile) => save(saved.with(labelled.i, tile))} />}
    {editable && adding && (
      <aside className="tile-picker" aria-label="放進數字、圖或清單">
        <header><h2>要放什麼？</h2><button onClick={() => setAdding(false)}>放好了</button></header>
        {!query.config.note && !noting && <button className="tile-words" onClick={() => setNoting(true)}>＋ 寫一段說明</button>}
        <Picker table={table} tables={tables} tiles={saved} onToggle={add} onNewChart={onNewChart!} onNewPlan={onNewPlan ?? null} onNewList={onNewList!} />
      </aside>
    )}
    </>
  )
}

/** 最上面的說明，離開輸入框就存好。 */
function Note({ value, onSave, autoFocus }: { autoFocus: boolean; value: string; onSave: (note: string) => void }) {
  const [text, setText] = useState(value)
  return <textarea autoFocus={autoFocus} className="report-note" aria-label="說明" rows={1} maxLength={5000} placeholder="在這裡寫一段說明，例如這個月的重點（可以不寫）" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() !== value) onSave(text.trim()) }} />
}

function TileMenu({ name, items }: { name: string; items: (false | { text: string; hint?: string; run: () => void })[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="anchor tile-menu">
      <button className="icon" aria-label={`「${name}」的選項`} aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && <Popover onClose={() => setOpen(false)} className="menu">
        {items.map((m) => m && <MenuItem key={m.text} text={m.text} hint={m.hint} onClick={() => { setOpen(false); m.run() }} />)}
      </Popover>}
    </div>
  )
}

/** 沒有跟著整份報告換時間的，要寫出來，才不會誤會。 */
const Kept = ({ text }: { text: string }) => <p className="hint">{text}</p>

function ChartTile({ version, onEdit, editing, numbers, during, span, day, title, table, view, tables, onVisit, home }: { version: number; onEdit?: Edit; editing: boolean; numbers?: boolean; during?: Tile['during']; span: Span | null; day?: Field; title?: string; table: Table; view: View; tables: Table[]; onVisit: LayoutProps['onVisit']; home: boolean }) {
  const config = clean(view.config, table)
  const by = table.fields.find((f) => f.name === config.by)
  // 每個月一格的圖只看一個月就剩一格，看不出變化，所以照樣畫全部。
  const each = { day: 0, week: 0, month: 1, quarter: 3, year: 12 }[config.chart?.every ?? 'month'], trend = !!span && !!by && (by.kind === 'date' || by.kind === 'datetime') && (each >= span.months || !!config.chart?.years)
  const own = ownTime(table, during)
  const within = useMemo(() => (span && day && !trend ? inside(day, span) : own && !span ? inside(own.day, own) : undefined), [span?.from, span?.to, day, trend, own?.day, own?.from, own?.to])
  // 打開來也要是同一段時間，數字才會和報告上的一樣。
  const open = () => onVisit(table.name, view.id, within && { name: title ?? view.name, when: span ? span.text : own!.text, within: own && !span ? [{ field: own.day.name, op: 'during', value: during!.value }] : within })
  // 圖上沒有日期的，要寫明算的是哪段時間，才不會把好幾年的合計看成今年的。
  const loose = !!by && by.kind !== 'date' && by.kind !== 'datetime' && dates(table).length > 0 && !config.filters.some((f) => dates(table).some((d) => d.name === f.field))
  return (
    <>
      <h2><button className="link" title="打開這張圖" onClick={open}>{title ?? view.name}</button>{!home && <span className="hint">{table.name}</span>}</h2>
      {by && config.chart ? (
        <Chart name={view.name} table={table} by={by} fields={[]} onEdit={onEdit} editing={editing} query={{ config, search: '', version, within }} tables={tables} onVisit={onVisit} onNewChart={null}
          onOpen={() => {}} onAdd={() => {}} onChange={async () => {}} onShift={async () => {}} onConfig={() => {}} onSmall={open} smallNumbers={numbers} />
      ) : <Hint>{table.partial ? '這張圖用到你看不到的欄位，所以畫不出來。' : '這張圖用的欄位已經不能用了，打開它重新選擇。'}</Hint>}
      {!span && own ? <Kept text={`只算${own.text}。`} /> : !span && loose && <Kept text="算的是全部時間。" />}
      {span && by && !within && <Kept text={trend ? '這張看的是每段時間的變化，所以仍然畫全部。' : '這張表沒有日期，所以仍然是全部。'} />}
    </>
  )
}

/** 離目標或上限還有多少，直接寫出來。 */
function GoalLine({ goal, now, money, text }: { /** 錢的上限叫預算。 */ money: boolean; goal: Goal; now: number; text: (v: number) => string }) {
  return (
    <span className="goal" data-over={goal.kind === 'most' && now > goal.value || undefined}>
      {goal.value > 0 && <span className="goal-bar" aria-hidden><i style={{ width: `${Math.min(100, Math.max(0, now / goal.value * 100))}%` }} /></span>}
      {goalText(goal, now, money, text)}
    </span>
  )
}

function LabelDialog({ days, tile, number, usual, onClose, onSave }: { days: Field[]; tile: Tile; number: boolean; usual: string; onClose: () => void; onSave: (tile: Tile) => void }) {
  const [title, setTitle] = useState(tile.title ?? ''), [unit, setUnit] = useState(tile.unit ?? '')
  const [time, setTime] = useState(tile.during ? `${tile.during.value}:${tile.during.field}` : '')
  const [kind, setKind] = useState<Goal['kind'] | ''>(tile.goal?.kind ?? ''), [value, setValue] = useState(tile.goal ? String(tile.goal.value) : '')
  // 從試算表或文件貼過來的數字常有逗號。
  const goal = Number(value.replaceAll(/[,，\s]/g, '')), bad = kind !== '' && (!value.trim() || !Number.isFinite(goal))
  return (
    <Dialog title={number ? '標題、時間、單位或預算' : days.length ? '標題與時間' : '改標題'} onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        const { title: _, unit: __, goal: ___, during: ____, ...rest } = tile
        const [value_ = '', ...on] = time.split(':')
        onSave({ ...rest, ...(time && { during: { field: on.join(':'), value: value_ } }), ...(title.trim() && { title: title.trim() }), ...(unit.trim() && { unit: unit.trim() }), ...(kind && { goal: { kind, value: goal } }) })
        onClose()
      }}>
        <label>標題<input autoFocus maxLength={60} value={title} placeholder={usual} onChange={(e) => setTitle(e.target.value)} /></label>
        <p className="hint">大家看到的報告也會跟著改。</p>
        {number && <label>單位<input maxLength={20} value={unit} placeholder="例如 元（未稅）" onChange={(e) => setUnit(e.target.value)} /></label>}
        {days.length > 0 && <label>算哪段時間<select value={time} onChange={(e) => setTime(e.target.value)}>
          <option value="">全部時間</option>
          {days.map((f) => <optgroup key={f.name} label={`依「${f.name}」`}>{PERIODS.map((p) => <option key={p} value={`${p}:${f.name}`}>{p}{days.length > 1 && `（${f.name}）`}</option>)}</optgroup>)}
        </select></label>}
        {number && <>
          <label>目標或預算<select value={kind} onChange={(e) => setKind(e.target.value as Goal['kind'] | '')}>
            <option value="">沒有</option><option value="least">目標：至少要到</option><option value="most">預算或上限：不能超過</option>
          </select></label>
          {kind && <label>{kind === 'least' ? '至少要到多少' : '不能超過多少'}<input autoFocus={!tile.goal} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>}
          {bad && value.trim() && <p className="error" role="alert">請只填數字，例如 40000。</p>}
        </>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={bad}>儲存</button></div>
      </form>
    </Dialog>
  )
}

/** 清單列哪些欄位：自己挑過的，或照這個檢視的順序取前六個。 */
function listFields(table: Table, view?: View, picked?: string[]) {
  const order = view?.config.order ?? table.layout.order ?? [], hidden = view?.config.hidden ?? []
  const rank = (name: string) => { const i = order.indexOf(name); return i < 0 ? Infinity : i }
  const sorted = table.fields.filter((f) => (picked ? picked.includes(f.name) : !hidden.includes(f.name) && !f.primaryKey)).toSorted((a, b) => (rank(a.name) === rank(b.name) ? 0 : rank(a.name) - rank(b.name)))
  return picked ? sorted : sorted.slice(0, 6)
}

function FieldsDialog({ table, view, picked, onClose, onSave }: { table: Table; view?: View; picked?: string[]; onClose: () => void; onSave: (fields: string[]) => void }) {
  const [names, setNames] = useState(() => listFields(table, view, picked).map((f) => f.name))
  return (
    <Dialog title="這份清單要列哪些欄位？" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSave(names); onClose() }}>
        {table.fields.filter((f) => !f.primaryKey).map((f) => (
          <label key={f.name} className="toggle"><input type="checkbox" checked={names.includes(f.name)} onChange={(e) => setNames(e.target.checked ? [...names, f.name] : names.filter((n) => n !== f.name))} />{f.name}</label>
        ))}
        {names.length > 7 && <Hint>超過 7 個時，印在紙上每一欄會很窄。</Hint>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!names.length}>儲存</button></div>
      </form>
    </Dialog>
  )
}

function ListTile({ version, onEdit, during, span, day, title, table, view, picked, seen, limit, onVisit }: { version: number; onEdit?: Edit; during?: Tile['during']; span: Span | null; day?: Field; title?: string; table: Table; view?: View; picked?: string[]; /** 實際列出來的欄位，挑欄位時才會和看到的一樣。 */ seen: (names: string[]) => void; limit: number; onVisit: LayoutProps['onVisit'] }) {
  const config = view ? clean(view.config, table) : emptyConfig()
  const own = ownTime(table, during)
  const asked = limit === ON_SCREEN ? ON_SCREEN + 4 : limit
  // 印的時候只列幾筆，沒有另外排序的就列最近的，不然會剩下最舊的。
  const newest = limit < ON_SCREEN || (limit > ON_SCREEN && limit < ON_PAPER) ? !config.sorts.length && !config.group && day : undefined
  const { page, error, fresh } = useRows(table, { config: newest ? { ...config, sorts: [{ field: newest.name, desc: true }] } : config, search: '', version }, span && day ? inside(day, span) : own && !span ? inside(own.day, own) : [], asked)
  // 只差幾筆就全部列出來，不要為了一兩筆寫「只列出前 8 筆」。
  const most = page && page.total <= asked ? asked : limit
  const paintRow = usePaint(table)
  const fields = listFields(table, view, picked)
  // 沒有特別挑的時候，列出來的每一筆都沒填的欄位只是空白，不列。
  const shown = page && !picked ? fields.filter((f) => f.name === table.labelField || page.rows.some((r) => ![null, undefined, ''].includes(r.values[f.name] as null))) : fields
  useEffect(() => { if (page || error) seen(shown.map((f) => f.name)) })
  const within = span && day ? inside(day, span) : own && !span ? inside(own.day, own) : []
  // 只列一段時間的，打開來也要是同樣那幾筆。
  const open = () => onVisit(table.name, view?.id, within.length ? { name: title ?? view?.name ?? table.name, within: own && !span ? [{ field: own.day.name, op: 'during', value: during!.value }] : within } : undefined)
  const { tables } = useContext(LinkedTables), partly = partsOf(table, tables).filter((f) => shown.includes(f))
  const loading = !page || !fresh || page.rows.length < Math.min(page.total, most)
  return (
    <div data-loading={loading && !error || undefined}>
      <h2><button className="link" title="打開這份清單" onClick={open}>{title ?? view?.name ?? table.name}</button><span className="hint">{page && `${page.total.toLocaleString()} 筆`}</span></h2>
      {onEdit && view && view.config.filters.length > 0 && <Hint className="hint screen-only">這裡只列「{view.name}」。要改別筆，點上面的數字或圖，就會列出來。</Hint>}
      {error && <p className="error" role="alert">{error}</p>}
      {page && page.total > 0 && (
        <table>
          <thead><tr>{shown.map((f) => <th key={f.name} data-kind={f.kind} data-main={f.name === table.labelField || undefined}>{fullName(f)}</th>)}</tr></thead>
          <tbody>{page.rows.slice(0, most).map((row, i) => {
            const painted = paintRow(row)
            return <tr key={row.id ?? i} onClick={onEdit ? undefined : open}>{shown.map((f) => { const { base, chip } = cellPaint(f, row, painted); return <td key={f.name} data-kind={f.kind} data-label={fullName(f)} data-main={f.name === table.labelField || undefined} {...tint(base)}>{onEdit ? <EditCell table={table} field={f} row={row} mark={chip} onEdit={onEdit} /> : <Cell field={f} row={row} terms={[]} due={false} mark={chip} />}</td> })}</tr>
          })}</tbody>
        </table>
      )}
      {page && (table.limit ? <Kept text="只列你看得到的，不是全部。" /> : partly.length > 0 && <Kept text={`${partly.map((f) => `「${f.name}」`).join('、')}只算你看得到的資料。`} />)}
      {own && !span && <Kept text={`只列${own.text}。`} />}
      {span && !day && <Kept text="這張表沒有日期，所以仍然是全部。" />}
      {page && page.total > most && <Hint>{newest ? `依「${newest.name}」只列出最近的 ${limit} 筆` : `只列出前 ${limit} 筆`}{limit === ON_SCREEN ? page.total <= ON_PAPER ? '，印出來會全列' : `，印出來時會列 ${ON_PAPER} 筆` : ''}。</Hint>}
    </div>
  )
}

/** 這一格自己設定的時間；欄位已經不在就當作沒有。 */
function ownTime(table: Table, during: Tile['during']) {
  const day = during && table.fields.find((f) => f.name === during.field), range = during && periodRange(during.value, dayKey(new Date()))
  return day && range ? { day, ...range, text: spelled(during.value) } : null
}

/** 都是每月 1 日，不會碰到閏年的 2 月 29 日。 */
const yearBack = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`
type Amount = string | number | null
function NumberTile({ version, onRows, span, usualDay, tile, table, view, total, during, whole, onVisit }: { version: number; /** 改資料時，按下去列出底下的那幾筆。 */ onRows?: (config: ViewConfig, within: Filter[], title: string) => void; span: Span | null; usualDay?: Field; tile: Tile; /** 旁邊有只算一段時間的，這個要寫明是全部。 */ whole?: boolean; table: Table; view?: View; total?: Tile['total']; during?: Tile['during']; onVisit: LayoutProps['onVisit'] }) {
  const field = total && table.fields.find((f) => f.name === total.field), { tables } = useContext(LinkedTables)
  const config = { ...(view ? clean(view.config, table) : emptyConfig()), sorts: [] }
  const totals = total && field ? { [total.field]: total.op } : undefined
  const own = during && table.fields.find((f) => f.name === during.field)
  // 整份換了時間，就不看這個數字原本的那段時間。
  const day = span ? own ?? usualDay : own
  const period = !day ? '' : span ? span.text : spelled(during!.value)
  const within: Filter[] = !day ? [] : span ? inside(day, span) : [{ field: day.name, op: 'during', value: during!.value }]
  const { page, error } = useRows(table, { config, search: '', version }, within, 1, undefined, totals)
  const amount = (p: RowPage): Amount => (field ? p.totals[total!.field] ?? null : p.total) as Amount
  const written = (v: Amount) => (v === null ? '－' : field ? numberText(String(Number(Number(v).toFixed(2))), noStars(field.look)) : Number(v).toLocaleString())
  const before = !day ? undefined : span ? span.before : BEFORE[during!.value] ? { ...periodRange(during!.value, dayKey(new Date()), -1)!, text: BEFORE[during!.value]! } : undefined
  // 主管常問「跟去年同月比呢」；有去年的資料就一起寫出來。
  const now = !day ? null : span ?? periodRange(during!.value, dayKey(new Date()))
  const months = span ? span.months : LASTING[during?.value ?? ''] ?? 0
  const lastYear = now && [1, 3].includes(months) ? { from: yearBack(now.from), to: yearBack(now.to), text: months === 1 ? `去年 ${Number(now.from.slice(5, 7))} 月` : '去年同一季' } : undefined
  // 一個月的預算不能拿來和一季的花費比。
  const fair = !span || (during ? LASTING[during.value] === span.months : !day)
  // 和卡片上寫的一樣，打開後才認得是哪一個。
  const called = tile.title ? `${tile.title}${day ? /（.*）$/.exec(period)?.[0] ?? (span ? `（${period}）` : '') : ''}` : `${period && `${period} `}${usualTitle(table, view, field && total)}`
  return (
    <button onClick={() => (onRows ? onRows(config, within, `${period ? `${period} ` : ''}${tile.title ?? usualTitle(table, view, field && total)}`) : onVisit(table.name, view?.id, within.length || field ? { name: called, within, ...(field && { total: total! }) } : undefined))} title={onRows ? '列出這幾筆來改' : '打開看是哪些資料'}>
      <span className="hint">{tile.title ? called : <>{day ? `${period}　` : (whole || span) && '全部　'}{!view && field ? <><span className="tile-of">{table.name}的</span>{usualTitle(table, view, field && total).slice(table.name.length + 1)}</> : usualTitle(table, view, field && total)}</>}</span>
      <strong data-warn={!!view?.config.remind && !!page?.total || undefined}>{error ? '讀不到' : !page ? '…' : field && amount(page) === null ? <b className="no-value">還沒有資料</b> : fitted(written(amount(page)))}{page && !error && (tile.unit || !field) && <small> {tile.unit ?? '筆'}</small>}</strong>
      {page && !error && (table.limit ? <span className="hint partial">只算你看得到的{field ? ` ${page.total.toLocaleString()} 筆` : ''}</span> : field && isPart(table, field, tables) && <span className="hint partial">只算你看得到的資料</span>)}
      {onRows && <span className="tile-lists-it">列出這幾筆來改 ›</span>}
      {tile.goal && fair && page && <GoalLine goal={tile.goal} now={Number(amount(page) ?? 0)} money={isMoneyTile(tile, field)} text={(v) => `${written(v)}${tile.unit ? ` ${tile.unit}` : field ? '' : ' 筆'}`} />}
      {before && day && <Before {...{ table, config, totals, day, version }} range={before} before={before.text} now={page && amount(page)} amount={amount} text={written} />}
      {lastYear && day && <Before {...{ table, config, totals, day, version }} quiet range={lastYear} before={lastYear.text} now={page && amount(page)} amount={amount} text={written} />}
    </button>
  )
}

/** 金額長到方塊放不下時縮小字，不截斷也不超出去；一個字大約是字級的 0.62 倍寬。 */
const fitted = (text: string) => <b data-long={text.length > 12 || undefined} style={{ '--long': Math.max(1, [...text].length) } as React.CSSProperties}>{text}</b>

/** 比前一段時間多還是少，直接寫出來，不必自己減。 */
function Before({ version, quiet, table, config, totals, day, before, range, now, amount, text }: {
  /** 沒有資料可以比就什麼都不寫。 */
  quiet?: boolean; version: number
  table: Table; config: ViewConfig; totals?: Arrangement['totals']; day: Field; before: string; range: { from: string; to: string }
  now: Amount; amount: (page: RowPage) => Amount; text: (v: Amount) => string
}) {
  const { page } = useRows(table, { config, search: '', version }, inside(day, range), 1, undefined, totals)
  const old = page && amount(page)
  if (quiet && !page?.total) return null
  if (!page || now === null) return <span className="hint">{page ? old === null ? `${before.trim()}也沒有` : `${before.trim()} ${text(old)}` : '…'}</span>
  if (old === null) return <span className="hint">{before.trim()}沒有資料</span>
  const diff = Number((Number(now) - Number(old)).toFixed(2))
  return <span className="before">{diff === 0 ? `和${before}一樣` : `比${before}${diff > 0 ? '多' : '少'} ${text(Math.abs(diff))}`}{diff !== 0 && <span className="hint">（{before.trim()} {text(old)}）</span>}</span>
}

function Picker({ table, tables, tiles, onToggle, onNewChart, onNewPlan, onNewList }: { onNewPlan: (() => void) | null; onNewList: NonNullable<LayoutProps['onNewList']>; table: Table; tables: Table[]; tiles: Tile[]; onToggle: (tiles: Tile[]) => void; onNewChart: () => void }) {
  const [of, setOf] = useState(table.name)
  const [total, setTotal] = useState<Tile['total']>()
  const chosen = tables.find((t) => t.name === of) ?? table
  const at = (t: Table, v: View | undefined, list = false) => tiles.findIndex((x) => x.table === t.name && x.view === v?.id && !x.total && (!x.during || list || v?.kind === 'chart') && !!x.list === list)
  const sorted = [table, ...tables.filter((t) => t !== table)]
  /** 同一頁的其他圖只算今年時，新放進來的也一樣，數字才對得起來。 */
  const thisYear = (t: Table) => tiles.find((x) => x.table === t.name && x.view && !x.list && x.during?.value === '今年')?.during
  const box = (t: Table, v: View | undefined, list = false) => (
    <label className="toggle" key={v?.id ?? `:${t.name}`}><input type="checkbox" checked={at(t, v, list) >= 0} onChange={(e) => { const tile = { table: t.name, ...(v && { view: v.id }), ...(list && { list }), ...(v?.kind === 'chart' && !v.config.chart?.years && thisYear(t) && { during: thisYear(t) }) }; onToggle(!e.target.checked ? tiles.toSpliced(at(t, v, list), 1) : v?.kind === 'chart' ? withChart(tiles, tile) : [...tiles, tile]) }} />
      {v ? `${v.name}${v.kind === 'grid' && !list ? '：總共幾筆' : ''}` : `${t.name}的全部資料`}{v && t !== table && <span className="hint">{t.name}</span>}</label>
  )
  const views = (kind: string) => sorted.flatMap((t) => t.views.filter((v) => v.kind === kind && !v.mine).map((v) => [t, v] as const))
  const charts = views('chart').map(([t, v]) => box(t, v)), saved = views('grid')
  const days = dates(chosen)
  const parts = sorted.flatMap((t) => t.fields.filter((f) => f.kind === 'select' && f.options?.length).map((f) => ({ t, f })))
  const [part, setPart] = useState(''), [busy, setBusy] = useState(false)
  // 選項的值是「哪段時間:哪個日期欄位」。
  const [when, setWhen] = useState('')
  const [period, ...rest] = when.split(':')
  const during = period ? { field: rest.join(':'), value: period } : undefined
  const there = tiles.some((x) => x.table === of && x.view === undefined && !x.list && JSON.stringify([x.total, x.during]) === JSON.stringify([total, during]))
  return (
    <>
      <strong>圖表</strong>
      {charts}
      <button className="link" onClick={onNewChart}>＋ 用「{table.name}」畫一張新的圖</button>
      {onNewPlan && <button className="link" onClick={onNewPlan}>＋ 還沒有資料，直接在圖上拖出每個月的數字</button>}
      <strong>一份清單</strong>
      <div className="tile-lists">
        {saved.map(([t, v]) => box(t, v, true))}
        {sorted.map((t) => box(t, undefined, true))}
      </div>
      {parts.length > 0 && (
        <div className="tile-new">
          <select aria-label="只列哪一種" value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">只列某一種，例如還沒完成的</option>
            {parts.map(({ t, f }) => <optgroup key={`${t.name}/${f.name}`} label={`${t.name}的「${f.name}」`}>
              {f.options!.map((o) => <option key={o} value={JSON.stringify([t.name, f.name, 'is', o])}>{f.name}是「{o}」</option>)}
              {f.options!.length > 2 && f.options!.map((o) => <option key={o} value={JSON.stringify([t.name, f.name, 'isNot', o])}>{f.name}不是「{o}」</option>)}
            </optgroup>)}
          </select>
          <button disabled={!part || busy} onClick={() => {
            const [into, field, op, value] = JSON.parse(part) as [string, string, 'is' | 'isNot', string]
            setBusy(true)
            void onNewList(into, `${field}${op === 'is' ? '是' : '不是'}${value}`, { field, op, value }).finally(() => { setBusy(false); setPart('') })
          }}>放進來</button>
        </div>
      )}
      <strong>一個數字</strong>
      <div className="tile-new">
        <select aria-label="哪一張表" value={of} onChange={(e) => { setOf(e.target.value); setTotal(undefined); setWhen('') }}>{sorted.map((t) => <option key={t.name}>{t.name}</option>)}</select>
        <MeasureSelect table={chosen} value={total} onChange={setTotal} />
        {days.length > 0 && <select aria-label="哪段時間" value={when} onChange={(e) => setWhen(e.target.value)}>
          <option value="">全部時間</option>
          {days.map((f) => <optgroup key={f.name} label={`依「${f.name}」`}>{PERIODS.map((p) => <option key={p} value={`${p}:${f.name}`}>{p}{days.length > 1 && `（${f.name}）`}</option>)}</optgroup>)}
        </select>}
        <button disabled={there} onClick={() => onToggle([...tiles, { table: of, ...(total && { total }), ...(during && { during }) }])}>{there ? '已經放了' : '放進來'}</button>
      </div>
      {saved.length > 0 && saved.map(([t, v]) => box(t, v))}
    </>
  )
}
