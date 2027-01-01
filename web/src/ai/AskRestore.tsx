import { useEffect, useState } from 'react'
import type { RestoreAsk } from '../../../shared/ai/ask.ts'
import type { Change, ChangeResult, DeletedRow, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { deletedText, Rescued } from '../row/TrashDialog.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog } from '../ui/ui.tsx'

/** AI 找到的、刪掉的那幾筆：看過按「對」才救回，和自己在「最近刪除的資料」按復原一樣。 */
export function AskRestore({ asked, table, onDone, onClose }: { asked: RestoreAsk; table: Table; onDone: (undo: Change | null, message: string) => void; onClose: () => void }) {
  const api = useApi()
  const [rows, setRows] = useState<DeletedRow[] | null>(null), [error, setError] = useState('')
  const [back, setBack] = useState<ChangeResult | null>(null)
  useEffect(() => { api.trash(table.name).then((all) => setRows(all.filter((r) => asked.rows.includes(r.id))), (e: Error) => setError(e.message)) }, [api, table.name, asked])
  const what = rows?.length === 1 ? `「${rows[0]!.label || '未命名'}」` : `${rows?.length} 筆`
  const go = useAction(async () => {
    const done = await api.change(table.name, { restore: rows!.map((r) => r.id), whole: true })
    // 有別的跟著回來，或有沒救回的，要留在這裡說清楚。
    if (done.along || done.left) setBack(done)
    else onDone(done.undo, `${what}已經救回來了`)
  }, () => {})
  const close = back ? () => onDone(back.undo, `${what}已經救回來了`) : onClose
  const gone = rows ? asked.rows.length - rows.length : 0
  return (
    <Dialog title={`「${asked.key}」想救回「${table.name}」刪掉的資料`} onClose={close}>
      {back ? <Rescued what={what} {...back} /> : rows && <>
        <p className="ai-stand">{rows.length ? <><strong>還沒救回</strong>，按「對」才會救回。當時一起刪掉的也會回來。</> : <strong>已經救回，或超過 7 天了。</strong>}</p>
        <ul className="people">{rows.map((r) => <li key={r.id}><span className="ellipsis">{r.label || '未命名'}</span><span className="hint">{deletedText(r)}</span></li>)}</ul>
        {gone > 0 && rows.length > 0 && <p className="hint">另外 {gone} 筆已經救回，或超過 7 天了。</p>}
      </>}
      {!rows && !error && <p className="hint">讀取中…</p>}
      {(error || go.error) && <p className="error" role="alert">{error || go.error}</p>}
      <div className="actions">{rows?.length && !back ? <><button onClick={onClose}>不要救</button><button className="primary" disabled={go.busy} onClick={go.run}>{go.busy ? '救回中…' : rows.length === 1 ? '對' : `${rows.length} 筆都對`}</button></> : <button onClick={close}>關閉</button>}</div>
    </Dialog>
  )
}
