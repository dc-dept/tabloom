import { useEffect, useMemo, useRef, useState } from 'react'
import { isStale } from './CheckDialog.tsx'
import { canKeep, type AskedOf, type DatabaseContents, type KeyChange, type Mention, type Reminder } from '../../shared/types.ts'
import { waitingText } from './ai.ts'
import { CHANGED, type DatabaseApi } from './api.ts'
import { shortName } from './Comments.tsx'
import { useFresh } from './fresh.ts'

/** 要這個人做的一件事，按了就去做。 */
export interface Duty { key: string; text: string; count: number; title?: string; /** 是哪一個檢視的提醒。 */ view?: string; open: () => void }

/** AI 送來的、請他確認的和他設定的提醒；資料改了就重新計算。 */
export function useDuties(api: DatabaseApi | null, contents: DatabaseContents | null, waiting: KeyChange[], onReview: (c: KeyChange) => void, onOpen: (r: { table: string; view?: string }) => void, /** 打開某一筆。 */ onRow: (table: string, row: string) => void): Duty[] {
  const tables = useMemo(() => contents?.tables ?? [], [contents])
  const [list, setList] = useState<Reminder[]>([])
  const [asked, setAsked] = useState<AskedOf[]>([])
  const [mentions, setMentions] = useState<Mention[]>([])
  const asking = tables.some((t) => t.ask)
  const wanted = tables.some((t) => t.views.some((v) => v.config.remind))
  useEffect(() => {
    if (!asking) setAsked([])
    if (!wanted) setList([])
    if (!api) return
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
  }, [api, tables, wanted, asking])

  // 同事隨時可能提到我；沒有的時候伺服器不必查資料，可以常問。
  useEffect(() => {
    setMentions([])
    if (!api) return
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
  useFresh(tables.filter((t) => t.ask || t.views.some((v) => v.config.remind)).map((t) => t.name), () => {
    clearTimeout(counting.current)
    counting.current = setTimeout(() => { counted.current = Date.now(); dispatchEvent(new Event(CHANGED)) }, Math.max(0, counted.current + 60_000 - Date.now()))
  }, {}, undefined, api)
  useEffect(() => () => clearTimeout(counting.current), [])

  const toCheck = tables.filter((t) => t.check?.mine && canKeep(t) && isStale(t))
  return [
    ...mentions.map((c) => ({ key: `mention ${c.id}`, text: `${shortName(c.by)} 在「${c.label}」的留言提到你`, count: 1, open: () => onRow(c.table, c.row) })),
    ...waiting.map((c) => ({ key: `ai ${c.id}`, text: waitingText(c), count: 1, open: () => onReview(c) })),
    ...asked.map((a) => ({ key: `ask ${a.table}`, text: `請確認你在「${a.table}」的資料`, count: a.rows.length, open: () => onOpen({ table: a.table }) })),
    ...toCheck.map((t) => ({ key: `check ${t.name}`, text: `請確認「${t.name}」的內容`, count: 1, open: () => onOpen({ table: t.name }) })),
    ...list.map((r) => ({ key: `view ${r.view}`, text: r.name, count: r.count, title: `「${r.table}」有 ${r.count} 筆`, view: r.view, open: () => onOpen(r) })),
  ]
}

/** 側欄的提醒。 */
export function Reminders({ duties, current }: { duties: Duty[]; current?: string }) {
  if (!duties.length) return null
  return (
    <section className="reminders" aria-label="提醒">
      <h2 className="hint">提醒</h2>
      <ul>
        {duties.map((d) => (
          <li key={d.key}>
            <button aria-current={d.view !== undefined && d.view === current ? 'page' : undefined} title={d.title} onClick={d.open}>
              <span className="two-lines">{d.text}</span><span className="badge" data-any={d.count > 0}>{d.count.toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
