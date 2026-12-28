import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { Arrangement, Field, Group, RowPage, Table } from '../../shared/types.ts'
import { tint, usePaint } from './marks.ts'
import { display, groupText, totalLabel, totalText } from './format.ts'

/** 印在紙上的樣子：只有標題與表格，沒有選單與按鈕。平常看不到，列印時才出現。 */
export function PrintSheet({ table, title, note, fields, groupBy, page, arrangement, onDone }: {
  table: Table; title: string; note: string; fields: Field[]; groupBy: Field[]; page: RowPage; arrangement: Arrangement; onDone: () => void
}) {
  useEffect(() => {
    // 列印視窗關閉後才拿掉，否則紙上會是空白。
    addEventListener('afterprint', onDone)
    print()
    return () => removeEventListener('afterprint', onDone)
  }, [])
  const sums = (totals: RowPage['totals']) => fields.map((f) => {
    const total = arrangement.totals?.[f.name]
    return total ? `${f.name}${totalLabel(total, f.kind)} ${totalText(f, total, totals[f.name])}` : ''
  }).filter(Boolean).join('，')
  const head = ({ path, label, count, totals }: Group) => {
    const field = groupBy[path.length - 1]
    return field && <tr className="group"><th colSpan={fields.length}>{path.length > 1 && '　'}{groupText(field, path.at(-1)!, label)}（{count.toLocaleString()} 筆{sums(totals) && `，${sums(totals)}`}）</th></tr>
  }
  let r = 0
  const paintRow = usePaint(table)
  const row = (i: number) => {
    const painted = paintRow(page.rows[i]!)
    return <tr key={page.rows[i]!.id ?? i}>{fields.map((f) => <td key={f.name} {...tint(painted.cells[f.name] ?? painted.row)} data-kind={f.kind}>{f.kind === 'checkbox' ? (page.rows[i]!.values[f.name] ? '✓' : '') : display(f, page.rows[i]!)}</td>)}</tr>
  }
  return createPortal(
    <div className="print-sheet">
      {/* 欄位多的時候橫著印才放得下。 */}
      <style>{`@page { size: A4 ${fields.length > 6 ? 'landscape' : 'portrait'}; margin: 12mm; }`}</style>
      <h1>{title}</h1>
      <p>{note}</p>
      <table>
        <thead><tr>{fields.map((f) => <th key={f.name} data-kind={f.kind}>{f.name}</th>)}</tr></thead>
        {page.groups.map((g) => {
          const from = r
          if (g.path.length === groupBy.length) while (page.rows[r]?.group?.every((k, i) => k === g.path[i])) r++
          return <tbody key={JSON.stringify(g.path)}>{head(g)}{Array.from({ length: r - from }, (_, i) => row(from + i))}</tbody>
        })}
        <tbody>{Array.from({ length: page.rows.length - r }, (_, i) => row(r + i))}</tbody>
      </table>
      {sums(page.totals) && <p>合計：{sums(page.totals)}</p>}
    </div>, document.body)
}
