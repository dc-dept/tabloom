import { useEffect, useState } from 'react'
import { MAX_FEEDBACK, STATES, type FeedbackState, type MyFeedback } from '../../shared/feedback.ts'
import { account } from './api.ts'
import { useAction } from './dialogs.tsx'
import { imageIn } from './pictures.tsx'
import { bake, SentShots, ShotsInput, useShots } from './Shots.tsx'
import { Dialog, Hint } from './ui.tsx'
import { currentScreen } from './usage.ts'

export const StateMark = ({ state }: { state: FeedbackState }) => <span className="feedback-state" data-state={state}>{STATES[state]}</span>
export const dayOf = (at: string) => new Date(at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })

/** 任何人都能寫，管理員在「大家的意見」看到；附上 email 的，回覆會出現在「我提過的」。 */
export function FeedbackDialog({ mine, onSeen, onSent, onClose }: { mine: MyFeedback[]; onSeen: () => void; onSent: () => void; onClose: () => void }) {
  // 有新的回覆時先看回覆。
  const [reading, setReading] = useState(() => mine.some((f) => f.fresh))
  // 剛打開時還沒看過的，看的時候要一直標著。
  const [fresh] = useState(() => new Set(mine.filter((f) => f.fresh).map((f) => f.id)))
  const [text, setText] = useState('')
  const [named, setNamed] = useState(true)
  const [sent, setSent] = useState(false)
  const shots = useShots()
  // 對話框打開時還停在原本的畫面。
  const [screen] = useState(() => currentScreen() || 'grid')
  const { error, busy, run } = useAction(async () => { await account.sendFeedback(text, screen, named, await Promise.all(shots.shots.map(bake))); setSent(true); onSent() }, () => {})
  useEffect(() => { if (reading && fresh.size) account.sawReplies().then(onSeen, () => {}) }, [reading])
  if (sent) {
    return (
      <Dialog title="收到了，謝謝" onClose={onClose}>
        <p>{named ? '改或不改，管理員都會回覆你。回覆會出現在首頁和「給意見」。' : '負責 tabloom 的管理員會看到你的意見。'}</p>
        <div className="actions"><button className="primary" autoFocus onClick={onClose}>關閉</button></div>
      </Dialog>
    )
  }
  return (
    <Dialog wide title="給意見" onClose={onClose}>
      {mine.length > 0 && (
        <div className="segments">
          <button type="button" aria-pressed={!reading} onClick={() => setReading(false)}>寫新的</button>
          <button type="button" aria-pressed={reading} onClick={() => setReading(true)}>我提過的（{mine.length}）</button>
        </div>
      )}
      {reading ? (
        <ul className="feedback-list">{mine.map((f) => (
          <li key={f.id} data-fresh={fresh.has(f.id) || undefined}>
            <p className="feedback-head"><StateMark state={f.state} /><small className="hint">{dayOf(f.at)}</small>{fresh.has(f.id) && <small className="feedback-new">新回覆</small>}</p>
            <p>{f.text}</p>
            <SentShots id={f.id} count={f.shots} />
            {f.reply && <blockquote>{f.reply}</blockquote>}
          </li>
        ))}</ul>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); run() }}
          onPaste={(e) => { const image = imageIn(e.clipboardData); if (image && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void shots.add([image]) } }}>
          <label>哪裡不好用，或希望多什麼？
            <textarea autoFocus rows={4} maxLength={MAX_FEEDBACK} value={text} placeholder="例如：我想把到期的設備印成一張清單，現在要一筆一筆抄" onChange={(e) => setText(e.target.value)} /></label>
          <ShotsInput {...shots} />
          <label className="toggle"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} />附上我的 email，讓我看得到回覆</label>
          {!named && <Hint>不會記下是誰寫的，所以也沒辦法回覆你。</Hint>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !text.trim()}>{busy ? '送出中…' : '送出'}</button></div>
        </form>
      )}
    </Dialog>
  )
}
