import { useEffect, useRef, useState, type ReactNode } from 'react'
import { canGroup, type CellValue, type Field, type Group, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { Editable } from './Editable.tsx'
import { display, groupText, rowTitle } from '../ui/format.ts'
import { holdDrag } from '../ui/hold.ts'
import { CardFace, Kanban } from './Kanban.tsx'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { WHO } from '../ui/names.ts'
import { usePhone } from '../ui/phone.ts'
import { Chip, ViewTools } from '../ui/ui.tsx'

/** 一次最多放幾張卡片。 */
const MAX = 500
/** 一格先放幾張；再多要捲很久才看得到下一排。 */
const FIRST = 6
/** 這麼多排以內全部列出來，手上沒有事的人也看得到、放得進去。 */
const FEW = 12

/** 可以再分成幾排的欄位：一筆只有一個內容的，例如負責人、產線。 */
export const laneFields = (table: Table, by: string) => table.fields.filter((f) => f.name !== by && f.name !== table.labelField && canGroup(f.kind) && (['select', 'person', 'link'].includes(f.kind) || f.kind === 'text' && WHO.test(f.name)))

/** 看板；選了「分成幾排」就再依負責人這類欄位橫著分開。 */
export function Board(props: LayoutProps) {
  const { table, by, query, onConfig } = props
  const phone = usePhone()
  const choices = laneFields(table, by.name), saved = query.config.timeline, lane = choices.find((f) => f.name === saved?.lane)
  const tool = choices.length > 0 && (
    <div className="chart-tools lane-tool">
      <label>分成幾排
        <select value={lane?.name ?? ''} onChange={(e) => onConfig({ timeline: { ...saved, lane: e.target.value || undefined } })}>
          <option value="">不分</option>
          {choices.map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}
        </select>
      </label>
    </div>
  )
  return <div className="board">{tool && !phone && <ViewTools>{tool}</ViewTools>}{lane ? <Lanes {...props} beside={phone && tool} lane={lane} /> : <Kanban {...props} beside={phone && tool} />}</div>
}

type Value = string | null
interface Spot { column: Value; lane: Value }
const keyOf = (v: CellValue | undefined): Value => (v === null || v === undefined || v === '' ? null : String(v))
const same = (a: Spot, b: Spot) => a.column === b.column && a.lane === b.lane
const spotKey = (s: Spot) => JSON.stringify([s.column, s.lane])

/** 橫的是狀態，直的是負責人：卡片拖一次，兩個一起改。 */
function Lanes({ lane, beside, ...props }: LayoutProps & { lane: Field; beside: ReactNode }) {
  const { table, by, fields, query, onOpen, onAdd, onChange } = props
  const api = useApi(), phone = usePhone(), paintRow = usePaint(table)
  const { page, error } = useRows(table, query, [], MAX)
  const [groups, setGroups] = useState<Group[]>([])
  const [every, setEvery] = useState(false)
  const [more, setMore] = useState<Record<string, number>>({})
  const [dragged, setDragged] = useState<{ row: Row; from: Spot } | null>(null)
  const [above, setAbove] = useState<Spot | null>(null)
  const board = useRef<HTMLDivElement>(null), ghost = useRef<HTMLDivElement>(null)

  // 篩選後沒有事的人也要列出來，才能把事情拖給他。
  useEffect(() => {
    const abort = new AbortController()
    api.query(table.name, { match: 'all', filters: [], sorts: [], search: '', group: lane.name, folded: true, offset: 0, limit: 100 }, abort.signal).then((p) => setGroups(p.groups), () => { if (!abort.signal.aborted) setGroups([]) })
    return () => abort.abort()
  }, [api, table.name, lane.name, query.version])

  const rows = page?.rows ?? []
  const at = (row: Row): Spot => ({ column: keyOf(row.values[by.name]), lane: keyOf(row.values[lane.name]) })
  const names = new Map<string, string>()
  for (const o of lane.kind === 'select' ? lane.options ?? [] : []) names.set(o, o)
  for (const g of groups) { const k = keyOf(g.path[0]); if (k !== null) names.set(k, groupText(lane, k, g.label)) }
  for (const r of rows) { const k = at(r).lane; if (k !== null) names.set(k, display(lane, r)) }
  const columnName = (v: Value) => v ?? '未分類', laneName = (v: Value) => (v === null ? `沒有填「${lane.name}」` : names.get(v) ?? v)

  const cells = new Map<string, Row[]>(), counts = new Map<Value, number>()
  for (const r of rows) {
    const s = at(r), key = spotKey(s)
    cells.set(key, [...cells.get(key) ?? [], r])
    counts.set(s.lane, (counts.get(s.lane) ?? 0) + 1)
  }
  const used = new Set(rows.map((r) => at(r).column))
  const columns: Value[] = [...by.options!, ...[...used].filter((v) => v !== null && !by.options!.includes(v)), ...(used.has(null) ? [null] : [])]
  const order = lane.kind === 'select' ? [...names.keys()] : [...names.keys()].toSorted((a, b) => names.get(a)!.localeCompare(names.get(b)!, 'zh-TW', { numeric: true }))
  const idle = order.filter((k) => !counts.has(k)), folded = !every && order.length > FEW && idle.length > 0
  const shown: Value[] = [...(folded ? order.filter((k) => counts.has(k)) : order), ...(counts.has(null) ? [null] : [])]

  const canColumn = table.can.update && !by.readonly, canLane = table.can.update && !lane.readonly, canMove = canColumn || canLane
  const fits = (from: Spot, to: Spot) => !same(from, to) && (canColumn || from.column === to.column) && (canLane || from.lane === to.lane)
  const move = async (row: Row, to: Spot) => {
    const from = at(row)
    if (!fits(from, to)) return
    const turned = from.column !== to.column, handed = from.lane !== to.lane, who = to.lane === null ? '空白' : `「${laneName(to.lane)}」`
    await onChange(row, { ...(turned && { [by.name]: to.column }), ...(handed && { [lane.name]: to.lane }) },
      `已把「${rowTitle(table, row)}」${turned ? `移到「${columnName(to.column)}」` : ''}${turned && handed ? '、' : ''}${handed ? `${turned ? '' : '的'}${lane.name}改成${who}` : ''}`)
  }

  /** 手指不容易放準，落在兩格之間時算最近的那一格；拖到看板外面放開就不移動。 */
  const spotAt = (x: number, y: number): Spot | null => {
    const box = board.current!.getBoundingClientRect()
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null
    const away = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return Math.max(r.left - x, x - r.right, 0) + Math.max(r.top - y, y - r.bottom, 0) }
    const cell = [...board.current!.querySelectorAll<HTMLElement>('[data-spot]')].toSorted((a, b) => away(a) - away(b))[0]
    if (!cell) return null
    const [column, to] = JSON.parse(cell.dataset.spot!) as [Value, Value]
    return { column, lane: to }
  }
  const hold = (e: React.TouchEvent, row: Row) => holdDrag(e, board.current!, {
    onStart: () => setDragged({ row, from: at(row) }),
    onMove: (x, y) => { if (ghost.current) ghost.current.style.translate = `${x}px ${y}px`; setAbove(spotAt(x, y)) },
    onEnd: (last) => {
      const to = last && spotAt(last.x, last.y)
      setDragged(null); setAbove(null)
      if (to) void move(row, to)
    },
  })
  const ready = (s: Spot) => dragged !== null && fits(dragged.from, s)

  return (
    <>
      <Editable {...props} beside={beside} kind="kanban" how="拖卡片改" opens="點卡片改" drag={[by, lane]} open={[table.fields.find((f) => f.name === table.labelField), ...props.fields]} now={{ by: by.name }} />
      {error && <p className="error" role="alert">{error}</p>}
      {page && page.total > rows.length && <p className="notice warn">共 {page.total.toLocaleString()} 筆，只放得下前 {MAX} 筆。用搜尋或篩選縮小範圍，就能看到其他的。</p>}
      <div className="lanes" ref={board} data-holding={phone && dragged ? '' : undefined} style={{ '--columns': columns.length } as React.CSSProperties}>
        {phone && dragged && <div className="held card" ref={ghost} aria-hidden><strong>{rowTitle(table, dragged.row)}</strong><span className="hint">{above && ready(above) ? `放開就移到「${laneName(above.lane)}」的「${columnName(above.column)}」` : '拖到別格再放開'}</span></div>}
        <div className="lanes-head">
          <span className="lanes-corner hint">{lane.name}</span>
          {columns.map((c) => <h2 key={c ?? ''}>{c === null ? <span className="hint">未分類</span> : <Chip field={by} value={c} />} <span className="hint">{rows.filter((r) => at(r).column === c).length.toLocaleString()}</span></h2>)}
        </div>
        {page && shown.map((l) => (
          <section className="lane" key={l ?? ''} aria-label={laneName(l)}>
            <h3><span className="ellipsis" title={laneName(l)}>{laneName(l)}</span> <span className="hint">{(counts.get(l) ?? 0).toLocaleString()} 筆</span></h3>
            {columns.map((c) => {
              const spot: Spot = { column: c, lane: l }, key = spotKey(spot), all = cells.get(key) ?? [], limit = more[key] ?? FIRST
              return (
                <div className="lane-cell" key={c ?? ''} role="group" aria-label={`${laneName(l)}，${columnName(c)}`} data-spot={key} data-over={above !== null && same(above, spot) && ready(spot)}
                  onDragOver={(e) => { if (ready(spot)) { e.preventDefault(); if (!above || !same(above, spot)) setAbove(spot) } }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setAbove(null) }}
                  onDrop={(e) => { e.preventDefault(); const row = dragged?.row; setAbove(null); setDragged(null); if (row) void move(row, spot) }}>
                  {phone && <span className="lane-state">{c === null ? <span className="hint">未分類</span> : <Chip field={by} value={c} />}</span>}
                  {all.length > 0 && <ul>
                    {all.slice(0, limit).map((row) => (
                      <li key={row.id} draggable={canMove && !phone} onTouchStart={canMove && phone ? (e) => { if (!(e.target as Element).closest('select')) hold(e, row) } : undefined} onContextMenu={phone ? (e) => e.preventDefault() : undefined}
                        onDragStart={(e) => { e.dataTransfer.setData('text/plain', row.id!); e.dataTransfer.effectAllowed = 'move'; setDragged({ row, from: spot }) }} onDragEnd={() => { setDragged(null); setAbove(null) }}>
                        <button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}><CardFace table={table} row={row} fields={fields.filter((f) => f !== lane)} /></button>
                        {phone && canMove && <select className="move-to" aria-label={`把「${rowTitle(table, row)}」移到`} value="" onChange={(e) => { const [column, to] = JSON.parse(e.target.value) as [Value, Value]; void move(row, { column, lane: to }) }}>
                          <option value="" disabled>換人、改{by.name}</option>
                          {canColumn && <optgroup label={by.name}>{columns.filter((o) => o !== c).map((o) => <option key={o ?? ''} value={spotKey({ column: o, lane: l })}>{columnName(o)}</option>)}</optgroup>}
                          {canLane && <optgroup label={lane.name}>{order.filter((o) => o !== l).map((o) => <option key={o} value={spotKey({ column: c, lane: o })}>{laneName(o)}</option>)}</optgroup>}
                        </select>}
                      </li>
                    ))}
                  </ul>}
                  {all.length > limit && <button className="link" onClick={() => setMore({ ...more, [key]: limit + 50 })}>還有 {(all.length - limit).toLocaleString()} 筆</button>}
                  {table.can.insert && <button className="link lane-add" aria-label={`在「${laneName(l)}」的「${columnName(c)}」新增`} onClick={() => onAdd({ ...(c !== null && { [by.name]: c }), ...(l !== null && !lane.readonly && { [lane.name]: l }) })}>＋ 新增</button>}
                </div>
              )
            })}
          </section>
        ))}
        {folded && <button className="link lanes-more" onClick={() => setEvery(true)}>再列出現在沒有資料的 {idle.length.toLocaleString()} 個「{lane.name}」</button>}
      </div>
    </>
  )
}
