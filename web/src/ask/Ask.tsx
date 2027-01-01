import { partsOf } from '../../../shared/access/seen.ts'
import { signsFor } from '../../../shared/row/sign.ts'
import { TellMissing } from '../care/Missing.tsx'
import { Signs } from '../row/Sign.tsx'
import { Hint } from '../ui/ui.tsx'
import { useEffect, useState, type FormEvent } from 'react'
import type { Answer, AskFilter, BomAnswer, AskPlan, Condition, Field, Row, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { calcText, canShow, filterText, groupText, havingText, readingText, takeText, valueText } from './askText.ts'
import { daysLeft, display, personName, rowTitle } from '../ui/format.ts'
import { Cell } from '../view/Grid.tsx'
import { bomHref } from '../ui/place.ts'
import type { Heard } from '../../../shared/measure/api.ts'
import { HeardAnswer } from '../measure/HeardAnswer.tsx'
import { measureHref } from '../ui/place.ts'
import { KeepQuestion, Questions } from '../Home.tsx'

/** 超過這麼多天沒有確認，就提醒先問過負責的人。 */
const STALE = 90
const isConfirmed = (f: Field) => f.kind === 'date' && /確認|核對|查核|更新|盤點/.test(f.name) && !/下次|預計|到期/.test(f.name)
const isKeeper = (f: Field) => (f.kind === 'person' || f.kind === 'text') && /負責|窗口|維護|保管/.test(f.name)

const keeperOf = (table: Table, row: Row) =>
  table.fields.filter(isKeeper).map((f) => (f.kind === 'person' && row.values[f.name] ? personName(f, display(f, row)) : display(f, row))).find(Boolean)

/** 用表格真的有的選項組成問題，不必自己想怎麼開口；能問越多條件的表排越前面。 */
const examples = (tables: Table[]) => tables.map((t) => [t.name, t.fields.flatMap((f) =>
  (f.kind === 'checkbox' ? [f.name] : f.kind === 'select' || f.kind === 'multi' ? f.options!.filter((o) => o.length > 1).slice(0, 1) : []))] as const)
  // 「已驗收、待驗收的有哪些」：說的是同一件事的兩種答案，不能放在同一句。
  .map(([name, words]) => [name, words.filter((w, i) => i === 0 || !words.slice(0, i).some((x) => [...w].some((_, k) => k > 0 && x.includes(w.slice(k - 1, k + 1)))))] as const)
  .filter(([, words]) => words.length).toSorted((a, b) => b[1].length - a[1].length)
  .slice(0, 3).map(([name, words]) => `${name}裡，${words.slice(0, 2).join('、')}的有哪些？`)

const planOf = ({ match, filters, sorts, take, calc, versus }: Answer): AskPlan => ({ match, filters, sorts, take, calc, versus })

/** 用一句話問資料。列出來的都是表格裡真的有的，並說明是怎麼理解問題的。 */
export function Ask({ db, start, onMyAi, hidden, tables, onClose, onOpen, onShow }: {
  db: string; /** 從別的地方帶著問題過來。 */ start?: { text: string; table?: string }; /** 讓自己的 AI 也能用。 */ onMyAi: () => void; hidden: boolean; tables: Table[]; onClose: () => void; onOpen: (table: string, id: string) => void; onShow: (table: string, condition: Condition) => void
}) {
  const api = useApi()
  const [text, setText] = useState('')
  const [asked, setAsked] = useState('')
  /** 改過條件或讀法；這時存問題，下次的答案會和現在看到的不一樣。 */
  const [changed, setChanged] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  /** 問的是大家共用的數字；改看表格裡的資料時是 null。 */
  const [heard, setHeard] = useState<Heard | null>(null)
  const [error, setError] = useState('')

  const run = async (question: string, table?: string, plan?: AskPlan, used?: string, limit?: number) => {
    setBusy(true); setError('')
    try {
      // 大家共用的數字先照共用的算法答；沒聽懂的字還有剩時只給連結。
      const [next, known] = await Promise.all([api.ask(question, table, plan, limit), plan || table ? null : api.askMeasure(question).then((r) => r.heard, () => null)])
      setHeard(known)
      // 拿掉條件後，原本沒看懂的內容仍然沒有用到。
      setAnswer(plan && answer ? { ...next, unsure: answer.unsure.filter((u) => u !== used), aside: answer.aside, maybe: answer.maybe.filter((m) => m.word !== used), by: answer.by } : next)
      setAsked(question)
      setChanged(!!plan && limit === undefined || !!plan && changed)
    } catch (e) {
      setAnswer(null); setHeard(null)
      setError((e as Error).message)
    } finally { setBusy(false) }
  }
  /** 換成另一種讀法，再按一次可以換回來。 */
  const swap = async () => {
    const other = answer?.other
    if (!other || answer.table === null) return
    setBusy(true); setError('')
    try {
      const { table: name, unsure, ...plan } = other
      setAnswer({ ...await api.ask(asked, name, plan), unsure, by: answer.by, other: { ...planOf(answer), table: answer.table, unsure: answer.unsure } })
      setChanged(!changed)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const ask = (question: string, table?: string) => { setText(question); void run(question, table) }
  useEffect(() => { if (start) ask(start.text, start.table) }, [start])
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim() && !busy) ask(text.trim()) }
  const table = tables.find((t) => t.name === answer?.table), sure = heard && !heard.unsure.length

  return (
    <section className="ask" hidden={hidden} aria-label="問問看">
      <header className="table-head">
        <div className="title"><h1>問問看</h1><button className="icon ask-close" aria-label="關閉問問看" onClick={onClose}>✕</button></div>
        <Hint>用一句話說出需求，也可以問總共多少、每一種各多少、誰最多。答案都來自表格裡真的有的資料。</Hint>
        <form onSubmit={submit}>
          <input autoFocus aria-label="想問什麼" maxLength={500} value={text} placeholder="像問同事一樣，寫下要找什麼、有哪些條件" onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy || !text.trim()}>{busy ? '找資料中…' : '問'}</button>
        </form>
      </header>
      <div className="ask-body" aria-live="polite" aria-busy={busy}>
        {error && <p className="error" role="alert">{error}</p>}
        {!answer && !error && !busy && <Questions tables={tables} onAsk={(q) => ask(q.text, q.table)} />}
        {!answer && !error && examples(tables).length > 0 && (
          <div className="ask-examples"><p className="hint">可以這樣問：</p>{examples(tables).map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
        )}
        {!answer && !error && <p className="hint">平常就在用 AI 助理的話，也可以讓它直接查這裡{tables.some((t) => t.can.update) && '、幫你改資料'}：<button className="link" onClick={onMyAi}>讓我的 AI 幫忙</button></p>}
        {sure && <HeardAnswer db={db} onOpen={onClose} heard={heard} onData={() => setHeard(null)} />}
        {heard && !sure && answer && <p className="hint">大家共用的「{heard.name}」有固定的算法：<a href={measureHref(db, heard.id)} onClick={onClose}>看現在多少</a></p>}
        {answer && !sure && table && !busy && !changed && !answer.which && !answer.bom && (answer.filters.length > 0 || !!answer.calc || !!answer.versus) && <p><KeepQuestion question={{ text: asked, table: table.name }} /></p>}
        {answer && !sure && <Result db={db} onClose={onClose} cleared={changed} answer={answer} table={table} tables={tables} onTable={(name) => ask(asked, name)} onOther={() => void swap()}
          onCondition={(filters, used) => void run(asked, table!.name, { ...planOf(answer), filters }, used)} onMore={() => void run(asked, table!.name, planOf(answer), undefined, 500)} onOpen={onOpen} onShow={onShow} />}
      </div>
    </section>
  )
}

/** 問的是一層連一層的資料：先說答案，整份到結構那一頁看。 */
function Parts({ bom, parts, db, onGo }: { bom: BomAnswer; parts: string; db: string; onGo: () => void }) {
  const to = (row: string) => bomHref(db, parts, bom.by, { row, n: bom.n, up: bom.up })
  return (
    <div className="ask-parts" role="status"><p><strong>{bom.say}</strong></p>
      {bom.items.length > 0 && <dl>{bom.items.map((i) => <div key={i.id}><dt>{i.name}</dt><dd>{i.total}</dd></div>)}</dl>}
      {bom.names && <ul>{bom.names.map((p) => <li key={p.id}><a href={to(p.id)} onClick={onGo}>{p.name}</a></li>)}</ul>}
      {bom.more > 0 && <Hint>還有 {bom.more.toLocaleString()} 種沒有列出來。</Hint>}
      {bom.notes.length > 0 && <Hint>{bom.notes.join('。')}。</Hint>}
      {bom.row !== undefined && <a className="link" href={to(bom.row)} onClick={onGo}>一層一層看</a>}</div>
  )
}

function Result({ db, onClose, answer, cleared, table, tables, onTable, onOther, onCondition, onMore, onOpen, onShow }: {
  db: string; onClose: () => void; answer: Answer; /** 改過條件。 */ cleared: boolean; table?: Table; tables: Table[]; onTable: (name: string) => void; onOther: () => void; /** used 是這次改成條件的那段話。 */ onCondition: (filters: AskFilter[], used?: string) => void; onMore: () => void
  onOpen: (table: string, id: string) => void; onShow: (table: string, condition: Condition) => void
}) {
  const { filters, unsure, aside = [], rows, total, near, match, by, maybe, calc, versus } = answer
  if (answer.bom && answer.table) return <Parts bom={answer.bom} parts={answer.table} db={db} onGo={onClose} />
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
  const offline = by === 'fallback' && <Hint>AI 暫時連不上，這次用關鍵字理解你的問題。</Hint>
  const background = aside.length > 0 && <p className="hint ask-aside">這些看起來是說明，沒有拿來查：{aside.map((u) => `「${u}」`).join('')}</p>
  if (answer.which) {
    return (
      <div className="notice ask-which" role="status"><strong>想查的是哪一種？</strong>這個問題好幾張表都說得通。
        <div>{answer.which.map((name) => <button key={name} onClick={() => onTable(name)}>{name}</button>)}</div></div>
    )
  }
  // 只看得到部分資料的人，「沒有符合」和合計都只算了看得到的；連結到的表也一樣。
  const seen = table ? [table, ...tables.filter((t) => table.fields.some((f) => f.linkTable === t.name) || filters.some((f) => f.from !== undefined && f.field === t.name))] : tables
  const limited = seen.some((t) => t.limit || (t === table && partsOf(t, tables).length > 0)) && <Hint className="hint ask-limited">管理者設定你只看得到部分資料，這裡只用你看得到的回答。</Hint>
  const second = answer.other && tables.find((t) => t.name === answer.other!.table)
  const other = second && answer.other && (
    <div className="notice ask-other" role="status"><strong>這個問題有兩種讀法，結果不一樣。</strong>下面是其中一種，請看條件對不對。
      <div><button onClick={onOther}>改成：{readingText(second, tables, answer.other)}</button></div></div>
  )
  // 自己把條件都拿掉的，就是想看全部，不是問題看不懂。
  const cannot = !table || (!filters.length && !versus && unsure.length > 0 && !cleared)
  if (cannot) {
    return (
      <>
        {offline}
        {other}
        <div className="notice warn" role="status"><strong>看不懂這個問題，所以沒有列出資料。</strong>
          {table ? `「${table.name}」可以問的有：${table.fields.filter((f) => !f.primaryKey && f.kind !== 'masked').map((f) => f.name).join('、')}。` : '請說出想找的東西有什麼特徵，或先選要查哪張表。'}{didYouMean}</div>
        {limited}
        {pick}
      </>
    )
  }
  const textOf = (f: AskFilter) => filterText(table, tables, f)
  const taken = takeText(table, answer)
  const list = <ul>{rows.map((row, i) => <Found key={row.id ?? i} table={table} row={row} filters={filters} onOpen={onOpen} />)}</ul>
  const more = canShow(answer) ? <button className="link" onClick={() => onShow(table.name, { match, filters })}>{total > rows.length ? `這裡先列出 ${rows.length} 筆，在表格裡看全部` : '在表格裡看'}</button>
    : total > rows.length && rows.length < 500 && <button className="link" onClick={onMore}>這裡先列出 {rows.length} 筆，多列一些</button>
  return (
    <>
      {offline}
      {table && <Signs list={signsFor(table, tables)} />}
      {other}
      <div className="ask-how">
        {pick}
        {filters.length > 0 && <span className="hint">{match === 'any' && filters.length > 1 ? '符合任何一項：' : '條件：'}</span>}
        {filters.map((f, i) => (
          <button key={i} className="ask-filter" title="拿掉這個條件" onClick={() => onCondition(filters.toSpliced(i, 1))}>{textOf(f)} <span aria-hidden>✕</span></button>
        ))}
      </div>
      {ignored}
      {background}
      {limited}
      {total > 0 && calc && <Figure answer={answer} table={table} tables={tables} />}
      {versus ? null : total === 0 ? (
        <div className="ask-none" role="status">
          <h2>沒有{filters.length > 1 ? '完全' : ''}符合的資料</h2>
          {near.length > 0 && <><p>少看一個條件的話：</p>
            {near.map((n) => <button key={n.without} onClick={() => onCondition(filters.toSpliced(n.without, 1))}>不管「{textOf(filters[n.without]!)}」：{n.count.toLocaleString()} 筆</button>)}</>}
          {table && <TellMissing tables={tables} table={table} text={filters.map(textOf).join('，')} />}
        </div>
      ) : (
        calc ? <details className="ask-from"><summary>看是哪 {(total - (answer.skipped ?? 0)).toLocaleString()} 筆算出來的</summary><p>{more}</p>{list}</details>
        : <>
          <div className="ask-found"><h2>{unsure.length ? `符合其他條件的有 ${total.toLocaleString()} 筆` : `找到 ${total.toLocaleString()} 筆`}{taken && `：${taken}`}</h2>{more}</div>
          {list}
        </>
      )}
    </>
  )
}

/** 算出來的答案：一個數字、每一組各多少，或兩邊的比較。 */
function Figure({ answer: { calc, value, groups, sides, unsure, also, skipped }, table, tables }: { answer: Answer; table: Table; tables: Table[] }) {
  if (!calc) return null
  // 兩邊都只有一筆時（例如兩個型號比售價），不必說是合計。
  const what = sides && calc.field !== undefined && sides.items.every((s) => s.count <= 1) ? calc.field : calcText(table, calc, tables)
  const but = unsure.length > 0 && <Hint>只看得懂的條件算出來的，不一定是你要的。</Hint>
  // 兩個數字並排時，一起寫出差多少。
  const second = calc.also === undefined ? null : { ...calc, field: calc.also }
  const gap = (a: string | null, b?: string | null) => (a === null || b == null ? '－' : valueText(table, calc, String(Number((Number(b) - Number(a)).toPrecision(12)))))
  const partly = skipped ? <Hint>有 {skipped.toLocaleString()} 筆沒有同時填「{calc.field}」和「{calc.also ?? calc.minus ?? calc.per}」，沒有算進來。</Hint> : null
  const head = second && calc.op === 'sum' ? calc.field : what
  const both = second && <><th scope="col">{calc.op === 'sum' ? calc.also : calcText(table, second, tables)}</th><th scope="col">{calc.also} − {calc.field}</th></>
  if (sides) {
    return (
      <div className="ask-figure" role="status">
        <h2>{sides.winner ? `「${sides.winner}」比較${calc.op === 'count' ? '多' : '高'}` : '兩邊一樣，或有一邊沒有資料'}{sides.diff !== null && sides.diff !== '0' && `，差 ${valueText(table, calc, sides.diff)}`}</h2>
        <table><thead><tr><th scope="col">比較</th><th scope="col">{what}</th></tr></thead>
          <tbody>{sides.items.map((s) => <tr key={s.label}><th scope="row">{s.label}</th><td>{valueText(table, calc, s.value)}</td></tr>)}</tbody></table>
        {but}
      </div>
    )
  }
  if (groups && calc.by) {
    const counted = calc.op === 'count' || !!second
    return (
      <div className="ask-figure" role="status">
        <h2>{calc.top ? `${what}${calc.top.desc ? '最多' : '最少'}的${groupText(calc.by)}` : `每個${groupText(calc.by)}的${what}`}{second && `和${calcText(table, second, tables)}`}{calc.having && !(calc.top && groups.length) && `（${havingText(calc)}）：${groups.length ? `共 ${groups.length.toLocaleString()} 個` : '沒有'}`}</h2>
        <table><thead><tr><th scope="col">{groupText(calc.by)}</th><th scope="col">{head}</th>{both}{!counted && <th scope="col">筆數</th>}</tr></thead>
          <tbody>{groups.map((g) => <tr key={g.label ?? ''}><th scope="row">{g.label ?? '（沒有填）'}</th><td>{valueText(table, calc, g.value)}</td>{second && <><td>{valueText(table, second, g.also ?? null)}</td><td>{gap(g.value, g.also)}</td></>}{!counted && <td>{g.count.toLocaleString()}</td>}</tr>)}</tbody></table>
        {partly}
        {but}
      </div>
    )
  }
  if (second) {
    return (
      <div className="ask-figure" role="status">
        <table><thead><tr><th scope="col">{what}</th>{both}</tr></thead><tbody><tr><td>{valueText(table, calc, value)}</td><td>{valueText(table, second, also ?? null)}</td><td>{gap(value, also)}</td></tr></tbody></table>
        {partly}
        {but}
      </div>
    )
  }
  return <div className="ask-figure" role="status"><p>{what}</p><h2 className="ask-number">{valueText(table, calc, value)}</h2>{partly}{but}</div>
}

function Found({ table, row, filters, onOpen }: { table: Table; row: Row; filters: AskFilter[]; onOpen: (table: string, id: string) => void }) {
  const asked = new Set(filters.map((f) => f.link ?? f.field))
  // 問到的欄位排在前面，馬上看得出為什麼符合。
  const fields = table.fields.filter((f) => !f.primaryKey && f.name !== table.labelField && (f.kind === 'checkbox' || display(f, row)))
    .sort((a, b) => Number(asked.has(b.name)) - Number(asked.has(a.name)))
  const old = table.fields.filter(isConfirmed).map((f) => daysLeft(f, row.values[f.name])).filter((d) => d !== null && -d > STALE)[0]
  const keeper = keeperOf(table, row)
  const title = rowTitle(table, row)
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
