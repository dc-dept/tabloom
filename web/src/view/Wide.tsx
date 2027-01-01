import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { isBorrowed, type CellValue, type Change, type ChartKey, type ChartPick, type Every, type Field, type Row, type RowPage, type Table, type WideCell, type WideConfig, type WideEdit, type WidePage } from '../../../shared/types.ts'
import { pieceField, setTitle, sharedUnit, spelled, splitSet, unitText } from '../../../shared/row/sets.ts'
import { nextKey, periodKey, unitsOf, wideFields, whyNoAdd, type Unit } from '../../../shared/view/wide.ts'
import { useApi } from '../api.ts'
import { between, dayKey, dayName, parseDay, plusDays, slashed } from './Calendar.tsx'
import { everyText } from './Chart.tsx'
import { EditRows } from './EditRows.tsx'
import { saveSheet } from '../ui/files.ts'
import { canSum } from './fits.ts'
import { copyText, display, groupText } from '../ui/format.ts'
import { follows } from '../../../shared/view/wide.ts'
import { Editable } from './Editable.tsx'
import { Grid, type WideGrid } from './Grid.tsx'
import { Again, type LayoutProps } from './layout.ts'
import { useOrigin } from './origin.ts'
import { usePhone } from '../ui/phone.ts'
import { Roster } from './Roster.tsx'
import { Dialog, Hint, ViewTools } from '../ui/ui.tsx'
import { AddOption, ValueInput } from '../row/ValueInput.tsx'
import { CellPanel } from './CellPanel.tsx'
import { tint, usePaint } from './marks.ts'
import { markText } from './MarksDialog.tsx'
import { WideArrange, WideTable } from './WideSetup.tsx'

// 寬表：把一張長表橫著排開，直接在格子裡改。改的仍然是長表的一筆一筆，所以同一張表可以有好幾種排法。

/** 一頁幾列；多的往後翻。 */
const PAGE = 100

export const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'
export type Keys = (string | null)[]
export const joinKeys = (keys: Keys) => JSON.stringify(keys)
const here = () => dayKey(new Date())

/** 欄與列的標題。同一年的只寫月份或日期，一欄才不會很寬。 */
export function axisText(f: Field, { key, label }: ChartKey, every: Every, all: Keys): string {
  if (key === null || !isDay(f)) return groupText(f, key, label)
  const oneYear = all.every((k) => k === null || k.slice(0, 4) === key.slice(0, 4))
  // 跨年的那一週也看得出是哪一天，不必每一欄都寫年份。
  const days = all.filter((k) => k !== null).toSorted()
  if (every === 'day' && days.length && between(days[0]!, days.at(-1)!) < 300) return dayName(key)
  if (!oneYear || f.look?.style === 'roc') return everyText(key, every, f)
  const [, m, d] = key.split('-').map(Number)
  return every === 'month' ? `${m} 月` : every === 'day' ? dayName(key) : every === 'week' ? `${m}/${d} 起` : everyText(key, every, f)
}

/** 正在看的這一頁，以及現在再讀一次。 */
export function useWide(table: Table, { config, search, version, within }: LayoutProps['query'], wide: WideConfig, more: { sheet?: string | null; at?: string; offset: number; limit?: number }) {
  const api = useApi(), again = useContext(Again)
  const shape = JSON.stringify([wide.rows, wide.column, wide.cells, wide.every, wide.blocks, wide.sheet])
  // 換了排法、新的還沒讀到時，舊的那一頁欄和列都對不上，不能拿來畫。
  const [held, setHeld] = useState<{ shape: string; page: WidePage } | null>(null), [error, setError] = useState('')
  const page = held?.shape === shape ? held.page : null
  // 先問的可能後到：比畫面上的還早問的就不要了，不然剛寫好的會變回舊的。
  const asked = useRef(0), shown = useRef(0), turns = useRef(new WeakMap<WidePage, number>())
  const setPage = (p: WidePage) => { const turn = turns.current.get(p) ?? 0; if (turn >= shown.current) { shown.current = turn; setHeld({ shape, page: p }) } }
  const { match, filters } = config
  const body = JSON.stringify({ match, filters, within, search, wide, limit: PAGE, ...more })
  const read = useCallback(async (signal?: AbortSignal) => { const turn = ++asked.current, p = await api.wide(table.name, JSON.parse(body), signal); turns.current.set(p, turn); return p }, [api, table.name, body])
  useEffect(() => {
    const abort = new AbortController()
    read(abort.signal).then((p) => { setPage(p); setError('') }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table, body, version, again])
  /** 這一頁比那一頁早問的。 */
  const older = (a: WidePage, b: WidePage) => (turns.current.get(a) ?? 0) < (turns.current.get(b) ?? 0)
  return { page, setPage, error, read, body, older }
}

/** 要寫進哪一格。page 是改的時候看到的內容，用來發現同事剛改過。 */
export interface Put { keys: Keys; column: string | null; field: string; value?: CellValue; text?: string; label?: string | null; /** 已經有了，再多一筆。 */ more?: boolean; page: WidePage }
/** 說出放進去幾格；沒有就安靜地存。 */
type Done = ((count: number) => string) | undefined

const cellAt = (page: WidePage, keys: Keys, column: string | null): WideCell | null => {
  const at = joinKeys(keys), line = page.lines.find((l) => joinKeys(l.keys.map((k) => k.key)) === at), i = page.columns.findIndex((c) => c.key === column)
  return line && i >= 0 ? line.cells[i]! : null
}
const spotOf = (p: Pick<Put, 'keys' | 'column' | 'field'>) => JSON.stringify([p.keys, p.column, p.field])

export function Wide(props: LayoutProps) {
  const { table, query } = props, wide = query.config.wide, found = wideFields(table, wide)
  const units = useMemo(() => (wide && found ? unitsOf(table, wide, found.cells) : []), [table, wide])
  // 寫在同一格的排在一起。
  const parts = found && { ...found, cells: units.flatMap((u) => u.pieces.map((p) => p.of)) }
  if (!wide || !parts) {
    return <div className="empty"><h2>這個寬表原本使用的欄位{table.partial ? '沒有開放給你' : '已經不能用了'}</h2><p>請重新選要怎麼排。</p><WideArrange table={table} value={wide} onReload={props.onReload} onChange={(next) => props.onConfig({ wide: next })} /></div>
  }
  return <Sheet key={joinKeys([table.name, props.name])} {...props} wide={wide} parts={parts} units={units} />
}

/** 上次看到哪一段時間、哪一頁；換到別的畫面再回來不必重翻。 */
const left = new Map<string, { at?: string; sheet?: string | null }>()

export interface SheetProps extends LayoutProps { wide: WideConfig; parts: NonNullable<ReturnType<typeof wideFields>>; /** 格子裡由左到右有哪幾格。 */ units: Unit[] }

function Sheet(props: SheetProps) {
  const { table, query, wide, parts, onWriting, onWritten, onTrouble, onOpen, onAdd } = props, { rows: leads, column, cells } = parts
  const api = useApi(), phone = usePhone(), every: Every = wide.every ?? 'month'
  const place = `${table.name}\0${props.name}`, was = left.get(place)
  const [at, setAt] = useState(was?.at ?? here()), [sheet, setSheet] = useState<string | null | undefined>(was?.sheet), [offset, setOffset] = useState(0)
  useEffect(() => { left.set(place, { at, sheet }) }, [at, sheet])
  const span = isDay(column) ? wide.span : undefined
  const { page, setPage, error, read, body, older } = useWide(table, query, wide, { ...(wide.sheet && sheet !== undefined && { sheet }), ...(span && { at }), offset })
  useEffect(() => { setOffset(0) }, [JSON.stringify([query.config.filters, query.search, wide, sheet])])
  const sheetField = table.fields.find((f) => f.name === wide.sheet), onSheet = page?.sheets ? page.sheet ?? null : undefined

  // 還沒有資料的列與欄：先放在畫面上，填了第一格才會存成一筆。
  const [newLines, setNewLines] = useState<ChartKey[][]>([]), [newColumns, setNewColumns] = useState<ChartKey[]>([])
  const layoutKey = joinKeys([...wide.rows, wide.column, String(sheet)])
  useEffect(() => { setNewLines([]); setNewColumns([]) }, [layoutKey])

  // 寫入一個接一個；連續改的先記在畫面上（overlay），等存好、讀到新的內容再換掉。
  const [overlay, setOverlay] = useState<ReadonlyMap<string, Put>>(new Map())
  const waiting = useRef<{ put: Put; done: Done }[]>([]), sending = useRef(false)
  /** 自己寫過的格子，和寫完讀到的那一頁：接著改時，要用寫完後的內容比對，不然會以為是同事改的。 */
  const mine = useRef<{ page: WidePage; cells: Set<string> } | null>(null)
  const reader = useRef({ read, body })
  reader.current = { read, body }
  /** 條件是「類別是差旅」時，新增的也要是差旅，不然填完就不見了。 */
  const fixed = query.config.match === 'all' ? query.config.filters.flatMap((f) => (f.op === 'is' && f.value && !f.than && ['select', 'person', 'text'].includes(table.fields.find((x) => x.name === f.field)?.kind ?? '') ? [{ field: f.field, value: f.value }] : [])) : []
  const put = async (puts: Put[], done?: Done) => {
    if (!puts.length) return
    setOverlay((o) => new Map([...o, ...puts.filter((p) => !p.more).map((p) => [spotOf(p), p] as const)]))
    waiting.current.push(...puts.map((p) => ({ put: p, done })))
    if (sending.current) return
    sending.current = true
    let finished!: () => void
    onWriting?.(new Promise<void>((done) => { finished = done }))
    while (waiting.current.length) {
      const first = waiting.current[0]!.done, stop = waiting.current.findIndex((w) => w.done !== first), batch = waiting.current.splice(0, stop < 0 ? waiting.current.length : stop)
      const list = [...new Map(batch.map(({ put: p }, i) => [p.more ? `more ${i}` : spotOf(p), p])).values()]
      const edits = list.map((p): WideEdit => {
        const own = mine.current, after = own?.cells.has(joinKeys([...p.keys, p.column])) && older(p.page, own.page) ? own.page : p.page
        const cell = p.more ? null : cellAt(after, p.keys, p.column), row = cell?.count === 1 ? cell.rows[0] : undefined
        return { row: p.keys, column: p.column, field: p.field, ...(p.text !== undefined ? { text: p.text } : { value: p.value ?? null }), seen: row?.id ? { id: row.id, value: row.values[p.field] ?? null } : null, ...(p.more && { more: true }) }
      })
      const from = reader.current
      let undo: Change | null = null, said: string | null = null, trouble = ''
      try {
        const r = await api.changeWide(table.name, { wide, edits, fixed, ...(onSheet !== undefined && { sheet: onSheet }) })
        // 一格都沒有放進去時，沒有東西可以復原，也不說「已貼上 0 格」。
        const put = edits.length - r.rejected - r.skipped - r.taken
        undo = put > 0 ? r.undo : null
        const wrong = r.rejected && `${r.rejected} 格看不懂，沒有放進去：${r.samples.map((s) => `「${s.value}」放不進「${s.field}」`).join('、')}`
        const busy = r.skipped && `${r.skipped} 格剛被同事改過，留著現在的內容`, taken = r.taken && `${r.taken} 格已經有別的資料，沒有蓋掉`
        trouble = [wrong, busy, taken].filter(Boolean).join('；')
        said = first && put > 0 ? first(put) : null
      } catch (e) { trouble = `沒有儲存：${(e as Error).message}` }
      onWritten?.(undo, said)
      const next = await reader.current.read().catch(() => null)
      if (next) {
        // 寫了第二次，前一次寫的也看得到；畫面都換成新的以後，就不必再記著。
        const had = mine.current && list.some((p) => older(p.page, mine.current!.page)) ? mine.current.cells : []
        mine.current = { page: next, cells: new Set([...had, ...list.map((p) => joinKeys([...p.keys, p.column]))]) }
        // 讀的時候換了頁，新的那一頁自己會讀。
        if (from.body === reader.current.body) setPage(next)
        const has = new Set(next.lines.map((l) => joinKeys(l.keys.map((k) => k.key)))), lost = !trouble && !!undo?.remove?.length && from.body === reader.current.body && list.some((p) => (query.config.filters.length > 0 || query.search) && has.has(joinKeys(p.keys)) && !cellAt(next, p.keys, p.column))
        if (lost) trouble = '存好了，不過不符合上面的篩選，所以這裡看不到。'
        setNewLines((all) => all.filter((l) => !has.has(joinKeys(l.map((k) => k.key)))))
        setNewColumns((all) => all.filter((c) => !next.columns.some((x) => x.key === c.key)))
      }
      if (trouble) onTrouble?.(trouble)
      const still = new Set(waiting.current.map((w) => spotOf(w.put)))
      setOverlay((o) => new Map([...o].filter(([k]) => still.has(k) || !list.some((p) => spotOf(p) === k))))
    }
    sending.current = false
    finished()
  }

  const blank = useMemo(() => whyNoAdd(table, parts), [table, wide])
  const all = useMemo(() => {
    const list = [...page?.columns ?? [], ...newColumns.filter((c) => !page?.columns.some((x) => x.key === c.key))]
    return isDay(column) ? list.toSorted((a, b) => (a.key === null ? 1 : b.key === null ? -1 : a.key < b.key ? -1 : 1)) : list
  }, [page, newColumns])
  const columnKeys = all.map((c) => c.key)
  /** 那一格裡的每一筆，在旁邊列出來改。 */
  const [many, setMany] = useState<{ name: string; picks: ChartPick[]; preset: Record<string, CellValue> } | null>(null)
  const presetOf = (keys: Keys, key: string | null): Record<string, CellValue> => Object.fromEntries([...leads.map((f, i) => [f, keys[i]!] as const), [column, key] as const, ...(sheetField && onSheet ? [[sheetField, onSheet] as const] : [])]
    .flatMap(([f, k]) => (f.readonly || k === null ? [] : [[f.name, f.kind === 'checkbox' ? k === 'true' : f.kind === 'datetime' ? onTime(k) : k]])))
  const pickOf = (f: Field, key: string | null, by: Every): ChartPick => ({ field: f.name, key, ...(isDay(f) && { every: by }) })
  const picksOf = (keys: Keys, key: string | null) => [...leads.map((f, i) => pickOf(f, keys[i]!, every)), pickOf(column, key, every), ...(sheetField && onSheet !== undefined ? [pickOf(sheetField, onSheet, 'year')] : [])]
  const openMany = (keys: ChartKey[], key: ChartKey) => setMany({ name: `${keys.map((k, i) => axisText(leads[i]!, k, every, [k.key])).join('・')}，${axisText(column, key, every, columnKeys)}`, picks: picksOf(keys.map((k) => k.key), key.key), preset: presetOf(keys.map((k) => k.key), key.key) })
  const openOne = (id: string) => api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => { if (row) onOpen(row) }, (e: Error) => onTrouble?.(e.message))
  const [asking, setAsking] = useState<'row' | 'column' | null>(null)
  const addColumn = !page || blank && !blank.needs ? null : isDay(column) ? (span ? null : () => {
    const last = columnKeys.filter((k) => k !== null).at(-1), key = last ? nextKey(last, every) : periodKey(here(), every)
    setNewColumns((c) => [...c, { key, label: null }])
  }) : ['text', 'number', 'person'].includes(column.kind) || column.kind === 'link' && (page.columns.length >= 200 || !!wide.only) ? () => setAsking('column') : null
  const nextName = isDay(column) && !span && columnKeys.some((k) => k) ? (() => { const key = nextKey(columnKeys.filter((k) => k !== null).at(-1)!, every); return `＋ ${axisText(column, { key, label: null }, every, [...columnKeys, key])}` })() : '＋ 加一欄'

  const origin = useOrigin()
  /** 下載現在排好的樣子，不是一筆一筆。 */
  const download = async () => {
    if (!page) return
    const lines: WidePage['lines'] = [], { match, filters } = props.query.config, from = await origin(table, { view: { name: props.name }, condition: { match, filters }, search: props.query.search })
    for (let o = 0; o < page.total; o += 500) lines.push(...(await api.wide(table.name, { ...JSON.parse(body), limit: 500, offset: o })).lines)
    const sums = wide.sums ? cells.filter(canSum) : [], name = (c: ChartKey, f: Field) => `${axisText(column, c, every, columnKeys)}${cells.length > 1 ? `・${f.name}` : ''}`
    const head = [...leads.map((f) => f.name), ...page.columns.flatMap((c) => cells.map((f) => name(c, f))), ...sums.map((f) => (sums.length > 1 ? `合計・${f.name}` : '合計'))]
    const kinds = [...leads.map(() => 'text' as const), ...page.columns.flatMap(() => cells.map((f) => (f.kind === 'number' ? 'number' as const : 'text' as const))), ...sums.map(() => 'number' as const)]
    saveSheet(`${table.name} - ${props.name}`, kinds, [head, ...lines.map((l) => [...l.keys.map((k, i) => axisText(leads[i]!, k, every, [k.key, null])), ...l.cells.flatMap((c) => cells.map((f) => textOf(f, c, copyText))), ...sums.map((f) => l.sums[f.name] ?? '')])], from)
  }

  const tools = <div className="chart-tools">
    <WideArrange table={table} value={wide} onReload={props.onReload} onChange={(next) => props.onConfig({ wide: next })} />
    {page && page.lines.length > 0 && !phone && <button className="tool" onClick={() => { void download().catch((e: Error) => onTrouble?.(e.message)) }}>下載這張寬表</button>}
  </div>
  const turn = (n: number) => { const from = periodKey(at, span!); setAt(n > 0 ? nextKey(from, span!) : periodKey(dayKey(plusDays(parseDay(from), -1)), span!)) }
  const heading = span && (() => { const from = periodKey(at, span), to = dayKey(plusDays(parseDay(nextKey(from, span)), -1)); return span === 'year' ? `${from.slice(0, 4)} 年` : span === 'month' ? `${from.slice(0, 4)} 年 ${Number(from.slice(5, 7))} 月` : `${slashed(from)} 到 ${to.slice(5).replace('-', '/')}` })()
  const now = span && { week: '本週', month: '本月', year: '今年' }[span]
  const nameSheet = (k: ChartKey) => axisText(sheetField!, k, 'year', [k.key])
  const bar = (page?.sheets || span) && (
    <div className="wide-bar">
      {span && <div className="wide-turn"><button aria-label="前一段" title="前一段" onClick={() => turn(-1)}>‹</button><h2 aria-live="polite">{heading}</h2><button aria-label="後一段" title="後一段" onClick={() => turn(1)}>›</button>
        <button disabled={periodKey(at, span) === periodKey(here(), span)} onClick={() => setAt(here())}>{now}</button></div>}
      {page?.sheets && page.sheets.length > 0 && (page.sheets.length > (phone ? 3 : 8)
        ? <label>{sheetField!.name}<select value={JSON.stringify(onSheet)} onChange={(e) => setSheet(JSON.parse(e.target.value))}>{page.sheets.map((s) => <option key={String(s.key)} value={JSON.stringify(s.key)}>{nameSheet(s)}</option>)}</select></label>
        : <div className="segments" role="group" aria-label={`看哪一個${sheetField!.name}`}>{page.sheets.map((s) => <button key={String(s.key)} aria-pressed={s.key === onSheet} onClick={() => setSheet(s.key)}>{nameSheet(s)}</button>)}</div>)}
    </div>
  )
  /** 這張寬表上看得到的顏色。 */
  const keys = table.marks.filter((m) => m.row || cells.some((f) => f.name === m.field))
  const inner = { ...props, page: page!, columns: all, columnKeys, newLines, setNewLines, overlay, put, blank, openMany, openOne, presetOf, addColumn, nextName, every, askRow: () => setAsking('row'), span: !!span }
  return (
    <div className="wide-page" data-blocks={wide.blocks || undefined}>
      {!props.paper && (phone ? <div className="wide-tools">{tools}</div> : <ViewTools>{tools}</ViewTools>)}
      {bar}
      {(props.units.some((u) => u.set) || keys.length > 0 && !wide.blocks) && <p className="wide-key">
        {props.units.filter((u) => u.set).map((u) => { const unit = sharedUnit(u.pieces); return <span key={u.key}>{u.set!.name.trim() || '每格'}：<b>{spelled(u.pieces)}</b>{unit && `（${unit}）`}</span> })}
        {!wide.blocks && keys.map((m, i) => <span key={i} className="bit" title={markText(m, table.fields)} {...tint(m.color)}>{m.says ?? markText(m, table.fields)}</span>)}
      </p>}
      {error && <p className="error" role="alert">{error}</p>}
      {wide.blocks && page && <Editable {...props} kind="wide" how="拖到別格改" opens="點一塊改" drag={[...leads.filter((f) => !follows(leads, f)), column]} open={cells} now={{}} />}
      {page && <div className="wide-body">
        {wide.blocks ? <Roster {...inner} /> : props.paper ? <WideTable table={table} wide={wide} page={page} /> : <Cells {...inner} offset={offset} />}
        {many && <EditRows key={JSON.stringify(many.picks)} table={table} query={query} picks={many.picks} name={many.name} first={cells.map((f) => f.name)} onEdit={props.onEdit!} onClose={() => setMany(null)}
          onAdd={table.can.insert ? () => onAdd(many.preset) : undefined} />}
      </div>}
      {page && page.total > PAGE && <p className="wide-pages"><button disabled={!offset} onClick={() => setOffset(offset - PAGE)}>上一頁</button> 第 {(offset + 1).toLocaleString()} 到 {Math.min(page.total, offset + PAGE).toLocaleString()} 列，共 {page.total.toLocaleString()} 列 <button disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>下一頁</button></p>}
      {page && page.left > 0 && <Hint className="hint wide-left">還有 {page.left} 欄太多了沒有列出來，請用篩選縮小範圍。</Hint>}
      {asking && page && <KeyDialog field={asking === 'row' ? leads[0]! : column} column={asking === 'column'} onClose={() => setAsking(null)} onDone={(k) => {
        setAsking(null)
        if (asking === 'row') setNewLines((l) => [...l, [isDay(leads[0]!) && k.key ? { ...k, key: periodKey(k.key.slice(0, 10), every) } : k, ...leads.slice(1).map(() => ({ key: null, label: null }))]])
        else setNewColumns((c) => [...c, k])
      }} />}
    </div>
  )
}
const onTime = (day: string) => { const d = parseDay(day); d.setHours(9); return d.toISOString() }

/** 一格寫出來的字；好幾筆的數字寫加總。 */
export const textOf = (f: Field, cell: WideCell | null, say: (f: Field, row: Row) => string = display) =>
  !cell ? '' : cell.count > 1 && canSum(f) ? say(f, { id: null, values: { [f.name]: cell.sums[f.name] ?? null }, labels: {} }) : cell.rows.map((r) => say(f, r)).filter(Boolean).join('、') + (cell.count > cell.rows.length ? '…' : '')

export type Inner = SheetProps & {
  page: WidePage; columns: ChartKey[]; columnKeys: Keys; every: Every; newLines: ChartKey[][]; setNewLines: React.Dispatch<React.SetStateAction<ChartKey[][]>>
  overlay: ReadonlyMap<string, Put>; put: (puts: Put[], done?: Done) => Promise<void>; blank: ReturnType<typeof whyNoAdd>
  openMany: (keys: ChartKey[], key: ChartKey) => void; openOne: (id: string) => void; presetOf: (keys: Keys, key: string | null) => Record<string, CellValue>
  addColumn: (() => void) | null; nextName: string; askRow: () => void; /** 一次看一段時間。 */ span: boolean
}

/** 列與欄的新名稱；填了第一格才會存。 */
function KeyDialog({ field, column, onClose, onDone }: { field: Field; column: boolean; onClose: () => void; onDone: (key: ChartKey) => void }) {
  const [value, setValue] = useState<CellValue>(null), [label, setLabel] = useState<string | null>(null)
  const text = value === null ? '' : String(value).trim()
  return (
    <Dialog title={column ? `再加一欄「${field.name}」` : `再加一列「${field.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (text) onDone({ key: text, label }) }}>
        <label htmlFor="wide-key">{field.name}</label>
        <ValueInput id="wide-key" autoFocus field={field} value={value} label={label} onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} />
        <Hint>填了裡面的第一格之後才會存起來。</Hint>
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!text}>加進來</button></div>
      </form>
    </Dialog>
  )
}

type Col = { field: Field } & ({ type: 'lead'; at: number } | { type: 'cell'; column: ChartKey; of: Field; index: number; unit: Unit; /** 是那一格的第幾段。 */ at: number } | { type: 'sum'; of: Field })
type Line = Row & { keys: ChartKey[]; line: WidePage['lines'][number] | null }

/** 像 Excel 一樣直接打字、整塊貼上的格子。 */
function Cells({ table, wide, parts, units, page, columns, columnKeys, every, newLines, setNewLines, overlay, put, blank, openMany, openOne, presetOf, addColumn, nextName, onAdd, onTrouble, widths, onWidths, offset, query, span }: Inner & { offset: number }) {
  const { rows: leads, column, cells } = parts, phone = usePhone(), addOption = useContext(AddOption)
  const sums = wide.sums ? cells.filter(canSum) : []
  /** 手機上正在填的那一格。 */
  const [panel, setPanel] = useState<{ line: string; name: string } | null>(null)
  const cols = useMemo((): Col[] => {
    const used = new Set<string>()
    // 不同的欄可能剛好同名（兩個人都叫小明），格子用名稱認，所以加上看不見的字分開。
    const own = (name: string) => { let n = name; while (used.has(n)) n += '\u200b'; used.add(n); return n }
    const plain = (f: Field, name: string): Field => ({ ...f, name: own(name), required: false, note: undefined, lookup: undefined, formula: undefined, rollup: undefined, cell: undefined })
    return [
      ...leads.map((f, at): Col => ({ type: 'lead', at, field: plain(f, f.name) })),
      ...columns.flatMap((c) => { const index = page.columns.findIndex((x) => x.key === c.key); return units.flatMap((unit) => unit.pieces.map(({ of }, at): Col => ({ type: 'cell', column: c, of, unit, at, index, field: pieceField(plain(of, `${axisText(column, c, every, columnKeys)}${cells.length > 1 ? `・${of.name}` : ''}`), sharedUnit(unit.pieces)) }))) }),
      ...sums.map((of): Col => ({ type: 'sum', of, field: { ...plain(of, sums.length > 1 ? `合計・${of.name}` : '合計'), readonly: true } })),
    ]
  }, [table, wide, units, page.columns, columns, every])
  const byName = new Map(cols.map((c) => [c.field.name, c])), fields = cols.map((c) => c.field)
  const lines = useMemo((): Line[] => {
    const known = new Set(page.lines.map((l) => joinKeys(l.keys.map((k) => k.key))))
    const list = [...page.lines.map((line) => ({ keys: line.keys, line })), ...newLines.filter((l) => !known.has(joinKeys(l.map((k) => k.key)))).map((keys) => ({ keys, line: null }))]
    return list.map(({ keys, line }) => {
      const values: Row['values'] = {}, labels: Row['labels'] = {}, plain = keys.map((k) => k.key)
      for (const c of cols) {
        const name = c.field.name
        if (c.type === 'lead') { const k = keys[c.at]!; values[name] = c.field.kind === 'checkbox' ? k.key === 'true' : k.key; labels[name] = k.label; continue }
        if (c.type === 'sum') { values[name] = line?.sums[c.of.name] ?? null; continue }
        const now = overlay.get(spotOf({ keys: plain, column: c.column.key, field: c.of.name })), cell = line?.cells[c.index], one = cell?.count === 1 ? cell.rows[0] : undefined
        values[name] = now ? now.text !== undefined ? typed(c.of, now.text) : now.value ?? null : one?.values[c.of.name] ?? null
        labels[name] = now ? now.label ?? (now.text || null) : one?.labels[c.of.name] ?? null
      }
      return { id: null, key: joinKeys(plain), values, labels, keys, line }
    })
  }, [page, newLines, overlay, cols])
  // 條件看的是長表的那一筆；同一筆只算一次。
  const paintRow = usePaint(table)
  const inks = useMemo(() => new WeakMap<Row, ReturnType<WideGrid['paint']>>(), [lines, paintRow])
  const inkOf = (row: Row) => {
    const had = inks.get(row)
    if (had) return had
    const line = row as Line, ink: ReturnType<WideGrid['paint']> = { cells: {} }, seen = new Map<string | null, ReturnType<typeof paintRow>>()
    if (table.marks.length) for (const c of cols) {
      if (c.type !== 'cell') continue
      const cell = line.line?.cells[c.index], one = cell?.count === 1 ? cell.rows[0]! : null
      if (!one) continue
      let painted = seen.get(c.column.key)
      if (!painted) {
        // 剛改、還沒存好的也算，顏色才會馬上跟著變。
        const now = cols.filter((x) => x.type === 'cell' && x.index === c.index) as (Col & { type: 'cell' })[]
        seen.set(c.column.key, painted = paintRow({ ...one, values: { ...one.values, ...Object.fromEntries(now.map((x) => [x.of.name, line.values[x.field.name] ?? null])) }, labels: { ...one.labels, ...Object.fromEntries(now.flatMap((x) => { const l = line.labels[x.field.name]; return l === undefined ? [] : [[x.of.name, l]] })) } }))
      }
      const { [c.of.name]: color } = painted.cells, says = painted.says?.[c.of.name]
      if (color !== undefined) ink.cells[c.field.name] = color
      if (says) (ink.says ??= {})[c.field.name] = says
      if (painted.row !== undefined) (ink.wash ??= {})[c.field.name] = painted.row
    }
    inks.set(row, ink)
    return ink
  }
  const mates = (c: Col & { type: 'cell' }) => cols.filter((x): x is Col & { type: 'cell' } => x.type === 'cell' && x.column.key === c.column.key && x.unit === c.unit)
  const joinedAt = (field: Field) => { const c = byName.get(field.name); return c?.type === 'cell' && c.unit.pieces.length > 1 ? c : null }
  const isBlank = (v: CellValue | undefined) => v === null || v === undefined || v === ''
  /** 寫在同一格的那幾段，裡面的每一段照內容放得下就好。 */
  const pieceWidth = (c: Col & { type: 'cell' }): number => {
    const said = lines.slice(0, 200).map((l) => { const cell = l.line?.cells[c.index]; const ink = inkOf(l), text = cell && cell.count > 1 ? textOf(c.of, cell) : display(c.field, l); return wideOf(text || ink.says?.[c.field.name] || '—') + (ink.cells[c.field.name] === undefined ? 0 : 0.8) })
    const piece = c.unit.pieces[c.at]!, last = c.at === c.unit.pieces.length - 1, around = wideOf((piece.before ?? '') + (piece.after ?? '') + (last ? unitText(sharedUnit(c.unit.pieces)) : ''))
    const chip = c.of.kind === 'select' ? 18 : c.of.kind === 'person' ? 34 : 0, least = c.of.kind === 'checkbox' ? 34 : c.of.kind === 'number' ? 40 : 64
    // 欄名比內容長時，由最後一段補足。
    const title = last ? wideOf(axisText(column, c.column, every, columnKeys)) * 15 + 30 - mates(c).slice(0, -1).reduce((n, x) => n + pieceWidth(x), 0) : 0
    return Math.round(Math.min(280, Math.max(least, title, Math.max(0, ...said) * 15 + around * 9 + chip + (c.at === 0 || last ? 16 : 8))))
  }
  const synthetic = useMemo((): Table => ({
    ...table, fields: cols.filter((c) => c.type === 'lead').map((c) => c.field), labelField: leads[0]!.name, marks: [], gate: undefined, masked: undefined, primaryKey: null,
    can: { ...table.can, alter: false, delete: false, insert: !blank, update: table.can.update || table.can.insert },
  }), [table, cols, blank])
  /** 放得下這一欄最長的數字；合計在最下面，通常最長。 */
  const numberWidth = (c: Exclude<Col, { type: 'lead' }>) => {
    const say = (n: number | string) => wideOf(display(c.of, { id: null, values: { [c.of.name]: String(n) }, labels: {} })) * 15 + 28, sumOf = (l: WidePage['lines'][number]) => (c.type === 'sum' ? l.sums[c.of.name] : l.cells[c.index]?.sums[c.of.name] ?? l.cells[c.index]?.rows[0]?.values[c.of.name]) as string | null | undefined
    const shown = page.lines.flatMap((l) => { const v = sumOf(l); return v === null || v === undefined ? [] : [say(v) + (c.type === 'cell' && l.cells[c.index]!.count > 1 ? 46 : 0)] })
    const total = sums.includes(c.of) ? say(page.lines.reduce((n, l) => n + Number(sumOf(l) ?? 0), 0).toFixed(c.of.look?.decimals ?? 0)) : 0
    return Math.min(240, Math.max(92, total, ...shown))
  }
  const natural = useMemo(() => Object.fromEntries(cols.map((c) => [c.field.name, c.type === 'lead' ? phone ? leads.length > 1 ? 100 : 112 : Math.min(220, Math.max(100, ...lines.slice(0, 100).map((l) => wideOf(leadText(c.at, l)) * 15 + 34))) : c.type === 'cell' && c.unit.pieces.length > 1 ? pieceWidth(c) : c.field.kind === 'number' ? numberWidth(c) : c.field.kind === 'checkbox' ? 72 : c.field.kind === 'date' ? 118 : 132])), [cols, page])
  // 欄寬記在原本的欄位上：調一欄，放同一種內容的每一欄都一樣寬。
  const sizeOf = (c: Col) => (c.type === 'lead' ? leads[c.at]! : c.of).name
  const grown = { ...natural, ...Object.fromEntries(cols.flatMap((c) => (widths?.[sizeOf(c)] ? [[c.field.name, widths[sizeOf(c)]!]] : []))) }
  const cellOf = (row: Row | undefined, field: Field) => { const c = byName.get(field.name), line = row as Line | undefined; return c?.type === 'cell' && line ? { c, line, cell: line.line?.cells[c.index] ?? null, plain: line.keys.map((k) => k.key) } : null }
  function leadText(i: number, line: Line) { return axisText(leads[i]!, line.keys[i]!, every, [line.keys[i]!.key, null]) }
  const canName = !blank && !leads[0]!.readonly && leads[0]!.kind !== 'checkbox' && !(leads.length === 1 && ['select', 'link'].includes(leads[0]!.kind) && !wide.only)
  /** 新的一列還沒把前面幾欄選好。 */
  const unnamed = (line: Line) => !line.line && leads.some((f, i) => !f.readonly && line.keys[i]!.key === null)
  const why = (row: Row | undefined, field: Field): string | null => {
    const c = byName.get(field.name)!
    if (c.type === 'sum') return '合計是自動加起來的，不能直接改。'
    if (c.type === 'lead') return row && (row as Line).line ? `「${leads[c.at]!.name}」是用來分列的，要改請打開裡面的資料改。` : c.field.readonly ? `「${c.field.name}」會自動帶出來。` : null
    if (!row) return `先在最左邊填好「${leads[0]!.name}」，再填右邊的格子。`
    const at = cellOf(row, field)!
    if (at.cell && at.cell.count > 1) return ''
    if (!table.can.update && !table.can.insert) return at.cell?.count ? '' : '你只能看，不能填。'
    if (c.of.readonly) return `「${c.of.name}」是自動算出來的，不能直接改。`
    if (at.cell?.count) return table.can.update ? null : ''
    if (blank) return blank.needs ? '' : blank.text
    return unnamed(at.line) ? `先選好${leads.filter((f, i) => !f.readonly && at.line.keys[i]!.key === null).map((f) => `「${f.name}」`).join('、')}，才知道要放在哪一列。` : null
  }
  const open = (row: Row, field: Field) => {
    const at = cellOf(row, field)
    if (!at) { const text = why(row, field); if (text) onTrouble?.(text); return }
    if (at.cell && at.cell.count > 1) openMany(at.line.keys, at.c.column)
    else if (at.cell?.rows[0]?.id) openOne(at.cell.rows[0].id)
    else if (table.can.insert && !unnamed(at.line)) onAdd(presetOf(at.plain, at.c.column.key))
  }
  const save = (row: Row | undefined, field: Field, value: CellValue, label?: string | null) => {
    const c = byName.get(field.name)!
    if (c.type === 'lead') {
      if (value === null || value === '') return
      const key: ChartKey = { key: isDay(leads[c.at]!) ? periodKey(String(value).slice(0, 10), every) : String(value).trim(), label: label ?? null }
      const keys = row ? (row as Line).keys.with(c.at, key) : leads.map((_, i) => (i === c.at ? key : { key: null, label: null })), id = joinKeys(keys.map((k) => k.key))
      if (lines.some((l) => l !== row && l.key === id)) return onTrouble?.(`已經有「${keys.map((k, i) => axisText(leads[i]!, k, every, [k.key, null])).join('・')}」這一列了。`)
      setNewLines((all) => (row ? all.map((l) => (joinKeys(l.map((k) => k.key)) === row.key ? keys : l)) : [...all, keys]))
      return
    }
    const at = cellOf(row, field)
    if (at) void put([{ keys: at.plain, column: at.c.column.key, field: at.c.of.name, value: value === '' ? null : value, label, page }])
  }
  const clear = (picked: Row[], columns: Field[]) => {
    const puts = picked.flatMap((row) => columns.flatMap((f): Put[] => { const at = cellOf(row, f); return at && !why(row, f) && at.cell?.count === 1 && row.values[f.name] !== null ? [{ keys: at.plain, column: at.c.column.key, field: at.c.of.name, value: null, page }] : [] }))
    if (puts.length) return void put(puts, puts.length > 1 ? (n) => `已清空 ${n} 格` : undefined)
    const text = picked[0] && columns[0] && why(picked[0], columns[0])
    if (text) onTrouble?.(text)
  }
  const paste = (r: number, c: number, table_: string[][]) => {
    let grid = table_.filter((l, i) => i < table_.length - 1 || l.some((t) => t !== ''))
    const same = (a: string, b: string) => tidy(a) === tidy(b)
    /** 從游標開始往右，一格一格算；寫在同一格的算一格。 */
    const whole: Col[][] = []
    for (const x of cols.slice(c)) { const last = whole.at(-1)?.[0]; if (x.type === 'cell' && last?.type === 'cell' && last.unit === x.unit && last.column.key === x.column.key) whole.at(-1)!.push(x); else whole.push([x]) }
    if (whole[0]?.[0]?.type === 'cell') whole[0] = mates(whole[0][0])
    const today = here(), pick = (to: Col[] | undefined) => (to?.[0]?.type === 'cell' && to.length > 1 ? to[0].unit.pieces : null)
    const tried = grid.flatMap((texts) => texts.flatMap((t, i) => { const pieces = pick(whole[i]); return pieces && t.trim() ? [splitSet(pieces, t, today) !== null] : [] }))
    /** 複製來的一格就有好幾段，例如 Excel 裡寫成「3.6 / 4.2」；不然就是一段一欄。 */
    const joined = tried.filter(Boolean).length * 2 > tried.length
    /** 貼上的第幾欄放到哪幾欄。 */
    let to: (Col[] | undefined)[] = grid[0]?.map((_, i) => (joined ? whole[i] : cols[c + i] && [cols[c + i]!])) ?? []
    const added: ChartKey[][] = [], lost: string[] = [], puts: Put[] = []
    let line = (i: number, _: string[]): Line | undefined => lines[r + i]
    if (cols[c]?.type === 'lead') {
      // 連標題一起複製的，照名稱找欄位，順序不同也放得對。
      const heads = grid[0]!.map((t) => { const x = cols.find((x) => x.type !== 'sum' && same(x.field.name, t)) ?? cols.find((x) => x.type === 'cell' && x.unit.pieces.length > 1 && (same(headOf(x), t) || same(`${axisText(column, x.column, every, columnKeys)}・${setTitle(x.unit.set!, x.unit.pieces)}`, t))); return x && (x.type === 'cell' && !same(x.field.name, t) ? mates(x) : [x]) })
      if (heads.some((h) => h?.[0]!.type === 'cell')) { lost.push(...grid[0]!.filter((t, i) => t.trim() && !heads[i]).map((t) => `「${t}」這一欄`)); to = heads; grid = grid.slice(1) }
      const at = to.flatMap((x, i) => (x?.[0]!.type === 'lead' ? [{ i, lead: x[0]!.at }] : []))
      line = (_, texts) => {
        const name = at.map((a) => texts[a.i] ?? '')
        const found = lines.find((l) => at.every((a, n) => same(leadText(a.lead, l), name[n]!)))
        if (found || !name.some((t) => t.trim())) return found
        // 名稱是自己打的，表上沒有就是新的一列；用挑的要先有那個選項。
        if (!blank && at.length === leads.length && leads.every((f) => f.kind === 'text' && !isBorrowed(f))) {
          const keys = leads.map((_, n): ChartKey => ({ key: name[at.findIndex((a) => a.lead === n)]!.trim() || null, label: null }))
          if (!added.some((k) => joinKeys(k.map((x) => x.key)) === joinKeys(keys.map((x) => x.key)))) added.push(keys)
          return { id: null, values: {}, labels: {}, keys, line: null }
        }
        lost.push(`「${name.join('・')}」這一列`)
      }
    }
    let kept = 0, beyond = 0
    const unread: string[] = []
    grid.forEach((texts, i) => {
      const row = line(i, texts)
      if (!row) { if (cols[c]?.type !== 'lead') beyond++; return }
      texts.forEach((text, n) => {
        const spot = to[n] ?? [], pieces = pick(spot), split = pieces && splitSet(pieces, text, today)
        // 分不出來的整格不放，不猜。
        if (pieces && !split) { unread.push(`${row.keys.map((_, i) => leadText(i, row)).join('・')}・${headOf(spot[0]!)}`); return }
        spot.forEach((col, i) => {
          if (col.type !== 'cell') return
          const cell = row.line?.cells[col.index] ?? null, now = split ? split[i] ?? '' : text
          if (cell && cell.count > 1 || col.of.readonly || (cell?.count ? !table.can.update : !!blank)) { if (now.trim()) kept++; return }
          if (!cell?.count && !now.trim()) return
          // 剛改過、還沒讀回新內容的格子，畫面上的才是現在的，不能拿舊的來比。
          const pending = overlay.has(spotOf({ keys: row.keys.map((k) => k.key), column: col.column.key, field: col.of.name }))
          if (!pending && cell?.count === 1 && copyText(col.of, cell.rows[0]!) === now) return
          puts.push({ keys: row.keys.map((k) => k.key), column: col.column.key, field: col.of.name, text: now, page })
        })
      })
    })
    if (added.length) setNewLines((l) => [...l, ...added])
    const spelledAs = to.map(pick).find(Boolean)
    const rest = [unread.length && `${unread.slice(0, 3).join('、')}${unread.length > 3 ? `等 ${unread.length} 格` : ''}分不出哪一段是哪一欄，沒有放進來${spelledAs ? `；要寫成「${spelled(spelledAs)}」` : ''}`, lost.length && `找不到${lost.slice(0, 3).join('、')}${lost.length > 3 ? `等 ${lost.length} 項` : ''}，沒有放進來`, kept && `${kept} 格不能直接改，留著原本的內容`, beyond && `最下面多出 ${beyond} 列，沒有放進來`].filter(Boolean).join('；')
    if (puts.length) void put(puts, (n) => `已貼上 ${n} 格${rest ? `。${rest}` : ''}`)
    else if (rest) onTrouble?.(rest)
  }
  /** 欄名：只有一種內容時就是月份或名稱本身。 */
  const headOf = (c: Col) => (c.type === 'cell' && c.unit.pieces.length > 1 ? axisText(column, c.column, every, columnKeys) : c.field.name)
  const spotsOf = !panel ? [] : lines.flatMap((line) => cols.filter((c): c is Col & { type: 'cell' } => c.type === 'cell' && c.at === 0 && c.unit.pieces.length > 1).map((c) => ({ line, c })))
  const canFill = ({ line, c }: (typeof spotsOf)[number]) => !((line.line?.cells[c.index]?.count ?? 0) > 1) && mates(c).some((x) => why(line, x.field) === null)
  const filling = panel && spotsOf.find((s) => s.line.key === panel.line && s.c.field.name === panel.name)
  const across: WideGrid = {
    head: (field) => { const c = joinedAt(field); return c && headOf(c) },
    part: (field) => { const c = joinedAt(field); if (!c) return null; const next = ((c.unit.pieces[c.at]!.after ?? '') + (c.unit.pieces[c.at + 1]?.before ?? '')).trim(); return { index: c.at, count: c.unit.pieces.length, next: next.length === 1 && !/[\d.,%+-]/.test(next) ? next : '' } },
    paint: inkOf,
    around: (row, field) => {
      const c = joinedAt(field), line = row as Line, says = c && inkOf(row).says
      if (!c || !((line.line?.cells[c.index]?.count ?? 0) > 1 || mates(c).some((x) => !isBlank(row.values[x.field.name]) || says?.[x.field.name]))) return null
      const p = c.unit.pieces[c.at]!, last = c.at === c.unit.pieces.length - 1, unit = sharedUnit(c.unit.pieces)
      return { before: c.at ? p.before ?? '' : (p.before ?? '').trimStart(), after: (p.after ?? '') + (last && unit && ((line.line?.cells[c.index]?.count ?? 0) > 1 || !isBlank(row.values[field.name])) ? unitText(unit) : '') }
    },
    sheet: (row, field) => {
      const c = phone && row ? joinedAt(field) : null, first = c && mates(c)[0]!
      if (!first || !canFill({ line: row as Line, c: first })) return false
      setPanel({ line: (row as Line).key!, name: first.field.name })
      return true
    },
    joined: (text, from, to) => {
      const c = cols[from] && joinedAt(cols[from].field)
      return c && splitSet(c.unit.pieces, text, here()) ? new Set(cols.slice(from, to + 1).flatMap((x) => (x.type === 'cell' ? [`${x.column.key} ${x.unit.key}`] : []))).size : null
    },
    lead: leads.length, tap: phone, tuned: (field) => { const c = joinedAt(field); return !!widths?.[sizeOf(byName.get(field.name)!)] || !!c && c.at < c.unit.pieces.length - 1 && (c.at > 0 || field.kind !== 'number') }, add: addColumn && nextName,
    fixed: (row, field) => why(row, field) !== null,
    onFixed: (row, field) => { const text = why(row, field); if (text) onTrouble?.(text); else if (row) open(row, field) },
    crowd: (row, field) => {
      const c = byName.get(field.name)!
      if (c.type === 'lead') return isDay(field) || c.field.kind === 'checkbox' ? { text: leadText(c.at, row as Line), count: 0 } : null
      const at = cellOf(row, field)
      return at?.cell && at.cell.count > 1 ? { text: textOf(at.c.of, at.cell), count: at.cell.count } : null
    },
    open,
    above: (field) => { const c = byName.get(field.name)!; return units.length < 2 && c.type === 'cell' || cells.length < 2 || c.type === 'lead' ? null : c.type === 'sum' ? sums.length > 1 ? { text: '合計', own: c.of.name, first: c.of === sums[0] } : null : { text: axisText(column, c.column, every, columnKeys), own: c.unit.set ? setTitle(c.unit.set, c.unit.pieces) : c.of.name, first: c.of === cells[0] } },
  }
  const totals = Object.fromEntries(cols.flatMap((c) => (c.type === 'lead' || !sums.includes(c.of) ? [] : [[c.field.name, 'sum' as const]])))
  const rowPage: RowPage = { rows: lines, total: lines.length, items: lines.length, first: offset, groups: [], totals: Object.fromEntries(cols.flatMap((c) => (c.type === 'lead' ? [] : [[c.field.name, c.type === 'sum' ? page.all[c.of.name] ?? null : page.sums[c.index]?.[c.of.name] ?? null]]))) }
  if (!columns.length && !addColumn) return <div className="empty"><h2>還沒有「{column.name}」可以當欄</h2><p>{query.config.filters.length || query.search ? '沒有符合的資料，試試放寬篩選。' : '先新增一筆資料，這裡就會排出來。'}</p></div>
  return (
    <AddOption value={addOption && ((f, option) => { const c = byName.get(f.name); return addOption(c?.type === 'cell' ? c.of : c?.type === 'lead' ? leads[c.at]! : f, option) })}>
      {span || !newLines.length ? null : <Hint className="hint wide-new">新的一列填了第一格就會存起來。</Hint>}
      <Grid wide={across} table={synthetic} fields={fields} page={rowPage} terms={[]} groupBy={[]} due={NONE} brief={false} offset={offset} canAppend={canName} checked={NONE} gains={[]} fresh={null}
        arrangement={{ widths: grown, totals }} onArrange={(a) => { if (a.widths) onWidths?.({ ...widths, ...Object.fromEntries(Object.entries(a.widths).flatMap(([k, w]) => (grown[k] !== w ? [[sizeOf(byName.get(k)!), w]] : []))) }) }}
        onSave={save} onClear={clear} onPaste={paste} onAddField={() => addColumn?.()} onError={(m) => onTrouble?.(m)} onFixed={(f) => { const text = why(lines[0], f); if (text) onTrouble?.(text) }} onOpen={nothing} onAdd={nothing}
        onToggleGroup={nothing} onMoveField={nothing} onCheck={nothing} onCheckAll={null} onSettle={nothing} onDuplicate={nothing} onContinue={null} onDelete={nothing} onEditField={nothing} onBring={null} onDeleteField={nothing} onGain={nothing}
        onSort={nothing} onReplace={null} onPart={null} onChangeAll={null} onFilter={nothing} onGroup={nothing} onHide={nothing} onLook={null} onMark={null} onRules={null} onNote={null} onGate={null} onSeal={null} onConnect={null} onRelease={null} onSplit={null} onSpread={null} onHowMade={null} onMade={null} onNextCell={null} onUnspread={null} />
      {filling && (() => {
        const { line, c } = filling, at = spotsOf.indexOf(filling), next = spotsOf.slice(at + 1).find(canFill)
        return <CellPanel key={`${line.key} ${c.field.name}`} table={table} title={`${line.keys.map((_, i) => leadText(i, line)).join('・')}・${headOf(c)}`} was={line.line?.cells[c.index]?.rows[0] ?? null}
          pieces={mates(c).map((x) => ({ of: x.of, value: line.values[x.field.name] ?? null, label: line.labels[x.field.name] ?? null, why: why(line, x.field) }))}
          onSave={(all) => put(all.map(({ of, value, label }) => ({ keys: line.keys.map((k) => k.key), column: c.column.key, field: of.name, value: value === '' ? null : value, label, page })))}
          onOpen={line.line?.cells[c.index]?.rows[0]?.id ? () => { setPanel(null); open(line, c.field) } : undefined}
          onNext={next && (() => setPanel({ line: next.line.key!, name: next.c.field.name }))} onClose={() => setPanel(null)} />
      })()}
    </AddOption>
  )
}
const nothing = () => {}
const NONE: ReadonlySet<string> = new Set()
const wideOf = (s: string) => [...s].reduce((n, c) => n + (c < '\u0250' ? 0.6 : 1), 0)
/** 比名稱時不管空白與全形半形。 */
const tidy = (s: string) => s.normalize('NFKC').replace(/[\s\u200b]/g, '').toLowerCase()
/** 剛貼上、還沒存好時先這樣顯示。 */
const typed = (f: Field, text: string): CellValue => (text.trim() === '' ? null : f.kind === 'checkbox' ? /^(true|是|v|1|✓)$/i.test(text.trim()) : f.kind === 'number' ? text.replace(/[,\s]/g, '') : text)
