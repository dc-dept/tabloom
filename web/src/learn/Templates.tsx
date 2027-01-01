import { useEffect, useMemo, useRef, useState } from 'react'
import { bareName, mainTable, SAMPLE_PREFIX, TEMPLATE_GROUPS, TEMPLATES, TRIES, TRY_KINDS, type Again, type Samples, type Template, type Pic, type TryAt } from '../../../shared/learn/templates.ts'
import type { Change, Table, View, ViewKind } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { Audience, FIRST, stageBody, type NewStage } from '../access/Audience.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { forgetChange, forgetFor, recordFor } from '../row/history.ts'
import { go } from '../ui/place.ts'
import { SimilarNote, useSimilarAny } from '../table/Similar.tsx'
import { Sketch } from './Sketch.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const KIND: Record<ViewKind, [Pic, string]> = { grid: ['remind', '清單'], kanban: ['kanban', '看板'], calendar: ['calendar', '日曆'], timeline: ['gantt', '甘特圖'], gallery: ['gallery', '圖庫'], chart: ['bars', '圖表'], overview: ['report', '報告'], form: ['form', '表單'], across: ['across', '跨表'], wide: ['wide', '寬表'] }
/** 每一種畫面一張小圖；會提醒的清單說成提醒，那才是它的用處。 */
const shows = (t: Template) => [...new Map(t.tables.flatMap((x) => x.views).flatMap((v): [string, Pic][] => (v.config.remind ? [['提醒', 'remind']] : v.kind === 'grid' ? [] : [[KIND[v.kind][1], KIND[v.kind][0]]])))]

/** 每個空格分開的字都要找得到。 */
const matches = (t: Template, text: string) => {
  const all = [t.name, t.group, t.about, t.words, ...t.gives, ...t.tables.flatMap((x) => [x.name, ...x.fields.map((f) => f.name)])].join(' ').toLowerCase()
  return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => all.includes(w))
}

const tryMatches = (t: TryAt, text: string) => {
  const all = [t.what, t.how, t.view ?? '', t.template.name].join(' ').toLowerCase()
  return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => all.includes(w))
}

/** 從這個範本建立過、範例還在的那張表。 */
export const madeOf = (tables: Table[], name: string) => tables.find((x) => x.sampled && x.name.startsWith(SAMPLE_PREFIX) && bareName(x.name) === name)

/** 首頁直接看得到的幾種；挑的時候也排在最前面。 */
const FRONT = ['甘特圖', '看板', '報告', '日曆', '圖庫與圖片', '自動計算']
const rank = (t: TryAt) => (FRONT.indexOf(t.what) + 1 || FRONT.length + 1)
const SORTED = TRIES.toSorted((a, b) => rank(a) - rank(b))

type By = '用途' | '功能'

/** 挑一個做好的範本：左邊只列名稱，選了才看內容。想試某一種功能的，改成照功能找。 */
export function TemplatesDialog({ db, manager, tables, start, onClose, onUse, onOpen }: {
  db: string; manager: string | null; tables: Table[]; /** 先選好哪一種功能；空的是還沒選，但要照功能找。 */ start?: string; onClose: () => void
  /** at 是要試的功能在哪張表、哪個畫面，寫的是範本裡的名稱。 */
  onUse: (template: string, stage: ReturnType<typeof stageBody>, at?: { table: string; view?: string }) => Promise<void>
  onOpen: (table: string, view?: string) => void
}) {
  const [by, setBy] = useState<By>(start !== undefined ? '功能' : '用途')
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<Template | TryAt | null>(() => TRIES.find((t) => t.what === start) ?? null)
  const [stage, setStage] = useState<NewStage>(FIRST)
  const found = useMemo((): (Template | TryAt)[] => (by === '用途' ? TEMPLATES.filter((t) => matches(t, text)) : SORTED.filter((t) => tryMatches(t, text))), [by, text])
  // 手機放不下兩欄，選了就只看那一個；畫面夠寬時先打開第一個，不會空著一半。
  const roomy = matchMedia('(min-width: 700px)').matches
  const shown = picked && found.includes(picked) ? picked : roomy || (text && found.length === 1) ? found[0] ?? null : null
  const trying = shown && 'what' in shown ? shown : null, template = trying ? trying.template : shown as Template | null
  const { error, busy, run } = useAction(() => { if (trying) startTry(trying.what); return onUse(template!.id, stageBody(stage), trying ? { table: trying.table.name, view: trying.view } : undefined) }, onClose)
  const made = template && madeOf(tables, (trying?.table ?? mainTable(template)).name)
  // 建立過的還能再建一組，所以一樣提醒；範本自己建的表不算。
  const alike = useSimilarAny(template?.tables.map((t) => ({ name: t.name, fields: t.fields.map((f) => f.name) })) ?? [], tables)
  const open = () => { if (trying) startTry(trying.what); onClose(); onOpen(made!.name, trying?.view && made!.views.find((v) => v.name === trying.view)?.id) }
  const groups = by === '用途' ? TEMPLATE_GROUPS : TRY_KINDS
  const swap = (to: By) => { setBy(to); setPicked(null); setText('') }
  return (
    <Dialog title={by === '用途' ? '你想管理什麼？' : '你想試哪一種功能？'} use="template" wide onClose={onClose}>
      <div className="templates" data-open={!!shown}>
        <div className="template-list">
          <div className="shapes" role="group" aria-label="怎麼找範本">
            {(['用途', '功能'] as const).map((b) => <button key={b} type="button" aria-pressed={by === b} onClick={() => swap(b)}>依{b}找</button>)}
          </div>
          <input autoFocus={roomy} type="search" aria-label="找範本" placeholder={by === '用途' ? '例如：借東西、客戶、請款' : '例如：甘特圖、提醒、附件'} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="template-names">
            {groups.map((g) => {
              const list = found.filter((t) => ('what' in t ? t.kind : t.group) === g)
              return list.length > 0 && (
                <section key={g} aria-label={g}>
                  <h3>{g}</h3>
                  {list.map((t) => { const name = 'what' in t ? t.what : t.name; return <button key={name} type="button" aria-pressed={t === shown} onClick={() => setPicked(t)}><Sketch pic={t.pic} />{name}</button> })}
                </section>
              )
            })}
            {!found.length && <p className="hint">沒有這種{by === '用途' ? '範本' : '功能'}。<button type="button" className="link" onClick={() => setText('')}>看全部</button></p>}
          </div>
        </div>
        {shown && template && (
          <div className="template-detail" key={trying?.what ?? template.id}>
            {!roomy && <button type="button" className="link" onClick={() => { setPicked(null); setText('') }}>‹ 看其他{by === '用途' ? '範本' : '功能'}</button>}
            <Sketch pic={shown.pic} />
            <h3>{trying?.what ?? template.name}</h3>
            <SimilarNote db={db} alike={alike} onLeave={onClose} />
            {trying ? <p>{trying.how}</p> : (
              <>
                <ul>{template.gives.map((g) => <li key={g}>{g}</li>)}</ul>
                <div className="template-shows" aria-label="附上的畫面">{shows(template).map(([name, pic]) => <span key={name}><Sketch pic={pic} />{name}</span>)}</div>
              </>
            )}
            <p className="template-tables" aria-label={`會建立 ${template.tables.length} 張表`}>{template.tables.map((t) => <span key={t.name}>{SAMPLE_PREFIX}{t.name}</span>)}</p>
            {!trying && template.limits && <p className="notice warn">{template.limits}</p>}
            {made ? <p className="hint">已經建立過。<button type="button" className="link" disabled={busy} onClick={run}>再建一組</button></p>
              : <Audience db={db} manager={manager} stage={stage} onChange={setStage} />}
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>取消</button>
        {made ? <button type="button" className="primary" disabled={busy} onClick={open}>打開來試</button>
          : <button className="primary" disabled={busy || !shown} onClick={run}>{busy ? '正在建立…' : trying ? '建立範本來試' : '用這個範本'}</button>}
      </div>
    </Dialog>
  )
}

const count = (s: Samples) => s.tables.reduce((n, t) => n + t.ids.length, 0)
const listed = (rows: { label: string | null }[]) => rows.slice(0, 3).map((r) => `「${r.label ?? '沒有名稱'}」`).join('') + (rows.length > 3 ? `等 ${rows.length} 筆` : '')

type Done = (text: string, undo: () => Promise<unknown>, /** 這張表改成什麼名稱。 */ to?: string) => Promise<void>
/** 最近試的是哪一種；換畫面時元件會重建，所以放在外面。 */
let lastTried: string | null = null
export const startTry = (what: string) => { lastTried = what }

/** 從範本建立的表格上方：說明這些是範例，看完一鍵清掉。 */
export function SamplesBar({ table, tables, db, view, version, onChanged, onAgain, reload, onError, onFound }: {
  table: Table; tables: Table[]; db: string; /** 正在看的畫面；沒有就是全部資料。 */ view: View | null; /** 內容改變時重新看還剩哪些。 */ version: number; onChanged: Done; /** 整組換成新的了，to 是換過之後同一張、同名的畫面。 */ onAgain: (to: { table: string; view?: string }, olds: string[], now: Again & { table: string }) => Promise<void>; reload: () => Promise<unknown>; onError: (e: Error) => void; /** 還有沒有範例；有的時候先不建議別的。 */ onFound: (found: boolean) => void
}) {
  const api = useApi()
  const [samples, setSamples] = useState<Samples | null>(null)
  const [open, setOpen] = useState<'clear' | 'again' | 'drop' | null>(null)
  const [tried, setTried] = useState<string | null>(lastTried)
  useEffect(() => {
    const abort = new AbortController()
    api.samples(table.name, false, abort.signal).then((s) => { setSamples(s); onFound(!!s) }, (e: Error) => { if (!abort.signal.aborted) onError(e) })
    return () => abort.abort()
  }, [api, table.name, version])
  if (!samples) return null
  const template = TEMPLATES.find((t) => t.id === samples.template)
  const tries = template?.tables.find((t) => t.name === bareName(table.name))?.tries ?? []
  const trying = tries.find((t) => t.what === tried && (!t.view || t.view === view?.name)) ?? (view && tries.find((t) => t.view === view.name))
  const others = samples.tables.filter((t) => t.name !== table.name).map((t) => t.name)
  return (
    <>
      <div className="banner samples">
        <span role="status"><b className="tag">範例</b><span className="free"> 隨便改沒關係。</span>{others.map((n) => <button key={n} className="link whole" onClick={() => go(db, n)}>{n}</button>)}</span>
        {tries.length > 0 && (
          <div className="tries screen-only" role="group" aria-label="試試看">
            {tries.map((t) => {
              const to = t.view ? table.views.find((v) => v.name === t.view) : undefined
              return <button key={t.what} title={t.how} aria-pressed={t === trying} onClick={() => { setTried(lastTried = t.what); if (to?.id !== view?.id) go(db, table.name, to?.id) }}>{t.what}</button>
            })}
          </div>
        )}
        <span className="samples-do"><button className="link" onClick={() => setOpen('clear')}>換成自己的</button>
          {template && <button className="link" onClick={() => setOpen('again')}>回到範本原樣</button>}
          {samples.tables.every((t) => !t.own) && <button className="link" onClick={() => setOpen('drop')}>整組刪除</button>}</span>
        {trying && <p className="tries-how" role="status">{trying.how}</p>}
      </div>
      {open === 'clear' && <ClearDialog table={table} db={db} start={samples} onClose={() => setOpen(null)} onDone={onChanged} />}
      {open === 'again' && <AgainDialog table={table} view={view} samples={samples} onClose={() => setOpen(null)} onDone={onAgain} />}
      {open === 'drop' && <DropDialog name={template?.name ?? table.name} samples={samples} onClose={() => setOpen(null)} onDone={async (names) => {
        for (const n of names) forgetFor(db, n)
        go(db, tables.find((t) => !names.includes(t.name))?.name)
        await reload()
      }} />}
    </>
  )
}

function ClearDialog({ table, db, start, onClose, onDone }: { table: Table; db: string; start: Samples; onClose: () => void; onDone: Done }) {
  const api = useApi()
  const edited = start.tables.flatMap((t) => t.edited)
  const [keep, setKeep] = useState(edited.length > 0)
  const [plan, setPlan] = useState<Samples | null>(edited.length ? null : start)
  const [problem, setProblem] = useState('')
  const prefixed = start.tables.map((t) => t.name).filter((n) => n.startsWith(SAMPLE_PREFIX))
  const [rename, setRename] = useState(prefixed.length > 0)
  const first = useRef(true)
  useEffect(() => {
    if (first.current && !edited.length) { first.current = false; return }
    first.current = false
    const abort = new AbortController()
    setPlan(null)
    api.samples(table.name, keep, abort.signal).then((s) => setPlan(s ?? { ...start, tables: [] }), (e: Error) => { if (!abort.signal.aborted) setProblem(e.message) })
    return () => abort.abort()
  }, [keep])
  const { error, busy, run } = useAction(async () => {
    const undo: { table: string; change: Change }[] = []
    const back = async () => {
      // 被連到的先回來，連過去的才接得上。
      for (const u of undo.toReversed()) { await api.change(u.table, u.change); forgetChange(db, u.table, u.change) }
    }
    try {
      for (const t of plan!.tables) {
        if (!t.ids.length) continue
        const done = await api.change(t.name, { remove: t.ids })
        if (done.undo) { undo.push({ table: t.name, change: done.undo }); recordFor(db, t.name, done.undo) }
      }
    } catch (e) {
      // 只清掉一半會看不懂還剩什麼，所以放回去。
      await back()
      throw e
    }
    let to: string | undefined, kept = ''
    if (rename) for (const from of prefixed) {
      const name = from.slice(SAMPLE_PREFIX.length)
      try { await api.renameTable(from, name) } catch (e) { kept ||= `「${from}」沒有改名：${(e as Error).message}`; continue }
      if (from === table.name) to = name
      // 復原跟著新的名稱走。
      for (const u of undo) if (u.table === from) { forgetChange(db, from, u.change); recordFor(db, name, u.change); u.table = name }
    }
    await onDone([`清掉了 ${count(plan!)} 筆範例，欄位和畫面都留著`, kept].filter(Boolean).join('。'), back, to)
  }, onClose)
  const busyRows = plan?.tables.flatMap((t) => t.busy) ?? []
  return (
    <Dialog title="清掉範例，換成自己的？" use="samples" onClose={onClose}>
      {plan ? <p>會刪除 {count(plan)} 筆範例：{plan.tables.filter((t) => t.ids.length).map((t) => `「${t.name}」${t.ids.length} 筆`).join('、') || '沒有'}。欄位、看板、日曆和報告都留著，按「復原」就會回來。</p> : <p className="hint">正在看哪些是範例…</p>}
      {start.tables.some((t) => t.own) && <Hint className="notice">你自己加的 {start.tables.reduce((n, t) => n + t.own, 0)} 筆不會刪除。</Hint>}
      {edited.length > 0 && (
        <label className="toggle"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />留下我改過的 {edited.length} 筆：{listed(edited)}</label>
      )}
      {prefixed.length > 0 && <label className="toggle"><input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} />表格名稱拿掉「{SAMPLE_PREFIX}」，變成{prefixed.map((n) => `「${n.slice(SAMPLE_PREFIX.length)}」`).join('')}</label>}
      {busyRows.length > 0 && <Hint>{listed(busyRows)}正被留下來的資料用到，所以也會留著，之後可以自己刪。</Hint>}
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>先不要</button>
        <button className="primary" disabled={busy || !plan || !count(plan)} onClick={run}>清掉範例</button>
      </div>
    </Dialog>
  )
}

/** 自己加了這麼多筆，看起來就不是在練習了，要多勾一下才能清掉。 */
const REAL = 10
/** 玩過之後整組換回剛建立的樣子，可以從頭再練一次。 */
function AgainDialog({ table, view, samples, onClose, onDone }: { table: Table; view: View | null; samples: Samples; onClose: () => void; onDone: (to: { table: string; view?: string }, olds: string[], now: Again & { table: string }) => Promise<void> }) {
  const api = useApi()
  const names = samples.tables.map((t) => t.name), edited = samples.tables.flatMap((t) => t.edited), own = samples.tables.reduce((n, t) => n + t.own, 0)
  const [sure, setSure] = useState(own < REAL)
  const { error, busy, run } = useAction(async () => {
    const now = await api.again(table.name, own + edited.length), { tables } = await api.tables()
    await onDone({ table: now.table, view: view ? tables.find((t) => t.name === now.table)?.views.find((v) => v.name === view.name)?.id : undefined }, names, now)
  }, onClose)
  const lost = [own && `自己加的 ${own} 筆`, edited.length && `改過的 ${edited.length} 筆（${listed(edited)}）`].filter(Boolean)
  return (
    <Dialog title="回到範本原樣？" use="again" onClose={onClose}>
      <p>{names.map((n) => `「${n}」`).join('')}的內容、欄位、關聯和畫面，都變回剛建立時的樣子，日期照今天重算。</p>
      {lost.length > 0 && <p className="notice warn">不會留下{lost.join('、')}。</p>}
      {samples.others.length > 0 && <p className="notice warn">{samples.others.slice(0, 3).map((e) => e.split('@')[0]).join('、')}{samples.others.length > 3 && `等 ${samples.others.length} 人`}也改過這裡，先跟他們說一聲。</p>}
      {own >= REAL && <label className="toggle"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />這 {own} 筆不是真的要用的資料，可以清掉</label>}
      <Hint>按錯了可以馬上按「復原」；7 天內也能從「最近刪除的表格」救回來。</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>先不要</button>
        <button className="primary" disabled={busy || !sure} onClick={run}>{busy ? '正在換…' : '回到範本原樣'}</button>
      </div>
    </Dialog>
  )
}

function DropDialog({ name, samples, onClose, onDone }: { name: string; samples: Samples; onClose: () => void; onDone: (names: string[]) => Promise<void> }) {
  const api = useApi()
  const names = samples.tables.map((t) => t.name), edited = samples.tables.flatMap((t) => t.edited)
  const { error, busy, run } = useAction(async () => {
    // 打開視窗之後可能有人加了資料，刪除前再看一次。
    const now = await api.samples(names[0]!, false)
    if (now?.tables.some((t) => t.own)) throw new Error('剛剛有人在裡面加了資料，所以沒有刪除。請重新整理後再看一次。')
    for (const n of names) await api.deleteTable(n)
    await onDone(names)
  }, onClose)
  return (
    <Dialog title={`整組刪除「${name}」？`} onClose={onClose}>
      <p>{names.map((n) => `「${n}」`).join('')}和裡面的範例、畫面都會刪除，7 天內可以從「最近刪除的表格」救回。</p>
      {edited.length > 0 && <p className="notice warn">包含你改過的 {edited.length} 筆：{listed(edited)}。</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>取消</button>
        <button className="danger" disabled={busy} onClick={run}>整組刪除</button>
      </div>
    </Dialog>
  )
}

const AWAY = 'tabloom 首頁不放範例'

/** 首頁上的範例：看圖就知道有什麼，點了就能試。不想看的人收起來，只影響自己這台。 */
export function Tryouts({ onTry }: { onTry: (what: string) => void }) {
  const [away, setAway] = useState(() => { try { return localStorage.getItem(AWAY) !== null } catch { return false } })
  const put = (to: boolean) => { setAway(to); try { if (to) localStorage.setItem(AWAY, '1'); else localStorage.removeItem(AWAY) } catch { /* 存不了就只收這一次。 */ } }
  return (
    <section aria-label="範例"><h2>範例{away ? <button className="link" onClick={() => put(false)}>打開</button> : <button className="link" onClick={() => put(true)}>收起來</button>}</h2>
      {!away && (
        <div className="tryouts">
          {SORTED.slice(0, FRONT.length).map((t) => <button key={t.what} onClick={() => onTry(t.what)}><Sketch pic={t.pic} />{t.what}</button>)}
          <button onClick={() => onTry('')}><span className="sketch more" aria-hidden>＋{TRIES.length - FRONT.length}</span>看全部</button>
        </div>
      )}
    </section>
  )
}
