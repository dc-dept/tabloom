import { OPS, opNeedsValue, type Field, type Filter, type FilterOp, type RowLimit } from '../../shared/types.ts'
import { KIND_ICON, opLabel } from './format.ts'
import { ValueInput } from './ValueInput.tsx'

const newFilter = (field: Field): Filter => ({ field: field.name, op: OPS[field.kind][0]! })

/** 天數和日期不能互用，換條件時重新開始。 */
const changeOp = (f: Filter, op: FilterOp): Filter =>
  op === 'within' ? { ...f, op, value: '7' } : f.op === 'within' ? { field: f.field, op } : { ...f, op }

/** 一組條件。who 有值時是替別人設定範圍：「是我自己」指的是他，也不能用每天會變的條件。 */
export function Filters({ text, fields, value: { match, filters }, who, onChange }: {
  text: string; fields: Field[]; value: RowLimit; who?: string; onChange: (value: RowLimit) => void
}) {
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (filters: Filter[]) => onChange({ match, filters })
  if (!filters.length) return <FieldChoices text={text} fields={fields} onPick={(f) => set([newFilter(f)])} />
  return (
    <>
      {filters.length > 1 && (
        <label className="match">符合
          <select value={match} onChange={(e) => onChange({ match: e.target.value as RowLimit['match'], filters })}>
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
              <ValueInput field={f.op === 'within' ? { ...field, kind: 'number' } : field.kind === 'link' || field.kind === 'longtext' ? { ...field, kind: 'text' } : field.kind === 'multi' ? { ...field, kind: 'select' } : field}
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
          <button type="button" key={f.name} onClick={() => onPick(f)}><span className="kind" data-kind={f.kind} aria-hidden>{KIND_ICON[f.kind]}</span> {f.name}</button>
        ))}
      </div>
    </>
  )
}
