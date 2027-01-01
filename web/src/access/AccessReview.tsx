import { useCallback, useEffect, useState } from 'react'
import { eventText, IDLE_DAYS, REACH, reasonText, type AccessEvent, type AccessTodo, type Review, type ReviewPerson } from '../../../shared/account/org.ts'
import type { Database } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { leftoverText } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { untilText } from './Sharing.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

type Choice = 'keep' | 'remove' | 'follow'
const teams = (list: string[]) => list.map((n) => `「${n}」`).join('、')

function whyText(p: ReviewPerson) {
  switch (p.why) {
    case 'gone': return '帳號已經停用，現在進不來。'
    case 'moved': return `${p.left.length ? `離開了${teams(p.left)}` : '換了部門'}${p.now.length ? `，現在在${teams(p.now)}` : ''}。`
    case 'back': return '帳號停用過，剛恢復使用。'
    case 'idle': return `超過 ${IDLE_DAYS} 天沒有打開。`
    case 'old': return '半年沒有人確認過了。'
  }
}

/** 幾張表由負責人決定，管理者只要看剩下的。 */
const tablesText = ({ kept, asked, yours }: NonNullable<ReviewPerson['tables']>) => [asked > 0 && `${asked} 張表正在等負責人回答。`, kept > 0 && `${kept} 張負責人說要留。`, yours.length > 0 && `要你決定的是${yours.length > 3 ? `${teams(yours.slice(0, 3))}等 ${yours.length} 張` : teams(yours)}。`].filter(Boolean).join('')

/** 看起來不該還有的權限，由管理者一次確認；沒有選的先不動。 */
export function AccessReviewDialog({ database, onChanged, onClose }: { database: Database; onChanged: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<'review' | 'log'>('review')
  const [data, setData] = useState<Review | null>(null)
  const [picked, setPicked] = useState<Record<string, Choice | ''>>({})
  const [message, setMessage] = useState('')
  const load = useCallback(() => account.review(database.id).then((r) => { setData(r); setPicked(Object.fromEntries(r.people.filter((p) => p.why === 'gone').map((p) => [p.id, 'remove']))) }), [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const people = data?.people ?? [], groups = data?.teams ?? [], total = people.length + groups.length
  const of = (what: Choice) => people.filter((p) => picked[p.id] === what).map((p) => p.id), ofTeam = (what: Choice) => groups.filter((g) => picked[`g${g.id}`] === what).map((g) => g.id)
  const count = Object.values(picked).filter(Boolean).length
  const pick = (id: string, to: string) => setPicked({ ...picked, [id]: to as Choice | '' })
  const all = (to: 'keep' | 'remove') => setPicked(Object.fromEntries([...people.map((p) => [p.id, p.why === 'gone' ? 'remove' : to]), ...groups.map((g) => [`g${g.id}`, to])]))
  const save = useAction(async () => {
    const kept = of('keep').length + ofTeam('keep').length
    const left = await account.answerReview(database.id, { keep: of('keep'), remove: of('remove'), follow: of('follow'), keepTeams: ofTeam('keep'), stopTeams: ofTeam('remove') })
    setMessage(`${[kept && `留著 ${kept} 項`, count - kept && `改了 ${count - kept} 項`].filter(Boolean).join('，')}。${left.length ? leftoverText(left) : ''}`)
    onChanged()
    await load()
  }, () => {})
  return (
    <Dialog wide title={`「${database.name}」的權限檢查`} onClose={onClose}>
      <div className="way" role="group" aria-label="看什麼"><button type="button" aria-pressed={tab === 'review'} onClick={() => setTab('review')}>要確認的{total > 0 && `（${total}）`}</button><button type="button" aria-pressed={tab === 'log'} onClick={() => setTab('log')}>變動紀錄</button></div>
      {tab === 'log' ? <AccessLog db={database.id} /> : <>
        {message && <p className="notice" role="status">{message}</p>}
        {data && !total && <p>現在沒有要確認的權限。</p>}
        {data && !total && <Hint>有人調部門、離職，或很久沒用時，會列在這裡。跟著群組進來的人會自動調整，不用確認。</Hint>}
        {total > 0 && <>
          <Hint>這些是另外開給個人，或部門剛調整過的權限。沒有選的先不動，寫著日期的到那天會先停用。</Hint>
          {total > 1 && <p className="review-all"><button type="button" onClick={() => all('keep')}>全部留著</button><button type="button" onClick={() => all('remove')}>全部不再給</button></p>}
          <ul className="people review-list">
            {people.map((p) => (
              <li key={p.id}>
                <span className="what"><b>{p.email}</b>　{REACH[p.access]}<small className="hint">{whyText(p)}{p.until && `沒有確認的話，${untilText(p.until)}停用。`}{p.tables && tablesText(p.tables)}</small></span>
                <select aria-label={`${p.email} 的權限要怎麼處理`} value={picked[p.id] ?? ''} onChange={(e) => pick(p.id, e.target.value)}>
                  <option value="">還沒決定</option>
                  {p.why !== 'gone' && <option value="keep">留著</option>}
                  {p.follow && <option value="follow">改成跟著群組（{REACH[p.follow]}）</option>}
                  <option value="remove">不再給</option>
                </select>
              </li>
            ))}
            {groups.map((g) => (
              <li key={`g${g.id}`}>
                <span className="what"><b>群組「{g.name}」</b>　{REACH[g.access]}<small className="hint">{g.leftover ? `部門調整前就在用的 ${g.size} 人，先照舊。` : `部門剛調整過，現在有 ${g.size} 人。`}</small></span>
                <select aria-label={`群組「${g.name}」要怎麼處理`} value={picked[`g${g.id}`] ?? ''} onChange={(e) => pick(`g${g.id}`, e.target.value)}>
                  <option value="">還沒決定</option><option value="keep">留著</option><option value="remove">停止分享</option>
                </select>
              </li>
            ))}
          </ul>
        </>}
        {(save.error || list.error) && <p className="error" role="alert">{save.error || list.error}</p>}
      </>}
      <div className="actions"><button onClick={onClose}>關閉</button>{tab === 'review' && total > 0 && <button className="primary" disabled={!count || save.busy} onClick={() => save.run()}>{count ? `確認這 ${count} 項` : '先選要怎麼處理'}</button>}</div>
    </Dialog>
  )
}

const when = (at: string) => new Date(at).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** 每次權限變動：什麼時候、誰、為什麼。沒有寫資料庫時是全部的，只有系統管理員看得到。 */
export function AccessLog({ db }: { db?: string }) {
  const [person, setPerson] = useState('')
  const [asked, setAsked] = useState('')
  const [events, setEvents] = useState<AccessEvent[] | null>(null)
  const [more, setMore] = useState(false)
  const load = useAction(async (before?: string) => {
    const next = await account.accessEvents(db, asked, before)
    setEvents((now) => (before ? [...now ?? [], ...next] : next)); setMore(next.length === 100)
  }, () => {})
  useEffect(() => { load.run() }, [db, asked])
  return (
    <div className="access-log">
      <form className="inline" role="search" onSubmit={(e) => { e.preventDefault(); setAsked(person.trim()) }}>
        <input type="search" aria-label="找誰的紀錄" placeholder="找同事的 email" value={person} onChange={(e) => { setPerson(e.target.value); if (!e.target.value) setAsked('') }} /><button>找</button>
      </form>
      {events && !events.length && <p className="hint">{asked ? `沒有「${asked}」的紀錄。` : '還沒有變動。從這一版開始記錄。'}</p>}
      <ul>{events?.map((e) => <li key={e.id}><span>{eventText(e)}</span><small className="hint">{when(e.at)}　{reasonText(e)}</small></li>)}</ul>
      {more && <p><button type="button" disabled={load.busy} onClick={() => load.run(events!.at(-1)!.id)}>看更早的</button></p>}
      {load.error && <p className="error" role="alert">{load.error}</p>}
    </div>
  )
}

/** 一打開就問；一次只問一件，登入系統不對勁的先問。 */
export function AccessNotice({ version, onReview, onOrg }: { /** 處理過就重新問。 */ version: number; onReview: (db: string) => void; onOrg: () => void }) {
  const [todo, setTodo] = useState<AccessTodo | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => { account.accessTodo().then(setTodo, () => {}) }, [version])
  const [first, ...more] = todo?.reviews ?? []
  if (hidden || !todo || (!first && !todo.held && !todo.renamed)) return null
  const org = todo.held > 0 || todo.renamed > 0
  return (
    <p className="banner" role="status">
      <span>{todo.held > 0 ? `登入系統帶來的部門變動很大，${todo.held} 人的權限先照舊，等你確認。` : todo.renamed > 0 ? '有部門在登入系統好像改了名稱，請你確認。'
        : `「${first!.name}」有 ${first!.count} 項權限要你確認${first!.until ? `，${untilText(first!.until)}前沒有確認會停用` : ''}。${more.length ? `還有 ${more.length} 個資料庫。` : ''}`}</span>
      <button onClick={() => (org ? onOrg() : onReview(first!.id))}>打開來看</button>
      <button className="link" onClick={() => setHidden(true)}>之後再說</button>
    </p>
  )
}
