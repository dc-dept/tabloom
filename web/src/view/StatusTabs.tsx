import { useEffect, useRef, useState } from 'react'
import type { Field, Filter, Group, Table, ViewConfig } from '../../../shared/types.ts'
import { SAVED, useApi } from '../api.ts'
import { optionHue } from '../ui/format.ts'

/** 一排放得下、也一眼看得完的種類數。 */
const MOST = 8
/** 用來分段的那一欄：狀態、進度這種每一筆都有一個的。 */
export const statusField = (table: Table): Field | undefined => table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name) && (f.options?.length ?? 0) > 1 && f.options!.length <= MOST)

const picks = (field: Field, x: Filter) => x.field === field.name && x.op === 'is'

/** 「全部 12、規劃中 4…」：不用打開篩選，按一下就只看那一種。 */
export function StatusTabs({ table, field, config, search, version, onPick }: { table: Table; field: Field; config: ViewConfig; search: string; version: number; onPick: (filters: Filter[]) => void }) {
  const api = useApi()
  const now = config.filters.find((x) => picks(field, x))?.value ?? null
  const others = config.filters.filter((x) => !picks(field, x))
  const [groups, setGroups] = useState<Group[]>([])
  const key = JSON.stringify({ match: config.match, filters: others, search, group: field.name })
  // 直接在格子裡改的不會整張重讀，所以自己聽存好了沒。
  const [saved, setSaved] = useState(0)
  useEffect(() => { const on = () => setSaved((n) => n + 1); addEventListener(SAVED, on); return () => removeEventListener(SAVED, on) }, [])
  useEffect(() => {
    let live = true
    // 只是方便看，讀不到就不顯示。
    const timer = setTimeout(() => { api.query(table.name, { ...JSON.parse(key), sorts: [], folded: true, offset: 0, limit: 100 }).then((p) => { if (live) setGroups(p.groups) }, () => { if (live) setGroups([]) }) }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [api, table.name, key, version, saved])
  // 選到的那一種捲到看得到的地方，筆數才不會被旁邊的「新增一筆」擋住。
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = row.current, on = el?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (el && on) el.scrollTo({ left: now === null ? 0 : on.offsetLeft - el.offsetLeft - 40 })
  }, [now, groups])
  if (groups.length < 2 && now === null) return null
  const count = (v: string) => groups.find((g) => g.path[0] === v)?.count ?? 0
  const all = groups.reduce((n, g) => n + g.count, 0)
  return (
    <div className="pills" ref={row} role="group" aria-label={`依「${field.name}」只看一種`}>
      <button aria-pressed={now === null} onClick={() => onPick(others)}>全部 <b>{all.toLocaleString()}</b></button>
      {field.options!.filter((o) => count(o) || o === now).map((o) => <button key={o} data-hue={optionHue(field, o)} aria-pressed={o === now} onClick={() => onPick(o === now ? others : [...others, { field: field.name, op: 'is', value: o }])}>{o} <b>{count(o).toLocaleString()}</b></button>)}
    </div>
  )
}
