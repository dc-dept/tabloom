import { useEffect, useState, type ReactNode } from 'react'
import type { Me } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { hosted, reload } from '../platform/hosted.ts'
import { BrandMark, Hint } from '../ui/ui.tsx'

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sign-in">
      <div className="brand"><BrandMark /></div>
      <h1>{title}</h1>
      {children}
    </div>
  )
}

const PROBLEMS: Record<string, string> = {
  unavailable: '現在連不上公司帳號的登入服務，請稍後再試，或通知管理員。',
  cancelled: '你取消了登入。',
  expired: '登入花太久時間，請再試一次。',
  failed: '公司帳號登入沒有成功，請再試一次；還是不行時請通知管理員。',
  email: '你的公司帳號沒有可以確認的 email，請通知管理員。',
  conflict: '這個 email 已經由另一個公司帳號使用，請通知管理員。',
  inactive: '這個帳號已經停用，請聯絡管理員。',
}

// 換一個帳號就可能解決的問題。
const SWITCHABLE = ['email', 'conflict', 'inactive']

/** 放在平台時由平台登入，這裡不能自己登入，只能請他重新打開。 */
function Reopen({ problem }: { problem?: string }) {
  return (
    <Card title="請重新打開 tabloom">
      <p>{problem || '登入已經到期。重新整理瀏覽器的頁面，或從平台重新打開 tabloom，就能繼續。'}</p>
      <button className="primary" onClick={reload}>重新整理</button>
    </Card>
  )
}

/** 可以用公司帳號時，密碼登入收在下面，留給管理員在登入服務故障時使用。 */
export function Login({ company, problem, onSignedIn }: { company: boolean; problem?: string; onSignedIn: (me: Me | null) => void }) {
  if (hosted) return <Reopen problem={problem} />
  if (!company) return <Card title="登入"><PasswordLogin onSignedIn={onSignedIn} /></Card>
  // 登入後回到原本要看的地方，例如同事傳來的表單連結。
  const to = problem === undefined ? location.hash.slice(1) : ''
  return (
    <Card title="登入">
      {problem !== undefined && <p className="error" role="alert">{PROBLEMS[problem] ?? PROBLEMS.failed}</p>}
      <a className="button primary" href={`api/auth/oidc/login${to && to.length <= 1500 ? `?to=${encodeURIComponent(to)}` : ''}`}>用公司帳號登入</a>
      {problem !== undefined && SWITCHABLE.includes(problem) && <a href="api/logout/company">換另一個公司帳號</a>}
      <details>
        <summary>用 tabloom 密碼登入</summary>
        <PasswordLogin onSignedIn={onSignedIn} />
      </details>
    </Card>
  )
}

function PasswordLogin({ onSignedIn }: { onSignedIn: (me: Me | null) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { error, busy, run } = useAction(async () => onSignedIn(await account.login(email, password)), () => {})
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>Email<input type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>密碼<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>登入</button>
      </form>
      <Hint>沒有帳號或忘記密碼時，請管理員給你一個設定連結。</Hint>
    </>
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
