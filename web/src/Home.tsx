import { useEffect, useState, type ReactNode } from 'react'
import type { SavedQuestion, Table } from '../../shared/types.ts'
import { FestiveArt } from './learn/Festive.tsx'
import { toApprove, useWaiting } from './access/Gate.tsx'
import { toFix, useReports, useWorkCount } from './care/Reports.tsx'
import { useReady } from './table/Made.tsx'
import { useMissing } from './care/Missing.tsx'
import { DUTIES, type Duty } from './notify/Reminders.tsx'
import { HomeMission } from './care/Mission.tsx'
import { HomeReaders } from './care/Readers.tsx'
import { Shelf } from './row/Shelf.tsx'
import { SproutCard } from './learn/Sprout.tsx'
import { Tryouts } from './learn/Templates.tsx'
import { Today, todayText, useToday } from './care/Today.tsx'
import { clock, useApi } from './api.ts'
import { viewLink } from './ui/place.ts'
import { usePhone } from './ui/phone.ts'
import { BarIcon, barIconOf } from './ui/ui.tsx'

const day = new Intl.DateTimeFormat('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' })
/** 常用的表列幾張；其他的在左邊的清單。 */
const TABLES = 6
/** 先列幾件；其他的在「要處理的」。 */
const FIRST = 3

/** 一打開就看到的：要做的事、常用的表、常問的問題和看過的資料。都是照本人平常用的排，不用設定。 */
export function Home({ until, adder, archived, db, tables, opened, viewOf, duties, week, asking, replies, onReplies, voices, sorted, onVoices, onTable, onTodo, onPeople, onFind, onAsk, onTry, onSprout, practice }: {
  /** 自己可以用到哪一天；沒有期限時是空的。 */ until?: string | null; /** 動手練習的入口；全部練完或不能建立表格的人沒有。 */ practice?: ReactNode
  /** 新增表格的選單。 */ adder?: ReactNode; db: string; tables: Table[]; /** 收進封存區的表。 */ archived: Table[]; /** 打開過的表，剛看過的在前面。 */ opened: Table[]; /** 這張表上次停在哪個畫面。 */ viewOf: (t: Table) => string | undefined
  onSprout: () => void; duties: Duty[]; /** 上週的整理，還沒看過才有。 */ week: string | null; /** 有幾個人申請使用；只有管理者看得到。 */ asking: number; onPeople: () => void
  /** 自己提的意見有幾則新回覆。 */ replies: number; onReplies: () => void; /** 還沒回覆的意見有幾則；只有系統管理員看得到。 */ voices: number; /** 整理好、等他決定的待辦有幾張，或該整理了。 */ sorted?: { todos: number; due: boolean }; onVoices: () => void
  onTable: (t: Table) => void; onTodo: () => void; onFind: (text: string) => void; /** 問題交給平台的助手時是 null。 */ onAsk: ((q: SavedQuestion) => void) | null; /** 不能建立表格的人沒有。 */ onTry?: (what: string) => void
}) {
  const [text, setText] = useState(''), phone = usePhone()
  useEffect(() => { dispatchEvent(new Event(DUTIES)) }, [])
  const lacking = useMissing().length, filled = useReady().length
  const wrong = toFix(useReports()).length, waiting = useWaiting(), approving = toApprove(waiting.list), back = waiting.list.filter((p) => p.mine && p.state === 'refused' && !waiting.seen.includes(p.id)).length
  // 有人在等的排最前面。
  const waits = approving.length > 0 || asking > 0 || back > 0 || replies > 0 || voices > 0 || lacking > 0 || filled > 0
  const today = useToday(tables, duties), items = today.items ?? []
  // 有日期的已經一件一件列出來，這裡只留沒有日期的；全部的在最後，按了就到那張表。
  const todos = duties.filter((d) => d.count > 0 && !(d.view && today.shown.has(d.view))), todo = todos.slice(0, FIRST), total = useWorkCount(duties)
  const lists = duties.filter((d) => d.count > 0 && d.view && today.shown.has(d.view))
  const shown = [...opened, ...tables.filter((t) => !opened.includes(t))].slice(0, opened.length ? TABLES : TABLES * 2)
  // 「每月回報」這類要填的，不必先猜是在哪一張表裡。
  const forms = tables.flatMap((table) => (table.can.insert ? table.views.filter((v) => v.kind === 'form' && !v.mine).map((view) => ({ table, view })) : [])).slice(0, FIRST)
  const others = approving.length + asking + back + replies + voices + todos.length + (wrong ? 1 : 0) + lacking + filled, dates = todayText(items)
  const headline = dates.length ? dates : others ? [`有 ${Math.max(total, others).toLocaleString()} 件事等你`] : [duties.length ? '今天沒有到期的事' : '要從哪一張表開始？']
  return (
    <section className="find home" aria-label="首頁">
      <div className="find-body">
        <header>
          <SproutCard onOpen={onSprout} />
          <p className="hint">{day.format(new Date(`${clock().today}T00:00:00`)).replace('日', '日，')}</p>
          <h1>{headline.map((t, i) => <span key={t}><b data-late={t.startsWith('過期') || undefined}>{t}</b>{i < headline.length - 1 && '，'}</span>)}</h1>
          {until && <p className="hint home-until">{until}</p>}
          <form role="search" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onFind(text.trim()) }}>
            <input type="search" className="search" maxLength={200} aria-label="在每一張表裡找" placeholder="找人名、編號或電話" value={text} onChange={(e) => setText(e.target.value)} />
            {text.trim() && <button className="primary">找</button>}
          </form>
        </header>
        {(total > 0 || items.length > 0 || todo.length > 0 || lists.length > 0 || wrong > 0 || week || waits) && (
          <section aria-label="要你做的">
            {(todo.length > 0 || wrong > 0 || week || waits) && (
              <ul className="shelf home-duties">
                {approving.length > 0 && <li><button onClick={onTodo}><strong>有 {approving.length.toLocaleString()} 件修改等你同意</strong><span className="hint">{[...new Set(approving.map((p) => `「${p.table}」`))].slice(0, 3).join('')}，同意後表上才會改</span></button></li>}
                {asking > 0 && <li><button onClick={onPeople}><strong>有 {asking.toLocaleString()} 個人申請使用</strong><span className="hint">你同意之後，他們才打得開</span></button></li>}
                {back > 0 && <li><button onClick={onTodo}><strong>你送出的有 {back.toLocaleString()} 件被退回</strong><span className="hint">看原因，改好再送一次</span></button></li>}
                {replies > 0 && <li><button onClick={onReplies}><strong>你的意見有回覆了</strong><span className="hint">看看會不會改</span></button></li>}
                {voices > 0 && <li><button onClick={onVoices}><strong>{sorted?.todos ? `有 ${sorted.todos} 張意見的待辦等你決定` : sorted?.due ? `有 ${voices.toLocaleString()} 則意見可以請 AI 整理了` : `有 ${voices.toLocaleString()} 則意見還沒回覆`}</strong><span className="hint">{sorted?.todos ? '做或不做，按一下就好' : sorted?.due ? '同一件事會合成一張待辦' : '決定改不改，並告訴提的人'}</span></button></li>}
                {todo.map((d) => <li key={d.key}><button onClick={d.open}><strong>{d.text}</strong>{d.title && <span className="hint">{d.title}</span>}</button></li>)}
                {wrong > 0 && <li><button onClick={onTodo}><strong>同事說有資料要改</strong><span className="hint">有 {wrong} 筆</span></button></li>}
                {lacking > 0 && <li><button onClick={onTodo}><strong>同事找不到 {lacking.toLocaleString()} 筆資料</strong><span className="hint">看要不要補上</span></button></li>}
                {filled > 0 && <li><button onClick={onTodo}><strong>AI 填好了，等你確認</strong><span className="hint">有 {filled.toLocaleString()} 張表</span></button></li>}
                {week && <li><button onClick={onTodo}><strong>上週整理好了</strong><span className="hint">{week}</span></button></li>}
              </ul>
            )}
            <Today db={db} items={items} />
            {total > 0 && <p className="home-lists"><button className="home-all" onClick={onTodo}>看全部要處理的 <b>{total.toLocaleString()}</b></button></p>}
            {lists.length > 0 && <p className="home-lists">{lists.map((d) => <button key={d.key} title={d.title} onClick={d.open}>{d.text} <b>{d.count.toLocaleString()}</b></button>)}</p>}
          </section>
        )}
        <HomeMission db={db} onTodo={onTodo} />
        <section aria-label={opened.length ? '常用的表' : '表格'}><h2>{opened.length ? '常用的表' : '表格'}</h2>
          <div className="home-tables">{shown.map((t) => {
            const view = t.views.find((v) => v.id === viewOf(t))
            return <button key={t.name} onClick={() => onTable(t)}><BarIcon kind={barIconOf(t.name)} /><strong className="ellipsis">{t.name}</strong><span className="hint ellipsis">{view?.name ?? t.note ?? t.fields.filter((f) => f.name !== t.labelField && !f.primaryKey).slice(0, 4).map((f) => f.name).join('、')}</span></button>
          })}</div>
          {adder}
          {forms.length > 0 && <div className="home-forms">{forms.map(({ table, view }) => <a key={view.id} href={viewLink(db, view.id)}><strong>{view.name}</strong><span className="hint">會記到「{table.name}」</span></a>)}</div>}
          {/* 電腦的封存區在左邊的清單裡；手機看不到左邊，沒有這一行會以為表不見了。 */}
          {phone && archived.length > 0 && <details className="home-shelf"><summary>封存區（{archived.length} 張）</summary>
            <div className="home-tables">{archived.map((t) => <button key={t.name} onClick={() => onTable(t)}><strong className="ellipsis">{t.name}</strong><span className="hint">只能看，隨時可以拿回來</span></button>)}</div>
          </details>}
        </section>
        <HomeReaders db={db} />
        {onAsk && <Questions tables={tables} onAsk={onAsk} />}
        <Shelf db={db} tables={tables} />
        {practice}
        {onTry && <Tryouts onTry={onTry} />}
        <p className="home-say"><button className="link" onClick={onReplies}>哪裡不好用？給意見</button></p>
        <FestiveArt />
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
