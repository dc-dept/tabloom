import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { canProject, MAX_MADE, MAX_MADE_OPTIONS, type MadeAnswers, type MadeCell, type MadeField, type MadeMarks, type MadeReady, type ProjectionState } from '../../shared/project.ts'
import type { ChangeResult, Row, Table } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'
import { copyToClipboard } from './ui.tsx'
import { useAction } from './dialogs.tsx'
import { Dialog, Hint } from './ui.tsx'

/** AI 送回來、等我確認的，跨每一張我負責的表。 */
export function useReady(): MadeReady[] {
  const api = useApi()
  const [all, setAll] = useState<MadeReady[]>([])
  useEffect(() => {
    let live = true
    const load = () => { api.madeReady().then((r) => { if (live) setAll(r) }, () => {}) }
    load()
    addEventListener(CHANGED, load); addEventListener('focus', load)
    return () => { live = false; removeEventListener(CHANGED, load); removeEventListener('focus', load) }
  }, [api])
  return all
}

/** 填好以後說的一句話。 */
export const acceptedText = ({ rows, skipped, unknown }: ChangeResult & { unknown: number }) => (rows.length || skipped
  ? `填好 ${rows.length.toLocaleString()} 筆${unknown ? `，有 ${unknown.toLocaleString()} 格看不出來，留著空白` : ''}${skipped ? `；${skipped} 筆剛才有人改過，沒有動` : ''}` : '沒有填上，會請 AI 重看')

/** 哪幾格現在還是 AI 填的，以及看的是哪一欄。 */
const MadeCells = createContext<{ from: ReadonlyMap<string, string>; rows: MadeMarks['rows'] }>({ from: new Map(), rows: {} })

/** 沒有 AI 產生的欄位時什麼都不問。rows 是畫面上這幾筆；原文或 AI 填的那幾格一改，就重新問一次。 */
export function useMade(table: Table, rows: Row[], version: number) {
  const api = useApi()
  const [marks, setMarks] = useState<MadeMarks | null>(null)
  // 去 AI 那邊再回來時，可能已經送回來了。
  const [back, setBack] = useState(0)
  useEffect(() => { const seen = () => { if (document.visibilityState === 'visible') setBack((n) => n + 1) }; addEventListener('focus', seen); document.addEventListener('visibilitychange', seen); return () => { removeEventListener('focus', seen); document.removeEventListener('visibilitychange', seen) } }, [])
  const seen = table.fields.filter((f) => f.ai).flatMap((f) => [f.ai!.from, f.name]), any = seen.length > 0
  const key = any ? JSON.stringify(rows.flatMap((r) => (r.id === null ? [] : [[r.id, ...seen.map((n) => r.values[n])]]))) : ''
  useEffect(() => {
    if (!any) return setMarks(null)
    let current = true
    // 看不到標示不影響修改資料，所以讀不到時不打斷。
    api.madeMarks(table.name, (JSON.parse(key) as [string][]).map(([id]) => id)).then((m) => { if (current) setMarks(m) }, () => {})
    return () => { current = false }
  }, [api, table, any, key, version, back])
  return marks
}

export function MadeCellsOf({ table, marks, children }: { table: Table; marks: MadeMarks | null; children: React.ReactNode }) {
  const value = useMemo(() => ({ from: new Map(table.fields.flatMap((f) => (f.ai ? [[f.name, f.ai.from] as const] : []))), rows: marks?.rows ?? {} }), [table, marks])
  return <MadeCells value={value}>{children}</MadeCells>
}

/** 人改過的就不再標示。 */
export function MadeMark({ row, field }: { row: string | null; field: string }) {
  const { from, rows } = useContext(MadeCells), at = row === null ? undefined : rows[row], source = from.get(field)
  if (!at || !source) return null
  if (at.stale.includes(field)) return <span className="ai-made" data-stale title={`「${source}」後來改過，這一格要重填`}>重填</span>
  return at.made.includes(field) ? <span className="ai-made" title={`AI 看「${source}」填的。你改過以後，AI 就不會再動這一格`}>AI</span> : null
}

/** 依據的是哪幾個字，在原文裡標出來。 */
function Quoted({ text, cells }: { text: string; cells: MadeCell[] }) {
  const on = new Set<number>()
  for (const { quote } of cells) {
    const at = quote ? text.indexOf(quote) : -1
    for (let i = at; at >= 0 && i < at + quote!.length; i++) on.add(i)
  }
  const parts: { text: string; on: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1)
    if (last?.on === on.has(i)) last.text += text[i]
    else parts.push({ text: text[i]!, on: on.has(i) })
  }
  return <p className="quoted">{parts.map((p, i) => (p.on ? <mark key={i}>{p.text}</mark> : p.text))}</p>
}

/** 一按就有名稱和選項，不用自己想。 */
const EXAMPLES: MadeField[] = [{ name: '問題類型', options: ['設備故障', '網路連線', '帳號權限', '詢問建議'] }, { name: '急迫程度', options: ['高', '中', '低'] }, { name: '對方心情', options: ['不滿', '普通', '滿意'] }]
const splitOptions = (text: string) => [...new Set(text.split(/[、,，;；\n]+/).map((o) => o.trim()).filter(Boolean))]
interface Draft { name: string; options: string }

/** 選一欄文字，定好要多出哪幾欄；內容之後由 AI 送回來。 */
export function MakeFieldsDialog({ table, field, onClose, onMade }: { table: Table; field?: string; onClose: () => void; onMade: (made: { id: string; fields: string[] }) => Promise<void> }) {
  const api = useApi()
  const sources = table.fields.filter(canProject)
  const [from, setFrom] = useState(field ?? (sources.find((f) => f.kind === 'longtext') ?? sources.find((f) => f.name !== table.labelField) ?? sources[0])!.name)
  const [drafts, setDrafts] = useState<Draft[]>([{ name: '', options: '' }])
  const [how, setHow] = useState('')
  const edit = (i: number, patch: Partial<Draft> | null) => setDrafts(drafts.flatMap((d, n) => (n !== i ? [d] : patch ? [{ ...d, ...patch }] : [])))
  const named = drafts.filter((d) => d.name.trim())
  const make = useAction(async () => onMade(await api.addMade(table.name, { field: from, instruction: how, fields: named.map((d) => ({ name: d.name.trim(), options: splitOptions(d.options) })) })), onClose)
  const ideas = EXAMPLES.filter((e) => !drafts.some((d) => d.name.trim() === e.name) && !table.fields.some((f) => f.name === e.name))
  return (
    <Dialog title="把內容整理成欄位" onClose={onClose} use="made">
      <form onSubmit={(e) => { e.preventDefault(); make.run() }}>
        <fieldset className="made-fields" disabled={make.busy}><legend>從「{from}」看出什麼</legend>
          {drafts.map((d, i) => (
            <div key={i}>
              <input aria-label={`第 ${i + 1} 欄的名稱`} maxLength={60} value={d.name} placeholder="欄位名稱" onChange={(e) => edit(i, { name: e.target.value })} />
              <input aria-label={`第 ${i + 1} 欄有哪些選項`} value={d.options} placeholder="選項，例如：高、中、低" title={`用「、」隔開，最多 ${MAX_MADE_OPTIONS} 個。不填就寫成一句短的話`} onChange={(e) => edit(i, { options: e.target.value })} />
              {drafts.length > 1 && <button type="button" className="icon" aria-label={`不要第 ${i + 1} 欄`} title="不要這一欄" onClick={() => edit(i, null)}>✕</button>}
            </div>
          ))}
        </fieldset>
        {drafts.length < MAX_MADE && <div className="ideas" role="group" aria-label="再加一欄">
          {ideas.map((e) => <button type="button" key={e.name} onClick={() => setDrafts([...drafts.filter((d) => d.name.trim() || d.options.trim()), { name: e.name, options: e.options.join('、') }])}>{e.name}</button>)}
          {named.length === drafts.length && <button type="button" onClick={() => setDrafts([...drafts, { name: '', options: '' }])}>＋ 別的</button>}
        </div>}
        {!field && sources.length > 1 && <label>看哪一欄
          <select value={from} onChange={(e) => setFrom(e.target.value)}>{sources.map((f) => <option key={f.name}>{f.name}</option>)}</select>
        </label>}
        <label>怎麼判斷（可以不填）
          <textarea rows={2} maxLength={2000} value={how} placeholder="例如：會影響出貨的才算「高」" onChange={(e) => setHow(e.target.value)} />
        </label>
        <Hint>加好以後，請你的 AI 來填，你看過才會寫進來。原文不會變。</Hint>
        {make.error && <p className="error" role="alert">{make.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={make.busy || !named.length}>{named.length ? `加上這 ${named.length} 欄` : '加上欄位'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 貼給 AI 就會開始填的一句話。 */
export const askText = (table: string, { fields }: Pick<ProjectionState, 'fields'>) => `請用 tabloom 幫我填「${table}」的${fields.map((f) => `「${f}」`).join('')}。先看還有哪幾筆待填，依原文一筆一筆填好，再送回去給我確認。`

/** 還要 AI 填的有幾筆。 */
export const leftOf = ({ waiting = 0, stale = 0 }: ProjectionState) => waiting + stale
export const leftText = (p: ProjectionState) =>
  [p.stale && `「${p.from}」改過，有 ${p.stale.toLocaleString()} 筆要重填`, p.waiting && `${p.fields.map((f) => `「${f}」`).join('')}有 ${p.waiting.toLocaleString()} 筆待填`].filter(Boolean).join('；')

/** 複製後改寫成「已複製」，不用另外跳訊息。 */
export function CopyAsk({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 4000); return () => clearTimeout(timer) }, [done])
  return <button type="button" className={className} title={text} onClick={() => { if (copyToClipboard(text)) setDone(true) }}>{done ? '已複製。貼到你平常用的 AI，結果會回到這張表上' : '複製給 AI 的話'}</button>
}

/** AI 送回來的，和原文放在一起看；勾選的才寫進表格。 */
export function ReviewDialog({ table, id, onClose, onAccepted }: { table: Table; id: string; onClose: () => void; onAccepted: (result: ChangeResult & { unknown: number }, more: boolean) => Promise<void> }) {
  const api = useApi()
  const [list, setList] = useState<MadeAnswers | null>(null)
  const [failed, setFailed] = useState('')
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { api.madeAnswers(table.name, id).then(setList, (e: Error) => setFailed(e.message)) }, [id])
  const pick = (wanted: boolean) => list?.rows.filter((r) => out.has(r.id) !== wanted).map(({ id, seen }) => ({ id, seen })) ?? []
  const yes = pick(true)
  const save = useAction(async () => {
    const done = yes.length ? await api.acceptMade(table.name, id, yes) : { rows: [], undo: null, skipped: 0, unknown: 0 }
    if (out.size) await api.rejectMade(table.name, id, pick(false))
    await onAccepted(done, list!.total > list!.rows.length)
  }, onClose)
  const error = failed || save.error
  return (
    <Dialog title="AI 送回來的，對嗎？" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        {!list ? !failed && <p className="hint">讀取中…</p> : !list.rows.length ? <p>現在沒有要確認的。</p> : <>
          <Hint>不對的不要勾，會請 AI 重看。標出來的字是它的依據。</Hint>
          <ul className="tried" aria-label="送回來的內容">
            {list.rows.map((r) => (
              <li key={r.id} data-out={out.has(r.id) || undefined}>
                <label>
                  <input type="checkbox" checked={!out.has(r.id)} onChange={() => { const next = new Set(out); if (!next.delete(r.id)) next.add(r.id); setOut(next) }} />
                  <Quoted text={r.text || '（原文已經清空）'} cells={r.cells} />
                </label>
                <dl>{r.cells.map((c, i) => <div key={i} title={c.kept ? '這一格有人填過，不會動' : undefined}><dt>{list.fields[i]}</dt><dd data-blank={c.value === null || undefined} data-kept={c.kept}>{c.value ?? (c.kept ? '空白' : '看不出來')}</dd></div>)}</dl>
              </li>
            ))}
          </ul>
          {list.total > list.rows.length && <p className="hint">先看 {list.rows.length} 筆，後面還有 {(list.total - list.rows.length).toLocaleString()} 筆。</p>}
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>{list?.rows.length ? '晚點再看' : '關閉'}</button>
          {!!list?.rows.length && <button className="primary" disabled={save.busy}>{yes.length ? `填上這 ${yes.length} 筆` : '都不對，請 AI 重看'}</button>}
        </div>
      </form>
    </Dialog>
  )
}

/** 加好以後：看或改怎麼判斷，或變成一般的欄位。 */
export function HowMadeDialog({ table, id, onClose, onDone, onLoose, onReview }: { table: Table; id: string; onClose: () => void; onDone: () => void; onLoose: (state: ProjectionState) => Promise<void>; onReview: () => void }) {
  const api = useApi()
  const [state, setState] = useState<ProjectionState | null>(null)
  const [failed, setFailed] = useState('')
  const [text, setText] = useState('')
  const [loosing, setLoosing] = useState(false)
  useEffect(() => {
    api.madeMarks(table.name, []).then((m) => {
      const p = m.list.find((p) => p.id === id)
      if (!p) return setFailed('這幾欄已經是一般的欄位了，請重新整理。')
      setState(p); setText(p.instruction ?? '')
    }, (e: Error) => setFailed(e.message))
  }, [id])
  const changed = !!state && text.trim() !== (state.instruction ?? '').trim()
  const save = useAction(async () => { await api.instructMade(table.name, id, text); onDone() }, onClose)
  const loose = useAction(async () => { await api.dropMade(table.name, id); await onLoose(state!) }, onClose)
  const error = failed || save.error || loose.error
  return (
    <Dialog title="這幾欄怎麼填" onClose={onClose}>
      {!state ? (failed ? null : <p className="hint">讀取中…</p>) : loosing ? (
        <form onSubmit={(e) => { e.preventDefault(); loose.run() }}>
          <p>{state.fields.map((f) => `「${f}」`).join('')}會變成一般的欄位，內容都留著。</p>
          <p className="notice">「{state.from}」不給某些人看的話，這 {state.fields.length} 欄之後要自己另外設定。</p>
          <div className="actions"><button type="button" onClick={() => setLoosing(false)}>先不要</button><button className="primary" disabled={loose.busy}>不再由 AI 更新</button></div>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <p>AI 看「{state.from}」，填{state.fields.map((f) => `「${f}」`).join('')}。</p>
          <label>怎麼判斷
            <textarea rows={3} maxLength={2000} value={text} placeholder="例如：會影響出貨的才算「高」" onChange={(e) => setText(e.target.value)} />
          </label>
          {changed ? <Hint>改了以後，AI 填過的都要重填；你改過的不會動。</Hint>
            : leftOf(state) > 0 ? <p className="notice" role="status">{leftText(state)}。<CopyAsk className="link" text={askText(table.name, state)} /></p>
              : !state.ready && <p className="hint">都填好了。</p>}
          <button type="button" className="link" onClick={() => setLoosing(true)}>不再由 AI 更新</button>
          <div className="actions">
            <button type="button" onClick={onClose}>關閉</button>
            {changed ? <button className="primary" disabled={save.busy}>存好</button> : !!state.ready && <button type="button" className="primary" onClick={onReview}>看結果（{state.ready} 筆）</button>}
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  )
}
