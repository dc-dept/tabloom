import { useState } from 'react'
import { fieldNames, guessKind, parseCsv } from '../../shared/csv.ts'
import type { EditableKind, ImportResult, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { KIND_LABEL, KINDS } from './format.ts'
import { Dialog } from './ui.tsx'

const MAX_BYTES = 10 * 1024 * 1024
const MAX_ROWS = 50_000

/** 台灣的 Excel 存 CSV 時常用 Big5，所以不是 UTF-8 時改用 Big5 讀。 */
function decode(bytes: ArrayBuffer) {
  const [a, b] = new Uint8Array(bytes)
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('big5').decode(bytes)
  }
}

interface Csv { name: string; header: string[]; rows: string[][] }

async function readFile(file: File): Promise<Csv> {
  if (file.size > MAX_BYTES) throw new Error('檔案超過 10 MB，請分成幾個檔案匯入。')
  const [header, ...rows] = parseCsv(decode(await file.arrayBuffer()))
  if (!header || !rows.length) throw new Error('檔案裡沒有資料。第一行要是欄位名稱，資料從第二行開始。')
  if (rows.length > MAX_ROWS) throw new Error(`一次最多匯入 ${MAX_ROWS.toLocaleString()} 筆，這個檔案有 ${rows.length.toLocaleString()} 筆。`)
  const width = Math.max(header.length, ...rows.map((r) => r.length))
  if (width > 200) throw new Error('一次最多匯入 200 個欄位。')
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill('')]
  return { name: file.name.replace(/\.[^.]+$/, ''), header: pad(header).map((h, i) => h.trim() || `欄位 ${i + 1}`), rows: rows.map(pad) }
}

const SKIP = ''

/** table 是 null 時建立新表格，否則加到既有的表格。 */
export function ImportDialog({ table, onClose, onDone }: { table: Table | null; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const api = useApi()
  const [file, setFile] = useState<Csv | null>(null)
  const [name, setName] = useState('')
  // 每一欄的去處：新表格是欄位類型，既有表格是欄位名稱；空字串表示不匯入。
  const [targets, setTargets] = useState<string[]>([])
  const [checked, setChecked] = useState<ImportResult | null>(null)
  const writable = table?.fields.filter((f) => !f.readonly) ?? []

  const load = async (picked: File) => {
    const f = await readFile(picked)
    setFile(f)
    setName(f.name)
    setChecked(null)
    setTargets(table
      ? f.header.map((h, i) => (writable.some((w) => w.name === h) && f.header.indexOf(h) === i ? h : SKIP))
      : f.header.map((_, i) => guessKind(f.rows.map((r) => r[i]!))))
  }
  const [picked, setPicked] = useState<File | null>(null)
  const read = useAction(() => load(picked!), () => {})

  const send = (check: boolean) => {
    const kept = targets.flatMap((t, i) => (t === SKIP ? [] : [i]))
    const rows = file!.rows.map((r) => kept.map((i) => r[i]!))
    const options = { check, acceptLoss: checked?.blanked ?? 0, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    return table
      ? api.importRows(table.name, { fields: kept.map((i) => targets[i]!), rows, ...options })
      : api.importTable({ name, fields: fieldNames(kept.map((i) => file!.header[i]!)), kinds: kept.map((i) => targets[i] as EditableKind), rows, ...options })
  }
  const check = useAction(async () => setChecked(await send(true)), () => {})
  const commit = useAction(async () => onDone((await send(false)).table), onClose)
  const error = read.error || check.error || commit.error
  const duplicate = table && targets.some((t, i) => t !== SKIP && targets.indexOf(t) !== i)
  const nothing = targets.every((t) => t === SKIP)

  return (
    <Dialog title={table ? `匯入 CSV 到「${table.name}」` : '從 CSV 建立表格'} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); if (!file) read.run(); else if (checked) commit.run(); else check.run() }}>
        {!file ? (
          <label>CSV 檔案（第一行是欄位名稱，最大 10 MB）
            <input type="file" accept=".csv,.tsv,.txt,text/csv" required autoFocus onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
          </label>
        ) : (
          <>
            {!table && <label>表格名稱<input value={name} required onChange={(e) => { setName(e.target.value); setChecked(null) }} /></label>}
            <div className="mapping">
              <table>
                <thead><tr><th>檔案裡的欄位</th><th>內容</th><th>{table ? '匯入到' : '類型'}</th></tr></thead>
                <tbody>
                  {file.header.map((h, i) => (
                    <tr key={i}>
                      <td>{h}</td>
                      <td className="hint">{file.rows.slice(0, 20).map((r) => r[i]!).filter(Boolean).slice(0, 2).join('、')}</td>
                      <td>
                        <select aria-label={`「${h}」${table ? '匯入到' : '的類型'}`} value={targets[i]}
                          onChange={(e) => { setTargets(targets.with(i, e.target.value)); setChecked(null) }}>
                          <option value={SKIP}>不匯入</option>
                          {table
                            ? writable.map((f) => <option key={f.name}>{f.name}</option>)
                            : KINDS.filter((k) => k !== 'link').map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {duplicate && <p className="error" role="alert">有兩欄匯入到同一個欄位，請只保留一欄。</p>}
            {checked && (checked.blanked > 0 ? (
              <div className="notice warn" role="status">
                <strong>有 {checked.blanked.toLocaleString()} 格不符合欄位類型</strong>，匯入後會變成空白，例如：
                <ul>{checked.samples.map((s, i) => <li key={i}>第 {s.row} 筆的「{s.field}」：{s.value}</li>)}</ul>
              </div>
            ) : <div className="notice" role="status">檢查完成，{checked.rows.toLocaleString()} 筆都可以匯入。</div>)}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          {!file ? <button className="primary" disabled={!picked || read.busy}>下一步</button>
            : !checked ? <button className="primary" disabled={check.busy || nothing || !!duplicate}>{check.busy ? '檢查中…' : '檢查'}</button>
              : <button className={checked.blanked ? 'danger' : 'primary'} disabled={commit.busy}>
                {commit.busy ? '匯入中…' : `匯入 ${checked.rows.toLocaleString()} 筆${checked.blanked ? `，清空 ${checked.blanked.toLocaleString()} 格` : ''}`}
              </button>}
        </div>
      </form>
    </Dialog>
  )
}
