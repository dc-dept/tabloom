import { useContext, useState } from 'react'
import { markFilters, type CellValue, type Field, type Row, type Table } from '../../../shared/types.ts'
import { display } from '../ui/format.ts'
import { usePaint } from './marks.ts'
import { markText } from './MarksDialog.tsx'
import { isComposing } from '../ui/ui.tsx'
import { AddOption, ValueInput } from '../row/ValueInput.tsx'

interface Part { of: Field; value: CellValue; label: string | null; /** 不能改的原因；可以改是 null。 */ why: string | null }

/** 手機上一格有好幾段時，在下面一次填好，再到下一格。 */
export function CellPanel({ table, title, was, pieces, onSave, onOpen, onNext, onClose }: {
  table: Table; title: string; /** 已經有的那一筆；標準常在別的欄位。 */ was: Row | null; pieces: Part[]
  onSave: (changed: Part[]) => void; onOpen?: () => void; onNext?: () => void; onClose: () => void
}) {
  const [now, setNow] = useState(pieces), paint = usePaint(table), addOption = useContext(AddOption)
  const draft: Row = { id: was?.id ?? null, values: { ...was?.values, ...Object.fromEntries(now.map((p) => [p.of.name, p.value === '' ? null : p.value])) }, labels: { ...was?.labels, ...Object.fromEntries(now.map((p) => [p.of.name, p.label])) } }
  const ink = was || now.some((p) => p.value !== null && p.value !== '') ? paint(draft) : { cells: {} as Record<string, number> }
  const first = now.findIndex((p) => p.why === null && p.of.kind !== 'checkbox')
  const save = () => { const changed = now.filter((p, i) => p.why === null && (p.value === '' ? null : p.value) !== pieces[i]!.value); if (changed.length) onSave(changed) }
  /** 顏色是照哪一條來的；和另一欄比的，把那一欄現在的內容也寫出來。 */
  const because = (of: Field) => {
    const m = ink.cells[of.name] === undefined ? undefined : table.marks.find((x) => !x.row && x.field === of.name && x.color === ink.cells[of.name])
    if (!m) return null
    const other = markFilters(m).map((c) => table.fields.find((f) => f.name === c.than?.field)).find(Boolean)
    return `${m.says ?? markText(m, table.fields)}${other && draft.values[other.name] !== undefined ? `，${other.name} ${display(other, draft)}` : ''}`
  }
  return (
    <form className="cell-panel" role="dialog" aria-label={title} onSubmit={(e) => { e.preventDefault(); save(); if (onNext) onNext(); else onClose() }} onKeyDown={(e) => { if (e.key === 'Escape' && !isComposing(e)) onClose() }}>
      <header><h2>{title}</h2><button type="button" className="icon" aria-label="關掉，不存這次改的" onClick={onClose}>✕</button></header>
      <AddOption value={addOption}>
        <div className="cell-panel-parts">
          {now.map((p, i) => (
            <div key={p.of.name} data-kind={p.of.kind} {...(ink.cells[p.of.name] !== undefined && { 'data-hue': ink.cells[p.of.name], 'data-off': '' })}>
              <label htmlFor={`panel-${i}`}>{p.of.name}</label>
              {p.why === null ? <ValueInput id={`panel-${i}`} autoFocus={i === first} field={p.of} value={p.value} label={p.label} onChange={(value, label) => setNow((all) => all.with(i, { ...all[i]!, value, label: label ?? null }))} />
                : <output id={`panel-${i}`}>{display(p.of, draft) || '—'}</output>}
              {because(p.of) && <small role="status">{because(p.of)}</small>}
            </div>
          ))}
        </div>
      </AddOption>
      <div className="cell-panel-do">
        {onOpen && <button type="button" className="link" onClick={onOpen}>看整筆</button>}
        <button type="button" onClick={() => { save(); onClose() }}>完成</button>
        {onNext && <button className="primary">下一格</button>}
      </div>
    </form>
  )
}
