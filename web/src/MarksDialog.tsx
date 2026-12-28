import { useEffect, useState } from 'react'
import { isComplete, OPS, type Field, type Filter, type Mark, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { ConditionInputs, FieldChoices, newFilter } from './Filters.tsx'
import { conditionText } from './format.ts'
import { marksChip } from './marks.ts'
import { Swatches } from './LookDialog.tsx'
import { Dialog } from './ui.tsx'

const RED = 7
/** 最常標的是過期的日期，而且要整列才醒目。 */
const newMark = (f: Field): Mark => ({ ...(OPS[f.kind].includes('past') ? { field: f.name, op: 'past' } : newFilter(f)), color: RED, row: OPS[f.kind].includes('past') })
const ready = (m: Filter) => isComplete(m)
export const markText = (m: Mark, fields: Field[]) => conditionText({ match: 'all', filters: [m] }, fields)

/** 符合條件的資料自動標上顏色；存在表格上，每個檢視都一樣。 */
export function MarksDialog({ table, field, onClose, onDone }: { table: Table; /** 從欄位名稱的選單打開時，直接加一條。 */ field?: Field; onClose: () => void; onDone: (count: number) => Promise<void> }) {
  const api = useApi()
  const fields = table.fields.filter((f) => !(f.primaryKey && f.readonly))
  const [marks, setMarks] = useState<Mark[]>(() => (field && !table.marks.some((m) => m.field === field.name) ? [...table.marks, newMark(field)] : table.marks))
  const { error, busy, run } = useAction(async () => { await api.saveMarks(table.name, marks); await onDone(marks.length) }, onClose)
  const set = (i: number, patch: Partial<Mark>) => setMarks(marks.with(i, { ...marks[i]!, ...patch }))

  return (
    <Dialog wide title="依條件上色" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {!marks.length ? <FieldChoices text="符合條件的會自動標上顏色，內容改了，顏色也跟著變。要看哪個欄位？" fields={fields} onPick={(f) => setMarks([newMark(f)])} /> : (
          <>
            {marks.map((m, i) => (
              <div className="mark" data-hue={m.color} key={i}>
                <div className="condition">
                  <ConditionInputs fields={fields} value={m} onChange={({ field, op, value, than }) => setMarks(marks.with(i, { field, op, ...(value !== undefined && { value }), ...(than !== undefined && { than }), color: m.color, row: m.row }))} />
                  <button type="button" className="icon" aria-label="移除這個顏色" onClick={() => setMarks(marks.toSpliced(i, 1))}>✕</button>
                </div>
                <div className="mark-how">
                  <Swatches label="顏色" value={m.color} onChange={(color) => set(i, { color })} />
                  <select aria-label="標在哪裡" value={String(m.row)} onChange={(e) => set(i, { row: e.target.value === 'true' })}>
                    <option value="false">{marksChip(fields.find((f) => f.name === m.field)!) ? `只標「${m.field}」的標籤` : `只標「${m.field}」這一格`}</option>
                    <option value="true">標一整列</option>
                  </select>
                  <Matching table={table} mark={m} />
                </div>
              </div>
            ))}
            <button type="button" className="link" onClick={() => setMarks([...marks, { ...newMark(fields.find((f) => f.name === marks.at(-1)!.field)!), color: (marks.at(-1)!.color + 2) % 8 }])}>＋ 再加一個顏色</button>
            {marks.length > 1 && <p className="hint">同一格符合好幾個條件時，用上面的那一個。</p>}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !marks.every(ready) || (!marks.length && !table.marks.length)}>儲存</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 現在有幾筆會上色，設錯條件時馬上看得出來。 */
function Matching({ table, mark }: { table: Table; mark: Mark }) {
  const api = useApi()
  const [count, setCount] = useState<number | null>(null)
  const { field, op, value, than } = mark
  useEffect(() => {
    setCount(null)
    if (!ready({ field, op, value, than })) return
    const abort = new AbortController()
    const timer = setTimeout(() => api.query(table.name, { match: 'all', filters: [{ field, op, value, than }], sorts: [], search: '', limit: 1, offset: 0 }, abort.signal).then((p) => setCount(p.total), () => {}), 250)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table.name, field, op, value, than])
  return <span className="hint" role="status">{count === null ? '' : count ? `現在有 ${count.toLocaleString()} 筆會上色` : '現在沒有符合的資料'}</span>
}

/** 每種顏色代表什麼；按一下只看那些資料。 */
export function MarksLegend({ table, onPick }: { table: Table; onPick: (mark: Mark) => void }) {
  if (!table.marks.length) return null
  return (
    <div className="legend marks-legend" aria-label="顏色的意思">
      {table.marks.map((m, i) => (
        <button key={i} title="只看這些資料" onClick={() => onPick(m)}><span className="dot" data-hue={m.color} />{markText(m, table.fields)}</button>
      ))}
    </div>
  )
}
