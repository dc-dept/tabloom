import { useEffect, useRef, useState } from 'react'
import { contextOf, MAX_MORE, MAX_SCREENS, MAX_WRITTEN, STATES, wishOf, writtenOf, type FeedbackState, type MyFeedback, type Said, type Voices, type Wish } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { imageIn } from '../row/pictures.tsx'
import { addPictures, back, bake, blank, change, circled, drop, go, reset, shoot, turnTo, useCollected, wishFor, type Item } from './collect.ts'
import { IdeaList } from './Ideas.tsx'
import { ScreenMarks, SentShots } from './Shots.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

export const StateMark = ({ state }: { state: FeedbackState }) => <span className="feedback-state" data-state={state}>{STATES[state]}</span>
export const dayOf = (at: string) => new Date(at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })

/** 任何人都能寫，管理員在「大家的意見」看到；附上 email 的，回覆會出現在「我提過的」。打開就截好後面的畫面，也能去別頁再截幾個，一起送。
 *  平台上有專門收需求的服務（pool）時，先放到那裡當草稿，本人打開看過、送出才算數。 */
export function FeedbackDialog({ mine, pool, version, site, admin, onSeen, onSent, onClose }: Omit<Voices, 'waiting'> & { admin: boolean; onSeen: () => void; onSent: () => void; onClose: () => void }) {
  // 有新的回覆時先看回覆。
  const [tab, setTab] = useState<'screen' | 'wish' | 'mine' | 'all'>(() => (mine.some((f) => f.fresh) ? 'mine' : 'screen')), reading = tab === 'mine'
  // 剛打開時還沒看過的，看的時候要一直標著。
  const [fresh] = useState(() => new Set(mine.filter((f) => f.fresh).map((f) => f.id)))
  const { items, at, busy: shooting, problem, wish: { goal, today } } = useCollected(), item = items[at]
  const [named, setNamed] = useState(true), [open, setOpen] = useState(true)
  const [sent, setSent] = useState<(Said & { count: number; wish?: boolean }) | null>(null)
  const [placed, setPlaced] = useState(true), [leaving, setLeaving] = useState(false)
  // 手機上不自動跳出鍵盤，先看得到圖。
  useEffect(() => { back(); if (!items.length) void shoot() }, [])
  // 那邊會記下是誰，截圖也可能有資料，所以這兩種留在 tabloom。
  const poolable = (i: Item) => pool !== null && named && !i.open
  const { error, busy, run } = useAction(async () => {
    let said: Said = {}
    const count = items.length
    // 一個畫面是一則，各自有回覆；中途失敗時，送好的先拿掉，再按一次才不會重複。
    for (const i of items) {
      const shot = await bake(i)
      const now = await account.sendFeedback({ text: writtenOf(circled(i), i.text), screen: i.screen, named, shots: shot ? [shot] : [], ...(placed && { steps: i.steps }), pool: poolable(i), open })
      said = { ...said, ...now }
      drop(i.key)
    }
    setSent({ ...said, count })
    onSent()
  }, () => {})
  // 許願的是還沒有的東西，沒有畫面可以圈，所以不附圖。
  const wish = useAction(async () => {
    const screen = item?.screen ?? 'grid'
    const said = await account.sendFeedback({ text: wishOf(goal, today), screen, named, shots: [], ...(placed && { steps: item?.steps ?? [] }), pool: pool !== null && named, wish: true, open })
    wishFor({ goal: '', today: '' })
    setSent({ ...said, count: 1, wish: true })
    onSent()
  }, () => {})
  const send = () => {
    const empty = items.findIndex(blank)
    if (empty >= 0) return turnTo(empty, `${items.length > 1 ? `畫面 ${empty + 1} ` : ''}還沒寫哪裡有問題。圈起來寫一句就好。`)
    run()
  }
  const unsaid = items.some((i) => !blank(i))
  // 許完願時，畫面那邊還有沒送的就回去接著寫。
  const close = () => { if (sent?.wish && unsaid) { setSent(null); setTab('screen'); return } reset(); onClose() }
  const ask = () => (unsaid || goal.trim() || today.trim() ? setLeaving(true) : close())
  const writing = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (!reading && !matchMedia('(max-width: 760px)').matches) writing.current?.focus() }, [item?.key, tab])
  useEffect(() => { if (reading && fresh.size) account.sawReplies().then(onSeen, () => {}) }, [reading])
  if (sent?.pool) {
    return (
      <Dialog own title="還差一步" onClose={close}>
        <p>你的{sent.wish ? '願望' : '意見'}已經放到「{pool}」，還沒有送出。{sent.pool.link ? '打開看過，在那裡按送出才算數。' : `請從平台打開「${pool}」，看過再送出。`}</p>
        <Hint>放太久沒有送出，會自動消失。</Hint>
        <div className="actions"><button type="button" onClick={close}>關閉</button>{sent.pool.link && <button type="button" className="primary" autoFocus onClick={() => { window.open(sent.pool!.link!, '_blank', 'noopener'); close() }}>打開看過再送出</button>}</div>
      </Dialog>
    )
  }
  if (sent) {
    return (
      <Dialog own title="收到了，謝謝" onClose={close}>
        {sent.missed && <p className="notice">「{pool}」現在收不到，這一則先交給 tabloom 的管理員。</p>}
        <p>{sent.count > 1 && `${sent.count} 個畫面各算一則。`}{named ? '改或不改，管理員都會回覆你。回覆會出現在首頁和「給意見」。' : '負責 tabloom 的管理員會看到你的意見。'}</p>
        <div className="actions"><button className="primary" autoFocus onClick={close}>關閉</button></div>
      </Dialog>
    )
  }
  const asks = <>
    <label className="toggle"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} />附上我的 email，讓我看得到回覆</label>
    {!named && <Hint>不會記下是誰寫的，所以也沒辦法回覆你。</Hint>}
    <label className="toggle"><input type="checkbox" checked={placed} onChange={(e) => setPlaced(e.target.checked)} />附上我剛才在做什麼</label>
    {placed && item && <p className="hint feedback-context">{contextOf(item.screen, item.steps, version, site)}</p>}
    {/* 放到收需求的服務時，公不公開在那邊選。 */}
    {!(pool && named && (tab === 'wish' || (item && !item.open))) && <><label className="toggle"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />整理好之後，讓大家看到</label>
      <Hint>只公開一句標題和進度{named && '，做出來時感謝你'}。原文和截圖只有{named && '你和'}管理員看得到。</Hint></>}
  </>
  const leave = <div className="actions" role="alert"><span>還沒送出，關掉就不見了。</span><button type="button" onClick={() => setLeaving(false)}>繼續寫</button><button type="button" onClick={close}>不要了</button></div>
  return (
    <Dialog own wide title="給意見" onClose={ask}>
      <div className="segments">
        <button type="button" aria-pressed={tab === 'screen'} onClick={() => setTab('screen')}>畫面有問題</button>
        <button type="button" aria-pressed={tab === 'wish'} onClick={() => setTab('wish')}>許願新功能</button>
        {(mine.length > 0 || pool) && <button type="button" aria-pressed={reading} onClick={() => setTab('mine')}>我提過的{mine.length > 0 && `（${mine.length}）`}</button>}
        <button type="button" aria-pressed={tab === 'all'} onClick={() => setTab('all')}>大家提的</button>
      </div>
      {tab === 'all' ? <IdeaList admin={admin} /> : reading ? <>
        {pool && <Wishes pool={pool} />}
        <ul className="feedback-list">{mine.map((f) => (
          <li key={f.id} data-fresh={fresh.has(f.id) || undefined}>
            <p className="feedback-head"><StateMark state={f.state} /><small className="hint">{dayOf(f.at)}{f.state === 'done' && f.fixedIn && `・在 ${f.fixedIn} 這一版`}</small>{fresh.has(f.id) && <small className="feedback-new">新回覆</small>}</p>
            <p>{f.text}</p>
            <SentShots id={f.id} count={f.shots} after={f.after} />
            {f.reply && <blockquote>{f.reply}</blockquote>}
            {f.state === 'done' && <Settle said={f} onDone={onSent} />}
            <Openly said={f} onDone={onSent} />
          </li>
        ))}</ul>
      </> : tab === 'wish' ? (
        <form className="feedback-form" onSubmit={(e) => { e.preventDefault(); wish.run() }}>
          <label>想完成什麼事？
            <textarea ref={writing} rows={3} maxLength={800} value={goal} placeholder="例如：每個月自動把到期的設備寄給負責的人" onChange={(e) => wishFor({ goal: e.target.value })} /></label>
          <label>現在怎麼做？（可以不寫）
            <textarea rows={2} maxLength={600} value={today} placeholder="例如：每個月用 Excel 篩一次，再一個一個寄信" onChange={(e) => wishFor({ today: e.target.value })} /></label>
          {asks}
          {pool && <Hint>{named ? `會先放到「${pool}」，你打開看過、按送出才算數。` : `這一則會交給 tabloom 的管理員，不會放到「${pool}」。`}</Hint>}
          {wish.error && <p className="error" role="alert">{wish.error}</p>}
          {leaving ? leave : <div className="actions"><button type="button" onClick={ask}>取消</button>
            <button className="primary" disabled={wish.busy || !goal.trim()}>{wish.busy ? '送出中…' : pool && named ? '下一步' : '送出願望'}</button></div>}
        </form>
      ) : (
        <form className="feedback-form" onSubmit={(e) => { e.preventDefault(); send() }}
          onPaste={(e) => { const image = imageIn(e.clipboardData); if (image && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void addPictures([image]) } }}>
          {items.length > 1 && <div className="feedback-screens">
            <div className="segments">{items.map((i, n) => <button type="button" key={i.key} aria-pressed={n === at} onClick={() => turnTo(n)}>畫面 {n + 1}</button>)}</div>
            <button type="button" className="link" onClick={() => drop(item!.key)}>不送這個畫面</button>
          </div>}
          {item ? <ScreenMarks key={item.key} item={item} waiting={shooting && at === items.length - 1} /> : <p className="hint" role="status">沒有要送的畫面。</p>}
          {item && <label>哪裡不好用，或希望變成怎樣？
            <textarea ref={writing} rows={3} maxLength={MAX_WRITTEN - circled(item).reduce((n, m) => n + m.note.length + 32, 0)} value={item.text} placeholder="例如：我想把到期的設備印成一張清單，現在要一筆一筆抄" onChange={(e) => change(item.key, { text: e.target.value })} /></label>}
          {asks}
          {pool && item && <Hint>{poolable(item) ? `會先放到「${pool}」，你打開看過、按送出才算數。` : `這一則會交給 tabloom 的管理員，不會放到「${pool}」。`}</Hint>}
          {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
          {leaving ? leave
            : <div className="actions">{items.length < MAX_SCREENS && <button type="button" className="link more-screens" disabled={busy || shooting} onClick={() => { go(); onClose() }}>去別頁再加一個畫面</button>}<button type="button" onClick={ask}>取消</button>
              <button className="primary" disabled={busy || shooting || !items.some((i) => !blank(i))}>{busy ? '送出中…' : items.length > 1 ? `送出 ${items.length} 個畫面` : item && poolable(item) ? '下一步' : '送出'}</button></div>}
        </form>
      )}
    </Dialog>
  )
}

/** 送出以後還能改變主意。 */
function Openly({ said, onDone }: { said: MyFeedback; onDone: () => void }) {
  const { error, busy, run } = useAction(async () => { await account.openFeedback(said.id, !said.open) }, onDone)
  return <p className="hint">{said.open ? '整理好之後，大家看得到標題' : '只有你和管理員看得到'} <button type="button" className="link" disabled={busy} onClick={() => run()}>{said.open ? '不要公開' : '讓大家看到'}</button>{error && <span className="error" role="alert">{error}</span>}</p>
}

/** 改好了，請提的人說解決了沒；還沒的會回到管理員那裡。 */
function Settle({ said, onDone }: { said: MyFeedback; onDone: () => void }) {
  const [still, setStill] = useState(false), [more, setMore] = useState('')
  const { error, busy, run } = useAction(async (solved: boolean) => { await account.settleFeedback(said.id, solved, solved ? '' : more) }, onDone)
  if (said.solved) return <p className="hint">你說解決了，謝謝。</p>
  return (
    <div className="feedback-settle">
      {still ? <><label>還差什麼？<input autoFocus maxLength={MAX_MORE} value={more} onChange={(e) => setMore(e.target.value)} /></label><button type="button" disabled={busy} onClick={() => run(false)}>送回去再看</button></>
        : <><button type="button" disabled={busy} onClick={() => run(true)}>解決了</button><button type="button" disabled={busy} onClick={() => setStill(true)}>還沒解決</button></>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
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
