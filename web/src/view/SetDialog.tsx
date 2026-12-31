import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { joinSet, canBeInSet, piecesOf, sharedUnit, spelled } from '../../../shared/row/sets.ts'
import { isComplete, markFilters, MAX_PARTS, MAX_SAYS, type Field, type FieldSet, type Mark, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { ConditionInputs, newFilter } from './Filters.tsx'
import { display } from '../ui/format.ts'
import { Swatches } from './LookDialog.tsx'
import { markText } from './MarksDialog.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const RED = 7
/** 數字多半是超過多少，日期多半是過期了，其他的多半是還沒填。 */
const newMark = (f: Field): Mark => ({ ...(f.kind === 'number' ? { field: f.name, op: 'gt' } : f.kind === 'date' || f.kind === 'datetime' ? { field: f.name, op: 'past' } : f.kind === 'checkbox' ? newFilter(f) : { field: f.name, op: 'empty' }), color: RED, row: false })

/** 哪幾欄寫在同一格、中間寫什麼、什麼時候變色。存在表格上，每張寬表都一樣。 */
export function SetDialog({ table, set, cells, taken, onClose, onDone }: { table: Table; /** 沒有就是新的一組。 */ set?: FieldSet; /** 格子裡已經有的，先放進來。 */ cells: string[]; /** 當成列或欄的，不能再放進格子裡。 */ taken: string[]; onClose: () => void; /** id 是 null 時是把這一組拿掉。 */ onDone: (id: string | null, fields: string[]) => Promise<void> }) {
  const api = useApi()
  const free = table.fields.filter((f) => canBeInSet(f) && !taken.includes(f.name) && !table.sets.some((s) => s !== set && s.parts.some((p) => p.field === f.name)))
  const [now, setNow] = useState<FieldSet>(() => {
    if (set) return set
    // 格子裡已經有的先放，不到兩欄時，補上同一種類型的。
    const first = free.filter((f) => cells.includes(f.name)), more = free.filter((f) => !first.includes(f)).toSorted((a, b) => Number(b.kind === first[0]?.kind) - Number(a.kind === first[0]?.kind))
    const start = [...first, ...more].slice(0, Math.max(2, Math.min(first.length, MAX_PARTS)))
    return { id: `s${Date.now().toString(36)}`, name: '', parts: start.map((f, i) => ({ field: f.name, ...(i && { before: ' / ' }) })) }
  })
  const [marks, setMarks] = useState(table.marks)
  const pieces = piecesOf(table, now), left = free.filter((f) => !now.parts.some((p) => p.field === f.name)), fields = table.fields.filter((f) => !(f.primaryKey && f.readonly) && f.kind !== 'masked')
  const part = (i: number, patch: Partial<FieldSet['parts'][number]>) => setNow({ ...now, parts: now.parts.with(i, { ...now.parts[i]!, ...patch }) })
  const move = (i: number, by: number) => {
    // 前後的字留在原本的位置，只換欄位。
    const names = now.parts.map((p) => p.field), other = names[i + by]!
    names[i + by] = names[i]!; names[i] = other
    setNow({ ...now, parts: now.parts.map((p, n) => ({ ...p, field: names[n]! })) })
  }
  const keep = (s: FieldSet | null) => table.sets.some((x) => x === set) ? table.sets.flatMap((x) => (x === set ? s ?? [] : x)) : s ? [...table.sets, s] : table.sets
  const { error, busy, run } = useAction(async () => {
    const clean = { ...now, name: now.name.trim(), parts: now.parts.map(({ field, before, after }) => ({ field, ...(before && { before }), ...(after && { after }) })) }
    if (JSON.stringify(marks) !== JSON.stringify(table.marks)) await api.saveMarks(table.name, marks)
    await api.saveSets(table.name, keep(clean))
    await onDone(clean.id, clean.parts.map((p) => p.field))
  }, onClose)
  const removal = useAction(async () => { await api.saveSets(table.name, keep(null)); await onDone(null, []) }, onClose)

  /** 用真的資料看一眼：填得最完整的那一筆。 */
  const [sample, setSample] = useState<Row | null>(null), names = now.parts.map((p) => p.field).join('\n')
  useEffect(() => {
    const abort = new AbortController()
    api.query(table.name, { match: 'all', filters: names.split('\n').slice(0, 1).map((field) => ({ field, op: table.fields.find((f) => f.name === field)?.kind === 'checkbox' ? 'isTrue' : 'notEmpty' })), sorts: [], search: '', limit: 30, offset: 0 }, abort.signal)
      .then(({ rows }) => { const count = (r: Row) => names.split('\n').filter((n) => display(table.fields.find((f) => f.name === n)!, r)).length; setSample(rows.toSorted((a, b) => count(b) - count(a))[0] ?? null) }, () => {})
    return () => abort.abort()
  }, [api, table, names])
  const ready = now.parts.length > 1 && marks.every((m) => markFilters(m).every(isComplete)), unit = sharedUnit(pieces)

  return createPortal(
    <Dialog wide title="寫在同一格" onClose={onClose}>
      {/* 這個視窗可能在另一張表單裡打開，不能連外面那張一起送出。 */}
      <form className="set-form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); run() }}>
        <Hint>只是寫在一起，存的還是一欄一欄，所以照樣可以排序、篩選和加總。</Hint>
        <label className="set-name">名稱<input value={now.name} maxLength={40} placeholder={`可以不取，就寫「${spelled(pieces)}」`} onChange={(e) => setNow({ ...now, name: e.target.value })} /></label>
        <ol className="set-parts">
          {now.parts.map((p, i) => {
            const of = table.fields.find((f) => f.name === p.field), mine = marks.flatMap((m, n) => (m.field === p.field && !m.row ? [{ m, n }] : []))
            return (
              <li key={i}>
                <div className="set-part">
                  <input aria-label={`「${p.field}」前面的字`} placeholder="前面" maxLength={10} value={p.before ?? ''} onChange={(e) => part(i, { before: e.target.value })} />
                  <select aria-label={`第 ${i + 1} 段`} value={p.field} onChange={(e) => part(i, { field: e.target.value })}>{[...of ? [of] : [], ...left].map((f) => <option key={f.name}>{f.name}</option>)}</select>
                  <input aria-label={`「${p.field}」後面的字`} placeholder="後面" maxLength={10} value={p.after ?? ''} onChange={(e) => part(i, { after: e.target.value })} />
                  <button type="button" className="icon" aria-label={`「${p.field}」往前`} disabled={!i} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="icon" aria-label={`「${p.field}」往後`} disabled={i === now.parts.length - 1} onClick={() => move(i, 1)}>↓</button>
                  {now.parts.length > 2 && <button type="button" className="icon" aria-label={`拿掉「${p.field}」`} onClick={() => setNow({ ...now, parts: now.parts.toSpliced(i, 1) })}>✕</button>}
                  {of && <button type="button" className="link" onClick={() => setMarks([...marks, newMark(of)])}>＋ 設標準</button>}
                </div>
                {mine.map(({ m, n }) => (
                  <div key={n} className="mark" data-hue={m.color}>
                    <div className="condition"><ConditionInputs fields={fields} value={m} only onChange={({ field, op, value, than }) => setMarks(marks.with(n, { field, op, ...(value !== undefined && { value }), ...(than !== undefined && { than }), ...(m.and && { and: m.and }), ...(m.says && { says: m.says }), color: m.color, row: false }))} />
                      <button type="button" className="icon" aria-label="移除這個標準" onClick={() => setMarks(marks.toSpliced(n, 1))}>✕</button></div>
                    {m.and && <p className="hint">而且{markText({ ...m.and[0]!, and: m.and.slice(1), color: 0, row: false }, fields)}</p>}
                    <div className="mark-how"><label>就寫<input className="mark-says" aria-label={`「${p.field}」的標準怎麼稱呼`} placeholder="例如：超過規格" maxLength={MAX_SAYS} value={m.says ?? ''} onChange={(e) => setMarks(marks.with(n, { ...m, says: e.target.value || undefined }))} /></label>
                      <Swatches label="顏色" value={m.color} onChange={(color) => setMarks(marks.with(n, { ...m, color }))} /></div>
                  </div>
                ))}
              </li>
            )
          })}
        </ol>
        {left.length > 0 && now.parts.length < MAX_PARTS && <button type="button" className="link" onClick={() => setNow({ ...now, parts: [...now.parts, { field: left[0]!.name, before: ' / ' }] })}>＋ 再加一欄</button>}
        <figure className="set-look"><figcaption className="hint">先看一眼</figcaption><p>{sample ? joinSet(pieces, (f) => (f.kind === 'checkbox' ? sample.values[f.name] ? '☑' : '☐' : display(f, sample))) : `${spelled(pieces)}${unit && `（${unit}）`}`}</p></figure>
        {(error || removal.error) && <p className="error" role="alert">{error || removal.error}</p>}
        <div className="actions">
          {set && <button type="button" className="danger-text" disabled={removal.busy} title="內容不會動，每一張寬表都改回並排的小欄" onClick={() => removal.run()}>不再寫在同一格</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !ready}>儲存</button>
        </div>
      </form>
    </Dialog>, document.body)
}
