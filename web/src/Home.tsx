import { Fragment, useEffect, useState } from 'react'
import type { SavedQuestion, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { toApprove, useWaiting } from './Gate.tsx'
import { toFix, useReports } from './Reports.tsx'
import { useFewer, type Duty } from './Reminders.tsx'
import { Shelf } from './Shelf.tsx'
import { Tryouts } from './Templates.tsx'

/** 常用的表列幾張；其他的在左邊的清單。 */
const TABLES = 6

/** 一打開就看到的：要做的事、常用的表、常問的問題和看過的資料。都是照本人平常用的排，不用設定。 */
export function Home({ db, tables, opened, viewOf, duties, week, asking, onTable, onTodo, onPeople, onFind, onAsk, onTry }: {
  db: string; tables: Table[]; /** 打開過的表，剛看過的在前面。 */ opened: Table[]; /** 這張表上次停在哪個畫面。 */ viewOf: (t: Table) => string | undefined
  duties: Duty[]; /** 上週的整理，還沒看過才有。 */ week: string | null; /** 有幾個人申請使用；只有管理者看得到。 */ asking: number; onPeople: () => void
  onTable: (t: Table) => void; onTodo: () => void; onFind: (text: string) => void; onAsk: (q: SavedQuestion) => void; /** 不能建立表格的人沒有。 */ onTry?: (what?: string) => void
}) {
  const [text, setText] = useState('')
  const wrong = toFix(useReports()).length, waiting = useWaiting(), approving = toApprove(waiting.list), back = waiting.list.filter((p) => p.mine && p.state === 'refused' && !waiting.seen.includes(p.id)).length
  // 有人在等的排最前面。
  const waits = approving.length > 0 || asking > 0 || back > 0
  const { shown: todo, tools } = useFewer(duties.filter((d) => d.count > 0))
  const shown = [...opened, ...tables.filter((t) => !opened.includes(t))].slice(0, opened.length ? TABLES : TABLES * 2)
  return (
    <section className="find home" aria-label="首頁">
      <header className="table-head">
        <h1>首頁</h1>
        <form role="search" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onFind(text.trim()) }}>
          <input type="search" maxLength={200} aria-label="在每一張表裡找" placeholder="人名、編號或電話" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={!text.trim()}>找</button>
        </form>
      </header>
      <div className="find-body">
        {(duties.length > 0 || wrong > 0 || week || waits) && (
          <section aria-label="要你做的"><h2>要你做的</h2>
            {todo.length > 0 || wrong > 0 || week || waits ? (
              <ul className="shelf home-duties">
                {approving.length > 0 && <li><button onClick={onTodo}><strong>有 {approving.length.toLocaleString()} 件修改等你同意</strong><span className="hint">{[...new Set(approving.map((p) => `「${p.table}」`))].slice(0, 3).join('')}，同意後表上才會改</span></button></li>}
                {asking > 0 && <li><button onClick={onPeople}><strong>有 {asking.toLocaleString()} 個人申請使用</strong><span className="hint">你同意之後，他們才打得開</span></button></li>}
                {back > 0 && <li><button onClick={onTodo}><strong>你送出的有 {back.toLocaleString()} 件被退回</strong><span className="hint">看原因，改好再送一次</span></button></li>}
                {todo.map((d) => <Fragment key={d.key}><li><button onClick={d.open}><strong>{d.text}</strong>{d.title && <span className="hint">{d.title}</span>}</button></li>{tools(d)}</Fragment>)}
                {wrong > 0 && <li><button onClick={onTodo}><strong>同事說有資料要改</strong><span className="hint">有 {wrong} 筆</span></button></li>}
                {week && <li><button onClick={onTodo}><strong>上週整理好了</strong><span className="hint">{week}</span></button></li>}
              </ul>
            ) : <p className="hint">都做完了。提醒的內容到期時會出現在這裡。</p>}
          </section>
        )}
        <section aria-label={opened.length ? '常用的表' : '表格'}><h2>{opened.length ? '常用的表' : '表格'}{opened.length > 0 && <span className="hint">剛看過的在前面，打開會停在上次的畫面</span>}</h2>
          <div className="home-tables">{shown.map((t) => {
            const view = t.views.find((v) => v.id === viewOf(t))
            return <button key={t.name} onClick={() => onTable(t)}><strong className="ellipsis">{t.name}</strong><span className="hint ellipsis">{view?.name ?? t.note ?? '全部資料'}</span></button>
          })}</div>
        </section>
        <Questions tables={tables} onAsk={onAsk} />
        <Shelf db={db} tables={tables} />
        {onTry && <Tryouts onTry={onTry} />}
      </div>
    </section>
  )
}

/** 存起來的問題，按了就用現在的資料再答一次。 */
export function Questions({ tables, onAsk }: { tables: Table[]; onAsk: (q: SavedQuestion) => void }) {
  const api = useApi()
  const [all, setAll] = useState<SavedQuestion[]>([])
  const [error, setError] = useState('')
  useEffect(() => { let live = true; api.questions().then((q) => { if (live) setAll(q) }, () => {}); return () => { live = false } }, [api])
  const shown = all.filter((q) => tables.some((t) => t.name === q.table))
  if (!shown.length) return null
  return (
    <section aria-label="常問的問題"><h2>常問的問題</h2>
      <ul className="shelf">{shown.map((q) => (
        <li key={`${q.table} ${q.text}`}>
          <button className="home-question" onClick={() => onAsk(q)}><strong>{q.text}</strong><span className="hint">{q.table}</span></button>
          <button className="link" aria-label={`不再列出「${q.text}」`} onClick={() => { setError(''); api.keepQuestion(q, false).then(() => setAll((now) => now.filter((x) => x !== q)), (e: Error) => setError(e.message)) }}>拿掉</button>
        </li>
      ))}</ul>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** 在答案旁邊把這個問題存起來。 */
export function KeepQuestion({ question }: { question: SavedQuestion }) {
  const api = useApi()
  const { table, text } = question
  const [on, setOn] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setOn(null); setError('')
    api.questions().then((all) => { if (live) setOn(all.some((q) => q.table === table && q.text === text)) }, () => {})
    return () => { live = false }
  }, [api, table, text])
  if (on === null) return null
  const toggle = () => { setError(''); setOn(!on); api.keepQuestion(question, !on).catch((e: Error) => { setOn(on); setError(e.message) }) }
  return <><button className="link" aria-pressed={on} title="放在首頁，下次按一下就用最新的資料再答一次；只有你看得到" onClick={toggle}>{on ? '★ 已存成常問的' : '☆ 常問這題，存起來'}</button>{error && <span className="error" role="alert">{error}</span>}</>
}
