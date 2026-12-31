import type { Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { ConfirmDialog, NameDialog } from '../ui/dialogs.tsx'

/** 剛刪除一張表：畫面下方說一聲，按一下就能救回。 */
export const DROPPED = 'tabloom:dropped'

/** 從左側清單和表格裡的「更多」都能改名與刪除，用同樣的視窗。 */
export function RenameTableDialog({ table, onClose, onDone }: { table: Table; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const api = useApi()
  return <NameDialog title="重新命名表格" action="儲存" initial={table.name} onClose={onClose} onSubmit={async (name) => onDone((await api.renameTable(table.name, name)).name)} />
}

export function DeleteTableDialog({ table, onClose, onDone }: { table: Table; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi()
  const parts = [...new Set(table.fields.flatMap((f) => f.cell?.table ?? []))]
  return <ConfirmDialog title={`刪除表格「${table.name}」？`} action="刪除表格" onClose={onClose}
    text={`資料和畫面會一起刪除，7 天內可以從左邊的「最近刪除的表格」救回。${parts.map((d) => `「${d}」是這張表每一格的內容，也會一起刪除。`).join('')}`}
    onConfirm={async () => { await api.deleteTable(table.name); await onDone(); dispatchEvent(new CustomEvent(DROPPED, { detail: table.name })) }} />
}
