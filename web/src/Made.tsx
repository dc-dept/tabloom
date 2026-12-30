import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { canProject, MAX_MADE_OPTIONS, TRY_ROWS, type MadeCell, type MadeField, type MadeMarks, type ProjectionState, type ProjectionTry } from '../../shared/project.ts'
import type { Row, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog, Hint } from './ui.tsx'

/** 哪幾格現在還是 AI 填的，以及看的是哪一欄。 */
const MadeCells = createContext<{ from: ReadonlyMap<string, string>; rows: MadeMarks['rows'] }>({ from: new Map(), rows: {} })

/** 沒有 AI 產生的欄位時什麼都不問。rows 是畫面上這幾筆；原文或 AI 填的那幾格一改，就重新問一次。 */
export function useMade(table: Table, rows: Row[], version: number) {
  const api = useApi()
  const [marks, setMarks] = useState<MadeMarks | null>(null)
  const seen = table.fields.filter((f) => f.ai).flatMap((f) => [f.ai!.from, f.name]), any = seen.length > 0
  const key = any ? JSON.stringify(rows.flatMap((r) => (r.id === null ? [] : [[r.id, ...seen.map((n) => r.values[n])]]))) : ''
  useEffect(() => {
    if (!any) return setMarks(null)
    let current = true
    // 看不到標示不影響修改資料，所以讀不到時不打斷。
    api.madeMarks(table.name, (JSON.parse(key) as [string][]).map(([id]) => id)).then((m) => { if (current) setMarks(m) }, () => {})
    return () => { current = false }
  }, [api, table, any, key, version])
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
  if (at.stale.includes(field)) return <span className="ai-made" data-stale title={`「${source}」後來改過，這一格要重算`}>重算</span>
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

function Tried({ result, names }: { result: ProjectionTry; names: string[] }) {
  return (
    <ul className="tried" aria-label="試填的結果">
      {result.rows.map((r) => (
        <li key={r.id}>
          <Quoted text={r.text} cells={r.cells} />
          <dl>{r.cells.map((c, i) => <div key={i}><dt>{names[i]}</dt><dd data-blank={c.value === null || undefined}>{c.value ?? '看不出來'}</dd></div>)}</dl>
        </li>
      ))}
    </ul>
  )
}

const EXAMPLES = ['問題類型、急迫程度、對方心情', '滿意程度、提到的原因']
const splitOptions = (text: string) => [...new Set(text.split(/[、,，;；\n]+/).map((o) => o.trim()).filter(Boolean))]
interface Draft { name: string; options: string }
const draftOf = (f: MadeField): Draft => ({ name: f.name, options: f.options.join('、') })
const fieldOf = (d: Draft): MadeField => ({ name: d.name.trim(), options: splitOptions(d.options) })

/** 選一欄文字、寫一句指示，先看幾筆，滿意了才加上去。 */
export function MakeFieldsDialog({ table, field, projector, onClose, onMade }: { table: Table; field?: string; projector: string; onClose: () => void; onMade: (made: { id: string; fields: string[] }, total: number) => Promise<void> }) {
  const api = useApi()
  const sources = table.fields.filter(canProject)
  const [from, setFrom] = useState(field ?? (sources.find((f) => f.kind === 'longtext') ?? sources.find((f) => f.name !== table.labelField) ?? sources[0])!.name)
  const [instruction, setInstruction] = useState('')
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [result, setResult] = useState<ProjectionTry | null>(null)
  const again = () => { setDrafts(null); setResult(null) }
  const edit = (i: number, patch: Partial<Draft> | null) => { setDrafts(drafts!.flatMap((d, n) => (n !== i ? [d] : patch ? [{ ...d, ...patch }] : []))) }
  const fields = drafts?.map(fieldOf)
  // 改了選項，結果就不一樣；只改名稱不用再看一次。
  const looked = !!result && !!fields && JSON.stringify(fields.map((f) => f.options)) === JSON.stringify(result.fields.map((f) => f.options))
  const look = useAction(async () => {
    const r = await api.tryMade(table.name, { field: from, instruction, ...(fields && { fields }) })
    setResult(r); setDrafts(r.fields.map(draftOf))
  }, () => {})
  const make = useAction(async () => onMade(await api.addMade(table.name, { field: from, instruction, fields: fields! }), result!.total), onClose)
  const busy = look.busy || make.busy, error = make.error || look.error
  return (
    <Dialog title="讓 AI 看內容，產生新欄位" onClose={onClose} use="made">
      <form onSubmit={(e) => { e.preventDefault(); if (looked) make.run(); else look.run() }}>
        <label>從「{from}」看出什麼
          <textarea required rows={2} maxLength={2000} disabled={busy} value={instruction} placeholder={`例如：${EXAMPLES[0]}`} onChange={(e) => { setInstruction(e.target.value); again() }} />
        </label>
        {!instruction && <div className="ideas" role="group" aria-label="例子">{EXAMPLES.map((e) => <button type="button" key={e} onClick={() => setInstruction(`產生${e.split('、').length === 3 ? '三' : '兩'}個欄位：${e}`)}>{e}</button>)}</div>}
        {!field && sources.length > 1 && <label>看哪一欄
          <select value={from} disabled={busy} onChange={(e) => { setFrom(e.target.value); again() }}>{sources.map((f) => <option key={f.name}>{f.name}</option>)}</select>
        </label>}
        {drafts && (
          <fieldset className="made-fields" disabled={busy}><legend>會多出這 {drafts.length} 欄</legend>
            {drafts.map((d, i) => (
              <div key={i}>
                <input aria-label={`第 ${i + 1} 欄的名稱`} required maxLength={60} value={d.name} onChange={(e) => edit(i, { name: e.target.value })} />
                <input aria-label={`「${d.name}」有哪些選項`} value={d.options} placeholder="沒有選項，寫成一句話" title={`用「、」隔開，最多 ${MAX_MADE_OPTIONS} 個`} onChange={(e) => edit(i, { options: e.target.value })} />
                {drafts.length > 1 && <button type="button" className="icon" aria-label={`不要「${d.name}」`} title="不要這一欄" onClick={() => { edit(i, null); setResult(result && { ...result, fields: result.fields.filter((_, n) => n !== i), rows: result.rows.map((r) => ({ ...r, cells: r.cells.filter((_, n) => n !== i) })) }) }}>✕</button>}
              </div>
            ))}
          </fieldset>
        )}
        {result && looked && <Tried result={result} names={fields!.map((f) => f.name)} />}
        <Hint>由「{projector}」來看。原文不會變，看不出來的留空白；人改過的，AI 不會再動。</Hint>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !instruction.trim()}>{look.busy ? 'AI 正在看…' : make.busy ? '正在加上…' : looked ? `加上這 ${drafts!.length} 欄，填 ${result!.total.toLocaleString()} 筆` : drafts ? '照新的選項再看一次' : `先看 ${TRY_ROWS} 筆`}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 產生以後：看或改指示、重算，或變成一般的欄位。 */
export function HowMadeDialog({ table, id, projector, onClose, onFill, onLoose }: { table: Table; id: string; projector: string | null; onClose: () => void; onFill: (state: ProjectionState) => Promise<void>; onLoose: (state: ProjectionState) => Promise<void> }) {
  const api = useApi()
  const [state, setState] = useState<ProjectionState | null>(null)
  const [failed, setFailed] = useState('')
  const [text, setText] = useState('')
  const [result, setResult] = useState<ProjectionTry | null>(null)
  const [loosing, setLoosing] = useState(false)
  const read = () => api.madeMarks(table.name, []).then((m) => m.list.find((p) => p.id === id) ?? Promise.reject(new Error('這幾欄已經不是由 AI 產生的了，請重新整理。')))
  useEffect(() => { read().then((p) => { setState(p); setText(p.instruction ?? '') }, (e: Error) => setFailed(e.message)) }, [id])
  const changed = !!state && text.trim() !== (state.instruction ?? '').trim()
  const left = (state?.waiting ?? 0) + (state?.stale ?? 0)
  const look = useAction(async () => {
    setResult(await api.tryMade(table.name, { field: state!.from, instruction: text, fields: state!.fields.map((name) => ({ name, options: table.fields.find((f) => f.name === name)?.options ?? [] })) }))
  }, () => {})
  const fill = useAction(async () => {
    if (changed) await api.instructMade(table.name, id, text)
    await onFill(changed ? await read() : state!)
  }, onClose)
  const loose = useAction(async () => { await api.dropMade(table.name, id); await onLoose(state!) }, onClose)
  const busy = look.busy || fill.busy || loose.busy, error = failed || look.error || fill.error || loose.error
  return (
    <Dialog title="AI 怎麼產生的" onClose={onClose}>
      {!state ? (failed ? null : <p className="hint">讀取中…</p>) : loosing ? (
        <form onSubmit={(e) => { e.preventDefault(); loose.run() }}>
          <p>{state.fields.map((f) => `「${f}」`).join('')}會變成一般的欄位，內容都留著。</p>
          <p className="notice">「{state.from}」不給某些人看的話，這 {state.fields.length} 欄之後要自己另外設定。</p>
          <div className="actions"><button type="button" onClick={() => setLoosing(false)}>先不要</button><button className="primary" disabled={busy}>不再由 AI 更新</button></div>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (changed && !result) look.run(); else fill.run() }}>
          <p>AI 看「{state.from}」，填{state.fields.map((f) => `「${f}」`).join('')}。</p>
          <label>想看出什麼
            <textarea rows={3} required maxLength={2000} disabled={busy || !projector} value={text} onChange={(e) => { setText(e.target.value); setResult(null) }} />
          </label>
          {result && <Tried result={result} names={state.fields} />}
          {changed ? <Hint>存好以後會全部重算，人改過的不會動。</Hint> : left > 0 && <p className="notice" role="status">{leftText(state)}。</p>}
          <button type="button" className="link" disabled={busy} onClick={() => setLoosing(true)}>不再由 AI 更新</button>
          <div className="actions">
            <button type="button" onClick={onClose}>關閉</button>
            {projector && (changed || left > 0) && <button className="primary" disabled={busy || !text.trim()}>{look.busy ? 'AI 正在看…' : changed ? (result ? '改好，全部重算' : `先看 ${TRY_ROWS} 筆`) : `填這 ${left.toLocaleString()} 筆`}</button>}
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  )
}

/** 還有幾筆沒填、幾筆要重算。 */
export const leftText = ({ from, waiting = 0, stale = 0 }: ProjectionState) =>
  [stale && `「${from}」改過，有 ${stale.toLocaleString()} 筆要重算`, waiting && `${waiting.toLocaleString()} 筆 AI 還沒看`].filter(Boolean).join('，')
