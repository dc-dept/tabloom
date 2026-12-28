import { useEffect, useState, type FormEvent } from 'react'
import { opNeedsValue, type Answer, type Condition, type Field, type Filter, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { daysLeft, display, opLabel, personName, rowTitle } from './format.ts'
import { Cell } from './Grid.tsx'

/** 超過這麼多天沒有確認，就提醒先問過負責的人。 */
const STALE = 90
const isConfirmed = (f: Field) => f.kind === 'date' && /確認|核對|查核|更新|盤點/.test(f.name) && !/下次|預計|到期/.test(f.name)
const isKeeper = (f: Field) => (f.kind === 'person' || f.kind === 'text') && /負責|窗口|維護|保管/.test(f.name)

const keeperOf = (table: Table, row: Row) =>
  table.fields.filter(isKeeper).map((f) => (f.kind === 'person' && row.values[f.name] ? personName(f, display(f, row)) : display(f, row))).find(Boolean)

/** 用表格真的有的選項組成問題，不必自己想怎麼開口；能問越多條件的表排越前面。 */
const examples = (tables: Table[]) => tables.map((t) => [t.name, t.fields.flatMap((f) =>
  (f.kind === 'checkbox' ? [f.name] : f.kind === 'select' || f.kind === 'multi' ? f.options!.filter((o) => o.length > 1).slice(0, 1) : []))] as const)
  .filter(([, words]) => words.length).toSorted((a, b) => b[1].length - a[1].length)
  .slice(0, 3).map(([name, words]) => `${name}裡，${words.slice(0, 2).join('、')}的有哪些？`)

/** 用一句話問資料。列出來的都是表格裡真的有的，並說明是怎麼理解問題的。 */
export function Ask({ start, hidden, tables, onClose, onOpen, onShow }: {
  /** 從別的地方帶著問題過來。 */ start?: { text: string }; hidden: boolean; tables: Table[]; onClose: () => void; onOpen: (table: string, id: string) => void; onShow: (table: string, condition: Condition) => void
}) {
  const api = useApi()
  const [text, setText] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (question: string, table?: string, condition?: Condition, used?: string) => {
    setBusy(true); setError('')
    try {
      const next = await api.ask(question, table, condition)
      // 拿掉條件後，原本沒看懂的內容仍然沒有用到。
      setAnswer(condition && answer ? { ...next, unsure: answer.unsure.filter((u) => u !== used), maybe: answer.maybe.filter((m) => m.word !== used), by: answer.by } : next)
      setAsked(question)
    } catch (e) {
      setAnswer(null)
      setError((e as Error).message)
    } finally { setBusy(false) }
  }
  const ask = (question: string, table?: string) => { setText(question); void run(question, table) }
  useEffect(() => { if (start) ask(start.text) }, [start])
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim() && !busy) ask(text.trim()) }
  const table = tables.find((t) => t.name === answer?.table)

  return (
    <section className="ask" hidden={hidden} aria-label="問問看">
      <header className="table-head">
        <div className="title"><h1>問問看</h1><button className="icon ask-close" aria-label="關閉問問看" onClick={onClose}>✕</button></div>
        <p className="hint">用一句話說出需求，只會列出表格裡真的有的資料。</p>
        <form onSubmit={submit}>
          <input autoFocus aria-label="想問什麼" maxLength={500} value={text} placeholder="像問同事一樣，寫下要找什麼、有哪些條件" onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy || !text.trim()}>{busy ? '找資料中…' : '問'}</button>
        </form>
      </header>
      <div className="ask-body" aria-live="polite" aria-busy={busy}>
        {error && <p className="error" role="alert">{error}</p>}
        {!answer && !error && examples(tables).length > 0 && (
          <div className="ask-examples"><p className="hint">可以這樣問：</p>{examples(tables).map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
        )}
        {answer && <Result answer={answer} table={table} tables={tables} onTable={(name) => ask(asked, name)}
          onCondition={(filters, used) => void run(asked, table!.name, { match: answer.match, filters }, used)} onOpen={onOpen} onShow={onShow} />}
      </div>
    </section>
  )
}

function Result({ answer, table, tables, onTable, onCondition, onOpen, onShow }: {
  answer: Answer; table?: Table; tables: Table[]; onTable: (name: string) => void; /** used 是這次改成條件的那段話。 */ onCondition: (filters: Filter[], used?: string) => void
  onOpen: (table: string, id: string) => void; onShow: (table: string, condition: Condition) => void
}) {
  const { filters, unsure, rows, total, near, match, by, maybe } = answer
  const pick = (
    <label className="ask-table">查的是
      <select value={table?.name ?? ''} onChange={(e) => onTable(e.target.value)}>
        {!table && <option value="">選一張表</option>}
        {tables.map((t) => <option key={t.name}>{t.name}</option>)}
      </select>
    </label>
  )
  const keepers = table ? [...new Set(rows.map((r) => keeperOf(table, r)).filter(Boolean))].slice(0, 3) : []
  const didYouMean = maybe.map(({ word, field }) => (
    <button key={field} onClick={() => onCondition([...filters, { field, op: 'isTrue' }], word)}>「{word}」是指「{field}：是」嗎？加上這個條件</button>
  ))
  const ignored = unsure.length > 0 && (
    <div className="notice warn ask-ignored" role="status"><strong>這些條件沒有用到：{unsure.map((u) => `「${u}」`).join('')}</strong>
      這張表只記錄了{table?.fields.filter((f) => !f.primaryKey).map((f) => f.name).join('、')}{total > 0 && '。下面的資料不一定符合'}{keepers.length ? `，回覆前先問${keepers.map((k) => `「${k}」`).join('、')}` : '，請再確認'}。
      {didYouMean}</div>
  )
  const offline = by === 'fallback' && <p className="hint">AI 暫時連不上，這次用關鍵字理解你的問題。</p>
  const cannot = !table || (!filters.length && unsure.length > 0)
  if (cannot) {
    return (
      <>
        {offline}
        <div className="notice warn" role="status"><strong>看不懂這個問題，所以沒有列出資料。</strong>
          {table ? `「${table.name}」可以問的有：${table.fields.filter((f) => !f.primaryKey).map((f) => f.name).join('、')}。` : '請說出想找的東西有什麼特徵，或先選要查哪張表。'}{didYouMean}</div>
        {pick}
      </>
    )
  }
  const textOf = (f: Filter) => {
    const field = table.fields.find((x) => x.name === f.field)
    if (f.op === 'oneOf') return `${f.field} 是 ${f.value!.split('、').join(' 或 ')}`
    if (f.op === 'isTrue' || f.op === 'isFalse') return `${f.field}：${f.op === 'isTrue' ? '是' : '否'}`
    return field ? `${f.field} ${opLabel(f.op, field.kind)}${opNeedsValue(f.op) ? ` ${field.kind === 'person' ? personName(field, f.value!) : f.value}` : ''}` : f.field
  }
  return (
    <>
      {offline}
      <div className="ask-how">
        {pick}
        {filters.length > 0 && <span className="hint">{match === 'any' && filters.length > 1 ? '符合任何一項：' : '條件：'}</span>}
        {filters.map((f, i) => (
          <button key={i} className="ask-filter" title="拿掉這個條件" onClick={() => onCondition(filters.toSpliced(i, 1))}>{textOf(f)} <span aria-hidden>✕</span></button>
        ))}
      </div>
      {ignored}
      {total === 0 ? (
        <div className="ask-none" role="status">
          <h2>沒有{filters.length > 1 ? '完全' : ''}符合的資料</h2>
          {near.length > 0 && <><p>少看一個條件的話：</p>
            {near.map((n) => <button key={n.without} onClick={() => onCondition(filters.toSpliced(n.without, 1))}>不管「{textOf(filters[n.without]!)}」：{n.count.toLocaleString()} 筆</button>)}</>}
        </div>
      ) : (
        <>
          <div className="ask-found"><h2>{unsure.length ? `符合其他條件的有 ${total.toLocaleString()} 筆` : `找到 ${total.toLocaleString()} 筆`}</h2>
            <button className="link" onClick={() => onShow(table.name, { match, filters })}>{total > rows.length ? `這裡先列出 ${rows.length} 筆，在表格裡看全部` : '在表格裡看'}</button></div>
          <ul>{rows.map((row, i) => <Found key={row.id ?? i} table={table} row={row} filters={filters} onOpen={onOpen} />)}</ul>
        </>
      )}
    </>
  )
}

function Found({ table, row, filters, onOpen }: { table: Table; row: Row; filters: Filter[]; onOpen: (table: string, id: string) => void }) {
  const asked = new Set(filters.map((f) => f.field))
  // 問到的欄位排在前面，馬上看得出為什麼符合。
  const fields = table.fields.filter((f) => !f.primaryKey && f.name !== table.labelField && (f.kind === 'checkbox' || display(f, row)))
    .sort((a, b) => Number(asked.has(b.name)) - Number(asked.has(a.name)))
  const old = table.fields.filter(isConfirmed).map((f) => daysLeft(f, row.values[f.name])).filter((d) => d !== null && -d > STALE)[0]
  const keeper = keeperOf(table, row)
  const title = rowTitle(table.labelField, row)
  return (
    <li className="ask-row">
      <h3>{row.id ? <button className="link" onClick={() => onOpen(table.name, row.id!)}>{title}</button> : title}</h3>
      <dl>{fields.map((f) => (
        <div key={f.name} data-asked={asked.has(f.name)}><dt>{f.name}</dt><dd>{f.kind === 'checkbox' ? (row.values[f.name] === true ? '是' : '否') : <Cell field={f} row={row} terms={[]} due={false} />}</dd></div>
      ))}</dl>
      {old != null && <p className="ask-old">已經 {-old} 天沒有確認，回覆前先問{keeper ? `「${keeper}」` : '負責的人'}。</p>}
    </li>
  )
}
