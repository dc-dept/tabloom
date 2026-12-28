import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { canKeep, type AskedOf, type CellValue, type Change, type Field, type KeyChange, type News, type Reminder, type Row, type Suspect, type SuspectItem, type Table, type View } from '../../shared/types.ts'
import { waitingText } from './ai.ts'
import { CHANGED, useApi } from './api.ts'
import { isStale } from './CheckDialog.tsx'
import { ConfirmDialog } from './dialogs.tsx'
import { daysLeft, daysText, display, personName, rowTitle } from './format.ts'
import { findGone, goneText, type Gone } from './gone.ts'
import { forgetChange, recordFor } from './history.ts'
import { doneText } from './next.ts'
import { NextDialog } from './NextDialog.tsx'
import { linkTo } from './place.ts'
import { copyToClipboard } from './ui.tsx'
import { textOf } from './RowHistory.tsx'
import { ValueInput } from './ValueInput.tsx'

/** 每一項先列這麼多筆，其他的按一下才展開。 */
const FEW = 5
const AT_ONCE = 3
const short = (email: string) => email.split('@')[0]
const num = (s: string) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s).toLocaleString(undefined, { maximumFractionDigits: 6 }) : s)
const day = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

interface Due { reminder: Reminder; table: Table; view: View; field: Field | null; rows: Row[]; total: number; /** 最急的那一筆剩幾天。 */ soonest: number }
/** 處理好的那一項留在原位，寫著改成什麼；位置不動，才能一路往下看。 */
type Done = Map<string, { text: string; undo: () => Promise<void> }>
type Apply = (table: Table, change: Change, text: string) => Promise<void>

/** 維護的人每天看一次的地方：要做的事與可能有錯的資料，跨所有能修改的表格，處理完就沒有了。 */
export function Todo({ db, tables, waiting, onReview, onOpen }: { db: string; tables: Table[]; /** AI 送來、等我確認的修改。 */ waiting: KeyChange[]; onReview: (c: KeyChange) => void; onOpen: (r: { table: string; view?: string }) => void }) {
  const api = useApi()
  const mine = useMemo(() => tables.filter((t) => t.can.update && t.primaryKey), [tables])
  const [dues, setDues] = useState<Due[] | null>(null)
  const [asked, setAsked] = useState<AskedOf[]>([])
  const [fixes, setFixes] = useState<{ table: string; count: number }[]>([])
  const [news, setNews] = useState<News | null>(null)
  const [found, setFound] = useState<{ table: string; suspects: Suspect[] }[]>([])
  const [looked, setLooked] = useState(0)
  const [failed, setFailed] = useState<string[]>([])
  const [done, setDone] = useState<Done>(new Map())
  const askKey = `tabloom:ask-first:${db}`
  /** 看不出正確內容、先去問人的；只記代號，不記內容。 */
  const [asking, setAsking] = useState<ReadonlySet<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(askKey) ?? '[]') as string[]) } catch { return new Set() } })
  const askFirst = (keys: string[], on: boolean) => { const next = new Set(asking); for (const key of keys) if (on) next.add(key); else next.delete(key); setAsking(next); localStorage.setItem(askKey, JSON.stringify([...next])) }
  const [last, setLast] = useState<{ text: string; undo: (() => Promise<void>) | null } | null>(null)
  const [error, setError] = useState('')
  /** 條件要找的內容已經不在了的提醒，永遠是 0 筆。 */
  const [lost, setLost] = useState<{ table: string; view: string; name: string; gone: Gone[] }[]>([])

  const readDues = useCallback(async () => {
    const list = await api.reminders()
    const all = await Promise.all(list.filter((r) => r.count > 0).map(async (reminder): Promise<Due[]> => {
      const table = tables.find((t) => t.name === reminder.table), view = table?.views.find((v) => v.id === reminder.view)
      if (!table || !view) return []
      const { match, filters, sorts } = view.config
      const field = table.fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && filters.some((x) => x.field === f.name)) ?? null
      const page = await api.query(table.name, { match, filters, sorts: field ? [{ field: field.name, desc: false }] : sorts, search: '', limit: FEW, offset: 0 })
      const days = field && page.rows[0] ? daysLeft(field, page.rows[0].values[field.name]) : null
      return page.total ? [{ reminder, table, view, field, rows: page.rows, total: page.total, soonest: days ?? 999 }] : []
    }))
    setDues(all.flat().sort((a, b) => a.soonest - b.soonest))
    const none = await Promise.all(list.filter((r) => r.count === 0).map(async (r) => {
      const table = tables.find((t) => t.name === r.table), view = table?.views.find((v) => v.id === r.view)
      return { table: r.table, view: r.view, name: r.name, gone: table && view ? await findGone(api, tables, table, view.config.filters).catch(() => []) : [] }
    }))
    setLost(none.filter((n) => n.gone.length))
  }, [api, tables])

  useEffect(() => {
    let live = true
    const fail = (e: Error) => { if (live) { setError(e.message); setDues((d) => d ?? []) } }
    readDues().catch(fail)
    api.news().then((n) => { if (live) setNews(n) }, fail)
    if (tables.some((t) => t.ask)) {
      api.myAsks().then((r) => { if (live) setAsked(r.filter((a) => a.rows.length)) }, fail)
      void Promise.all(tables.filter((t) => t.ask && canKeep(t)).map(async (t) => ({ table: t.name, count: (await api.askProgress(t.name)).fixes.length }))).then((r) => { if (live) setFixes(r.filter((x) => x.count)) }, fail)
    }
    setFound([]); setDone(new Map()); setLooked(0); setFailed([])
    const left = [...mine]
    void Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let t = left.shift(); t && live; t = left.shift()) {
        const name = t.name
        await api.suspects(name).then((suspects) => { if (live && suspects.length) setFound((f) => [...f, { table: name, suspects }]) }, () => { if (live) setFailed((f) => [...f, name]) })
        if (live) setLooked((n) => n + 1)
      }
    }))
    return () => { live = false }
  }, [api, mine])
  // 做好一件之後，到期的清單會往前遞補。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void readDues().catch(() => {}), 300) }
    addEventListener(CHANGED, soon)
    return () => { clearTimeout(timer); removeEventListener(CHANGED, soon) }
  }, [readDues])

  const settled = (items: SuspectItem[], text: string, undo: () => Promise<void>) => {
    const back = async () => { try { await undo(); setDone((d) => { const next = new Map(d); for (const i of items) next.delete(i.key); return next }) } catch (e) { setError((e as Error).message) } }
    setDone((d) => new Map([...d, ...items.map((i) => [i.key, { text: items.length > 1 && i.fix && !text.startsWith('這是對的') ? fixed(i) : text, undo: back }] as const)]))
  }
  const change = async (table: Table, c: Change, text: string, items: SuspectItem[] = []) => {
    setError('')
    try {
      const { undo, skipped } = await api.change(table.name, c)
      recordFor(db, table.name, undo)
      const back = async () => { if (undo) { await api.change(table.name, undo); forgetChange(db, table.name, undo) } }
      const said = skipped ? `${text}。其中 ${skipped} 筆剛被別人改過，沒有動` : text
      if (items.length) settled(items, said, back)
      else setLast({ text: said, undo: undo && (async () => { await back(); setLast({ text: '已改回原本的內容', undo: null }) }) })
    } catch (e) { setError((e as Error).message); throw e }
  }
  const right = async (table: Table, items: SuspectItem[]) => {
    setError('')
    const keys = items.map((i) => i.key)
    try {
      await api.settle(table.name, keys)
      settled(items, '這是對的，以後不再提', async () => { await api.settle(table.name, keys, true) })
    } catch (e) { setError((e as Error).message) }
  }

  const toCheck = mine.filter((t) => t.check?.mine && canKeep(t) && isStale(t))
  const order = new Map(tables.map((t, i) => [t.name, i]))
  const listed = found.toSorted((a, b) => order.get(a.table)! - order.get(b.table)!)
  const open = listed.flatMap(({ table, suspects }) => suspects.flatMap((suspect) => suspect.items.filter((i) => !done.has(i.key)).map((item) => ({ table: tables.find((t) => t.name === table)!, suspect, item }))))
  const doubts = open.length, toAsk = open.filter((o) => asking.has(o.item.key))
  const [copied, setCopied] = useState(false)
  const work = (dues ?? []).reduce((n, d) => n + d.total, 0) + asked.reduce((n, a) => n + a.rows.length, 0) + fixes.reduce((n, f) => n + f.count, 0) + toCheck.length + lost.length + waiting.length
  const ready = dues !== null && looked >= mine.length
  const edits = news?.tables.reduce((n, t) => n + new Set(t.edits.map((e) => e.row)).size, 0) ?? 0

  return (
    <section className="todo" aria-label="要處理的">
      <header className="table-head">
        <h1>要處理的</h1>
        <p role="status" className="hint">{!ready ? `正在看過每一張表…（${looked} / ${mine.length}）`
          : `看過 ${mine.length} 張你能修改的表。${work + doubts ? `${[work && `${work.toLocaleString()} 件要做`, doubts && `${doubts.toLocaleString()} 項可能有錯`].filter(Boolean).join('，')}。` : ''}`}{done.size > 0 && `這次處理了 ${done.size.toLocaleString()} 項。`}</p>
      </header>
      <div className="todo-body">
        {error && <p className="error" role="alert">{error}</p>}
        {failed.length > 0 && <p className="notice warn" role="status">「{failed.join('」「')}」這次沒有看完，等一下再打開這一頁試試。</p>}
        {ready && !work && !doubts && (
          <div className="todo-none"><h2>✓ {failed.length ? '看過的表格沒有要處理的' : '今天沒有要處理的了'}</h2>
            <p className="hint">沒有到期、漏填或看起來打錯的資料。{!tables.some((t) => t.views.some((v) => v.config.remind)) && '想在快到期時看到提醒：打開那張表，按「提醒」。'}</p></div>
        )}
        {work > 0 && (
          <section aria-label="要做的事"><h2>要做的事</h2>
            {waiting.map((c) => <Line key={c.id} text={<>{waitingText(c)}</>} action="看過再決定" onClick={() => onReview(c)} />)}
            {(dues ?? []).map((d) => <DueCard key={d.reminder.view} db={db} {...d} onOpen={onOpen} onApply={change} />)}
            {fixes.map((f) => <Line key={f.table} text={<>同事回報「{f.table}」有 {f.count} 筆要改</>} action="看他們說的" onClick={() => onOpen({ table: f.table })} />)}
            {asked.map((a) => <Line key={a.table} text={<>請確認你自己在「{a.table}」的資料</>} action="去確認" onClick={() => onOpen({ table: a.table })} />)}
            {lost.map((l) => <Line key={l.view} text={<>提醒「{l.name}」找不到資料：{goneText(l.gone)}</>} action="去改條件" onClick={() => onOpen(l)} />)}
            {toCheck.map((t) => <Line key={t.name} text={<>「{t.name}」該再確認一次內容對不對</>} action="去確認" onClick={() => onOpen({ table: t.name })} />)}
          </section>
        )}
        {ready && found.length > 0 && ( // 全部看完才列出來，免得正要按時往下移。
          <section aria-label="可能有錯的"><h2>可能有錯的 <span className="hint">和其他筆不一樣，看一下是不是打錯。沒有錯就按「這是對的」，以後不再提。</span></h2>
            {doubts > 0 && (
              <div className="notice todo-ask" role="status"><span>{!toAsk.length ? '看不出正確內容的，按「加進要問人的」，最後整份複製去問。' : toAsk.length === doubts ? `剩下的 ${doubts} 項都要先問人。` : `有 ${toAsk.length} 項要先問人。`}</span>
                {toAsk.length < doubts && <button className="link" onClick={() => { setCopied(false); askFirst(open.map((o) => o.item.key), true) }}>剩下的 {doubts - toAsk.length} 項都加進要問人的</button>}
                {toAsk.length > 0 && <button onClick={() => { if (copyToClipboard(toAsk.map(describe).join('\n'))) setCopied(true) }}>{copied ? '已複製，可以貼到信件或訊息' : '複製這份清單'}</button>}
                {copied && <pre>{toAsk.map(describe).join('\n')}</pre>}</div>
            )}
            {listed.map(({ table: name, suspects }) => {
              const table = tables.find((t) => t.name === name)!
              return (
                <div key={name} className="todo-table"><h3>{name}</h3>
                  {suspects.toSorted((a, b) => WEIGHT.indexOf(a.kind) - WEIGHT.indexOf(b.kind)).map((s) => <Card key={`${s.kind} ${s.field} ${s.other}`} db={db} table={table} suspect={s} done={done} asking={asking} onAsk={(key, on) => { setCopied(false); askFirst([key], on) }} onChange={(c, text, items) => change(table, c, text, items)} onRight={(items) => right(table, items)} />)}</div>
              )
            })}
          </section>
        )}
        {news && edits > 0 && (
          <NewsList db={db} news={news} tables={tables} rows={edits} onSeen={() => { api.sawNews(news.at).then(() => setNews({ ...news, tables: [] }), (e: Error) => setError(e.message)) }} />
        )}
        {news && !edits && ready && <p className="hint">{day.format(new Date(news.since))} 以後，沒有別人改過你能修改的表。</p>}
      </div>
      {last && <div className="todo-done" role="status"><span>{last.text}。</span>{last.undo && <button onClick={() => void last.undo!().catch((e: Error) => setError(e.message))}>復原</button>}<button className="icon" aria-label="關閉訊息" onClick={() => setLast(null)}>✕</button></div>}
    </section>
  )
}

const WEIGHT: Suspect['kind'][] = ['order', 'number', 'date', 'repeat', 'spelling', 'shape', 'blank']

const Line = ({ text, action, onClick }: { text: ReactNode; action: string; onClick: () => void }) => <div className="todo-card todo-line"><span>{text}</span><button onClick={onClick}>{action}</button></div>

function DueCard({ db, reminder, table, view, field, rows, total, onOpen, onApply }: Due & { db: string; onOpen: (r: { table: string; view?: string }) => void; onApply: Apply }) {
  const [doing, setDoing] = useState<Row | null>(null)
  const done = table.can.update ? doneText(table) : null
  return (
    <div className="todo-card">
      <h4>{reminder.name} <span className="hint">{table.name}，{total.toLocaleString()} 筆</span></h4>
      <ul>{rows.map((r) => {
        const days = field && daysLeft(field, r.values[field.name])
        return (
          <li key={r.id}><div className="todo-body-of"><div className="todo-what"><Title db={db} table={table} row={r} />{field && <b data-late={days !== null && days < 0 ? true : undefined}>{display(field, r)}{days !== null && `（${daysText(days)}）`}</b>}</div><Context table={table} row={r} not={[field?.name]} /></div>
            {done && field && <div className="todo-acts"><button onClick={() => setDoing(r)}>{done}</button></div>}</li>
        )
      })}</ul>
      {total > rows.length && <button className="link" onClick={() => onOpen({ table: table.name, view: view.id })}>看全部 {total.toLocaleString()} 筆</button>}
      {doing && <NextDialog table={table} rows={[doing]} place={JSON.stringify([db, table.name])} onClose={() => setDoing(null)} onSave={async (update, text) => { await onApply(table, { update }, text.replace(/。$/, '')) }} />}
    </div>
  )
}

/** 為什麼覺得可疑，用一句話說。 */
function reason({ kind, field, other, usual }: Suspect): [title: string, why: string] {
  const [a = '', b = ''] = usual ?? []
  switch (kind) {
    case 'blank': return [`「${field}」沒有填`, '其他幾乎每一筆都有填。']
    case 'number': return [`「${field}」和平常差很多`, other ? `和同樣「${other}」的其他筆比。` : `其他筆多半在 ${num(a)} 到 ${num(b)} 之間。`]
    case 'date': return [`「${field}」的日期很奇怪`, `其他筆多半在 ${a.slice(0, 7).replace('-', '/')} 到 ${b.slice(0, 7).replace('-', '/')} 之間。`]
    case 'order': return [`「${field}」比「${other}」還早`, `其他筆的「${field}」都在「${other}」之後，可能有一個日期打錯。`]
    case 'shape': return [`「${field}」的寫法和其他筆不一樣`, `其他筆的樣子像「${a}」（只是舉例）。`]
    case 'spelling': return [`「${field}」有同一個東西的不同寫法`, '寫法不同的話，搜尋、篩選和統計都會算成兩種。']
    case 'repeat': return [`「${field}」重複了`, '其他筆幾乎都不會重複。可能登記了兩次，或其中一筆打錯。']
  }
}

function Card({ db, table, suspect, done, asking, onAsk, onChange, onRight }: {
  db: string; table: Table; suspect: Suspect; done: Done; asking: ReadonlySet<string>; onAsk: (key: string, on: boolean) => void; onChange: (c: Change, text: string, items: SuspectItem[]) => Promise<void>; onRight: (items: SuspectItem[]) => Promise<void>
}) {
  const [all, setAll] = useState(false)
  const { kind, items } = suspect, left = items.filter((i) => !done.has(i.key))
  const [title, why] = reason(suspect)
  const field = table.fields.find((f) => f.name === suspect.field)!
  const other = suspect.other ? table.fields.find((f) => f.name === suspect.other) : undefined
  const sure = left.filter((i) => i.fix?.sure), rows = sure.reduce((n, i) => n + i.ids.length, 0)
  const now = (i: SuspectItem): CellValue => (kind === 'spelling' ? i.from! : i.rows[0]!.values[field.name] ?? null)
  const updates = (list: SuspectItem[]) => ({ update: list.flatMap((i) => i.ids.map((id) => ({ id, values: { [field.name]: i.fix!.value }, expect: { [field.name]: now(i) } }))), ...(kind === 'spelling' && { same: field.name }) })
  return (
    <div className="todo-card" data-kind={kind}>
      <h4>{title} <span className="hint">{why}</span></h4>
      {sure.length > 1 && <p className="todo-all"><button onClick={() => void onChange(updates(sure), `已照建議改好 ${rows.toLocaleString()} 筆的「${field.name}」`, sure).catch(() => {})}>下面 {sure.length} 項都照建議改（{rows.toLocaleString()} 筆）</button></p>}
      <ul>{items.slice(0, all ? undefined : FEW).map((item) => done.has(item.key) ? <DoneItem key={item.key} name={kind === 'spelling' ? `「${item.from}」` : titleOf(table, item.rows[0]!)} {...done.get(item.key)!} /> : (
        <Item key={item.key} {...{ db, table, field, other, kind, item }} now={now(item)} why={whyOf(suspect, field, item)} asked={asking.has(item.key)} onAsk={(on) => onAsk(item.key, on)}
          onFix={() => onChange(updates([item]), fixed(item), [item])}
          onSave={(f, row, value) => onChange({ update: [{ id: row.id!, values: { [f.name]: value }, expect: { [f.name]: row.values[f.name] ?? null } }] }, `「${f.name}」已改好`, [item])}
          onRemove={(row) => onChange({ remove: [row.id!] }, `已刪掉「${titleOf(table, row)}」那一筆`, [item])}
          onRight={() => void onRight([item])} />
      ))}</ul>
      {items.length > FEW && <button className="link" onClick={() => setAll(!all)}>{all ? '收起' : `再看其他 ${(items.length - FEW).toLocaleString()} 項`}</button>}
      {left.length > 1 && (all || items.length <= FEW) && <button className="link" onClick={() => void onRight(left)}>這 {left.length} 項都是對的</button>}
    </div>
  )
}

const titleOf = (table: Table, row: Row) => {
  const f = table.fields.find((x) => x.name === table.labelField)
  return (f && display(f, row)) || rowTitle(table.labelField, row)
}

/** 哪裡不對，盡量說到那個字。 */
function whyOf({ kind, usual, fixed }: Suspect, field: Field, item: SuspectItem): string {
  const v = item.rows[0]?.values[field.name]
  if (kind === 'number') {
    const x = Number(v), fix = Number(item.fix?.value)
    return x < 0 ? '是負的，其他筆都不是' : item.fix && x > fix ? `可能多打了 ${Math.round(Math.log10(x / fix))} 個 0` : item.fix ? '可能少打了 0' : ''
  }
  if (kind === 'date') return item.fix ? '看起來是民國年' : ''
  if (kind !== 'shape' || !usual) return ''
  const typed = String(v), like = usual[0], count = (s: string, r: RegExp) => s.match(r)?.length ?? 0
  const parts = [
    /\s/.test(typed) && !/\s/.test(like) && '多了空格',
    typed.normalize('NFKC') !== typed && '有全形字',
    ...['-', '/', '.', '_'].filter((c) => like.includes(c) && !typed.includes(c)).map((c) => `少了「${c}」`),
    /[a-z]/.test(typed) && !/[a-z]/.test(like) && '英文要大寫',
    item.fix && count(typed, /\d/g) < count(item.fix.value, /\d/g) && `英文字母「${[...typed.normalize('NFKC')].filter((c) => /[oil]/i.test(c)).at(-1) ?? ''}」應該是數字`,
    !item.fix && fixed && count(typed, /\d/g) !== count(like, /\d/g) && `數字${count(typed, /\d/g) < count(like, /\d/g) ? '少' : '多'}了 ${Math.abs(count(typed, /\d/g) - count(like, /\d/g))} 個`,
  ].filter(Boolean)
  return parts.join('、')
}

/** 拿去問人時的一行。 */
function describe({ table, suspect, item }: { table: Table; suspect: Suspect; item: SuspectItem }) {
  const field = table.fields.find((f) => f.name === suspect.field)!, other = table.fields.find((f) => f.name === suspect.other)
  const code = (r: Row) => { const f = table.fields.find((x) => x.name !== table.labelField && x !== field && x.kind === 'text' && text(x, r)); return `${titleOf(table, r)}${f ? `（${f.name} ${text(f, r)}）` : ''}` }
  const row = item.rows[0]!, value = `「${field.name}」是「${text(field, row) || '空白'}」`
  const what = suspect.kind === 'repeat' ? `${item.rows.map(code).join('、')} 的${value}，重複了` : suspect.kind === 'order' && other ? `${code(row)} 的${value}，比「${other.name}」${text(other, row)} 還早` : suspect.kind === 'spelling' ? `「${field.name}」的「${item.from}」（${item.ids.length} 筆）和「${item.fix!.value}」是不是同一個` : suspect.kind === 'blank' ? `${code(row)} 沒有填「${field.name}」` : `${code(row)} 的${value}，${whyOf(suspect, field, item) || '看起來不對'}`
  return `${table.name}：${what}`
}

const fixed = (i: SuspectItem) => `${i.ids.length > 1 ? `${i.ids.length.toLocaleString()} 筆` : ''}已改成「${/^-?\d+$/.test(i.fix!.value) && !i.fix!.sure ? num(i.fix!.value) : i.fix!.value}」`
const DoneItem = ({ name, text, undo }: { name: string; text: string; undo: () => Promise<void> }) => <li className="todo-over"><span>✓ {name}　{text}</span><button className="link" onClick={() => void undo()}>復原</button></li>

function Title({ db, table, row }: { db: string; table: Table; row: Row }) {
  return <a href={linkTo(db, table.name, row.id!)} title="打開這一筆">{titleOf(table, row)}</a>
}

const shown = (f: Field, v: string) => (f.kind === 'number' ? num(v) : f.kind === 'date' ? v.replaceAll('-', '/') : v)
const text = (f: Field, r: Row) => (f.kind === 'person' && r.values[f.name] ? personName(f, display(f, r)) : f.kind === 'number' && !f.look && r.values[f.name] != null ? num(String(r.values[f.name])) : display(f, r))

/** 認得出是哪一筆的其他內容。 */
function Context({ table, row, not = [] }: { table: Table; row: Row; not?: (string | undefined)[] }) {
  const list = table.fields.filter((f) => f.name !== table.labelField && !not.includes(f.name) && !(f.primaryKey && f.readonly) && !['checkbox', 'longtext'].includes(f.kind) && text(f, row)).slice(0, 4)
  return <p className="todo-context">{list.map((f) => <span key={f.name}><span className="hint">{f.name}</span> {text(f, row)}</span>)}</p>
}

function Item({ db, table, field, other, kind, item, now, why, asked, onAsk, onFix, onSave, onRemove, onRight }: {
  db: string; table: Table; field: Field; other?: Field; kind: Suspect['kind']; item: SuspectItem; now: CellValue; why: string; asked: boolean; onAsk: (on: boolean) => void
  onFix: () => Promise<void>; onSave: (f: Field, row: Row, value: CellValue) => Promise<void>; onRemove: (row: Row) => Promise<void>; onRight: () => void
}) {
  const [editing, setEditing] = useState<{ field: Field; row: Row } | null>(null)
  const [removing, setRemoving] = useState<{ row: Row; linked: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const api = useApi()
  const box = useRef<HTMLLIElement>(null)
  const run = (what: () => Promise<void>) => { setBusy(true); void what().catch(() => {}).finally(() => { if (box.current) setBusy(false) }) }
  const edit = (f: Field, row: Row, label: string) => <button disabled={busy} onClick={() => setEditing({ field: f, row })}>{label}</button>
  const row = item.rows[0]
  if (!row) return null
  const many = kind === 'spelling' && item.ids.length > 1
  const form = editing && <EditHere key={`${editing.field.name} ${editing.row.id}`} field={editing.field} row={editing.row} busy={busy} onCancel={() => setEditing(null)} onSave={(v) => run(() => onSave(editing.field, editing.row, v))} />
  const ask = <button className="link" disabled={busy} onClick={() => onAsk(!asked)}>{asked ? '不用問了' : '加進要問人的'}</button>
  const right = <button className="link" disabled={busy} onClick={onRight}>{kind === 'repeat' ? '沒有重複，都是對的' : kind === 'spelling' ? '本來就是兩種' : '這是對的'}</button>

  if (kind === 'repeat') {
    const differ = table.fields.filter((f) => f !== field && f.name !== table.labelField && !(f.primaryKey && f.readonly) && item.rows.some((r) => text(f, r) !== text(f, row)))
    const remove = async (r: Row) => setRemoving({ row: r, linked: (await api.backlinks(table.name, r.id!)).reduce((n, b) => n + b.total, 0) })
    return (
      <li ref={box}><div className="todo-what"><b>{text(field, row)}</b><span>有 {item.rows.length} 筆</span></div>
        {item.rows.map((r) => (
          <div key={r.id} className="todo-twin"><Title db={db} table={table} row={r} /><p className="todo-context">{differ.filter((f) => f.kind !== 'longtext').slice(0, 5).map((f) => <span key={f.name}><span className="hint">{f.name}</span> {text(f, r) || '（空白）'}</span>)}</p>
            <span className="todo-acts">{edit(field, r, `改這筆的「${field.name}」`)}{table.can.delete && table.restorable && item.rows.every((x) => titleOf(table, x) === titleOf(table, r)) && <button disabled={busy} onClick={() => run(() => remove(r))}>刪掉這筆</button>}</span>
            {editing?.row === r && form}</div>
        ))}
        <div className="todo-acts">{asked && <span className="todo-asked">要問人</span>}{ask}{right}</div>
        {removing && <ConfirmDialog title={`刪掉「${titleOf(table, removing.row)}」？`} action="刪掉這筆" onClose={() => setRemoving(null)} onConfirm={() => onRemove(removing.row)}
          text={removing.linked ? `有 ${removing.linked.toLocaleString()} 筆其他資料連到這一筆，刪掉之後那些連結會清空或跟著刪除。可以復原。` : '沒有其他資料連到這一筆。刪掉之後可以復原。'} />}</li>
    )
  }
  return (
    <li ref={box}><div className="todo-body-of">
      <div className="todo-what">{many ? <span>「<b>{String(now)}</b>」{item.ids.length.toLocaleString()} 筆</span> : <><Title db={db} table={table} row={row} />
        {other && kind === 'order' && <span><span className="hint">{other.name}</span> <b>{text(other, row)}</b></span>}
        <span><span className="hint">{field.name}</span> <b>{text(field, row) || '（空白）'}</b></span></>}
        {why && <span className="todo-why">{why}</span>}{asked && <span className="todo-asked">要問人</span>}
        {kind === 'spelling' && <span className="hint">「{item.fix!.value}」有 {item.count!.toLocaleString()} 筆</span>}
        {kind === 'number' && item.usual && <span className="hint">{other && row.values[other.name] ? `${text(other, row)}多半` : '平常'}在 {num(item.usual[0])} 到 {num(item.usual[1])} 之間</span>}</div>
      {!many && <Context table={table} row={row} not={[field.name, kind === 'order' ? other?.name : undefined]} />}</div>
      {form || (
        <div className="todo-acts">
          {item.fix && <button className={item.fix.sure ? 'todo-fix' : undefined} title={item.fix.sure ? undefined : '這是猜的，確定才按'} disabled={busy} onClick={() => run(onFix)}>{item.fix.sure ? <>{many ? `${item.ids.length.toLocaleString()} 筆都改成` : '改成'}「{shown(field, item.fix.value)}」</> : <>猜是「{shown(field, item.fix.value)}」，改成這個</>}</button>}
          {!many && (kind === 'order' && other ? <>{edit(other, row, `改「${other.name}」`)}{edit(field, row, `改「${field.name}」`)}</> : edit(field, row, item.fix ? '改成別的' : kind === 'blank' ? '填上' : '自己改'))}
          {ask}{right}
        </div>
      )}
    </li>
  )
}

function EditHere({ field, row, busy, onCancel, onSave }: { field: Field; row: Row; busy: boolean; onCancel: () => void; onSave: (v: CellValue) => void }) {
  const [value, setValue] = useState<CellValue>(row.values[field.name] ?? null)
  const [label, setLabel] = useState(row.labels[field.name] ?? null)
  const same = value === (row.values[field.name] ?? null)
  return (
    <form className="todo-edit" onSubmit={(e) => { e.preventDefault(); if (!same) onSave(value) }}>
      <label htmlFor="todo-value">{field.name}</label>
      <ValueInput id="todo-value" autoFocus field={field} value={value} label={label} onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} />
      <button className="primary" disabled={busy || same}>儲存</button><button type="button" onClick={onCancel}>取消</button>
    </form>
  )
}

/** 上次看過之後，別人改了什麼。 */
function NewsList({ db, news, tables, rows, onSeen }: { db: string; news: News; tables: Table[]; rows: number; onSeen: () => void }) {
  const [open, setOpen] = useState('')
  return (
    <section aria-label="別人改了什麼"><h2>別人改了什麼 <span className="hint">{day.format(new Date(news.since))} 以後，共 {rows.toLocaleString()} 筆。</span><button onClick={onSeen}>都看過了</button></h2>
      {news.tables.map(({ table: name, edits }) => {
        const table = tables.find((t) => t.name === name)
        if (!table) return null
        const people = [...new Set(edits.map((e) => e.by))], fields = [...new Set(edits.map((e) => e.field))], count = new Set(edits.map((e) => e.row)).size
        return (
          <div key={name} className="todo-card"><h4>{name} <span className="hint">{people.map(short).join('、')}改了 {count >= 300 ? '300 筆以上' : `${count} 筆`}的{fields.slice(0, 4).map((f) => `「${f}」`).join('')}{fields.length > 4 && `等 ${fields.length} 欄`}</span></h4>
            <ul className="todo-news">{edits.slice(0, open === name ? 100 : 3).map((e) => {
              const f = table.fields.find((x) => x.name === e.field)!
              return <li key={`${e.id} ${e.field}`}><a href={linkTo(db, name, e.row)}>{e.name || '未命名'}</a>的「{e.field}」<del>{textOf(f, e.before, e)}</del> → {textOf(f, e.after, e)} <span className="hint">{day.format(new Date(e.at))}　{short(e.by)}</span></li>
            })}</ul>
            {edits.length > 3 && <button className="link" onClick={() => setOpen(open === name ? '' : name)}>{open === name ? '收起' : `再看其他 ${Math.min(edits.length, 100) - 3} 項`}</button>}</div>
        )
      })}
    </section>
  )
}
