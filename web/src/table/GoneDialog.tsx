import type { GoneTable } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

/** 7 天內刪除的表格，連同裡面的資料、畫面與連結一起救回。 */
export function GoneDialog({ gone, reload, onBack, onClose }: { gone: GoneTable[]; reload: () => Promise<unknown>; /** 救回來了，打開它。 */ onBack: (table: string) => void; onClose: () => void }) {
  return (
    <Dialog title="最近刪除的表格" onClose={onClose}>
      {gone.length ? <ul className="people">{gone.map((g) => <Item key={g.id} table={g} reload={reload} onBack={onBack} />)}</ul> : <p>沒有可以救回的表格。</p>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function Item({ table: { id, name, at, by }, reload, onBack }: { table: GoneTable; reload: () => Promise<unknown>; onBack: (table: string) => void }) {
  const api = useApi()
  const { error, busy, run } = useAction(async () => { const back = await api.restoreTable(id); await reload(); onBack(back.name) }, () => {})
  const left = Math.min(7, Math.max(1, Math.ceil((Date.parse(at) + 7 * 86_400_000 - Date.now()) / 86_400_000)))
  return (
    <li>
      <span className="ellipsis" title={name}>{name}{error && <span className="error" role="alert"> {error}</span>}</span>
      <span className="hint" title={`${when.format(new Date(at))} 刪除`}>{by && `${by} 刪除，`}還有 {left} 天</span>
      <button className="link" disabled={busy} aria-label={`救回「${name}」`} onClick={run}>救回</button>
      <RemoveButton label={`永久刪除「${name}」`} text="永久刪除" confirm="之後救不回來，確定？" action={async () => { await api.dropTable(id); await reload() }} />
    </li>
  )
}
