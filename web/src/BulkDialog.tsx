import { useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../shared/types.ts'
import { adjusted, amountOf, digitsOf, type Adjust } from './adjust.ts'
import { FieldChoices } from './Filters.tsx'
import { useAction } from './dialogs.tsx'
import { display, rowTitle } from './format.ts'
import { Dialog } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

const MOVES: [Adjust['by'], string][] = [['day', '天'], ['week', '週'], ['month', '個月'], ['year', '年']]
const SIZES: [Adjust['by'], string][] = [['percent', '%'], ['amount', '（固定的數）']]
const DIGITS: [number, string][] = [[0, '整數'], [1, '小數 1 位'], [2, '小數 2 位'], [-1, '十位'], [-2, '百位']]

const start = (field: Field, rows: Row[]): Adjust => (field.kind === 'date' ? { by: 'year', amount: '', down: false } : { by: 'percent', amount: '', down: false, digits: digitsOf(rows.map((r) => r.values[field.name])) })
/** 原本就各不相同的數字與日期，多半是要一起加減；預設成都改一樣，很容易把整欄蓋掉。 */
const usual = (field: Field, rows: Row[]) =>
  (['number', 'date'].includes(field.kind) && new Set(rows.map((r) => r.values[field.name]).filter((v) => v !== null && v !== undefined && v !== '')).size > rows.length / 2 ? start(field, rows) : null)

/** 把選取的每一筆，同樣的欄位改成一樣的內容，或照各自原本的數字與日期加減。 */
export function BulkDialog({ table, fields, rows, first, onClose, onSave }: {
  table: Table; fields: Field[]; rows: Row[]; /** 從欄位的選單打開時，已經知道要改哪一欄。 */ first?: Field; onClose: () => void; /** kept 是各自調整：選取的那幾筆多半還要改別的欄位。 */
  onSave: (fields: Field[], update: { id: string; values: Record<string, CellValue>; expect?: Record<string, CellValue> }[], kept: boolean) => Promise<void>
}) {
  const [field, setField] = useState<Field | null>(first ?? null)
  const [value, setValue] = useState<CellValue>(first?.kind === 'checkbox' ? true : null)
  const [label, setLabel] = useState<string | null>(null)
  const [how, setHow] = useState<Adjust | null>(first ? usual(first, rows) : null)
  const changes = field && how ? rows.flatMap((r) => { const to = adjusted(r.values[field.name], how); return to === null || to === r.values[field.name] ? [] : [{ row: r, to }] }) : []
  /** 還要一起改的另外幾欄，都是改成一樣的內容。 */
  const [others, setOthers] = useState<{ field: Field; value: CellValue; label: string | null }[]>([])
  const said = others.map((o) => `「${o.field.name}」改成「${o.field.kind === 'checkbox' ? (o.value ? '是' : '否') : display(o.field, { ...rows[0]!, values: { [o.field.name]: o.value }, labels: { [o.field.name]: o.label } })}」`)
  const { error, busy, run } = useAction(() => {
    const also = Object.fromEntries(others.map((o) => [o.field.name, o.value]))
    const to = new Map(changes.map((c) => [c.row.id, c]))
    return onSave([...others.map((o) => o.field), ...(field ? [field] : [])], rows.flatMap((r) => {
      const c = to.get(r.id)
      if (!field || !how) return [{ id: r.id!, values: field ? { ...also, [field.name]: value } : also }]
      return c || others.length ? [{ id: r.id!, values: { ...also, ...(c && { [field.name]: c.to }) }, ...(c && { expect: { [field.name]: r.values[field.name]! } }) }] : []
    }), !!how)
  }, onClose)
  const left = fields.filter((f) => !others.some((o) => o.field === f))
  const pick = (f: Field) => { setField(f); setValue(f.kind === 'checkbox' ? true : null); setLabel(null); setHow(usual(f, rows)) }
  const canAdjust = field?.kind === 'number' || field?.kind === 'date'
  const blank = field && how && amountOf(how.amount) ? rows.filter((r) => { const v = r.values[field.name]; return v === null || v === undefined || v === '' }).length : 0
  // 名稱一樣的（例如好幾台筆電）加上編號，才核對得出是哪幾筆。
  const titles = rows.map((r) => rowTitle(table.labelField, r)), code = new Set(titles).size < rows.length
    ? table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && new Set(rows.map((r) => r.values[f.name]).filter(Boolean)).size === rows.length) : undefined
  const named = (r: Row) => rowTitle(table.labelField, r) + (code ? `（${display(code, r)}）` : '')
  const [up, down] = field?.kind === 'date' ? ['往後移', '往前移'] : ['調高', '調低']
  const empty = value === null || value === ''
  return (
    <Dialog title={`一起修改${first ? '' : '選取的'} ${rows.length} 筆`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">{rows.slice(0, 5).map(named).join('、')}{rows.length > 5 && `，還有 ${rows.length - 5} 筆`}</p>
        {others.length > 0 && <ul className="next-list" aria-label="要改的欄位">{others.map((o, i) => <li key={o.field.name}><span>{said[i]}</span><button type="button" className="link" aria-label={`不改「${o.field.name}」`} onClick={() => setOthers(others.filter((x) => x !== o))}>不改了</button></li>)}</ul>}
        {!field ? <FieldChoices text={others.length ? '還要改哪一欄？' : '要改哪一欄？'} fields={left} onPick={pick} /> : (
          <>
            <label>要改哪一欄
              <select value={field.name} onChange={(e) => pick(fields.find((f) => f.name === e.target.value)!)}>
                {left.map((f) => <option key={f.name}>{f.name}</option>)}
              </select>
            </label>
            {canAdjust && (
              <div className="ideas" role="group" aria-label="怎麼改">
                <button type="button" aria-pressed={!how} onClick={() => setHow(null)}>都改成一樣</button>
                <button type="button" aria-pressed={!!how} onClick={() => setHow(how ?? start(field, rows))}>{field.kind === 'date' ? '各自往後或往前移' : '各自調高或調低'}</button>
              </div>
            )}
            {how ? (
              <>
                <div className="adjust">
                  <select aria-label="調整的方向" value={how.down ? 'down' : 'up'} onChange={(e) => setHow({ ...how, down: e.target.value === 'down' })}><option value="up">{up}</option><option value="down">{down}</option></select>
                  <input className="num" inputMode="decimal" aria-label="調整多少" autoFocus value={how.amount} onChange={(e) => setHow({ ...how, amount: e.target.value })} />
                  <select aria-label="單位" value={how.by} onChange={(e) => setHow({ ...how, by: e.target.value } as Adjust)}>{(field.kind === 'date' ? MOVES : SIZES).map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>
                  {'digits' in how && <label>算完四捨五入到
                    <select value={how.digits} onChange={(e) => setHow({ ...how, digits: Number(e.target.value) })}>
                      {(DIGITS.some(([d]) => d === how.digits) ? DIGITS : [...DIGITS, [how.digits, `小數 ${how.digits} 位`] as const]).map(([d, text]) => <option key={d} value={d}>{text}</option>)}
                    </select>
                  </label>}
                </div>
                {changes.length > 0 && (
                  <ul className="next-list" aria-label="改好的樣子">
                    {changes.slice(0, 6).map(({ row, to }) => <li key={row.id}><span className="ellipsis">{rowTitle(table.labelField, row)}</span><span><s>{display(field, row)}</s> → <b>{display(field, { ...row, values: { ...row.values, [field.name]: to } })}</b></span></li>)}
                    {changes.length > 6 && <li className="hint">還有 {changes.length - 6} 筆</li>}
                  </ul>
                )}
                {blank > 0 && <p className="hint">有 {blank} 筆的「{field.name}」是空白的，不會改。</p>}
                {amountOf(how.amount) && !changes.length && <p className="hint">照這樣算，沒有一筆會變。</p>}
              </>
            ) : <><label htmlFor="bulk-value">{rows.length} 筆的「{field.name}」都改成</label>
            <ValueInput key={field.name} id="bulk-value" field={field} value={value} label={label} autoFocus onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} /></>}
            {!how && left.length > 1 && <button type="button" className="link" disabled={field.kind !== 'checkbox' && empty} onClick={() => { setOthers([...others, { field, value, label }]); setField(null) }}>＋ 同時再改一欄</button>}
            <p className="hint">原本的內容會被蓋掉，改完可以按「復原」。</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {field && !how && !others.length && field.kind !== 'checkbox' && empty && <button type="button" className="danger quiet" disabled={busy} onClick={run}>清空這一欄</button>}
          <button type="button" onClick={onClose}>取消</button>
          {(field || others.length > 0) && <button className="primary" disabled={busy || (field !== null && (how ? !changes.length : empty && field.kind !== 'checkbox'))}>改 {how && changes.length && !others.length ? changes.length : rows.length} 筆</button>}
        </div>
      </form>
    </Dialog>
  )
}
