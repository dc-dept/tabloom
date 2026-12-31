import { useState } from 'react'
import type { IdleAction, IdleWhy, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { day, howLong } from '../database/life.ts'

const WHY: Record<IdleWhy, string> = {
  direct: '別的程式可能還在讀', report: '還有報告或提醒會自動送出', automation: '還有自動化會用到', form: '表單還開放給大家填', remind: '還有人設了提醒',
}

/** 自己負責的表很久沒有人用時，一打開就問；一次只問一張。 */
export function IdleQuestion({ tables, reload, onOpen }: { tables: Table[]; reload: () => Promise<void>; onOpen: (table: string) => void }) {
  const api = useApi()
  const [later, setLater] = useState(false)
  const { error, busy, run } = useAction(async (table: string, to: IdleAction) => { await api.decideIdle(table, to); await reload() }, () => {})
  const asked = tables.filter((t) => t.idle?.mine || t.archived?.mine && t.archived.ask), [t] = asked
  if (later || !t) return null
  const more = asked.length > 1 && `還有 ${asked.length - 1} 張也要你決定。`
  const wrong = error && <span className="error"> {error}</span>
  if (t.archived) return (
    <p className="banner" role="status">
      <span>「{t.name}」封存了 {howLong(t.archived.at)}，都沒有人用，要刪除嗎？{more}{wrong}</span>
      <button disabled={busy} onClick={() => run(t.name, 'use')}>先留著</button>
      <button className="link" onClick={() => onOpen(t.name)}>打開來決定</button>
      <button className="link" onClick={() => setLater(true)}>之後再說</button>
    </p>
  )
  const { since, due, why } = t.idle!
  return (
    <p className="banner" role="status">
      <span>「{t.name}」已經 {howLong(since)}沒有人用了。{due ? `${day(due)}會收進封存區，隨時可以拿回來。` : `${why.map((w) => WHY[w]).join('、')}，所以不會自動封存。`}{more}{wrong}</span>
      <button disabled={busy} onClick={() => run(t.name, 'use')}>還要用</button>
      <button disabled={busy} title="一年只用一次的表，選這個就不會再問" onClick={() => run(t.name, 'keep')}>一直留著</button>
      <button disabled={busy} onClick={() => run(t.name, 'archive')}>現在就封存</button>
      <button className="link" onClick={() => onOpen(t.name)}>打開來看</button>
      <button className="link" onClick={() => setLater(true)}>之後再說</button>
    </p>
  )
}

/** 打開封存的表時，說清楚為什麼不能改、怎麼拿回來。 */
export function ArchivedNotice({ table, manager, reload, onDelete }: { table: Table; /** 自己就是負責人時是 null。 */ manager: string | null; reload: () => Promise<void>; onDelete: () => void }) {
  const api = useApi()
  const { error, busy, run } = useAction(async () => { await api.decideIdle(table.name, 'restore'); await reload() }, () => {})
  const { at, by, can } = table.archived!
  return (
    <p className="banner" role="status">
      <span><b className="tag">已封存</b> 只能看，不能改。{by ? `${by} 在 ${day(at)}收進來的。` : `很久沒有人用，${day(at)}自動收進來的。`}{!can && `要改的話，請${manager ? `負責人（${manager}）` : '建立這張表的人'}拿回來。`}{error && <span className="error"> {error}</span>}</span>
      {can && <button disabled={busy} onClick={() => run()}>拿回來用</button>}
      {can && <button className="link" onClick={onDelete}>刪除表格…</button>}
    </p>
  )
}
