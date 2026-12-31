import { maskText } from '../../../shared/access/mask.ts'
import type { ColumnLimit, Field, Row, Table } from '../../../shared/types.ts'
import { display } from '../ui/format.ts'
import { usePhone } from '../ui/phone.ts'

/** 眼睛：看得到、只看得到一半、看不到。 */
export function Eye({ as }: { as: ColumnLimit | 'show' }) {
  return (
    <svg className="eye" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.8" fill={as === 'show' ? 'currentColor' : 'none'} />
      {as === 'hide' && <path d="M4 20 20 4" />}
    </svg>
  )
}

/** 照設定畫出對方打開這張表的樣子：藏起來的整欄蓋住，不用讀說明也看得懂。 */
export function SeenAs({ table, rows, columns, who }: { table: Table; rows: Row[]; columns: Record<string, ColumnLimit>; who: string }) {
  const room = usePhone() ? 3 : 5
  if (!rows.length) return null
  const all = table.fields.filter((f) => !(f.primaryKey && f.readonly))
  const label = all.find((f) => f.name === table.labelField)
  const shut = all.filter((f) => f !== label && columns[f.name]).slice(0, label ? room - 1 : room)
  const near = all.filter((f) => f !== label && !shut.includes(f)).slice(0, room - shut.length - (label ? 1 : 0))
  const shown = all.filter((f) => f === label || shut.includes(f) || near.includes(f))
  const cell = (f: Field, r: Row) => (columns[f.name] === 'hide' ? '' : columns[f.name] === 'mask' ? maskText(f.kind, String(r.values[f.name] ?? '')) : display(f, r))
  return (
    <figure className="seen-as">
      <figcaption>{who} 打開會看到</figcaption>
      <table>
        <thead><tr>{shown.map((f) => <th key={f.name} data-as={columns[f.name]}><span className="ellipsis">{f.name}</span></th>)}</tr></thead>
        <tbody>{rows.slice(0, 3).map((r, i) => <tr key={r.id ?? i}>{shown.map((f) => (
          columns[f.name] === 'hide'
            ? i === 0 && <td key={f.name} data-as="hide" rowSpan={Math.min(3, rows.length)}><Eye as="hide" />看不到</td>
            : <td key={f.name} data-as={columns[f.name]}><span className="ellipsis">{cell(f, r)}</span></td>
        ))}</tr>)}</tbody>
      </table>
    </figure>
  )
}
