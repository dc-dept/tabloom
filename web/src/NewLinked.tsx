import { useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog, isComposing } from './ui.tsx'
import { ValueInput, type Choice } from './ValueInput.tsx'

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

/** 名單裡沒有、對方那張表又有其他一定要填的，在原地一起填好。放在格子或表單裡面，所以不用 form，按鍵與點擊也不往外傳。 */
export function NewLinked({ table, name: typed, needs, twinOf, onUse, onClose, onAdded }: { table: Table; name: string; /** 除了名稱還一定要填的。 */ needs: Field[]; /** 對方已經有同名的哪一筆。 */ twinOf: (name: string) => Promise<Choice | undefined>; onUse: (c: Choice) => void; onClose: () => void; onAdded: (row: Row, name: string) => void }) {
  const api = useApi()
  const [name, setName] = useState(typed)
  const [values, setValues] = useState<Record<string, CellValue>>(() => Object.fromEntries(needs.filter((f) => f.kind === 'checkbox').map((f) => [f.name, false])))
  const [labels, setLabels] = useState<Record<string, string | null>>({})
  // 填的時候同事也加了同名的，先問清楚，才不會變成兩筆。
  const [twin, setTwin] = useState<{ name: string; choice: Choice } | null>(null)
  const same = twin?.name === name.trim() ? twin.choice : null
  const { error, busy, run } = useAction(async () => {
    const choice = same ? undefined : await twinOf(name.trim())
    if (choice) return setTwin({ name: name.trim(), choice })
    onAdded(await api.insert(table.name, { ...values, [table.labelField!]: name.trim() }), name.trim())
  }, () => {})
  const ready = !busy && !!name.trim() && needs.every((f) => values[f.name] !== undefined && values[f.name] !== null && values[f.name] !== '')
  return (
    <div className="new-linked" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !isComposing(e) && e.target instanceof HTMLInputElement) { e.preventDefault(); if (ready) run() } }}
      // 存的時候按鈕暫時不能按，焦點會掉出去；格子不能因此以為填完了，把這裡關掉。
      onBlur={stop} onPointerDown={stop} onMouseDown={stop} onClick={stop} onDoubleClick={stop} onPaste={stop} onCopy={stop} onCut={stop}>
      <Dialog title={`加到「${table.name}」`} onClose={onClose}>
        <div className="stack">
          <p className="hint">「{table.name}」每一筆都要填這幾格，填好就會直接用在這裡。</p>
          <div className="record-field"><label htmlFor="linked-name">{table.labelField}</label><input id="linked-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          {needs.map((f, i) => (
            <div className="record-field" key={f.name}>
              <label htmlFor={`linked-${i}`}>{f.name}</label>
              <ValueInput id={`linked-${i}`} autoFocus={i === 0} field={f} value={values[f.name] ?? null} label={labels[f.name]}
                onChange={(v, label) => { setValues((all) => ({ ...all, [f.name]: v })); if (f.linkTable) setLabels((all) => ({ ...all, [f.name]: label ?? null })) }} />
            </div>
          ))}
          {same && <p className="notice warn" role="alert">「{table.name}」已經有「{same.label}」了，可能是同事剛剛加的。<button type="button" className="link" onClick={() => onUse(same)}>用已經有的那一筆</button></p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" onClick={onClose}>取消</button>
            <button type="button" className="primary" disabled={!ready} onClick={() => run()}>{same ? '還是再加一筆同名的' : '加進去'}</button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
