import { finishOf, unfinished } from '../../../shared/row/done.ts'
import { FinishButton } from './Today.tsx'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { canKeep, type AskedOf, type Attachment, type CellValue, type Change, type Field, type KeyChange, type News, type Reminder, type Row, type Suspect, type Suggestion, type SuspectItem, type Table, type View, type Quiet } from '../../../shared/types.ts'
import { joins } from '../../../shared/care/missions.ts'
import { num, reason, whyOf } from '../../../shared/care/suspects.ts'
import { waitingAct, waitingText } from '../ai/ai.ts'
import { CHANGED, useApi } from '../api.ts'
import { ConfirmDialog } from '../ui/dialogs.tsx'
import { RemoveDialog } from '../row/RemoveDialog.tsx'
import { namedLink, daysLeft, daysText, display, personName, rowTitle } from '../ui/format.ts'
import { findGone, goneText, type Gone } from '../view/gone.ts'
import { forgetChange, recordFor } from '../row/history.ts'
import { SeesList, useSees } from '../access/Sees.tsx'
import { ApproveList, SentList, sentText, toApprove, useWaiting } from '../access/Gate.tsx'
import { doneText } from '../row/next.ts'
import { NextDialog } from '../row/NextDialog.tsx'
import { linkTo } from '../ui/place.ts'
import { DUTIES, useFewer, type Duty } from '../notify/Reminders.tsx'
import { ReportLines, toFix, useReports, useWorkCount } from './Reports.tsx'
import { acceptedText, ReviewDialog, useReady } from '../table/Made.tsx'
import { MissingLines, useMissing } from './Missing.tsx'
import { copyToClipboard, Hint } from '../ui/ui.tsx'
import { pictureOf } from '../row/pictures.tsx'
import { textOf, viaText } from '../row/RowHistory.tsx'
import { MissionLine, takeAim, useMission } from './Mission.tsx'
import { Weekly } from './Weekly.tsx'
import { Joy, useSprout } from '../learn/Joy.tsx'
import { ValueInput } from '../row/ValueInput.tsx'

/** 每一項先列這麼多筆，其他的按一下才展開。 */
const FEW = 5
/** 絨絨獸出來多久就離開，不擋著看下一筆。 */
const STAY = 2600
const AT_ONCE = 3
const short = (email: string) => email.split('@')[0]
const day = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

interface Due { reminder: Reminder; table: Table; view: View; field: Field | null; rows: Row[]; total: number; /** 最急的那一筆剩幾天。 */ soonest: number }
/** 處理好的那一項留在原位，寫著改成什麼；位置不動，才能一路往下看。 */
type Done = Map<string, { text: string; undo: () => Promise<void> }>
/** AI 的建議，依可疑項目的代號。 */
type Tips = ReadonlyMap<string, Suggestion>
type Apply = (table: Table, change: Change, text: string) => Promise<void>

/** 維護的人每天看一次的地方：要做的事與可能有錯的資料，跨所有能修改的表格，處理完就沒有了。 */
export function Todo({ outcome, duties, quiet, db, owner, tables, waiting, advised, onReview, onOpen, onWeek }: { /** 剛才在視窗裡決定的結果。 */ outcome: { text: string } | null; /** 左邊數到的每一件。 */ duties: Duty[]; /** 停下來沒人改的。 */ quiet: Quiet[]; /** 看過每週整理了。 */ onWeek: () => void; db: string; /** 自己是這個資料庫的管理者。 */ owner: boolean; tables: Table[]; /** 變了就表示 AI 又提了建議。 */ advised: string | null; /** AI 送來、等我確認的修改。 */ waiting: KeyChange[]; onReview: (c: KeyChange) => void; onOpen: (r: { table: string; view?: string }) => void }) {
  const api = useApi()
  useEffect(() => { dispatchEvent(new Event(DUTIES)) }, [])
  const mine = useMemo(() => tables.filter((t) => t.can.update && t.primaryKey), [tables])
  const [dues, setDues] = useState<Due[] | null>(null)
  const [asked, setAsked] = useState<AskedOf[]>([])
  const [fixes, setFixes] = useState<{ table: string; count: number }[]>([])
  const filled = useReady(), [checking, setChecking] = useState<{ table: string; id: string } | null>(null)
  const lacking = useMissing(), said = toFix(useReports()), approving = toApprove(useWaiting().list).length, sees = useSees(), seeing = sees.asked.length + sees.still.length + (sees.covered?.length ?? 0)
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
  const { sprout, gained, read: readSprout } = useSprout()
  /** 剛處理好、絨絨獸正站在旁邊的那一項。 */
  const [joy, setJoy] = useState<string | null>(null)
  useEffect(() => { if (!joy) return; const timer = setTimeout(() => setJoy(null), STAY); return () => clearTimeout(timer) }, [joy])
  const outcomeAt = useRef(outcome)
  useEffect(() => { if (outcome && outcome !== outcomeAt.current) setLast({ text: outcome.text, undo: null }) }, [outcome])
  const [error, setError] = useState('')
  /** 條件要找的內容已經不在了的提醒，永遠是 0 筆。 */
  const [lost, setLost] = useState<{ table: string; view: string; name: string; gone: Gone[] }[]>([])

  /** 第幾次讀；表格剛改過時會連讀好幾次，條件還是舊的那次晚回來，不能蓋掉新的。 */
  const turn = useRef(0)
  const readDues = useCallback(async () => {
    const mine = ++turn.current
    const list = await api.reminders()
    const all = await Promise.all(list.filter((r) => r.count > 0).map(async (reminder): Promise<Due[]> => {
      const table = tables.find((t) => t.name === reminder.table), view = table?.views.find((v) => v.id === reminder.view)
      if (!table || !view) return []
      const { match, sorts } = view.config, filters = unfinished(table.fields, view.config)
      const field = table.fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && filters.some((x) => x.field === f.name)) ?? null
      const page = await api.query(table.name, { match, filters, sorts: field ? [{ field: field.name, desc: false }] : sorts, search: '', limit: FEW, offset: 0 })
      const days = field && page.rows[0] ? daysLeft(field, page.rows[0].values[field.name]) : null
      return page.total ? [{ reminder, table, view, field, rows: page.rows, total: page.total, soonest: days ?? 999 }] : []
    }))
    if (mine !== turn.current) return
    setDues(all.flat().sort((a, b) => a.soonest - b.soonest))
    const none = await Promise.all(list.filter((r) => r.count === 0).map(async (r) => {
      const table = tables.find((t) => t.name === r.table), view = table?.views.find((v) => v.id === r.view)
      return { table: r.table, view: r.view, name: r.name, gone: table && view ? await findGone(api, tables, table, view.config.filters).catch(() => []) : [] }
    }))
    if (mine === turn.current) setLost(none.filter((n) => n.gone.length))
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
  // 打開時先看一次；助理可能正在提建議，畫面開著也要看得到。
  const [tips, setTips] = useState<Tips>(new Map())
  useEffect(() => {
    let live = true
    api.suggestions().then((all) => { if (live) setTips(new Map(Object.values(all).flat().map((t) => [t.key, t]))) }, () => {})
    return () => { live = false }
  }, [api, advised])
  // 做好一件之後，到期的清單會往前遞補。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { void readDues().catch(() => {}); api.news().then(setNews, () => {}) }, 300) }
    addEventListener(CHANGED, soon)
    return () => { clearTimeout(timer); removeEventListener(CHANGED, soon) }
  }, [api, readDues])

  const settled = (items: SuspectItem[], text: string, undo: () => Promise<void>) => {
    const back = async () => { try { await undo(); setDone((d) => { const next = new Map(d); for (const i of items) next.delete(i.key); return next }) } catch (e) { setError((e as Error).message) } }
    setJoy(items[0]!.key); void readSprout()
    setDone((d) => new Map([...d, ...items.map((i) => [i.key, { text: items.length > 1 && i.fix && !text.startsWith('這是對的') ? fixed(i) : text, undo: back }] as const)]))
  }
  const change = async (table: Table, c: Change, text: string, items: SuspectItem[] = []) => {
    setError('')
    try {
      const { undo, skipped, proposed } = await api.change(table.name, c)
      recordFor(db, table.name, undo)
      const back = async () => { if (undo) { await api.change(table.name, undo); forgetChange(db, table.name, undo) } }
      const said = proposed ? sentText(proposed, !!undo?.update?.length, table.gate) : skipped ? `${text}。其中 ${skipped} 筆剛被別人改過，沒有動` : text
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

  const mission = useMission().find((m) => !m.done)
  /** 正在一起補的那幾項可以標「查不到」；內容改過、代號變了的，用哪一筆的哪一欄認。 */
  const lookup = (name: string, s: Suspect, item: SuspectItem) => {
    if (mission?.table !== name) return undefined
    const same = (i: { key: string; field: string; row: string }) => i.key === item.key || (i.field === s.field && item.ids.includes(i.row))
    const at = mission.open.find(same), given = !at && mission.unknown.find(same)
    if (!at && !given) return undefined
    const key = (at || given as { key: string }).key
    const mark = async (on: boolean) => { setError(''); try { await api.markUnknown(mission.id, key, on); if (on) settled([item], '標了「查不到」，也算處理好', () => mark(false)) } catch (e) { setError((e as Error).message) } }
    return { given: !!given, mark }
  }
  const toCheck = mine.filter((t) => duties.some((d) => d.key === `check ${t.name}`))
  const order = new Map(tables.map((t, i) => [t.name, i]))
  const listed = found.toSorted((a, b) => order.get(a.table)! - order.get(b.table)!)
  const open = listed.flatMap(({ table, suspects }) => suspects.flatMap((suspect) => suspect.items.filter((i) => !done.has(i.key)).map((item) => ({ table: tables.find((t) => t.name === table)!, suspect, item }))))
  const doubts = open.length, toAsk = open.filter((o) => asking.has(o.item.key))
  const [copied, setCopied] = useState(false)
  const tipped = open.flatMap((o) => tips.get(o.item.key) ?? []), told = (what: Suggestion['do']) => tipped.filter((t) => t.do === what).length
  const sound = tipped.filter((t) => t.do === 'fix' && !t.unseen && !t.stray).length
  const askAbout = tipped.filter((t) => t.do === 'ask' && !asking.has(t.key)).map((t) => t.key), line = (o: typeof open[number]) => describe(o, tips.get(o.item.key))
  // 提醒、請他確認的這幾種下面有更完整的寫法；其餘的是通知與換人負責的。
  const more = duties.filter((d) => !d.seen && !/^(ai|ask|check|quiet|view) /.test(d.key))
  const count = useWorkCount(duties), { shown: notices, tools } = useFewer(duties.filter((d) => d.seen))
  const work = (dues ?? []).reduce((n, d) => n + d.total, 0) + asked.reduce((n, a) => n + a.rows.length, 0) + fixes.reduce((n, f) => n + f.count, 0) + said.length + lacking.length + filled.length + approving + seeing + toCheck.length + quiet.length + duties.filter((d) => d.seen).length + more.length + lost.length + waiting.length
  const ready = dues !== null && looked >= mine.length
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { if (ready && found.length) { const at = takeAim(); if (at) body.current?.querySelector(`[data-table="${CSS.escape(at)}"]`)?.scrollIntoView({ block: 'start' }) } }, [ready, found])
  const edits = news?.tables.reduce((n, t) => n + new Set(t.edits.map((e) => e.row)).size, 0) ?? 0

  return (
    <section className="todo" aria-label="要處理的">
      <header className="table-head">
        <h1>要處理的</h1>
        <p role="status" className="hint">{!ready ? `正在看過每一張表…（${looked} / ${mine.length}）`
          : `${mine.length ? `看過 ${mine.length} 張表${work + doubts ? '：' : ''}` : ''}${work + doubts ? `${[count && `${count.toLocaleString()} 件要做`, doubts && `${doubts.toLocaleString()} 項可能有錯`].filter(Boolean).join('、')}` : ''}`}{done.size > 0 && `，這次處理了 ${done.size.toLocaleString()} 項`}</p>
      </header>
      <div className="todo-body" ref={body}>
        {error && <p className="error" role="alert">{error}</p>}
        {failed.length > 0 && <p className="notice warn" role="status">「{failed.join('」「')}」這次沒有看完，等一下再打開這一頁試試。</p>}
        {ready && !work && !doubts && (
          <div className="todo-none">{sprout && done.size > 0 && !joy && <Joy sprout={sprout} mood="cheer" />}<h2>✓ {failed.length ? '看過的表格沒有要處理的' : '今天沒有要處理的了'}</h2>
            {sprout && done.size > 0 && gained.all > 0 && <p className="joy-sun">陽光 +{gained.all}</p>}
            <Hint>{tables.some((t) => t.views.some((v) => v.config.remind)) ? '目前都沒問題。' : '想在快到期時看到提醒：打開那張表，按「提醒」。'}</Hint></div>
        )}
        <SeesList db={db} tables={tables} onOpen={onOpen} />
        <ApproveList db={db} tables={tables} />
        <SentList db={db} tables={tables} />
        {work > approving + seeing + duties.filter((d) => d.seen).length && (
          <section aria-label="要做的事"><h2>要做的事</h2>
            {/* 有人在等的先，再來是到期的，最後是不急的。 */}
            <ReportLines db={db} tables={tables} reports={said} onOpen={(r) => { location.hash = new URL(linkTo(db, r.table, r.row)).hash }} onDone={(text, undo) => setLast({ text, undo: undo && (async () => { await undo(); setLast({ text: '已改回原本的內容', undo: null }) }) })} />
            {fixes.map((f) => <Line key={f.table} text={<>同事回報「{f.table}」有 {f.count} 筆要改</>} action="看他們說的" onClick={() => onOpen({ table: f.table })} />)}
            {waiting.map((c) => <Line key={c.id} text={<>{waitingText(c)}</>} action={waitingAct(c)} onClick={() => onReview(c)} />)}
            {more.map((d) => <Line key={d.key} text={<>{d.text}</>} action="去看看" onClick={d.open} />)}
            {asked.map((a) => <Line key={a.table} text={<>請確認你自己在「{a.table}」的資料</>} action="去確認" onClick={() => onOpen({ table: a.table })} />)}
            <MissingLines db={db} missing={lacking} onDone={(text, undo) => setLast({ text, undo: async () => { await undo(); setLast({ text: '已放回來', undo: null }) } })} />
            {filled.map((f) => <Line key={f.id} text={<>AI 填好「{f.table}」的{f.fields.map((n) => `「${n}」`).join('')}，{f.ready.toLocaleString()} 筆等你確認</>} action="看結果" onClick={() => setChecking(f)} />)}
            {(dues ?? []).map((d) => <DueCard key={d.reminder.view} db={db} {...d} onOpen={onOpen} onApply={change} />)}
            {toCheck.map((t) => <Line key={t.name} text={<>「{t.name}」該再確認一次內容對不對</>} action="去確認" onClick={() => onOpen({ table: t.name })} />)}
            {quiet.map((q) => <Line key={q.table} text={<>「{q.table}」以前常常更新，現在 {q.days} 天沒有人改了</>} action="去看看" onClick={() => onOpen({ table: q.table })} />)}
            {lost.map((l) => <Line key={l.view} text={<>提醒「{l.name}」找不到資料：{goneText(l.gone)}</>} action="去改條件" onClick={() => onOpen(l)} />)}
          </section>
        )}
        {notices.length > 0 && (
          <section aria-label="通知"><h2>通知</h2>
            <ul className="todo-news">{notices.map((d) => <Fragment key={d.key}><li><Line text={<span title={d.title}>{d.text}{d.by && <span className="hint">　{d.by}</span>}</span>} action={d.mute ? '看改了什麼' : '看看'} onClick={d.open} more={d.mute && <button className="link" onClick={() => { d.mute!(); setLast({ text: '不再通知了。要恢復：打開那張表，按「更多 ⋯」選「別人改了通知我」', undo: null }) }}>這張表不用通知我</button>} /></li>{tools(d)}</Fragment>)}</ul>
          </section>
        )}
        {ready && found.length > 0 && ( // 全部看完才列出來，免得正要按時往下移。
          <section aria-label="可能有錯的"><h2>可能有錯的 <span className="hint">和其他筆不一樣，看一下是不是打錯。沒有錯就按「這是對的」，以後不再提。</span></h2>
            {tipped.length > 0 && (
              <Hint className="notice todo-helped" role="status"><span>「{tipped[0]!.by}」查過其中 {tipped.length} 項：{[sound > 0 && `${sound} 項找到依據`, told('fix') > sound && `${told('fix') - sound} 項的依據對不起來`, told('right') && `${told('right')} 項覺得沒有錯`, told('ask') && `${told('ask')} 項要問人`].filter(Boolean).join('，')}。請對過依據再按。</span>
                {askAbout.length > 0 && <button onClick={() => { setCopied(false); askFirst(askAbout, true) }}>它說要問人的 {askAbout.length} 項加進清單</button>}</Hint>
            )}
            {doubts > 0 && (
              <div className="notice todo-ask" role="status"><span>{!toAsk.length ? '不確定的，先「加進要問人的」，最後一起問。' : toAsk.length === doubts ? `剩下的 ${doubts} 項都要先問人。` : `有 ${toAsk.length} 項要先問人。`}</span>
                {toAsk.length < doubts && <button className="link" onClick={() => { setCopied(false); askFirst(open.map((o) => o.item.key), true) }}>剩下的 {doubts - toAsk.length} 項都加進要問人的</button>}
                {toAsk.length > 0 && <button onClick={() => { if (copyToClipboard(toAsk.map(line).join('\n'))) setCopied(true) }}>{copied ? '已複製，可以貼到信件或訊息' : '複製這份清單'}</button>}
                {copied && <pre>{toAsk.map(line).join('\n')}</pre>}</div>
            )}
            {listed.map(({ table: name, suspects }) => {
              const table = tables.find((t) => t.name === name)!
              return (
                <div key={name} className="todo-table" data-table={name}><header><h3>{name}</h3><MissionLine table={name} keep={canKeep(table)} count={suspects.reduce((n, s) => n + (joins(s.kind) ? s.items.filter((i) => !done.has(i.key)).length : 0), 0)} /></header>
                  {suspects.toSorted((a, b) => WEIGHT.indexOf(a.kind) - WEIGHT.indexOf(b.kind)).map((s) => <Card key={`${s.kind} ${s.field} ${s.other}`} db={db} table={table} tables={tables} suspect={s} done={done} joy={(key) => sprout && key === joy && <span className="todo-joy">{gained.now > 0 && <span className="joy-sun">陽光 +{gained.now}</span>}<Joy sprout={sprout} mood={ready && !work && !doubts ? 'cheer' : 'happy'} /></span>} tips={tips} lookup={(i) => lookup(name, s, i)} asking={asking} onAsk={(key, on) => { setCopied(false); askFirst([key], on) }} onChange={(c, text, items) => change(table, c, text, items)} onRight={(items) => right(table, items)} />)}</div>
              )
            })}
          </section>
        )}
        {/* 只是看看的放在要做的後面；都讀完才出現，免得正要按時往下移。 */}
        {ready && <Weekly db={db} owner={owner} tables={mine} onSeen={onWeek} />}
        {news && edits > 0 && (
          <NewsList db={db} news={news} tables={tables} rows={edits} onSeen={() => { api.sawNews(news.at).then(() => setNews({ ...news, tables: [] }), (e: Error) => setError(e.message)) }} />
        )}
        {news && !edits && !notices.length && ready && <Hint>{day.format(new Date(news.since))} 以後，沒有別人改過。</Hint>}
      </div>
      {checking && <ReviewDialog table={tables.find((t) => t.name === checking.table)!} id={checking.id} onClose={() => setChecking(null)} onAccepted={async (done) => {
        recordFor(db, checking.table, done.undo)
        const { undo } = done
        setLast({ text: acceptedText(done), undo: undo && (async () => { await api.change(checking.table, { ...undo, back: true }); forgetChange(db, checking.table, undo); setLast({ text: '已改回原本的內容', undo: null }) }) })
      }} />}
      {last && <div className="todo-done" role="status"><span>{last.text}。</span>{last.undo && <button onClick={() => void last.undo!().catch((e: Error) => setError(e.message))}>復原</button>}<button className="icon" aria-label="關閉訊息" onClick={() => setLast(null)}>✕</button></div>}
    </section>
  )
}

const WEIGHT: Suspect['kind'][] = ['tug', 'cleared', 'zeros', 'order', 'number', 'date', 'repeat', 'spelling', 'shape', 'missing', 'blank']

const Line = ({ text, action, onClick, more }: { text: ReactNode; action: string; onClick: () => void; /** 接在按鈕旁邊的另一個選擇。 */ more?: ReactNode }) => <div className="todo-card todo-line" data-open onClick={(e) => { if (!(e.target as Element).closest('a, button')) onClick() }}><span>{text}</span>{more ? <span className="line-more"><button onClick={onClick}>{action}</button>{more}</span> : <button onClick={onClick}>{action}</button>}</div>

function DueCard({ db, reminder, table, view, field, rows, total, onOpen, onApply }: Due & { db: string; onOpen: (r: { table: string; view?: string }) => void; onApply: Apply }) {
  const [doing, setDoing] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const finish = finishOf(table.fields), quick = !!finish && !finish.field.readonly && table.can.update
  const done = table.can.update && !quick ? doneText(table) : null
  return (
    <div className="todo-card">
      <h4><button className="link" title="打開這個清單" onClick={() => onOpen({ table: table.name, view: view.id })}>{reminder.name}</button> <span className="hint">{table.name}，{total.toLocaleString()} 筆</span></h4>
      <ul>{rows.map((r) => {
        const days = field && daysLeft(field, r.values[field.name])
        return (
          <li key={r.id}><div className="todo-body-of"><div className="todo-what"><Title db={db} table={table} row={r} field={field?.name} />{field && <b data-late={days !== null && days < 0 ? true : undefined}>{display(field, r)}{days !== null && `（${daysText(days)}）`}</b>}</div><Context table={table} row={r} not={[field?.name]} /></div>
            {quick && field && <div className="todo-acts"><FinishButton table={table} row={r} disabled={busy} onFinish={(c, text) => { setBusy(true); void onApply(table, c, text).catch(() => {}).finally(() => setBusy(false)) }} /></div>}
            {done && field && <div className="todo-acts"><button onClick={() => setDoing(r)}>{done}</button></div>}</li>
        )
      })}</ul>
      {total > rows.length && <button className="link" onClick={() => onOpen({ table: table.name, view: view.id })}>看全部 {total.toLocaleString()} 筆</button>}
      {doing && <NextDialog table={table} rows={[doing]} place={JSON.stringify([db, table.name])} onClose={() => setDoing(null)} onSave={async (update, text) => { await onApply(table, { update }, text.replace(/。$/, '')) }} />}
    </div>
  )
}

/** 團隊任務裡的這一項：有沒有人標過「查不到」，以及怎麼標。 */
interface Lookup { given: boolean; mark: (on: boolean) => Promise<void> }

function Card({ db, tables, table, suspect, done, joy, tips, lookup, asking, onAsk, onChange, onRight }: {
  db: string; tables: Table[]; table: Table; suspect: Suspect; done: Done; /** 剛處理好的那一項旁邊放什麼。 */ joy: (key: string) => ReactNode; tips: Tips; lookup: (i: SuspectItem) => Lookup | undefined; asking: ReadonlySet<string>; onAsk: (key: string, on: boolean) => void; onChange: (c: Change, text: string, items: SuspectItem[]) => Promise<void>; onRight: (items: SuspectItem[]) => Promise<void>
}) {
  const [all, setAll] = useState(false)
  const { kind, items } = suspect, left = items.filter((i) => !done.has(i.key))
  const [title, why] = reason(suspect)
  const field = table.fields.find((f) => f.name === suspect.field)!
  const other = suspect.other ? table.fields.find((f) => f.name === suspect.other) : undefined
  // 助理看法不同的，要一項一項看。
  const agrees = (i: SuspectItem) => { const t = tips.get(i.key); return !t || (t.do === 'fix' && t.value === i.fix?.value) }
  const sure = left.filter((i) => i.fix?.sure && agrees(i)), rows = sure.reduce((n, i) => n + i.ids.length, 0)
  const now = (i: SuspectItem): CellValue => (kind === 'spelling' ? i.from! : i.rows[0]!.values[field.name] ?? null)
  const updates = (list: SuspectItem[]) => ({ update: list.flatMap((i) => i.ids.map((id) => ({ id, values: { [field.name]: i.fix!.value }, expect: { [field.name]: now(i) } }))), ...(kind === 'spelling' && { same: field.name }) })
  const hidden = all ? 0 : items.slice(FEW).filter((i) => tips.has(i.key) && !done.has(i.key)).length
  /** 照助理說的改；和自己動手改一樣，內容剛被別人改過就不會動到。 */
  const take = (i: SuspectItem, t: Suggestion) => {
    const f = table.fields.find((x) => x.name === t.field)!, value = t.value ?? null, rows = kind === 'repeat' ? i.rows.filter((r) => r.id === t.row) : i.rows.slice(0, 1)
    const update = kind === 'spelling' ? i.ids.map((id) => ({ id, values: { [f.name]: value }, expect: { [f.name]: now(i) } })) : rows.map((r) => ({ id: r.id!, values: { [f.name]: value }, expect: { [f.name]: r.values[f.name] ?? null } }))
    return onChange({ update, ...(kind === 'spelling' && { same: f.name }) }, `「${f.name}」已改成「${tipText(table, t)}」`, [i])
  }
  return (
    <div className="todo-card" data-kind={kind}>
      <h4>{title} <span className="hint">{why}</span></h4>
      {sure.length > 1 && <p className="todo-all"><button onClick={() => void onChange(updates(sure), `已照建議改好 ${rows.toLocaleString()} 筆的「${field.name}」`, sure).catch(() => {})}>下面 {sure.length} 項都{kind === 'cleared' ? '改回原本的' : '照建議改'}（{rows.toLocaleString()} 筆）</button></p>}
      <ul>{items.slice(0, all ? undefined : FEW).map((item) => done.has(item.key) ? <DoneItem key={item.key} name={kind === 'spelling' ? `「${item.from}」` : titleOf(table, item.rows[0]!)} {...done.get(item.key)!} joy={joy(item.key)} /> : (
        <Item key={item.key} {...{ db, tables, table, field, other, kind, item }} now={now(item)} why={whyOf(suspect, field, item)} tip={tips.get(item.key)} lookup={lookup(item)} onTake={(t) => take(item, t)} asked={asking.has(item.key)} onAsk={(on) => onAsk(item.key, on)}
          onFix={() => onChange(updates([item]), fixed(item), [item])}
          onSave={(f, row, value) => onChange({ update: [{ id: row.id!, values: { [f.name]: value }, expect: { [f.name]: row.values[f.name] ?? null } }] }, `「${f.name}」${f.kind === 'link' || f.via ? '已改好' : `已改成「${textOf(f, value, { field: f.name, before: null, after: null, labels: {} })}」`}`, [item])}
          onRemove={(row, change, along) => onChange(change, `已刪掉「${titleOf(table, row)}」那一筆${along ? `和連著的 ${along.toLocaleString()} 筆` : ''}`, [item])}
          onRight={() => void onRight([item])} />
      ))}</ul>
      {items.length > FEW && <button className="link" onClick={() => setAll(!all)}>{all ? '收起' : `再看其他 ${(items.length - FEW).toLocaleString()} 項${hidden ? `（其中 ${hidden} 項助理查過）` : ''}`}</button>}
      {left.length > 1 && (all || items.length <= FEW) && <button className="link" onClick={() => void onRight(left)}>這 {left.length} 項都是對的</button>}
    </div>
  )
}

const titleOf = (table: Table, row: Row) => {
  const f = table.fields.find((x) => x.name === table.labelField)
  return (f && display(f, row)) || rowTitle(table, row)
}

/** 拿去問人時的一行。 */
function describe({ table, suspect, item }: { table: Table; suspect: Suspect; item: SuspectItem }, tip?: Suggestion) {
  const field = table.fields.find((f) => f.name === suspect.field)!, other = table.fields.find((f) => f.name === suspect.other)
  const code = (r: Row) => { const f = table.fields.find((x) => x.name !== table.labelField && x !== field && x.kind === 'text' && text(x, r)); return `${titleOf(table, r)}${f ? `（${f.name} ${text(f, r)}）` : ''}` }
  const row = item.rows[0]!, value = `「${field.name}」是「${text(field, row) || '空白'}」`
  const what = suspect.kind === 'repeat' ? `${item.rows.map(code).join('、')} 的${value}，重複了` : suspect.kind === 'order' && other ? `${code(row)} 的${value}，比「${other.name}」${text(other, row)} 還早` : suspect.kind === 'spelling' ? `「${field.name}」的「${item.from}」（${item.ids.length} 筆）和「${item.fix!.value}」是不是同一個` : suspect.kind === 'tug' ? `${code(row)} 的「${field.name}」，${item.past!.slice(-3).map((p) => `${short(p.by)}填「${textOf(field, p.after, p)}」`).join('，')}，請問以哪個為準` : suspect.kind === 'cleared' ? `${code(row)} 的「${field.name}」原本是「${textOf(field, item.past![0]!.before, item.past![0]!)}」，被 ${short(item.past!.at(-1)!.by)} 清空了，是故意的嗎` : suspect.kind === 'blank' || suspect.kind === 'missing' ? `${code(row)} 沒有填「${field.name}」` : `${code(row)} 的${value}，${whyOf(suspect, field, item) || '看起來不對'}`
  return `${table.name}：${what}${tip?.do === 'ask' ? `。${tip.basis}` : tip?.unseen || tip?.stray ? '。查不到依據，請問正確的是什麼？' : ''}`
}

const tipText = (table: Table, t: Suggestion) => { const f = table.fields.find((x) => x.name === t.field)!; return textOf(f, t.value ?? null, { field: f.name, before: null, after: null, labels: t.labels ?? {} }) }

/** 助理查到什麼、依據在哪裡，以及照它說的做。 */
function Tip({ db, table, tip, from, busy, onTake, onRight }: { db: string; table: Table; tip: Suggestion; /** 重複的時候，要說是改哪一筆。 */ from?: string; busy: boolean; onTake: () => void; onRight: () => void }) {
  return (
    <div className="todo-tip" data-do={tip.do}>
      <p><b>{tip.by}</b>{tip.do === 'fix' ? <>：{from && `${from}的`}「{tip.field}」應該是「<b>{tipText(table, tip)}</b>」</> : tip.do === 'right' ? '：這樣應該沒有錯' : '：查不到，要問人'}</p>
      <p>{tip.do !== 'ask' && <span className="hint">依據　</span>}{tip.basis}{tip.see.length > 0 && <span className="todo-see">　核對：{tip.see.map((s) => <a key={`${s.table} ${s.id}`} href={linkTo(db, s.table, s.id)} target="_blank" rel="noreferrer">{s.table}「{s.name}」</a>)}</span>}</p>
      {tip.stray && <p className="todo-why">依據寫的是「{tip.stray}」，不是這一筆，可能看錯了，請先打開核對。</p>}
      {tip.unseen && <p className="todo-why">依據的那幾筆裡沒有「{tipText(table, tip)}」，可能是它猜的，請先打開核對。</p>}
      {tip.do === 'fix' ? <button className={tip.unseen || tip.stray ? undefined : 'todo-fix'} disabled={busy} onClick={onTake}>改成「{tipText(table, tip)}」</button> : tip.do === 'right' && <button className="todo-fix" disabled={busy} onClick={onRight}>對，這樣沒有錯</button>}
    </div>
  )
}

const fixed = (i: SuspectItem) => i.fix!.label ? `已改回「${i.fix!.label}」` : `${i.ids.length > 1 ? `${i.ids.length.toLocaleString()} 筆` : ''}已改成「${/^-?\d+$/.test(i.fix!.value) && !i.fix!.sure ? num(i.fix!.value) : i.fix!.value}」`
const DoneItem = ({ name, text, undo, joy }: { name: string; text: string; undo: () => Promise<void>; joy: ReactNode }) => <li className="todo-over"><span>✓ {name}　{text}</span>{joy}<button className="link" onClick={() => void undo()}>復原</button></li>

function Title({ db, table, row, field }: { db: string; table: Table; row: Row; /** 要看的那一欄。 */ field?: string }) {
  return <a href={linkTo(db, table.name, row.id!, field)} title="打開這一筆">{titleOf(table, row)}</a>
}

const shown = (f: Field, v: string) => (f.kind === 'number' ? num(v) : f.kind === 'date' ? v.replaceAll('-', '/') : v)
const text = (f: Field, r: Row) => namedLink(f, r.values[f.name])?.name ?? (f.kind === 'person' && r.values[f.name] ? personName(f, display(f, r)) : f.kind === 'number' && !f.look && r.values[f.name] != null ? num(String(r.values[f.name])) : display(f, r))

/** 認得出是哪一筆的其他內容；圖片與檔案只剩網址或檔名，幫不上忙，不列。 */
function Context({ table, row, not = [] }: { table: Table; row: Row; not?: (string | undefined)[] }) {
  const list = table.fields.filter((f) => f.name !== table.labelField && !not.includes(f.name) && !(f.primaryKey && f.readonly) && !['checkbox', 'longtext', 'image', 'file'].includes(f.kind) && !pictureOf(f, row.values[f.name]) && text(f, row)).slice(0, 4)
  // 為什麼和別人不一樣，常常就寫在備註裡。
  const notes = table.fields.filter((f) => /備註|附註|說明|註記/.test(f.name) && !not.includes(f.name) && !list.includes(f) && text(f, row))
  return <p className="todo-context">{[...list, ...notes].map((f) => <span key={f.name}><span className="hint">{f.name}</span> {text(f, row)}</span>)}</p>
}

function Item({ db, tables, table, field, other, kind, item, now, why, tip, lookup, onTake, asked, onAsk, onFix, onSave, onRemove, onRight }: {
  db: string; tables: Table[]; table: Table; field: Field; other?: Field; kind: Suspect['kind']; item: SuspectItem; now: CellValue; why: string; tip?: Suggestion; lookup?: Lookup; onTake: (t: Suggestion) => Promise<void>; asked: boolean; onAsk: (on: boolean) => void
  onFix: () => Promise<void>; onSave: (f: Field, row: Row, value: CellValue) => Promise<void>; onRemove: (row: Row, change: Pick<Change, 'remove' | 'also' | 'forever'>, along: number) => Promise<void>; onRight: () => void
}) {
  const [editing, setEditing] = useState<{ field: Field; row: Row } | null>(null)
  const [removing, setRemoving] = useState<({ row: Row } & Attachment) | null>(null)
  const [busy, setBusy] = useState(false)
  const api = useApi()
  const box = useRef<HTMLLIElement>(null)
  const run = (what: () => Promise<void>) => { setBusy(true); void what().catch(() => {}).finally(() => { if (box.current) setBusy(false) }) }
  const edit = (f: Field, row: Row, label: string) => <button disabled={busy} onClick={() => setEditing({ field: f, row })}>{label}</button>
  const row = item.rows[0]
  if (!row) return null
  const many = kind === 'spelling' && item.ids.length > 1
  const cell = (f: Field) => linkTo(db, table.name, row.id!, f.name)
  const form = editing && <EditHere key={`${editing.field.name} ${editing.row.id}`} field={editing.field} row={editing.row} busy={busy} onCancel={() => setEditing(null)} onSave={(v) => run(() => onSave(editing.field, editing.row, v))} />
  const unknown = lookup && <button className="link" title="也算處理好，不用猜一個填上去；資料不會改" disabled={busy} onClick={() => run(() => lookup.mark(!lookup.given))}>{lookup.given ? '又查到了' : '查不到'}</button>
  const given = lookup?.given && <span className="todo-asked">有人查不到</span>
  const ask = <button className="link" title="只記在這裡，不會改到資料" disabled={busy} onClick={() => onAsk(!asked)}>{asked ? '不用問了' : '加進要問人的'}</button>
  const right = <button className="link" disabled={busy} onClick={onRight}>{kind === 'repeat' ? '沒有重複，都是對的' : kind === 'spelling' ? '本來就是兩種' : '這是對的'}</button>

  const twin = kind === 'repeat' && tip?.row ? item.rows.find((r) => r.id === tip.row) : undefined
  const said = tip && <Tip {...{ db, table, tip, busy, onRight }} from={twin && '這一筆'} onTake={() => run(() => onTake(tip))} />

  if (kind === 'repeat') {
    const differ = table.fields.filter((f) => f !== field && f.name !== table.labelField && !(f.primaryKey && f.readonly) && item.rows.some((r) => text(f, r) !== text(f, row)))
    const remove = async (r: Row) => setRemoving({ row: r, ...await api.attached(table.name, [r.id!]) })
    return (
      <li ref={box}><div className="todo-what"><b>{text(field, row)}</b><span>有 {item.rows.length} 筆</span></div>
        {item.rows.map((r) => (
          <div key={r.id} className="todo-twin"><Title db={db} table={table} row={r} field={field.name} /><p className="todo-context">{differ.filter((f) => f.kind !== 'longtext').slice(0, 5).map((f) => <span key={f.name}><span className="hint">{f.name}</span> {text(f, r) || '（空白）'}</span>)}</p>
            <span className="todo-acts">{edit(field, r, `改這筆的「${field.name}」`)}{table.can.delete && table.restorable && item.rows.every((x) => titleOf(table, x) === titleOf(table, r)) && <button disabled={busy} onClick={() => run(() => remove(r))}>刪掉這筆</button>}</span>
            {r === twin && said}{editing?.row === r && form}</div>
        ))}
        {!twin && said}
        <div className="todo-acts">{given}{asked && <span className="todo-asked">要問人</span>}{unknown}{ask}{tip?.do !== 'right' && right}</div>
        {removing && (removing.found.length || removing.unseen || removing.many
          ? <RemoveDialog table={table} tables={tables} rows={[removing.row]} found={removing.found} unseen={removing.unseen} many={removing.many} onClose={() => setRemoving(null)} onConfirm={(change, along) => onRemove(removing.row, change, along)} />
          : <ConfirmDialog title={`刪掉「${titleOf(table, removing.row)}」？`} action="刪掉這筆" onClose={() => setRemoving(null)} onConfirm={() => onRemove(removing.row, { remove: [removing.row.id!] }, 0)}
            text="沒有其他資料連到這一筆。刪掉之後可以復原。" />)}</li>
    )
  }
  return (
    <li ref={box}><div className="todo-body-of">
      <div className="todo-what">{many ? <span>「<b>{String(now)}</b>」{item.ids.length.toLocaleString()} 筆</span> : <><Title db={db} table={table} row={row} field={field.name} />
        {other && kind === 'order' && <span><span className="hint">{other.name}</span> <a href={cell(other)} title="到這一格"><b>{text(other, row)}</b></a></span>}
        {!item.past && <span><span className="hint">{field.name}</span> <a href={cell(field)} title="到這一格"><b>{text(field, row) || '（空白）'}</b></a></span>}</>}
        {item.past && <span className="todo-past">{item.past.map((p, i) => <span key={i}>{i === 0 && <><del>{textOf(field, p.before, p)}</del> → </>}{textOf(field, p.after, p)} <span className="hint">{short(p.by)} {day.format(new Date(p.at))}</span>{i < item.past!.length - 1 && ' → '}</span>)}</span>}
        {why && (many ? <span className="todo-why">{why}</span> : <a className="todo-why" href={cell(field)} title="到這一格">{why}</a>)}{given}{asked && <span className="todo-asked">要問人</span>}
        {kind === 'spelling' && <span className="hint">「{item.fix!.value}」有 {item.count!.toLocaleString()} 筆</span>}
        {kind === 'number' && item.usual && <span className="hint">{other && row.values[other.name] ? `${text(other, row)}多半` : '平常'}在 {num(item.usual[0])} 到 {num(item.usual[1])} 之間</span>}</div>
      {!many && <Context table={table} row={row} not={[field.name, kind === 'order' ? other?.name : undefined]} />}
      {said}</div>
      {form || (
        <div className="todo-acts">
          {item.fix && (!tip || (item.fix.sure && item.fix.value !== tip.value)) && <button className={item.fix.sure || item.past ? 'todo-fix' : undefined} title={item.fix.sure || item.past ? undefined : '這是猜的，確定才按'} disabled={busy} onClick={() => run(onFix)}>{item.past ? <>改回「{item.fix.label ?? shown(field, item.fix.value)}」</> : item.fix.sure ? <>{many ? `${item.ids.length.toLocaleString()} 筆都改成` : '改成'}「{shown(field, item.fix.value)}」</> : <>猜是「{shown(field, item.fix.value)}」，改成這個</>}</button>}
          {!many && (kind === 'order' && other ? <>{edit(other, row, `改「${other.name}」`)}{edit(field, row, `改「${field.name}」`)}</> : edit(field, row, item.fix || tip?.do === 'fix' ? '改成別的' : kind === 'blank' || kind === 'missing' ? '填上' : '自己改'))}
          {unknown}{ask}{tip?.do !== 'right' && right}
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
    <section aria-label="別人改了什麼"><h2>別人改了什麼 <span className="hint">{day.format(new Date(news.since))} 到現在，每改一次列一行，共 {rows.toLocaleString()} 筆。</span><button onClick={onSeen}>都看過了</button></h2>
      {news.tables.map(({ table: name, edits }) => {
        const table = tables.find((t) => t.name === name)
        if (!table) return null
        const people = [...new Set(edits.map((e) => `${short(e.by)} ${e.via ? viaText(e.via) : ''}`))], fields = [...new Set(edits.map((e) => e.field))], count = new Set(edits.map((e) => e.row)).size
        return (
          <div key={name} className="todo-card"><h4>{name} <span className="hint">{people.join('、')}改了 {count >= 300 ? '300 筆以上' : `${count} 筆`}的{fields.slice(0, 4).map((f) => `「${f}」`).join('')}{fields.length > 4 && `等 ${fields.length} 欄`}</span></h4>
            <ul className="todo-news">{edits.slice(0, open === name ? 100 : 3).map((e) => {
              const f = table.fields.find((x) => x.name === e.field)!
              return <li key={`${e.id} ${e.field}`}><a href={linkTo(db, name, e.row, e.field)}>{e.name || '未命名'}</a>的「{e.field}」<del>{textOf(f, e.before, e)}</del> → {textOf(f, e.after, e)} <span className="hint">{day.format(new Date(e.at))}　{short(e.by)}{e.via && ` ${viaText(e.via)}`}</span></li>
            })}</ul>
            {edits.length > 3 && <button className="link" onClick={() => setOpen(open === name ? '' : name)}>{open === name ? '收起' : `再看其他 ${Math.min(edits.length, 100) - 3} 項`}</button>}</div>
        )
      })}
    </section>
  )
}
