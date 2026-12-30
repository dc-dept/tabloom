import { useState } from 'react'
import { Dialog } from './ui.tsx'

/** 一種標示：開著時用哪個欄位記；可以選的不只一個時才列出來挑。 */
export interface Marking {
  name: string; what: string; on: boolean
  /** 表裡本來就有，不必也不能取消。 */
  always?: boolean
  /** 不能開的原因，例如沒有加欄位的權限。 */
  blocked?: string
  turn: (on: boolean) => Promise<unknown>
  choices?: { value: string; names: string[]; pick: (name: string) => void }
  again?: { text: string; run: () => Promise<unknown> }
  /** 勾好以後接著做的事。 */
  next?: { text: string; run: () => void }
}

/** 時程除了日期，還要標什麼：先後、里程碑、大項小項、原定計畫。 */
export function PlanMarks({ list, onClose }: { list: Marking[]; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  /** 正在存的那一項先照按下去的樣子顯示。 */
  const [want, setWant] = useState<{ name: string; on: boolean } | null>(null)
  const run = (work: () => Promise<unknown>) => { setBusy(true); void work().finally(() => { setBusy(false); setWant(null) }) }
  return (
    <Dialog title="這份時程還要標什麼" onClose={onClose}>
      <ul className="markings">
        {list.map((m) => (
          <li key={m.name}>
            <label className="toggle"><input type="checkbox" aria-label={m.name} checked={want?.name === m.name ? want.on : m.on} disabled={busy || m.always || !!m.blocked && !m.on} onChange={(e) => { const on = e.target.checked; setWant({ name: m.name, on }); run(() => m.turn(on)) }} /><strong>{m.name}</strong></label>
            <p className="hint">{m.what}{m.blocked && !m.on && `（${m.blocked}）`}</p>
            {m.on && m.choices && m.choices.names.length > 1 && <label className="marking-field">記在哪個欄位<select value={m.choices.value} disabled={busy} onChange={(e) => m.choices!.pick(e.target.value)}>{m.choices.names.map((n) => <option key={n}>{n}</option>)}</select></label>}
            {m.on && m.next && <button type="button" disabled={busy} onClick={m.next.run}>{m.next.text}</button>}
            {m.on && m.again && <button type="button" disabled={busy} onClick={() => run(m.again!.run)}>{m.again.text}</button>}
          </li>
        ))}
      </ul>
      <p className="hint">勾選時會自動加上需要的欄位，大家都看得到。取消勾選只是不顯示，記過的內容都還在。</p>
      <div className="actions"><button className="primary" onClick={onClose}>好了</button></div>
    </Dialog>
  )
}
