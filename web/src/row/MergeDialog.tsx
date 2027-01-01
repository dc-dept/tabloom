import { useEffect, useState } from 'react'
import { splitMulti, type CellValue, type Field, type LinkCounts, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, rowTitle } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const blank = (v: CellValue | undefined) => v === null || v === undefined || v === '' || v === false
type Choice = { text: string; value: CellValue }

/** 每一欄有哪幾種內容可以留；備註與複選的不必取捨，可以都留。 */
function choicesOf(f: Field, rows: Row[]): Choice[] {
  const shown = (r: Row) => (f.kind === 'checkbox' ? '是' : display(f, r))
  // 後來登記的多半比較新，先選那一筆的。
  const found = [...rows].sort((a, b) => Number(b.id) - Number(a.id) || 0).filter((r) => !blank(r.values[f.name])).map((r): Choice => ({ text: shown(r), value: r.values[f.name]! }))
  const all = [...new Map(found.map((c) => [String(c.value), c])).values()]
  if (all.length < 2 || !['longtext', 'multi', 'links', 'file'].includes(f.kind)) return all
  const both = f.kind === 'longtext' ? all.map((c) => c.value).join('\n') : [...new Set(all.flatMap((c) => splitMulti(c.value)))].join('\n')
  return [{ text: '都留下', value: both }, ...all]
}

/** 同一個對象登記了兩次：挑好每一欄留哪個，連過來的資料也一起歸到留下的那一筆。 */
export function MergeDialog({ table, rows, onClose, onSave }: { table: Table; rows: Row[]; onClose: () => void; onSave: (keep: Row, remove: Row[], values: Record<string, CellValue>, name: string) => Promise<void> }) {
  const api = useApi()
  const fields = table.fields.filter((f) => !f.readonly && !f.primaryKey && f.kind !== 'other')
  const [linked, setLinked] = useState<LinkCounts | null>(null)
  // 記內容而不是第幾個：同事改過以後重新列出時，挑好的還在。
  const [picked, setPicked] = useState<Record<string, string>>({})
  const pickedOf = (f: Field, choices: Choice[]) => choices.find((c) => c.text === picked[f.name]) ?? choices[0]
  const { error, busy, run } = useAction(async () => {
    // 留下連過來最多的那一筆，要改的別張表最少。
    const most = linked ? linked.each.indexOf(Math.max(...linked.each)) : 0
    const values = Object.fromEntries(options.flatMap(({ field, choices }) => (choices.length ? [[field.name, pickedOf(field, choices)!.value]] : [])))
    const name = options.find((o) => o.field.name === table.labelField)
    await onSave(rows[most]!, rows.filter((_, i) => i !== most), values, (name && pickedOf(name.field, name.choices)?.text) ?? rowTitle(table, rows[most]!))
  }, onClose)
  useEffect(() => {
    let live = true
    api.linkCounts(table.name, rows.map((r) => r.id!)).then((found) => { if (live) setLinked(found) }, () => { if (live) setLinked({ each: rows.map(() => 0), tables: [] }) })
    return () => { live = false }
  }, [api, table.name, rows])

  const options = fields.map((field) => ({ field, choices: choicesOf(field, rows) }))
  const differ = options.filter((o) => o.choices.length > 1)
  const alike = options.filter((o) => o.choices.length === 1)
  return (
    <Dialog wide title={`把這 ${rows.length} 筆合併成一筆`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>同一個對象登記了好幾次時用的。{differ.length ? '內容不一樣的先選了後來登記的，不對就按另一個。' : '每一欄都沒有衝突，不用挑。'}</Hint>
        {differ.map(({ field, choices }) => (
          <fieldset className="choices-list" key={field.name}>
            <legend>{field.name}</legend>
            <div className="ideas">
              {choices.map((c, i) => <button type="button" key={i} aria-pressed={pickedOf(field, choices) === c} onClick={() => setPicked({ ...picked, [field.name]: c.text })}>{c.text}</button>)}
            </div>
          </fieldset>
        ))}
        {alike.length > 0 && (
          <ul className="next-list" aria-label="不用挑的內容">
            {alike.map(({ field, choices }) => <li key={field.name}><span className="hint">{field.name}</span><span className="ellipsis">{choices[0]!.text}</span></li>)}
          </ul>
        )}
        <p role="status">{!linked ? '正在看哪些資料連到這裡…' : linked.tables.length ? `連到這幾筆的 ${linked.tables.map((u) => `${u.total.toLocaleString()} 筆「${u.table}」`).join('、')}，都會歸到留下的這一筆，不會不見。` : table.unseen ? '你看得到的資料裡，沒有連到這幾筆的。' : '沒有別的資料連到這幾筆。'}{linked && table.unseen && '你看不到的如果也連著，系統會一起改過去。'}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !linked}>合併成一筆</button>
        </div>
      </form>
    </Dialog>
  )
}
