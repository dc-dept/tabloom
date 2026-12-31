import { useState } from 'react'
import type { Field, Row, Table } from '../../../shared/types.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 每一種東西裡最低的那幾筆，一樣低的都算。 */
export function lowestOf(rows: Row[], by: string, price: string): Row[] {
  const of = (r: Row) => JSON.stringify(r.values[by])
  const priced = rows.filter((r) => r.id && (r.values[by] ?? '') !== '' && (r.values[price] ?? '') !== '')
  const least = new Map<string, number>()
  for (const r of priced) least.set(of(r), Math.min(least.get(of(r)) ?? Infinity, Number(r.values[price])))
  return priced.filter((r) => Number(r.values[price]) === least.get(of(r)))
}

/** 比價時常見的條件：幾天內要到、哪一天以前要到。 */
export const limitsOf = (table: Table, price: string): Field[] => table.fields
  .filter((f) => !f.primaryKey && f.name !== price && ((f.kind === 'number' && /天數|日數|交期|工期|距離|保固|起訂|最少|最低/.test(f.name)) || (f.kind === 'date' && /交期|交貨|到貨|期限|有效/.test(f.name)))).slice(0, 3)
/** 保固和有效期限是越久越好，其他的都是不要超過。 */
const atLeast = (f: Field) => /保固|有效/.test(f.name)

/** 挑最便宜的以前，先問有沒有別的條件，才不會挑到太晚才送來的。 */
export function LowestDialog({ by, price, limits, onClose, onPick }: { by: string; price: string; limits: Field[]; onClose: () => void; onPick: (fits: (row: Row) => boolean, said: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const used = limits.filter((f) => values[f.name]?.trim())
  const fits = (r: Row) => used.every((f) => {
    const own = r.values[f.name] ?? '', limit = values[f.name]!.trim()
    if (own === '') return false
    const gap = f.kind === 'number' ? Number(own) - Number(limit) : String(own).localeCompare(limit)
    return atLeast(f) ? gap >= 0 : gap <= 0
  })
  return (
    <Dialog title={`挑出每個「${by}」最低的「${price}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onPick(fits, used.map((f) => `「${f.name}」${atLeast(f) ? '至少' : '不超過'} ${values[f.name]!.trim()}`).join('、')) }}>
        <Hint>還有別的條件嗎？沒有的話空著就好。</Hint>
        {limits.map((f, i) => (
          <label key={f.name}>{f.name}{atLeast(f) ? '至少' : '不超過'}
            <input autoFocus={i === 0} type={f.kind === 'number' ? 'number' : 'date'} step="any" placeholder="不限" value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
          </label>
        ))}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary">挑選</button></div>
      </form>
    </Dialog>
  )
}
