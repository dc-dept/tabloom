import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ASK_KINDS, emptyAsk, keyAt, LINK_STATES, OVERLAP, TOOK_DAYS, WAY_HINT, WAYS, type AskKind, type Handed, type Link, type LinkAsk, type LinkRequest, type Links } from '../../../shared/ai/integration.ts'
import { isBorrowed, KEY_DAYS, type Database, type ProgramTable, type Table } from '../../../shared/types.ts'
import { writeSample } from '../../../shared/ai/howto.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import type { Duty } from '../notify/Reminders.tsx'
import { HOME } from '../platform/hosted.ts'
import { useAction } from '../ui/dialogs.tsx'
import { linksHref } from '../ui/place.ts'
import { useShared } from '../ui/shared.ts'
import { Hint } from '../ui/ui.tsx'
import { Connection, Key, Token } from './AccountsDialog.tsx'
import { day, lasts, short, when, WriteTables } from './ProgramsDialog.tsx'

// 系統對接：一頁看完誰在用、怎麼接，申請、核可、換、停用都在這裡。金鑰只給本人看：點連結就看到，按複製就拿到。

const isAsk = (l: Link): l is Link & { kind: AskKind } => l.kind !== 'hook'

/** 要提醒的，和「要處理的」其他事放在一起。 */
export function useLinkDuties(api: DatabaseApi | null, db: string | undefined): Duty[] {
  const news = useShared(api, 'links', (a) => a.linkNews())
  return news.map((n) => ({ key: `link ${n.why} ${n.kind} ${n.id} ${n.table ?? ''}`, count: 1, open: () => { location.hash = linksHref(db!, n.why === 'draft' ? n.id : n.why === 'ready' ? keyAt(n.kind, n.id) : 'list') }, text: {
    decide: `${short(n.who)} 申請讓「${n.system}」接進來`, ready: `「${n.system}」核可了，可以拿金鑰`, refused: `「${n.system}」的申請沒有核可`, draft: `AI 準備好「${n.system}」的申請，看過再送出`,
    soon: `「${n.system}」${n.at ? `${day(n.at)} ` : ''}到期`, expired: `「${n.system}」到期了，對方連不進來`, paused: `「${n.system}」停用了，對方連不進來`, gone: `負責「${n.system}」的人離開了，要接手嗎？`, review: `「${n.table ?? ''}」變成重要的表了，「${n.system}」還在用，要留著嗎？`,
    astray: `「${n.system}」沒有照權限給人看`, silent: `「${n.system}」好幾天沒有回報給誰看了`,
  }[n.why] }))
}

export function Integrations({ at, database, tables }: { /** list、new，或哪一件申請。 */ at: string; database: Database; tables: Table[] }) {
  const api = useApi(), [data, setData] = useState<Links | null>(null), [message, setMessage] = useState(''), [handed, setHanded] = useState<{ link: Link; got: Handed } | null>(null)
  const [form, setForm] = useState<{ ask: LinkAsk; id?: string; of?: string } | null>(null)
  const load = useCallback(async () => setData(await api.links()), [api])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const back = () => { setForm(null); if (at !== 'list') location.hash = linksHref(database.id) }
  // 從 AI 給的連結進來，打開就是那一件；還沒送出的直接能改。
  const wanted = data?.requests.find((r) => r.id === at && r.mine && r.state !== 'waiting')
  const editing = form ?? (at === 'new' && data ? { ask: emptyAsk(data.kinds[0]!) } : wanted && !wanted.extend ? { ask: askOf(wanted), id: wanted.id } : null)
  const done = async (said: string) => { setHanded(null); setMessage(said); await load() }

  const waiting = data?.requests.filter((r) => r.decide) ?? [], asked = data?.requests.filter((r) => !r.decide) ?? []
  const show = async (link: Link, got: Handed) => { setMessage(''); setHanded({ link, got }); await load(); scrollTo(0, 0); document.querySelector('.joined .todo-body')?.scrollTo(0, 0) }
  // 從連結直接來拿的：打開就看到，不用再找、再按一次。還沒複製就關掉的，再打開一次也拿得到。
  const took = useRef(''), key = data && at.startsWith('key-') ? at : ''
  const take = useAction(async () => {
    const link = data!.links.find((l) => keyAt(l.kind, l.id) === key)
    if (!link || !isAsk(link) || !link.mine) return setMessage('金鑰只給申請的人自己拿，這裡看不到。')
    if (link.state !== 'fresh') return setMessage(`「${link.system}」的金鑰已經拿過了。找不到的話，在它的「管理」換一把。`)
    await show(link, await api.linkToken(link.kind, link.id, false))
  }, () => {})
  useEffect(() => { if (key && took.current !== key) { took.current = key; take.run() } else if (!key && data) took.current = '' }, [key, data])
  const got = () => { if (handed && isAsk(handed.link)) void api.actLink(handed.link.kind, handed.link.id, 'got').then(load, () => {}) }
  return (
    <section className="todo joined" aria-label="系統對接">
      <header className="table-head">
        <div className="todo-line"><h1>系統對接</h1>{!editing && data && !handed && <button className="primary" onClick={() => { setMessage(''); setHanded(null); location.hash = linksHref(database.id, 'new') }}>申請對接</button>}</div>
        <Hint>讓其他系統查或寫「{database.name}」的資料。誰在用、用到什麼時候，都在這裡。</Hint>
      </header>
      <div className="todo-body">
        {(list.error || take.error) && <p className="error" role="alert">{list.error || take.error}</p>}
        {!data && !list.error && <p className="hint">讀取中…</p>}
        {message && <p className="notice" role="status">{message}</p>}
        {handed && <div className="joined-key"><Given link={handed.link} got={handed.got} tables={tables} onCopied={got} /><button onClick={() => { got(); setHanded(null); back() }}>我存好了</button></div>}
        {data && editing ? <AskForm key={editing.id ?? editing.of ?? 'new'} start={editing} data={data} tables={tables} onClose={back} onDone={async (key) => { await done(key === null ? '已經送出，核可後會出現在「要處理的」。' : key ? '' : '改好了，金鑰不變。'); setForm(null); location.hash = linksHref(database.id, key || 'list') }} />
          : data && <>
            {waiting.length > 0 && <section><h2>等你核可</h2>{waiting.map((r) => <RequestCard key={r.id} request={r} onDone={done} />)}</section>}
            {asked.length > 0 && <section><h2>{asked.every((r) => r.mine) ? '我的申請' : '還在等的申請'}</h2>{asked.map((r) => <RequestCard key={r.id} request={r} onDone={done} onEdit={() => { setMessage(''); setForm({ ask: askOf(r), id: r.id }) }} />)}</section>}
            <section><h2>接好的{data.links.length > 0 && <span className="hint">{data.links.length} 個{data.all ? '' : '，只列和你有關的'}</span>}</h2>
              {data.links.length ? <ul className="joined-list">{data.links.map((l) => <Row key={`${l.kind} ${l.id}`} link={l} onDone={done} onGiven={(got) => show(l, got)} onChange={() => { if (!isAsk(l)) return; setMessage(''); setForm({ of: l.id, ask: { ...emptyAsk(l.kind), system: l.system, purpose: l.purpose, tables: l.tables, create: l.create, remove: l.remove, access: l.access } }) }} />)}</ul>
                : <p className="hint">{data.all ? '還沒有系統接進來。' : '你還沒有負責的對接。'}</p>}</section>
          </>}
      </div>
    </section>
  )
}

const askOf = ({ kind, system, purpose, days, tables, create, remove, access, shown }: LinkRequest): LinkAsk => ({ kind, system, purpose, days, tables, create, remove, access, ...(shown !== undefined && { shown }) })
const scopeText = (l: Pick<Link, 'kind' | 'tables' | 'unseen' | 'create' | 'remove' | 'access' | 'host'>) => (l.kind === 'account' ? (l.access === 'edit' ? '所有的表，可以修改' : '所有的表，只能看')
  : [l.kind === 'hook' && `「${l.tables[0]?.table ?? '看不到的表'}」有變動時通知 ${l.host}`, l.kind !== 'hook' && (l.tables.length > 3 ? `${l.tables.slice(0, 3).map((t) => t.table).join('、')}等 ${l.tables.length} 張表` : l.tables.map((t) => t.table).join('、')), l.kind !== 'hook' && l.unseen > 0 && `另外 ${l.unseen} 張你看不到的表`, l.create && '能建表', l.remove && '能刪除'].filter(Boolean).join('，'))

/** 最近拿了多少。資料庫帳號不經過 tabloom，要說記不到，不能讓人以為沒有在拿。 */
const tookText = (l: Link) => {
  if (l.kind === 'hook' || l.state === 'fresh') return ''
  if (!l.took) return '記不到它拿了什麼'
  const rows = l.took.reduce((n, t) => n + t.rows, 0)
  return l.took.length ? `${TOOK_DAYS}\u00a0天拿了 ${rows.toLocaleString('zh-TW')} 筆` : l.usedAt ? `${TOOK_DAYS}\u00a0天沒有拿資料的紀錄` : ''
}

/** 對方有沒有照名單。數字是它自己回報的，tabloom 只能核對對不對得上。 */
function Spot({ spot }: { spot: NonNullable<Link['spot']> }) {
  const names = (f: string[] = []) => (f.length ? f.map((n) => `「${n}」`).join('、') : '你看不到的欄位')
  const said = [...spot.found.map((f) => (f.why === 'outside' ? `「${f.table}」有 ${f.count!.toLocaleString('zh-TW')} 次給沒有權限的人看`
    : f.why === 'table' ? `還存著沒有開放的「${f.table}」` : `「${f.table}」還存著${f.why === 'sealed' ? '機密的' : '沒有開放的'}${names(f.fields)}`)),
    ...(spot.hiddenFound ? [`你看不到的表還有 ${spot.hiddenFound} 項`] : []),
    ...(spot.late ? [spot.day ? `${day(spot.day)} 之後沒有再回報給誰看` : '拿了名單，還沒有回報過給誰看'] : [])]
  return said.length > 0 && <div className="joined-review"><ul className="warn-text">{said.map((s) => <li key={s}>{s}</li>)}</ul><span>請對方改好；不改就先停用。</span></div>
}

function Given({ link, got, tables, onCopied }: { link: Link; got: Handed; tables: Table[]; onCopied: () => void }) {
  if (got.connection) return <Connection {...got.connection} onCopied={onCopied} />
  if (link.kind === 'read') return <Key name={link.system} token={got.token!} onCopied={onCopied} />
  return <Token onCopied={onCopied} name={link.system} text={writeSample({ name: link.system, tables: link.tables, create: link.create, remove: link.remove }, got.token!, tables, HOME)}>請現在複製。下面是可以直接執行的 Python，改掉內容就能用。金鑰不要放進公開的程式碼。</Token>
}

/** 一件申請：要誰同意、同意了沒。輪到自己的有核可與不核可。 */
function RequestCard({ request: r, onDone, onEdit }: { request: LinkRequest; onDone: (said: string) => Promise<void>; onEdit?: () => void }) {
  const api = useApi(), [refusing, setRefusing] = useState(false), [reply, setReply] = useState('')
  const act = useAction(async (what: 'approve' | 'refuse' | 'drop') => {
    if (what === 'drop') { await api.dropAsk(r.id); return onDone('') }
    if (what === 'refuse') { await api.refuseLink(r.id, reply); return onDone(`已經回覆 ${short(r.who)}。`) }
    const { made } = await api.approveLink(r.id)
    await onDone(made ? `「${r.system}」核可了，金鑰由 ${short(r.who)} 自己來拿。` : `你的部分同意了，還要等其他負責的人。`)
  }, () => {})
  const left = r.approvals.filter((a) => a.by === null)
  return (
    <form className="notice request" aria-label={`「${r.system}」的申請`} onSubmit={(e) => { e.preventDefault(); act.run(refusing ? 'refuse' : 'approve') }}>
      <p><strong>{r.system}</strong>{r.extend ? `　延長${lasts(r.days)}` : `　${WAYS[r.kind]}${r.of ? '（改範圍）' : ''}：${r.purpose}`}</p>
      {!r.extend && <><p className="hint">{scopeText(r)}，可以用{lasts(r.days)}</p>
        {r.decide && r.tables.length > 0 && <Details text="看是哪幾欄"><Scope tables={r.tables} /></Details>}</>}
      <p className="hint">{!r.mine && `${r.who} 在 ${when.format(new Date(r.at))} 申請。`}{r.state === 'draft' ? 'AI 準備好的，還沒有送出。' : r.state === 'refused' ? `沒有核可${r.reply ? `：${r.reply}` : '。'}` : r.decide ? (r.kind === 'account' ? `看得到所有的表，可能比 ${short(r.who)} 看得到的多。${r.access === 'edit' ? '修改不經過 tabloom，沒有紀錄。' : ''}` : '') : `等 ${[...new Set(left.map((a) => a.who.map(short).join('或')))].join('、') || '負責的人'} 核可。`}</p>
      {refusing && <label>告訴他原因（可以不寫）<input autoFocus maxLength={500} value={reply} placeholder="例如：先用現有的月報就好" onChange={(e) => setReply(e.target.value)} /></label>}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      <div className="actions">
        {r.decide ? <>{refusing ? <button type="button" onClick={() => setRefusing(false)}>返回</button> : <button type="button" disabled={act.busy} onClick={() => setRefusing(true)}>不核可</button>}
          <button className={refusing ? '' : 'todo-fix'} disabled={act.busy}>{refusing ? '不核可並回覆' : act.busy ? '處理中…' : '核可'}</button></>
          : r.mine && <><button type="button" className="link" disabled={act.busy} onClick={() => act.run('drop')}>{r.state === 'waiting' ? '收回' : '不用了'}</button>
            {!r.extend && onEdit && <button type="button" className="link" onClick={onEdit}>{r.state === 'draft' ? '看過再送出' : r.state === 'refused' ? '改過再送一次' : '修改'}</button>}</>}
      </div>
    </form>
  )
}

const Scope = ({ tables }: { tables: ProgramTable[] }) => <dl className="joined-scope">{tables.map((t) => <div key={t.table}><dt>{t.table}</dt><dd>{[...new Set([...t.match, ...t.fields])].join('、') || '只能查'}</dd></div>)}</dl>
function Details({ text, children }: { text: string; children: ReactNode }) {
  return <details><summary className="link">{text}</summary>{children}</details>
}

/** 一個接好的系統。平常只看狀況；要換、要停用時才打開。 */
function Row({ link: l, onDone, onGiven, onChange }: { link: Link; onDone: (said: string) => Promise<void>; onGiven: (got: Handed) => Promise<void>; onChange: () => void }) {
  const api = useApi(), [days, setDays] = useState(90), can = (a: Link['acts'][number]) => l.acts.includes(a), name = `「${l.system}」`
  const run = (job: (kind: AskKind) => Promise<unknown>, said: string) => async () => { if (isAsk(l)) await job(l.kind); await onDone(said) }
  const give = (keep: boolean) => async () => { if (isAsk(l)) await onGiven(await api.linkToken(l.kind, l.id, keep)) }
  const take = useAction(give(false), () => {})
  const urgent = l.state !== 'active' && l.state !== 'fresh'
  return (
    <li data-state={l.state}>
      <div className="joined-who"><strong>{l.system}</strong><span className="hint">{[WAYS[l.kind], scopeText(l)].join('：')}</span></div>
      <div className="joined-use"><span className={urgent ? 'warn-text' : undefined}>{LINK_STATES[l.state]}</span>
        <span className="hint">{[l.mine ? '你負責' : `${short(l.who)} 負責`, l.kind !== 'hook' && l.kind !== 'account' && (l.usedAt ? `上次 ${when.format(new Date(l.usedAt))}` : l.state !== 'fresh' && '還沒用過'), tookText(l), l.kind !== 'hook' && l.state !== 'fresh' && (l.expiresAt ? `${day(l.expiresAt)} 到期` : '沒有期限'), l.pending && '有變更在等核可'].filter(Boolean).join('　')}</span></div>
      {l.state === 'fresh' && can('token') ? <button className="todo-fix" disabled={take.busy} title={take.error || undefined} onClick={() => take.run()}>{take.error ? '失敗，再試一次' : l.kind === 'account' ? '拿帳號密碼' : '拿金鑰'}</button> : null}
      {l.unkept.length > 0 && <div className="joined-review"><span>{l.unkept.map((g) => `「${g.table}」`).join('、')}後來變成重要的表。{can('keep') ? '還要讓它用嗎？' : `等 ${[...new Set(l.unkept.flatMap((g) => g.who.map(short)))].join('或')} 決定要不要留著，先照常能用。`}</span>
        {can('keep') && <><RemoveButton label={`留著${name}`} text="留著" action={run((k) => api.actLink(k, l.id, 'keep'), `${name}留著，照常能用。`)} />{can('pause') && <RemoveButton label={`停掉${name}`} text="停用" confirm="對方會馬上連不進來，確定？" action={run((k) => api.actLink(k, l.id, 'pause'), `${name}停用了，隨時可以恢復。`)} />}</>}</div>}
      {l.spot && <Spot spot={l.spot} />}
      {(l.acts.length > 0 || !!l.took?.length) && <details className="joined-more"><summary aria-label={`${l.acts.length ? '管理' : '看'}${name}`}>{l.acts.length ? '管理' : '看'}</summary>
        {l.purpose && <p>{l.purpose}</p>}
        {l.tables.length > 0 && <Scope tables={l.tables} />}
        {!!l.took?.length && <table className="joined-took"><caption>{TOOK_DAYS} 天拿了什麼</caption><thead><tr><th scope="col">表</th><th scope="col">次數</th><th scope="col">筆數</th></tr></thead>
          <tbody>{l.took.map((t) => <tr key={t.table}><th scope="row">{t.table}</th><td>{t.times.toLocaleString('zh-TW')}</td><td>{t.rows ? t.rows.toLocaleString('zh-TW') : '只拿合計或連過去'}</td></tr>)}</tbody></table>}
        {l.spot?.day && <table className="joined-took"><caption>{day(l.spot.day)} 給誰看（對方回報）</caption><thead><tr><th scope="col">表</th><th scope="col">幾個人</th><th scope="col">筆數</th></tr></thead>
          <tbody>{l.spot.tables.map((t) => <tr key={t.name}><th scope="row">{t.name}</th><td>{t.people.toLocaleString('zh-TW')}</td><td>{t.rows.toLocaleString('zh-TW')}</td></tr>)}</tbody></table>}
        {l.oldUntil && <p className="hint">換過金鑰，舊的還能用到 {day(l.oldUntil)}。{can('cut') && <RemoveButton label={`停掉${name}舊的金鑰`} text="現在就停掉" confirm="還在用舊的會馬上斷線，確定？" action={run((k) => api.actLink(k, l.id, 'cut'), `${name}舊的金鑰停掉了。`)} />}</p>}
        <div className="todo-acts">
          {can('take') && <RemoveButton label={`接手${name}`} text="由我接手" confirm="對方不用改，之後由你負責，確定？" action={run((k) => api.actLink(k, l.id, 'take'), `${name}由你接手了。離開的人知道金鑰，建議換一把。`)} />}
          {can('resume') && <RemoveButton label={`恢復${name}`} text="恢復" action={run((k) => api.actLink(k, l.id, 'resume'), `${name}恢復了，對方不用改。`)} />}
          {can('extend') && <span className="joined-term"><select aria-label={`${name}再用多久`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}</select>
            <RemoveButton label={`延長${name}`} text="從今天起延長" action={async () => { if (isAsk(l)) { const { waiting } = await api.extendLink(l.kind, l.id, days); await onDone(waiting ? '已經送出，等負責的人核可。' : `${name}可以用到 ${day(new Date(Date.now() + days * 86_400_000).toISOString())}。`) } }} /></span>}
          {can('change') && <button className="link" onClick={onChange}>改範圍</button>}
          {can('token') && l.state !== 'fresh' && (l.kind === 'account'
            ? <RemoveButton label={`換${name}的密碼`} text="換密碼" confirm="舊密碼會馬上失效，確定？" action={give(false)} />
            : <><RemoveButton label={`換${name}的金鑰`} text="換金鑰" confirm={`舊的再用 ${OVERLAP} 天就失效，確定？`} action={give(true)} /><RemoveButton label={`${name}的金鑰外流了`} text="金鑰外流了" confirm="換一把，舊的馬上失效，確定？" action={give(false)} /></>)}
          {can('pause') && <RemoveButton label={`停用${name}`} text="停用" confirm="對方會馬上連不進來，確定？" action={run((k) => api.actLink(k, l.id, 'pause'), `${name}停用了，隨時可以恢復。`)} />}
          {can('remove') && <RemoveButton label={`刪除${name}`} text="刪除" confirm="刪了要重新申請，確定？" action={run((k) => api.removeLink(k, l.id), `已刪除${name}，它寫的資料都還在。`)} />}
        </div>
      </details>}
      {l.kind === 'hook' && <span className="hint">在那張表的「自動化」管理</span>}
    </li>
  )
}

/** 申請或改範圍。需要誰同意，選的時候就先說。 */
function AskForm({ start, data, tables, onClose, onDone }: { start: { ask: LinkAsk; id?: string; of?: string }; data: Links; tables: Table[]; onClose: () => void; /** 空的是改範圍、金鑰不變；null 是還要等人核可。 */ onDone: (key: string | null) => Promise<void> }) {
  const api = useApi(), [ask, setAsk] = useState(start.ask), set = (to: Partial<LinkAsk>) => setAsk({ ...ask, ...to })
  const changing = !!start.of || !!data.requests.find((r) => r.id === start.id)?.of
  const send = useAction(async () => { const { made } = await api.askLink({ ...ask, create: ask.create && data.canCreate }, start); await onDone(made && (changing ? '' : keyAt(ask.kind, made))) }, () => {})
  const open = tables.filter((t) => !t.archived && !t.sampled && !t.practice)
  const gates = ask.kind === 'account' ? [] : data.important.filter((g) => !g.mine && ask.tables.some((t) => t.table === g.table))
  const who = [...new Set([...(data.all || ask.kind === 'write' || (ask.kind === 'read' && data.measured) ? [] : [short(data.manager)]), ...gates.map((g) => g.who.map(short).join('或'))])].join('、')
  const ok = ask.system.trim() && ask.purpose.trim() && ((ask.kind === 'account' && ask.shown === false) || ask.tables.length > 0 || (ask.kind === 'write' && ask.create && data.canCreate))
  return (
    <form className="stack joined-form" onSubmit={(e) => { e.preventDefault(); send.run() }}>
      <h2>{changing ? `改「${start.ask.system}」的範圍` : '申請對接'}</h2>
      <label>哪個系統<input autoFocus required maxLength={100} placeholder="例如：每晚速度測試" value={ask.system} onChange={(e) => set({ system: e.target.value })} /></label>
      <label>要用來做什麼<textarea required rows={2} maxLength={500} placeholder="例如：每晚把測試結果寫進來，不用人工貼" value={ask.purpose} onChange={(e) => set({ purpose: e.target.value })} /></label>
      {!changing && <fieldset className="rule-kinds"><legend>怎麼接？</legend>
        {ASK_KINDS.filter((k) => data.kinds.includes(k)).map((k) => <label className="toggle" key={k}><input type="radio" name="way" checked={ask.kind === k} onChange={() => set({ kind: k, tables: [] })} /><span>{WAYS[k]}<span className="hint">{WAY_HINT[k]}</span></span></label>)}
        {data.kinds.length === 1 && <Hint>從平台打開時，金鑰送不到這裡，所以現在只能申請資料庫帳號。</Hint>}</fieldset>}
      {ask.kind === 'read' && <ReadTables important={data.important.filter((g) => !g.mine).map((g) => g.table)} tables={open} value={ask.tables} onChange={(t) => set({ tables: t })} />}
      {ask.kind === 'write' && <>
        <WriteTables tables={open} value={ask.tables} onChange={(t) => set({ tables: t })} important={data.important.filter((g) => !g.mine).map((g) => g.table)} />
        <label className="toggle"><input type="checkbox" checked={ask.create && data.canCreate} disabled={!data.canCreate} onChange={(e) => set({ create: e.target.checked })} />可以建立新表</label>
        <label className="toggle"><input type="checkbox" checked={ask.remove} onChange={(e) => set({ remove: e.target.checked })} />可以刪除資料</label></>}
      {ask.kind === 'account' && <label>可以做什麼<select value={ask.access} onChange={(e) => set({ access: e.target.value as LinkAsk['access'] })}><option value="view">只能看</option><option value="edit">可以看和修改，沒有修改紀錄</option></select></label>}
      {ask.kind === 'account' && <fieldset className="rule-kinds"><legend>拿到的資料會給誰看？</legend>
        <label className="toggle"><input type="radio" name="shown" checked={ask.shown === false} onChange={() => set({ shown: false })} /><span>只有我自己用</span></label>
        <label className="toggle"><input type="radio" name="shown" checked={ask.shown === true} onChange={() => set({ shown: true })} /><span>會給別人看，例如放進報表</span></label>
        {ask.shown && <p className="error" role="alert">這種帳號看得到每一筆，不能再給別人看。{data.kinds.includes('read') ? <button type="button" className="link" onClick={() => set({ kind: 'read', tables: [], shown: undefined })}>改用「查詢資料」，只選用得到的</button> : '從平台打開時還沒有別的接法，請先不要接。'}</p>}</fieldset>}
      <label>可以用多久<select value={ask.days} onChange={(e) => set({ days: Number(e.target.value) })}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}</select></label>
      <Hint className="notice" role="status">{who ? `送出後等 ${who} 核可，再由你來拿金鑰。` : '不必等人，送出後馬上看到金鑰。'}</Hint>
      {send.error && <p className="error" role="alert">{send.error}</p>}
      <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={send.busy || !ok}>{send.busy ? '送出中…' : '送出'}</button></div>
    </form>
  )
}

/** 查詢只要選表與欄位；看不到的本來就不會列出來。 */
function ReadTables({ tables, value, onChange, important }: { important: string[]; tables: Table[]; value: ProgramTable[]; onChange: (value: ProgramTable[]) => void }) {
  const fieldsOf = (t: Table) => t.fields.filter((f) => !f.primaryKey && !isBorrowed(f)).map((f) => f.name)
  return (
    <fieldset className="audience programs-tables"><legend>要查哪些表？</legend>
      {tables.map((t) => {
        const picked = value.find((v) => v.table === t.name), all = fieldsOf(t)
        return <div key={t.name}>
          <label className="toggle"><input type="checkbox" disabled={!!t.draft} checked={!!picked} onChange={(e) => onChange(e.target.checked ? [...value, { table: t.name, match: [], fields: all }] : value.filter((v) => v.table !== t.name))} />
            <span className="ellipsis">{t.name}{important.includes(t.name) && <small className="side-stage">重要，要先核可</small>}{t.draft && <small className="side-stage">草稿，變成正式才能開放</small>}</span></label>
          {picked && <div className="within"><div className="chips" role="group" aria-label={`「${t.name}」看得到的欄位`}>{all.map((f) => <label className="toggle" key={f}><input type="checkbox" checked={picked.fields.includes(f)} onChange={(e) => onChange(value.map((v) => (v === picked ? { ...v, fields: e.target.checked ? all.filter((n) => n === f || v.fields.includes(n)) : v.fields.filter((n) => n !== f) } : v)))} />{f}</label>)}</div></div>}
        </div>
      })}
      <Hint>沒勾的看不到，之後新增的表也不會自動開放。</Hint>
    </fieldset>
  )
}
