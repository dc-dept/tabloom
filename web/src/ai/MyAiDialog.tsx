import { useCallback, useEffect, useState } from 'react'
import type { Database, KeyChange, MyAi } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { EXPERT } from '../platform/hosted.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { AUTO, AUTO_HINT } from './MyKeysDialog.tsx'
import { AiWork } from './AiWork.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** 平台的 AI 和我看到的一樣，所以只有要不要用一個開關；範圍要改，改的是我自己的權限。 */
export function MyAiDialog({ database, onReview, onChanged, onClose }: { database: Database; onReview: (c: KeyChange) => void; onChanged: (table: string | null) => Promise<void>; onClose: () => void }) {
  const [ai, setAi] = useState<MyAi | null>(null), [changes, setChanges] = useState<KeyChange[]>([]), [message, setMessage] = useState('')
  const load = useCallback(async () => { const [mine, work] = await Promise.all([account.myAi(), account.myKeys(database.id)]); setAi(mine); setChanges(work.changes) }, [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const turn = useAction(async (on: boolean, auto?: boolean) => { await account.setMyAi(on, auto); await load() }, () => {})
  const several = new Set(ai?.recent.map((r) => r.database)).size > 1, part = ai?.state === 'before' && ai.chosen
  return (
    <Dialog title="讓我的 AI 幫忙" onClose={onClose}>
      {!ai && !list.error && <p className="hint">讀取中…</p>}
      {ai && <>
        <label className="toggle"><input type="checkbox" checked={ai.state === 'same' || !!part} disabled={turn.busy} onChange={(e) => turn.run(e.target.checked)} />
          <span>讓{EXPERT ? `「${EXPERT}」` : '平台上的 AI'}替我查、幫我改</span></label>
        {ai.state === 'same' && ai.canAuto && <label className="toggle"><input type="checkbox" checked={ai.auto} disabled={turn.busy} onChange={(e) => turn.run(true, e.target.checked)} /><span>{AUTO}<span className="hint">{AUTO_HINT}</span></span></label>}
        {part ? <div className="notice"><p>你以前只開放了「{part.database}」的{part.tables.map((t) => `「${t}」`).join('') || '表格，但現在都看不到了'}，現在還是照那時的。</p>
          <button className="primary" disabled={turn.busy} onClick={() => turn.run(true)}>改成和我看到的一樣</button></div>
          : ai.state === 'same' ? <Hint>它看得到的和你一樣。{ai.auto ? '' : '要改資料時先列給你看，你按「對」才會寫入。'}你的權限被收回時，它也馬上看不到。</Hint>
            : <Hint>{ai.state === 'before' ? '你以前開放的已經刪除或到期，所以現在關著。' : '現在關著，它什麼都查不到。'}打開以後，它看得到的和你一樣；要改資料時，你按「對」才會寫入。</Hint>}
        {message && <p className="notice" role="status">{message}</p>}
        <AiWork database={database} changes={changes} load={load} onReview={onReview} onChanged={onChanged} onSaid={setMessage} />
        {!!ai.recent.length && <h3>AI 最近查過的表</h3>}
        <ul className="people">{ai.recent.map((r) => <li key={`${r.database}/${r.table}`}><span className="what">{r.table}<span className="hint">{several && `${r.database}　`}{when.format(new Date(r.at))}</span></span></li>)}</ul>
      </>}
      {(list.error || turn.error) && <p className="error" role="alert">{list.error || turn.error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
