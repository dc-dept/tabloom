import { touring } from '../learn/touring.ts'
import { Hint } from '../ui/ui.tsx'
import { useCallback, useContext, useEffect, useState } from 'react'
import type { Table, Week, WeekTable } from '../../../shared/types.ts'
import { useApi, type databaseApi } from '../api.ts'
import { DeliveryDialog } from '../notify/DeliveryDialog.tsx'
import { linkTo } from '../ui/place.ts'
import { textOf, viaText } from '../row/RowHistory.tsx'
import { MyEmail } from '../view/marks.ts'

/** 每張表先列這麼多項修改，其他的按一下才展開。 */
const FEW = 5
const day = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
const short = (email: string) => email.split('@')[0]
export const count = ({ added, changed, removed }: WeekTable) => [added && `新增 ${added.toLocaleString()} 筆`, changed && `修改 ${changed.toLocaleString()} 筆`, removed && `刪除 ${removed.toLocaleString()} 筆`].filter(Boolean).join('、')
/** 所有表格合起來的筆數。 */
const total = (tables: WeekTable[]) => count(tables.reduce((a, t) => ({ ...a, added: a.added + t.added, changed: a.changed + t.changed, removed: a.removed + t.removed })))

type Api = ReturnType<typeof databaseApi>

/** 每週第一次打開時，不用問就先整理好上週的；有變化才提醒，看過就不再出現。 */
export function useWeek(api: Api | null, db: string | undefined) {
  const [week, setWeek] = useState<string | null>(null)
  useEffect(() => {
    setWeek(null)
    if (!api) return
    let live = true, looked = ''
    const look = () => {
      const today = new Date().toDateString()
      if (looked === today) return
      looked = today
      // 整理不出來時不打斷手上的事，打開「要處理的」會再試一次。
      api.week(0, true).then((w) => { if (live) setWeek(w.tables.length ? `${day(w.from)} 到 ${day(w.to)}：${total(w.tables) || '改了很多'}` : null) }, () => { looked = '' })
    }
    look()
    // 放著過了週末，回來就看得到。
    addEventListener('focus', look)
    return () => { live = false; removeEventListener('focus', look) }
  }, [api, db])
  return { week, sawWeek: useCallback(() => setWeek(null), []) }
}

/** 上週每張表改了什麼，每一項都連回原本那一筆。只整理事實，不下判斷；可能改錯的在「可能有錯的」。 */
export function Weekly({ db, owner, tables, onSeen }: { db: string; /** 只有管理者能設定自動送出。 */ owner: boolean; tables: Table[]; onSeen: () => void }) {
  const api = useApi()
  const [ago, setAgo] = useState(0)
  const [week, setWeek] = useState<Week | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false), [said, setSaid] = useState('')
  useEffect(() => {
    let live = true
    setError('')
    api.week(ago).then((w) => {
      if (!live) return
      setWeek(w)
      if (ago || w.seen) return
      // 這週第一次來才自己打開。
      if (w.tables.length) setOpen(true)
      if (!touring.now) api.sawWeek().then(onSeen, () => {})
    }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [api, ago, onSeen])
  if (error) return <p className="notice warn" role="status">上週的變化這次沒有整理出來：{error}</p>
  if (!week) return null
  const list = week.tables.flatMap((w) => { const table = tables.find((t) => t.name === w.table); return table ? [{ table, w }] : [] })
  return (
    <section className="weekly" aria-label="每週整理">
      <h2>{ago ? `${ago + 1} 週前` : '上週'}的變化 <span className="hint">{day(week.from)} 到 {day(week.to)}{list.length > 0 ? `，${total(list.map((x) => x.w)) || '改了很多'}` : '，沒有變'}</span>
        <span className="weekly-go">{list.length > 0 && <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '看改了什麼'}</button>}
          <button onClick={() => { setAgo(ago + 1); setOpen(true) }} disabled={ago >= 51}>前一週</button>{ago > 0 && <button onClick={() => setAgo(ago - 1)}>後一週</button>}
          {owner && <button onClick={() => { setSaid(''); setSending(true) }}>定時送出</button>}</span></h2>
      {said && <p className="notice" role="status">{said}</p>}
      {sending && <DeliveryDialog owner what="weekly" name="每週整理" onClose={() => setSending(false)} onDone={setSaid} />}
      {open && list.map(({ table, w }) => <WeekCard key={`${week.from} ${table.name}`} db={db} table={table} week={w} />)}
      {open && list.length > 0 && <Hint>同一格改了好幾次時，只列一週開始和結束時的內容。直接寫進資料庫的修改沒有紀錄，不在這裡。</Hint>}
    </section>
  )
}

export function WeekCard({ db, table, week }: { db: string; table: Table; week: WeekTable }) {
  const [all, setAll] = useState(false)
  const me = useContext(MyEmail), who = (email: string) => (email === me ? '你' : short(email))
  if (week.tooMany) return <div className="todo-card"><h4>{table.name} <span className="hint">改得太多，沒有整理。請打開這張表，看「最近改了什麼」。</span></h4></div>
  const listed = new Set(week.edits.map((e) => e.row)).size
  return (
    <div className="todo-card">
      <h4>{table.name} <span className="hint">{count(week)}{week.people.length > 0 && `，${week.people.slice(0, 3).map(who).join('、')}${week.people.length > 3 ? ` 等 ${week.people.length} 人` : ''}`}</span></h4>
      {week.added > 0 && <p className="weekly-new"><span className="hint">新增</span> {week.names.map((n) => <a key={n.row} href={linkTo(db, table.name, n.row)}>{n.name || '未命名'}</a>)}{week.added > week.names.length && <span className="hint">等 {week.added.toLocaleString()} 筆</span>}</p>}
      {week.fields.length > 1 && <p className="weekly-new"><span className="hint">改了哪些欄位</span> {week.fields.slice(0, 6).map((f) => <span key={f.field}>{f.field} {f.rows.toLocaleString()} 筆</span>)}{week.fields.length > 6 && <span className="hint">等 {week.fields.length} 欄</span>}</p>}
      {week.edits.length > 0 && <ul className="todo-news">{week.edits.slice(0, all ? undefined : FEW).map((e) => {
        const f = table.fields.find((x) => x.name === e.field)
        return f && <li key={`${e.row} ${e.field}`}><a href={linkTo(db, table.name, e.row, e.field)}>{e.name || '未命名'}</a>的「{e.field}」<del>{textOf(f, e.before, e)}</del> → {textOf(f, e.after, e)} <span className="hint">{who(e.by)}{e.via && ` ${viaText(e.via)}`}</span></li>
      })}</ul>}
      {week.edits.length > FEW && <button className="link" onClick={() => setAll(!all)}>{all ? '收起' : `再看其他 ${week.edits.length - FEW} 項`}</button>}
      {all && week.changed > listed && <Hint>只列出最近改的 {listed} 筆，其他的請打開這張表看「最近改了什麼」。</Hint>}
    </div>
  )
}
