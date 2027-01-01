import { useEffect, useState } from 'react'
import type { GuestsAsk } from '../../../shared/ai/ask.ts'
import type { Table, TableStage } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog } from '../ui/ui.tsx'

/** 把自己的草稿（例如名片）給某幾位同事看；按了才分享，和在「草稿」視窗邀請他一樣。 */
export function AskGuests({ asked, table, onPart, onDone, onClose }: { asked: GuestsAsk; table: Table; onPart: () => Promise<void>; onDone: (message: string) => void; onClose: () => void }) {
  const api = useApi()
  const [stage, setStage] = useState<TableStage | null>(null), [error, setError] = useState('')
  useEffect(() => { api.stage(table.name).then(setStage, (e: Error) => setError(e.message)) }, [api, table.name])
  const guests = stage?.draft?.guests ?? [], fresh = asked.people.filter((p) => !guests.includes(p.user)), who = fresh.map((p) => p.email).join('、')
  const go = useAction(async () => {
    await api.setStage(table.name, { draft: true, guests: [...guests, ...fresh.map((p) => p.user)] })
    await onPart()
    onDone(`「${table.name}」分享給 ${who} 了`)
  }, () => {})
  return (
    <Dialog title={`「${asked.key}」想分享「${table.name}」`} onClose={onClose}>
      {stage && <p className="ai-stand">{fresh.length ? <><strong>還沒分享</strong>，按「分享」之後，下面的人就看得到整張表，包含圖片與原圖。</> : <strong>他們已經看得到了。</strong>}</p>}
      {stage && fresh.length > 0 && <><ul className="people">{fresh.map((p) => <li key={p.user}><span className="ellipsis">{p.email}</span></li>)}</ul>
        <p className="hint">他在這個資料庫可以改資料的話，這張也能改。其他同事還是看不到，之後按表名旁邊的「草稿」可以收回。</p></>}
      {!stage && !error && <p className="hint">讀取中…</p>}
      {(error || go.error) && <p className="error" role="alert">{error || go.error}</p>}
      <div className="actions">{fresh.length && stage ? <><button onClick={onClose}>不要分享</button><button className="primary" disabled={go.busy} onClick={go.run}>{go.busy ? '分享中…' : '分享'}</button></> : <button onClick={onClose}>關閉</button>}</div>
    </Dialog>
  )
}
