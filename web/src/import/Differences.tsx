import type { ReactNode } from 'react'
import { display, rowTitle } from '../ui/format.ts'
import type { Field, Row, Table } from '../../../shared/types.ts'
import { Tallies } from '../ui/ui.tsx'

/** 看過差異之後要做什麼：只核對不改內容，或更新進表格。 */
export type Use = 'look' | 'write'

const FIRST = 20

/** 名單和表格差在哪裡，再選要做什麼。貼上、選檔案都先看到這一段，說法一樣。 */
export function Differences({ same, changed, listOnly, tableOnly, ask = 0, use, onUse, note, locked = false, data }: {
  same: number; changed: number; listOnly: number; /** 還沒算出來時是 null。 */ tableOnly: number | null; ask?: number; use: Use; onUse: (use: Use) => void
  /** 選「只核對」還能做的事。 */ note: ReactNode; /** 不能改這張表的內容。 */ locked?: boolean; /** 捲到這裡。 */ data?: boolean
}) {
  return (
    <section className="destination uses" aria-label="和表格差在哪裡" data-first={data || undefined}>
      <Tallies list={[[ask, '要你決定', 'bad'], [changed, '內容不同', 'main'], [listOnly, '只在名單上', 'main'], [tableOnly ?? 0, '只在表格裡', 'main'], [same, '內容一樣']]} />
      <h2>接下來要做什麼？</h2>
      <div className="destinations">
        <button type="button" aria-pressed={use === 'look'} onClick={() => onUse('look')}><strong>只核對</strong><span className="hint">{note}</span></button>
        <button type="button" aria-pressed={use === 'write'} disabled={locked} onClick={() => onUse('write')}><strong>更新進表格</strong><span className="hint">{locked ? '你不能新增或修改這張表' : '按最後的按鈕才寫入'}</span></button>
      </div>
    </section>
  )
}

/** 只核對時，內容不同的逐筆列出來，只看不改。 */
export function Unlike({ table, list }: { table: Table; list: { row: Row; changes: { field: Field; now: string }[] }[] }) {
  return list.length > 0 && (
    <section className="merge-list" aria-label="內容不同的">
      <section><h3>內容不同的 {list.length.toLocaleString()} 筆 <small>前面是表格裡的，後面是名單上的</small></h3>
      <ul>{list.map(({ row, changes }) => <li key={row.id}><p><strong>{rowTitle(table, row)}</strong>{changes.map(({ field, now }) => {
        const old = display(field, row)
        return <span key={field.name} className="edit">{field.name} {old ? <del>{old}</del> : <small>空白</small>} → <b>{now}</b></span>
      })}</p></li>)}</ul></section>
    </section>
  )
}

/** 名單上有、表格裡沒有的，或反過來；只列名稱。 */
export function Names({ title, names, total }: { title: string; names: string[]; total: number }) {
  return total > 0 && (
    <section><h3>{title} {total.toLocaleString()} 筆</h3><p>{names.slice(0, FIRST).join('、')}{total > Math.min(FIRST, names.length) && '…'}</p></section>
  )
}
