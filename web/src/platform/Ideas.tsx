import { useEffect, useState } from 'react'
import { KINDS, MAX_TODO, type Idea, type Ideas, type Thanked } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Hint } from '../ui/ui.tsx'
import { StateMark } from './FeedbackDialog.tsx'

/** 大家提的：同樣想要的按一下就好；做出來的感謝提的人。 */
export function IdeaList({ admin }: { admin: boolean }) {
  const [ideas, setIdeas] = useState<Ideas | null>(null), [failed, setFailed] = useState('')
  const load = () => account.ideas().then(setIdeas, (e: Error) => setFailed(e.message))
  useEffect(() => { void load() }, [])
  if (!ideas) return failed ? <p className="error" role="alert">{failed}</p> : <p className="hint">正在讀取…</p>
  return (
    <>
      {ideas.items.length ? <ul className="fb-ideas">{ideas.items.map((i) => <Row key={i.id} idea={i} admin={admin} reload={load} />)}</ul>
        : <Hint>還沒有。管理員看過、決定要不要做的，會出現在這裡。</Hint>}
      {ideas.ever.length > 0 && <Thanks {...ideas} />}
    </>
  )
}

function Row({ idea, admin, reload }: { idea: Idea; admin: boolean; reload: () => Promise<void> }) {
  const [title, setTitle] = useState<string | null>(null)
  const { error, busy, run } = useAction(async (what: () => Promise<unknown>) => { await what(); setTitle(null); await reload() }, () => {})
  // 自己提的本來就算一個；做好與不做的不用再按。
  const count = <><b>{idea.wants.toLocaleString()}</b>{idea.mine ? '你提過' : idea.wanted ? '我也想要 ✓' : idea.state === 'done' || idea.state === 'declined' ? '人想要' : '我也想要'}</>
  return (
    <li>
      <div>
        <strong>{idea.title}</strong>
        <p><span className="feedback-state">{KINDS[idea.kind]}</span><StateMark state={idea.state} />
          {idea.state === 'done' && (idea.fixedIn || idea.thanks.length > 0) && <span className="hint">{[idea.fixedIn, idea.thanks.length > 0 && `感謝${idea.thanks.slice(0, 3).join('、')}${idea.thanks.length > 3 ? ` 等 ${idea.thanks.length} 人` : ''}`].filter(Boolean).join('，')}</span>}</p>
        {admin && (title === null ? <p><button type="button" className="link" onClick={() => setTitle(idea.title)}>改標題</button><button type="button" className="link" disabled={busy} onClick={() => run(() => account.showIdea(idea.id, false))}>收回</button></p>
          : <form className="feedback-link" onSubmit={(e) => { e.preventDefault(); run(() => account.renameTodo(idea.id, title)) }}><input autoFocus aria-label="給大家看的標題" maxLength={MAX_TODO} value={title} onChange={(e) => setTitle(e.target.value)} /><button disabled={busy || !title.trim()}>存標題</button></form>)}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {idea.mine || idea.state === 'done' || idea.state === 'declined' ? <span className="want">{count}</span>
        : <button type="button" className="want" aria-pressed={idea.wanted} disabled={busy} onClick={() => run(() => account.wantIdea(idea.id, !idea.wanted))}>{count}</button>}
    </li>
  )
}

/** 做出來的才算，只是提了不算。 */
function Thanks({ quarter, ever }: Ideas) {
  const [all, setAll] = useState(quarter.length === 0), list: Thanked[] = all ? ever : quarter, most = Math.max(1, ...list.map((t) => t.count))
  return (
    <section className="thanks" aria-label="謝謝這些人">
      <h3>謝謝這些人</h3>
      <Hint>提的意見做出來了才算。</Hint>
      <div className="segments"><button type="button" aria-pressed={!all} onClick={() => setAll(false)}>這一季</button><button type="button" aria-pressed={all} onClick={() => setAll(true)}>全部</button></div>
      {list.length ? <ol className="thanked">{list.map((t, i) => <li key={i}><b>{t.place}</b><span className="ellipsis">{t.name}</span><span className="hint">{t.count.toLocaleString()} 件上線</span><i style={{ width: `${(t.count / most) * 100}%` }} /></li>)}</ol> : <p className="hint">這一季還沒有。</p>}
    </section>
  )
}
