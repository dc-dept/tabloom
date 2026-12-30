import { useCallback, useEffect, useState } from 'react'
import type { DeletedRow, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog, Hint } from './ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

export function TrashDialog({ table, keeper, onClose, restore }: { table: Table; /** 這個資料庫的管理者，看得到大家刪除的。 */ keeper: boolean; onClose: () => void; restore: (ids: string[]) => Promise<void> }) {
  const api = useApi()
  const [rows, setRows] = useState<DeletedRow[] | null>(null)
  const load = useCallback(() => api.trash(table.name).then(setRows), [api, table.name])
  const [back, setBack] = useState('')
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const everything = useAction(async () => { await restore(rows!.map((r) => r.id)); setBack(`${rows!.length} 筆`); await load() }, () => {})

  return (
    <Dialog title={`「${table.name}」最近刪除的資料`} onClose={onClose}>
      <Hint>{keeper ? '大家刪除的資料 7 天內都能救回。只有刪除的人和你看得到，救回後會記下是誰救回的。超過 7 天的，一年內仍能在「回看某一天的樣子」看到當時的內容。' : '你刪除的資料 7 天內都能救回，只有你和管理者看得到。超過 7 天的不能救回，一年內仍能在「回看某一天的樣子」看到當時的內容。'}</Hint>
      {back && <Hint className="notice" role="status">{back}已經救回來了。</Hint>}
      {rows?.length === 0 && !back && <p>沒有可以復原的資料。</p>}
      {rows && rows.length > 1 && <p><button disabled={everything.busy} onClick={everything.run}>{rows.length >= 100 ? '最近的 100 筆' : `這 ${rows.length} 筆`}全部復原</button></p>}
      {everything.error && <p className="error" role="alert">{everything.error}</p>}
      <ul className="people">
        {rows?.map((r) => <Item key={r.id} row={r} restore={async () => { await restore([r.id]); setBack(`「${r.label || '未命名'}」`); await load() }} />)}
      </ul>
      {list.error && <p className="error" role="alert">{list.error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function Item({ row, restore }: { row: DeletedRow; restore: () => Promise<void> }) {
  const { error, busy, run } = useAction(restore, () => {})
  return (
    <li>
      <span className="ellipsis">{row.label || '未命名'}{error && <span className="error" role="alert"> {error}</span>}</span>
      <span className="hint">{row.by && `${row.by} 刪除，`}{when.format(new Date(row.deletedAt))}</span>
      <button className="link" disabled={busy} onClick={run}>復原</button>
    </li>
  )
}
