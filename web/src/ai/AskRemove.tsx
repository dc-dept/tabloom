import { useEffect, useState } from 'react'
import type { RowsAsk } from '../../../shared/ai/ask.ts'
import type { Attachment, Change, Row, Table } from '../../../shared/types.ts'
import { sentText } from '../access/Gate.tsx'
import { useApi } from '../api.ts'
import { RemoveDialog } from '../row/RemoveDialog.tsx'
import { rowTitle } from '../ui/format.ts'
import { Dialog } from '../ui/ui.tsx'

/** AI 想刪的那幾筆：打開的是平常刪除前的同一個畫面，連著什麼、救不救得回來都先看得到。 */
export function AskRemove({ asked, table, tables, onDone, onClose }: { asked: RowsAsk; table: Table; tables: Table[]; onDone: (undo: Change | null, message: string) => void; onClose: () => void }) {
  const api = useApi()
  const [found, setFound] = useState<({ rows: Row[] } & Attachment) | null>(null), [error, setError] = useState('')
  useEffect(() => {
    const look = async () => {
      const { rows } = await api.query(table.name, { match: 'any', filters: asked.rows.map((id) => ({ field: table.primaryKey!, op: 'is' as const, value: id })), sorts: [], search: '', offset: 0, limit: asked.rows.length })
      return { rows, ...(rows.length ? await api.attached(table.name, rows.map((r) => r.id!)) : { found: [] }) }
    }
    look().then(setFound, (e: Error) => setError(e.message))
  }, [api, table.name, asked])
  if (!found?.rows.length) return <Dialog title={`「${asked.key}」想刪除「${table.name}」的資料`} onClose={onClose}>{error ? <p className="error" role="alert">{error}</p> : <p>{found ? '這些已經刪掉了。' : '讀取中…'}</p>}<div className="actions"><button onClick={onClose}>關閉</button></div></Dialog>
  const { rows } = found
  return <RemoveDialog {...found} table={table} tables={tables} by={asked.key} onClose={onClose} onConfirm={async (change, along) => {
    const { undo, proposed } = await api.change(table.name, change)
    const what = (rows.length === 1 ? `「${rowTitle(table, rows[0]!)}」` : ` ${rows.length} 筆`) + (along ? `和連著的 ${along.toLocaleString()} 筆` : '')
    onDone(undo, proposed ? sentText(proposed, !!undo, table.gate) : `已刪除${what}`)
  }} />
}
