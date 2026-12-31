import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { canGroup, type Arrangement, type Field, type Group, type RowPage, type Table } from '../../../shared/types.ts'
import { tint, usePaint } from './marks.ts'
import { LOT_NAME } from '../row/lots.ts'
import { At, pictureOf, Thumb } from '../row/pictures.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { fullName, display, groupText, totalLabel, totalText } from '../ui/format.ts'

/** 怎麼印：依哪一欄分開、每一組是不是換一張紙、要不要留簽名的空格。 */
export interface PrintChoice { by: string; each: boolean; sign: boolean; /** 改依名稱排，不照畫面上的順序。 */ named: boolean; /** 畫面上只有每組的數字，紙上要每一筆。 */ whole: boolean }

/** 只印「1」看不出是第幾桌，數字前面要有欄位名稱；名單數的是人。 */
const headText = (field: Field, text: string) => (/^[\d.,]+$/.test(text) ? `${field.name} ${text}` : text)
export const unitOf = (table: Table) => (/^(姓名|名字)$/.test(table.labelField ?? '') && /名單|名冊|報名|分組|分桌|旅遊|活動/.test(table.name) ? '人' : '筆')

export function PrintDialog({ order, name, fields, items, total, folded, people, by: now, onClose, onPrint }: { /** 目前怎麼排序；沒有排序時是空的。 */ order: string; /** 名稱那一欄。 */ name: string | null; fields: Field[]; items: number; /** 一共幾筆；只看每組的數字時，和印出來的列數不同。 */ total: number; folded: boolean; /** 一筆是一個人的名單，多半要印出名字。 */ people: boolean; by: string; onClose: () => void; onPrint: (choice: PrintChoice) => Promise<void> }) {
  // 編好桌次的名單，多半要照桌次分開貼。
  const [by, setBy] = useState(now || (fields.find((f) => LOT_NAME.test(f.name) && canGroup(f.kind))?.name ?? ''))
  const [each, setEach] = useState(false)
  const [sign, setSign] = useState(false)
  const [named, setNamed] = useState(false)
  const [whole, setWhole] = useState(folded && people)
  const [busy, setBusy] = useState(false)
  const groups = fields.filter((f) => canGroup(f.kind) && !f.primaryKey)
  return (
    <Dialog title="列印" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); setBusy(true); void onPrint({ by, each: each && by !== '', sign, named, whole }).finally(() => setBusy(false)) }}>
        {folded && by === now && <label>印什麼
          <select value={String(whole)} onChange={(e) => setWhole(e.target.value === 'true')}><option value="false">只印每組的筆數與合計，沒有每一筆的內容</option><option value="true">每一筆都印出來</option></select>
        </label>}
        {folded && by === now && !whole ? null : <Hint>印出{folded ? ' ' : '現在看到的 '}{(folded ? total : items).toLocaleString()} 筆，共 {fields.length} 欄。不想印的欄位，先用「隱藏欄位」拿掉。</Hint>}
        <label>依哪一欄分開
          <select value={by} onChange={(e) => setBy(e.target.value)}>
            <option value="">不分開</option>
            {(now && !groups.some((f) => f.name === now) ? [now] : []).concat(groups.map((f) => f.name)).map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        {by && <label className="toggle"><input type="checkbox" checked={each} onChange={(e) => setEach(e.target.checked)} />每個「{by}」印在新的一頁</label>}
        {name ? (!folded || whole || by !== now) && (
          <label>順序
            <select value={String(named)} onChange={(e) => setNamed(e.target.value === 'true')}><option value="false">照畫面上的{order && `，依${order}`}</option><option value="true">依「{name}」排</option></select>
          </label>
        ) : order && <Hint>順序和畫面上一樣，依{order}。</Hint>}
        <label className="toggle"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />最後加一欄空白，讓人簽名</label>
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" autoFocus disabled={busy}>印出來</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 印在紙上的樣子：只有標題與表格，沒有選單與按鈕。平常看不到，列印時才出現。 */
export function PrintSheet({ table, title, note, fields: all, groupBy, page, arrangement, each, sign, notices, onDone }: {
  table: Table; title: string; note: string; fields: Field[]; groupBy: Field[]; page: RowPage; arrangement: Arrangement; each: boolean; sign: boolean; /** 貼在表上的告示。 */ notices: string[]; onDone: () => void
}) {
  // 分組的內容已經寫在小標題，不必每一列再印一次。
  const fields = all.filter((f) => !groupBy.includes(f))
  useEffect(() => {
    // 列印視窗關閉後才拿掉，否則紙上會是空白。
    addEventListener('afterprint', onDone)
    // 照片還沒讀完就印，紙上會是空白；讀不到的不要一直等。
    let waited = 0
    const timer = setInterval(() => {
      waited += 100
      if (waited < 10_000 && [...document.querySelectorAll('.print-sheet .thumb')].some((t) => t.querySelector('[data-waiting]') || t.querySelector('img')?.complete === false)) return
      clearInterval(timer)
      print()
    }, 100)
    return () => { clearInterval(timer); removeEventListener('afterprint', onDone) }
  }, [])
  const sums = (totals: RowPage['totals']) => fields.map((f) => {
    const total = arrangement.totals?.[f.name]
    return total ? `${f.name}${totalLabel(total, f.kind, f)} ${totalText(f, total, totals[f.name])}` : ''
  }).filter(Boolean).join('，')
  const head = ({ path, label, count, totals }: Group) => {
    const field = groupBy[path.length - 1]
    return field && <tr className="group"><th colSpan={fields.length + (sign ? 1 : 0)}>{path.length > 1 && '　'}{headText(field, groupText(field, path.at(-1)!, label))}（{count.toLocaleString()} {unitOf(table)}{sums(totals) && `，${sums(totals)}`}）</th></tr>
  }
  let r = 0
  const paintRow = usePaint(table)
  const row = (i: number) => {
    const painted = paintRow(page.rows[i]!)
    return <tr key={page.rows[i]!.id ?? i}>{fields.map((f) => <td key={f.name} {...tint(painted.cells[f.name] ?? painted.row)} data-kind={f.kind}>{f.kind === 'checkbox' ? (page.rows[i]!.values[f.name] ? '✓' : '') : pictureOf(f, page.rows[i]!.values[f.name]) ? <At table={table.name} row={page.rows[i]!.id}><Thumb value={pictureOf(f, page.rows[i]!.values[f.name])!} title="" now /></At> : display(f, page.rows[i]!)}</td>)}{sign && <td />}</tr>
  }
  return createPortal(
    <div className="print-sheet" data-each={each || undefined}>
      {/* 欄位多的時候橫著印才放得下。 */}
      <style>{`@page { size: A4 ${fields.length > 6 ? 'landscape' : 'portrait'}; margin: 12mm; }`}</style>
      <h1>{title}</h1>
      <p>{note}</p>
      {notices.map((n) => <p key={n}><strong>{n}</strong></p>)}
      <table>
        <thead><tr>{fields.map((f) => <th key={f.name} data-kind={f.kind}>{fullName(f)}</th>)}{sign && <th className="sign">簽名</th>}</tr></thead>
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
