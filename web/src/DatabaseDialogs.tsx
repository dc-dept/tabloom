import { useCallback, useEffect, useState } from 'react'
import type { Access, Database, Me, Member, Members, Table, SslMode, User } from '../../shared/types.ts'
import { account, type NewDatabase } from './api.ts'
import { LimitDialog } from './LimitDialog.tsx'
import { useAction } from './dialogs.tsx'
import { conditionText } from './format.ts'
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

const ACCESS: Record<Access, string> = { view: '可以看', edit: '可以改', create: '可以改，也能建立新表' }
export const names = (list: string[]) => `「${list.join('」、「')}」`
export const leftoverText = (roles: string[]) => `資料庫帳號${names(roles)}刪不掉，請資料庫管理者刪除。同事已經無法從 tabloom 使用，但直接連線的程式在刪除前仍然連得進來。`

export function MembersDialog({ database, tables, me, company, onAccounts, onClose }: { database: Database; tables: Table[]; me: Me; company: boolean; /** 改成給程式使用的帳號。 */ onAccounts: () => void; onClose: () => void }) {
  const [data, setData] = useState<Members | null>(null)
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>('view')
  const [ownAccount, setOwnAccount] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const [message, setMessage] = useState('')
  const [limiting, setLimiting] = useState<Member | null>(null)
  const invited = data?.members.find((m) => m.email === link?.email)
  const own = ownAccount || !data?.canCreateAccounts

  const load = useCallback(() => account.members(database.id).then(setData), [database.id])
  const list = useAction(load, () => {})
  const showLink = (to: string, token: string) => setLink({ email: to, url: `${location.origin}/#invite/${token}` })
  const unshared = (tables: string[]) => (tables.length ? `你的資料庫帳號不能完整分享${names(tables)}，請資料庫管理者開放。` : '')
  const add = useAction(async () => {
    const r = await account.addMember(database.id, email, own ? null : access)
    if (r.token) showLink(email, r.token)
    else setLink(null)
    setMessage([!r.token && `${email} 登入後就會看到「${database.name}」${own ? '，並輸入自己的資料庫帳號' : ''}。`, unshared(r.unshared)].filter(Boolean).join(''))
    setEmail('')
    setOwnAccount(false)
    await load()
  }, () => {})
  const change = async (m: Member, to: Access) => {
    try {
      const r = await account.setAccess(database.id, m.userId, to)
      setMessage(`已把 ${m.email} 改成「${ACCESS[to]}」。${m.access === 'create' ? '對方建立的表改由你負責。' : ''}${unshared(r.unshared)}`)
    } catch (e) {
      setMessage((e as Error).message)
    }
    await load()
  }
  useEffect(() => { list.run() }, [load])

  if (limiting) return <LimitDialog database={database.id} member={limiting} tables={tables} onDone={load} onClose={() => setLimiting(null)} />
  return (
    <Dialog use="invite" wide title={`邀請同事使用「${database.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
        <label>同事的 email<input type="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        {data && !data.canCreateAccounts
          ? <p className="hint">你的資料庫帳號不能替同事建立帳號，所以對方要輸入自己的 PostgreSQL 帳號。資料庫管理者開放 CREATEROLE 後，就能直接選擇權限。</p>
          : (
            <>
            <label>對方可以做什麼
              <select value={access} disabled={own} onChange={(e) => setAccess(e.target.value as Access)}>
                <option value="view">可以看：能查資料，不能修改</option>
                <option value="edit">可以改：和你一起新增、修改和刪除資料</option>
                <option value="create">可以改，也能建立新表：建立的表由對方和你一起管理</option>
              </select>
              <span className="hint">{own ? '看得到什麼、能不能修改，由對方自己的帳號決定。' : `${access === 'view' ? '不確定就先選這個，之後隨時能換。' : ''}包含這個資料庫裡的所有表格，以及之後新增的表格；建立新表時可以選誰看不到。邀請後可以在下面藏起某些表格，或限制對方看得到哪些資料。`}</span>
            </label>
            <details>
              <summary>進階設定</summary>
              <label className="toggle"><input type="checkbox" checked={ownAccount} onChange={(e) => setOwnAccount(e.target.checked)} />對方已經有自己的 PostgreSQL 帳號，要用那個帳號連線</label>
            </details>
            </>
          )}
        {(add.error || list.error) && <p className="error" role="alert">{add.error || list.error}</p>}
        <div className="actions"><button className="primary" disabled={add.busy || !data}>{add.busy ? '邀請中…' : '邀請'}</button></div>
      </form>
      {link && (
        <InviteLink {...link} company={company}>
          {invited?.access && !invited.limits.length && tables.length > 1 && <p>對方看得到全部 {tables.length} 張表格。<button type="button" className="link" onClick={() => setLimiting(invited)}>先藏起某些表格</button></p>}
        </InviteLink>
      )}
      {data?.superuser && <p className="hint">這個連線用的是資料庫的超級使用者帳號，權限比 tabloom 需要的大得多。建議請資料庫管理者另外準備一個一般帳號，做法在 README。</p>}
      {message && <p className="notice" role="status">{message}</p>}
      <ul className="people">
        {data?.members.map((m) => (
          <li key={m.userId}>
            <span className="ellipsis" title={m.email}>
              {m.email}
              {m.pending && !m.owner && (
                <small className="hint">還沒開啟連結
                  {me.admin && <button className="link" onClick={() => void account.invite(m.email, false).then((t) => showLink(m.email, t), (e: Error) => setMessage(e.message))}>重新產生</button>}
                </small>
              )}
            </span>
            {m.owner || !m.access
              ? <span className="hint">{m.owner ? '管理者' : m.connected ? '使用自己的帳號' : '尚未輸入帳號'}</span>
              : (
                <>
                <button className={m.limits.some((l) => !l.active) ? 'sees danger-text' : 'sees'} aria-label={`${m.email} 看得到哪些資料`}
                  title={m.limits.map((l) => `${l.table}（${l.hidden ? '看不到' : '部分資料'}）`).join('、')} onClick={() => { setMessage(''); setLimiting(m) }}>
                  {m.limits.some((l) => !l.active) ? '限制已失效，重新設定' : `${seesText(m, tables)}（更改）`}
                </button>
                <select aria-label={`${m.email} 的權限`} value={m.access} onChange={(e) => void change(m, e.target.value as Access)}>
                  {Object.entries(ACCESS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
                </>
              )}
            {!m.owner && <RemoveButton label={`移除 ${m.email}`} text="移除" action={async () => {
              const left = await account.removeMember(database.id, m.userId)
              setMessage(left.length ? leftoverText(left) : '')
              await load()
            }} />}
          </li>
        ))}
      </ul>
      <p className="hint">不是同事，而是報表工具、其他系統或 AI 助理？<button className="link" onClick={onAccounts}>給其他程式或 AI 使用</button></p>
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function seesText({ limits }: Member, tables: Table[]) {
  const hidden = limits.filter((l) => l.hidden)
  const partial = limits.filter((l) => !l.hidden)
  // 管理者要一眼看出誰看不到什麼，所以直接寫出表名。
  const say = (text: string, list: Member['limits']) => (!list.length ? '' : list.length > 2 ? `${text} ${list.length} 張表` : `${text}${names(list.map((l) => l.table))}`)
  const only = partial.length === 1 && conditionText(partial[0]!, tables.find((t) => t.name === partial[0]!.table)?.fields ?? [])
  return [say('看不到', hidden), only ? `「${partial[0]!.table}」只看${only}的` : say('只看得到部分', partial)].filter(Boolean).join('，') || '看得到全部'
}

function InviteLink({ email, url, company, children }: { email: string; url: string; company: boolean; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => setCopied(false), [url])
  // 沒有加密連線的網站不能寫入剪貼簿，這時選取文字讓使用者自己複製。
  const copy = (input: HTMLInputElement) => {
    input.select()
    navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {})
  }
  return (
    <div className="notice" role="status">
      把這個連結傳給 {email}，對方設定密碼後就能使用。tabloom 不會自動寄信。連結 3 天內有效，只能用一次。
      {company && '對方也可以不用連結，直接用公司帳號登入。'}
      {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && <p><strong>同事還打不開這個連結</strong>：你現在用的是只有這台電腦能用的試用網址。請向架設 tabloom 的人要正式的網址，從那裡登入後再邀請。</p>}
      {children}
      <span className="inline">
        <input readOnly aria-label="設定連結" value={url} onFocus={(e) => e.target.select()} />
        <button type="button" onClick={(e) => copy(e.currentTarget.previousElementSibling as HTMLInputElement)}>{copied ? '已複製' : '複製'}</button>
      </span>
    </div>
  )
}

/** 有 confirm 時要按兩次才會執行，用在別人正在使用、又不能復原的操作。 */
export function RemoveButton({ label, text, confirm, action }: { label: string; text: string; confirm?: string; action: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const { error, busy, run } = useAction(action, () => {})
  const click = () => {
    setAsking(!!confirm && !asking)
    if (!confirm || asking) run()
  }
  return (
    <button className={asking ? 'link danger-text' : 'link'} aria-label={asking ? `${label}：${confirm}` : label} title={error || undefined}
      disabled={busy} onClick={click} onBlur={() => setAsking(false)}>{asking ? confirm : error ? '失敗，再試一次' : text}</button>
  )
}

export function UsersDialog({ me, company, onClose }: { me: Me; company: boolean; onClose: () => void }) {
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
      <p className="hint">這裡管理誰能登入。誰看得到、改得了哪些資料，在左邊的「邀請同事、設定權限」。</p>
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
      {link && <InviteLink {...link} company={company} />}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
