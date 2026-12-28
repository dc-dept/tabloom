import { useEffect, useState, type ReactNode } from 'react'
import type { Me } from '../../shared/types.ts'
import { account } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Logo } from './ui.tsx'

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sign-in">
      <div className="brand"><Logo /> tabloom</div>
      <h1>{title}</h1>
      {children}
    </div>
  )
}

export function Login({ onSignedIn }: { onSignedIn: (me: Me | null) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { error, busy, run } = useAction(async () => onSignedIn(await account.login(email, password)), () => {})
  return (
    <Card title="登入">
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>Email<input type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>密碼<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>登入</button>
      </form>
      <p className="hint">沒有帳號或忘記密碼時，請管理員給你一個設定連結。</p>
    </Card>
  )
}

export function AcceptInvite({ token, onSignedIn }: { token: string; onSignedIn: (me: Me | null) => void }) {
  const [email, setEmail] = useState<string | null>(null)
  const [invalid, setInvalid] = useState('')
  const [password, setPassword] = useState('')
  const { error, busy, run } = useAction(async () => onSignedIn(await account.acceptInvite(token, password)), () => {})
  useEffect(() => { account.inviteEmail(token).then(setEmail, (e: Error) => setInvalid(e.message)) }, [token])

  if (invalid) return <Card title="無法使用這個連結"><p>{invalid}</p><a href="#">前往登入</a></Card>
  if (email === null) return null
  return (
    <Card title="設定密碼">
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>Email<input type="email" autoComplete="username" readOnly value={email} /></label>
        <label>密碼（至少 10 個字元）
          <input type="password" autoComplete="new-password" autoFocus required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>完成並登入</button>
      </form>
    </Card>
  )
}
