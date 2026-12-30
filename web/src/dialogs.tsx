import { useState } from 'react'
import { Dialog } from './ui.tsx'

export function useAction<A extends unknown[]>(action: (...args: A) => Promise<void>, onDone: () => void) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = (...args: A) => {
    setBusy(true)
    setError('')
    action(...args).then(() => { setBusy(false); onDone() }, (e: Error) => { setError(e.message); setBusy(false) })
  }
  return { error, busy, run }
}

/** 還在試的畫面先不給大家看到。 */
export function OnlyMe({ checked, onChange }: { checked: boolean; onChange: (mine: boolean) => void }) {
  return <label className="toggle"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />先只給我自己看，之後可以再給大家</label>
}

/** 把目前的篩選與排序存起來；不能更動大家畫面的人，只能存給自己。 */
export function SaveViewDialog({ shared, initial = '', onClose, onSubmit }: { shared: boolean; /** 先取好的名稱。 */ initial?: string; onClose: () => void; onSubmit: (name: string, mine: boolean, first: boolean) => Promise<void> }) {
  const [name, setName] = useState(initial)
  const [mine, setMine] = useState(!shared), [first, setFirst] = useState(false)
  const { error, busy, run } = useAction(() => onSubmit(name, mine, first && !mine), onClose)
  return (
    <Dialog title="把這個畫面存起來" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <p className="hint">存好後會出現在表格名稱下面，之後點一下就能看到，內容永遠是最新的。{mine ? '只有你看得到。' : '其他成員也看得到。'}</p>
        {shared && <OnlyMe checked={mine} onChange={setMine} />}
        {shared && !mine && <label className="toggle"><input type="checkbox" checked={first} onChange={(e) => setFirst(e.target.checked)} />大家下次打開這張表，先看到這個</label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim()}>儲存</button>
        </div>
      </form>
    </Dialog>
  )
}

export function NameDialog({ title, action, hint, initial = '', onClose, onSubmit }: {
  title: string; action: string; hint?: string; initial?: string; onClose: () => void; onSubmit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initial)
  const { error, busy, run } = useAction(() => onSubmit(name), onClose)
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {hint && <p className="hint">{hint}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim()}>{action}</button>
        </div>
      </form>
    </Dialog>
  )
}

export function ConfirmDialog({ title, text, action, onClose, onConfirm }: {
  title: string; text: string; action: string; onClose: () => void; onConfirm: () => Promise<void>
}) {
  const { error, busy, run } = useAction(onConfirm, onClose)
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>取消</button>
        <button className="danger" disabled={busy} onClick={run}>{action}</button>
      </div>
    </Dialog>
  )
}
