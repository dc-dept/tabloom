import { useEffect, useState } from 'react'
import type { Missing } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { tableHref } from './place.ts'

/** 同事透過 AI 查不到的，缺哪一類資料；不知道是誰問的。 */
export function useMissing(): Missing[] {
  const api = useApi()
  const [all, setAll] = useState<Missing[]>([])
  useEffect(() => {
    let live = true
    const load = () => { api.missing().then((r) => { if (live) setAll(r) }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api])
  return all
}

type OnDone = (text: string, undo: () => Promise<void>) => void

function Line({ db, item: { id, table, note }, onDone }: { db: string; item: Missing; onDone: OnDone }) {
  const api = useApi()
  const act = useAction(async () => { await api.settleMissing(id); onDone(`不再列出「${note}」`, async () => { await api.settleMissing(id, true) }) }, () => {})
  return (
    <div className="todo-card todo-line">
      <span>有同事用 AI 查不到「{note}」。<span className="hint">{table ? <>可以補在<a href={tableHref(db, table)}>「{table}」</a>；已經有的話，可能是他看不到</> : '現在沒有合適的表，只有你看得到這一則'}</span>
        {act.error && <span className="error" role="alert">{act.error}</span>}</span>
      <button disabled={act.busy} onClick={() => act.run()}>不用再列</button>
    </div>
  )
}

/** 「要處理的」裡，列出大家查不到什麼。 */
export const MissingLines = ({ db, missing, onDone }: { db: string; missing: Missing[]; onDone: OnDone }) => missing.map((m) => <Line key={m.id} db={db} item={m} onDone={onDone} />)
