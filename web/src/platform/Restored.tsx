import { useEffect, useState } from 'react'
import { heldText, type Held, type RestoredPage } from '../../../shared/platform/restored.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { month: 'long', day: 'numeric' })

/** 還原備份之後，把先沒有恢復的告訴能決定的人；處理完就不再出現。 */
export function RestoredNotice({ onDone }: { onDone: () => void }) {
  const [page, setPage] = useState<RestoredPage | null>(null)
  const [hidden, setHidden] = useState(false)
  const [open, setOpen] = useState(false)
  const load = () => account.restored().then(setPage, () => {})
  useEffect(() => { void load() }, [])
  if (open && page) return <RestoredDialog page={page} onChanged={async () => { await load(); onDone() }} onClose={() => setOpen(false)} />
  if (hidden || !page?.at) return null
  const { at, compared, items, closed } = page
  return (
    <p className="banner" role="status">
      <span>{day(at)}還原過備份。{!compared ? '沒有之前的權限可以比，請看過誰有權限。' : items.length > 0 ? `備份之後收回的 ${items.length} 項先沒有恢復。` : `${closed.length} 個資料庫還在整理權限。`}</span>
      <button onClick={() => setOpen(true)}>打開來看</button>
      <button className="link" onClick={() => setHidden(true)}>之後再說</button>
    </p>
  )
}

/** 勾了才恢復；沒有勾的留著，決定都不恢復才收起來。 */
function RestoredDialog({ page: { compared, items, closed }, onChanged, onClose }: { page: RestoredPage; onChanged: () => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const places = [...new Map(items.map((i) => [i.database?.id ?? '', i.database?.name ?? '所有資料庫'])).entries()]
  const can = items.filter((i) => i.kind !== 'owner').map((i) => i.id)
  const save = useAction(async (answer: { give: string[]; leave: string[]; seen?: boolean }) => {
    const { failed } = await account.decideRestored(answer)
    const given = answer.give.length - failed.length
    setMessage([given > 0 && `已恢復 ${given} 項。`, answer.leave.length > 0 && `${answer.leave.length} 項不恢復。`,
      ...failed.map((f) => { const i = items.find((x) => x.id === f.id)!; return `${heldText(i).title}沒有恢復：${f.why}` })].filter(Boolean).join(''))
    setPicked([])
    await onChanged()
  }, () => {})
  const row = (i: Held) => {
    const { title, more } = heldText(i), text = <span className="what">{title}<small className="hint">{more}</small></span>
    return <li key={i.id}>{i.kind === 'owner' ? text : <label className="toggle"><input type="checkbox" checked={picked.includes(i.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />{text}</label>}</li>
  }
  return (
    <Dialog wide title="還原備份之後" onClose={onClose}>
      {message && <p className="notice" role="status">{message}</p>}
      {closed.length > 0 && <p>{closed.map((n) => `「${n}」`).join('、')}還在整理權限，好了才會開放。</p>}
      {!compared && <p>這份備份還原到新的地方，沒有之前的權限可以比。每個人的權限照備份當時，可能有已經離職或收回的，請到每個資料庫看過。</p>}
      {items.length > 0 ? <>
        <Hint>{compared ? '這些在備份之後收回、停用或換掉了，所以先沒有恢復。要恢復的才勾。' : '這些先停著，確定還要用的才勾。'}</Hint>
        {can.length > 1 && <label className="toggle"><input type="checkbox" checked={picked.length === can.length} onChange={(e) => setPicked(e.target.checked ? can : [])} />全選（{can.length}）</label>}
        {places.map(([id, name]) => <section key={id}><h3>{name}</h3><ul className="people restored">{items.filter((i) => (i.database?.id ?? '') === id).map(row)}</ul></section>)}
      </> : !closed.length && compared && <p>都處理好了。</p>}
      {save.error && <p className="error" role="alert">{save.error}</p>}
      <div className="actions">
        <button onClick={onClose}>關閉</button>
        {!compared && <button disabled={save.busy} onClick={() => save.run({ give: [], leave: [], seen: true })}>權限都看過了</button>}
        {items.length > 0 && !picked.length && <button disabled={save.busy} onClick={() => save.run({ give: [], leave: items.map((i) => i.id) })}>都不恢復</button>}
        {can.length > 0 && <button className="primary" disabled={!picked.length || save.busy} onClick={() => save.run({ give: picked, leave: [] })}>{picked.length ? `恢復勾選的 ${picked.length} 項` : '先勾要恢復的'}</button>}
      </div>
    </Dialog>
  )
}
