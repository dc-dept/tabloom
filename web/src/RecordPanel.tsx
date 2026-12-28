import { useEffect, useState } from 'react'
import type { Backlink, CellValue, Row, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { display, KIND_ICON, rowTitle } from './format.ts'
import { ValueInput } from './ValueInput.tsx'

interface Props {
  table: Table
  /** null 表示填寫新的一筆。 */
  row: Row | null
  onClose: () => void
  onChanged: () => void
  onDeleted: (label: string, trash: string | null) => void
}

/** 單筆資料的完整內容；修改後按儲存才寫入。 */
export function RecordPanel({ table, row, onClose, onChanged, onDeleted }: Props) {
  const api = useApi()
  const [draft, setDraft] = useState<Record<string, CellValue>>({})
  const [labels, setLabels] = useState<Record<string, string | null>>({})
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canEdit = row ? table.can.update : table.can.insert
  const dirty = Object.keys(draft).length > 0

  useEffect(() => {
    if (row?.id && table.primaryKey) api.backlinks(table.name, row.id).then(setBacklinks, (e: Error) => setError(e.message))
  }, [api, table.name, row?.id])

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    action().then(() => { onChanged(); onClose() }, (e: Error) => { setError(e.message); setBusy(false) })
  }

  return (
    <aside className="panel" aria-label="單筆資料" onKeyDown={(e) => { if (e.key === 'Escape' && !dirty) onClose() }}>
      <header>
        <h2 className="ellipsis">{row ? rowTitle(table.labelField, row) : `新增到「${table.name}」`}</h2>
        <button className="icon" onClick={onClose} aria-label="關閉">✕</button>
      </header>
      <form id="record" onSubmit={(e) => { e.preventDefault(); run(() => (row ? api.update(table.name, row.id!, draft) : api.insert(table.name, draft))) }}>
        {table.fields.map((f, i) => {
          if (!row && f.readonly) return null
          const id = `record-${i}`
          return (
            <div className="record-field" key={f.name}>
              <label htmlFor={id}>
                <span className="kind" data-kind={f.kind} aria-hidden>{KIND_ICON[f.kind]}</span>{f.name}
                {f.required && <span className="required">必填</span>}
              </label>
              {f.readonly || !canEdit
                ? <output id={id}>{row && display(f, row)}</output>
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
            <h3>「{b.table}」的「{b.field}」連到這裡（{b.total}）</h3>
            {b.total === 0 ? <p className="hint">還沒有資料。</p> : (
              <ul className="backlinks">
                {b.rows.map((r) => <li key={r.id}>{r.label || `#${r.id}`}</li>)}
                {b.total > b.rows.length && <li className="hint">還有 {b.total - b.rows.length} 筆</li>}
              </ul>
            )}
          </div>
        ))}
      </form>
      {(canEdit || (row && table.can.delete)) && (
        <footer>
          {error && <p className="error" role="alert">{error}</p>}
          {confirming ? (
            <div className="actions">
              <span>{table.restorable ? '7 天內可以復原。' : '刪除後無法復原。'}</span>
              <button onClick={() => setConfirming(false)}>取消</button>
              <button className="danger" disabled={busy} onClick={() => run(async () => onDeleted(rowTitle(table.labelField, row!), (await api.remove(table.name, row!.id!)).trash))}>確定刪除</button>
            </div>
          ) : (
            <div className="actions">
              {row && table.can.delete && <button className="danger quiet" onClick={() => setConfirming(true)}>刪除這筆</button>}
              {canEdit && <button className="primary" form="record" disabled={busy || (row !== null && !dirty)}>{row ? '儲存' : '新增'}</button>}
            </div>
          )}
        </footer>
      )}
    </aside>
  )
}
