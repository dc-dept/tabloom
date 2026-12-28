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
