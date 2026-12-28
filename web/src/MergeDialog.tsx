import { useEffect, useState } from 'react'
import { splitMulti, type CellValue, type Field, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { display, rowTitle } from './format.ts'
import { Dialog } from './ui.tsx'

const blank = (v: CellValue | undefined) => v === null || v === undefined || v === '' || v === false
type Choice = { text: string; value: CellValue }

/** 每一欄有哪幾種內容可以留；備註與複選的不必取捨，可以都留。 */
function choicesOf(f: Field, rows: Row[]): Choice[] {
  // 後來登記的多半比較新，先選那一筆的。
  const found = [...rows].sort((a, b) => Number(b.id) - Number(a.id) || 0).filter((r) => !blank(r.values[f.name])).map((r): Choice => ({ text: display(f, r), value: r.values[f.name]! }))
  const all = [...new Map(found.map((c) => [String(c.value), c])).values()]
  if (all.length < 2 || !['longtext', 'multi', 'links'].includes(f.kind)) return all
  const both = f.kind === 'longtext' ? all.map((c) => c.value).join('\n') : [...new Set(all.flatMap((c) => splitMulti(c.value)))].join('\n')
  return [{ text: '都留下', value: both }, ...all]
}

/** 同一個對象登記了兩次：挑好每一欄留哪個，連過來的資料也一起歸到留下的那一筆。 */
export function MergeDialog({ table, rows, onClose, onSave }: { table: Table; rows: Row[]; onClose: () => void; onSave: (keep: Row, remove: Row[], values: Record<string, CellValue>, name: string) => Promise<void> }) {
  const api = useApi()
  const fields = table.fields.filter((f) => !f.readonly && !f.primaryKey && f.kind !== 'other')
  const [linked, setLinked] = useState<{ total: number; by: Record<string, number> }[] | null>(null)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const { error, busy, run } = useAction(async () => {
    // 留下連過來最多的那一筆，要改的別張表最少。
    const most = linked ? linked.reduce((best, l, i) => (l.total > linked[best]!.total ? i : best), 0) : 0
    const values = Object.fromEntries(options.flatMap(({ field, choices }) => (choices.length ? [[field.name, choices[picked[field.name] ?? 0]!.value]] : [])))
    const name = options.find((o) => o.field.name === table.labelField)
    await onSave(rows[most]!, rows.filter((_, i) => i !== most), values, name?.choices[picked[name.field.name] ?? 0]?.text ?? rowTitle(table.labelField, rows[most]!))
  }, onClose)
  useEffect(() => {
    let live = true
    Promise.all(rows.map((r) => api.backlinks(table.name, r.id!))).then((all) => {
      if (live) setLinked(all.map((links) => {
        const by: Record<string, number> = {}
        for (const l of links) by[l.table] = (by[l.table] ?? 0) + l.total
        return { total: links.reduce((n, l) => n + l.total, 0), by }
      }))
    }, () => { if (live) setLinked(rows.map(() => ({ total: 0, by: {} }))) })
    return () => { live = false }
  }, [api, table.name, rows])

  const options = fields.map((field) => ({ field, choices: choicesOf(field, rows) }))
  const differ = options.filter((o) => o.choices.length > 1)
  const alike = options.filter((o) => o.choices.length === 1)
  const tables = [...new Set(linked?.flatMap((l) => Object.keys(l.by)) ?? [])]
  const uses = tables.map((t) => ({ t, n: linked!.reduce((sum, l) => sum + (l.by[t] ?? 0), 0) })).filter((x) => x.n)
  return (
    <Dialog wide title={`把這 ${rows.length} 筆合併成一筆`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">同一個對象登記了好幾次時用的。{differ.length ? '內容不一樣的先選了後來登記的，不對就按另一個。' : '每一欄都沒有衝突，不用挑。'}</p>
        {differ.map(({ field, choices }) => (
          <fieldset className="choices-list" key={field.name}>
            <legend>{field.name}</legend>
            <div className="ideas">
              {choices.map((c, i) => <button type="button" key={i} aria-pressed={(picked[field.name] ?? 0) === i} onClick={() => setPicked({ ...picked, [field.name]: i })}>{c.text}</button>)}
            </div>
          </fieldset>
        ))}
        {alike.length > 0 && (
          <ul className="next-list" aria-label="不用挑的內容">
            {alike.map(({ field, choices }) => <li key={field.name}><span className="hint">{field.name}</span><span className="ellipsis">{choices[0]!.text}</span></li>)}
          </ul>
        )}
        <p role="status">{!linked ? '正在看哪些資料連到這裡…' : uses.length ? `連到這幾筆的 ${uses.map((u) => `${u.n.toLocaleString()} 筆「${u.t}」`).join('、')}，都會歸到留下的這一筆，不會不見。` : '沒有別的資料連到這幾筆。'}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !linked}>合併成一筆</button>
        </div>
      </form>
    </Dialog>
  )
}
