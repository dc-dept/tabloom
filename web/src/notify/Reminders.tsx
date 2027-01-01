import { useEffect, useMemo, useRef, useState } from 'react'
import { isStale } from '../care/CheckDialog.tsx'
import { canKeep, type AskedOf, type DatabaseContents, type KeyChange, type Mention, type Reminder, type Report, type Notice, type WatchNews, type Quiet } from '../../../shared/types.ts'
import { planText, type PlanNotice } from '../../../shared/table/impact.ts'
import { whyText } from '../../../shared/table/tidied.ts'
import { waitingText } from '../ai/ai.ts'
import { CHANGED, type DatabaseApi } from '../api.ts'
import { shortName } from './Comments.tsx'
import { useFresh } from './fresh.ts'
import { WATCHED, watchText } from './Watches.tsx'

/** 打開首頁或「要處理的」時發出：那裡讀到的是最新的，左邊的數字也要一起重新算。 */
export const DUTIES = 'tabloom:duties'
const PLAN = 'plan '
/** 要這個人做的一件事，按了就去做。 */
export interface Duty { key: string; text: string; count: number; title?: string; /** 誰改的。 */ by?: string; /** 是哪一個檢視的提醒。 */ view?: string; open: () => void; /** 整段都要看得到，不能只留兩行。 */ whole?: true; /** 自動通知：看過就好，不必做什麼。 */ seen?: { id: string; saw: (ids: string[]) => void }; /** 以後這張表都不用通知我。 */ mute?: () => void }

/** AI 送來的、請他確認的和他設定的提醒；資料改了就重新計算。 */
export function useDuties(api: DatabaseApi | null, contents: DatabaseContents | null, waiting: KeyChange[], quiet: Quiet[], /** 剛交給自己負責的表：接手時一起確認，不再另外列。 */ handed: { table: string }[], onReview: (c: KeyChange) => void, onOpen: (r: { table: string; view?: string }) => void, /** 打開某一筆。 */ onRow: (table: string, row: string) => void, /** 訂閱的有變動，看改了什麼。 */ onWatched: (n: WatchNews) => void): Duty[] {
  const tables = useMemo(() => contents?.tables ?? [], [contents])
  const [list, setList] = useState<Reminder[]>([])
  const [asked, setAsked] = useState<AskedOf[]>([])
  const [mentions, setMentions] = useState<Mention[]>([])
  const [notices, setNotices] = useState<Notice[]>([])
  const [watched, setWatched] = useState<WatchNews[]>([])
  const [plans, setPlans] = useState<PlanNotice[]>([])
  const [settled, setSettled] = useState<Report[]>([])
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
    addEventListener(DUTIES, soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon); removeEventListener('focus', soon); removeEventListener(DUTIES, soon) }
  }, [api, tables, wanted, asking])

  // 自動通知也一樣，隨時會來。
  useEffect(() => {
    setNotices([])
    setPlans([])
    if (!api) return
    let live = true
    const load = () => { if (!document.hidden) api.notices().then((r) => { if (live) { setNotices(r.notices); setPlans(r.plans) } }, () => {}) }
    load()
    const every = setInterval(load, 60_000)
    addEventListener(CHANGED, load)
    addEventListener('focus', load)
    return () => { live = false; clearInterval(every); removeEventListener(CHANGED, load); removeEventListener('focus', load) }
  }, [api])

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

  // 訂閱的也一樣；取消訂閱之後馬上重問，不留著舊的通知。
  useEffect(() => {
    setWatched([])
    if (!api) return
    let live = true
    const load = () => { if (!document.hidden) api.watched().then((r) => { if (live) setWatched(r) }, () => {}) }
    load()
    const every = setInterval(load, 60_000)
    addEventListener(WATCHED, load)
    addEventListener('focus', load)
    return () => { live = false; clearInterval(every); removeEventListener(WATCHED, load); removeEventListener('focus', load) }
  }, [api])

  // 自己說有錯的，維護的人處理了；打開那一筆就算看過。
  useEffect(() => {
    setSettled([])
    if (!api) return
    let live = true
    const load = () => { if (!document.hidden) api.reports().then((r) => { if (live) setSettled(r.filter((x) => x.mine && !x.keep && x.how && !x.seen)) }, () => {}) }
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

  const toCheck = tables.filter((t) => !t.draft && t.check?.mine && canKeep(t) && isStale(t) && !handed.some((h) => h.table === t.name))
  // 三種通知分開存，可以一起當作看過；編號前面加上「plan 」「watch 」，才不會混在一起。
  const watchKey = (n: WatchNews) => `watch ${n.id}`
  const saw = (keys: string[]) => {
    const told = notices.filter((n) => keys.includes(n.id)).map((n) => n.id), planned = plans.filter((p) => keys.includes(PLAN + p.id)).map((p) => p.id)
    const seen = watched.filter((n) => keys.includes(watchKey(n)))
    if (told.length || planned.length) {
      setNotices((now) => now.filter((n) => !told.includes(n.id)))
      setPlans((now) => now.filter((p) => !planned.includes(p.id)))
      void api?.sawNotices(told, planned).catch(() => {})
    }
    if (seen.length) {
      setWatched((now) => now.filter((n) => !keys.includes(watchKey(n))))
      void api?.sawWatched(seen.map(({ id, at }) => ({ id, at }))).catch(() => {})
    }
  }
  return [
    ...mentions.map((c) => ({ key: `mention ${c.id}`, text: `${shortName(c.by)} 在「${c.label}」的留言提到你`, count: 1, open: () => onRow(c.table, c.row) })),
    ...plans.map((p) => ({ key: PLAN + p.id, whole: true as const, text: `${planText(p)}${p.note ? `：${p.note}` : ''}`, count: 1, ...(p.by && { title: `${shortName(p.by)}通知，有問題可以找他` }), open: () => { saw([PLAN + p.id]); onOpen({ table: p.table }) }, seen: { id: PLAN + p.id, saw } })),
    ...settled.map((r) => ({ key: `report ${r.id}`, text: `你說「${r.label}」有錯，${r.how === 'applied' ? '已照你寫的改好' : r.how === 'kept' ? '維護的人看過，沒有改' : '維護的人處理好了'}`, count: 1, ...(r.reply && { title: r.reply }), open: () => onRow(r.table, r.row) })),
    ...notices.map((n) => ({ key: `notice ${n.id}`, text: `「${n.label}」${n.name ?? '有變動，請看一下'}`, count: 1, ...(n.by && { title: `${shortName(n.by)}修改了「${n.table}」` }), open: () => { saw([n.id]); onRow(n.table, n.row) }, seen: { id: n.id, saw } })),
    ...watched.filter((n) => tables.some((t) => t.name === n.table)).map((n) => ({ key: watchKey(n), ...watchText(n), count: 1, open: () => { saw([watchKey(n)]); onWatched(n) }, seen: { id: watchKey(n), saw }, ...(n.row === null && { mute: () => { setWatched((now) => now.filter((x) => x.id !== n.id)); void api?.unwatch(n.id).catch(() => {}).then(() => dispatchEvent(new Event(WATCHED))) } }) })),
    ...waiting.map((c) => ({ key: `ai ${c.id}`, text: waitingText(c), count: 1, open: () => onReview(c) })),
    ...tables.filter((t) => t.tidied).map((t) => ({ key: `tidied ${t.name}`, text: t.tidied!.state === 'done' ? `「${t.name}」改成一格存一筆了` : `「${t.name}」要不要整理？`, count: 1, title: t.tidied!.why ? whyText(t.tidied!.why) : '填的方式不變，可以改回來', open: () => onOpen({ table: t.name }) })),
    ...asked.map((a) => ({ key: `ask ${a.table}`, text: `請確認你在「${a.table}」的資料`, count: a.rows.length, open: () => onOpen({ table: a.table }) })),
    ...toCheck.map((t) => ({ key: `check ${t.name}`, text: `請確認「${t.name}」的內容`, count: 1, open: () => onOpen({ table: t.name }) })),
    ...quiet.map((q) => ({ key: `quiet ${q.table}`, text: `「${q.table}」很久沒更新，還對嗎？`, count: 1, title: `${q.days} 天沒有人改了`, open: () => onOpen({ table: q.table }) })),
    ...list.map((r) => ({ key: `view ${r.view}`, text: r.name, count: r.count, title: `「${r.table}」有 ${r.count} 筆`, view: r.view, open: () => onOpen(r) })),
  ]
}

/** 通知一次可能來很多則：先列三則，也能一次全部當作看過。 */
export function useFewer(duties: Duty[]) {
  const [all, setAll] = useState(false)
  const notices = duties.filter((d) => d.seen), more = notices.length - 3
  const shown = all || more <= 0 ? duties : duties.filter((d) => !d.seen || notices.indexOf(d) < 3)
  // 接在最後一則通知後面。
  const last = shown.findLast((d) => d.seen)
  const tools = (d: Duty) => d === last && notices.length > 1 && (
    <li className="notice-tools">{more > 0 && !all && <button className="link" onClick={() => setAll(true)}>再看 {more} 則</button>}<button className="link" onClick={() => last.seen!.saw(notices.map((n) => n.seen!.id))}>通知全部看過了</button></li>
  )
  return { shown, tools }
}
