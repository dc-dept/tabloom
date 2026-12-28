import { useRef } from 'react'
import { OPS, opNeedsValue, type Field, type Filter, type FilterOp, type Condition } from '../../shared/types.ts'
import { fieldIcon, opLabel } from './format.ts'
import { ValueInput } from './ValueInput.tsx'

const newFilter = (field: Field): Filter => ({ field: field.name, op: OPS[field.kind][0]! })

/** 天數和日期不能互用，換條件時重新開始。 */
const changeOp = (f: Filter, op: FilterOp): Filter =>
  op === 'within' ? { ...f, op, value: '7' } : f.op === 'within' ? { field: f.field, op } : { ...f, op }

/** 一組條件。who 有值時是替別人設定範圍：「是我自己」指的是他，也不能用每天會變的條件。 */
export function Filters({ text, fields, value: { match, filters }, who, onChange }: {
  text: string; fields: Field[]; value: Condition; who?: string; onChange: (value: Condition) => void
}) {
  // 剛挑好欄位，接著就是填內容，游標直接放過去。
  const picked = useRef(false)
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (filters: Filter[]) => onChange({ match, filters })
  if (!filters.length) return <FieldChoices text={text} fields={fields} onPick={(f) => { picked.current = true; set([newFilter(f)]) }} />
  return (
    <>
      {filters.length > 1 && (
        <label className="match">符合
          <select value={match} onChange={(e) => onChange({ match: e.target.value as Condition['match'], filters })}>
            <option value="all">所有條件</option>
            <option value="any">任一條件</option>
          </select>
        </label>
      )}
      {filters.map((f, i) => {
        const field = byName(f.field)
        const setFilter = (next: Filter) => set(filters.with(i, next))
        return (
          <div className="condition" key={i}>
            <select aria-label="欄位" value={f.field} onChange={(e) => setFilter(newFilter(byName(e.target.value)))}>
              {fields.map((x) => <option key={x.name}>{x.name}</option>)}
            </select>
            <select aria-label="條件" value={f.op} onChange={(e) => setFilter(changeOp(f, e.target.value as FilterOp))}>
              {OPS[field.kind].filter((op) => !who || op !== 'within').map((op) => <option key={op} value={op}>{who && op === 'isMe' ? '是這位同事' : opLabel(op, field.kind)}</option>)}
            </select>
            {opNeedsValue(f.op) ? (
              // 連結是用名稱篩選，所以輸入文字就好。
              <ValueInput autoFocus={picked.current && i === 0} field={f.op === 'within' ? { ...field, kind: 'number' } : ['link', 'links', 'longtext'].includes(field.kind) ? { ...field, kind: 'text' } : field.kind === 'multi' ? { ...field, kind: 'select' } : field}
                value={f.value ?? ''} onChange={(v) => setFilter({ ...f, value: v === null ? '' : String(v) })} />
            ) : <span />}
            <button type="button" className="icon" aria-label="移除條件" onClick={() => set(filters.toSpliced(i, 1))}>✕</button>
          </div>
        )
      })}
      <button type="button" className="link" onClick={() => set([...filters, newFilter(fields[0]!)])}>＋ 再加一個條件</button>
    </>
  )
}

export function FieldChoices({ text, fields, onPick }: { text: string; fields: Field[]; onPick: (field: Field) => void }) {
  return (
    <>
      <p className="hint">{text}</p>
      <div className="field-choices">
        {fields.map((f) => (
          <button type="button" key={f.name} onClick={() => onPick(f)}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span> {f.name}</button>
        ))}
      </div>
    </>
  )
}
