import { isUpload } from '../row/pictures.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { enter } from '../ui/focus.ts'
import { isBorrowed, type CellValue, type ChartPick, type Field, type Filter, type Row, type Table } from '../../../shared/types.ts'
import { display, rowTitle } from '../ui/format.ts'
import { Cell } from './Grid.tsx'
import { useRows, type Edit, type LayoutProps } from './layout.ts'
import { isComposing, Hint, LockIcon } from '../ui/ui.tsx'
import { AddOption, ValueInput } from '../row/ValueInput.tsx'

const STEP = 20

/** 這張表的內容可以在圖或報告上改。 */
export const canEditHere = (table: Table) => table.can.update && !!table.primaryKey

/** 沒有名稱的（例如每月計畫）用日期說是哪一筆。 */
export function nameOf(table: Table, row: Row) {
  const label = table.fields.find((f) => f.name === table.labelField)
  if (label && !label.primaryKey && display(label, row)) return rowTitle(table, row)
  const day = table.fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && display(f, row))
  return day ? display(day, row) : rowTitle(table, row)
}

/** 點一下就能改的一格：選好、按 Enter 或點別的地方就存，按 Esc 不改。 */
export function EditCell({ table, field, row, mark, open, onEdit }: { table: Table; field: Field; row: Row; mark?: number; /** 一出現就能直接打。 */ open?: boolean; onEdit: Edit }) {
  const [draft, setDraft] = useState<{ value: CellValue; label: string | null } | null>(open && !field.readonly && !field.primaryKey ? { value: row.values[field.name] ?? null, label: row.labels[field.name] ?? null } : null)
  const done = useRef(false)
  if (field.readonly || field.primaryKey || isUpload(field.kind)) return <span className="edit-fixed" title={isUpload(field.kind) ? undefined : '這一格是自動算出來的，不能直接改'}><Cell field={field} row={row} terms={[]} due={false} mark={mark} />{!isUpload(field.kind) && <LockIcon />}</span>
  const was = row.values[field.name] ?? null
  const finish = (save: boolean, value = draft?.value ?? null, label = draft?.label ?? null) => {
    if (done.current) return
    done.current = true
    setDraft(null)
    const next = value === '' ? null : value
    if (!save || String(next ?? '') === String(was ?? '')) return
    const [old, now] = [row, { ...row, values: { ...row.values, [field.name]: next }, labels: { ...row.labels, [field.name]: label } }].map((r) => (field.kind === 'checkbox' ? (r.values[field.name] ? '勾選' : '沒有勾選') : display(field, r).replaceAll('\n', '、').slice(0, 30) || '空白'))
    void onEdit(table, { update: [{ id: row.id!, values: { [field.name]: next }, expect: { [field.name]: was } }] }, `「${nameOf(table, row)}」的「${field.name}」從 ${old} 改成 ${now}`)
  }
  if (!draft) {
    return (
      <button className="edit-cell" aria-label={`改「${nameOf(table, row)}」的「${field.name}」`} onClick={(e) => {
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
      <div className="editor edit-open" onClick={(e) => e.stopPropagation()} onFocus={(e) => { if (open && e.target instanceof HTMLInputElement) e.target.select() }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) finish(true) }}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false) } else if (e.key === 'Enter' && !(field.kind === 'longtext' && e.shiftKey)) { e.preventDefault(); finish(true) }
        }}>
        <ValueInput field={field} value={draft.value} label={draft.label} autoFocus onChange={(value, label = null) => {
          if (['link', 'select', 'person'].includes(field.kind)) finish(true, value, label)
          else setDraft({ value, label })
        }} />
      </div>
    </AddOption>
  )
}

/** 圖上一塊底下的每一筆，直接在旁邊改；圖留在原地跟著更新。first 是最可能要改的欄位。 */
export function EditRows({ table, query, picks, name, first, onEdit, onAdd, onClose }: { table: Table; query: LayoutProps['query']; picks?: ChartPick[]; name: string; first: (string | undefined)[]; onEdit: Edit; /** 在這一塊再加一筆。 */ onAdd?: () => void; onClose: () => void }) {
  const [limit, setLimit] = useState(STEP), box = useRef<HTMLElement>(null)
  useEffect(() => { enter(box.current, 'button') }, [name])
  const [find, setFind] = useState('')
  const amount = table.fields.find((f) => f.name === first[0] && f.kind === 'number')
  /** 改的時候這裡看不到圖上的數字，所以把合計寫在上面。 */
  const sum = useMemo(() => (amount ? { [amount.name]: 'sum' as const } : undefined), [amount?.name])
  const { page, error } = useRows(table, { ...query, search: `${query.search} ${find}`.trim() }, query.within ?? NONE, limit, picks, sum)
  /** 沒有搜尋時共有幾筆；好幾筆才需要搜尋。 */
  const all = useRef(0)
  if (page && !find) all.current = page.total
  const wanted = [...new Set(first)].flatMap((n) => table.fields.find((f) => f.name === n && f.name !== table.labelField) ?? [])
  const fields = [...wanted, ...table.fields.filter((f) => !wanted.includes(f) && !f.primaryKey && !f.readonly && f.name !== table.labelField && f.kind !== 'longtext' && !isUpload(f.kind))].slice(0, 5)
  const label = table.fields.find((f) => f.name === table.labelField && !f.primaryKey)
  return (
    <aside className="pick edit-rows" ref={box} aria-label={`改「${name}」的資料`} onKeyDown={(e) => { if (e.key === 'Escape' && !isComposing(e)) onClose() }}>
      <header><div><h2>{name}</h2>{page && amount && !isBorrowed(amount) && page.total > 1 && <strong>「{amount.name}」合計 {Number(page.totals[amount.name] ?? 0).toLocaleString()}</strong>}</div><button className="link" aria-label="收起，關閉這份清單" onClick={onClose}>收起</button></header>
      {error && <p className="error" role="alert">{error}</p>}
      <Hint>{page ? `「${table.name}」裡的 ${page.total.toLocaleString()} 筆。點一下內容就能改，改完${onAdd ? '格子' : '圖'}會跟著變。` : '讀取中…'}</Hint>
      {(all.current > 5 || find) && <input type="search" aria-label="找其中一筆" placeholder="找其中一筆" value={find} onChange={(e) => setFind(e.target.value)} />}
      <ul>{page?.rows.map((row) => (
        <li key={row.id} className="card">
          {label && <strong><EditCell table={table} field={label} row={row} onEdit={onEdit} /></strong>}
          {fields.map((f) => <div key={f.name} className="edit-line"><span className="hint">{f.name}</span><EditCell table={table} field={f} row={row} open={!find && all.current === 1 && f.kind === 'number' && f === wanted[0]} onEdit={onEdit} /></div>)}
        </li>
      ))}</ul>
      {page && page.total > page.rows.length && limit < 500 && <button className="link" onClick={() => setLimit(Math.min(500, limit + STEP))}>再顯示 {Math.min(STEP, page.total - page.rows.length)} 筆</button>}
      {onAdd && <button className="link" onClick={onAdd}>＋ 這裡再加一筆</button>}
    </aside>
  )
}
/** 還沒點哪一塊時先把位置留著，點下去圖才不會縮窄、移位。 */
export const EditHere = ({ text }: { text: string }) => <aside className="pick edit-rows edit-here"><p className="hint">{text}</p></aside>
const NONE: Filter[] = []
