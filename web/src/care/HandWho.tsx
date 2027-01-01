import { useEffect, useState } from 'react'
import { emptyConfig, type Field, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { groupText } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { PEOPLE } from './HandOver.tsx'

/** 記著由誰負責的欄位。 */
export const peopleIn = (table: Table): Field[] => table.fields.filter((f) => !f.readonly && !f.primaryKey && !f.cell && (f.kind === 'person' || ['text', 'select', 'link'].includes(f.kind) && PEOPLE.test(f.name)))

/** 交接的第一步：這張表裡有哪些人，要交接誰的。接著列出這個人在每一張表負責的。 */
export function HandWho({ table, onPick, onClose }: { table: Table; onPick: (name: string, others: string[]) => void; onClose: () => void }) {
  const api = useApi()
  const [people, setPeople] = useState<{ name: string; count: number }[] | null>(null)
  const { error, run } = useAction(async () => {
    const found = new Map<string, number>()
    for (const f of peopleIn(table).slice(0, 4)) {
      const d = await api.chart(table.name, emptyConfig(), '', f.name, {})
      d.keys.forEach((k, i) => {
        if (k.key === null) return
        const name = groupText(f, k.key, k.label)
        found.set(name, (found.get(name) ?? 0) + d.cells.filter((c) => c.key === i).reduce((n, c) => n + c.count, 0))
      })
    }
    setPeople([...found].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count))
  }, () => {})
  useEffect(() => { run() }, [table.name])
  return (
    <Dialog title="要交接誰負責的？" onClose={onClose}>
      <Hint>選了以後，先列出每張表裡這個人負責的，再決定交給誰。</Hint>
      {!people && !error && <p className="hint" role="status">正在找…</p>}
      {people?.length === 0 && <p>這張表還沒有填負責的人。</p>}
      <ul className="people">{people?.map(({ name, count }) => <li key={name}><span className="ellipsis" title={name}>{name}</span><span className="hint">這張表 {count.toLocaleString()} 筆</span><button aria-label={`交接「${name}」負責的`} onClick={() => onPick(name, people.flatMap((p) => (p.name === name ? [] : [p.name])))}>交接</button></li>)}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>取消</button></div>
    </Dialog>
  )
}
