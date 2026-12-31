import { useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Field, Group } from '../../../shared/types.ts'
import { groupText } from '../ui/format.ts'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'

/** 每一組各有幾個，例如每桌幾份素食：一組一列，沒有的寫 0，直接給餐廳。 */
export function CrossDialog({ title, by, sub, unit, groups, onClose, onSave }: { title: string; by: Field; sub: Field; unit: string; groups: Group[]; /** 存成一張圖，下次打開就看得到。 */ onSave?: (() => void) | undefined; onClose: () => void }) {
  const [copied, setCopied] = useState(false), [printing, setPrinting] = useState(false)
  const text = (f: Field, g: Group) => groupText(f, g.path.at(-1)!, g.label)
  const tops = groups.filter((g) => g.path.length === 1), inner = groups.filter((g) => g.path.length === 2)
  const heads = [...new Set(inner.map((g) => text(sub, g)))].toSorted((a, b) => Number(a === '（還沒填）') - Number(b === '（還沒填）'))
  const rows = tops.map((t) => ({ name: text(by, t), all: t.count, each: heads.map((h) => inner.find((g) => g.path[0] === t.path[0] && text(sub, g) === h)?.count ?? 0) }))
  const sums = heads.map((_, i) => rows.reduce((n, r) => n + r.each[i]!, 0)), all = rows.reduce((n, r) => n + r.all, 0)
  // 一樣多的都算最多；太多組一樣時說了也沒用。
  const most = heads.map((_, i) => Math.max(...rows.map((r) => r.each[i]!)))
  const lines = [[by.name, ...heads, '合計'], ...rows.map((r) => [r.name, ...r.each, r.all]), ['合計', ...sums, all]]
  const sheet = (
    <table className="two-by-two">
      <thead><tr>{lines[0]!.map((h, i) => <th key={i} data-kind={i ? 'number' : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.name}><th>{r.name}</th>{r.each.map((n, i) => <td key={i} data-kind="number">{n.toLocaleString()}</td>)}<td data-kind="number">{r.all.toLocaleString()}</td></tr>)}</tbody>
      <tfoot><tr><th>合計</th>{[...sums, all].map((n, i) => <td key={i} data-kind="number">{n.toLocaleString()}</td>)}</tr></tfoot>
    </table>
  )
  return (
    <Dialog title={title} onClose={onClose}>
      {sheet}
      {heads.map((h, i) => { const top = rows.filter((r) => r.each[i] === most[i]); return top.length <= 3 && top.length < rows.length && <Hint key={h}>「{h}」最多的是 {top.map((r) => r.name).join('、')}，{top.length > 1 ? '各 ' : ''}{most[i]!.toLocaleString()} {unit}。</Hint> })}
      <div className="actions">
        <button type="button" onClick={() => { if (copyToClipboard(lines.map((l) => l.join('\t')).join('\n'))) setCopied(true) }}>{copied ? '已複製' : '複製'}</button>
        <button type="button" onClick={() => { flushSync(() => setPrinting(true)); addEventListener('afterprint', () => setPrinting(false), { once: true }); print() }}>列印這張小表</button>
        {onSave && <button type="button" onClick={onSave}>存成畫面，下次直接看</button>}
        <button type="button" className="primary" onClick={onClose}>關閉</button>
      </div>
      {printing && createPortal(<div className="print-sheet"><style>{'@page { size: A4 portrait; margin: 12mm; }'}</style><h1>{title}</h1>{sheet}</div>, document.body)}
    </Dialog>
  )
}
