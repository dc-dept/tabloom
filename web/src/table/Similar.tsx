import { useEffect, useMemo, useState } from 'react'
import { similarTables, type NewTable, type Similar, type Unseen } from '../../../shared/table/similar.ts'
import type { Row, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { display } from '../ui/format.ts'
import { go as open } from '../ui/place.ts'
import { copyToClipboard } from '../ui/ui.tsx'

export interface Alike { seen: { table: Table; about: Similar }[]; unseen: Unseen[] }

/** 要建的表和現有的哪張像；停下來才看，打字時不閃。 */
export function useSimilar({ name, fields, rows, matches }: NewTable, tables: Table[], on = true): Alike {
  const api = useApi()
  const [asked, setAsked] = useState<{ name: string; fields: string[] }>({ name: '', fields: [] })
  const [unseen, setUnseen] = useState<Unseen[]>([])
  const wanted = JSON.stringify(on ? { name: name.trim(), fields: fields.map((f) => f.trim()).filter(Boolean) } : { name: '', fields: [] })
  useEffect(() => {
    const timer = setTimeout(() => setAsked(JSON.parse(wanted)), 400)
    return () => clearTimeout(timer)
  }, [wanted])
  useEffect(() => {
    setUnseen([])
    if (!asked.name && asked.fields.length < 2) return
    const abort = new AbortController()
    // 只是提醒，查不到也不影響建表。
    api.unseen(asked.name, asked.fields, false, abort.signal).then(setUnseen, () => {})
    return () => abort.abort()
  }, [api, asked])
  const seen = useMemo(() => similarTables({ ...asked, rows, matches }, tables).flatMap((about) => { const table = tables.find((t) => t.name === about.table); return table ? [{ table, about }] : [] }), [asked, rows, matches, tables])
  return { seen, unseen }
}

/** 一次建好幾張表的範本：每一張都看，最多提兩張。 */
export function useSimilarAny(list: NewTable[], tables: Table[]): Alike {
  const api = useApi()
  const [unseen, setUnseen] = useState<Unseen[]>([])
  const wanted = JSON.stringify(list.map(({ name, fields }) => ({ name, fields })))
  useEffect(() => {
    setUnseen([])
    const abort = new AbortController()
    // 挑範本時會很快換好幾個，停下來才問；其中一張查不到也不影響其他的。
    const timer = setTimeout(() => {
      Promise.all((JSON.parse(wanted) as NewTable[]).map((t) => api.unseen(t.name, t.fields, false, abort.signal).catch(() => []))).then((all) => { if (!abort.signal.aborted) setUnseen(once(all.flat(), (u) => u.table)) })
    }, 400)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, wanted])
  const seen = useMemo(() => once((JSON.parse(wanted) as NewTable[]).flatMap((t) => similarTables(t, tables)), (s) => s.table).map((about) => ({ about, table: tables.find((t) => t.name === about.table)! })), [wanted, tables])
  return { seen, unseen }
}
const once = <T,>(list: T[], key: (x: T) => string) => list.filter((x, i) => list.findIndex((y) => key(y) === key(x)) === i).slice(0, 2)

/** 已經有類似的表：先讓他看到那張長什麼樣子，可以直接去用；不理它也照樣能建。 */
export function SimilarNote({ db, alike: { seen, unseen }, rows = 0, onUse, onLeave }: {
  db: string; alike: Alike; /** 要放進去的有幾筆。 */ rows?: number; /** 手上有資料時，直接放進那張表。 */ onUse?: (table: Table) => void; /** 要去看那張表了，先把這裡關掉。 */ onLeave: () => void
}) {
  const [closed, setClosed] = useState<string[]>([])
  const shown = seen.filter(({ table }) => !closed.includes(table.name)), locked = unseen.filter((u) => !closed.includes(u.table))
  if (!shown.length && !locked.length) return null
  const go = (table: Table) => { onLeave(); open(db, table.name) }
  const close = (name: string) => <button type="button" className="icon" aria-label={`「${name}」不是同一種，不用再提醒`} onClick={() => setClosed([...closed, name])}>✕</button>
  return (
    <div className="similar" role="status" aria-label="已經有類似的表">
      {shown.map(({ table, about }) => (
        <section key={table.name}>
          <header><strong>已經有「{table.name}」</strong>{about.why === 'rows' && rows > 0 && <span className="hint">{rows.toLocaleString()} 筆裡有 {about.known.toLocaleString()} 筆已經在裡面</span>}{close(table.name)}</header>
          <Peek table={table} same={about.fields} />
          <div className="inline">
            {onUse && table.can.insert ? <button type="button" onClick={() => onUse(table)}>放進「{table.name}」</button> : <button type="button" onClick={() => go(table)}>去用「{table.name}」</button>}
          </div>
        </section>
      ))}
      <Locked list={locked} close={close} />
    </div>
  )
}

/** 沒有權限的表：只說有這張、哪幾欄相近、找誰開放。 */
export function Locked({ list, close }: { list: Unseen[]; close?: (name: string) => React.ReactNode }) {
  const [copied, setCopied] = useState('')
  return list.map((u) => (
    <section key={u.table} className="locked">
      <header><strong>已經有「{u.table}」</strong><span className="hint">你還看不到內容</span>{close?.(u.table)}</header>
      {u.fields.length > 0 && <p className="same-fields" aria-label="相近的欄位">{u.fields.map((f) => <span key={f}>{f}</span>)}</p>}
      <div className="inline">
        <button type="button" onClick={() => { if (copyToClipboard(`想請你在 tabloom 開放「${u.table}」給我看，我要用的資料和它很像，不想再另外建一份。`)) setCopied(u.table) }}>{copied === u.table ? '已複製，貼給他就好' : '複製要傳給負責人的話'}</button>
        <span className="hint ellipsis">{u.ask}</span>
      </div>
    </section>
  ))
}

const COLUMNS = 5
/** 那張表的一小塊：對得上的欄位標出來，附上兩筆內容，一看就知道是不是同一種。 */
function Peek({ table, same }: { table: Table; same: string[] }) {
  const api = useApi()
  const [rows, setRows] = useState<Row[] | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    api.query(table.name, { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 2 }, abort.signal).then((page) => setRows(page.rows), () => {})
    return () => abort.abort()
  }, [api, table.name])
  const all = table.fields.filter((f) => !(f.primaryKey && f.readonly) && !['image', 'file', 'longtext'].includes(f.kind))
  const picked = new Set([...all.filter((f) => f.name === table.labelField), ...all.filter((f) => same.includes(f.name)), ...all].slice(0, COLUMNS + 2).filter((f, i, list) => list.indexOf(f) === i).slice(0, COLUMNS))
  const fields = all.filter((f) => picked.has(f))
  return (
    <div className="paste-table similar-peek" tabIndex={0}>
      <table>
        <thead><tr>{fields.map((f) => <th key={f.name} data-same={same.includes(f.name) || undefined}>{f.name}</th>)}{all.length > fields.length && <th className="hint">＋{all.length - fields.length} 欄</th>}</tr></thead>
        <tbody>{rows?.map((r, i) => <tr key={r.id ?? i}>{fields.map((f) => <td key={f.name}>{display(f, r)}</td>)}{all.length > fields.length && <td />}</tr>)}</tbody>
      </table>
    </div>
  )
}
