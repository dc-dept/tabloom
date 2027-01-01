import { useCallback, useEffect, useState } from 'react'
import type { GoneView, Table, View } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog } from '../ui/ui.tsx'
import { LAYOUTS } from './layouts.ts'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

/** 7 天內刪除的畫面，放回來以後連結和報告裡的圖也接得回去。 */
export function GoneViewsDialog({ table, onBack, onClose }: { table: Table; onBack: (view: View) => Promise<void>; onClose: () => void }) {
  const api = useApi()
  const [list, setList] = useState<GoneView[] | null>(null)
  const { error, run } = useAction(useCallback(() => api.goneViews(table.name).then(setList), [api, table.name]), () => {})
  useEffect(() => { run() }, [table.name])
  return (
    <Dialog title={`「${table.name}」最近刪除的畫面`} onClose={onClose}>
      {list?.length === 0 && <p>7 天內沒有刪除畫面。</p>}
      <ul className="people">{list?.map((g) => <Item key={g.id} gone={g} back={async () => onBack(await api.restoreView(table.name, g.id))} />)}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function Item({ gone: { name, kind, at, mine }, back }: { gone: GoneView; back: () => Promise<void> }) {
  const { error, busy, run } = useAction(back, () => {})
  return (
    <li>
      <span className="ellipsis" title={name}>{name}{error && <span className="error" role="alert"> {error}</span>}</span>
      <span className="hint">{LAYOUTS[kind]?.label ?? (kind === 'form' ? '表單' : '清單')}{mine && '，只有你看得到'}，{when.format(new Date(at))} 刪除</span>
      <button disabled={busy} aria-label={`放回「${name}」`} onClick={run}>放回來</button>
    </li>
  )
}
