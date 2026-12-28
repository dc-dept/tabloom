import { useMemo, useState } from 'react'
import { fieldNames, guessHeader, guessKind, parseCsv, splitHeader } from '../../shared/csv.ts'
import type { EditableKind, ImportResult, Table } from '../../shared/types.ts'
import { isOldExcel, isZip, openXlsx, type Sheet, type SheetData } from '../../shared/xlsx.ts'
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

interface Source { name: string; sheets: Sheet[] }

async function openFile(file: File): Promise<Source> {
  if (file.size > MAX_BYTES) throw new Error('檔案超過 10 MB，請分成幾個檔案匯入。')
  const name = file.name.replace(/\.[^.]+$/, '')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isZip(bytes)) return { name, sheets: await openXlsx(bytes) }
  const text = isOldExcel(bytes) ? '' : decode(bytes.buffer)
  // 有些系統下載的 .xls 其實是網頁。
  if (isOldExcel(bytes) || /^\uFEFF?\s*<(!doctype|html|\?xml|table)/i.test(text)) {
    throw new Error('這是舊版的 Excel 檔，或設了開啟密碼。請在 Excel 打開，取消密碼並另存成「Excel 活頁簿 (.xlsx)」，再匯入一次。')
  }
  return { name, sheets: [{ name, read: async () => ({ rows: parseCsv(text), uncalculated: 0 }) }] }
}

/** 第一張像表格的工作表；只有一欄的常是說明，沒有別張時才用。 */
async function firstSheet(sheets: Sheet[]) {
  let single: { index: number; data: SheetData } | null = null
  for (const [index, sheet] of sheets.entries()) {
    const data = await sheet.read()
    if (data.rows.length < 2) continue
    if (data.rows[0]!.length > 1) return { index, data }
    single ??= { index, data }
  }
  if (!single) throw new Error('檔案裡沒有資料。要有一列欄位名稱，資料從下一列開始。')
  return single
}

const SKIP = ''

/** table 是 null 時建立新表格，否則加到既有的表格。 */
export function ImportDialog({ table, onClose, onDone }: { table: Table | null; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const api = useApi()
  const [source, setSource] = useState<Source | null>(null)
  const [sheet, setSheet] = useState<{ index: number; data: SheetData } | null>(null)
  const [headerAt, setHeaderAt] = useState(0)
  const file = useMemo(() => sheet && splitHeader(sheet.data.rows, headerAt), [sheet, headerAt])
  const [name, setName] = useState('')
  // 每一欄的去處：新表格是欄位類型，既有表格是欄位名稱；空字串表示不匯入。
  const [targets, setTargets] = useState<string[]>([])
  const [checked, setChecked] = useState<ImportResult | null>(null)
  const writable = table?.fields.filter((f) => !f.readonly) ?? []

  const pickHeader = (rows: string[][], at: number) => {
    const { header, rows: data } = splitHeader(rows, at)
    setHeaderAt(at)
    setChecked(null)
    setTargets(table
      ? header.map((h, i) => (writable.some((w) => w.name === h) && header.indexOf(h) === i ? h : SKIP))
      : header.map((_, i) => guessKind(data.map((r) => r[i]!))))
  }
  const show = ({ name: fileName, sheets }: Source, index: number, data: SheetData) => {
    if (data.rows.length < 2) throw new Error(`「${sheets[index]!.name}」裡沒有資料。`)
    if (data.rows.length - 1 > MAX_ROWS) throw new Error(`一次最多匯入 ${MAX_ROWS.toLocaleString()} 筆，這裡有 ${(data.rows.length - 1).toLocaleString()} 筆。`)
    if (data.rows.some((r) => r.length > 200)) throw new Error('一次最多匯入 200 個欄位。')
    setSheet({ index, data })
    // 工作表用預設的名稱時，檔名比較能說明內容。
    setName(sheets.length > 1 && !/^(sheet|工作表)\s*\d*$/i.test(sheets[index]!.name) ? sheets[index]!.name : fileName)
    pickHeader(data.rows, guessHeader(data.rows))
  }
  const open = useAction(async (picked: File) => {
    const opened = await openFile(picked)
    const { index, data } = await firstSheet(opened.sheets)
    show(opened, index, data)
    setSource(opened)
  }, () => {})
  const turn = useAction(async (index: number) => show(source!, index, await source!.sheets[index]!.read()), () => {})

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
  const error = open.error || turn.error || check.error || commit.error
  const busy = turn.busy || check.busy || commit.busy
  const duplicate = table && targets.some((t, i) => t !== SKIP && targets.indexOf(t) !== i)
  const nothing = targets.every((t) => t === SKIP)

  return (
    <Dialog title={table ? `匯入檔案到「${table.name}」` : '從 Excel 或 CSV 檔建立表格'} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); if (checked) commit.run(); else if (file) check.run() }}>
        {!file ? (
          <label>{open.busy ? '讀取中…' : '選擇 Excel（.xlsx）或 CSV 檔，最大 10 MB'}
            <input type="file" accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt,text/csv" autoFocus disabled={open.busy}
              // 修正後再選同一個檔案，也要重新讀取。
              onClick={(e) => { e.currentTarget.value = '' }}
              onChange={(e) => { const picked = e.target.files?.[0]; if (picked) open.run(picked) }} />
          </label>
        ) : (
          <>
            {source!.sheets.length > 1 && (
              <label>這個檔案有 {source!.sheets.length} 張工作表，選擇要匯入的一張
                <select value={sheet!.index} disabled={busy} onChange={(e) => turn.run(Number(e.target.value))}>
                  {source!.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                </select>
              </label>
            )}
            {!table && <label>表格名稱<input value={name} required onChange={(e) => { setName(e.target.value); setChecked(null) }} /></label>}
            <label>哪一列是欄位名稱
              <select value={headerAt} disabled={busy} onChange={(e) => pickHeader(sheet!.data.rows, Number(e.target.value))}>
                {sheet!.data.rows.slice(0, Math.min(10, sheet!.data.rows.length - 1)).map((r, i) => (
                  <option key={i} value={i}>{r.filter(Boolean).join('、').slice(0, 60)}</option>
                ))}
              </select>
            </label>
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
            {sheet!.data.uncalculated > 0 && (
              <div className="notice warn" role="status">
                <strong>有 {sheet!.data.uncalculated.toLocaleString()} 格公式沒有存下結果</strong>，匯入後會是空白。在 Excel 打開檔案並儲存一次，再重新匯入就會有內容。
              </div>
            )}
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
          {!file ? null
            : !checked ? <button className="primary" disabled={busy || nothing || !!duplicate}>{check.busy ? '檢查中…' : '檢查'}</button>
              : <button className={checked.blanked ? 'danger' : 'primary'} disabled={busy}>
                {commit.busy ? '匯入中…' : `匯入 ${checked.rows.toLocaleString()} 筆${checked.blanked ? `，清空 ${checked.blanked.toLocaleString()} 格` : ''}`}
              </button>}
        </div>
      </form>
    </Dialog>
  )
}
