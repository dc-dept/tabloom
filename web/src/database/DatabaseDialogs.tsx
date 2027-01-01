import { wrongText } from '../../../shared/account/emails.ts'
import { EVERYONE, MANY } from '../../../shared/account/groups.ts'
import { readBook } from '../../../shared/account/people.ts'
import { emailsOf, groupsOf, PeopleInput, picksOf, unsettled, useNames, type Pick } from '../account/PeopleInput.tsx'
import { HOME, hosted } from '../platform/hosted.ts'
import { useCallback, useEffect, useState } from 'react'
import { ownsTable, type Access, type Database, type Me, type Member, type Members, type PeopleGroup, type Table, type SslMode, type User } from '../../../shared/types.ts'
import { account, useApi, type NewConnection, type NewDatabase } from '../api.ts'
import { Deactivate } from '../care/Handoff.tsx'
import { useSide } from '../ui/phone.ts'
import { columnsText, LimitDialog } from '../access/LimitDialog.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { conditionText } from '../ui/format.ts'
import { findHref } from '../ui/place.ts'
import { asMember, endOf, GroupRow, Requests, ShareGroup, InviteScope, TeamNote, untilText } from '../access/Sharing.tsx'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'

/** 剛出現的訊息要在看得到的地方。 */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' })

/** 從 postgres://… 連線字串取出各欄位；不是連線字串時回傳 null。 */
function parseConnection(text: string): Partial<NewConnection> | null {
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

export const noConnection: NewConnection = { host: '', port: 5432, database: '', schema: 'public', ssl: 'verify', username: '', password: '' }

/** 連線的主機、帳號與密碼；主機那一格可以直接貼上整串連線字串。 */
export function ConnectionFields<T extends NewConnection>({ value: d, onChange }: { value: T; onChange: (value: T) => void }) {
  const text = (key: 'host' | 'database' | 'schema' | 'username') =>
    ({ value: d[key], required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...d, [key]: e.target.value }) })
  return (
    <>
      <label>主機（也可以直接貼上 postgres:// 開頭的連線字串）
        <input {...text('host')} onChange={(e) => onChange({ ...d, ...(parseConnection(e.target.value) ?? { host: e.target.value }) })} />
      </label>
      <div className="pair">
        <label>資料庫<input {...text('database')} /></label>
        <label>連接埠<input type="number" min={1} max={65535} required value={d.port} onChange={(e) => onChange({ ...d, port: Number(e.target.value) })} /></label>
      </div>
      <div className="pair">
        <label>帳號<input autoComplete="off" {...text('username')} /></label>
        <label>密碼<input type="password" autoComplete="new-password" required value={d.password} onChange={(e) => onChange({ ...d, password: e.target.value })} /></label>
      </div>
      <details>
        <summary>進階設定</summary>
        <label>Schema<input {...text('schema')} /></label>
        <label>加密連線
          <select value={d.ssl} onChange={(e) => onChange({ ...d, ssl: e.target.value as SslMode })}>
            <option value="verify">加密，並驗證伺服器憑證</option>
            <option value="require">加密，不驗證憑證</option>
            <option value="disable">不加密</option>
          </select>
        </label>
      </details>
    </>
  )
}

export function AddDatabaseDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (d: Database) => Promise<void> }) {
  const [d, setD] = useState<NewDatabase>({ name: '', ...noConnection })
  // 預設公開：有「全公司」這個群組時，新的資料庫一開始就給全公司看（只能看），可以不勾。
  const [company, setCompany] = useState(false), [everyone, setEveryone] = useState(true)
  useEffect(() => { account.groups().then((g) => setCompany(g.groups.some((x) => x.claim === EVERYONE)), () => {}) }, [])
  /** 加好了，但沒有分享給全公司：說清楚原因再關。 */
  const [kept, setKept] = useState<{ added: Database; why: 'tables' | 'failed' } | null>(null)
  const { error, busy, run } = useAction(async () => {
    const { everyone: shared, ...added } = await account.addDatabase({ ...d, ...(company && everyone && { everyone: true }) })
    if (shared === 'tables' || shared === 'failed') return setKept({ added, why: shared })
    await onAdded(added); onClose()
  }, () => {})
  if (kept) return (
    <Dialog title={`「${kept.added.name}」加好了`} onClose={() => { void onAdded(kept.added); onClose() }}>
      <p>{kept.why === 'tables' ? '裡面已經有表，所以先不分享給全公司。' : '資料庫帳號不能建立新帳號，所以還沒分享給全公司。'}</p>
      <Hint>{kept.why === 'tables' ? '確認沒有不能公開的表之後，到「邀請同事、設定權限」分享給全公司。' : '請資料庫管理者開放建立帳號的權限，再到「邀請同事、設定權限」分享。'}</Hint>
      <div className="actions"><button type="button" className="primary" onClick={() => { void onAdded(kept.added); onClose() }}>知道了</button></div>
    </Dialog>
  )
  return (
    <Dialog title="加入資料庫" onClose={onClose}>
      <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus required placeholder="例如：業務部資料" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <ConnectionFields value={d} onChange={(now) => setD(now.database !== d.database && now.host !== d.host ? { ...now, name: d.name || now.database } : now)} />
        {company && (
          <>
            <label className="toggle"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />給全公司看（只能看）</label>
            <Hint>新建的表先是草稿，變成正式才公開。<br />裡面已經有表的話，這次不會分享。</Hint>
          </>
        )}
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

const ACCESS: Record<Access, string> = { view: '可以看', edit: '可以改' }
export const names = (list: string[]) => `「${list.join('」、「')}」`
export const leftoverText = (roles: string[]) => `資料庫帳號${names(roles)}刪不掉，請資料庫管理者刪除。同事已經無法從 tabloom 使用，但直接連線的程式在刪除前仍然連得進來。`

/** to 是設好密碼後要直接打開的地方，例如「1/同仁名冊」，每一段都先編碼過。 */
export const linkOf = (token: string, to?: string) => `${HOME}#invite/${token}${to ? `/${encodeURIComponent(to)}` : ''}`

/** 先填好要邀請誰、只給看哪張表。 */
export interface InviteStart { emails: string[]; only?: string; /** 先選好可以做什麼。 */ access?: Access; /** 只給看這幾張；和 only 不同，邀請的連結不會直接打開它。 */ see?: string[]; /** 用到哪一天。 */ day?: string; /** 是哪個 AI 填好的。 */ by?: string; /** 邀請完關掉時，回到原本在做的事。 */ back?: () => void }

export function MembersDialog({ onHeirs, start, database, tables, me, company, onGroups, onHanded, onAccounts, onReview, onClose }: { /** 決定離開的人負責的表由誰接。 */ onHeirs: (() => void) | null; start?: InviteStart; database: Database; tables: Table[]; me: Me; company: boolean; /** 系統管理員管理有哪些群組。 */ onGroups: () => void; /** 已經交給別人管理。 */ onHanded: () => void; /** 改成給程式使用的帳號。 */ onAccounts: () => void; /** 檢查權限與看變動紀錄。 */ onReview: () => void; onClose: () => void }) {
  const [data, setData] = useState<Members | null>(null)
  const [picks, setPicks] = useState<Pick[]>(() => picksOf(start?.emails ?? []))
  const emails = emailsOf(picks), wrong = unsettled(picks).map((p) => p.text), looking = picks.some((p) => p.state === 'wait')
  const hideable = (t: Table) => ownsTable(t)
  const [hidden, setHidden] = useState<string[]>(() => { const see = start?.see ?? (start?.only ? [start.only] : null); return see ? tables.filter((t) => !see.includes(t.name) && hideable(t)).map((t) => t.name) : [] })
  const [groups, setGroups] = useState<PeopleGroup[]>([]), teams = groupsOf(picks), heads = teams.reduce((n, g) => n + g.size, 0)
  const [done, setDone] = useState(0)
  const [links, setLinks] = useState<{ email: string; url: string }[]>([])
  const [access, setAccess] = useState<Access>(start?.access ?? 'view')
  /** 邀請幾位、分享給整個群組，或看已經在用的人；分開才不會全部擠在一起。 */
  const [part, setPart] = useState<'some' | 'whole' | 'now'>('some')
  /** 正在看哪一位的詳細設定。 */
  const [shown, setShown] = useState('')
  const [day, setDay] = useState(start?.day ?? '')
  const [ownAccount, setOwnAccount] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const [message, setMessage] = useState('')
  /** 剛移除的同事；他負責的資料可能還沒換人。 */
  const [left, setLeft] = useState('')
  /** 他負責、要換人的表有幾張。 */
  const [waiting, setWaiting] = useState(0)
  const api = useApi()
  const [handing, setHanding] = useState<string | boolean>(false)
  const [limiting, setLimiting] = useState<Member | null>(null)
  const invited = data?.members.find((m) => m.email === link?.email)
  const own = ownAccount || !data?.canCreateAccounts

  const load = useCallback(() => account.members(database.id).then(setData), [database.id])
  const list = useAction(load, () => {})
  const showLink = (to: string, token: string) => { setLinks([]); setLink({ email: to, url: linkOf(token) }) }
  const unshared = (tables: string[]) => (tables.length ? `你的資料庫帳號不能完整分享${names(tables)}，請資料庫管理者開放。` : '')
  const add = useAction(async () => {
    if (!emails.length && !teams.length) throw new Error(wrong.length ? `${wrongText(wrong)}還不知道是誰，請按一下名字改好。` : '請先選要邀請誰。')
    if (own && teams.length) throw new Error('整組的人不能用各自的資料庫帳號。請改選「可以看」或「可以改」，或先拿掉整組。')
    setDone(0); setLink(null); setLinks([]); setMessage('')
    const made: { email: string; url: string }[] = [], ready: string[] = [], failed: string[] = [], notShared = new Set<string>(), before: string[] = []
    const whole: string[] = []
    /** 看起來敏感、還沒有人決定過而先對群組收起來的欄位。 */
    let covered = 0
    for (const g of teams) {
      try {
        const r = await account.shareGroup(database.id, g.id, access, hidden)
        r.unshared.forEach((t) => notShared.add(t))
        if (r.restored?.length) before.push(`「${g.name}」`)
        covered = Math.max(covered, r.covered ?? 0)
        whole.push(`「${g.name}」的 ${g.size} 個人`)
      } catch (e) {
        if (teams.length + emails.length === 1 && !wrong.length) throw e
        failed.push(`「${g.name}」：${(e as Error).message}`)
      }
      setDone((n) => n + 1)
    }
    for (const email of emails) {
      try {
        const r = await account.addMember(database.id, email, own ? null : access, hidden, day ? endOf(day) : undefined)
        r.unshared.forEach((t) => notShared.add(t))
        if (r.restored?.length) before.push(email)
        // 新加入的在伺服器就藏好了；已經是成員的另外設定。
        const member = data?.members.find((m) => m.email === email && m.access)
        if (!own && member) {
          const { userId } = member
          for (const table of hidden) await account.setLimit(database.id, userId, table, { match: 'all', filters: [], hidden: true })
        }
        if (r.token) made.push({ email, url: linkOf(r.token, start?.only && [database.id, start.only].map(encodeURIComponent).join('/')) })
        else ready.push(email)
      } catch (e) {
        if (teams.length + emails.length === 1 && !wrong.length) throw e
        failed.push(`${email}：${(e as Error).message}`)
      }
      setDone((n) => n + 1)
    }
    if (made.length === 1) setLink(made[0]!)
    else setLinks(made)
    setMessage([whole.length > 0 && `${whole.join('、')}登入後就會看到「${database.name}」。`, covered > 0 && `${covered}\u00a0欄看起來敏感，先收起來了，負責人確認後才打開。`, ready.length > 0 && `${ready.length > 3 ? `${ready.length} 位` : ready.join('、')} ${hosted ? `從平台打開 tabloom（${HOME}）` : '登入'}後就會看到「${database.name}」${own ? '，並輸入自己的資料庫帳號' : ''}。`, before.length > 0 && `${before.length > 3 ? `${before.length} 個` : before.join('、')} 以前加入過，沿用當時看得到的範圍；這段時間新增或改過的表格先藏起來，請在「已經在用的人」確認。`, unshared([...notShared])].filter(Boolean).join(''))
    // 沒有送出的留在格子裡，改好就能再按一次；看得到什麼、用到哪一天也照剛才選的。
    setPicks((now) => now.filter((p) => p.state !== 'ok' || failed.some((f) => f.split('：')[0] === (p.group ? `「${p.group.name}」` : p.person!.email))))
    if (!wrong.length && !failed.length) { setOwnAccount(false); setDay('') }
    await load()
    if (wrong.length || failed.length) throw new Error([wrong.length > 0 && `${wrongText(wrong)}還不知道是誰，沒有邀請。改好再按一次。`, failed.length > 0 && `有 ${failed.length} 個沒有邀請成功。${failed.slice(0, 5).join('；')}`].filter(Boolean).join(''))
  }, () => {})
  /** 都邀請好了才收起表單；還有寫錯的要留著改。 */
  const finished = !!link && !add.error && !teams.length
  const change = async (m: Member, to: Access) => {
    try {
      const r = await account.setAccess(database.id, m.userId, to)
      setMessage(`已把 ${m.email} 改成「${ACCESS[to]}」。${to === 'view' ? '他建立過的表改由你負責。' : ''}${unshared(r.unshared)}`)
    } catch (e) {
      setMessage((e as Error).message)
    }
    await load()
  }
  useEffect(() => { list.run() }, [load])
  // 讀不到群組時，照樣可以邀請一位一位的人。
  useEffect(() => { if (data?.canCreateAccounts) account.groups().then((r) => setGroups(r.groups.filter((g) => !g.leftover)), () => {}) }, [data?.canCreateAccounts])

  const told = async (text: string) => { setMessage(text); await load() }
  if (limiting) return <LimitDialog database={database.id} member={limiting} tables={tables} onDone={(text) => told(text)} onClose={() => setLimiting(null)} />
  if (handing && data) return <HandOverDatabase start={typeof handing === 'string' ? handing : undefined} database={database} members={[...data.members, ...data.groups.flatMap((g) => g.people.map((p): Member => ({ ...asMember(g), userId: p.id, email: p.email })))]} canStay={data.canCreateAccounts} onClose={() => setHanding(false)} onDone={onHanded} />
  return (
    <Dialog use="invite" wide title={`邀請同事使用「${database.name}」`} onClose={onClose}>
      {data?.canCreateAccounts && <Requests database={database.id} tables={tables} onDone={told} />}
      <div className="way parts" role="group" aria-label="邀請，或看誰在用">
        <button type="button" aria-pressed={part === 'some'} onClick={() => setPart('some')}>一位或幾位同事</button>
        {data?.canCreateAccounts && <button type="button" aria-pressed={part === 'whole'} onClick={() => setPart('whole')}>整個部門或群組</button>}
        <button type="button" aria-pressed={part === 'now'} onClick={() => setPart('now')}>已經在用的人{data && ` ${data.members.length + data.groups.length}`}</button>
      </div>
      {part === 'whole' ? <ShareGroup database={database.id} tables={tables} shared={data!.groups} admin={me.admin} admins={data!.admins} onManage={onGroups} onDone={async (text) => { await told(text); setPart('now') }} /> : part === 'now' || finished ? null : <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
        {start?.by && <p className="ai-stand">「{start.by}」幫你填好了，<strong>還沒分享</strong>。看過再按。</p>}
        <PeopleInput label="分享給誰" autoFocus required groups={groups} value={picks} onChange={setPicks} />
        {teams.map((g) => <TeamNote key={g.id} group={g} shared={!!data?.groups.some((s) => s.name === g.name)} />)}
        {teams.length > 0 && day && <Hint>期限只算一位一位邀請的人，整組沒有期限。</Hint>}
        {data && !data.canCreateAccounts
          ? <Hint>你的資料庫帳號不能替同事建立帳號，所以對方要輸入自己的 PostgreSQL 帳號。資料庫管理者開放 CREATEROLE 後，就能直接選擇權限。</Hint>
          : (
            <>
            <label>對方可以做什麼
              <select value={access} disabled={own} onChange={(e) => setAccess(e.target.value as Access)}>
                <option value="view">可以看：能查資料，不能修改</option>
                <option value="edit">可以改：一起修改資料，也能建立新表</option>
              </select>
              <span className="hint">{own ? '看得到什麼、能不能修改，由對方自己的帳號決定。' : `${access === 'view' ? '不確定就先選這個。' : '他建立的表由他負責，你也能管理。'}之後隨時能換。`}</span>
            </label>
            <InviteScope tables={tables} hidden={hidden} onHidden={setHidden} day={day} onDay={setDay} own={ownAccount} onOwn={setOwnAccount} open={!!start?.only || !!start?.see} />
            </>
          )}
        {(add.error || list.error) && <p className="error" role="alert">{add.error || list.error}</p>}
        <div className="actions"><button className="primary" disabled={add.busy || looking || !data}>{add.busy ? (emails.length + teams.length > 1 ? `邀請中 ${done}／${emails.length + teams.length}` : '邀請中…') : heads >= MANY ? `確定分享給${teams.length > 1 ? '最多' : ''} ${heads + emails.length} 人` : teams.length ? `分享給 ${teams.length} 組${emails.length ? `和 ${emails.length} 位` : ''}` : emails.length > 1 ? `邀請 ${emails.length} 位` : '邀請'}</button></div>
      </form>}
      {link && part !== 'whole' && (
        <InviteLink key={link.url} {...link} company={company}>
          {invited && <p className="invited-as"><strong>{invited.access ? ACCESS[invited.access] : '使用自己的帳號'}</strong><strong>{seesText(invited, tables)}</strong><strong>{invited.until ? `用到 ${untilText(invited.until)}` : '沒有期限'}</strong></p>}
          {invited?.access && !invited.limits.length && tables.length > 1 && <p>對方看得到全部 {tables.length} 張表格。<button type="button" className="link" onClick={() => setLimiting(invited)}>先藏起某些表格</button></p>}
        </InviteLink>
      )}
      {finished && part === 'some' && <button type="button" onClick={() => { setLink(null); setMessage('') }}>＋ 再邀請別人</button>}
      {links.length > 0 && part !== 'whole' && <InviteLinks links={links} company={company} onNext={start?.back && onClose} />}
      {part === 'now' && data?.superuser && <Hint>連線帳號的權限太大，建議換掉。現在用的是超級使用者帳號。請資料庫管理者另外準備一個一般帳號，做法在 README。</Hint>}
      {message && <p key={message} ref={intoView} className="notice" role="status"><strong>{message.slice(0, message.indexOf('。') + 1 || undefined)}</strong>{message.includes('。') && message.slice(message.indexOf('。') + 1)}</p>}
      {left && waiting > 0 && <p className="notice" role="status">他負責的 {waiting} 張表要換人。{onHeirs && <button className="link" onClick={onHeirs}>選由誰接手</button>}</p>}
      {left && tables.length > 0 && <Hint className="notice" role="status">寫著他的資料都還在，要換人的話：<button className="link" onClick={() => { location.hash = findHref(database.id, left); onClose() }}>看哪些資料寫著他</button></Hint>}
      {part === 'now' && list.error && <p className="error" role="alert">{list.error}</p>}
      {part === 'now' && <ul className="people using">
        {data?.groups.map((g) => <GroupRow key={g.id} database={database.id} group={g} sees={seesText(asMember(g), tables)} broken={g.limits.some((l) => !l.active)} onLimit={() => { setMessage(''); setLimiting(asMember(g)) }} onDone={told} />)}
        {data?.members.map((m) => (
          <li key={m.userId}>
            <span className="ellipsis" title={m.email}>{m.email}</span>
            {m.off ? <strong className="hint">已停用，不能登入</strong> : m.owner || !m.access
              ? <span className="hint">{m.owner ? '管理者' : m.connected ? '使用自己的帳號' : '尚未輸入帳號'}</span>
              : (
                <select aria-label={`${m.email} 的權限`} value={m.access} onChange={(e) => (e.target.value === 'owner' ? setHanding(m.userId) : void change(m, e.target.value as Access))}>
                  {Object.entries(ACCESS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  {!m.pending && <option value="owner">管理者（交給他管理）</option>}
                </select>
              )}
            {!m.owner && <RemoveMember email={m.email} user={me.admin && !m.off ? m.userId : null} onLeave={async () => {
              const roles = await account.removeMember(database.id, m.userId)
              setMessage(`${m.email} 打不開「${database.name}」了，帳號還能登入。${roles.length ? leftoverText(roles) : ''}`)
              setLeft(m.email)
              setWaiting((await api.leaving().catch(() => [])).filter((l) => l.who === m.email).length)
              await load()
            }} onOff={async (said) => { setLeft(m.email); await told(said) }} />}
            {!m.owner && !m.off && <MemberMore member={m} sees={seesText(m, tables)} open={shown === m.userId} onOpen={() => setShown(shown === m.userId ? '' : m.userId)}
              onLimit={() => { setMessage(''); setLimiting(m) }}
              onUntil={(until) => account.setAccess(database.id, m.userId, m.access!, until).then(load)}
              onFollow={() => void account.followGroup(database.id, m.userId).then((l) => told(l.length ? leftoverText(l) : `${m.email} 改成和「${m.group}」其他人一樣了。`), (e: Error) => setMessage(e.message))}
              onInvite={me.admin ? () => void account.invite(m.email, false).then(({ token: t }) => showLink(m.email, t), (e: Error) => setMessage(e.message)) : null} />}
          </li>
        ))}
      </ul>}
      {part === 'now' && data && data.members.length > 1 && <p className="hint"><button className="link" onClick={() => setHanding(true)}>換人管理這個資料庫</button></p>}
      {part === 'now' && <p className="hint"><button className="link" onClick={onReview}>檢查權限、看變動紀錄</button></p>}
      <p className="hint"><button className="link" onClick={onAccounts}>給其他程式或 AI 使用</button></p>
      {(part === 'now' || link || links.length > 0 || message) && <div className="actions"><button onClick={onClose}>關閉</button></div>}
    </Dialog>
  )
}

/** 名單上每個人只寫一行現在的狀況，按了就改看得到什麼；期限、群組與連結收在「更多」。 */
function MemberMore({ member: m, sees, open, onOpen, onLimit, onUntil, onFollow, onInvite }: { member: Member; sees: string; open: boolean; onOpen: () => void; onLimit: () => void; onUntil: (until: string | null) => Promise<void>; onFollow: () => void; /** 只有系統管理員能重新產生連結。 */ onInvite: (() => void) | null }) {
  const broken = m.limits.some((l) => !l.active), waiting = m.pending && onInvite
  const now = [m.pending && '還沒開啟連結', m.access && (broken ? '限制已失效，要重新設定' : sees), m.until && `可以用到 ${untilText(m.until)}`].filter(Boolean).join('，')
  if (!m.access && !waiting) return now ? <small className="hint more">{now}</small> : null
  return (
    <>
      <div className="member-line">
        {m.access ? <button type="button" className={broken ? 'sees danger-text' : 'sees'} aria-label={`${m.email} 看得到哪些資料`} title={m.limits.map((l) => `${l.table}（${l.hidden ? '看不到' : [l.filters.length ? '部分資料' : '', columnsText(l.columns)].filter(Boolean).join('，')}）`).join('、')} onClick={onLimit}>{now}（更改）</button> : <span className="sees">{now}</span>}
        <button type="button" className="sees" aria-expanded={open} aria-label={`${m.email} 的其他設定`} onClick={onOpen}>更多</button>
      </div>
      {open && (
        <div className="member-more" role="group" aria-label={`${m.email} 的設定`}>
          {m.access && <MemberUntil member={m} onSet={onUntil} />}
          {m.group && <p><span>也在「{m.group}」，但照這裡的設定</span><button type="button" className="link" aria-label={`${m.email} 改成跟著群組`} onClick={onFollow}>改成跟著群組</button></p>}
          {waiting && <p><button type="button" className="link" onClick={onInvite}>重新產生連結</button></p>}
        </div>
      )}
    </>
  )
}

/** 已經在名單上的人也能設、改或拿掉期限；看得到什麼照舊。 */
function MemberUntil({ member: m, onSet }: { member: Member; onSet: (until: string | null) => Promise<void> }) {
  const [day, setDay] = useState<string | null>(null)
  const set = useAction(async (until: string | null) => { await onSet(until); setDay(null) }, () => {})
  const after = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('sv-SE')
  return (
    <p className="member-until"><span>{m.until ? `可以用到 ${untilText(m.until)}` : '一直可以用'}</span>
      {day === null ? <button type="button" className="link" aria-label={`${m.email} ${m.until ? '改期限' : '設期限'}`} onClick={() => setDay(m.until ? new Date(m.until).toLocaleDateString('sv-SE') : after(30))}>{m.until ? '改期限' : '設期限'}</button>
        : <><input type="date" aria-label={`${m.email} 可以用到哪一天`} min={after(0)} value={day} onChange={(e) => setDay(e.target.value)} />
          <button type="button" disabled={set.busy || !day} onClick={() => set.run(endOf(day))}>用到這一天</button><button type="button" className="link" onClick={() => setDay(null)}>取消</button></>}
      {m.until && day === null && <button type="button" className="link" aria-label={`${m.email} 不設期限`} disabled={set.busy} onClick={() => set.run(null)}>不設期限</button>}
      {set.error && <span className="error" role="alert">{set.error}</span>}</p>
  )
}

/** 換人管理整個資料庫；按下去之後只有對方能再交回來，所以先說清楚會變成怎樣。 */
function HandOverDatabase({ start, database, members, canStay, onClose, onDone }: { /** 已經選好的人。 */ start: string | undefined; database: Database; members: Member[]; /** 能替自己建立一個「可以改」的帳號。 */ canStay: boolean; onClose: () => void; onDone: () => void }) {
  const others = members.filter((m) => !m.owner && !m.off), ready = others.filter((m) => !m.pending)
  const [picks, setPicks] = useState<Pick[]>(() => picksOf([others.find((m) => m.userId === start)?.email ?? (ready.length === 1 ? ready[0]!.email : '')].filter(Boolean)))
  const people = useNames(ready.map((m) => m.email)), to = others.find((m) => m.email === emailsOf(picks)[0])?.userId ?? ''
  const [done, setDone] = useState<{ kept: boolean; leftover: string[] } | null>(null)
  const { error, busy, run } = useAction(async () => setDone(await account.handOver(database.id, to)), () => {})
  const who = others.find((m) => m.userId === to)?.email
  if (done) return (
    <Dialog title="已經交給對方" onClose={onDone}>
      <p>{who} 現在是「{database.name}」的管理者。{done.kept ? '你還能看和修改資料。' : '你要再用的話，請輸入自己的 PostgreSQL 帳號。'}</p>
      <p>不用再做什麼。</p>
      <details className="hint"><summary>交接是因為有人要離職？</summary><p>請管資料庫的人換掉資料庫的密碼（這次沒有跟著換），再請 {who} 按資料庫名稱旁邊的「⋯」，從「更換我的資料庫帳號」填新的。</p></details>
      {done.leftover.length > 0 && <p className="notice warn">{leftoverText(done.leftover)}</p>}
      <div className="actions"><button className="primary" onClick={onDone}>知道了</button></div>
    </Dialog>
  )
  return (
    <Dialog title={`把「${database.name}」交給別人管理`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <PeopleInput single required label="交給誰" from={people} value={picks} onChange={setPicks} />
        {!others.length && <p className="notice" role="status">現在沒有能接手的同事，請先邀請一位。</p>}
        {ready.length < others.length && <Hint>還沒開啟邀請連結的同事不能接手，請他先登入一次。</Hint>}
        <ul className="handing">
          <li>對方看得到、也改得到全部的資料，能邀請與移除同事、改每個人的權限。</li>
          <li>對方沿用現在的資料庫連線，但看不到密碼。</li>
          <li>{canStay ? '你會變成「可以改」：能改資料，不能再改結構或權限。' : '你的資料庫帳號不能替自己另外建立帳號，所以交出去後，你要輸入自己的帳號才能再用。'}</li>
          <li>資料、畫面、提醒與其他同事的權限都不變。</li>
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !to}>{busy ? '交接中…' : '交給對方'}</button></div>
        <Hint>之後要拿回來，只能請對方交還給你。</Hint>
      </form>
    </Dialog>
  )
}

function seesText({ limits }: Member, tables: Table[]) {
  const hidden = limits.filter((l) => l.hidden)
  const partial = limits.filter((l) => !l.hidden)
  // 管理者要一眼看出誰看不到什麼，所以直接寫出表名。
  const say = (text: string, list: Member['limits']) => (!list.length ? '' : list.length > 2 ? `${text} ${list.length} 張表` : `${text}${names(list.map((l) => l.table))}`)
  const one = partial.length === 1 ? partial[0]! : null
  const only = one?.filters.length && conditionText(partial[0]!, tables.find((t) => t.name === partial[0]!.table)?.fields ?? [])
  return [say('看不到', hidden), one ? `「${one.table}」${[only && `只看${only}的`, columnsText(one.columns)].filter(Boolean).join('、')}` : say('只看得到部分', partial)].filter(Boolean).join('，') || '看得到全部'
}

/** 很多位的連結：每個人不同，整份複製到 Excel 或信件合併。 */
export function InviteLinks({ onNext, links, company, text = `已經邀請 ${links.length} 位。` }: { links: { email: string; url: string }[]; company: boolean; text?: string; /** 從「請每個人確認」過來的：傳完連結，回去把確認連結貼到群組。 */ onNext?: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div ref={intoView} className="notice" role="status">
      <strong>{text}</strong>
      {company ? <span>他們可以直接打開 {HOME}，用公司帳號登入，不必個別傳連結。</span>
        : <span>{onNext ? '一人一個，私下傳給他們就好，不用再貼到群組。' : '還沒寄出：複製下面的連結，一人一個傳給他們。'}</span>}
      <button type="button" className="primary" onClick={() => { if (copyToClipboard(hosted || company ? HOME : links.map((l) => `${l.email}\t${l.url}`).join('\n'))) setCopied(true) }}>{copied ? '已複製' : company ? '複製網址，貼到群組' : `複製 ${links.length} 個人的連結`}</button>
      {/* 看得到每個人各有一個，才知道不能把同一個貼給大家。 */}
      {!company && !hosted && <ul className="invite-links">{links.map((l) => <li key={l.email}><span className="ellipsis">{l.email}</span><span className="ellipsis hint">…{l.url.split('#invite/')[1]?.slice(0, 8)}</span></li>)}</ul>}
      {onNext && <button type="button" onClick={onNext}>傳好了，看誰回覆了</button>}
    </div>
  )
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
    hosted ? <div ref={intoView} className="notice" role="status">請 {email} 從這裡打開 tabloom，用公司帳號就會登入：{HOME}{children}</div> : <div ref={intoView} className="notice" role="status">
      <strong>已邀請，把連結傳給 {email}</strong>
      {company && '也可以直接用公司帳號登入。'}
      {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && <p><strong>同事還打不開這個連結</strong>：這是只有這台電腦能用的網址。請用正式的網址登入後再邀請。</p>}
      {children}
      <span className="inline">
        <input readOnly aria-label="設定連結" value={url} onFocus={(e) => e.target.select()} />
        <button type="button" className="primary" onClick={(e) => copy(e.currentTarget.previousElementSibling as HTMLInputElement)}>{copied ? '已複製' : '複製連結'}</button>
      </span>
      <span className="hint">不會自動寄信。3 天內有效，只能用一次。</span>
    </div>
  )
}

/** 移除同事：先問是只離開這個資料庫，還是人已經離職、連帳號都停用。user 是 null 時不能停用帳號。 */
function RemoveMember({ email, user, onLeave, onOff }: { email: string; user: string | null; onLeave: () => Promise<void>; onOff: (said: string) => Promise<void> }) {
  const [asking, setAsking] = useState(false), leave = useAction(onLeave, () => {})
  return (
    <>
      <button className="link danger-text" aria-label={`移除 ${email}`} aria-expanded={asking} onClick={() => setAsking(!asking)}>移除、離職</button>
      {asking && (
        <div ref={intoView} className="leaver leave-ways" role="group" aria-label={`怎麼移除 ${email}`}>
          <button type="button" disabled={leave.busy} onClick={() => leave.run()}><strong>只離開這個資料庫</strong><small>帳號還能登入</small></button>
          {user && <Deactivate user={user} email={email} text="離職了，停用帳號" onDone={async (said) => { setAsking(false); await onOff(said) }} />}
          {leave.error && <p className="error" role="alert">{leave.error}</p>}
        </div>
      )}
    </>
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

const DIRECTORY = { on: '公司目錄已經接上，全公司都找得到。', off: '還沒接公司目錄，只找得到用過 tabloom 的人和這份名冊。', denied: '公司目錄還沒給查詢的權限，請登入系統的管理員開放。', down: '現在連不上公司目錄。' }

/** 還沒接上公司目錄時，貼一份名冊，大家分享時就能用姓名找到還沒登入過的人。 */
function PeopleBook() {
  const [book, setBook] = useState<Awaited<ReturnType<typeof account.peopleBook>> | null>(null)
  const [text, setText] = useState(''), [said, setSaid] = useState('')
  const { people, skipped } = readBook(text)
  const load = () => account.peopleBook().then(setBook)
  const fill = useAction(async () => {
    for (let i = 0; i < people.length; i += 5000) await account.fillBook(people.slice(i, i + 5000))
    setSaid(`記下 ${people.length} 位，分享時打姓名就找得到。`); setText(''); await load()
  }, () => {})
  return (
    <details className="people-book" onToggle={(e) => { if (e.currentTarget.open && !book) void load().catch(() => {}) }}>
      <summary>讓大家用姓名找得到同事</summary>
      {book && <Hint>{DIRECTORY[book.directory]}現在知道 {book.named} 位的姓名{book.listed > 0 && `，其中 ${book.listed} 位來自名冊`}。放進名冊不會有帳號，也看不到任何資料。</Hint>}
      <form onSubmit={(e) => { e.preventDefault(); fill.run() }}>
        <label>從 Excel 複製名冊，貼在這裡<textarea rows={4} value={text} placeholder={'姓名\t帳號\temail\t部門\n林小雨\train.lin\train.lin@example.com\t業務部'} onChange={(e) => { setText(e.target.value); setSaid('') }} /></label>
        {text.trim() && <p>{people.length ? `讀到 ${people.length} 位，例如${people.slice(0, 3).map((p) => p.name ?? p.email).join('、')}。` : '還沒讀到 email。'}{skipped > 0 && `有 ${skipped} 列沒有 email，會略過。`}</p>}
        {said && <p className="notice" role="status">{said}</p>}
        {fill.error && <p className="error" role="alert">{fill.error}</p>}
        <div className="actions">{!!book?.listed && <RemoveButton label="清掉名冊" text="清掉名冊" confirm="確定清掉" action={async () => { await account.clearBook(); setSaid('名冊清掉了。'); await load() }} />}<button disabled={!people.length || fill.busy}>{fill.busy ? '存檔中…' : people.length ? `記下這 ${people.length} 位` : '記下'}</button></div>
      </form>
    </details>
  )
}

export function UsersDialog({ me, company, onGroups, onClose }: { me: Me; company: boolean; onGroups: () => void; onClose: () => void }) {
  const side = useSide()
  const [users, setUsers] = useState<User[]>([])
  const [picks, setPicks] = useState<Pick[]>([])
  const [admin, setAdmin] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const [known, setKnown] = useState(false)
  const [said, setSaid] = useState('')
  const load = useCallback(() => account.users().then(setUsers), [])
  const list = useAction(load, () => {})
  const invite = useAction(async () => {
    const [email] = emailsOf(picks)
    if (!email) throw new Error('請先選是哪一位，或打完整的 email。')
    const { token, existing } = await account.invite(email, admin)
    setKnown(existing)
    setLink({ email, url: `${HOME}#invite/${token}` })
    setPicks([])
    setAdmin(false)
  }, () => {})
  useEffect(() => { list.run() }, [load])

  return (
    <Dialog title="使用者" onClose={onClose}>
      <Hint>這裡管理誰能登入。誰看得到、改得了哪些資料，在{side}的「邀請同事、設定權限」。要一次分享給整個部門，先<button className="link" onClick={onGroups}>建立群組</button>。</Hint>
      <ul className="people">
        {users.map((u) => (
          <li key={u.id}>
            <span className="ellipsis">{u.email}{(!u.active || u.admin) && <small className="hint">{u.active ? '系統管理員' : '已停用'}</small>}</span>
            {u.id !== me.id && u.active && <RemoveButton label={`${u.admin ? '取消' : '設為'}系統管理員 ${u.email}`} text={u.admin ? '取消系統管理員' : '設為系統管理員'} confirm={u.admin ? '確定取消' : '他能管理所有帳號，確定'}
              action={async () => { await account.setAdmin(u.id, !u.admin); await load() }} />}
            {u.id !== me.id && (u.active ? <Deactivate user={u.id} email={u.email} onDone={async (said) => { setSaid(said); await load() }} />
              : <RemoveButton label={`啟用 ${u.email}`} text="啟用" action={async () => { await account.setActive(u.id, true); await load() }} />)}
          </li>
        ))}
      </ul>
      {said && <p key={said} ref={intoView} className="notice" role="status"><strong>{said}</strong></p>}
      <form onSubmit={(e) => { e.preventDefault(); invite.run() }}>
        <PeopleInput single required label={hosted ? '先加入使用者，例如要當系統管理員的人' : '邀請使用者，或替既有使用者重設密碼'} value={picks} onChange={setPicks} />
        <label className="toggle"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />新帳號設為系統管理員</label>
        <div className="actions"><button className="primary" disabled={invite.busy || picks.some((p) => p.state === 'wait')}>{hosted ? '加入' : '產生連結'}</button></div>
        {(invite.error || list.error) && <p className="error" role="alert">{invite.error || list.error}</p>}
      </form>
      {link && <p className={known ? 'notice' : 'notice warn'} role="status">{known ? `「${link.email}」已經有帳號，這個連結是用來重設密碼的。` : `「${link.email}」還沒有帳號，這個連結會建立新帳號。如果是要重設密碼，請先看 email 有沒有打錯。`}</p>}
      {link && <InviteLink key={link.url} {...link} company={company} />}
      <PeopleBook />
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
