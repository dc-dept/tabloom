import { useEffect, useState } from 'react'
import type { Change, Table, TableEdit } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { textOf } from './RowHistory.tsx'
import { Dialog } from './ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const keyOf = (e: TableEdit) => `${e.id} ${e.field}`

/** 整張表最近改了什麼。改錯好幾筆時，勾一勾就一次改回去。 */
export function RecentDialog({ table, onClose, onRevert }: { table: Table; onClose: () => void; onRevert: (update: NonNullable<Change['update']>, count: number) => Promise<void> }) {
  const api = useApi()
  const [edits, setEdits] = useState<TableEdit[] | null>(null)
  const [error, setError] = useState('')
  const [who, setWho] = useState(''), [field, setField] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { api.recentEdits(table.name).then(setEdits, (e: Error) => setError(e.message)) }, [api, table.name])
  const fieldOf = (e: TableEdit) => table.fields.find((f) => f.name === e.field)!
  const shown = (edits ?? []).filter((e) => (!who || e.by === who) && (!field || e.field === field))
  const can = (e: TableEdit) => e.latest && table.can.update && !fieldOf(e).readonly
  const open = shown.filter(can), chosen = open.filter((e) => picked.has(keyOf(e)))
  const revert = useAction(async () => {
    const rows = new Map<string, NonNullable<Change['update']>[number]>()
    for (const e of chosen) {
      const row = rows.get(e.row) ?? { id: e.row, values: {}, expect: {} }
      row.values[e.field] = e.before
      row.expect![e.field] = e.after
      rows.set(e.row, row)
    }
    await onRevert([...rows.values()], rows.size)
  }, onClose)
  const people = [...new Set((edits ?? []).map((e) => e.by))], fields = [...new Set((edits ?? []).map((e) => e.field))]
  return (
    <Dialog title={`「${table.name}」最近改了什麼`} onClose={onClose}>
      {!edits && !error && <p className="hint">讀取中…</p>}
      {edits?.length === 0 && <p>最近一年還沒有人在 tabloom 裡改過這張表。</p>}
      {edits && edits.length > 0 && (
        <>
          <p className="hint">最新的在最上面。改錯的勾起來，就能一次改回原本的內容。刪掉的在「最近刪除的資料」。</p>
          <div className="recent-tools">
            {people.length > 1 && <select aria-label="誰改的" value={who} onChange={(e) => setWho(e.target.value)}><option value="">所有人改的</option>{people.map((p) => <option key={p}>{p}</option>)}</select>}
            {fields.length > 1 && <select aria-label="改了哪一欄" value={field} onChange={(e) => setField(e.target.value)}><option value="">每一欄</option>{fields.map((f) => <option key={f}>{f}</option>)}</select>}
            {open.length > 1 && <label className="toggle"><input type="checkbox" checked={chosen.length === open.length} onChange={(e) => setPicked(new Set(e.target.checked ? open.map(keyOf) : []))} />全部勾選</label>}
          </div>
          <ul className="recent">
            {shown.map((e) => (
              <li key={keyOf(e)}>
                <label className="toggle">
                  {can(e) ? <input type="checkbox" checked={picked.has(keyOf(e))} onChange={(x) => { const next = new Set(picked); if (x.target.checked) next.add(keyOf(e)); else next.delete(keyOf(e)); setPicked(next) }} /> : <span className="no-check" />}
                  <span><strong>{e.name || '未命名'}</strong>的「{e.field}」<del>{textOf(fieldOf(e), e.before, e)}</del> → {textOf(fieldOf(e), e.after, e)}
                    <span className="hint">{when.format(new Date(e.at))}　{e.by.split('@')[0]}{!e.latest && '　後來又改過'}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {(error || revert.error) && <p className="error" role="alert">{error || revert.error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button>{open.length > 0 && <button className="primary" disabled={revert.busy || !chosen.length} onClick={revert.run}>{chosen.length ? `把這 ${chosen.length} 項改回去` : '改回去'}</button>}</div>
    </Dialog>
  )
}
