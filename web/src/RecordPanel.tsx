import { useEffect, useState } from 'react'
import { formulaText, type Backlink, type CellValue, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { display, KIND_ICON, linkOf, rowTitle } from './format.ts'
import { RowHistory } from './RowHistory.tsx'
import { OpenLink } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

interface Props {
  table: Table
  /** null 表示填寫新的一筆。 */
  row: Row | null
  /** 新增時先填好的內容。 */
  preset?: Record<string, CellValue>
  presetLabels?: Record<string, string | null>
  onClose: () => void
  onSave: (values: Record<string, CellValue>) => Promise<unknown>
  onDelete: () => void
  /** 一開始就打開修改紀錄。 */
  showHistory?: boolean
  onRevert: (values: Record<string, CellValue>, done: string) => void
}

/** 單筆資料的完整內容；修改後按儲存才寫入。 */
export function RecordPanel({ table, row, preset, presetLabels, onClose, onSave, onDelete, showHistory, onRevert }: Props) {
  const api = useApi()
  const [draft, setDraft] = useState<Record<string, CellValue>>(preset ?? {})
  const [labels, setLabels] = useState<Record<string, string | null>>(presetLabels ?? {})
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canEdit = row ? table.can.update : table.can.insert
  const dirty = Object.keys(draft).length > 0

  useEffect(() => {
    if (row?.id && table.primaryKey) api.backlinks(table.name, row.id).then(setBacklinks, (e: Error) => setError(e.message))
  }, [api, table.name, row?.id])

  const save = () => {
    setBusy(true)
    setError('')
    onSave(draft).then(onClose, (e: Error) => { setError(e.message); setBusy(false) })
  }

  return (
    <aside className="panel" aria-label="單筆資料" onKeyDown={(e) => { if (e.key === 'Escape' && !dirty) onClose() }}>
      <header>
        <h2 className="ellipsis">{row ? rowTitle(table.labelField, row) : `新增到「${table.name}」`}</h2>
        <button className="icon" onClick={onClose} aria-label="關閉">✕</button>
      </header>
      <form id="record" onSubmit={(e) => { e.preventDefault(); save() }}>
        {table.fields.map((f, i) => {
          // 自動編號對新手沒有意義，表格上也不顯示。
          if (f.readonly && (!row || f.primaryKey)) return null
          const id = `record-${i}`
          const href = linkOf(f, row?.values[f.name])
          return (
            <div className="record-field" key={f.name}>
              <label htmlFor={id}>
                <span className="kind" data-kind={f.kind} aria-hidden>{f.formula ? '＝' : f.lookup ? '↗' : KIND_ICON[f.kind]}</span>{f.name}
                {f.lookup && <span className="hint">從「{f.lookup.link}」帶出來</span>}
                {f.formula && <span className="hint">＝ {formulaText(f.formula)}</span>}
                {canEdit && !f.readonly && <OpenLink field={f} value={f.name in draft ? draft[f.name] : row?.values[f.name]} />}
                {f.required && <span className="required">必填</span>}
              </label>
              {f.readonly || !canEdit
                ? <output id={id}>{row && (href ? <a href={href} target="_blank" rel="noopener noreferrer">{display(f, row)}</a> : display(f, row))}</output>
                : <ValueInput id={id} field={f} value={f.name in draft ? draft[f.name]! : row?.values[f.name] ?? null}
                    label={f.name in labels ? labels[f.name] : row?.labels[f.name]}
                    onChange={(v, label) => {
                      setDraft({ ...draft, [f.name]: v })
                      if (f.kind === 'link') setLabels({ ...labels, [f.name]: label ?? null })
                    }} />}
            </div>
          )
        })}
        {backlinks.map((b) => (
          <div className="record-field" key={`${b.table}/${b.field}`}>
            <h3>相關的「{b.table}」{backlinks.some((x) => x !== b && x.table === b.table) && `，依「${b.field}」`}（{b.total}）</h3>
            {b.total === 0 ? <p className="hint">還沒有資料。</p> : (
              <ul className="backlinks">
                {b.rows.map((r) => <li key={r.id}>{r.label || `#${r.id}`}</li>)}
                {b.total > b.rows.length && <li className="hint">還有 {b.total - b.rows.length} 筆</li>}
              </ul>
            )}
          </div>
        ))}
        {row?.id && table.primaryKey && <RowHistory table={table} id={row.id} open={showHistory} onRevert={onRevert} />}
      </form>
      {(canEdit || (row && table.can.delete)) && (
        <footer>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            {row && table.can.delete && <button className="danger quiet" onClick={onDelete}>刪除這筆</button>}
            {canEdit && <button className="primary" form="record" disabled={busy || (row !== null && !dirty)}>{row ? '儲存' : '新增'}</button>}
          </div>
        </footer>
      )}
    </aside>
  )
}
