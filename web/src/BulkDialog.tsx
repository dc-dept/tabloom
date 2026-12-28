import { useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../shared/types.ts'
import { FieldChoices } from './Filters.tsx'
import { useAction } from './dialogs.tsx'
import { rowTitle } from './format.ts'
import { Dialog } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

/** 把選取的每一筆，同一個欄位改成一樣的內容。 */
export function BulkDialog({ table, fields, rows, onClose, onSave }: {
  table: Table; fields: Field[]; rows: Row[]; onClose: () => void; onSave: (field: Field, value: CellValue) => Promise<void>
}) {
  const [field, setField] = useState<Field | null>(null)
  const [value, setValue] = useState<CellValue>(null)
  const [label, setLabel] = useState<string | null>(null)
  const { error, busy, run } = useAction(() => onSave(field!, value), onClose)
  const pick = (f: Field) => { setField(f); setValue(f.kind === 'checkbox' ? true : null); setLabel(null) }
  const empty = value === null || value === ''
  return (
    <Dialog title={`把選取的 ${rows.length} 筆改成一樣`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">{rows.slice(0, 5).map((r) => rowTitle(table.labelField, r)).join('、')}{rows.length > 5 && `，還有 ${rows.length - 5} 筆`}</p>
        {!field ? <FieldChoices text="要改哪一欄？" fields={fields} onPick={pick} /> : (
          <>
            <label>要改哪一欄
              <select value={field.name} onChange={(e) => pick(fields.find((f) => f.name === e.target.value)!)}>
                {fields.map((f) => <option key={f.name}>{f.name}</option>)}
              </select>
            </label>
            <label htmlFor="bulk-value">{rows.length} 筆的「{field.name}」都改成</label>
            <ValueInput key={field.name} id="bulk-value" field={field} value={value} label={label} autoFocus onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} />
            <p className="hint">{empty && field.kind !== 'checkbox' ? '留空白就是清掉這一欄的內容。' : ''}原本的內容會被蓋掉，改完可以按「復原」。</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          {field && <button className={empty && field.kind !== 'checkbox' ? 'danger' : 'primary'} disabled={busy}>{empty && field.kind !== 'checkbox' ? `清空 ${rows.length} 筆` : `改 ${rows.length} 筆`}</button>}
        </div>
      </form>
    </Dialog>
  )
}
