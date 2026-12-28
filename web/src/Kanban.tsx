import { useContext, useState } from 'react'
import type { Row } from '../../shared/types.ts'
import { NameDialog } from './dialogs.tsx'
import { display, rowTitle } from './format.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { Chip } from './ui.tsx'
import { AddOption } from './ValueInput.tsx'

const STEP = 50

/** 依單選欄位分成幾欄，拖曳卡片就能改變選項。 */
export function Kanban(props: LayoutProps) {
  const { table, by, onChange } = props
  const addOption = useContext(AddOption)
  const [dragged, setDragged] = useState<{ row: Row; from: string | null } | null>(null)
  const [adding, setAdding] = useState(false)
  const canMove = table.can.update && !by.readonly

  const drop = async (to: string | null) => {
    if (!dragged || dragged.from === to) return
    await onChange(dragged.row, { [by.name]: to }, `已把「${rowTitle(table.labelField, dragged.row)}」移到「${to ?? '未分類'}」`)
  }
  return (
    <div className="kanban">
      {[...by.options!, null].map((option) => (
        <Column key={option ?? ''} {...props} option={option} dragging={dragged !== null && dragged.from !== option}
          onDrag={canMove ? (row) => setDragged(row && { row, from: option }) : null} onDrop={() => drop(option)} />
      ))}
      {addOption && !by.fixedOptions && <button className="link add-column" onClick={() => setAdding(true)}>＋ 新增一欄</button>}
      {adding && <NameDialog title={`新增「${by.name}」的選項`} action="新增" onClose={() => setAdding(false)} onSubmit={(name) => addOption!(by, name.trim())} />}
    </div>
  )
}

function Column({ table, by, fields, query, onOpen, onAdd, option, dragging, onDrag, onDrop }: LayoutProps & {
  option: string | null; dragging: boolean; onDrag: ((row: Row | null) => void) | null; onDrop: () => Promise<void>
}) {
  const [limit, setLimit] = useState(STEP)
  const [over, setOver] = useState(false)
  const paintRow = usePaint(table)
  const { page, error } = useRows(table, query, [option === null ? { field: by.name, op: 'empty' } : { field: by.name, op: 'is', value: option }], limit)
  // 都已經分類時，「未分類」只在拖曳時出現。
  if (option === null && !page?.total && !dragging) return null
  return (
    <section aria-label={option ?? '未分類'} data-over={over && dragging}
      onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); void onDrop() }}>
      <h2>{option === null ? <span className="hint">未分類</span> : <Chip field={by} value={option} />} <span className="hint">{page?.total.toLocaleString()}</span></h2>
      {error && <p className="error" role="alert">{error}</p>}
      <ul>
        {page?.rows.map((row) => (
          <li key={row.id} draggable={onDrag !== null}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', row.id!); e.dataTransfer.effectAllowed = 'move'; onDrag!(row) }} onDragEnd={() => onDrag!(null)}>
            <button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}>
              <strong>{rowTitle(table.labelField, row)}</strong>
              {fields.filter((f) => f.name !== table.labelField && f.kind !== 'checkbox' && display(f, row)).slice(0, 4).map((f) => (
                <span key={f.name} className="ellipsis"><span className="hint">{f.name}</span> {display(f, row)}</span>
              ))}
            </button>
          </li>
        ))}
      </ul>
      {page && page.total > page.rows.length && <button className="link" onClick={() => setLimit(limit + STEP)}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
      {table.can.insert && <button className="link" onClick={() => onAdd(option === null ? {} : { [by.name]: option })}>＋ 新增</button>}
    </section>
  )
}
