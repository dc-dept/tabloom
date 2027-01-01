import { useState } from 'react'
import type { Attached, Attachment, Change, Row, Table } from '../../../shared/types.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, personName, rowTitle } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const WHY = { can: '你不能刪除這張表的資料。', gate: '這張表的刪除要先經過同意，請到那裡刪。', lost: '這些不能在這裡一起刪。' }
/** 要刪的資料有別的資料連著時，先列出來。預設只刪這一筆；勾了的才一起刪。 */
export function RemoveDialog({ table, tables, rows, found, unseen, many, by, onClose, onConfirm }: Attachment & {
  /** 是哪個 AI 想刪的；本人沒有自己勾，所以每一筆都列出來。 */
  by?: string; table: Table; tables: Table[]; rows: Row[]; onClose: () => void
  /** along 是一起刪了別的幾筆。 */
  onConfirm: (change: Pick<Change, 'remove' | 'also' | 'forever'>, along: number) => Promise<void>
}) {
  const [picked, setPicked] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map())
  const of = (a: Attached) => picked.get(a.table) ?? new Set<string>()
  const put = (a: Attached, ids: string[], on: boolean) => { const next = new Set(of(a)); for (const id of ids) if (on) next.add(id); else next.delete(id); setPicked(new Map(picked).set(a.table, next)) }
  const count = found.reduce((n, a) => n + of(a).size, 0), stay = found.filter((a) => !a.falls).reduce((n, a) => n + a.total, 0), fall = found.filter((a) => a.falls).reduce((n, a) => n + a.total, 0)
  /** 刪了就沒了；看不到全部的人不能決定這件事。 */
  const gone = !table.restorable || many, closed = many && table.unseen
  // 一定要挑一筆的欄位不能變空白，留著的話資料庫不會讓這一筆刪掉。
  const stuck = !gone ? found.find((a) => a.required && of(a).size < a.total) : undefined
  const deeper = found.some((a) => a.rows.some((r) => r.deeper && of(a).has(r.id)))
  const { error, busy, run } = useAction(() => {
    const own = found.find((a) => a.table === table.name)
    const also = found.flatMap((a) => (a !== own && of(a).size ? [{ table: a.table, remove: [...of(a)] }] : []))
    return onConfirm({ remove: [...rows.map((r) => r.id!), ...(own ? of(own) : [])], ...(also.length && { also }), ...(many && { forever: true }) }, count)
  }, onClose)
  const what = rows.length === 1 ? '這一筆' : `這 ${rows.length.toLocaleString()} 筆`
  return (
    <Dialog title={rows.length === 1 ? `刪除「${rowTitle(table, rows[0]!)}」？` : `刪除 ${rows.length.toLocaleString()} 筆資料？`} onClose={onClose}>
      {by && <><p className="ai-stand">「{by}」想刪除「{table.name}」的{what}，<strong>還沒刪</strong>。</p>
        <ul className="asked-rows">{rows.map((r) => <li key={r.id}><b>{rowTitle(table, r)}</b><span className="hint">{table.fields.filter((f) => f.name !== table.labelField && !(f.primaryKey && f.readonly) && !['checkbox', 'longtext', 'image', 'file'].includes(f.kind)).flatMap((f) => display(f, r) || []).slice(0, 4).join('　')}</span></li>)}</ul></>}
      {closed ? <p className="notice warn" role="alert">牽連的資料太多，系統備份不了，其中有你看不到的。請管理者刪除。</p>
        : gone && <p className="notice warn" role="alert"><strong>刪了就沒了，救不回來。</strong>{many ? '牽連的資料太多，系統備份不了。' : found.length ? '連著的資料可能也會一起不見。' : ''}</p>}
      {fall > 0 && <p>有 {fall.toLocaleString()} 筆連著{what}，會跟著刪除{gone ? '' : '；救回時也一起回來'}。</p>}
      {stay > 0 && !gone && <p>有 {stay.toLocaleString()} 筆別的資料連著{what}。沒有勾的會留下來，只有連過來的那一格變空白。</p>}
      {unseen && !gone && <p>還有你看不到的資料連著{what}，系統會一起備份，救回時接回原樣。</p>}
      {found.length > 0 && <div className="attached">
        {found.map((a) => {
          const mine = of(a), every = [...a.rows.map((r) => r.id), ...a.rest]
          const fields = tables.find((t) => t.name === a.table)?.fields ?? []
          const line = (r: Attached['rows'][number]) => {
            const about = fields.flatMap((f) => { const v = r.about[f.name]; return v === undefined ? [] : f.kind === 'person' ? personName(f, String(v)) : display(f, { id: r.id, values: r.about, labels: {} }) || [] })
            const name = r.label || (about.length ? '' : `#${r.id}`)
            return <span>{name && <b>{name}</b>}{about.length > 0 && <span className={name ? 'hint' : undefined}>{about.join('　')}</span>}</span>
          }
          return (
            <fieldset key={a.table}>
              <legend>{a.table}（{a.total.toLocaleString()} 筆{a.falls && '，跟著刪除'}）</legend>
              {a.falls ? null : a.blocked ? !gone && <p className="hint">{WHY[a.blocked]}</p>
                : !gone && every.length > 1 && <label className="toggle all"><input type="checkbox" checked={mine.size === every.length} ref={(e) => { if (e) e.indeterminate = mine.size > 0 && mine.size < every.length }} onChange={(e) => put(a, every, e.target.checked)} />全部一起刪</label>}
              <ul>
                {a.rows.map((r) => <li key={r.id}>{a.blocked || a.falls || gone ? line(r) : <label className="toggle"><input type="checkbox" checked={mine.has(r.id)} onChange={(e) => put(a, [r.id], e.target.checked)} />{line(r)}</label>}</li>)}
                {a.rest.length > 0 && !gone && <li><label className="toggle"><input type="checkbox" checked={a.rest.every((id) => mine.has(id))} onChange={(e) => put(a, a.rest, e.target.checked)} />其餘 {a.rest.length.toLocaleString()} 筆</label></li>}
                {a.rows.length + (gone ? 0 : a.rest.length) < a.total && <li className="hint">還有 {(a.total - a.rows.length - (gone ? 0 : a.rest.length)).toLocaleString()} 筆</li>}
              </ul>
            </fieldset>
          )
        })}
      </div>}
      {stuck && <p className="notice" role="status">「{stuck.table}」的「{stuck.required}」不能空白。請全部一起刪，或先到那張表改挑別的。</p>}
      {!gone && <Hint>{`刪除後按「復原」會全部回來，7 天內也能從「最近刪除的資料」救回。${deeper ? '勾選的裡面，有些還有別的資料連著；那些會留下來，連過來的那一格變空白。' : ''}`}</Hint>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>取消</button>
        {!closed && <button className="danger" disabled={busy || !!stuck} onClick={run}>{gone ? '還是要刪除' : count ? `一共刪除 ${(rows.length + count).toLocaleString()} 筆` : stay && !fall ? `只刪${what}` : '刪除'}</button>}
      </div>
    </Dialog>
  )
}
