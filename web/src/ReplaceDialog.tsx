import { useEffect, useState } from 'react'
import { emptyConfig, type CellValue, type ChartKey, type Field, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { groupText } from './format.ts'
import { WHO } from './names.ts'
import { Dialog } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

export const canReplace = (f: Field) => ['text', 'select', 'person', 'link'].includes(f.kind) && !f.readonly && !f.primaryKey
const MOST = 2000

/** 把一欄裡的某個內容全部換成另一個，例如交接時換負責人。不管目前的篩選，整張表都會改。 */
export function ReplaceDialog({ table, field: first, onClose, onSave }: { table: Table; /** 沒有指定時自己選。 */ field?: Field; onClose: () => void; onSave: (field: Field, rows: Row[], value: CellValue, text: string) => Promise<void> }) {
  const api = useApi()
  const fields = table.fields.filter(canReplace)
  const [field, setField] = useState(first ?? fields.find((f) => WHO.test(f.name)) ?? fields.find((f) => f.name !== table.labelField) ?? fields[0]!)
  const [found, setFound] = useState<{ keys: (ChartKey & { count: number })[]; more: boolean } | null>(null)
  const [from, setFrom] = useState('')
  const [value, setValue] = useState<CellValue>(null)
  const [label, setLabel] = useState<string | null>(null)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    setFound(null)
    const abort = new AbortController()
    api.chart(table.name, emptyConfig(), '', field.name, {}, abort.signal).then((d) => setFound({
      keys: d.keys.map((k, i) => ({ ...k, count: d.cells.filter((c) => c.key === i).reduce((n, c) => n + c.count, 0) })).filter((k) => k.key !== null), more: d.groups > d.keys.length,
    }), (e: Error) => { if (!abort.signal.aborted) setFailed(e.message) })
    return () => abort.abort()
  }, [api, table.name, field.name])
  const picked = found?.keys.find((k) => k.key === from)
  const nameOf = (k: ChartKey) => groupText(field, k.key, k.label)
  const { error, busy, run } = useAction(async () => {
    const rows: Row[] = []
    for (let offset = 0; ; offset += 500) {
      const page = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'is', value: field.kind === 'link' ? nameOf(picked!) : from }], sorts: [], search: '', offset, limit: 500 })
      rows.push(...page.rows)
      if (rows.length >= page.items || !page.rows.length) break
    }
    // 名稱相同的連結可能是不同的兩筆，只改選到的那一個。
    const mine = rows.filter((r) => String(r.values[field.name]) === from)
    await onSave(field, mine, value, `已把 ${mine.length.toLocaleString()} 筆的「${nameOf(picked!)}」換成「${label ?? (field.kind === 'person' ? groupText(field, String(value), null) : String(value))}」`)
  }, onClose)
  const empty = value === null || value === ''
  return (
    <Dialog title="把某個內容全部換成另一個" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {fields.length > 1 && (
          <label>哪一欄
            <select value={field.name} onChange={(e) => { setField(fields.find((f) => f.name === e.target.value)!); setFrom(''); setValue(null); setLabel(null) }}>
              {fields.map((f) => <option key={f.name}>{f.name}</option>)}
            </select>
          </label>
        )}
        <label>把哪個內容換掉
          <select autoFocus value={from} disabled={!found} onChange={(e) => setFrom(e.target.value)}>
            <option value="" disabled>{found ? '請選擇' : '讀取中…'}</option>
            {found?.keys.map((k) => <option key={k.key} value={k.key!}>{nameOf(k)}（{k.count.toLocaleString()} 筆）</option>)}
          </select>
        </label>
        {found?.more && <p className="hint">內容太多種，這裡只列出一部分。找不到時，先用搜尋找出來，再勾選一起改。</p>}
        <label htmlFor="replace-value">全部換成</label>
        <ValueInput key={field.name} id="replace-value" field={field} value={value} label={label} onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} />
        <p className="hint">整張表都會改，改完可以按「復原」。</p>
        {picked && picked.count > MOST && <p className="error" role="alert">一次最多換 {MOST.toLocaleString()} 筆，請用「匯入 Excel 或 CSV」更新。</p>}
        {(failed || error) && <p className="error" role="alert">{failed || error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !picked || empty || String(value) === from || picked.count > MOST}>{picked ? `換掉 ${picked.count.toLocaleString()} 筆` : '換掉'}</button>
        </div>
      </form>
    </Dialog>
  )
}
