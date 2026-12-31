import { useEffect, useMemo, useState } from 'react'
import { type Field, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { areDays, cutAll, isCount, namesFor, waysFor } from './parts.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

export const canPart = (f: Field) => (f.kind === 'text' || f.kind === 'longtext') && !f.readonly && !f.primaryKey
const MOST = 2000
export interface Parted { name: string; kind: 'text' | 'number' | 'date'; values: (string | null)[] }

/** 一格寫了兩件事，拆成各自一欄。原本的欄位留下其中一段，其他的放進新的欄位。 */
export function PartDialog({ table, field, onClose, onSave }: { table: Table; field: Field; onClose: () => void; onSave: (rows: Row[], parts: Parted[]) => Promise<void> }) {
  const api = useApi()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [total, setTotal] = useState(0)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const load = async () => {
      const all: Row[] = []
      for (let offset = 0; offset < MOST; offset += 500) {
        const page = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'notEmpty' }], sorts: [], search: '', offset, limit: 500 }, abort.signal)
        all.push(...page.rows)
        setTotal(page.total)
        if (all.length >= page.total || !page.rows.length) break
      }
      setRows(all)
    }
    load().catch((e: Error) => { if (!abort.signal.aborted) setFailed(e.message) })
    return () => abort.abort()
  }, [api, table.name, field.name])
  const values = useMemo(() => rows?.map((r) => String(r.values[field.name] ?? '')) ?? [], [rows])
  const ways = useMemo(() => waysFor(values), [values])
  const [chosen, setChosen] = useState('')
  const way = ways.find((w) => w.key === chosen) ?? ways[0]
  const cut = useMemo(() => way && cutAll(way, values), [way, values])
  const guessed = useMemo(() => (cut ? namesFor(field.name, cut.parts, cut.width, table.fields.map((f) => f.name)) : []), [cut])
  const [typed, setTyped] = useState<Record<string, string>>({})
  const names = guessed.map((g, i) => (typed[`${way!.key}/${i}`] ?? g).trim())
  const wrong = names.find((n, i) => n && (names.indexOf(n) !== i || (n !== field.name && table.fields.some((f) => f.name === n))))
  const kept = names.filter(Boolean)
  const { error, busy, run } = useAction(async () => {
    await onSave(rows!, names.flatMap((name, i): Parted[] => {
      // 看不出起訖的（例如「永久」）留在原本那一欄，不放進日期。
      const days = way!.key === 'span', list = cut!.parts.map((p) => (days && name !== field.name && p.length < 2 ? null : p[i] || null))
      return name ? [{ name, kind: name === field.name ? 'text' : areDays(list.filter((v) => v !== null)) ? 'date' : isCount(list.filter((v) => v !== null)) && !/號|分機|電話/.test(name) ? 'number' : 'text', values: list }] : []
    }))
  }, onClose)
  const odd = cut ? values.filter((_, i) => cut.parts[i]!.length < 2) : []
  // 先看拆得開的，才看得出是怎麼拆的。
  const shown = cut ? values.flatMap((v, i) => (cut.parts[i]!.length > 1 ? [{ v, parts: cut.parts[i]! }] : [])).slice(0, 5) : []
  return (
    <Dialog wide title={`把「${field.name}」拆成好幾欄`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {!rows && !failed && <p className="hint">讀取中…</p>}
        {rows && !way && <Hint className="notice" role="status">看不出可以從哪裡拆開。適合拆的是一格寫了兩件事，中間有括號、空格或符號，例如「王小明（A101）」。</Hint>}
        {way && cut && (
          <>
            {ways.length > 1 && <label>從哪裡拆開<select value={way.key} onChange={(e) => setChosen(e.target.value)}>{ways.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}</select></label>}
            <div className="scroll-x"><table className="parts">
              <thead><tr><th>現在寫的</th>{names.map((n, i) => <th key={i}><input aria-label={`第 ${i + 1} 段的欄位名稱`} value={typed[`${way.key}/${i}`] ?? guessed[i]} placeholder="不要這一段" onChange={(e) => setTyped({ ...typed, [`${way.key}/${i}`]: e.target.value })} />
                <span className="hint">{!n ? '不留下' : n === field.name ? '原本這一欄' : '新的欄位'}</span></th>)}</tr></thead>
              <tbody>{shown.map(({ v, parts }, i) => <tr key={i}><td className="hint">{v}</td>{names.map((n, j) => <td key={j}>{n ? parts[j] : <del>{parts[j]}</del>}</td>)}</tr>)}</tbody>
            </table></div>
            {odd.length > 0 && <p className="notice warn" role="status">有 {odd.length.toLocaleString()} 筆拆不開，{way.key === 'span' ? '開始與結束會空著' : '會整個留在第一段'}：{odd.slice(0, 5).map((v) => `「${v}」`).join('、')}{odd.length > 5 && '…'}</p>}
            <Hint>{kept.includes(field.name) ? '' : `「${field.name}」原本的內容不會動。`}改完可以按「復原」，內容會回到原本的樣子。</Hint>
          </>
        )}
        {wrong && <p className="error" role="alert">已經有「{wrong}」這一欄，請換一個名稱。</p>}
        {total > MOST && <p className="error" role="alert">一次最多拆 {MOST.toLocaleString()} 筆。</p>}
        {(failed || error) && <p className="error" role="alert">{failed || error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !way || !!wrong || !kept.length || total > MOST}>{rows ? `拆開 ${(values.length - odd.length).toLocaleString()} 筆` : '拆開'}</button>
        </div>
      </form>
    </Dialog>
  )
}
