import { useEffect, useRef, useState } from 'react'
import type { CellValue, Field, Row, Sort, Table } from '../../shared/types.ts'
import { display, rowTitle } from './format.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { ENDS, STARTS } from './names.ts'
import { useRows, type LayoutProps } from './layout.ts'

/** 伺服器一次最多給的筆數。 */
const MAX = 500
/** 一天最多列幾筆：照視窗高度算，整個月盡量一眼看完；其餘的按「還有 N 筆」。 */
const perDay = (weeks: number) => Math.max(2, Math.min(4, Math.floor(((innerHeight - 250) / weeks - 56) / 31)))
const STEP = 50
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

/** 「開始日」有對應的「結束日」時，中間的每一天也要看得到。 */
const endOf = (table: Table, by: Field) => (STARTS.test(by.name) && !ENDS.test(by.name) ? table.fields.find((f) => f.kind === by.kind && f !== by && ENDS.test(f.name)) : undefined)

interface Dragging { row: Row; from: string | null }
interface DragProps { dragged: Dragging | null; onDrag: ((d: Dragging | null) => void) | null; onDrop: (to: string | null) => void }

/** 依日期欄位把資料放在月曆上，拖曳就能改日期。 */
export function Calendar(props: LayoutProps) {
  const { table, by, onChange } = props
  const [month, setMonth] = useState(() => plusMonths(new Date(), 0))
  const [dragged, setDragged] = useState<Dragging | null>(null)
  // 剛打開時這個月沒有資料，就直接翻到最近有資料的月份。
  const opening = useRef(true)
  const turn = (n: number) => { opening.current = false; setMonth((m) => plusMonths(m, n)) }

  const drop = (to: string | null) => {
    setDragged(null)
    if (!dragged || dragged.from === to) return
    const { row } = dragged
    void onChange(row, { [by.name]: to && onDay(by, to, row.values[by.name]) },
      `已把「${rowTitle(table.labelField, row)}」${to ? `改到 ${slashed(to)}` : '移到「還沒有日期」'}`)
  }
  const drag: DragProps = { dragged, onDrag: table.can.update && !by.readonly ? setDragged : null, onDrop: drop }
  return (
    <div className="calendar">
      <div className="month">
        <header>
          <Turn label="上個月" text="‹" dragging={dragged !== null} onTurn={() => turn(-1)} />
          <h2 aria-live="polite">{month.getFullYear()} 年 {month.getMonth() + 1} 月</h2>
          <Turn label="下個月" text="›" dragging={dragged !== null} onTurn={() => turn(1)} />
          <button onClick={() => { opening.current = false; setMonth(plusMonths(new Date(), 0)) }}>今天</button>
          {drag.onDrag && <span className="hint">拖曳資料就能改日期</span>}
        </header>
        <Month key={`${by.name}/${dayKey(month)}`} {...props} {...drag} month={month} opening={opening} onGo={(day) => { opening.current = false; setMonth(plusMonths(parseDay(day), 0)) }} />
      </div>
      <Undated {...props} {...drag} />
    </div>
  )
}

/** 換月的按鈕；拖著資料停在上面也會換月，才能改到別的月份。 */
function Turn({ label, text, dragging, onTurn }: { label: string; text: string; dragging: boolean; onTurn: () => void }) {
  const [over, setOver] = useState(false)
  const active = over && dragging
  useEffect(() => {
    if (!active) return
    const timer = setInterval(onTurn, 800)
    return () => clearInterval(timer)
  }, [active])
  return (
    <button aria-label={label} title={dragging ? `停在這裡會翻到${label}` : label} data-over={active} onClick={onTurn}
      onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>{text}</button>
  )
}

function Month({ month, opening, onGo, dragged, onDrag, onDrop, ...props }: LayoutProps & DragProps & { month: Date; opening: React.RefObject<boolean>; onGo: (day: string) => void }) {
  const { table, by, query, onAdd } = props
  const start = plusDays(month, -month.getDay())
  const weeks = Math.ceil((month.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7)
  const days = Array.from({ length: weeks * 7 }, (_, i) => plusDays(start, i))
  const [from, to] = [boundary(by, start), boundary(by, plusDays(start, weeks * 7))]
  // 筆數超過上限時，先依日期排序，少掉的才會集中在最後幾天。
  const { page, error } = useRows(table, sortedBy(query, { field: by.name, desc: false }),
    [{ field: by.name, op: 'gte', value: from }, { field: by.name, op: 'lt', value: to }], MAX)
  // 上個月開始、這個月還沒結束的。
  const end = endOf(table, by)
  const { page: earlier } = useRows(table, query, end ? [{ field: by.name, op: 'lt', value: from }, { field: end.name, op: 'gte', value: from }] : [], MAX, undefined, undefined, !end)
  const [open, setOpen] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [fits, setFits] = useState(() => perDay(weeks))
  useEffect(() => {
    const measure = () => setFits(perDay(weeks))
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [weeks])
  useEffect(() => { if (page?.total) opening.current = false }, [page])
  const byDay = new Map<string | null, Row[]>()
  for (const row of page?.rows ?? []) {
    const day = rowDay(by, row)
    byDay.set(day, [...byDay.get(day) ?? [], row])
  }
  const during = new Map<string, Row[]>()
  if (end) for (const row of [...earlier?.rows ?? [], ...page?.rows ?? []]) {
    const first = rowDay(by, row), till = rowDay(end, row)
    if (first && till) for (const d of days.map(dayKey)) if (d > first && d <= till) during.set(d, [...during.get(d) ?? [], row])
  }
  const today = dayKey(new Date())
  const last = page?.rows.at(-1)

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {page?.total === 0 && !earlier?.total && <Nearest {...props} opening={opening} from={from} to={to} onGo={onGo} />}
      {page && last && page.total > page.rows.length && (
        <p className="notice warn">這個月有 {page.total.toLocaleString()} 筆，只顯示到 {slashed(rowDay(by, last)!)} 為止的前 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>
      )}
      <div className="weekdays" aria-hidden>{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
      <ol className="days" data-dense={days.some((d) => (byDay.get(dayKey(d))?.length ?? 0) + (during.get(dayKey(d))?.length ?? 0) > 2) || undefined}>
        {days.map((date) => {
          const day = dayKey(date)
          const starting = byDay.get(day) ?? []
          const rows = [...during.get(day) ?? [], ...starting]
          const shown = open === day ? rows : rows.slice(0, rows.length === fits + 1 ? fits + 1 : fits)
          return (
            <li key={day} aria-label={slashed(day)} aria-current={day === today ? 'date' : undefined}
              data-outside={date.getMonth() !== month.getMonth()} data-over={over === day && dragged !== null}
              onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(day) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}
              onDrop={(e) => { e.preventDefault(); setOver(null); onDrop(day) }}>
              <div className="day">
                <span>{date.getDate() === 1 ? `${date.getMonth() + 1}/1` : date.getDate()}</span>
                {table.can.insert && !by.readonly && (
                  <button className="icon" aria-label={`新增到 ${slashed(day)}`} title="新增到這一天" onClick={() => onAdd({ [by.name]: onDay(by, day) })}>＋</button>
                )}
              </div>
              {shown.map((row) => <Entry key={row.id} {...props} row={row} onDrag={onDrag} end={end} going={!starting.includes(row)} last={!!end && rowDay(end, row) === day} />)}
              {rows.length > fits + 1 && (
                <button className="link" onClick={() => setOpen(open === day ? null : day)}>{open === day ? '收合' : `還有 ${rows.length - fits} 筆`}</button>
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
    <p className="notice nearest">
      這個月沒有資料。{link(before.rows[0], '看前一筆')}{link(after.rows[0], '看下一筆')}
    </p>
  )
}

function Entry({ table, by, fields, row, onOpen, onDrag, end, going, last }: LayoutProps & { row: Row; end?: Field; /** 前幾天就開始了。 */ going?: boolean; last?: boolean; onDrag: DragProps['onDrag'] }) {
  const title = rowTitle(table.labelField, row)
  const more = fields.filter((f) => f.name !== table.labelField && f.kind !== 'checkbox' && display(f, row))
  const at = new Date(String(row.values[by.name] ?? ''))
  const time = by.kind === 'datetime' && !Number.isNaN(at.getTime()) ? [`${pad(at.getHours())}:${pad(at.getMinutes())}`] : []
  const till = end && rowDay(end, row)
  const line = [...time, ...(till ? [`到 ${Number(till.slice(5, 7))}/${Number(till.slice(8))}`] : []), ...more.filter((f) => f !== end).slice(0, 2).map((f) => display(f, row))].join('・')
  if (going) {
    return <button className="card entry going" {...tint(cardColor(usePaint(table)(row)))} title={`${title}\n${line}`} onClick={() => onOpen(row)}><span className="ellipsis">{last ? '⇥' : '→'} {[title, ...more.filter((f) => f !== end).slice(0, 1).map((f) => display(f, row))].join('・')}</span></button>
  }
  return (
    <button className="card entry" {...tint(cardColor(usePaint(table)(row)))} draggable={onDrag !== null} title={[title, ...more.map((f) => `${f.name}：${display(f, row)}`)].join('\n')}
      onClick={() => onOpen(row)} onDragEnd={() => onDrag?.(null)}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', title); e.dataTransfer.effectAllowed = 'move'; onDrag!({ row, from: rowDay(by, row) }) }}>
      <strong className="ellipsis">{title}</strong>
      {line && <span className="ellipsis hint">{line}</span>}
    </button>
  )
}

/** 還沒填日期的資料，拖到月曆上就排好了。 */
export function Undated({ dragged, onDrag, onDrop, ...props }: LayoutProps & DragProps) {
  const { table, by, query } = props
  const [limit, setLimit] = useState(STEP)
  const [over, setOver] = useState(false)
  const { page, error } = useRows(table, query, [{ field: by.name, op: 'empty' }], limit)
  if (error) return <p className="error" role="alert">{error}</p>
  if (!page?.total) return null
  const accepts = dragged !== null && !by.required
  return (
    <section className="undated" aria-label="還沒有日期" data-over={over && accepts}
      onDragOver={(e) => { if (accepts) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (accepts) onDrop(null) }}>
      <h2>還沒有日期 <span className="hint">{page.total.toLocaleString()}</span></h2>
      {onDrag && <p className="hint">拖到月曆上的某一天，就會填好「{by.name}」。</p>}
      {page.rows.map((row) => <Entry key={row.id} {...props} row={row} onDrag={onDrag} />)}
      {page.total > page.rows.length && <button className="link" onClick={() => setLimit(limit + STEP)}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
    </section>
  )
}
