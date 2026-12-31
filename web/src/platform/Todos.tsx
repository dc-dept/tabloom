import { useState } from 'react'
import { askedIn, KINDS, MAX_REPLY, MAX_TODO, SORT_NOW, SORT_WEEKLY, STATES, type Feedback, type FeedbackTodo, type Sorter, type Verdict } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'
import { dayOf } from './FeedbackDialog.tsx'
import { hosted } from './hosted.ts'
import { SentShots } from './Shots.tsx'

/** 等管理員決定的待辦：同一件事的意見合成一張，照建議的順序排。 */
export function TodoList({ todos, items, onDecided, reload }: { todos: FeedbackTodo[]; items: Feedback[]; onDecided: (count: number) => Promise<void>; reload: () => Promise<void> }) {
  const [deciding, setDeciding] = useState<{ id: string; as: Verdict } | null>(null)
  return <ol className="fb-cards">{todos.map((t, i) => <TodoCard key={t.id} todo={t} n={i + 1} items={items.filter((f) => f.todo === t.id)} asked={askedIn(items, t.id)} reload={reload} onDecided={onDecided}
    as={deciding?.id === t.id ? deciding.as : null} first={i === 0 && !deciding} onAs={(as) => setDeciding(as && { id: t.id, as })} />)}</ol>
}

function TodoCard({ todo, n, items, asked, as, first, onAs, onDecided, reload }: { todo: FeedbackTodo; n: number; items: Feedback[]; asked: Feedback[]; /** 按了哪一個，還沒送出。 */ as: Verdict | null; first: boolean; onAs: (as: Verdict | null) => void; onDecided: (count: number) => Promise<void>; reload: () => Promise<void> }) {
  const [reply, setReply] = useState(''), [open, setOpen] = useState(false), [title, setTitle] = useState<string | null>(null)
  const send = useAction(async () => { await account.answerFeedback(asked.map((f) => f.id), as!, reply); await onDecided(asked.length) }, () => {})
  const change = useAction(async (run: () => Promise<unknown>) => { await run(); setTitle(null); await reload() }, () => {})
  // 建議做的，擬好的是「會怎麼改」，不能拿來當不做的原因；反過來也一樣。
  const drafted = (state: Verdict) => (todo.state === 'new' ? (todo.advice === 'skip') === (state === 'declined') : todo.state === state) ? todo.reply : ''
  const pick = (state: Verdict) => { setReply(drafted(state)); onAs(state) }
  const decided = todo.state !== 'new', again = items.some((f) => f.solved === false)
  return (
    <li>
      <span className="fb-n">{n}</span>
      <div className="fb-what">
        <p className="fb-title"><strong>{todo.title}</strong><span className="feedback-state">{KINDS[todo.kind]}</span></p>
        <p className="hint">{asked.length} 則{todo.wants > 1 && `・${todo.wants} 人想要`}・{decided ? `${again ? '有人說還沒解決，' : ''}之前決定「${STATES[todo.state]}」` : `${todo.advice === 'skip' ? '建議不做：' : ''}${todo.why}`}</p>
        <div className="fb-links"><button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起原文' : '看原文'}</button>
          {/* 決定做不做之前，先看有多少人想要。 */}
          {todo.shown !== null && !decided && <button type="button" className="link" disabled={change.busy} onClick={() => change.run(() => account.showIdea(todo.id, !todo.shown))}>{todo.shown ? '大家看得到標題，收回' : '先給大家看標題'}</button>}</div>
      </div>
      {!as && <div className="fb-do"><button type="button" aria-label={`不做：${todo.title}`} onClick={() => pick('declined')}>不做</button><button type="button" className={first ? 'primary' : undefined} aria-label={`做：${todo.title}`} onClick={() => pick('planned')}>做</button></div>}
      {as && (
        <form className="fb-reply" onSubmit={(e) => { e.preventDefault(); send.run() }}>
          <label>{as === 'declined' ? '為什麼不做，提的人會看到' : '提的人會收到'}
            <textarea autoFocus rows={2} maxLength={MAX_REPLY} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
          {send.error && <p className="error" role="alert">{send.error}</p>}
          <div className="actions"><button type="button" onClick={() => onAs(null)}>先不決定</button><button className="primary" disabled={send.busy || !reply.trim()}>{as === 'declined' ? '不做' : '放進「會改」'}，回覆 {asked.length} 則</button></div>
        </form>
      )}
      {open && (
        <div className="fb-from">
          <ul className="feedback-list">{items.map((f) => (
            <li key={f.id}>
              <p className="feedback-head"><small className="hint">#{f.id}・{dayOf(f.at)}・{f.email ?? f.reporter ?? '沒有留名'}{f.state !== 'new' && `・${STATES[f.state]}`}</small>
                {f.state === 'new' && <button type="button" className="link" disabled={change.busy} onClick={() => change.run(() => account.takeApart([f.id]))}>不是同一件事</button>}</p>
              <p>{f.text}</p>
              <SentShots id={f.id} count={f.shots} after={f.after} />
            </li>
          ))}</ul>
          {title === null ? <button type="button" className="link" onClick={() => setTitle(todo.title)}>改標題</button>
            : <form className="feedback-link" onSubmit={(e) => { e.preventDefault(); change.run(() => account.renameTodo(todo.id, title)) }}><input autoFocus aria-label="待辦的標題" maxLength={MAX_TODO} value={title} onChange={(e) => setTitle(e.target.value)} /><button disabled={change.busy || !title.trim()}>存標題</button></form>}
          {change.error && <p className="error" role="alert">{change.error}</p>}
        </div>
      )}
    </li>
  )
}

/** 還沒整理的有幾則；滿一週時提醒。 */
export function SortNow({ sorter }: { sorter: Sorter }) {
  const [copied, setCopied] = useState(false)
  if (!sorter.unsorted) return null
  return <div className="fb-sort" data-due={sorter.due || undefined}><span><strong>還有 {sorter.unsorted} 則沒整理</strong><span className="hint">{sorter.sortedAt ? `上次 ${dayOf(sorter.sortedAt)}` : '還沒整理過'}</span></span>
    {sorter.mine ? <button type="button" onClick={() => setCopied(copyToClipboard(SORT_NOW))}>{copied ? '複製好了，貼給你的 AI' : '複製要對 AI 說的話'}</button> : <span className="hint">由 {sorter.who} 的 AI 整理</span>}</div>
}

/** 打開或關掉：由哪一位管理員的 AI 整理。 */
export function SortSetting({ sorter, reload, onBack, onClose }: { sorter: Sorter | null; reload: () => Promise<void>; onBack: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const set = useAction(async (on: boolean) => { await account.setSorter(on); await reload() }, () => {})
  return (
    <Dialog wide title="讓 AI 整理意見" onClose={onClose}>
      <p>同一件事合成一張待辦，排好順序。你只要決定做或不做。</p>
      <p className="notice warn"><strong>AI 會讀到意見的全文，</strong>裡面可能有公司的事。只用公司允許的 AI。</p>
      <Hint>看不到是誰提的，也看不到截圖。</Hint>
      {sorter?.mine && <>
        <h3>每週自動做</h3>
        <div className="feedback-link"><input readOnly aria-label="要對 AI 說的話" value={SORT_WEEKLY} onFocus={(e) => e.target.select()} /><button type="button" onClick={() => setCopied(copyToClipboard(SORT_WEEKLY))}>{copied ? '複製好了' : '複製'}</button></div>
        <Hint>貼給你的 AI。它不能排時間的話，滿一週首頁會提醒你。{!hosted && '還沒接上 AI 時，先到「讓我的 AI 幫忙」開一把金鑰。'}</Hint>
      </>}
      {sorter && !sorter.mine && <p>現在由 {sorter.who} 的 AI 整理。</p>}
      {set.error && <p className="error" role="alert">{set.error}</p>}
      <div className="actions"><button type="button" onClick={onBack}>回到意見</button>
        {sorter?.mine ? <button type="button" disabled={set.busy} onClick={() => set.run(false)}>不要讓 AI 讀了</button> : <button type="button" className="primary" disabled={set.busy} onClick={() => set.run(true)}>{sorter ? '改由我的 AI 整理' : '讓我的 AI 整理'}</button>}</div>
    </Dialog>
  )
}
