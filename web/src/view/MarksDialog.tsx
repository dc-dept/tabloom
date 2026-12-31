import { Fragment, useEffect, useState } from 'react'
import { isComplete, markFilters, MAX_SAYS, OPS, type Field, type Filter, type Mark, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { ConditionInputs, FieldChoices, newFilter } from './Filters.tsx'
import { conditionText } from '../ui/format.ts'
import { DONE } from '../ui/names.ts'
import { marksChip } from './marks.ts'
import { Swatches } from './LookDialog.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const RED = 7
/** 最常標的是過期的日期，而且要整列才醒目。 */
const newMark = (f: Field, fields: Field[]): Mark => {
  if (!OPS[f.kind].includes('past')) return { ...newFilter(f), color: RED, row: false }
  // 做完的不算過期：看得出哪個選項是做完的，就先幫他加上。
  const state = fields.find((x) => x.kind === 'select' && x.options?.some((o) => DONE.test(o))), done = state?.options!.find((o) => DONE.test(o))
  return { field: f.name, op: 'past', ...(done && { and: [{ field: state!.name, op: 'isNot', value: done }] }), color: RED, row: true }
}
const ready = (m: Mark) => markFilters(m).every(isComplete)
export const markText = (m: Mark, fields: Field[]) => conditionText({ match: 'all', filters: markFilters(m) }, fields)

/** 過期的標好了，接著要標的多半是快到期的。 */
const another = (marks: Mark[], fields: Field[]): Mark => {
  const last = marks.at(-1)!, f = fields.find((x) => x.name === last.field)!
  return last.op === 'past' ? { field: last.field, op: 'within', value: '30', ...(last.and && { and: last.and }), color: 1, row: last.row } : { ...newMark(f, fields), color: (last.color + 2) % 8 }
}

/** 第二個條件多半是狀態：過期了，而且還沒處理。 */
const nextField = (fields: Field[], m: Mark) => { const left = fields.filter((f) => !markFilters(m).some((c) => c.field === f.name)); return left.find((f) => f.kind === 'select' && /狀態|進度|階段|結果/.test(f.name)) ?? left.find((f) => f.kind === 'select' || f.kind === 'checkbox') ?? left[0] ?? fields[0]! }

/** 符合條件的資料自動標上顏色；存在表格上，每個檢視都一樣。 */
export function MarksDialog({ table, field, onClose, onDone }: { table: Table; /** 從欄位名稱的選單打開時，直接加一條。 */ field?: Field; onClose: () => void; onDone: (count: number) => Promise<void> }) {
  const api = useApi()
  const fields = table.fields.filter((f) => !(f.primaryKey && f.readonly) && f.kind !== 'masked')
  const [marks, setMarks] = useState<Mark[]>(() => (field && !table.marks.some((m) => m.field === field.name) ? [...table.marks, newMark(field, fields)] : table.marks))
  const { error, busy, run } = useAction(async () => { await api.saveMarks(table.name, marks); await onDone(marks.length) }, onClose)
  const set = (i: number, patch: Partial<Mark>) => setMarks(marks.with(i, { ...marks[i]!, ...patch }))

  return (
    <Dialog wide title="上色" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {!marks.length ? <FieldChoices text="符合條件的會自動標上顏色，內容改了，顏色也跟著變。要看哪個欄位？" fields={fields} onPick={(f) => setMarks([newMark(f, fields)])} /> : (
          <>
            {marks.map((m, i) => (
              <Fragment key={i}>{i === 1 && <Hint>同一筆符合好幾個顏色時，用上面的顏色。</Hint>}<div className="mark" data-hue={m.color}>
                <div className="condition">
                  <ConditionInputs fields={fields} value={m} onChange={({ field, op, value, than }) => setMarks(marks.with(i, { field, op, ...(value !== undefined && { value }), ...(than !== undefined && { than }), ...(m.and && { and: m.and }), ...(m.says && { says: m.says }), color: m.color, row: m.row }))} />
                  <button type="button" className="icon" aria-label="移除這個顏色" onClick={() => setMarks(marks.toSpliced(i, 1))}>✕</button>
                </div>
                {m.and?.map((c, n) => (
                  <Fragment key={n}><p className="hint">而且</p><div className="condition also">
                    <ConditionInputs fields={fields} value={c} onChange={(next) => set(i, { and: m.and!.with(n, next) })} />
                    <button type="button" className="icon" aria-label="移除這個條件" onClick={() => set(i, { and: m.and!.length > 1 ? m.and!.toSpliced(n, 1) : undefined })}>✕</button>
                  </div></Fragment>
                ))}
                {fields.length > 1 && (m.and?.length ?? 0) < 5 && <button type="button" className="link more" title="例如過期了，而且狀態不是完成" onClick={() => set(i, { and: [...(m.and ?? []), newFilter(nextField(fields, m))] })}>＋ 而且還要符合…</button>}
                <div className="mark-how">
                  <Swatches label="顏色" value={m.color} onChange={(color) => set(i, { color })} />
                  <select aria-label="標在哪裡" value={String(m.row)} onChange={(e) => set(i, { row: e.target.value === 'true' })}>
                    <option value="false">{marksChip(fields.find((f) => f.name === m.field)!) ? `只標「${m.field}」的標籤` : `只標「${m.field}」這一格`}</option>
                    <option value="true">標一整列</option>
                  </select>
                  <input className="mark-says" aria-label="這個顏色怎麼稱呼" placeholder="說法，例如：超過規格" maxLength={MAX_SAYS} value={m.says ?? ''} onChange={(e) => set(i, { says: e.target.value || undefined })} />
                  <Matching table={table} mark={m} above={marks.slice(0, i).filter((x) => x.row === m.row && (m.row || x.field === m.field))} />
                </div>
              </div></Fragment>
            ))}
            <button type="button" className="link" onClick={() => { setMarks([...marks, another(marks, fields)]); setTimeout(() => [...document.querySelectorAll('.mark')].at(-1)?.scrollIntoView({ block: 'nearest' })) }}>＋ 再加一個顏色</button>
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

/** 現在有幾筆會上色，設錯條件時馬上看得出來；above 是排在前面的顏色，已經被它們標走的另外算。 */
function Matching({ table, mark, above }: { table: Table; mark: Mark; above: Mark[] }) {
  const api = useApi()
  const [count, setCount] = useState<{ all: number; taken: number } | null>(null)
  const filters = JSON.stringify(markFilters(mark)), before = JSON.stringify(above.filter(ready).map(markFilters))
  useEffect(() => {
    setCount(null)
    if (!ready(mark)) return
    const abort = new AbortController()
    const find = (all: Filter[], limit: number) => api.query(table.name, { match: 'all', filters: all, sorts: [], search: '', limit, offset: 0 }, abort.signal)
    const timer = setTimeout(async () => {
      try {
        const mine = JSON.parse(filters) as Filter[]
        const [{ total }, ...both] = await Promise.all([find(mine, 1), ...(JSON.parse(before) as Filter[][]).map((b) => find([...mine, ...b], 500))])
        // 同一筆可能符合好幾個前面的顏色，只算一次。
        setCount({ all: total, taken: both.length === 1 ? both[0]!.total : new Set(both.flatMap((p) => p.rows.map((r) => r.id))).size })
      } catch { /* 關掉或正在改條件。 */ }
    }, 250)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table.name, filters, before])
  return <span className="hint" role="status">{count === null ? '' : !count.all ? '現在沒有符合的資料' : `現在有 ${(count.all - count.taken).toLocaleString()} 筆會上色${count.taken ? `，另外 ${count.taken.toLocaleString()} 筆已經是上面的顏色` : ''}`}</span>
}

/** 每種顏色代表什麼；按一下只看那些資料。 */
export function MarksLegend({ table, onPick }: { table: Table; onPick: (mark: Mark) => void }) {
  if (!table.marks.length) return null
  return (
    <div className="legend marks-legend" aria-label="顏色的意思">
      {table.marks.map((m, i) => (
        <button key={i} title={m.says ? `${markText(m, table.fields)}。按一下只看這些資料` : '只看這些資料'} onClick={() => onPick(m)}><span className="dot" data-hue={m.color} />{m.says ?? markText(m, table.fields)}</button>
      ))}
    </div>
  )
}
