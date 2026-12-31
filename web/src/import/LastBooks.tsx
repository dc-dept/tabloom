import { useState } from 'react'
import type { BooksDone } from '../../../shared/import/moving.ts'
import type { Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'

/** 記住剛才搬了哪幾張，離開之後再打開匯入，還能整批改回。 */
const KEY = (db: string) => `tabloom:books:${db}`
interface Remembered { at: string; tables: BooksDone['tables'] }
export const rememberBooks = (db: string, done: BooksDone) => { try { localStorage.setItem(KEY(db), JSON.stringify({ at: new Date().toISOString(), tables: done.tables } satisfies Remembered)) } catch { /* 存不下時，還是可以一張一張刪除 */ } }
export const forgetBooks = (db: string) => localStorage.removeItem(KEY(db))
function lastBooks(db: string, tables: Table[]): Remembered | null {
  try {
    const last = JSON.parse(localStorage.getItem(KEY(db)) ?? 'null') as Remembered | null
    return last && last.tables.every((t) => tables.some((x) => x.name === t.name && x.can.alter)) ? last : null
  } catch { return null }
}
export function LastBooks({ db, tables, onDone }: { db: string; tables: Table[]; onDone: () => Promise<void> }) {
  const api = useApi(), [last] = useState(() => lastBooks(db, tables))
  const undo = useAction(async () => { await api.undoBooks(last!.tables); forgetBooks(db); await onDone() }, () => {})
  if (!last) return null
  return (
    <div className="last-books">
      <span>上次搬進來 {last.tables.length} 張表（{new Date(last.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}）</span>
      <button type="button" className="link" disabled={undo.busy} onClick={() => undo.run()}>{undo.busy ? '改回中…' : '整批改回'}</button>
      {undo.error && <p className="error" role="alert">{undo.error}</p>}
    </div>
  )
}
