import { useEffect, useState } from 'react'
import { canBeAsked, type AskProgress, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { display, rowTitle } from './format.ts'
import { copyToClipboard, Dialog } from './ui.tsx'

const short = (email: string) => email.split('@')[0]!

/** 請每個人確認自己那一筆；已經開始的就看誰回覆了。 */
export function AskDialog({ table, link, onClose, onChanged, onOpenRow, onInvite }: { /** 只有管理者能邀請。 */ onInvite: ((emails: string[]) => void) | null; table: Table; link: string; onClose: () => void; onChanged: (text?: string) => Promise<void>; onOpenRow: (id: string, note: string) => void }) {
  const api = useApi()
  const fields = table.fields.filter(canBeAsked)
  const [field, setField] = useState(fields[0]?.name ?? '')
  const [message, setMessage] = useState('請看一下你的資料還對不對，有錯請告訴我。')
  const [progress, setProgress] = useState<AskProgress | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const load = () => api.askProgress(table.name).then(setProgress, (e: Error) => setError(e.message))
  useEffect(() => {
    setProgress(null)
    if (table.ask) void load()
    else if (field) api.askProgress(table.name, field).then(setProgress, (e: Error) => setError(e.message))
  }, [api, table.name, table.ask?.id, field])
  const waiting = progress?.waiting ?? []
  const strangers = waiting.filter((p) => !p.member)
  const start = useAction(async () => { await api.startAsk(table.name, { field, message }); await onChanged() }, () => {})
  const stop = useAction(async () => { await api.stopAsk(table.name); await onChanged('已經結束，不會再請大家確認') }, onClose)

  if (!table.ask) {
    return (
      <Dialog use="ask-people" title="請每個人確認自己的資料" onClose={onClose}>
        {fields.length ? (
          <form onSubmit={(e) => { e.preventDefault(); start.run() }}>
            <p className="hint">每個人只會看到自己的那幾筆，按「都對」或說哪裡要改。你不用一個一個問，也看得到誰還沒回覆。</p>
            <label>用哪個欄位找到本人<select value={field} onChange={(e) => setField(e.target.value)}>{fields.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            <label>想對大家說什麼<textarea rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
            {progress && (
              <div className="teams-preview">
                <strong>{progress.total === 0 ? `「${field}」都還沒填，不知道要請誰。` : `會請 ${progress.total} 位確認${progress.unknown ? `，有 ${progress.unknown} 筆沒有填是誰` : ''}。`}</strong>
                {strangers.length > 0 && <p>{strangers.length === progress.total ? '他們' : `其中 ${strangers.slice(0, 5).map((p) => p.label).join('、')}${strangers.length > 5 ? `等 ${strangers.length} 位` : ''}`}都還不能使用這個資料庫，打不開連結。{onInvite ? '按下開始後，可以一次邀請他們。' : '請管理者先邀請他們。'}</p>}
              </div>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            {start.error && <p className="error" role="alert">{start.error}</p>}
            <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={start.busy || progress?.total === 0}>開始請大家確認</button></div>
          </form>
        ) : (
          <>
            <p>要先知道每一筆是誰的。請新增一個「人員」欄位，或名稱是「email」的文字欄位，填好後再回來。</p>
            <div className="actions"><button type="button" className="primary" onClick={onClose}>知道了</button></div>
          </>
        )}
      </Dialog>
    )
  }
  const { fixes, total, unknown } = progress ?? { fixes: [], total: 0, unknown: 0 }
  return (
    <Dialog title="大家確認得怎麼樣了" onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {!progress && !error && <p className="hint">讀取中…</p>}
      {progress && (
        <>
          <p><strong>{total - waiting.length} 位已經回覆，共 {total} 位。</strong></p>
          <p className="hint">對方打開 tabloom 時，左邊會出現提醒。平常不太打開的人，把連結貼給他最快。</p>
          <button onClick={() => { if (copyToClipboard(link)) setCopied(true) }}>{copied ? '已複製，貼到群組就可以了' : '複製連結傳給大家'}</button>
          {fixes.length > 0 && (
            <section><h3>要你修改的（{fixes.length}）</h3>
              <ul className="ask-list">{fixes.map((f) => (
                <li key={f.row}><span><strong>{f.label}</strong>：{f.note}</span>
                  <span className="ask-actions"><button className="link" onClick={() => onOpenRow(f.row, `${f.label}：${f.note}`)}>打開來改</button>
                    <button className="link" onClick={() => { api.settleAsk(table.name, f.row).then(load, (e: Error) => setError(e.message)) }}>改好了</button></span></li>
              ))}</ul></section>
          )}
          {waiting.length > 0 && (
            <section><h3>還沒回覆的（{waiting.length}）</h3>
              <p>{waiting.slice(0, 50).map((p) => `${p.label}${p.member || strangers.length === waiting.length ? '' : '（還沒邀請）'}`).join('、')}{waiting.length > 50 && `，還有 ${waiting.length - 50} 位`}</p>
              {strangers.length > 0 && <p className="hint">{strangers.length === waiting.length ? '他們' : `還沒邀請的 ${strangers.length} 位`}還不能使用這個資料庫，打不開連結。{onInvite ? '' : '請管理者先邀請他們。'}</p>}
              {strangers.length > 0 && onInvite && <button onClick={() => onInvite(strangers.map((p) => p.email))}>一次邀請這 {strangers.length} 位，只給看這張表</button>}</section>
          )}
          {unknown > 0 && <p className="hint">有 {unknown} 筆沒有填「{table.ask.field}」，不知道要問誰。</p>}
        </>
      )}
      <p className="hint">結束後左邊不會再提醒大家，這次的回覆也會清掉；表格裡的資料都不變。</p>
      {stop.error && <p className="error" role="alert">{stop.error}</p>}
      <div className="actions"><button className="danger-text" disabled={stop.busy} onClick={stop.run}>結束這次確認</button><button className="primary" onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

/** 本人確認自己的資料，一次一筆。 */
export function MyRowsDialog({ table, rows, onClose, onAnswered, onEdit }: { table: Table; rows: Row[]; onClose: () => void; onAnswered: (text: string) => void; /** 自己能改時直接改。 */ onEdit: ((row: Row) => void) | null }) {
  const api = useApi()
  const [left, setLeft] = useState(rows)
  const [wrong, setWrong] = useState(false)
  const [note, setNote] = useState('')
  const row = left[0]!
  const answer = useAction(async () => {
    await api.answerAsk(table.name, { row: row.id!, ok: !wrong, note: wrong ? note : '' })
    setWrong(false); setNote('')
    if (left.length > 1) setLeft(left.slice(1))
    else { onAnswered(wrong ? `謝謝，已經告訴 ${table.ask?.by ? short(table.ask.by) : '維護的人'}` : '謝謝，你的資料確認好了'); onClose() }
  }, () => {})
  return (
    <Dialog use="answer" title={`你在「${table.name}」裡的資料還對嗎？`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); answer.run() }}>
        <p className="hint">{table.ask?.by && `${short(table.ask.by)}：`}{table.ask?.message}{left.length > 1 && `（還有 ${left.length} 筆）`}</p>
        <dl className="my-row" aria-label={rowTitle(table.labelField, row)}>
          {table.fields.filter((f) => !(f.primaryKey && f.readonly)).map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{(f.kind === 'checkbox' ? (row.values[f.name] ? '是' : '否') : display(f, row)) || <span className="hint">沒有填</span>}</dd></div>)}
        </dl>
        {wrong && <label>哪裡不對？要改成什麼？<textarea rows={3} maxLength={1000} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：分機改成 1234" /></label>}
        {answer.error && <p className="error" role="alert">{answer.error}</p>}
        <div className="actions">
          {wrong ? <><button type="button" onClick={() => setWrong(false)}>返回</button><button className="primary" disabled={answer.busy || !note.trim()}>送出</button></>
            : <><button type="button" onClick={() => (onEdit ? onEdit(row) : setWrong(true))}>有要改的</button><button className="primary" disabled={answer.busy}>都對</button></>}
        </div>
      </form>
    </Dialog>
  )
}
