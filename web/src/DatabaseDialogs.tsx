import { useCallback, useEffect, useState } from 'react'
import type { Database, Me, Member, SslMode, User } from '../../shared/types.ts'
import { account, type NewDatabase } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'

/** 從 postgres://… 連線字串取出各欄位；不是連線字串時回傳 null。 */
function parseConnection(text: string): Partial<NewDatabase> | null {
  const s = text.trim()
  if (!/^postgres(ql)?:\/\//.test(s) || !URL.canParse(s)) return null
  const u = new URL(s)
  const mode = u.searchParams.get('sslmode')
  try {
    return {
      host: u.hostname, port: Number(u.port || 5432), database: decodeURIComponent(u.pathname.slice(1)),
      username: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
      ...(mode && { ssl: mode === 'disable' ? 'disable' : mode.startsWith('verify') ? 'verify' : 'require' }),
    }
  } catch {
    return null
  }
}

export function AddDatabaseDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (d: Database) => Promise<void> }) {
  const [d, setD] = useState<NewDatabase>({ name: '', host: '', port: 5432, database: '', schema: 'public', ssl: 'verify', username: '', password: '' })
  const { error, busy, run } = useAction(async () => onAdded(await account.addDatabase(d)), onClose)
  const text = (key: 'name' | 'host' | 'database' | 'schema' | 'username') =>
    ({ value: d[key], required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [key]: e.target.value }) })

  return (
    <Dialog title="加入資料庫" onClose={onClose}>
      <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus placeholder="例如：業務部資料" {...text('name')} /></label>
        <label>主機（也可以直接貼上 postgres:// 開頭的連線字串）
          <input {...text('host')} onChange={(e) => {
            const parsed = parseConnection(e.target.value)
            setD(parsed ? { ...d, ...parsed, name: d.name || parsed.database || '' } : { ...d, host: e.target.value })
          }} />
        </label>
        <div className="pair">
          <label>資料庫<input {...text('database')} /></label>
          <label>連接埠<input type="number" min={1} max={65535} required value={d.port} onChange={(e) => setD({ ...d, port: Number(e.target.value) })} /></label>
        </div>
        <div className="pair">
          <label>帳號<input autoComplete="off" {...text('username')} /></label>
          <label>密碼<input type="password" autoComplete="new-password" required value={d.password} onChange={(e) => setD({ ...d, password: e.target.value })} /></label>
        </div>
        <details>
          <summary>進階設定</summary>
          <label>Schema<input {...text('schema')} /></label>
          <label>加密連線
            <select value={d.ssl} onChange={(e) => setD({ ...d, ssl: e.target.value as SslMode })}>
              <option value="verify">加密，並驗證伺服器憑證</option>
              <option value="require">加密，不驗證憑證</option>
              <option value="disable">不加密</option>
            </select>
          </label>
        </details>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy}>{busy ? '測試連線中…' : '連線並加入'}</button>
        </div>
      </form>
    </Dialog>
  )
}

export function CredentialsForm({ database, onSaved }: { database: Database; onSaved: () => Promise<void> | void }) {
  const [username, setUsername] = useState(database.username ?? '')
  const [password, setPassword] = useState('')
  const { error, busy, run } = useAction(() => account.setCredentials(database.id, username, password).then(() => {}), () => void onSaved())
  return (
    <form className="stack" autoComplete="off" onSubmit={(e) => { e.preventDefault(); run() }}>
      <p>輸入你自己的 PostgreSQL 帳號，你能看到和修改的內容由這個帳號的權限決定。密碼會加密保存，其他成員看不到。</p>
      <label>帳號<input autoFocus autoComplete="off" required value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <label>密碼<input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="primary" disabled={busy}>{busy ? '測試連線中…' : '儲存並連線'}</button></div>
    </form>
  )
}

export function MembersDialog({ database, onClose }: { database: Database; onClose: () => void }) {
  const [members, setMembers] = useState<Member[]>([])
  const [email, setEmail] = useState('')
  const load = useCallback(() => account.members(database.id).then(setMembers), [database.id])
  const list = useAction(load, () => {})
  const add = useAction(async () => { await account.addMember(database.id, email); await load(); setEmail('') }, () => {})
  useEffect(() => { list.run() }, [load])

  return (
    <Dialog title={`「${database.name}」的成員`} onClose={onClose}>
      <p className="hint">成員共用檢視設定，並各自用自己的 PostgreSQL 帳號連線。</p>
      <ul className="people">
        {members.map((m) => (
          <li key={m.userId}>
            <span className="ellipsis">{m.email}</span>
            <span className="hint">{m.owner ? '管理者' : m.connected ? '已連線' : '尚未設定帳號'}</span>
            {!m.owner && <RemoveButton label={`移除 ${m.email}`} text="移除" action={async () => { await account.removeMember(database.id, m.userId); await load() }} />}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
        <label>加入成員<span className="inline">
          <input type="email" required placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="primary" disabled={add.busy}>加入</button>
        </span></label>
        {(add.error || list.error) && <p className="error" role="alert">{add.error || list.error}</p>}
      </form>
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function RemoveButton({ label, text, action }: { label: string; text: string; action: () => Promise<void> }) {
  const { error, busy, run } = useAction(action, () => {})
  return <button className="link" aria-label={label} title={error || undefined} disabled={busy} onClick={run}>{error ? '失敗，再試一次' : text}</button>
}

export function UsersDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const [users, setUsers] = useState<User[]>([])
  const [email, setEmail] = useState('')
  const [admin, setAdmin] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const load = useCallback(() => account.users().then(setUsers), [])
  const list = useAction(load, () => {})
  const invite = useAction(async () => {
    const token = await account.invite(email, admin)
    setLink({ email, url: `${location.origin}/#invite/${token}` })
    setEmail('')
    setAdmin(false)
  }, () => {})
  useEffect(() => { list.run() }, [load])

  return (
    <Dialog title="使用者" onClose={onClose}>
      <ul className="people">
        {users.map((u) => (
          <li key={u.id}>
            <span className="ellipsis">{u.email}</span>
            <span className="hint">{!u.active ? '已停用' : u.admin ? '系統管理員' : ''}</span>
            {u.id !== me.id && <RemoveButton label={`${u.active ? '停用' : '啟用'} ${u.email}`} text={u.active ? '停用' : '啟用'}
              action={async () => { await account.setActive(u.id, !u.active); await load() }} />}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); invite.run() }}>
        <label>邀請使用者，或替既有使用者重設密碼<span className="inline">
          <input type="email" required placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="primary" disabled={invite.busy}>產生連結</button>
        </span></label>
        <label className="toggle"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />新帳號設為系統管理員</label>
        {(invite.error || list.error) && <p className="error" role="alert">{invite.error || list.error}</p>}
      </form>
      {link && (
        <div className="notice" role="status">
          把這個連結交給 {link.email}，3 天內有效，只能使用一次：
          <input readOnly aria-label="設定連結" value={link.url} onFocus={(e) => e.target.select()} />
        </div>
      )}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
