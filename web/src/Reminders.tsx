import { useEffect, useRef, useState } from 'react'
import { isStale } from './CheckDialog.tsx'
import { canKeep, type AskedOf, type DatabaseContents, type KeyChange, type Mention, type Reminder } from '../../shared/types.ts'
import { waitingText } from './ai.ts'
import { CHANGED, useApi } from './api.ts'
import { shortName } from './Comments.tsx'
import { useFresh } from './fresh.ts'

/** 側欄的提醒；資料改了就重新計算。 */
export function Reminders({ contents, current, waiting, onOpen, onRow, onReview }: { /** 打開某一筆。 */ onRow: (table: string, row: string) => void; contents: DatabaseContents; /** 看 AI 送來的修改。 */ onReview: (c: KeyChange) => void; waiting: KeyChange[]; current?: string; onOpen: (r: { table: string; view?: string }) => void }) {
  const api = useApi()
  const [list, setList] = useState<Reminder[]>([])
  const [asked, setAsked] = useState<AskedOf[]>([])
  const [mentions, setMentions] = useState<Mention[]>([])
  const asking = contents.tables.some((t) => t.ask)
  const wanted = contents.tables.some((t) => t.views.some((v) => v.config.remind))
  useEffect(() => {
    if (!asking) setAsked([])
    if (!wanted) setList([])
    let live = true, timer: ReturnType<typeof setTimeout>
    // 算不出來時保留上一次的結果，不打斷手上的工作。
    const load = () => {
      if (asking) api.myAsks().then((r) => { if (live) setAsked(r.filter((a) => a.rows.length)) }, () => {})
      if (wanted) api.reminders().then((r) => { if (live) setList(r) }, () => {})
    }
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 300) }
    load()
    addEventListener(CHANGED, soon)
    // 放著過了一夜，回來看到的也要是今天的。
    addEventListener('focus', soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon); removeEventListener('focus', soon) }
  }, [api, contents, wanted, asking])

  // 同事隨時可能提到我；沒有的時候伺服器不必查資料，可以常問。
  useEffect(() => {
    let live = true
    const load = () => { if (!document.hidden) api.mentions().then((r) => { if (live) setMentions(r) }, () => {}) }
    load()
    const every = setInterval(load, 60_000)
    addEventListener(CHANGED, load)
    addEventListener('focus', load)
    return () => { live = false; clearInterval(every); removeEventListener(CHANGED, load); removeEventListener('focus', load) }
  }, [api])

  // 同事改的也要算進去。每個提醒都要數一次整張表，大家一直在改時最多一分鐘算一次。
  const counting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const counted = useRef(0)
  useFresh(contents.tables.filter((t) => t.ask || t.views.some((v) => v.config.remind)).map((t) => t.name), () => {
    clearTimeout(counting.current)
    counting.current = setTimeout(() => { counted.current = Date.now(); dispatchEvent(new Event(CHANGED)) }, Math.max(0, counted.current + 60_000 - Date.now()))
  })
  useEffect(() => () => clearTimeout(counting.current), [])

  const toCheck = contents.tables.filter((t) => t.check?.mine && canKeep(t) && isStale(t))
  if (!list.length && !toCheck.length && !asked.length && !waiting.length && !mentions.length) return null
  return (
    <section className="reminders" aria-label="提醒">
      <h2 className="hint">提醒</h2>
      <ul>
        {mentions.map((c) => (
          <li key={`mention ${c.id}`}><button onClick={() => onRow(c.table, c.row)}><span className="two-lines">{shortName(c.by)} 在「{c.label}」的留言提到你</span><span className="badge" data-any>1</span></button></li>
        ))}
        {waiting.map((c) => (
          <li key={c.id}><button onClick={() => onReview(c)}><span className="two-lines">{waitingText(c)}</span><span className="badge" data-any>1</span></button></li>
        ))}
        {asked.map((a) => (
          <li key={`${a.table} `}><button onClick={() => onOpen({ table: a.table })}><span className="two-lines">請確認你在「{a.table}」的資料</span><span className="badge" data-any>{a.rows.length}</span></button></li>
        ))}
        {toCheck.map((t) => (
          <li key={t.name}><button onClick={() => onOpen({ table: t.name })}><span className="two-lines">請確認「{t.name}」的內容</span><span className="badge" data-any>1</span></button></li>
        ))}
        {list.map((r) => (
          <li key={r.view}>
            <button aria-current={r.view === current ? 'page' : undefined} title={`「${r.table}」有 ${r.count} 筆`} onClick={() => onOpen(r)}>
              <span className="two-lines">{r.name}</span><span className="badge" data-any={r.count > 0}>{r.count.toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
