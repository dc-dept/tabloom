import { PRACTICE_PREFIX } from '../../../shared/learn/practice.ts'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { canGate, type Awaiting, type CellValue, type Deputy, type Gate, type GateConfig, type GateSetup, type Row, type Table } from '../../../shared/types.ts'
import { CHANGED, useApi } from '../api.ts'
import { useAiCells } from '../ai/AiCells.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { linkTo, todoHref } from '../ui/place.ts'
import { At, pictureOf } from '../row/pictures.tsx'
import { textOf, Was } from '../row/RowHistory.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 一次最多送出幾件決定，和伺服器收的一樣多。 */
const BATCH = 200
/** 先列這麼多件，其他的按一下才展開。 */
const FEW = 20
/** 同事改的多久看一次。 */
const EVERY = 60_000
const short = (email: string | null) => email?.split('@')[0] ?? '已經離開的同事'
const day = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** 可以同意的人，例如「小明或小華」。 */
export const whoText = ({ who }: Pick<Gate, 'who'>) => { const all = who.map(short); return all.length > 2 ? ` ${all.slice(0, 2).join('、')} 等 ${all.length} 人其中一位` : all.length ? ` ${all.join(' 或 ')} ` : '管理者' }

/** 送出之後說的話。some 是另外有直接存好的。 */
export const sentText = (count: number, some: boolean, gate: Gate | undefined) => `${some ? '能直接改的存好了；要同意的' : ''}已送出${count > 1 ? ` ${count.toLocaleString()} 筆` : ''}，等${gate ? whoText(gate) : '負責人'}同意才會生效`

/** 新增要先經過同意時，沒辦法馬上拿來用。 */
export const holdsNew = (table: Table | undefined) => !!table?.gate?.holds && table.gate.add

interface Waiting { list: Awaiting[]; more: boolean }
const NONE: Waiting = { list: [], more: false }
/** seen 是看過的退回，不再算在左邊的件數裡。 */
const WaitingContext = createContext<Waiting & { seen: string[]; onSeen: (ids: string[]) => void }>({ ...NONE, seen: [], onSeen: () => {} })
const seenKey = (db: string) => `tabloom:returned:${db}`

/** 還在等同意的修改，整個畫面共用一份。沒有設定的資料庫不讀。 */
export function WaitingProvider({ db, tables, children }: { db: string; tables: Table[]; children: ReactNode }) {
  const api = useApi()
  const on = tables.some((t) => t.gate)
  const [waiting, setWaiting] = useState(NONE)
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(seenKey(db)) ?? '[]') as string[] } catch { return [] } })
  const onSeen = useCallback((ids: string[]) => { setSeen(ids); localStorage.setItem(seenKey(db), JSON.stringify(ids)) }, [db])
  useEffect(() => {
    if (!on) return setWaiting(NONE)
    let live = true, turn = 0
    const load = () => { const mine = ++turn; api.proposals().then((r) => { if (live && mine === turn) setWaiting(r) }, () => {}) }
    const look = () => { if (document.visibilityState === 'visible') load() }
    load()
    const timer = setInterval(look, EVERY)
    addEventListener(CHANGED, load)
    addEventListener('focus', load)
    return () => { live = false; clearInterval(timer); removeEventListener(CHANGED, load); removeEventListener('focus', load) }
  }, [api, on, tables])
  const shared = useMemo(() => ({ ...waiting, seen, onSeen }), [waiting, seen, onSeen])
  return <WaitingContext value={shared}>{children}</WaitingContext>
}
export const useWaiting = () => useContext(WaitingContext)

export const toApprove = (list: Awaiting[], table?: string) => list.filter((p) => p.approve && p.state === 'waiting' && (table === undefined || p.table === table))

/** 一格一格標出在等什麼；key 是「編號\n欄位」，整筆要刪除的只有「編號」。 */
export interface Mark { text: string; title: string; /** AI 想改、等我自己按「對」的。 */ ai?: true }
export function useWaitingCells(table: Table): ReadonlyMap<string, Mark> {
  const { list } = useWaiting(), fromAi = useAiCells()
  return useMemo(() => {
    const cells = new Map<string, Mark>()
    for (const p of list) {
      if (p.table !== table.name || p.state !== 'waiting' || p.row === null) continue
      const add = (key: string, text: string, title: string) => { const was = cells.get(key); cells.set(key, was ? { text: `${was.text}、${text}`, title: `${was.title}；${title}` } : { text, title }) }
      const by = p.mine ? '你' : `${short(p.by)}`
      if (p.action === 'del') add(p.row, '等同意刪除', `${by} 想刪除這一筆，等負責人同意`)
      for (const e of p.edits) {
        const f = table.fields.find((x) => x.name === e.field), to = f && p.open ? `「${textOf(f, e.after, e) || '空白'}」` : ''
        add(`${p.row}\n${e.field}`, to ? `等同意：${to.slice(1, -1)}` : '等同意', `${by} 想改${to && `成${to}`}，等負責人同意`)
      }
    }
    for (const { change, rows } of fromAi) if (change.table === table.name) for (const r of rows) for (const e of r.stale ? [] : r.edits) {
      const f = table.fields.find((x) => x.name === e.field)
      if (f) cells.set(`${r.id}\n${e.field}`, { text: `AI 想改成：${textOf(f, e.after, e)}`, title: `「${change.key}」想改成「${textOf(f, e.after, e)}」，還沒改，等你按「對」`, ai: true })
    }
    return cells
  }, [list, table, fromAi])
}
export const WaitingMark = ({ at }: { at: Mark | undefined }) => at ? <span className="waiting" data-ai={at.ai} title={at.title}>{at.text}</span> : null

const names = (fields: string[]) => fields.length > 3 ? `${fields.slice(0, 3).map((f) => `「${f}」`).join('')}等 ${fields.length} 欄` : fields.map((f) => `「${f}」`).join('')

/** 表格上面的一行：改了會不會馬上生效，以及有幾件在等。 */
export function GateNote({ db, table }: { db: string; table: Table }) {
  const { list } = useWaiting(), { gate } = table
  if (!gate) return null
  const mine = list.filter((p) => p.table === table.name && p.mine && p.state === 'waiting').length, todo = toApprove(list, table.name).length
  const own = table.fields.filter((f) => !f.readonly && canGate(f)), every = own.every((f) => gate.fields.includes(f.name)), held = own.filter((f) => gate.fields.includes(f.name)).map((f) => f.name)
  const what = [held.length > 0 && (every ? '修改' : `改${names(held)}`), gate.add && '新增', gate.del && (table.can.delete || gate.approve) && '刪除'].filter(Boolean).join('、')
  if (!gate.holds) return todo > 0 ? <p className="banner" role="status">這張表有 {todo.toLocaleString()} 件修改等你同意。<a href={todoHref(db)}>去看</a></p>
    : gate.approve && what && <p className="tip">同事{what}要先經過同意；你改的直接生效。</p>
  return what && <p className="tip">{what}要等{whoText(gate)}同意才會生效{!every && '，其他欄位直接存'}。{mine > 0 && <a className="link" href={todoHref(db)}>你有 {mine.toLocaleString()} 件在等</a>}</p>
}

/** 想改成什麼。 */
function Edits({ table, item }: { table: Table; item: Awaiting }) {
  if (item.action === 'del') return null
  const text = (name: string, v: CellValue, e: Awaiting['edits'][number]) => { const f = table.fields.find((x) => x.name === name); if (f && v && (f.kind === 'file' || pictureOf(f, v))) return <Was field={f} v={v} edit={e} />; return (f && textOf(f, v, e)) || '空白' }
  const shown = item.action === 'add' ? item.edits.filter((e) => e.after !== null && e.after !== '' && e.after !== false) : item.edits
  return (
    <At table={table.name} row={item.gone ? null : item.row} asked={item.state === 'waiting' ? item.id : undefined}><dl className="asked-edits">{shown.map((e) => (
      <div key={e.field}><dt>{e.field}</dt>
        <dd>{item.action === 'edit' && <><s>{text(e.field, e.before, e)}</s> → </>}<b>{text(e.field, e.after, e)}</b>
          {'was' in e && <span className="todo-why">送出的時候是「{text(e.field, e.was ?? null, e)}」，後來又被改過。</span>}</dd></div>
    ))}</dl></At>
  )
}

const isStale = (p: Awaiting) => !!p.gone || p.edits.some((e) => 'was' in e)
const what = (p: Awaiting) => p.action === 'add' ? '新增一筆' : p.action === 'del' ? '刪除' : '修改'

/** 處理一件。同意的人看過現在的內容，才會蓋掉後來的修改。 */
function useDecide() {
  const api = useApi()
  const [left, setLeft] = useState<{ id: string; why: string }[]>([])
  const run = useCallback(async (items: Awaiting[], ok: boolean, reason?: string) => {
    setLeft([])
    const missed: { id: string; why: string }[] = []
    for (let at = 0; at < items.length; at += BATCH) {
      const part = items.slice(at, at + BATCH)
      const r = await api.decide(part.map((p) => ({ id: p.id, version: p.version, ...(ok && items.length === 1 && p.action === 'edit' && { seen: Object.fromEntries(p.edits.map((e) => [e.field, e.before])) }) })), ok, reason)
      missed.push(...r.left)
    }
    setLeft(missed)
    return items.length - missed.length
  }, [api])
  return { run, left }
}

const Refuse = ({ who, busy, onSend, onClose }: { who: string; busy: boolean; onSend: (why: string) => void; onClose: () => void }) => {
  const [why, setWhy] = useState('')
  return (
    <div className="report-form">
      <label>為什麼退回？<textarea rows={2} maxLength={1000} autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder="例如：請先和客戶確認" /></label>
      <div className="actions"><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={busy || !why.trim()} onClick={() => onSend(why.trim())}>退回給 {who}</button></div>
    </div>
  )
}

/** 一件等我同意的。 */
function ToApprove({ db, table, item, why, named = true, picked, onPick, onDone }: { db: string; table: Table; item: Awaiting; /** 剛才一起同意時沒有成功的原因。 */ why?: string; /** 已經打開那一筆時不必再說是哪一筆。 */ named?: boolean; picked?: boolean; onPick?: (on: boolean) => void; onDone?: (text: string) => void }) {
  const [refusing, setRefusing] = useState(false)
  const { run } = useDecide()
  const sender = !item.by && item.table.startsWith(PRACTICE_PREFIX) ? '練習的同事' : short(item.by)
  const act = useAction(async (ok: boolean, reason?: string) => { await run([item], ok, reason); onDone?.(ok ? '已同意，表上改好了' : `已退回給 ${sender}`) }, () => {})
  const title = item.label ?? (item.gone ? '已經刪除的一筆' : '')
  return (
    <div className="asked">
      <div className="asked-head">
        {onPick && <input type="checkbox" aria-label={`選取${sender}要${what(item)}的「${title}」`} checked={!!picked} onChange={(e) => onPick(e.target.checked)} />}
        <span>{sender} 想{what(item)}{named && title && (item.row && !item.gone ? <a href={linkTo(db, item.table, item.row)}>「{title}」</a> : `「${title}」`)}{!named && item.action === 'del' && '這一筆'} <span className="hint">{day.format(new Date(item.at))}</span></span>
        <span className="ask-actions"><button type="button" className="primary" disabled={act.busy || !!item.gone} onClick={() => act.run(true)}>{isStale(item) && !item.gone ? '還是要改' : '同意'}</button>
          <button type="button" disabled={act.busy} aria-expanded={refusing} onClick={() => setRefusing(!refusing)}>退回</button></span>
      </div>
      <Edits table={table} item={item} />
      {item.gone && <p className="todo-why">這一筆已經被刪除，只能退回。</p>}
      {(act.error || why) && <p className="error" role="alert">{act.error || why}</p>}
      {refusing && <Refuse who={sender} busy={act.busy} onSend={(reason) => act.run(false, reason)} onClose={() => setRefusing(false)} />}
    </div>
  )
}

/** 我送出的一件：還在等、退回了，還是已經同意。 */
function Mine({ db, table, item, named = true }: { db: string; table: Table; item: Awaiting; named?: boolean }) {
  const api = useApi()
  const take = useAction(async () => { await api.withdrawProposal(item.id) }, () => {})
  const title = item.label ?? (item.gone ? '已經刪除的一筆' : '')
  return (
    <div className="asked">
      <div className="asked-head">
        <span>{what(item)}{named && title && (item.row && !item.gone ? <a href={linkTo(db, item.table, item.row)}>「{title}」</a> : `「${title}」`)} <span className="hint">{day.format(new Date(item.at))}</span></span>
        {item.state === 'waiting' ? <span className="ask-actions"><span className="hint">等{table.gate ? whoText(table.gate) : '負責人'}同意</span><button type="button" disabled={take.busy} onClick={take.run}>收回</button></span>
          : <b data-state={item.state}>{item.state === 'done' ? `✓ ${short(item.decider)} 同意了` : item.decider ? `${short(item.decider)} 退回了` : '沒有生效'}</b>}
      </div>
      {item.reason && <p className="notice warn">{item.reason}</p>}
      <Edits table={table} item={item} />
      {take.error && <p className="error" role="alert">{take.error}</p>}
    </div>
  )
}

/** 「要處理的」裡等我同意的，可以一次處理很多件。 */
export function ApproveList({ db, tables }: { db: string; tables: Table[] }) {
  const { list, more } = useWaiting(), all = toApprove(list)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState(false)
  const [refusing, setRefusing] = useState(false)
  const [said, setSaid] = useState('')
  const { run, left } = useDecide()
  // 後來又被改過的要一件一件看，不能跟著一起同意。
  const easy = all.filter((p) => !isStale(p)), chosen = easy.filter((p) => picked.has(p.id))
  const act = useAction(async (ok: boolean, reason?: string) => {
    const done = await run(chosen, ok, reason)
    setPicked(new Set()); setRefusing(false)
    setSaid(`${ok ? '已同意' : '已退回'} ${done.toLocaleString()} 件${done < chosen.length ? `，有 ${chosen.length - done} 件沒有成功，原因寫在下面` : ''}`)
  }, () => {})
  if (!all.length && !said) return null
  const shown = open ? all : all.filter((p, i) => i < FEW || p.table.startsWith(PRACTICE_PREFIX)), people = [...new Set(chosen.map((p) => short(p.by)))]
  return (
    <section aria-label="等你同意的"><h2>等你同意的{all.length > 0 && <span className="hint"> {all.length.toLocaleString()} 件。同意之前，表上都還是原本的內容。</span>}{!all.length && <span className="hint"> 都處理完了</span>}</h2>
      {easy.length > 1 && (
        <div className="asked-all">
          <label className="toggle"><input type="checkbox" checked={chosen.length === easy.length} onChange={(e) => setPicked(new Set(e.target.checked ? easy.map((p) => p.id) : []))} />全選{easy.length < all.length ? `（${all.length - easy.length} 件後來又有人改過，要一件一件看）` : ''}</label>
          <button className="primary" disabled={!chosen.length || act.busy} onClick={() => act.run(true)}>{act.busy ? '處理中…' : chosen.length ? `同意選取的 ${chosen.length.toLocaleString()} 件` : '同意選取的'}</button>
          <button disabled={!chosen.length || act.busy} onClick={() => setRefusing(!refusing)}>退回選取的</button>
        </div>
      )}
      {refusing && chosen.length > 0 && <Refuse who={people.length > 2 ? `${people.length} 位同事` : people.join('和')} busy={act.busy} onSend={(reason) => act.run(false, reason)} onClose={() => setRefusing(false)} />}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {tables.map((t) => { const here = shown.filter((p) => p.table === t.name); return here.length > 0 && (
        <div key={t.name} className="todo-card" data-practice={t.practice?.part}><h4>{t.name}</h4>
          {here.map((p) => <ToApprove key={p.id} db={db} table={t} item={p} why={left.find((l) => l.id === p.id)?.why} onDone={(text) => setSaid(text)}
            {...(easy.length > 1 && !isStale(p) && { picked: picked.has(p.id), onPick: (on: boolean) => { const next = new Set(picked); if (on) next.add(p.id); else next.delete(p.id); setPicked(next) } })} />)}</div>
      ) })}
      {all.length > FEW && <button className="link" onClick={() => setOpen(!open)}>{open ? '收起' : `再看其他 ${(all.length - FEW).toLocaleString()} 件`}</button>}
      {more && <Hint>還有更多，處理掉一些就會接著出現。</Hint>}
      {/* 寫在最下面，接著要按的那一件才不會往下跳。 */}
      {said && <Hint className="notice" role="status">{said}。</Hint>}
    </section>
  )
}

/** 「要處理的」裡我送出的；14 天內有結果的也列著。 */
export function SentList({ db, tables }: { db: string; tables: Table[] }) {
  const { list, onSeen } = useWaiting(), [open, setOpen] = useState(false)
  const order = { refused: 0, waiting: 1, done: 2 }, mine = list.filter((p) => p.mine).sort((a, b) => order[a.state] - order[b.state] || Number(b.id) - Number(a.id))
  const back = mine.filter((p) => p.state === 'refused').map((p) => p.id).join()
  useEffect(() => { if (back) onSeen(back.split(',')) }, [back, onSeen])
  if (!mine.length) return null
  const shown = open ? mine : mine.slice(0, FEW), n = mine.filter((p) => p.state === 'waiting').length
  return (
    <section aria-label="你送出的"><h2>你送出的 <span className="hint">{n ? `${n.toLocaleString()} 件還在等同意` : '都有結果了'}</span></h2>
      {tables.map((t) => { const here = shown.filter((p) => p.table === t.name); return here.length > 0 && <div key={t.name} className="todo-card"><h4>{t.name}</h4>{here.map((p) => <Mine key={p.id} db={db} table={t} item={p} />)}</div> })}
      {mine.length > FEW && <button className="link" onClick={() => setOpen(!open)}>{open ? '收起' : `再看其他 ${(mine.length - FEW).toLocaleString()} 件`}</button>}
    </section>
  )
}

/** 打開一筆時：這一筆有什麼在等，能同意的人直接按。 */
export function RowWaiting({ db, table, row, onDone }: { db: string; table: Table; row: Row; onDone: (text: string) => void }) {
  const here = useWaiting().list.filter((p) => p.table === table.name && p.row === row.id && p.state === 'waiting')
  if (!here.length) return null
  return (
    <div className="row-reports" role="group" aria-label="等同意的修改">
      {here.map((p) => p.approve ? <ToApprove key={p.id} db={db} table={table} item={p} named={false} onDone={onDone} /> : p.mine ? <Mine key={p.id} db={db} table={table} item={p} named={false} />
        : <Hint key={p.id}>{short(p.by)} 送出了{p.action === 'del' ? '刪除這一筆' : `${names(p.edits.map((e) => e.field))}的修改`}，等負責人同意。</Hint>)}
    </div>
  )
}

type Draft = GateConfig & { off: boolean }
const ALL: Draft = { off: false, fields: 'all', add: true, del: true, only: null, people: [] }

/** 每一種修改都要同意，也沒有另外指定誰。 */
const isPlain = (c: GateConfig) => c.fields === 'all' && c.add && c.only === null && !c.people.length

/** 這張表有多重要：一般的直接改，重要的負責人同意後才會改。要細分欄位或指定誰同意時才展開。 */
export function GateDialog({ table, field, onClose, onDone }: { table: Table; /** 從那一欄的選單打開的，先勾好。 */ field?: string; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const [setup, setSetup] = useState<GateSetup | null>(null)
  const [draft, setDraft] = useState<Draft>({ ...ALL, off: !field })
  const [more, setMore] = useState(!!field)
  const [error, setError] = useState('')
  useEffect(() => { api.gate(table.name).then((s) => { setSetup(s); const now = s.config ? { ...s.config, off: false } : field ? { ...ALL, fields: [] } : { ...ALL, off: true }; if (s.config && !isPlain(s.config)) setMore(true); setDraft(field && now.fields !== 'all' && !now.fields.includes(field) ? { ...now, fields: [...now.fields, field] } : now) }, (e: Error) => setError(e.message)) }, [api, table.name, field])
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const { off, fields, add, del, only, people } = draft
  const own = table.fields.filter((f) => !f.readonly && !f.primaryKey && canGate(f)), some = fields !== 'all'
  const nothing = some && !fields.length && !add && !del
  const save = useAction(async () => {
    if (off && !setup?.config) return
    await api.saveGate(table.name, off ? { fields: [], add: false, del: false, only: null, people: [] } : { fields, add, del: del || !some || fields.length > 0, only, people })
    await onDone(off ? '改成一般了，修改會直接生效' : `設定好了，同事${[some ? fields.length > 0 && `改${names(fields)}` : '修改', add && '新增'].filter(Boolean).join('、') || '刪除'}要先經過同意`)
  }, onClose)
  const members = setup?.members ?? [], always = members.filter((m) => m.always)
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id))
  return (
    <Dialog use="gate" title={`「${table.name}」有多重要`} onClose={onClose}>
      <form className="gate-form" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        {/* 讀到原本的設定以前不能選，不然選好的會被蓋掉。 */}
        <fieldset className="rule-kinds" disabled={!setup}><legend className="unseen">重要程度</legend>
          <label className="toggle"><input type="radio" name="level" checked={off} onChange={() => set({ off: true })} /><span><strong>一般</strong><span className="hint">能改的人直接改，改完通知負責人。</span></span></label>
          <label className="toggle"><input type="radio" name="level" checked={!off} onChange={() => set({ off: false })} /><span><strong>重要</strong><span className="hint">負責人同意後才會改，AI 和匯入也一樣。</span></span></label>
        </fieldset>
        {!off && !more && <button type="button" className="link" onClick={() => setMore(true)}>只管其中幾欄、誰可以同意</button>}
        {!off && more && <>
          <fieldset className="rule-kinds" disabled={!setup}><legend>哪些修改要先同意</legend>
            <label className="toggle"><input type="radio" name="gate" checked={!some} onChange={() => set({ fields: 'all' })} />每一欄都要</label>
            <label className="toggle"><input type="radio" name="gate" checked={some} onChange={() => set({ fields: some ? fields : [] })} />只有這幾欄</label>
            {some && <div className="picks">{own.map((f) => <label className="toggle" key={f.name}><input type="checkbox" checked={fields.includes(f.name)} onChange={(e) => set({ fields: toggle(fields, f.name, e.target.checked) })} />{f.name}</label>)}</div>}
            <label className="toggle"><input type="checkbox" checked={add} onChange={(e) => set({ add: e.target.checked })} />新增一筆也要</label>
            {!add && (some && fields.length > 0 || !some) && <Hint>沒有勾的話，新增時可以自己填這幾欄。</Hint>}
            {some && !fields.length ? <label className="toggle"><input type="checkbox" checked={del} onChange={(e) => set({ del: e.target.checked })} />刪除一筆也要</label>
              : <Hint>刪除一筆也要同意，不然刪掉再重新新增就能繞過。</Hint>}
          </fieldset>
          <fieldset className="rule-kinds" disabled={!setup}><legend>誰改的要先同意</legend>
            <label className="toggle"><input type="radio" name="gate-who" checked={only === null} onChange={() => set({ only: null })} />每個人，除了下面可以同意的人</label>
            <label className="toggle"><input type="radio" name="gate-who" checked={only !== null} onChange={() => set({ only: only ?? [] })} />只有這幾位</label>
            {only !== null && <div className="picks">{members.filter((m) => !m.always).map((m) => <label className="toggle" key={m.id}><input type="checkbox" checked={only.includes(m.id)} disabled={people.includes(m.id)} onChange={(e) => set({ only: toggle(only, m.id, e.target.checked) })} />{m.email}</label>)}</div>}
          </fieldset>
          <fieldset className="rule-kinds"><legend>誰可以同意</legend>
            <Hint>負責人一定可以；勾起來的是代理人，任何一位同意就生效。他們自己改的會直接生效。</Hint>
            <div className="picks">
              {always.map((m) => <label className="toggle" key={m.id}><input type="checkbox" checked disabled />{m.email}<span className="hint">管理這張表，一定可以</span></label>)}
              {members.filter((m) => !m.always).map((m) => <label className="toggle" key={m.id}><input type="checkbox" checked={people.includes(m.id) && !m.why} disabled={!!m.why} onChange={(e) => set({ people: toggle(people, m.id, e.target.checked), ...(e.target.checked && only && { only: only.filter((x) => x !== m.id) }) })} />{m.email}{m.why && <span className="hint">{m.why}</span>}</label>)}
            </div>
          </fieldset>
        </>}
        {!off && !!setup?.accounts && only === null && <p className="notice warn">給其他程式用的帳號也不能直接改這些內容，寫入時會被擋下。</p>}
        {(error || save.error) && <p className="error" role="alert">{error || save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !setup || (!off && (nothing || only?.length === 0))}>{save.busy ? '儲存中…' : '儲存'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 負責人自己指定誰能代他同意；哪些修改要同意還是管理者決定。 */
export function DeputyDialog({ table, onClose, onDone }: { table: Table; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const [list, setList] = useState<Deputy[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.deputies(table.name).then(setList, (e: Error) => setError(e.message)) }, [api, table.name])
  const save = useAction(async () => {
    const on = list!.filter((d) => d.on)
    await api.saveDeputies(table.name, on.map((d) => d.id))
    await onDone(on.length ? `${on.map((d) => short(d.email)).join('、')} 也能同意「${table.name}」的修改了` : '沒有代理人了，由你和管理者同意')
  }, onClose)
  return (
    <Dialog title={`誰能代我同意「${table.name}」的修改`} onClose={onClose}>
      <form className="gate-form" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>你和代理人任何一位同意就生效。代理人自己改的會直接生效。</Hint>
        {list?.length === 0 && <p>現在沒有別人能改這張表，也看得到全部的內容。</p>}
        {!!list?.length && <div className="picks">{list.map((d) => <label className="toggle" key={d.id}><input type="checkbox" checked={d.on} onChange={(e) => setList(list.map((x) => x.id === d.id ? { ...x, on: e.target.checked } : x))} />{d.email}</label>)}</div>}
        {(error || save.error) && <p className="error" role="alert">{error || save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !list?.length}>{save.busy ? '儲存中…' : '儲存'}</button>
        </div>
      </form>
    </Dialog>
  )
}
