import { useEffect, useState } from 'react'
import type { Report, Table } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { toApprove, useWaiting } from './Gate.tsx'

const short = (email: string | null) => email?.split('@')[0] ?? '已經離開的同事'

/** 大家說哪裡有錯：維護的人看到要處理的，說的人看到處理好了沒有。 */
export function useReports(): Report[] {
  const api = useApi()
  const [all, setAll] = useState<Report[]>([])
  useEffect(() => {
    let live = true
    const load = () => { api.reports().then((r) => { if (live) setAll(r) }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api])
  return all
}

export const toFix = (all: Report[], table?: string) => all.filter((r) => r.keep && !r.done && (table === undefined || r.table === table))

/** 左邊「要處理的」旁邊的件數。 */
export function ReportCount() {
  const { list, seen } = useWaiting(), wrong = toFix(useReports()).length, asks = toApprove(list).length, back = list.filter((p) => p.mine && p.state === 'refused' && !seen.includes(p.id)).length, n = wrong + asks + back
  return n ? <span className="count" title={[wrong && `同事說有 ${wrong} 筆要改`, asks && `${asks} 件修改等你同意`, back && `${back} 件被退回`].filter(Boolean).join('，')}>{n}</span> : null
}

/** 一件一件列出同事說了什麼。 */
export function ReportLines({ reports, onOpen }: { reports: Report[]; onOpen: (r: Report) => void }) {
  const api = useApi()
  const settle = useAction(async (r: Report) => { await api.settleReport(r.id) }, () => {})
  return (
    <>
      {reports.map((r) => (
        <div className="todo-card todo-line" key={r.id}>
          <span>{short(r.by)} 說{r.label === null ? `「${r.table}」已經刪除的一筆` : `「${r.table}」的「${r.label}」`}：{r.note}</span>
          <span className="ask-actions">{r.label !== null && <button onClick={() => onOpen(r)}>打開來改</button>}<button className="link" disabled={settle.busy} onClick={() => settle.run(r)}>處理好了</button></span>
        </div>
      ))}
      {settle.error && <p className="error" role="alert">{settle.error}</p>}
    </>
  )
}

const half = new Map<string, string>()

/** 打開一筆時：說這筆有錯，或看別人說了什麼。 */
export function RowReports({ table, row, canEdit }: { table: Table; row: string; canEdit: boolean }) {
  const api = useApi()
  const here = useReports().filter((r) => r.table === table.name && r.row === row)
  // 寫到一半關掉，再打開這一筆時還在。
  const key = `${table.name}/${row}`
  const [writing, setWriting] = useState(!!half.get(key))
  const [note, writeNote] = useState(half.get(key) ?? '')
  const setNote = (text: string) => { if (text.trim()) half.set(key, text); else half.delete(key); writeNote(text) }
  const send = useAction(async () => { await api.report(table.name, row, note.trim()); setNote(''); setWriting(false) }, () => {})
  const settle = useAction(async (id: string) => { await api.settleReport(id) }, () => {})
  if (canEdit && !here.some((r) => r.keep && !r.done || r.mine)) return null
  return (
    <div className="row-reports">
      {toFix(here).map((r) => <p className="notice warn" key={r.id}><span>{short(r.by)} 說：{r.note}</span><button type="button" className="link" disabled={settle.busy} onClick={() => settle.run(r.id)}>處理好了</button></p>)}
      {here.filter((r) => r.mine && !r.keep).map((r) => <p className="hint" key={r.id} role="status">{r.done ? '✓ 維護的人處理過了' : '已經告訴維護的人，等他處理'}：{r.note}</p>)}
      {!canEdit && (writing ? (
        <div className="report-form">
          <label>哪裡不對？<textarea rows={2} maxLength={1000} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：保管人已經換成別人了" /></label>
          <div className="actions" ref={(e) => { e?.scrollIntoView({ block: 'nearest' }) }}><button type="button" onClick={() => { setNote(''); setWriting(false) }}>取消</button><button type="button" className="primary" disabled={send.busy || !note.trim()} onClick={send.run}>告訴維護的人</button></div>
        </div>
      ) : <button type="button" onClick={() => setWriting(true)}>這筆有錯</button>)}
      {(send.error || settle.error) && <p className="error" role="alert">{send.error || settle.error}</p>}
    </div>
  )
}
