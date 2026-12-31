import { useEffect, useRef, useState } from 'react'
import { contextOf, MAX_WRITTEN, STATES, type FeedbackState, type Said, type Voices, type Wish } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { imageIn } from '../row/pictures.tsx'
import { bake, SentShots, ShotsInput, useShots } from './Shots.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { currentScreen, recentSteps } from './usage.ts'

export const StateMark = ({ state }: { state: FeedbackState }) => <span className="feedback-state" data-state={state}>{STATES[state]}</span>
export const dayOf = (at: string) => new Date(at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })

/** 任何人都能寫，管理員在「大家的意見」看到；附上 email 的，回覆會出現在「我提過的」。
 *  平台上有專門收需求的服務（pool）時，先放到那裡當草稿，本人打開看過、送出才算數。 */
export function FeedbackDialog({ mine, pool, version, onSeen, onSent, onClose }: Pick<Voices, 'mine' | 'pool' | 'version'> & { onSeen: () => void; onSent: () => void; onClose: () => void }) {
  // 有新的回覆時先看回覆。
  const [reading, setReading] = useState(() => mine.some((f) => f.fresh))
  // 剛打開時還沒看過的，看的時候要一直標著。
  const [fresh] = useState(() => new Set(mine.filter((f) => f.fresh).map((f) => f.id)))
  const [text, setText] = useState('')
  const [named, setNamed] = useState(true)
  const [sent, setSent] = useState<Said | null>(null)
  const shots = useShots()
  // 對話框打開時還停在原本的畫面。
  const [screen] = useState(() => currentScreen() || 'grid')
  const [steps] = useState(() => recentSteps(screen))
  const [placed, setPlaced] = useState(true)
  // 那邊會記下是誰，截圖也可能有資料，所以這兩種留在 tabloom。
  const toPool = pool !== null && named && !shots.shots.length
  const { error, busy, run } = useAction(async () => {
    setSent(await account.sendFeedback({ text, screen, named, shots: await Promise.all(shots.shots.map(bake)), ...(placed && { steps }), pool: toPool }))
    onSent()
  }, () => {})
  // 上面多了「我提過的」時，視窗會先停在那排按鈕。
  const writing = useRef<HTMLTextAreaElement>(null)
  useEffect(() => writing.current?.focus(), [])
  useEffect(() => { if (reading && fresh.size) account.sawReplies().then(onSeen, () => {}) }, [reading])
  if (sent?.pool) {
    return (
      <Dialog title="還差一步" onClose={onClose}>
        <p>你的意見已經放到「{pool}」，還沒有送出。{sent.pool.link ? '打開看過，在那裡按送出才算數。' : `請從平台打開「${pool}」，看過再送出。`}</p>
        <Hint>放太久沒有送出，會自動消失。</Hint>
        <div className="actions"><button type="button" onClick={onClose}>關閉</button>{sent.pool.link && <button type="button" className="primary" autoFocus onClick={() => { window.open(sent.pool!.link!, '_blank', 'noopener'); onClose() }}>打開看過再送出</button>}</div>
      </Dialog>
    )
  }
  if (sent) {
    return (
      <Dialog title="收到了，謝謝" onClose={onClose}>
        {sent.missed && <p className="notice">「{pool}」現在收不到，這一則先交給 tabloom 的管理員。</p>}
        <p>{named ? '改或不改，管理員都會回覆你。回覆會出現在首頁和「給意見」。' : '負責 tabloom 的管理員會看到你的意見。'}</p>
        <div className="actions"><button className="primary" autoFocus onClick={onClose}>關閉</button></div>
      </Dialog>
    )
  }
  return (
    <Dialog wide title="給意見" onClose={onClose}>
      {(mine.length > 0 || pool) && (
        <div className="segments">
          <button type="button" aria-pressed={!reading} onClick={() => setReading(false)}>寫新的</button>
          <button type="button" aria-pressed={reading} onClick={() => setReading(true)}>我提過的{mine.length > 0 && `（${mine.length}）`}</button>
        </div>
      )}
      {reading ? <>
        {pool && <Wishes pool={pool} />}
        <ul className="feedback-list">{mine.map((f) => (
          <li key={f.id} data-fresh={fresh.has(f.id) || undefined}>
            <p className="feedback-head"><StateMark state={f.state} /><small className="hint">{dayOf(f.at)}</small>{fresh.has(f.id) && <small className="feedback-new">新回覆</small>}</p>
            <p>{f.text}</p>
            <SentShots id={f.id} count={f.shots} />
            {f.reply && <blockquote>{f.reply}</blockquote>}
          </li>
        ))}</ul>
      </> : (
        <form onSubmit={(e) => { e.preventDefault(); run() }}
          onPaste={(e) => { const image = imageIn(e.clipboardData); if (image && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void shots.add([image]) } }}>
          <label>哪裡不好用，或希望多什麼？
            <textarea ref={writing} rows={4} maxLength={MAX_WRITTEN} value={text} placeholder="例如：我想把到期的設備印成一張清單，現在要一筆一筆抄" onChange={(e) => setText(e.target.value)} /></label>
          <ShotsInput {...shots} />
          <label className="toggle"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} />附上我的 email，讓我看得到回覆</label>
          {!named && <Hint>不會記下是誰寫的，所以也沒辦法回覆你。</Hint>}
          <label className="toggle"><input type="checkbox" checked={placed} onChange={(e) => setPlaced(e.target.checked)} />附上我剛才在做什麼</label>
          {placed && <p className="hint feedback-context">{contextOf(screen, steps, version)}</p>}
          {pool && <Hint>{toPool ? `會先放到「${pool}」，你打開看過、按送出才算數。` : `這一則會交給 tabloom 的管理員，不會放到「${pool}」。`}</Hint>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !text.trim()}>{busy ? '送出中…' : toPool ? '下一步' : '送出'}</button></div>
        </form>
      )}
    </Dialog>
  )
}

/** 在收需求的服務裡，自己送出過的與現在的進度。 */
function Wishes({ pool }: { pool: string }) {
  const [found, setFound] = useState<{ items: Wish[]; link: string | null } | null>(null)
  const [failed, setFailed] = useState('')
  useEffect(() => { account.wishes().then(setFound, (e: Error) => setFailed(e.message)) }, [])
  return (
    <section className="feedback-pool" aria-label={`${pool}的進度`}>
      <p className="feedback-head"><strong>在「{pool}」</strong>{found?.link && <a href={found.link} target="_blank" rel="noreferrer">打開看全部</a>}</p>
      {failed ? <p className="hint">{failed}</p> : !found ? <p className="hint">正在查進度…</p> : !found.items.length ? <p className="hint">還沒有送出過。</p> : (
        <ul className="feedback-list">{found.items.map((w, i) => (
          <li key={i}><p className="feedback-head"><span className="feedback-state" data-state={w.waiting ? 'planned' : undefined}>{w.waiting ? '等你回覆' : w.progress}</span><small className="hint">{w.on}</small></p><p>{w.title}</p></li>
        ))}</ul>
      )}
    </section>
  )
}
