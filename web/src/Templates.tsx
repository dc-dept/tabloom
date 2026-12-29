import { useEffect, useMemo, useRef, useState } from 'react'
import { mainTable, sampleDay, sampleYearDay, TEMPLATE_GROUPS, TEMPLATES, type Samples, type SampleValue, type Template, type TemplateTable } from '../../shared/templates.ts'
import type { Change, Member, Table, ViewKind } from '../../shared/types.ts'
import { clock, useApi } from './api.ts'
import { Audience } from './Audience.tsx'
import { useAction } from './dialogs.tsx'
import { forgetChange, forgetFor, recordFor } from './history.ts'
import { go } from './place.ts'
import { Dialog } from './ui.tsx'

const KIND: Record<ViewKind, string> = { grid: '清單', kanban: '看板', calendar: '日曆', timeline: '時間軸', gallery: '圖庫', chart: '圖表', overview: '報告', form: '表單', across: '跨表' }
/** 每一種畫面一個標籤；會提醒的清單說成提醒，那才是它的用處。 */
const shows = (t: Template) => [...new Set(t.tables.flatMap((x) => x.views).flatMap((v) => (v.config.remind ? ['提醒'] : v.kind === 'grid' ? [] : [KIND[v.kind]])))]

/** 每個空格分開的字都要找得到。 */
const matches = (t: Template, text: string) => {
  const all = [t.name, t.group, t.about, t.words, ...t.gives, ...t.tables.flatMap((x) => [x.name, ...x.fields.map((f) => f.name)])].join(' ').toLowerCase()
  return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => all.includes(w))
}

const short = (v: SampleValue): string => {
  if (v === null) return ''
  if (v === 'me') return '你'
  if (typeof v === 'boolean') return v ? '✓' : ''
  if (typeof v !== 'object') return typeof v === 'number' ? v.toLocaleString() : v.replaceAll('\n', '、')
  if ('photo' in v) return ''
  if ('to' in v) return v.to.join('、')
  const { today } = clock(), at = 'year' in v ? sampleYearDay(today, v.year) : sampleDay(today, v.day)
  return `${Number(at.slice(5, 7))}/${Number(at.slice(8))}${'at' in v && v.at ? ` ${v.at}` : ''}`
}

function Peek({ table }: { table: TemplateTable }) {
  const fields = table.fields.map((f, i) => ({ ...f, i })).filter((f) => f.kind !== 'longtext' && f.kind !== 'image').slice(0, 5)
  return (
    <div className="template-peek">
      <table>
        <caption>「{table.name}」裡的範例</caption>
        <thead><tr>{fields.map((f) => <th key={f.name}>{f.name}</th>)}</tr></thead>
        <tbody>{table.rows.slice(0, 3).map((r, n) => <tr key={n}>{fields.map((f) => <td key={f.name} className={f.kind === 'number' ? 'num' : undefined}>{short(r[f.i]!)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

/** 挑一個做好的範本：左邊只列名稱，選了才看內容。 */
export function TemplatesDialog({ db, manager, tables, onClose, onUse }: {
  db: string; manager: string | null; tables: Table[]; onClose: () => void; onUse: (template: string, hiddenFrom: string[]) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<Template | null>(null)
  const [hidden, setHidden] = useState<Member[]>([])
  const found = useMemo(() => TEMPLATES.filter((t) => matches(t, text)), [text])
  // 手機放不下兩欄，選了就只看那一個；畫面夠寬時先打開第一個，不會空著一半。
  const roomy = matchMedia('(min-width: 700px)').matches
  const shown = picked && found.includes(picked) ? picked : roomy || (text && found.length === 1) ? found[0] ?? null : null
  const { error, busy, run } = useAction(() => onUse(shown!.id, hidden.map((m) => m.userId)), onClose)
  const again = shown?.tables.some((t) => tables.some((x) => x.name === t.name))
  return (
    <Dialog title="你想管理什麼？" use="template" wide onClose={onClose}>
      <div className="templates" data-open={!!shown}>
        <div className="template-list">
          <input autoFocus={roomy} type="search" aria-label="找範本" placeholder="例如：借東西、客戶、請款" value={text} onChange={(e) => setText(e.target.value)} />
          {TEMPLATE_GROUPS.map((g) => {
            const list = found.filter((t) => t.group === g)
            return list.length > 0 && (
              <section key={g} aria-label={g}>
                <h3>{g}</h3>
                {list.map((t) => <button key={t.id} type="button" aria-pressed={t === shown} onClick={() => setPicked(t)}>{t.name}</button>)}
              </section>
            )
          })}
          {!found.length && <p className="hint">沒有這種範本。<button type="button" className="link" onClick={() => setText('')}>看全部範本</button></p>}
        </div>
        {shown && (
          <div className="template-detail" key={shown.id}>
            {!roomy && <button type="button" className="link" onClick={() => { setPicked(null); setText('') }}>‹ 看其他範本</button>}
            <h3>{shown.name}</h3>
            <p>{shown.about}</p>
            <ul>{shown.gives.map((g) => <li key={g}>{g}</li>)}</ul>
            <Peek table={mainTable(shown)} />
            <p className="hint">會建立 {shown.tables.length} 張表：{shown.tables.map((t) => `「${t.name}」`).join('')}，附上{shows(shown).join('、')}。</p>
            {shown.limits && <p className="notice warn">{shown.limits}</p>}
            {again && <p className="notice">已經有同名的表格，新的會在名稱後面加上數字，原本的不會動到。</p>}
            <Audience db={db} manager={manager} hidden={hidden} onChange={setHidden} />
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>取消</button>
        <button className="primary" disabled={busy || !shown} onClick={run}>{busy ? '正在建立…' : '用這個範本'}</button>
      </div>
    </Dialog>
  )
}

const count = (s: Samples) => s.tables.reduce((n, t) => n + t.ids.length, 0)
const listed = (rows: { label: string | null }[]) => rows.slice(0, 3).map((r) => `「${r.label ?? '沒有名稱'}」`).join('') + (rows.length > 3 ? `等 ${rows.length} 筆` : '')

type Done = (text: string, undo: () => Promise<unknown>) => Promise<void>

/** 從範本建立的表格上方：說明這些是範例，看完一鍵清掉。 */
export function SamplesBar({ table, tables, db, version, onChanged, reload, onError, onFound }: {
  table: Table; tables: Table[]; db: string; /** 內容改變時重新看還剩哪些。 */ version: number; onChanged: Done; reload: () => Promise<unknown>; onError: (e: Error) => void; /** 還有沒有範例；有的時候先不建議別的。 */ onFound: (found: boolean) => void
}) {
  const api = useApi()
  const [samples, setSamples] = useState<Samples | null>(null)
  const [open, setOpen] = useState<'clear' | 'drop' | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    api.samples(table.name, false, abort.signal).then((s) => { setSamples(s); onFound(!!s) }, (e: Error) => { if (!abort.signal.aborted) onError(e) })
    return () => abort.abort()
  }, [api, table.name, version])
  if (!samples) return null
  const template = TEMPLATES.find((t) => t.id === samples.template)
  const others = samples.tables.filter((t) => t.name !== table.name).map((t) => t.name)
  return (
    <>
      <p className="banner samples" role="status">
        <span>這裡有編造的範例，可以隨便改。上面的標籤是不同的畫面{others.length > 0 && <>，還有{others.map((n, i) => <span key={n} className="whole"><button className="link" onClick={() => go(db, n)}>「{n}」</button>{i === others.length - 1 && '。'}</span>)}</>}{!others.length && '。'}</span>
        <button className="primary" onClick={() => setOpen('clear')}>看完了，換成自己的</button>
        {samples.tables.every((t) => !t.own) && <button className="link" onClick={() => setOpen('drop')}>不需要這{samples.tables.length > 1 ? ` ${samples.tables.length} 張表` : '張表'}</button>}
      </p>
      {open === 'clear' && <ClearDialog table={table} db={db} start={samples} onClose={() => setOpen(null)} onDone={onChanged} />}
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
    await onDone(`清掉了 ${count(plan!)} 筆範例，欄位和畫面都留著`, back)
  }, onClose)
  const busyRows = plan?.tables.flatMap((t) => t.busy) ?? []
  return (
    <Dialog title="清掉範例，換成自己的？" use="samples" onClose={onClose}>
      {plan ? <p>會刪除 {count(plan)} 筆範例：{plan.tables.filter((t) => t.ids.length).map((t) => `「${t.name}」${t.ids.length} 筆`).join('、') || '沒有'}。欄位、看板、日曆和報告都留著，按「復原」就會回來。</p> : <p className="hint">正在看哪些是範例…</p>}
      {start.tables.some((t) => t.own) && <p className="notice">你自己加的 {start.tables.reduce((n, t) => n + t.own, 0)} 筆不會刪除。</p>}
      {edited.length > 0 && (
        <label className="toggle"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />留下我改過的 {edited.length} 筆：{listed(edited)}</label>
      )}
      {busyRows.length > 0 && <p className="hint">{listed(busyRows)}正被留下來的資料用到，所以也會留著，之後可以自己刪。</p>}
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>先不要</button>
        <button className="primary" disabled={busy || !plan || !count(plan)} onClick={run}>清掉範例</button>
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
      <p>{names.map((n) => `「${n}」`).join('')}和裡面的範例、畫面都會刪除，不能復原。需要時可以再從範本建立一次。</p>
      {edited.length > 0 && <p className="notice warn">包含你改過的 {edited.length} 筆：{listed(edited)}。</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>取消</button>
        <button className="danger" disabled={busy} onClick={run}>整組刪除</button>
      </div>
    </Dialog>
  )
}
