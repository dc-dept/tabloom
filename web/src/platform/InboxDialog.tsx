import { useEffect, useRef, useState } from 'react'
import { answersIn, askedIn, briefOf, KINDS, MAX_REPLY, MAX_TODO, placeOf, STATES, type Verdict, type Feedback, type FeedbackKind, type FeedbackState, type FeedbackTodo, type Inbox } from '../../../shared/platform/feedback.ts'
import { Token } from '../ai/AccountsDialog.tsx'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { dayOf, StateMark } from './FeedbackDialog.tsx'
import { HOME, hosted } from './hosted.ts'
import { SentShots } from './Shots.tsx'
import { SortNow, SortSetting, TodoList } from './Todos.tsx'
import { ACCEPT, base64, preparePicture } from '../row/pictures.tsx'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'

const TABS: Record<FeedbackState, string> = { new: '還沒回覆', planned: '會改', done: '改好了', declined: '不改' }
const ANSWERS: Verdict[] = ['declined', 'planned', 'done']

/** 管理員看每一則意見、決定改不改並回覆。勾好幾則可以一起回覆，講同一件事的人都會收到。 */
export function InboxDialog({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const [tab, setTab] = useState<FeedbackState>('new')
  const [picked, setPicked] = useState<string[]>([])
  const [reply, setReply] = useState('')
  const [page, setPage] = useState<'list' | 'brief' | 'paste' | 'outside' | 'sorter'>('list')
  const [failed, setFailed] = useState(''), [done, setDone] = useState('')
  const load = () => account.inbox().then(setInbox, (e: Error) => setFailed(e.message))
  useEffect(() => { void load() }, [])
  const finish = async (count: number) => { setPicked([]); setReply(''); setAfter(null); setTitle(''); setPage('list'); setDone(`已回覆 ${count} 則。`); await load(); onChanged() }
  const { error, busy, run } = useAction(async (state: Verdict) => { await account.answerFeedback(picked, state, reply, state === 'done' && after ? await base64(after) : undefined, named.length ? title : ''); await finish(picked.length) }, () => {})
  const [title, setTitle] = useState('')
  const [after, setAfter] = useState<Blob | null>(null), file = useRef<HTMLInputElement>(null)
  const sort = useAction(async (kind: FeedbackKind | null) => { await account.sortFeedback(picked, kind); await load() }, () => {})
  const attach = useAction(async (picture: File) => setAfter((await preparePicture(picture)).data), () => {})
  const items = inbox?.items ?? [], shown = items.filter((f) => f.state === tab), chosen = shown.filter((f) => picked.includes(f.id))
  // 已經在待辦裡的有標題了；沒有同意公開的不用寫。
  const named = chosen.filter((f) => !f.todo && f.open)
  // 還沒決定的待辦一張一張列；決定過的列在上面，一次選好底下的每一則。
  const all = inbox?.todos ?? [], todos = all.filter((t) => shown.some((f) => f.todo === t.id)), listed = tab === 'new' ? shown.filter((f) => !f.todo) : shown
  const back = () => { setPage('list'); void load() }

  if (page === 'brief') return <Brief items={chosen.length ? chosen : shown} todos={all} onBack={back} onClose={onClose} />
  if (page === 'paste') return <PasteAnswers items={items} onDone={finish} onBack={back} onClose={onClose} />
  if (page === 'outside') return <Outside inbox={inbox!} reload={load} onBack={back} onClose={onClose} />
  if (page === 'sorter') return <SortSetting sorter={inbox!.sorter} reload={async () => { await load(); onChanged() }} onBack={back} onClose={onClose} />
  return (
    <Dialog wide title="大家的意見" onClose={onClose}>
      <div className="segments">{(Object.keys(TABS) as FeedbackState[]).map((s) => { const n = items.filter((f) => f.state === s).length
        return <button type="button" key={s} aria-pressed={tab === s} onClick={() => { setTab(s); setPicked([]); setDone('') }}>{TABS[s]}{n > 0 && ` ${n}`}</button> })}</div>
      {done && <p className="notice" role="status">{done}</p>}
      {failed && <p className="error" role="alert">{failed}</p>}
      {inbox && !shown.length && <Hint>{tab === 'new' ? '都回覆了。每個人都能從左下角自己的名字選「給意見」。' : '還沒有。'}</Hint>}
      {tab === 'new' && todos.length > 0 && <TodoList todos={todos} items={items} onDecided={finish} reload={async () => { await load(); onChanged() }} />}
      {tab === 'new' && inbox?.sorter && <SortNow sorter={inbox.sorter} />}
      {tab !== 'new' && todos.length > 0 && <div className="fb-picks">{todos.map((t) => { const ids = askedIn(items, t.id).filter((f) => f.state === tab).map((f) => f.id), on = ids.length > 0 && ids.every((id) => picked.includes(id))
        return ids.length > 0 && <button type="button" key={t.id} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((id) => !ids.includes(id)) : [...new Set([...picked, ...ids])])}>{t.title}<span className="hint">{ids.length} 則</span></button> })}</div>}
      <ul className="feedback-list">{listed.map((f) => (
        <li key={f.id}>
          <label className="toggle"><input type="checkbox" checked={picked.includes(f.id)} aria-label={`選這一則：${f.text.slice(0, 30)}`} onChange={(e) => setPicked(e.target.checked ? [...picked, f.id] : picked.filter((x) => x !== f.id))} />
            <small className="hint">#{f.id}・{dayOf(f.at)}・{placeOf(f)}・{f.email ?? f.reporter ?? '沒有留名'}</small>{f.kind && <span className="feedback-state">{KINDS[f.kind]}</span>}{f.solved !== null && <span className="feedback-state" data-state={f.solved ? 'done' : undefined}>{f.solved ? '他說解決了' : '他說還沒解決'}</span>}</label>
          {/* 點內容也算選，不必瞄準小方塊。 */}
          <p onClick={() => setPicked(picked.includes(f.id) ? picked.filter((x) => x !== f.id) : [...picked, f.id])}>{f.text}</p>
          <SentShots id={f.id} count={f.shots} after={f.after} />
          {f.reply && <blockquote>{f.reply}</blockquote>}
        </li>
      ))}</ul>
      {chosen.length > 0 && (
        <div className="feedback-answer">
          <div className="feedback-kind"><span>這是</span><div className="segments">{(Object.keys(KINDS) as FeedbackKind[]).map((k) => { const on = chosen.every((f) => f.kind === k)
            return <button type="button" key={k} aria-pressed={on} disabled={sort.busy} onClick={() => sort.run(on ? null : k)}>{KINDS[k]}</button> })}</div></div>
          <label>回覆這 {chosen.length} 則
            <textarea rows={2} maxLength={MAX_REPLY} value={reply} placeholder="例如：下個月會加上；或說明為什麼這次不改" onChange={(e) => setReply(e.target.value)} /></label>
          {named.length > 0 && <label>給大家看的標題（可以不寫）<input maxLength={MAX_TODO} value={title} placeholder="例如：手機上的字可以放大" onChange={(e) => setTitle(e.target.value)} /><span className="hint">寫了才會出現在「大家提的」。不要寫人名和資料內容。</span></label>}
          {chosen.some((f) => !f.email) && <Hint>沒有留 email 的人，不會在 tabloom 看到回覆。</Hint>}
          <div className="picture-tools"><button type="button" disabled={attach.busy} onClick={() => file.current!.click()}>{after ? '換一張改好的畫面' : '附上改好的畫面'}</button>
            {after ? <span className="hint">按「{STATES.done}」時會一起給他看。<button type="button" className="link" onClick={() => setAfter(null)}>不附</button></span> : <span className="hint">改好了才需要，他能前後對照。</span>}
            <input ref={file} className="picture-file" type="file" tabIndex={-1} accept={ACCEPT} aria-label="改好的畫面" onChange={(e) => { const f = e.target.files?.[0]; if (f) attach.run(f); e.target.value = '' }} /></div>
          {(error || sort.error || attach.error) && <p className="error" role="alert">{error || sort.error || attach.error}</p>}
          <div className="actions">{ANSWERS.filter((s) => s !== tab || reply.trim()).map((s) => <button type="button" key={s} disabled={busy || (s === 'declined' && !reply.trim())} title={s === 'declined' && !reply.trim() ? '先寫下為什麼不改' : undefined} onClick={() => run(s)}>回覆「{STATES[s]}」</button>)}</div>
        </div>
      )}
      <div className="actions feedback-more">
        {shown.length > 0 && <button type="button" onClick={() => setPage('brief')}>整理給開發{chosen.length > 0 && `（${chosen.length}）`}</button>}
        {items.length > 0 && <button type="button" onClick={() => setPage('paste')}>貼上開發的回覆</button>}
        {inbox && <button type="button" onClick={() => setPage('sorter')}>{inbox.sorter ? 'AI 整理的設定' : '讓 AI 整理'}</button>}
        {inbox && <button type="button" onClick={() => setPage('outside')}>從外面送進來</button>}
      </div>
    </Dialog>
  )
}

/** 要離開公司的文字，由管理員看過、改過才複製。 */
function Brief({ items, todos, onBack, onClose }: { items: Feedback[]; todos: FeedbackTodo[]; onBack: () => void; onClose: () => void }) {
  const [text, setText] = useState(() => briefOf(items, todos))
  const [copied, setCopied] = useState(false)
  return (
    <Dialog wide title={`把 ${items.length} 則整理給開發`} onClose={onClose}>
      <p className="notice warn"><strong>先看過一次：</strong>拿掉人名、公司名稱和資料內容。</p>
      <Hint>截圖和是誰提的都不會附上。</Hint>
      <textarea aria-label="要給開發的文字" rows={12} value={text} onChange={(e) => { setText(e.target.value); setCopied(false) }} />
      <div className="actions"><button type="button" onClick={onBack}>回到意見</button><button type="button" className="primary" onClick={() => setCopied(copyToClipboard(text))}>{copied ? '複製好了' : '看過了，複製'}</button></div>
    </Dialog>
  )
}

/** 開發判斷完寫回來的，一次回覆每一則；送出前看得到每個人會收到什麼。 */
function PasteAnswers({ items, onDone, onBack, onClose }: { items: Feedback[]; onDone: (count: number) => Promise<void>; onBack: () => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const found = answersIn(text).flatMap((a) => { const item = items.find((f) => f.id === a.id); return item ? [{ ...a, item }] : [] })
  const { error, busy, run } = useAction(async () => { for (const a of found) await account.answerFeedback([a.id], a.state, a.reply); await onDone(found.length) }, () => {})
  return (
    <Dialog wide title="貼上開發的回覆" onClose={onClose}>
      <textarea autoFocus aria-label="開發的回覆" rows={5} value={text} placeholder={'#12 會改：下個月會加上\n#13 這次不改：會讓名單多一個步驟'} onChange={(e) => setText(e.target.value)} />
      {text.trim() && !found.length && <p className="error">讀不到。每一則寫一行，像「#12 會改：下個月會加上」。</p>}
      <ul className="feedback-list">{found.map((a) => <li key={a.id}><p className="feedback-head"><StateMark state={a.state} /><small className="hint">#{a.id}・{a.item.text.slice(0, 60)}</small></p><blockquote>{a.reply}</blockquote></li>)}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="button" onClick={onBack}>回到意見</button><button type="button" className="primary" disabled={busy || !found.length} onClick={() => run()}>{found.length ? `回覆這 ${found.length} 則` : '回覆'}</button></div>
    </Dialog>
  )
}

/** 給同事的連結，以及讓其他系統直接送進來的金鑰。 */
function Outside({ inbox, reload, onBack, onClose }: { inbox: Inbox; reload: () => Promise<void>; onBack: () => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ name: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const link = `${HOME}#feedback`
  const add = useAction(async () => { setMade({ name: name.trim(), token: await account.addFeedbackKey(name) }); setName(''); await reload() }, () => {})
  const drop = useAction(async (id: string) => { await account.dropFeedbackKey(id); setMade(null); await reload() }, () => {})
  return (
    <Dialog wide title="從外面送進來" onClose={onClose}>
      <h3>給同事的連結</h3>
      <div className="feedback-link"><input readOnly aria-label="給意見的連結" value={link} onFocus={(e) => e.target.select()} /><button type="button" onClick={() => setCopied(copyToClipboard(link))}>{copied ? '複製好了' : '複製'}</button></div>
      <Hint>放在群組或公司網站，登入後直接打開「給意見」。</Hint>
      <h3>讓其他系統直接送</h3>
      {hosted ? <Hint>平台上的程式不用金鑰，帶著使用者的身分呼叫 /api/v1/feedback 就好。</Hint> : <>
        <form className="feedback-link" onSubmit={(e) => { e.preventDefault(); add.run() }}><input aria-label="哪個系統" maxLength={200} placeholder="哪個系統，例如：客服網站" value={name} onChange={(e) => setName(e.target.value)} /><button disabled={add.busy || !name.trim()}>建立金鑰</button></form>
        <Hint>金鑰只能送意見，以及查那幾則的回覆，看不到任何資料。</Hint>
        {made && <Token key={made.token} name={made.name} text={usage(made)}>請現在複製，交給管理那個系統的人。</Token>}
        <ul className="people">{inbox.keys.map((k) => <li key={k.id}><span className="ellipsis">{k.name}</span><span className="hint">{k.usedAt ? `上次使用 ${dayOf(k.usedAt)}` : '還沒用過'}</span><button type="button" className="link" aria-label={`停用「${k.name}」的金鑰`} disabled={drop.busy} onClick={() => drop.run(k.id)}>停用</button></li>)}</ul>
      </>}
      {(add.error || drop.error) && <p className="error" role="alert">{add.error || drop.error}</p>}
      <div className="actions"><button type="button" onClick={onBack}>回到意見</button></div>
    </Dialog>
  )
}
const usage = ({ name, token }: { name: string; token: string }) => [
  `這是「${name}」把使用者意見送進 tabloom 用的金鑰，只能送意見和查回覆。請不要公開。`, `金鑰：${token}`,
  `送出：POST ${HOME}api/v1/feedback`, `標頭：Authorization: Bearer ${token}`, '內容（JSON）：{"text": "哪裡有問題", "from": "提的人，可以不寫", "shots": ["截圖的 base64，可以不寫，最多 3 張"]}',
  `查回覆：GET ${HOME}api/v1/feedback/回傳的 id`,
].join('\n')
