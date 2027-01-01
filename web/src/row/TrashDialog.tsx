import { useCallback, useEffect, useState } from 'react'
import { groupBy } from '../../../shared/table/spread.ts'
import type { ChangeResult, DeletedRow, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

/** 名稱最多寫出幾筆。 */
const SAID = 5
const named = (label?: string | null) => `「${label || '未命名'}」`

/** 救回了什麼、跟著回來的，以及沒有救回的。 */
export function Rescued({ what, along, left }: { what: string } & Pick<ChangeResult, 'along' | 'left'>) {
  return <>
      <div className="notice rescued" role="status">
        <strong>{what}已經救回來了{along && '，一起刪掉的也回來了：'}</strong>
        {along && <ul>{[...groupBy(along, (a) => a.table)].map(([name, some]) => <li key={name}><strong>{name}{some.slice(0, SAID).map((a) => named(a.label)).join('')}{some.length > SAID && `等 ${some.length} 筆`}</strong></li>)}</ul>}
      </div>
      {left && <div className="error" role="alert">{left.slice(0, SAID).map((l, i) => <p key={i}>{l.table && `${l.table}${named(l.label)}沒有救回：`}{l.why}</p>)}{left.length > SAID && <p>一共 {left.length} 筆沒有救回。</p>}</div>}
  </>
}
export const deletedText = (r: DeletedRow) => `${r.by ? `${r.by} 刪除，` : ''}${when.format(new Date(r.deletedAt))}`

export function TrashDialog({ table, keeper, onClose, restore }: { table: Table; /** 這個資料庫的管理者，看得到大家刪除的。 */ keeper: boolean; onClose: () => void; restore: (ids: string[]) => Promise<ChangeResult> }) {
  const api = useApi()
  const [rows, setRows] = useState<DeletedRow[] | null>(null)
  const load = useCallback(() => api.trash(table.name).then(setRows), [api, table.name])
  const [back, setBack] = useState<{ what: string } & Pick<ChangeResult, 'along' | 'left'> | null>(null)
  const rescue = async (ids: string[], what: string) => { const { along, left } = await restore(ids); setBack({ what, along, left }); await load() }
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const everything = useAction(() => rescue(rows!.map((r) => r.id), `${rows!.length} 筆`), () => {})

  return (
    <Dialog title={`「${table.name}」最近刪除的資料`} onClose={onClose}>
      <Hint>{keeper ? '大家刪除的資料 7 天內都能救回。只有刪除的人和你看得到，救回後會記下是誰救回的。超過 7 天的，一年內仍能在「回看某一天的樣子」看到當時的內容。' : '你刪除的資料 7 天內都能救回，只有你和管理者看得到。超過 7 天的不能救回，一年內仍能在「回看某一天的樣子」看到當時的內容。'}</Hint>
      {back && <Rescued {...back} />}
      {rows?.length === 0 && !back && <p>沒有可以復原的資料。</p>}
      {rows && rows.length > 1 && <p><button disabled={everything.busy} onClick={everything.run}>{rows.length >= 100 ? '最近的 100 筆' : `這 ${rows.length} 筆`}全部復原</button></p>}
      {everything.error && <p className="error" role="alert">{everything.error}</p>}
      <ul className="people">
        {rows?.map((r) => <Item key={r.id} row={r} restore={() => rescue([r.id], named(r.label))} />)}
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
      <span className="hint">{deletedText(row)}</span>
      <button className="link" disabled={busy} onClick={run}>復原</button>
    </li>
  )
}
