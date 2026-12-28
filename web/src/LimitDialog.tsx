import { useEffect, useState } from 'react'
import { isBorrowed, opNeedsValue, type Member, type RowLimit, type Table } from '../../shared/types.ts'
import { account } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Filters } from './Filters.tsx'
import { Dialog } from './ui.tsx'

const NONE: RowLimit = { match: 'all', filters: [] }
const HIDDEN: RowLimit = { ...NONE, hidden: true }

/** 替一位同事設定每張表看得到哪些資料。 */
export function LimitDialog({ database, member, tables, onDone, onClose }: {
  database: string; member: Member; tables: Table[]; onDone: () => Promise<void>; onClose: () => void
}) {
  const [name, setName] = useState(member.limits[0]?.table ?? (tables.length === 1 ? tables[0]!.name : ''))
  const table = tables.find((t) => t.name === name)
  const saved = member.limits.find((l) => l.table === name)
  const [draft, setDraft] = useState<RowLimit | null>(null)
  const [count, setCount] = useState<{ total: number; visible: number } | string | null>(null)
  const fields = table?.fields.filter((f) => !(f.primaryKey && f.readonly) && !isBorrowed(f) && !f.via) ?? []
  // 在 tabloom 之外刪掉的欄位不再列出來。
  const from: RowLimit = saved?.hidden ? HIDDEN : saved ? { match: saved.match, filters: saved.filters.filter((f) => fields.some((x) => x.name === f.field)) } : NONE
  const limit = draft ?? from
  const complete = limit.filters.every((f) => !opNeedsValue(f.op) || !!f.value)
  const key = JSON.stringify(limit)
  useEffect(() => {
    setCount(null)
    if (!name || !complete || limit.hidden) return
    let current = true
    const timer = setTimeout(() => account.previewLimit(database, member.userId, name, JSON.parse(key)).then(
      (c) => { if (current) setCount(c) }, (e: Error) => { if (current) setCount(e.message) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [database, member.userId, name, key, complete])
  const save = useAction(async () => {
    await account.setLimit(database, member.userId, name, limit)
    await onDone()
  }, onClose)
  const others = member.limits.filter((l) => l.table !== name).map((l) => `「${l.table}」`)

  const hint = (table: string) => { const l = member.limits.find((x) => x.table === table); return !l ? '' : l.hidden ? '（看不到）' : '（部分資料）' }

  return (
    <Dialog title={`${member.email} 看得到哪些資料`} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label>哪一張表
          <select value={name} onChange={(e) => { setName(e.target.value); setDraft(null) }}>
            {!name && <option value="">請選擇</option>}
            {tables.map((t) => <option key={t.name} value={t.name}>{t.name}{hint(t.name)}</option>)}
          </select>
        </label>
        {saved && !saved.active && <p className="error" role="alert">這個限制已經在 tabloom 之外被移除，對方現在看得到全部。再按一次「儲存」就會恢復。</p>}
        {table && !table.can.alter && <p className="error">這張表不是用你的資料庫帳號建立的，不能設定。請資料庫管理者處理。</p>}
        {table && table.can.alter && (
          <>
            <label className="toggle"><input type="checkbox" checked={!!limit.hidden} onChange={(e) => setDraft(e.target.checked ? HIDDEN : saved?.hidden ? NONE : null)} />完全不給看這張表</label>
            {limit.hidden ? <p className="notice" role="status">對方不會看到「{name}」，其他表格裡連到它的欄位也不會出現。用其他工具連線也讀不到它的內容，最多只看得到連結的編號。</p> : <>
            <Filters text="現在看得到全部。只想開放一部分的話，依哪個欄位決定？" fields={fields} value={limit} who={member.email} onChange={setDraft} />
            {typeof count === 'string' ? <p className="error" role="alert">{count}</p>
              : count && <p className="notice" role="status">對方看得到 <strong>{count.visible.toLocaleString()} 筆</strong>，全部有 {count.total.toLocaleString()} 筆。</p>}
            {limit.filters.length > 0 && <p className="hint">不符合條件的資料，對方完全看不到，也不會算進筆數與合計。之後新增或修改的資料會自動依條件判斷。</p>}
            </>}
          </>
        )}
        <p className="hint">{others.length ? `${others.join('、')}也有限制；其他表格` : name ? '其他表格' : '沒有設定的表格'}與之後新增的表格，對方都看得到全部。還沒建立的表，在建立的時候就能選誰看不到。</p>
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !table?.can.alter || !complete || (!draft && saved?.active !== false)}>{save.busy ? '儲存中…' : '儲存'}</button>
        </div>
      </form>
    </Dialog>
  )
}
