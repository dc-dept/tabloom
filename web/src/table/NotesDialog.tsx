import { useEffect, useRef, useState } from 'react'
import { isBorrowed, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 寫下表格與欄位是什麼意思；同事看得到，AI 助理查資料時也會參考。 */
export function NotesDialog({ table, field, onClose, onDone }: { table: Table; /** 從這一欄打開的，直接停在它。 */ field?: string; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi()
  const [about, setAbout] = useState(table.note ?? '')
  const [notes, setNotes] = useState<Record<string, string>>({})
  // 視窗打開時會停在第一格，所以等它打開後再移過去。
  const start = useRef<HTMLInputElement>(null)
  useEffect(() => { start.current?.focus() }, [])
  const fields = table.fields.filter((f) => !f.primaryKey && !isBorrowed(f))
  const { error, busy, run } = useAction(async () => {
    const changed = Object.fromEntries(fields.flatMap((f) => (notes[f.name] === undefined || notes[f.name]!.trim() === (f.note ?? '') ? [] : [[f.name, notes[f.name]!]])))
    await api.saveNotes(table.name, { ...(about.trim() !== (table.note ?? '') && { table: about }), fields: changed })
    await onDone()
  }, onClose)
  return (
    <Dialog title={`「${table.name}」的說明`} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>光看名稱不清楚的才要寫，例如單位、縮寫，或什麼時候要填。欄位名稱旁會出現 ⓘ，同事按一下就看得到，AI 助理查資料時也會參考。</Hint>
        <Hint>有別的叫法就寫「也叫：」，例如「也叫：水位、備貨量」。選項前面加上名稱，例如「已下單也叫：成交」。</Hint>
        <label>這張表記了什麼<input ref={field ? undefined : start} maxLength={1000} placeholder="例如：可以報價給客戶的產品，由產品部維護" value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <div className="notes">
          {fields.map((f) => (
            <label key={f.name}><span className="ellipsis" title={f.name}>{f.name}</span>
              <input ref={f.name === field ? start : undefined} maxLength={1000} value={notes[f.name] ?? f.note ?? ''} onChange={(e) => setNotes({ ...notes, [f.name]: e.target.value })} /></label>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy}>儲存</button></div>
      </form>
    </Dialog>
  )
}
