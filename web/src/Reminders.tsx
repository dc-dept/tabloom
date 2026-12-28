import { useEffect, useState } from 'react'
import { isStale } from './CheckDialog.tsx'
import { canArrange, type DatabaseContents, type Reminder } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'

/** 側欄的提醒；資料改了就重新計算。 */
export function Reminders({ contents, current, onOpen }: { contents: DatabaseContents; current?: string; onOpen: (r: { table: string; view?: string }) => void }) {
  const api = useApi()
  const [list, setList] = useState<Reminder[]>([])
  const wanted = contents.tables.some((t) => t.views.some((v) => v.config.remind))
  useEffect(() => {
    if (!wanted) return setList([])
    let live = true, timer: ReturnType<typeof setTimeout>
    // 算不出來時保留上一次的結果，不打斷手上的工作。
    const load = () => { api.reminders().then((r) => { if (live) setList(r) }, () => {}) }
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 300) }
    load()
    addEventListener(CHANGED, soon)
    // 放著過了一夜，回來看到的也要是今天的。
    addEventListener('focus', soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon); removeEventListener('focus', soon) }
  }, [api, contents, wanted])

  const toCheck = contents.tables.filter((t) => t.check?.mine && canArrange(t) && isStale(t))
  if (!list.length && !toCheck.length) return null
  return (
    <section className="reminders" aria-label="提醒">
      <h2 className="hint">提醒</h2>
      <ul>
        {toCheck.map((t) => (
          <li key={t.name}><button onClick={() => onOpen({ table: t.name })}><span className="two-lines">請確認「{t.name}」的內容</span><span className="badge" data-any>1</span></button></li>
        ))}
        {list.map((r) => (
          <li key={r.view}>
            <button aria-current={r.view === current ? 'page' : undefined} title={`「${r.table}」有 ${r.count} 筆`} onClick={() => onOpen(r)}>
              <span className="two-lines">{r.name}</span><span className="badge" data-any={r.count > 0}>{r.count.toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
