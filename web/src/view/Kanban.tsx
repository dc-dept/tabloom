import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Field, Row } from '../../../shared/types.ts'
import { ENDS } from '../ui/names.ts'
import { NameDialog } from '../ui/dialogs.tsx'
import { display, optionHue, rowTitle } from '../ui/format.ts'
import { Cell } from './Grid.tsx'
import { holdDrag } from '../ui/hold.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { usePhone } from '../ui/phone.ts'
import { Editable } from './Editable.tsx'
import { Chip, LockIcon } from '../ui/ui.tsx'
import { AddOption } from '../row/ValueInput.tsx'

const STEP = 50
/** 一個日期都沒有的，列出第一個日期，才知道這件還沒排；其他欄位空著就不佔位置。 */
const unset = (f: Field) => (f.kind === 'date' || f.kind === 'datetime') && !/完成|完工|結束|歸還|實際/.test(f.name)

/** 卡片上寫什麼：名稱，加上最多四個有填的欄位。 */
export function CardFace({ table, row, fields }: Pick<LayoutProps, 'table' | 'fields'> & { row: Row }) {
  const dates = fields.filter(unset), missing = dates.some((f) => display(f, row)) ? undefined : dates.find((f) => ENDS.test(f.name)) ?? dates[0]
  return <>
    <strong>{rowTitle(table, row)}</strong>
    {fields.filter((f) => f.name !== table.labelField && f.kind !== 'checkbox' && (display(f, row) || f === missing)).slice(0, 4).map((f) => (
      <span key={f.name} className="detail"><span className="hint">{f.name}{f.readonly && <LockIcon />}</span> {display(f, row) ? <Cell field={f} row={row} terms={[]} due={false} /> : <span className="hint">還沒填</span>}</span>
    ))}
  </>
}

/** 依單選欄位分成幾欄，拖曳卡片就能改變選項。 */
export function Kanban(props: LayoutProps & { beside?: ReactNode }) {
  const { table, by, onChange } = props
  const addOption = useContext(AddOption)
  const [dragged, setDragged] = useState<{ row: Row; from: string | null } | null>(null)
  const [adding, setAdding] = useState(false)
  const canMove = table.can.update && !by.readonly

  const phone = usePhone()
  const board = useRef<HTMLDivElement>(null), ghost = useRef<HTMLDivElement>(null)
  /** 手指現在停在哪一欄上面；undefined 是不在任何一欄。 */
  const [above, setAbove] = useState<string | null | undefined>(undefined)
  const move = (row: Row, to: string | null) => onChange(row, { [by.name]: to }, `已把「${rowTitle(table, row)}」移到「${to ?? '未分類'}」`)
  const drop = async (to: string | null) => {
    if (!dragged || dragged.from === to) return
    await move(dragged.row, to)
  }
  /** 每一欄有幾筆，手機上列在最上面，點了就跳過去。 */
  const [counts, setCounts] = useState<Record<string, number>>({})
  /** 手機上現在看的是哪一欄，上面那一排跟著標出來。 */
  const [here, setHere] = useState<string | null>(null)
  const lookAt = () => {
    const box = board.current
    if (!phone || !box) return
    const all = [...box.querySelectorAll<HTMLElement>('[data-column]')], ended = box.scrollLeft + box.clientWidth >= box.scrollWidth - 4
    setHere((ended && box.scrollLeft > 0 ? all.at(-1) : all.find((c) => c.offsetLeft - box.offsetLeft + c.offsetWidth / 2 > box.scrollLeft))?.dataset.column ?? null)
  }
  const columnAt = (x: number, y: number) => {
    // 手指不容易放準，落在兩欄之間或某一欄的下方時，算最近的那一欄；拖到看板外面放開就不移動。
    const box = board.current!.getBoundingClientRect()
    // 上面那一排欄名也接得住，拖過去就看得到要放到哪一欄。
    for (const tab of board.current!.parentElement!.querySelectorAll<HTMLElement>('.columns [data-tab]')) {
      const r = tab.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return tab.dataset.tab!.slice(1) || null
    }
    if (y < box.top || y > box.bottom) return undefined
    const away = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return Math.max(r.left - x, x - r.right, 0) }
    const at = [...board.current!.querySelectorAll<HTMLElement>('[data-column]')].toSorted((a, b) => away(a) - away(b))[0]
    return at && (at.dataset.column!.slice(1) || null)
  }
  const hold = (e: React.TouchEvent, row: Row, from: string | null) => holdDrag(e, board.current!, {
    onStart: () => setDragged({ row, from }),
    onMove: (x, y) => { if (ghost.current) ghost.current.style.translate = `${x}px ${y}px`; setAbove(columnAt(x, y)) },
    onEnd: (at) => {
      const to = at ? columnAt(at.x, at.y) : undefined
      setDragged(null); setAbove(undefined)
      if (to !== undefined && to !== from) void move(row, to)
    },
  })
  return (
    <div className="board">
      <Editable {...props} kind="kanban" how="拖卡片改" opens="點卡片改" drag={[by]} open={[table.fields.find((f) => f.name === table.labelField), ...props.fields]} now={{ by: by.name }} />
      {phone && by.options!.length > 2 && <nav className="columns" aria-label="跳到哪一欄">{[...by.options!, null].map((o) => (o !== null || counts[''] ? (
        <button key={o ?? ''} data-tab={`:${o ?? ''}`} aria-current={(here ?? `:${by.options![0]}`) === `:${o ?? ''}`} onClick={() => { const box = board.current!, to = box.querySelector<HTMLElement>(`[data-column="${CSS.escape(`:${o ?? ''}`)}"]`); if (to) box.scrollTo({ left: to.offsetLeft - box.offsetLeft - 10, top: 0, behavior: 'smooth' }) }}>{o ?? '未分類'} <span className="hint">{counts[o ?? '']?.toLocaleString()}</span></button>
      ) : null))}</nav>}
    <div className="kanban" ref={board} onScroll={lookAt} data-holding={phone && dragged ? '' : undefined}>
      {phone && dragged && <div className="held card" ref={ghost} aria-hidden><strong>{rowTitle(table, dragged.row)}</strong><span className="hint">{above === undefined || above === dragged.from ? '拖到別欄再放開' : `放開就移到「${above ?? '未分類'}」`}</span></div>}
      {[...by.options!, null].map((option) => (
        <Column key={option ?? ''} {...props} onCount={(n) => setCounts((was) => (was[option ?? ''] === n ? was : { ...was, [option ?? '']: n }))} option={option} dragging={dragged !== null && dragged.from !== option}
          onDrag={canMove ? (row) => setDragged(row && { row, from: option }) : null} onDrop={() => drop(option)} onMove={canMove && phone ? (row, to) => move(row, to) : null} onHold={canMove && phone ? (e, row) => hold(e, row, option) : null} above={phone && dragged !== null && above === option && dragged.from !== option} />
      ))}
      {addOption && !by.fixedOptions && <button className="link add-column" onClick={() => setAdding(true)}>＋ 新增一欄</button>}
      {adding && <NameDialog title={`新增「${by.name}」的選項`} action="新增" onClose={() => setAdding(false)} onSubmit={(name) => addOption!(by, name.trim())} />}
    </div>
    </div>
  )
}

function Column({ table, by, fields, query, onOpen, onAdd, option, dragging, onDrag, onDrop, onMove, onHold, above, onCount }: LayoutProps & { onCount: (n: number) => void;
  option: string | null; dragging: boolean; onDrag: ((row: Row | null) => void) | null; onDrop: () => Promise<void>
  /** 手機上按住卡片再拖。 */
  onHold: ((e: React.TouchEvent, row: Row) => void) | null; above: boolean
  /** 欄位很多、要拖很遠時，在卡片右上角直接選要移到哪一欄。 */
  onMove: ((row: Row, to: string | null) => Promise<void>) | null
}) {
  const [limit, setLimit] = useState(STEP)
  const [over, setOver] = useState(false)
  const paintRow = usePaint(table)
  const { page, error } = useRows(table, query, [option === null ? { field: by.name, op: 'empty' } : { field: by.name, op: 'is', value: option }], limit)
  useEffect(() => { if (page) onCount(page.total) }, [page])
  // 都已經分類時，「未分類」只在拖曳時出現；手指容易拖過頭，手機上不臨時多一欄，要的話用「移到」。
  if (option === null && !page?.total && (!dragging || onHold)) return null
  return (
    <section data-hue={option === null ? undefined : optionHue(by, option)} aria-label={option ?? '未分類'} data-column={`:${option ?? ''}`} data-over={above || over && dragging}
      onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); void onDrop() }}>
      <h2>{option === null ? <span className="hint">未分類</span> : <Chip field={by} value={option} />} <span className="hint">{page?.total.toLocaleString()}</span></h2>
      {error && <p className="error" role="alert">{error}</p>}
      <ul>
        {page?.rows.map((row) => (
          <li key={row.id} draggable={onDrag !== null && !onHold} onTouchStart={onHold ? (e) => { if (!(e.target as Element).closest('select')) onHold(e, row) } : undefined} onContextMenu={onHold ? (e) => e.preventDefault() : undefined}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', row.id!); e.dataTransfer.effectAllowed = 'move'; onDrag!(row) }} onDragEnd={() => onDrag!(null)}>
            <button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}>
              <CardFace table={table} row={row} fields={fields} />
            </button>
            {onMove && <select className="move-to" aria-label={`把「${rowTitle(table, row)}」移到`} value="" onChange={(e) => { void onMove(row, e.target.value.slice(1) || null) }}>
              <option value="" disabled>移到</option>
              {[...by.options!, null].filter((o) => o !== option).map((o) => <option key={o ?? ''} value={`:${o ?? ''}`}>{o ?? '未分類'}</option>)}
            </select>}
          </li>
        ))}
      </ul>
      {page && page.total > page.rows.length && <button className="link" onClick={() => setLimit(limit + STEP)}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
      {table.can.insert && <button className="link" onClick={() => onAdd(option === null ? {} : { [by.name]: option })}>＋ 新增</button>}
    </section>
  )
}
