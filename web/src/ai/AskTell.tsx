import { useEffect, useState } from 'react'
import type { MeasureAsk, TellAsk } from '../../../shared/ai/ask.ts'
import type { Row, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { textOf } from '../row/RowHistory.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { rowTitle } from '../ui/format.ts'
import { Dialog } from '../ui/ui.tsx'

/** AI 照同事的步驟準備好、要告訴維護的人的話：整份內容看得到，按了才送出。 */
export function AskTell({ ask, asked, table, onClose }: { ask: string; asked: TellAsk; /** 沒有對應的表時是空的，交給管理者。 */ table?: Table; onClose: () => void }) {
  const api = useApi()
  const [row, setRow] = useState<Row | null | undefined>(undefined), [error, setError] = useState(''), [sent, setSent] = useState('')
  const wrong = asked.row !== undefined, lost = asked.table !== undefined && !table
  useEffect(() => {
    if (!wrong || !table) return
    api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: asked.row! }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows }) => setRow(rows[0] ?? null), (e: Error) => setError(e.message))
  }, [api, table?.name, asked])
  const to = table ? `維護「${table.name}」的人` : '資料庫的管理者'
  const go = useAction(async () => { const { again } = await api.sendAsk(ask); setSent(again ? '這一件之前送過了，還在等他處理。' : `已經告訴${to}。`) }, () => {})
  const ready = !lost && (!wrong || !!row), title = wrong && table && row ? rowTitle(table, row) : ''
  const show = (name: string, value: Row['values'][string]) => { const f = table!.fields.find((x) => x.name === name); return f ? textOf(f, value, { field: name, before: null, after: null, labels: {} }) : String(value ?? '') }
  return (
    <Dialog title={`「${asked.key}」想告訴${to}`} onClose={onClose}>
      {sent ? <p role="status"><strong>{sent}</strong></p> : ready ? <>
        <p className="ai-stand"><strong>還沒送出</strong>，按「送出」之後，{to}會看到下面的內容。{wrong ? '會寫是你說的。' : '不會寫是誰問的。'}</p>
        {wrong && <p>「{title}」這一筆寫錯了</p>}
        {asked.changes.length > 0 && <ul className="people">{asked.changes.map((c) => <li key={c.field}><span>{c.field}</span><span className="hint">{show(c.field, row!.values[c.field] ?? null)} → {show(c.field, c.value)}</span></li>)}</ul>}
        {asked.note && <blockquote className="tell-note">{asked.note}</blockquote>}
        <p className="hint">這是 AI 寫的。有不該給他看的內容，就不要送。</p>
      </> : !error && !lost && <p className="hint">{row === null ? '這一筆已經刪除，或你看不到它了。' : '讀取中…'}</p>}
      {(error || lost || go.error) && <p className="error" role="alert">{error || go.error || `找不到「${asked.table}」，可能改名或刪除了。`}</p>}
      <div className="actions">{ready && !sent ? <><button onClick={onClose}>不要送</button><button className="primary" disabled={go.busy} onClick={go.run}>{go.busy ? '送出中…' : '送出'}</button></> : <button onClick={onClose}>關閉</button>}</div>
    </Dialog>
  )
}

/** 算法的問題或修改：說出整份內容，按了負責人才看得到。 */
export function AskMeasure({ ask, asked, onClose }: { ask: string; asked: MeasureAsk; onClose: () => void }) {
  const api = useApi()
  const [sent, setSent] = useState(false)
  const go = useAction(async () => { await api.sendAsk(ask); setSent(true) }, () => {})
  const wrong = asked.send.do === 'wrong', to = `「${asked.name}」的負責人`
  return (
    <Dialog title={wrong ? `「${asked.key}」想說「${asked.name}」算得不對` : `「${asked.key}」想改「${asked.name}」的算法`} onClose={onClose}>
      {sent ? <p role="status"><strong>{wrong ? `已經告訴${to}。` : '已經提出來了。'}</strong>{!wrong && '還沒有換新，到「數字的算法」看得到前後差多少。'}</p> : <>
        <p className="ai-stand"><strong>還沒送出</strong>，按「送出」之後，{to}會看到下面的內容，也會寫是你說的。現在的算法不會馬上改。</p>
        {asked.says.map((s) => <div key={s.label}><strong>{s.label}</strong><blockquote className="tell-note">{s.text}</blockquote></div>)}
        <p className="hint">這是 AI 寫的。有不該給他看的內容，就不要送。</p>
      </>}
      {go.error && <p className="error" role="alert">{go.error}</p>}
      <div className="actions">{sent ? <button onClick={onClose}>關閉</button> : <><button onClick={onClose}>不要送</button><button className="primary" disabled={go.busy} onClick={go.run}>{go.busy ? '送出中…' : '送出'}</button></>}</div>
    </Dialog>
  )
}
