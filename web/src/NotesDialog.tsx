import { useState } from 'react'
import { isBorrowed, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'

/** 寫下表格與欄位是什麼意思；同事看得到，AI 助理查資料時也會參考。 */
export function NotesDialog({ table, onClose, onDone }: { table: Table; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi()
  const [about, setAbout] = useState(table.note ?? '')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const fields = table.fields.filter((f) => !f.primaryKey && !isBorrowed(f))
  const { error, busy, run } = useAction(async () => {
    const changed = Object.fromEntries(fields.flatMap((f) => (notes[f.name] === undefined || notes[f.name]!.trim() === (f.note ?? '') ? [] : [[f.name, notes[f.name]!]])))
    await api.saveNotes(table.name, { ...(about.trim() !== (table.note ?? '') && { table: about }), fields: changed })
    await onDone()
  }, onClose)
  return (
    <Dialog title={`「${table.name}」的說明`} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">光看名稱不清楚的才要寫，例如單位、縮寫，或什麼時候要填。同事把滑鼠移到欄位名稱上就看得到，AI 助理查資料時也會參考。</p>
        <label>這張表記了什麼<input autoFocus maxLength={1000} placeholder="例如：可以報價給客戶的產品，由產品部維護" value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <div className="notes">
          {fields.map((f) => (
            <label key={f.name}><span className="ellipsis" title={f.name}>{f.name}</span>
              <input maxLength={1000} value={notes[f.name] ?? f.note ?? ''} onChange={(e) => setNotes({ ...notes, [f.name]: e.target.value })} /></label>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy}>儲存</button></div>
      </form>
    </Dialog>
  )
}
