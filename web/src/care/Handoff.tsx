import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WEEKS, type Duties, type Guide, type Handed, type Leaving, type Rhythm } from '../../../shared/care/handoff.ts'
import { CHECK_EVERY, NEVER, type Care, type Table } from '../../../shared/types.ts'
import { READER_DAYS } from '../../../shared/care/readers.ts'
import { account, CHANGED, useApi, type DatabaseApi } from '../api.ts'
import { isStale, since } from './CheckDialog.tsx'
import { shortName } from '../notify/Comments.tsx'
import { planText } from '../notify/DeliveryDialog.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { fieldIcon } from '../ui/format.ts'
import { go, tableHref, todoHref } from '../ui/place.ts'
import type { Duty } from '../notify/Reminders.tsx'
import { clockText } from '../notify/TeamsDialog.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

// 接手一張表的人看的：不寫長文件，由現有的紀錄排成一頁。

/** 交到我手上的，以及我管理的資料庫裡要換人負責的。 */
export function useHandoff(api: DatabaseApi | null, tables: Table[] | undefined, owner: boolean, { onHeirs, onHanded, onTable }: { onHeirs: () => void; onHanded: () => void; onTable: (table: string) => void }) {
  const [handed, setHanded] = useState<Handed[]>([])
  const [leaving, setLeaving] = useState<Leaving[]>([])
  /** 說了看過、伺服器還沒記下的；這時讀到的是舊的，不能又放回來。 */
  const seen = useRef(new Set<string>()), turn = useRef(0)
  const load = useCallback(async () => {
    if (!api) return
    const now = ++turn.current, skip = new Set(seen.current)
    await Promise.all([api.handed().then((list) => { if (now === turn.current) setHanded(list.filter((h) => !skip.has(h.table))) }, () => {}), owner && api.leaving().then(setLeaving, () => {})])
  }, [api, owner])
  useEffect(() => { seen.current.clear(); setHanded([]); setLeaving([]) }, [api])
  // 送到時可能已經換到另一個資料庫。
  const latest = useRef(load)
  useEffect(() => { latest.current = load })
  useEffect(() => {
    if (!tables?.length) return
    const again = () => void load()
    again()
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [load, tables])
  const saw = (table: string) => {
    turn.current++; seen.current.add(table)
    setHanded((now) => now.filter((h) => h.table !== table))
    void api?.sawHanded(table).catch(() => {}).then(() => { seen.current.delete(table); return latest.current() })
  }
  const duties = useMemo((): Duty[] => [
    ...(leaving.length ? [{ key: 'leaving', text: leaving.length > 1 ? `有 ${leaving.length} 張表要決定由誰負責` : `「${leaving[0]!.table}」由誰負責？`, count: leaving.length, title: leaving.some((l) => l.days === null) ? '原本負責的人離開了' : '負責的人很久沒進來了', open: onHeirs }] : []),
    ...(handed.length > 1 ? [{ key: 'handed', text: `有 ${handed.length} 張表交給你負責`, count: handed.length, open: onHanded }] : handed.map((h) => ({ key: 'handed', text: `「${h.table}」交給你負責`, count: 1, ...(h.from && { title: `原本是 ${shortName(h.from)}` }), open: () => onTable(h.table) }))),
  ], [handed, leaving])
  return { handed, leaving, duties, saw, load }
}

/** 剛接手的表，打開時問一次。內容也該確認時一起做完（onRight），不要接手完又被問一次。 */
export function HandedNote({ from, onOpen, onSaw, onRight }: { from: string | null; onOpen: () => void; onSaw: () => void; onRight: (() => Promise<void>) | null }) {
  const right = useAction(async () => { await onRight?.() }, onSaw)
  if (onRight) return (
    <p className="banner" role="status">這張表現在由你負責{from && `，原本是 ${shortName(from)}`}。看過一遍，內容都對就按一下；有錯的直接改。
      <button className="primary" disabled={right.busy} onClick={() => right.run()}>內容都對</button><button className="link" onClick={onOpen}>看懂這張表</button>{right.error && <span className="error" role="alert">{right.error}</span>}</p>
  )
  return (
    <p className="banner" role="status">這張表現在由你負責{from && `，原本是 ${shortName(from)}`}。
      <button className="primary" onClick={onOpen}>看懂這張表</button><button className="link" onClick={onSaw}>知道了</button></p>
  )
}

export function HandedDialog({ db, list, onClose }: { db: string; list: Handed[]; onClose: () => void }) {
  return (
    <Dialog title="交給你負責的表" onClose={onClose}>
      <ul className="shelf">{list.map((h) => <li key={h.table}><a href={tableHref(db, h.table)} onClick={onClose}><strong className="ellipsis">{h.table}</strong>{h.from && <span className="hint">原本是 {shortName(h.from)}</span>}</a></li>)}</ul>
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

/** 一張一張決定由誰接；先選好最常改的那一位，按一次就好。 */
export function HeirsDialog({ list, me, draft, onClose, onDone }: { list: Leaving[]; /** 是一張放了這麼多天的草稿。 */ draft?: number; me: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [picked, setPicked] = useState<Record<string, string>>({})
  // 還在的人先不換，要換再選。
  const pick = (l: Leaving) => picked[l.table] ?? (l.days === null || draft !== undefined ? l.to : l.who)
  const changes = list.filter((l) => pick(l) !== l.who).length
  const api = useApi()
  const save = useAction(async () => { await api.assign(list.map((l) => ({ table: l.table, to: pick(l) }))); await onDone() }, () => {})
  return (
    <Dialog title="這些表由誰負責" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>先選好最近最常改的人。按下後，他打開 tabloom 就會知道。</Hint>
        {draft !== undefined && list.every((l) => l.people.every((p) => p.email === l.who || p.email === me)) && <p className="notice" role="status">現在沒有別的同事看得到這張草稿。先邀請他看，再交給他。</p>}
        <ul className="heirs">{list.map((l) => (
          <li key={l.table}>
            <span><strong>{l.table}</strong><span className="hint">{shortName(l.who)} {l.days === null ? '離開了' : draft !== undefined ? `放了 ${draft} 天` : `${l.days} 天沒進來`}</span></span>
            <span aria-hidden>→</span>
            <select aria-label={`「${l.table}」由誰負責`} value={pick(l)} onChange={(e) => setPicked({ ...picked, [l.table]: e.target.value })}>
              {l.days !== null && <option value={l.who}>先不換</option>}
              {l.people.filter((p) => p.email !== l.who).map((p) => <option key={p.email} value={p.email}>{p.email === me ? '我' : shortName(p.email)}{p.n > 0 && `（最近改了 ${p.n} 次）`}</option>)}
            </select>
          </li>
        ))}</ul>
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>之後再說</button><button className="primary" disabled={save.busy || !list.length}>{changes ? `${changes} 張表換人負責` : '先不換'}</button></div>
      </form>
    </Dialog>
  )
}

/** 把一張草稿交給別人準備。 */
export function HandDraft({ table, days, me, onClose, onDone }: { table: string; days: number; me: string; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi(), [found, setFound] = useState<Leaving | null>(null), [error, setError] = useState('')
  useEffect(() => { let live = true; api.heirs(table).then((l) => { if (live) setFound(l) }, (e: Error) => { if (live) setError(e.message) }); return () => { live = false } }, [api, table])
  return found ? <HeirsDialog list={[found]} draft={days} me={me} onClose={onClose} onDone={onDone} />
    : <Dialog title="這些表由誰負責" onClose={onClose}>{error ? <p className="error" role="alert">{error}</p> : <p className="hint">正在讀取可以交給誰…</p>}</Dialog>
}

const MOST_NAMES = 10
/** 停用之後，他負責的由誰接。 */
export function DutiesList({ duties: { databases, tables, list } }: { duties: Duties }) {
  const stuck = databases.filter((d) => !d.deputy)
  return (
    <ul>
      {stuck.length > 0 && <li>「{stuck.map((d) => d.name).join('」「')}」停用後沒有人能管理。先換人管理，或指定代理人。</li>}
      {databases.map((d) => d.deputy && <li key={d.name}>「{d.name}」會請代理人 {shortName(d.deputy)} 接手。</li>)}
      {tables > 0 && <li><strong>他負責的 {tables} 張表，先由管理者接手：</strong>
        <ul className="duty-tables">{list.map((d) => <li key={d.database}>「{d.database}」的 {d.tables.slice(0, MOST_NAMES).join('、')}
          {d.tables.length > MOST_NAMES && <details><summary>還有 {d.tables.length - MOST_NAMES} 張</summary>{d.tables.slice(MOST_NAMES).join('、')}</details>}
          {d.more > 0 && `${d.tables.length ? '，另外 ' : ''}${d.more} 張你看不到的表`}</li>)}</ul></li>}
      {tables > 0 && <li>停用後到「要處理的」，選由誰負責。</li>}
    </ul>
  )
}

/** 停用帳號。他有負責的東西時，先說清楚會怎樣再決定。 */
export function Deactivate({ user, email, text = '停用', onDone }: { user: string; email: string; text?: string; onDone: (/** 停用之後怎麼了，一句話。 */ said: string) => Promise<void> }) {
  const [duties, setDuties] = useState<Duties | null>(null)
  const off = useAction(async () => { await account.setActive(user, false); await onDone(said(duties)) }, () => {})
  const said = (d: Duties | null) => `${email} 不能再登入了。${d?.tables ? `原本負責的 ${d.tables} 張表先由管理者接手，管理者會收到提醒去選由誰負責。` : ''}`
  const ask = useAction(async () => {
    const d = await account.duties(user)
    if (d.databases.length || d.tables) setDuties(d)
    else { await account.setActive(user, false); await onDone(said(null)) }
  }, () => {})
  const stuck = duties?.databases.filter((d) => !d.deputy) ?? [], error = ask.error || off.error
  return (
    <>
      <button className="link" aria-label={`停用 ${email}`} aria-expanded={!!duties} disabled={ask.busy} onClick={() => (duties ? setDuties(null) : ask.run())}>{text}</button>
      {error && <p className="error leaver" role="alert">{error}</p>}
      {duties && (
        <div ref={intoView} className={`notice leaver ${stuck.length ? 'warn' : ''}`} role="group" aria-label={`停用 ${email} 之前`}>
          <DutiesList duties={duties} />
          <div className="actions"><button onClick={() => setDuties(null)}>先不停用</button><button className="danger" disabled={off.busy} onClick={() => off.run()}>{stuck.length ? '還是要停用' : '停用'}</button></div>
        </div>
      )}
    </>
  )
}

/** 使用者很多時清單可以捲動，確認的地方可能在看不到的下面。 */
const intoView = (e: HTMLElement | null) => e?.scrollIntoView({ block: 'nearest' })

const DAYS = ['日', '一', '二', '三', '四', '五', '六']
const rhythmText = ({ every, weekday, part }: Rhythm) => (every === 'day' ? '幾乎每天更新' : every === 'week' ? `每週更新${weekday === undefined ? '' : `，多半在星期${DAYS[weekday]}`}` : `每個月更新${part ? `，多半在月${part === 'start' ? '初' : '底'}` : ''}`)

/** 每個星期改幾次；看得出什麼時候忙、什麼時候停了。 */
function Weeks({ weeks }: { weeks: number[] }) {
  const most = Math.max(1, ...weeks)
  const label = (i: number) => (i === WEEKS - 1 ? '這個星期' : `${WEEKS - 1 - i} 個星期前`)
  return (
    <div className="guide-weeks">
      <div role="img" aria-label={`最近半年有 ${weeks.filter(Boolean).length} 個星期改過，最多的一個星期 ${most} 次`}>{weeks.map((n, i) => <span key={i} title={`${label(i)}：改了 ${n} 次`}><i style={{ height: n ? `${Math.max(8, (n / most) * 100)}%` : 0 }} /></span>)}</div>
      <p className="hint"><span>半年前</span><span>這個星期</span></p>
    </div>
  )
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title}><h3>{title}</h3>{children}</section>

/** 接手一張表要知道的四件事，一頁看完。 */
export function GuideDialog({ db, table, tables, onClose, onGo }: { db: string; table: Table; tables: Table[]; onClose: () => void; onGo: (what: 'notes' | 'check' | 'readers' | 'automate' | 'askPeople') => void }) {
  const api = useApi()
  const [guide, setGuide] = useState<Guide | null>(null), [care, setCare] = useState<Care | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const load = () => { Promise.all([api.guide(table.name), api.care(table.name)]).then(([g, c]) => { if (live) { setGuide(g); setCare(c) } }, (e: Error) => { if (live) setError(e.message) }) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api, table.name])
  const near = [...new Set([...table.fields.flatMap((f) => (f.linkTable && f.linkTable !== table.name ? [f.linkTable] : [])), ...tables.filter((t) => t.name !== table.name && t.fields.some((f) => f.linkTable === table.name)).map((t) => t.name)])].filter((n) => tables.some((t) => t.name === n))
  const fields = table.fields.filter((f) => !f.primaryKey), { check } = table
  const open = (view?: string) => { onClose(); go(db, table.name, view) }
  const todo = () => { onClose(); location.hash = todoHref(db) }
  const t = guide?.todo
  const work: [n: number, text: string, open: () => void][] = !t ? [] : [
    ...t.dues.map((d): [number, string, () => void] => [d.count, d.name, () => open(d.view)]),
    [t.approvals, '等同意的修改', todo], [t.reports, '同事說有錯', todo], [t.fixes, '本人說要改', () => onGo('askPeople')], [check?.mine && isStale(table) ? 1 : 0, '該確認內容了', () => open()],
  ]
  const left = work.filter(([n]) => n > 0), most = Math.max(1, ...(guide?.people.map((p) => p.n) ?? []))
  return (
    <Dialog wide title={`看懂「${table.name}」`} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {!guide || !care ? !error && <p className="hint">正在整理…</p> : (
        <div className="guide">
          <Part title="還沒處理的">
            {left.length ? <ul className="guide-work">{left.map(([n, text, run]) => <li key={text}><button onClick={run}><b>{n.toLocaleString()}</b><span>{text}</span></button></li>)}</ul> : <p>✓ 現在沒有要處理的</p>}
          </Part>
          <Part title="這張表">
            {table.note ? <p className="guide-note">{table.note}</p> : table.can.alter && <p><button className="link" onClick={() => onGo('notes')}>＋ 寫一句這張表做什麼</button></p>}
            <p className="hint">{guide.total.toLocaleString()} 筆{care.at && `，${since(care.at)}更新`}</p>
            <ul className="guide-chips">{fields.slice(0, 8).map((f) => <li className="need" key={f.name} title={f.note}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span>{f.name}</li>)}{fields.length > 8 && <li className="hint">還有 {fields.length - 8} 欄</li>}</ul>
            {near.length > 0 && <p className="guide-near"><span className="hint">連到</span>{near.map((n) => <a key={n} href={tableHref(db, n)} onClick={onClose}>{n}</a>)}</p>}
          </Part>
          <Part title="誰在用">
            {guide.people.length > 0 ? (
              <ul className="guide-people" aria-label="最近半年誰在改">{guide.people.map((p) => <li key={p.email} title={p.email}><span className="ellipsis">{shortName(p.email)}{p.left && <small className="hint"> 已離開</small>}</span><span className="guide-bar"><i style={{ width: `${(p.n / most) * 100}%` }} /></span><span className="hint">改 {p.n.toLocaleString()} 次</span></li>)}{guide.others > 0 && <li className="hint">還有 {guide.others} 位改過</li>}</ul>
            ) : <p className="hint">最近半年沒有人改過</p>}
            <p><button className="link" title={`最近 ${READER_DAYS} 天`} onClick={() => onGo('readers')}>{guide.readers.people === null ? '看的人還不多' : `${guide.readers.people.toLocaleString()} 位以上在看`}{guide.readers.from.length > 0 && `，來自${guide.readers.from.slice(0, 2).join('、')}`}</button></p>
            {guide.programs.count > 0 && <p>{guide.programs.names.length ? `${guide.programs.names.slice(0, 3).join('、')}${guide.programs.count > 3 ? ` 等 ${guide.programs.count} 個程式` : ''}` : `${guide.programs.count} 個程式`}也在讀</p>}
          </Part>
          <Part title="固定要做的事">
            <Weeks weeks={guide.weeks} />
            <ul className="guide-jobs">
              {guide.rhythm && <li>{rhythmText(guide.rhythm)}</li>}
              <li><button className="link" onClick={() => onGo('check')}>{check && check.every !== NEVER ? `${CHECK_EVERY[check.every]}確認一次內容` : '沒有約定多久確認一次'}</button></li>
              {guide.jobs.map((j, i) => <li key={i}><button className="link" onClick={() => (j.kind === 'automation' ? onGo('automate') : open(j.view))}>{j.when ? `${j.when.every === 'workday' ? `每個工作天${clockText(j.when.hour)}` : planText({ ...j.when, every: j.when.every })}寄出「${j.name}」` : `自動：${j.name || '通知'}`}</button>{!j.on ? <small className="hint">已停用</small> : j.failed && <small className="danger-text">上次沒有做成</small>}</li>)}
            </ul>
          </Part>
        </div>
      )}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
