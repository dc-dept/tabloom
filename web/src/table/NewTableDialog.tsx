import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ownName, tableLike, tableNamed, type EditableKind, type Table } from '../../../shared/types.ts'
import { FillChoice } from '../care/Advice.tsx'
import type { NewField } from '../api.ts'
import { Audience, FIRST, stageBody, type NewStage } from '../access/Audience.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { kindFromName, OptionsEditor, type Option } from './FieldEditor.tsx'
import { EDITABLE, KINDS } from '../../../shared/table/kinds.ts'
import { useHints } from './hints.ts'
import { SimilarNote, useSimilar } from './Similar.tsx'
import { Dialog, isComposing, Hint } from '../ui/ui.tsx'

/** kind 是 null 時依名稱自動判斷。 */
interface Draft { name: string; kind: EditableKind | null; options: Option[]; linkTable: string }

const EXAMPLES = ['例如：品名', '例如：借用人', '例如：借出日期']

/** 一次把表格名稱和所有欄位填好。 */
export function NewTableDialog({ db, manager, tables, onClose, onTemplate, onPlan, onCreate }: {
  db: string; manager: string | null; tables: Table[]; onClose: () => void; onTemplate: () => void; onPlan: () => void; onCreate: (name: string, fields: NewField[], stage: ReturnType<typeof stageBody>) => Promise<void>
}) {
  const linkable = tables.filter((t) => t.primaryKey)
  const blank = (): Draft => ({ name: '', kind: null, options: [{ name: '' }], linkTable: linkable[0]?.name ?? '' })
  const [name, setName] = useState('')
  const [fields, setFields] = useState<Draft[]>(() => EXAMPLES.map(blank))
  const [stage, setStage] = useState<NewStage>(FIRST)
  const list = useRef<HTMLDivElement>(null)
  const named = fields.filter((f) => f.name.trim())
  const own = (f: Draft) => f.kind === null && ownName(f.name, name)
  // 名稱正好是某張表裡的東西時，先當成從那裡挑，並問他要不要。
  const listOf = (f: Draft) => (f.kind === null || f.kind === 'text' || f.kind === 'link' || f.kind === 'links' ? tableNamed(f.name, tables) : undefined)
  // 名稱只是像的時候也問；別張表同樣的欄位對得上，才先選好。
  const hintOf = useHints(fields.map((f) => f.name), tables)
  const askOf = (f: Draft) => own(f) ? undefined : listOf(f) ?? tables.find((t) => t.name === hintOf(f.name)?.to) ?? (kindFromName(f.name.trim()) === 'text' ? tableLike(f.name, tables) : undefined)
  const sure = (f: Draft) => !own(f) && (!!listOf(f) || !!hintOf(f.name))
  const kindOf = (f: Draft) => f.kind ?? (sure(f) ? 'link' : kindFromName(f.name.trim()))
  const linkOf = (f: Draft) => (f.kind === null && sure(f) ? askOf(f)?.name : undefined) ?? f.linkTable
  const alike = useSimilar({ name, fields: named.map((f) => f.name) }, tables)
  const { error, busy, run } = useAction(() => onCreate(name, named.map((f) => {
    const kind = kindOf(f)
    return { name: f.name, kind, ...((kind === 'select' || kind === 'multi') && { options: f.options.map((o) => o.name) }), ...((kind === 'link' || kind === 'links') && { linkTable: linkOf(f) }) }
  }), stageBody(stage)), onClose)
  const set = (i: number, patch: Partial<Draft>) => setFields(fields.with(i, { ...fields[i]!, ...patch }))
  const focus = (i: number) => {
    // 同步更新，按 Enter 後馬上打的字才不會落在上一格。
    if (i === fields.length) flushSync(() => setFields([...fields, blank()]))
    list.current?.querySelectorAll<HTMLInputElement>('.field-name')[i]?.focus()
  }

  return (
    <Dialog use="table" title="新增表格" onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>表格名稱
          <input autoFocus value={name} placeholder="例如：設備借用" onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); focus(0) } }} />
        </label>
        <SimilarNote db={db} alike={alike} onLeave={onClose} />
        <div className="new-fields" ref={list}>
          <Hint>每一筆要記錄什麼？</Hint>
          {fields.map((f, i) => (
            <div key={i} className="new-field">
              <div className="inline">
                <input className="field-name" aria-label={`欄位 ${i + 1}`} placeholder={EXAMPLES[i] ?? '欄位名稱'} value={f.name} onChange={(e) => set(i, { name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); if (f.name.trim()) focus(i + 1) } }} />
                <select aria-label={`欄位 ${i + 1} 的類型`} value={kindOf(f)} onChange={(e) => set(i, { kind: e.target.value as EditableKind, ...(f.kind === null && askOf(f) && { linkTable: askOf(f)!.name }) })}>
                  {EDITABLE.map((k) => <option key={k} value={k} disabled={(k === 'link' || k === 'links') && !linkable.length}>{KINDS[k].label}</option>)}
                </select>
                <button type="button" className="icon" aria-label={`移除欄位 ${i + 1}`} onClick={() => setFields(fields.toSpliced(i, 1))}>✕</button>
              </div>
              {['select', 'multi'].includes(kindOf(f)) && <OptionsEditor options={f.options} onChange={(options) => set(i, { options })} />}
              {askOf(f) && ['text', 'link', 'links'].includes(kindOf(f)) && (f.kind === null || f.kind === 'text' || f.linkTable === askOf(f)!.name) && (
                <FillChoice table={name.trim()} field={f.name.trim()} to={askOf(f)!.name} hint={hintOf(f.name)} kind={kindOf(f) as 'text' | 'link' | 'links'} onPick={(kind) => set(i, { kind, linkTable: askOf(f)!.name })} />
              )}
              {['link', 'links'].includes(kindOf(f)) && !(askOf(f)?.name === linkOf(f)) && (
                <label>從哪張表挑選
                  <select value={f.linkTable} onChange={(e) => set(i, { linkTable: e.target.value })}>{linkable.map((t) => <option key={t.name}>{t.name}</option>)}</select>
                </label>
              )}
            </div>
          ))}
          <button type="button" className="link" onClick={() => focus(fields.length)}>＋ 再加一個欄位</button>
        </div>
        <Audience db={db} manager={manager} stage={stage} onChange={setStage} />
        {error && <p className="error" role="alert">{error}</p>}
        <p className="inline or"><span className="hint">也可以</span> <button type="button" onClick={onTemplate}>挑一個做好的範本</button> <button type="button" onClick={onPlan}>在圖上畫計畫</button></p>
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim()}>建立表格</button>
        </div>
      </form>
    </Dialog>
  )
}
