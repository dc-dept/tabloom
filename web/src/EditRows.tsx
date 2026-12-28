import { useRef, useState } from 'react'
import type { CellValue, ChartPick, Field, Filter, Row, Table } from '../../shared/types.ts'
import { rowTitle } from './format.ts'
import { Cell } from './Grid.tsx'
import { useRows, type Edit, type LayoutProps } from './layout.ts'
import { isComposing } from './ui.tsx'
import { AddOption, ValueInput } from './ValueInput.tsx'

const STEP = 20

/** 這張表的內容可以在圖或報告上改。 */
export const canEditHere = (table: Table) => table.can.update && !!table.primaryKey

/** 點一下就能改的一格：選好、按 Enter 或點別的地方就存，按 Esc 不改。 */
export function EditCell({ table, field, row, mark, onEdit }: { table: Table; field: Field; row: Row; mark?: number; onEdit: Edit }) {
  const [draft, setDraft] = useState<{ value: CellValue; label: string | null } | null>(null)
  const done = useRef(false)
  if (field.readonly || field.primaryKey) return <span className="edit-fixed" title="這一格是自動算出來的，不能直接改"><Cell field={field} row={row} terms={[]} due={false} mark={mark} /></span>
  const was = row.values[field.name] ?? null
  const finish = (save: boolean, value = draft?.value ?? null) => {
    if (done.current) return
    done.current = true
    setDraft(null)
    const next = value === '' ? null : value
    if (save && String(next ?? '') !== String(was ?? '')) void onEdit(table, { update: [{ id: row.id!, values: { [field.name]: next } }] }, `已把「${rowTitle(table.labelField, row)}」的「${field.name}」改好，圖和數字也跟著更新了`)
  }
  if (!draft) {
    return (
      <button className="edit-cell" aria-label={`改「${rowTitle(table.labelField, row)}」的「${field.name}」`} onClick={(e) => {
        e.stopPropagation()
        done.current = false
        if (field.kind === 'checkbox') return finish(true, was !== true)
        setDraft({ value: was, label: row.labels[field.name] ?? null })
      }}><Cell field={field} row={row} terms={[]} due={false} mark={mark} /></button>
    )
  }
  return (
    // 選項在別張表的內容不能從這裡加，所以不提供「新增選項」。
    <AddOption value={null}>
      <div className="editor edit-open" onClick={(e) => e.stopPropagation()} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) finish(true) }}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false) } else if (e.key === 'Enter' && !(field.kind === 'longtext' && e.shiftKey)) { e.preventDefault(); finish(true) }
        }}>
        <ValueInput field={field} value={draft.value} label={draft.label} autoFocus onChange={(value, label = null) => {
          if (['link', 'select', 'person'].includes(field.kind)) finish(true, value)
          else setDraft({ value, label })
        }} />
      </div>
    </AddOption>
  )
}

/** 圖上一塊底下的每一筆，直接在旁邊改；圖留在原地跟著更新。first 是最可能要改的欄位。 */
export function EditRows({ table, query, picks, name, first, onEdit, onClose }: { table: Table; query: LayoutProps['query']; picks?: ChartPick[]; name: string; first: (string | undefined)[]; onEdit: Edit; onClose: () => void }) {
  const [limit, setLimit] = useState(STEP)
  const { page, error } = useRows(table, query, query.within ?? NONE, limit, picks)
  const wanted = [...new Set(first)].flatMap((n) => table.fields.find((f) => f.name === n && f.name !== table.labelField) ?? [])
  const fields = [...wanted, ...table.fields.filter((f) => !wanted.includes(f) && !f.primaryKey && !f.readonly && f.name !== table.labelField && f.kind !== 'longtext')].slice(0, 5)
  const label = table.fields.find((f) => f.name === table.labelField && !f.primaryKey)
  return (
    <aside className="pick edit-rows" aria-label={`改「${name}」的資料`}>
      <header><h2>{name}</h2><button className="icon" aria-label="關閉" onClick={onClose}>✕</button></header>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">{page ? `「${table.name}」裡的 ${page.total.toLocaleString()} 筆。點一下內容就能改，改完圖會跟著變。` : '讀取中…'}</p>
      <ul>{page?.rows.map((row) => (
        <li key={row.id} className="card">
          {label && <strong><EditCell table={table} field={label} row={row} onEdit={onEdit} /></strong>}
          {fields.map((f) => <div key={f.name} className="edit-line"><span className="hint">{f.name}</span><EditCell table={table} field={f} row={row} onEdit={onEdit} /></div>)}
        </li>
      ))}</ul>
      {page && page.total > page.rows.length && limit < 500 && <button className="link" onClick={() => setLimit(Math.min(500, limit + STEP))}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
    </aside>
  )
}
const NONE: Filter[] = []
