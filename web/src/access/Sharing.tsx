import { useCallback, useEffect, useState } from 'react'
import { wrongText } from '../../../shared/account/emails.ts'
import { EVERYONE, EVERYONE_NAME, isEveryone, MANY, matchGroups, planCodes, readCodes } from '../../../shared/account/groups.ts'
import type { AccessRequest, GroupShare, Member, MyRequest, PeopleGroup, PeopleGroups, Table } from '../../../shared/types.ts'
import type { Ended, Whom } from '../../../shared/account/org.ts'
import { account } from '../api.ts'
import { InviteLinks, leftoverText, linkOf, names, RemoveButton } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { emailsOf, PeopleInput, unsettled, type Pick } from '../account/PeopleInput.tsx'
import { hosted } from '../platform/hosted.ts'
import { BrandMark, Dialog, Hint, isComposing } from '../ui/ui.tsx'

/** 群組在選人的地方和同事用同一個樣子。 */
export const asMember = (g: GroupShare): Member =>
  ({ userId: `group:${g.id}`, email: `群組「${g.name}」`, owner: false, connected: true, access: g.access, pending: false, limits: g.limits, until: null, group: null, ...(g.away.length && { away: g.away }) })

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** 選的那一天整天都還能用。 */
export const endOf = (day: string) => new Date(`${day}T23:59:59`).toISOString()
export const untilText = (until: string) => new Date(until).toLocaleDateString('zh-TW')

/** 先選好看得到哪些表格；不是自己的帳號建立的表格沒辦法藏。 */
const countText = (tables: Table[], hidden: string[]) => (hidden.length ? `${tables.length - hidden.length} 張，共 ${tables.length} 張` : `全部 ${tables.length} 張`)

export function TablePicker({ tables, hidden, onChange }: { tables: Table[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  if (tables.length < 2) return null
  return (
    <details className="which">
      <summary>看得到哪些表格：{countText(tables, hidden)}（更改）</summary>
      <TableChoices tables={tables} hidden={hidden} onChange={onChange} />
    </details>
  )
}

function TableChoices({ tables, hidden, onChange }: { tables: Table[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  const hideable = (t: Table) => t.can.alter
  return (
    <>
      {tables.length > 2 && <p><button type="button" className="link" onClick={() => onChange(hidden.length ? [] : tables.filter(hideable).map((t) => t.name))}>{hidden.length ? '全部都勾' : '全部不勾，只勾要給的'}</button></p>}
      <div className="choices-list">{tables.map((t) => (
        <label key={t.name} className="toggle"><input type="checkbox" checked={!hidden.includes(t.name)} disabled={!hideable(t)} onChange={(e) => onChange(e.target.checked ? hidden.filter((n) => n !== t.name) : [...hidden, t.name])} />{t.name}{t.draft && <small className="side-stage">草稿，變成正式才看得到</small>}</label>
      ))}</div>
    </>
  )
}

/** day 是空的表示一直可以用。 */
export function UntilPicker({ day, onChange }: { day: string; onChange: (day: string) => void }) {
  return (
    <details className="which">
      <summary>可以用到什麼時候：{day ? `${untilText(endOf(day))}為止` : '一直可以'}（更改）</summary>
      <UntilChoices day={day} onChange={onChange} />
    </details>
  )
}

function UntilChoices({ day, onChange }: { day: string; onChange: (day: string) => void }) {
  const after = (days: number) => dayOf(new Date(Date.now() + days * 86_400_000))
  return (
    <>
      <div className="inline">
        <input type="date" aria-label="可以用到哪一天" min={dayOf(new Date())} value={day} onChange={(e) => onChange(e.target.value)} />
        <button type="button" onClick={() => onChange(after(14))}>兩週</button><button type="button" onClick={() => onChange(after(30))}>30 天</button>
        {day && <button type="button" className="link" onClick={() => onChange('')}>不設期限</button>}
      </div>
      <Hint>適合外部稽核、短期支援的人；過了那一天就打不開，不必記得回來移除。</Hint>
    </>
  )
}

/** 邀請時的設定併成一行：看得到哪些表一定寫出來，要改才打開。 */
export function InviteScope({ tables, hidden, onHidden, day, onDay, own, onOwn, open }: { tables: Table[]; hidden: string[]; onHidden: (hidden: string[]) => void; day: string; onDay: (day: string) => void; /** 用對方自己的資料庫帳號，看得到什麼不由這裡決定。 */ own: boolean; onOwn: (own: boolean) => void; open?: boolean }) {
  return (
    <details className="which scope" open={open || undefined}>
      <summary><span>{own ? '看得到什麼由對方的帳號決定' : `看得到${hidden.length ? ' ' : ''}${countText(tables, hidden)}表`}，{day ? `用到 ${untilText(endOf(day))}` : '一直可以用'}</span><b>{own ? '更改' : '挑表格、設期限'}</b></summary>
      {!own && tables.length > 1 && <section><h4>看得到哪些表格</h4><TableChoices tables={tables} hidden={hidden} onChange={onHidden} /></section>}
      <section><h4>可以用到什麼時候</h4><UntilChoices day={day} onChange={onDay} /></section>
      <section><h4>用哪個帳號連線</h4><label className="toggle"><input type="checkbox" checked={own} onChange={(e) => onOwn(e.target.checked)} />對方已經有自己的 PostgreSQL 帳號，要用那個帳號連線</label></section>
    </details>
  )
}

/** 一次分享給整個部門或群組。 */
export function ShareGroup({ database, tables, shared, admin, admins, onManage, onDone }: { database: string; tables: Table[]; shared: GroupShare[]; admin: boolean; /** 不是系統管理員時，要找誰。 */ admins: string[]; onManage: () => void; onDone: (message: string) => Promise<void> }) {
  const [groups, setGroups] = useState<PeopleGroups['groups'] | null>(null)
  const [id, setId] = useState('')
  const [access, setAccess] = useState<'view' | 'edit'>('view')
  const [hidden, setHidden] = useState<string[]>([])
  const list = useAction(async () => setGroups((await account.groups()).groups), () => {})
  useEffect(() => { list.run() }, [])
  const free = groups?.filter((g) => !g.leftover && !shared.some((s) => s.name === g.name)) ?? [], group = free.find((g) => g.id === id)
  const all = group !== undefined && isEveryone(group)
  useEffect(() => { if (all) setAccess('view') }, [all])
  const share = useAction(async () => {
    const { unshared, restored, covered } = await account.shareGroup(database, id, access, hidden)
    setId(''); setHidden([])
    await onDone(`${all ? '每個用公司帳號登入的人都看得到了。' : `「${group!.name}」的 ${group!.size} 個人登入後就會看到。`}${restored?.length ? '以前分享過，沿用當時藏起來的內容，請在下面確認。' : ''}${covered ? `${covered}\u00a0欄看起來敏感，先收起來了，負責人確認後才打開。` : ''}${unshared.length ? `你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。` : ''}`)
  }, () => {})
  const manage = admin ? <button type="button" className="link" onClick={onManage}>管理群組</button> : null
  // 群組是大家共用的，只有系統管理員能改；說清楚找誰，才不會一直找按鈕。
  const whom = admins.length ? `：${admins.slice(0, 3).join('、')}${admins.length > 3 ? ` 等 ${admins.length} 位` : ''}` : ''
  const askAdmin = admin ? null : <span className="hint ask-admin">只有系統管理員能建立群組、加人或移除人{whom}</span>
  if (!groups) return list.error ? <p className="error" role="alert">{list.error}</p> : <p className="hint">正在讀取群組…</p>
  if (!free.length) return (
    <div className="notice">
      <Hint className="">{groups.length ? '每個群組都已經分享了，在「已經在用的人」改權限。' : admin ? '還沒有群組。先建立一個，例如「業務部」，之後每個資料庫都能用。' : '還沒有群組。請系統管理員建立，或先用 email 邀請。'} {manage}</Hint>
      {askAdmin}
    </div>
  )
  return (
    <form onSubmit={(e) => { e.preventDefault(); share.run() }}>
      <label>哪一個群組
        <select autoFocus required value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">請選擇</option>
          {free.map((g) => <option key={g.id} value={g.id}>{g.code && `${g.code} `}{g.name}（{g.size} 人{isEveryone(g) ? '，每個用公司帳號登入的人' : g.claim !== null ? '，跟著公司帳號' : ''}）</option>)}
        </select>
        <span className="hint">{all ? '每個用公司帳號登入的人都看得到，只能看。另外分享給某個部門時，那個部門的人照部門的設定。' : '加入的人自動看得到，離開就看不到。'}{all ? '' : group?.claim != null ? '成員跟著公司帳號。' : admin ? '成員由系統管理員維護。' : ''} {manage}</span>
        {askAdmin}
      </label>
      <label>他們可以做什麼
        <select value={access} onChange={(e) => setAccess(e.target.value as 'view' | 'edit')}>
          <option value="view">可以看：能查資料，不能修改</option>
          <option value="edit" disabled={all}>可以改：一起修改資料，也能建立新表</option>
        </select>
        <span className="hint">{access === 'edit' ? '誰建立的表就由誰負責，你也能管理。' : '之後新增的表格也看得到，建立時可以選誰看不到。'}</span>
      </label>
      <TablePicker tables={tables} hidden={hidden} onChange={setHidden} />
      {share.error && <p className="error" role="alert">{share.error}</p>}
      <div className="actions"><button className="primary" disabled={share.busy || !id}>{share.busy ? '分享中…' : '分享給整個群組'}</button></div>
    </form>
  )
}

/** 選了整組以後：有誰，人很多時先提醒。 */
export function TeamNote({ group: { id, name, size }, shared }: { group: PeopleGroup; /** 這個資料庫已經分享給這一組。 */ shared: boolean }) {
  const [people, setPeople] = useState<string[] | null>(null)
  useEffect(() => { let here = true; account.peekGroup(id).then((p) => { if (here) setPeople(p) }, () => {}); return () => { here = false } }, [id])
  if (shared) return <p className="notice">「{name}」已經分享過了。要改權限，請按上面的「已經在用的人」。</p>
  const some = people && people.length > 0 && `${people.join('、')}${size > people.length ? ` 等 ${size} 人` : ''}`
  if (size >= MANY) return <p className="notice warn"><b>「{name}」有 {size} 人，全部都會看得到。</b>要的是其中一個部門，就改選小一點的組。</p>
  return <p className="notice team-note"><b>「{name}」有誰</b>　{size ? some || `${size} 人` : '還沒有人，加進來的人會自動看得到。'}{size > 0 && <small className="hint">有人加入或離開這一組，看不看得到會自己跟著變。</small>}</p>
}

/** 分享給哪個群組；點開看有誰。 */
export function GroupRow({ database, group: g, sees, broken, onLimit, onDone }: { database: string; group: GroupShare; /** 看得到什麼的說明。 */ sees: string; broken: boolean; onLimit: () => void; onDone: (message: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const act = useAction(async (run: () => Promise<string>) => onDone(await run()), () => {})
  const others = [...new Set(g.elsewhere.map((p) => p.group))]
  const left = (roles: string[]) => (roles.length ? leftoverText(roles) : '')
  return (
    <li>
      <span className="ellipsis" title={g.name}>群組「{g.name}」<small><button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{g.people.length} 人{g.removed.length ? `，另外 ${g.removed.length} 人移除過` : ''}</button></small>{others.length > 0 && <small className="hint">另外 {g.elsewhere.length} 人也在{others.map((n) => `「${n}」`).join('')}，{g.everyone ? '照那邊的設定' : '照比較嚴的那一組'}</small>}</span>
      <button className={broken ? 'sees danger-text' : 'sees'} aria-label={`群組「${g.name}」看得到哪些資料`} onClick={onLimit}>{broken ? '限制已失效，重新設定' : `${sees}（更改）`}</button>
      <select aria-label={`群組「${g.name}」的權限`} value={g.access} disabled={act.busy} onChange={(e) => {
        const to = e.target.value as 'view' | 'edit'
        act.run(async () => { const { unshared, covered } = await account.setGroupAccess(database, g.id, to); return `「${g.name}」改成「${to === 'view' ? '可以看' : '可以改'}」了。${to === 'view' ? '他們建立過的表改由你負責。' : ''}${covered ? `${covered}\u00a0欄看起來敏感，先收起來了，負責人確認後才打開。` : ''}${unshared.length ? `你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。` : ''}` })
      }}><option value="view">可以看</option><option value="edit" disabled={g.everyone}>可以改</option></select>
      <RemoveButton label={`停止分享給「${g.name}」`} text="停止分享" confirm={`${g.people.length} 人會看不到，確定停止`} action={async () => onDone(left(await account.unshareGroup(database, g.id)))} />
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {open && (
        <ul className="group-people">
          {g.people.map((p) => <li key={p.id}><span className="ellipsis">{p.email}</span><RemoveButton label={`不給 ${p.email} 用`} text="不給他用" action={async () => { await account.removeMember(database, p.id); await onDone(`${p.email} 看不到了，群組裡其他人不受影響。`) }} /></li>)}
          {g.removed.map((p) => <li key={p.id}><span className="ellipsis hint">{p.email}：以前移除過，所以看不到</span><RemoveButton label={`讓 ${p.email} 也能用`} text="讓他也能用" action={async () => onDone(left(await account.followGroup(database, p.id)))} /></li>)}
          {g.elsewhere.map((p) => <li key={p.email}><span className="ellipsis hint">{p.email}：{g.everyone ? `照「${p.group}」的設定` : `也在「${p.group}」，照比較嚴的那一組`}</span></li>)}
          {g.elsewhere.length > 0 && !g.everyone && <li className="hint">要讓其中一位多看一點，請個別邀請他，再改他看得到的。</li>}
          {!g.people.length && !g.removed.length && !g.elsewhere.length && <li className="hint">群組裡還沒有人；有另外個別設定的人列在下面。</li>}
        </ul>
      )}
    </li>
  )
}

/** 有人申請使用；同意之前可以先選好給他看什麼。 */
export function Requests({ database, tables, onDone }: { database: string; tables: Table[]; onDone: (message: string) => Promise<void> }) {
  const [list, setList] = useState<AccessRequest[]>([])
  const load = useCallback(() => account.requests(database).then(setList), [database])
  useEffect(() => { void load().catch(() => {}) }, [load])
  if (!list.length) return null
  return (
    <section className="requests" aria-label="申請使用的人">
      <h3>有 {list.length} 個人想使用</h3>
      {list.map((r) => <RequestCard key={r.id} database={database} tables={tables} request={r} onDone={async (message) => { await load(); await onDone(message) }} />)}
    </section>
  )
}

function RequestCard({ database, tables, request: r, onDone }: { database: string; tables: Table[]; request: AccessRequest; onDone: (message: string) => Promise<void> }) {
  const [access, setAccess] = useState(r.access)
  // 以前用過的人，先照當時的限制；期限到了才停的，這次也先給期限。
  const was = (r.before?.hidden ?? []).filter((n) => tables.some((t) => t.name === n)), part = (r.before?.part ?? []).filter((n) => tables.some((t) => t.name === n))
  const [hidden, setHidden] = useState<string[]>(was)
  const [day, setDay] = useState(r.before?.ended ? dayOf(new Date(Date.now() + 30 * 86_400_000)) : '')
  const [reply, setReply] = useState<string | null>(null)
  const yes = useAction(async () => {
    const { restored } = await account.approve(database, r.id, access, hidden, was.filter((n) => !hidden.includes(n)), day ? endOf(day) : undefined)
    await onDone(`${r.email} 現在${access === 'edit' ? '可以改' : '可以看'}了${day ? `，用到 ${untilText(endOf(day))}為止` : ''}。${restored?.some((t) => !was.includes(t)) ? `原本看不到的部分照舊，要開放的話按他旁邊的「更改」。` : ''}`)
  }, () => {})
  const no = useAction(async () => { await account.refuse(database, r.id, reply ?? ''); await onDone(`已經回覆 ${r.email}。`) }, () => {})
  const busy = yes.busy || no.busy
  return (
    <form className="notice request" onSubmit={(e) => { e.preventDefault(); if (reply === null) yes.run(); else no.run() }}>
      <p><strong>{r.email}</strong> {r.has === 'view' ? '現在可以看，想要可以改' : r.access === 'edit' ? '想看資料，也想要可以改' : '想看這裡的資料'}{r.note && <>：{r.note}</>}</p>
      {reply === null ? (
        <>
          {r.before && <p className="hint">{r.before.ended ? `以前的期限在 ${untilText(r.before.ended)} 到了，這次先給 30 天。` : '以前用過，後來移除了。'}{was.length > 0 && `當時看不到${names(was)}，先照舊。`}{part.length > 0 && `${names(part)}只看得到部分，也照舊。`}</p>}
          {!r.has && <>
            <label>可以做什麼<select value={access} onChange={(e) => setAccess(e.target.value as 'view' | 'edit')}><option value="view">可以看</option><option value="edit">可以改</option></select></label>
            <TablePicker tables={tables} hidden={hidden} onChange={setHidden} />
          </>}
          <UntilPicker day={day} onChange={setDay} />
          <div className="actions"><button type="button" disabled={busy} onClick={() => setReply('')}>不同意</button><button className="primary" disabled={busy}>同意</button></div>
        </>
      ) : (
        <>
          <label>告訴他原因（可以不寫）<input autoFocus maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="例如：這份資料請找小王查" /></label>
          <div className="actions"><button type="button" disabled={busy} onClick={() => setReply(null)}>返回</button><button className="primary" disabled={busy}>不同意並回覆</button></div>
        </>
      )}
      {(yes.error || no.error) && <p className="error" role="alert">{yes.error || no.error}</p>}
    </form>
  )
}

/** 送出申請，或看申請到哪裡了。has 是已經能看、想要能改。 */
function AskForm({ db, has, onOpen }: { db: string; has: boolean; /** 已經可以用了。 */ onOpen: () => void }) {
  const [mine, setMine] = useState<MyRequest | null>(null)
  const [access, setAccess] = useState<'view' | 'edit'>(has ? 'edit' : 'view')
  const [note, setNote] = useState('')
  const [again, setAgain] = useState(false)
  const load = useAction(async () => { setMine(await account.myRequest(db)); setAgain(false) }, () => {})
  useEffect(() => { load.run() }, [db])
  const [agreed, setAgreed] = useState(false)
  // 等回覆時自己看，對方同意了不必重新整理。
  const waiting = mine?.state === 'waiting' && !again
  useEffect(() => {
    if (!waiting) return
    const look = () => { if (!document.hidden) account.myRequest(db).then((now) => { setMine(now); setAgreed(now.state === 'member') }, () => {}) }
    const timer = setInterval(look, 10_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [db, waiting])
  // 整頁都在等這件事，同意了就直接打開。
  useEffect(() => { if (agreed && !has) onOpen() }, [agreed])
  const send = useAction(async () => { await account.ask(db, access, note.trim()); setMine(await account.myRequest(db)); setAgain(false) }, () => {})
  const withdraw = useAction(async () => { await account.withdrawRequest(db); setMine(await account.myRequest(db)) }, () => {})
  if (load.error) return <p className="error" role="alert">{load.error}</p>
  if (!mine) return <p className="hint">正在讀取…</p>
  if (mine.state === 'member' && (!has || agreed)) return <><p role="status">{has ? '管理者同意了，現在可以修改。' : '已經可以用了。'}</p><button className="primary" onClick={onOpen}>{has ? '開始修改' : '打開資料'}</button></>
  if (!again && (mine.state === 'waiting' || mine.state === 'refused')) return (
    <>
      {mine.state === 'waiting' ? <Hint className="notice" role="status">已經送出申請，管理者同意後這裡會自己更新。急的話，請告訴{has ? '管理者' : '傳連結給你的同事'}。</Hint>
        : <p className="notice warn" role="status">管理者沒有同意{mine.reply ? `：${mine.reply}` : '。'}</p>}
      <button onClick={() => setAgain(true)}>{mine.state === 'waiting' ? '修改申請的內容' : '再申請一次'}</button>
      {mine.state === 'waiting' && <button className="link" disabled={withdraw.busy} onClick={withdraw.run}>收回申請</button>}
      {withdraw.error && <p className="error" role="alert">{withdraw.error}</p>}
    </>
  )
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); send.run() }}>
      {!has && <label>想要做什麼<select value={access} onChange={(e) => setAccess(e.target.value as 'view' | 'edit')}><option value="view">查資料就好</option><option value="edit">也要修改資料</option></select></label>}
      <label>用途（可以不寫，寫了管理者比較好決定）<textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={has ? '例如：之後由我更新聯絡電話' : '例如：我是業務部的，要查客戶電話'} /></label>
      {send.error && <p className="error" role="alert">{send.error}</p>}
      <div className="actions"><button className="primary" disabled={send.busy}>{send.busy ? '送出中…' : '送出申請'}</button></div>
    </form>
  )
}

/** 為什麼看不到、可以找誰。 */
function useWhom() {
  const [whom, setWhom] = useState<Whom>({ ended: [], less: [], admins: [] })
  useEffect(() => { account.whom().then(setWhom, () => {}) }, [])
  return whom
}
const adminText = (admins: string[]) => (admins.length ? `系統管理員：${admins.slice(0, 3).join('、')}` : '系統管理員')

/** 一份資料都沒有的人：說清楚為什麼、可以找誰，同意後自己出現。 */
export function NothingYet({ email, onAsk, onLook }: { email: string; onAsk: (db: string) => void; onLook: () => void }) {
  const { admins } = useWhom()
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) onLook() }, 15_000); return () => clearInterval(timer) }, [onLook])
  return (
    <>
      <EndedNotice only onAsk={onAsk} />
      <h1>現在沒有你能看的資料</h1>
      <p>請同事邀請你：<b>{email}</b>。或打開同事給你的連結申請。</p>
      <p>不知道找哪一位同事，可以問{adminText(admins)}</p>
    </>
  )
}

const KNOWN = 'tabloom:ended'
const known = (): string[] => { try { return JSON.parse(localStorage.getItem(KNOWN) ?? '[]') as string[] } catch { return [] } }
/** 昨天還看得到、今天不見了的，說清楚為什麼、還要用怎麼辦。only 是一份資料都沒有的人，一直留著。 */
export function EndedNotice({ only, onAsk, onMore }: { only?: boolean; onAsk: (db: string) => void; /** 還能看，想再可以改。 */ onMore?: (db: string) => void }) {
  const { ended, less } = useWhom(), [seen, setSeen] = useState(known), key = (e: Ended) => `${e.id} ${e.at}`
  const [first, ...more] = ended.filter((e) => only || !seen.includes(key(e))), [weaker] = first ? [] : less.filter((e) => !seen.includes(key(e)))
  const got = (e: Ended) => <button className="link" onClick={() => { const next = [...seen, key(e)].slice(-50); localStorage.setItem(KNOWN, JSON.stringify(next)); setSeen(next) }}>知道了</button>
  if (weaker) return (
    <p className="banner" role="status"><span>「{weaker.name}」現在只能看。單獨給你的「可以改」在 {untilText(weaker.at)} 到期了，管理者是 {weaker.manager}。</span> {onMore && <button onClick={() => onMore(weaker.id)}>申請可以改</button>}{got(weaker)}</p>
  )
  if (!first) return null
  return (
    <p className={only ? 'notice warn' : 'banner'} role="status"><span>「{first.name}」可以用的期限到了，{untilText(first.at)} 起不能再打開。管理者是 {first.manager}。</span> <button onClick={() => onAsk(first.id)}>申請繼續用</button>
      {!only && got(first)}
      {only && more.map((e) => <button key={e.id} className="link" onClick={() => onAsk(e.id)}>「{e.name}」也到期了</button>)}</p>
  )
}

/** 打開同事給的連結，但還不是成員：整個畫面只有申請。 */
export function RequestPage({ db, why, email, onSignOut, onHome, onOpen }: { db: string; /** 打開的是表單或某個畫面時，為什麼打不開。 */ why: string; email: string; onSignOut: () => void; /** 自己有別的資料可以看時才有。 */ onHome: (() => void) | null; onOpen: () => void }) {
  const { ended: past, admins } = useWhom(), ended = past.find((e) => e.id === db)
  return (
    <main className="guest">
      <header><span className="brand"><BrandMark /></span><span className="ellipsis hint" title={email}>{email}</span>
        {onHome && <button className="link" onClick={onHome}>回到我的資料</button>}{!hosted && <button className="link" onClick={onSignOut}>登出</button>}</header>
      <div className="empty ask-access">
        <h1>{ended ? `「${ended.name}」可以用的期限到了` : '你還不能看這份資料'}</h1>
        {why && <p className="notice warn" role="status">{why}</p>}
        <p>{why ? '只是要填表單的話，請傳連結的同事開放給你；要看整份資料，' : ''}{ended ? `${untilText(ended.at)} 起不能再打開。還要用的話，` : ''}可以在這裡申請，由{ended ? `管理者 ${ended.manager} ` : '管理這份資料的同事'}決定。</p>
        <AskForm key={db} db={db} has={false} onOpen={onOpen} />
        {!ended && <p className="hint">有問題先問傳連結給你的同事，或{adminText(admins)}</p>}
      </div>
    </main>
  )
}

export function AskMoreDialog({ db, name, onOpen, onClose }: { db: string; name: string; /** 已經可以改了，重新讀一次。 */ onOpen: () => void; onClose: () => void }) {
  return (
    <Dialog title={`申請修改「${name}」的資料`} onClose={onClose}>
      <Hint>你現在可以看，不能修改。</Hint>
      <AskForm db={db} has onOpen={onOpen} />
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

/** 系統管理員維護有哪些群組、各有誰。 */
export function GroupsDialog({ company, onClose }: { company: boolean; onClose: () => void }) {
  const [data, setData] = useState<PeopleGroups | null>(null)
  const [name, setName] = useState(''), [code, setCode] = useState(''), [seek, setSeek] = useState('')
  const [claim, setClaim] = useState('')
  const [open, setOpen] = useState('')
  const [renaming, setRenaming] = useState('')
  const [message, setMessage] = useState('')
  const load = useCallback(() => account.groups().then(setData), [])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const create = useAction(async () => {
    const { id } = await account.addGroup(name || (claim === EVERYONE ? EVERYONE_NAME : claim), claim || undefined, code.trim())
    setName(''); setCode(''); setSeek(''); setClaim(''); setOpen(id); setMessage('')
    await load()
  }, () => {})
  const shown = data && (seek.trim() ? (({ exact, near }) => [...exact, ...near])(matchGroups(data.groups, seek)) : data.groups)
  const free = data?.company.filter((c) => !data.groups.some((g) => g.claim === c.value)) ?? []
  // 全公司只有開了公司帳號登入才有意義，而且只能有一個。
  const whole = company && data !== null && !data.groups.some(isEveryone)
  return (
    <Dialog wide title="群組" onClose={onClose}>
      <Hint>把同一個部門或專案的人放在一起，每個資料庫的管理者就能一次分享給整個群組。這裡加人或移除人，他們看得到的資料會馬上跟著變。</Hint>
      {message && <p className="notice" role="status">{message}</p>}
      {data && !data.groups.length && <p className="hint">還沒有群組，在下面建立第一個。</p>}
      {data && data.groups.length > 8 && <input type="search" aria-label="找群組" placeholder="找代號或名稱" value={seek} onChange={(e) => setSeek(e.target.value)} />}
      {shown && !shown.length && seek.trim() && <p className="hint">沒有符合「{seek.trim()}」的群組。</p>}
      <ul className="people groups">
        {shown?.map((g) => (
          <li key={g.id}>
            {renaming === g.id ? <RenameGroup group={g} onDone={async (to) => { setRenaming(''); if (to) { setMessage(to === g.name ? `「${to}」的代號改好了。` : `「${g.name}」改名為「${to}」了，成員和分享都沒有變。`); await load() } }} /> : <>
              <span className="ellipsis" title={isEveryone(g) ? g.name : g.claim ?? g.name}>{g.code && <b className="code">{g.code}</b>}{g.name}{g.claim !== null && <small className="hint">{isEveryone(g) ? '每個用公司帳號登入的人，只能看' : `跟著公司帳號的「${g.claim}」`}</small>}{g.leftover && <small className="hint">部門調整前就在用的人，不會再加人</small>}</span>
              <button type="button" className="link" aria-label={`把「${g.name}」改名或改代號`} onClick={() => setRenaming(g.id)}>改名</button>
              <RemoveButton label={`刪除「${g.name}」`} text="刪除" confirm={g.used ? `${g.used} 個資料庫會停止分享，確定刪除` : '確定刪除'} action={async () => { const left = await account.removeGroup(g.id); setMessage(`刪除「${g.name}」了，裡面的人的帳號都還在。${left.length ? leftoverText(left) : ''}`); await load() }} />
            </>}
            <button type="button" className="sees" aria-expanded={open === g.id} aria-label={`「${g.name}」有誰`} onClick={() => setOpen(open === g.id ? '' : g.id)}>{g.size} 人，{g.used ? `分享了 ${g.used} 個資料庫` : '還沒分享資料'}（{open === g.id ? '收起' : g.claim === null ? '加人、移除' : '看有誰'}）</button>
            {open === g.id && <GroupPeople group={g} company={company} onChanged={load} />}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); create.run() }}>
        {(free.length > 0 || whole) && <label>成員從哪裡來
          <select value={claim} onChange={(e) => setClaim(e.target.value)}>
            <option value="">我自己加人</option>
            {whole && <option value={EVERYONE}>全公司：每個用公司帳號登入的人</option>}
            {free.map((c) => <option key={c.value} value={c.value}>跟著公司帳號的「{c.value}」（目前登入過 {c.size} 人）</option>)}
          </select>
          {claim && <span className="hint">{claim === EVERYONE ? '分享給它，每個用公司帳號登入的人都看得到，只能看。用 email 邀請的外部人員不算。' : '換部門的人下次登入就會跟著換；還沒登入過的人，第一次登入時加入。'}</span>}
        </label>}
        <label>新群組的名稱與代號<span className="inline"><input required={!claim} maxLength={100} placeholder={claim === EVERYONE ? EVERYONE_NAME : claim || '例如：業務部'} value={name} onChange={(e) => setName(e.target.value)} /><input className="code-in" maxLength={40} aria-label="代號，選填" placeholder="代號，選填" value={code} onChange={(e) => setCode(e.target.value)} /><button className="primary" disabled={create.busy}>建立</button></span></label>
        {(create.error || list.error) && <p className="error" role="alert">{create.error || list.error}</p>}
      </form>
      {data && <CodePaste groups={data.groups} onDone={async (text) => { setMessage(text); setSeek(''); await load() }} />}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

/** 從 Excel 貼上「代號、名稱」：先看會怎麼變，再存。 */
function CodePaste({ groups, onDone }: { groups: PeopleGroup[]; onDone: (message: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const { rows, skipped } = readCodes(text), plan = planCodes(groups, rows), changes = plan.fresh.length + plan.renamed.length + plan.coded.length
  const save = useAction(async () => {
    await account.fillGroups(rows)
    setText('')
    await onDone(`存好 ${rows.length} 個代號，分享時打代號就找得到整組。`)
  }, () => {})
  return (
    <details className="people-book">
      <summary>從 Excel 一次貼上代號與名稱</summary>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label>複製代號和名稱兩欄，貼在這裡<textarea rows={4} value={text} placeholder={'代號\t名稱\nA3100\t業務一部\nA3200\t業務二部'} onChange={(e) => setText(e.target.value)} /></label>
        {rows.length > 0 && <p role="status">{[plan.fresh.length > 0 && `新建立 ${plan.fresh.length} 組`, plan.coded.length > 0 && `${plan.coded.length} 組補上代號`, plan.renamed.length > 0 && `${plan.renamed.length} 組改名`, plan.same > 0 && `${plan.same} 組沒有變`].filter(Boolean).join('，')}。</p>}
        {plan.renamed.length > 0 && <ul>{plan.renamed.slice(0, 8).map((r) => <li key={r.code}>{r.code}：「{r.from}」改名為「{r.name}」</li>)}{plan.renamed.length > 8 && <li>還有 {plan.renamed.length - 8} 組</li>}</ul>}
        {skipped.length > 0 && <details className="notice warn"><summary>有 {skipped.length} 行看不出代號和名稱，會略過</summary><ul>{skipped.slice(0, 20).map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
        {text.trim() && !rows.length && !skipped.length && <p className="hint">還沒讀到代號。</p>}
        <Hint>名單沒提到的群組不會動。每一組有誰，在「部門調整」貼上 email 和代號就會一次加好。</Hint>
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions"><button disabled={!changes || save.busy}>{save.busy ? '儲存中…' : '存起來'}</button></div>
      </form>
    </details>
  )
}

function RenameGroup({ group: g, onDone }: { group: PeopleGroup; /** 沒有改時是空的。 */ onDone: (name: string) => Promise<void> }) {
  const [name, setName] = useState(g.name), [code, setCode] = useState(g.code ?? '')
  const save = useAction(async () => {
    const to = name.trim(), same = to === g.name && code.trim() === (g.code ?? '')
    if (!same) await account.renameGroup(g.id, to, code.trim())
    await onDone(same ? '' : to)
  }, () => {})
  return (
    <form className="group-rename" onSubmit={(e) => { e.preventDefault(); save.run() }}>
      {/* 按 Esc 只取消改名，不關掉整個視窗。 */}
      <input autoFocus required maxLength={100} aria-label={`「${g.name}」的新名稱`} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && !isComposing(e)) { e.preventDefault(); void onDone('') } }} />
      <input className="code-in" maxLength={40} aria-label={`「${g.name}」的代號`} placeholder="代號，選填" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && !isComposing(e)) { e.preventDefault(); void onDone('') } }} />
      <button disabled={save.busy || !name.trim()}>儲存</button><button type="button" className="link" onClick={() => void onDone('')}>取消</button>
      {save.error && <p className="error" role="alert">{save.error}</p>}
    </form>
  )
}

function GroupPeople({ group: { id, name, used, databases, claim, leftover }, company, onChanged }: { group: PeopleGroup; company: boolean; onChanged: () => Promise<void> }) {
  const fixed = claim !== null
  const [told, setTold] = useState('')
  const [people, setPeople] = useState<{ id: string; email: string }[] | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [links, setLinks] = useState<{ email: string; url: string }[]>([])
  const load = useCallback(() => account.groupPeople(id).then(setPeople), [id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const emails = emailsOf(picks), wrong = unsettled(picks).map((p) => p.text)
  const add = useAction(async () => {
    if (!emails.length) throw new Error(wrong.length ? `${wrongText(wrong)}還不知道是誰，請按一下名字改好。` : '請先選要加入誰。')
    const r = await account.addToGroup(id, emails)
    setLinks(r.links.map((l) => ({ email: l.email, url: linkOf(l.token) })))
    setPicks((now) => now.filter((p) => p.state !== 'ok' || r.failed.some((f) => f.split('：')[0] === p.person!.email)))
    const added = emails.length - r.failed.length
    setTold(added ? `「${name}」加入了 ${added} 位。` : '')
    await load(); await onChanged()
    if (wrong.length || r.failed.length) throw new Error([wrong.length > 0 && `${wrongText(wrong)}還不知道是誰，沒有加入。改好再按一次。`, r.failed.length > 0 && `有 ${r.failed.length} 位沒有加入。${r.failed.slice(0, 5).join('；')}`].filter(Boolean).join(''))
  }, () => {})
  return (
    <div className="group-people">
      {databases.length > 0 && <p className="hint">看得到：{databases.map((d) => `「${d}」`).join('')}</p>}
      <ul>{people?.map((p) => <li key={p.id}><span className="ellipsis">{p.email}</span>{!fixed && <RemoveButton label={`從群組移除 ${p.email}`} text="移除" confirm={used ? '會看不到分享給群組的資料，確定移除' : undefined} action={async () => { await account.removeFromGroup(id, p.id); await load(); await onChanged() }} />}</li>)}
        {people && !people.length && <li className="hint">還沒有人。{fixed && '符合的同事登入後就會出現。'}</li>}</ul>
      {!fixed && !leftover && (
        <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
          <PeopleInput label="要加入誰" autoFocus value={picks} onChange={setPicks} />
          {used > 0 && <Hint>加入後，就看得到分享給這個群組的 {used} 個資料庫。</Hint>}
          <div className="actions"><button disabled={add.busy || picks.some((p) => p.state === 'wait')}>{add.busy ? '加入中…' : emails.length > 1 ? `加入 ${emails.length} 位` : '加入'}</button></div>
        </form>
      )}
      {told && !links.length && <p className="notice" role="status">{told}</p>}
      {links.length > 0 && <InviteLinks links={links} company={company} text={`${told}其中 ${links.length} 位第一次使用 tabloom。`} />}
      {(add.error || list.error) && <p className="error" role="alert">{add.error || list.error}</p>}
    </div>
  )
}
