import { useCallback, useContext, useEffect, useState } from 'react'
import type { Pin, Table, Watch, WatchList, WatchMail, WatchNews } from '../../../shared/types.ts'
import { columnText } from '../../../shared/table/columns.ts'
import { useApi } from '../api.ts'
import { MyEmail } from '../view/marks.ts'
import { linkTo, tableHref } from '../ui/place.ts'
import { dayText } from '../row/Sign.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { count, WeekCard } from '../care/Weekly.tsx'

/** 訂閱變了，左側的通知與別處的按鈕要跟著重讀。 */
export const WATCHED = 'tabloom:watched'
const MAILS: Record<WatchMail, string> = { no: '放在「要處理的」', soon: '也寄信給我，一小時最多一封', day: '也寄信給我，每天早上一封' }

/** 左側與首頁的那一行：同一張表不管改了幾次，都只有一則。 */
export function watchText({ table, row, label, news, sign, columns = [] }: WatchNews) {
  const who = (people: string[]) => `${people.slice(0, 3).map((p) => p.split('@')[0]).join('、')}${people.length > 3 ? ` 等 ${people.length} 人` : ''}`
  const all = [columns.length && `改了 ${columns.length} 個欄位`, news.tooMany ? '改了很多' : count(news)].filter(Boolean).join('、')
  if (sign) return { text: `「${table}」貼了告示：${sign.text}`, title: `${sign.by ? `${sign.by.split('@')[0]} 貼的` : '貼了告示'}${all ? `；另外${all}` : ''}` }
  // 只改了一欄時直接說清楚，不必點開。
  if (columns.length === 1 && !news.tooMany && !count(news)) return { text: `${who(columns[0]!.by)} ${columnText(columns[0]!, table)}`, whole: true }
  const people = [...new Set([...columns.flatMap((c) => c.by), ...news.people])], by = people.length ? who(people) : undefined, title = by && `${by} 改了「${table}」`
  const text = row === null ? `「${table}」${all}`
    : news.removed ? `你在「${table}」訂閱的一筆刪除了`
    : news.added ? `「${label ?? table}」救回來了`
    : `「${label ?? table}」${news.fields.length ? `改了${news.fields.slice(0, 2).map((f) => `「${f.field}」`).join('')}${news.fields.length > 2 ? `等 ${news.fields.length} 欄` : ''}` : '有變動'}`
  return { text, ...(by && { title, by }) }
}

/** 按了通知之後，看改了什麼。 */
export function WatchedDialog({ db, table, item, onClose }: { db: string; table: Table; item: WatchNews; onClose: () => void }) {
  const { row, news, sign, columns = [] } = item, changed = news.tooMany || news.added || news.changed || news.removed, gone = row !== null && news.removed > 0
  return (
    <Dialog title={row === null ? changed || columns.length ? `「${table.name}」改了什麼` : `「${table.name}」貼了告示` : gone ? '訂閱的一筆刪除了' : `「${item.label ?? table.name}」改了什麼`} onClose={onClose}>
      {sign && <p className="table-sign"><strong>{sign.text}</strong><small>{dayText(sign.until)}之後自動拿掉</small></p>}
      {columns.length > 0 && <div className="todo-card"><h4>欄位</h4><ul className="todo-news">{columns.map((c) => <li key={`${c.how} ${c.name}`}>{c.by.map((p) => p.split('@')[0]).join('、')} {columnText(c)}</li>)}</ul></div>}
      {!changed && (sign || columns.length) ? null : gone ? <p>你在「{table.name}」訂閱的一筆已經刪除。救回來之後會繼續通知你。</p>
        : row !== null && news.added ? <p>刪除的這一筆已經救回來了，之後會繼續通知你。</p>
        // 按了裡面的連結就到那一筆，視窗不要擋著。
        : <div onClick={(e) => { if ((e.target as Element).closest('a')) onClose() }}><WeekCard db={db} table={table} week={news} /></div>}
      <div className="actions"><button onClick={onClose}>關閉</button><button className="primary" onClick={() => { onClose(); location.hash = row === null || gone ? tableHref(db, table.name) : new URL(linkTo(db, table.name, row)).hash }}>{row === null || gone ? '打開這張表' : '打開這一筆'}</button></div>
    </Dialog>
  )
}

function useWatches() {
  const api = useApi()
  const [list, setList] = useState<WatchList | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.watches().then(setList), [api])
  useEffect(() => {
    const again = () => { load().catch((e: Error) => setError(e.message)) }
    again()
    addEventListener(WATCHED, again)
    return () => removeEventListener(WATCHED, again)
  }, [load])
  const run = (what: Promise<unknown>) => {
    setBusy(true)
    setError('')
    return what.then(load).then(() => dispatchEvent(new Event(WATCHED)), (e: Error) => setError(e.message)).finally(() => setBusy(false))
  }
  return { api, list, error, busy, run }
}

/** 表名旁邊的「訂閱」；訂閱了就看得出來。 */
export function WatchTable({ table, onOpen }: { table: string; onOpen: () => void }) {
  const { list, error } = useWatches(), on = !!list?.watches.some((w) => w.table === table && w.row === null)
  // 還不知道有沒有訂閱時先不寫，免得訂閱過的人看到「訂閱」又變掉。
  if (!list && !error) return null
  return <button className="link" data-use="watch" title={on ? '別人改了這張表會通知你；按一下可以調整' : '別人改了這張表，就通知我'} onClick={onOpen}>{on ? '✓ 已訂閱' : '改了通知我'}</button>
}

/** 打開一筆時，讓人訂閱這一筆。 */
export function WatchButton({ table, row }: Pin) {
  const { api, list, error, busy, run } = useWatches()
  if (!list) return null
  const mine = list.watches.find((w) => w.table === table && w.row === row), whole = !mine && list.watches.some((w) => w.table === table && w.row === null)
  if (whole) return <span className="hint">整張表都訂閱了</span>
  return <>
    <button className="link" data-use="watch-row" disabled={busy} aria-pressed={!!mine} title="自己改的不會通知；只有你看得到有沒有訂閱" onClick={() => run(mine ? api.unwatch(mine.id) : api.watch(table, row))}>{mine ? '✓ 改了會通知我' : '這筆改了通知我'}</button>
    {error && <span className="error" role="alert">{error}</span>}
  </>
}

/** 訂閱這張表，以及管理訂閱過的每一項。 */
export function WatchDialog({ db, table, onClose }: { db: string; table: Table | null; onClose: () => void }) {
  const { api, list, error, busy, run } = useWatches()
  const me = useContext(MyEmail), [kept, setKept] = useState(false)
  const here = table && list?.watches.find((w) => w.table === table.name && w.row === null)
  const others = list?.watches.filter((w) => w !== here) ?? []
  const mail = (w: Watch) => list!.mail && (
    <select aria-label={`「${nameOf(w)}」要不要寄信`} value={w.mail} disabled={busy} onChange={(e) => run(api.watch(w.table, w.row, e.target.value as WatchMail))}>
      {Object.entries(MAILS).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
    </select>
  )
  // 收得到通知的方式直接列出來；放在下拉選單裡，很多人不知道可以寄信。
  const ways = (w: Watch) => list!.mail ? (
    <fieldset className="ways"><legend>怎麼告訴我</legend>
      {Object.entries(MAILS).map(([k, text]) => <label className="toggle" key={k}><input type="radio" name="mail" checked={w.mail === k} disabled={busy} onChange={() => run(api.watch(w.table, w.row, k as WatchMail)).then(() => setKept(true))} />{text}</label>)}
      <p className="kept" role="status">{kept && !busy && !error && <strong>✓ 已存好{w.mail === 'no' ? '' : `，會寄到 ${me}`}</strong>}</p>
    </fieldset>
  ) : <p>有人改了，會出現在「要處理的」。</p>
  const stop = (w: Watch) => <button className="link" disabled={busy} aria-label={`取消訂閱「${nameOf(w)}」`} onClick={() => run(api.unwatch(w.id))}>取消訂閱</button>
  return (
    <Dialog title={table ? `訂閱「${table.name}」` : '我的訂閱'} use={table ? 'watch' : undefined} onClose={onClose}>
      {!list && !error && <p className="hint">讀取中…</p>}
      {list && <>
        <Hint>別人改了資料或欄位，就在「要處理的」告訴你。一次改很多筆只算一則，自己改的不算，也只會提到你看得到的內容。算出來的、從別張表帶來的欄位，和直接寫進資料庫的修改不會通知。</Hint>
        {table && (here ? <div className="watch" data-here><strong>✓ 別人改了會通知你</strong>{stop(here)}{ways(here)}</div>
          : <p><button className="primary" disabled={busy} onClick={() => run(api.watch(table.name, null))}>別人改了就通知我</button></p>)}
        {!table && !others.length && <p>還沒有訂閱。打開一張表，按「更多 ⋯」選「別人改了通知我」；只關心某一筆時，打開它按「這筆改了通知我」。</p>}
        {others.length > 0 && <section aria-label="訂閱的">{table && <h3>你還訂閱了</h3>}
          <ul className="watches">{others.map((w) => (
            <li className="watch" key={w.id}>
              <span>{w.row !== null && w.label === null ? <span className="hint">「{w.table}」的一筆，已經刪除或現在看不到</span>
                : <a href={w.row === null ? tableHref(db, w.table) : linkTo(db, w.table, w.row)} onClick={onClose}>{nameOf(w)}</a>}{w.label !== null && <span className="hint">　{w.table}</span>}</span>
              <span className="inline">{mail(w)}{stop(w)}</span>
            </li>
          ))}</ul>
        </section>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

const nameOf = (w: Watch) => w.label ?? w.table
