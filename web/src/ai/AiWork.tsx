import type { Database, KeyChange } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const what = (c: KeyChange) => (c.action === 'create' ? `建立了${c.table ? `「${c.table}」` : '一張表'}` : `在${c.table ? `「${c.table}」` : '看不到或已刪除的表格'}${c.action === 'insert' ? '新增' : '修改'} ${c.rows} 筆`)
const STATE: Record<KeyChange['state'], string> = { waiting: '等你確認', done: '', undone: '已復原', refused: '你沒有同意' }

/** AI 在這個資料庫做過什麼：還在等的去確認，做完的看得到改了什麼、能改回去。 */
export function AiWork({ database, changes, load, onReview, onChanged, onSaid }: { database: Database; changes: KeyChange[]; load: () => Promise<void>; onReview: (c: KeyChange) => void; onChanged: (table: string | null) => Promise<void>; onSaid: (message: string) => void }) {
  /** 同一把金鑰十分鐘內接著改的算一次，例如一封信改了好幾張表；新的在前面，照這個順序復原。 */
  const undoable = changes.filter((c) => c.undoable && c.table)
  const runs = undoable.reduce<KeyChange[][]>((all, c) => {
    const last = all.at(-1), before = last?.at(-1)
    if (before && before.key === c.key && Date.parse(before.at) - Date.parse(c.at) < 10 * 60_000) last!.push(c); else all.push([c])
    return all
  }, [])
  const first = (c: KeyChange) => runs.find((r) => r.length > 1 && r[0] === c)
  return (
    <>
      {!!changes.length && <h3>AI 最近做了什麼</h3>}
      <ul className="people">
        {changes.map((c) => { const all = first(c); return (
          <li key={c.id}>
            {all && <div className="together"><span className="hint">{when.format(new Date(c.at))} 前後，「{c.key}」一共改了 {all.length} 次</span>
              <RemoveButton label={`${all.length} 次一起復原`} text={`${all.length} 次一起復原`} confirm="新增的會移到最近刪除的資料，修改的會改回原本的內容，確定？" action={async () => {
                let skipped = 0
                for (const x of all) skipped += (await account.undoAiChange(database.id, x.id)).skipped
                onSaid(`已復原 ${all.length} 次修改${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}。`)
                await load()
                await onChanged(null)
              }} /></div>}
            <span className="what">{what(c)}<span className="hint">{when.format(new Date(c.at))}　{c.key}{STATE[c.state] && `　${STATE[c.state]}`}</span></span>
            {c.state === 'waiting' && c.table && <button className="primary" onClick={() => onReview(c)}>看過再決定</button>}
            {c.undoable && c.table && <button className="link" aria-label={`看改了什麼：${what(c)}`} onClick={() => onReview(c)}>看改了什麼</button>}
            {c.undoable && c.table && <RemoveButton label={`復原：${what(c)}`} text="復原" confirm={c.action === 'insert' ? '會移到最近刪除的資料，確定？' : '會改回原本的內容，確定？'} action={async () => {
              const { skipped } = await account.undoAiChange(database.id, c.id)
              onSaid(`已復原「${c.table}」${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}。`)
              await load()
              await onChanged(c.table)
            }} />}
          </li>
        ) })}
      </ul>
    </>
  )
}
