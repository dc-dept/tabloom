import { useEffect, useState } from 'react'
import { canBeAsked, canPropose, type AskProgress, type CellValue, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useSide } from '../ui/phone.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, rowTitle } from '../ui/format.ts'
import { textOf } from '../row/RowHistory.tsx'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'
import { ValueInput } from '../row/ValueInput.tsx'

const short = (email: string) => email.split('@')[0]!

/** 請每個人確認自己那一筆；已經開始的就看誰回覆了。 */
export function AskDialog({ note, table, link, onClose, onChanged, onOpenRow, onApply, onInvite }: { note?: { text: string; open: () => void }; /** 照本人填的內容改好並結案。 */ onApply: (fixes: AskProgress['fixes']) => Promise<void>; /** 只有管理者能邀請。 */ onInvite: ((emails: string[]) => void) | null; table: Table; link: string; onClose: () => void; onChanged: (text?: string) => Promise<void>; onOpenRow: (id: string, note: string) => void }) {
  const side = useSide()
  const api = useApi()
  const fields = table.fields.filter(canBeAsked)
  const [field, setField] = useState(fields[0]?.name ?? '')
  const [message, setMessage] = useState('請看一下你的資料還對不對，有錯請告訴我。')
  const [progress, setProgress] = useState<AskProgress | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<'link' | 'nudge' | null>(null)
  const load = () => api.askProgress(table.name).then(setProgress, (e: Error) => setError(e.message))
  useEffect(() => {
    setProgress(null)
    if (table.ask) void load()
    else if (field) api.askProgress(table.name, field).then(setProgress, (e: Error) => setError(e.message))
  }, [api, table.name, table.ask?.id, field])
  const waiting = progress?.waiting ?? []
  const strangers = waiting.filter((p) => !p.member), blind = waiting.filter((p) => p.member && p.blind)
  /** 打得開連結的才催得到。 */
  const reachable = waiting.filter((p) => p.member && !p.blind && !p.pending)
  const nudge = [`還沒確認「${table.name}」資料的同事，請花一分鐘看一下對不對：`, ...reachable.map((p) => `・${short(p.email)}，還有 ${p.left} 筆`), link].join('\n')
  const fresh = waiting.length > 0 && waiting.every((p) => p.pending)
  const [ending, setEnding] = useState(false)
  const unseen = blind.length > 0 && <p className="notice warn" role="status">{blind.slice(0, 5).map((p) => p.email).join('、')} {blind.length > 5 && `等 ${blind.length} 位`}看不到這張表。請管理者先讓他們看得到自己的那一筆。</p>
  const start = useAction(async () => { await api.startAsk(table.name, { field, message }); await onChanged() }, () => {})
  const apply = useAction(async (list: AskProgress['fixes']) => { await onApply(list); await load() }, () => {})
  const stop = useAction(async () => { await api.stopAsk(table.name); await onChanged('已經結束，不會再請大家確認') }, onClose)

  if (!table.ask) {
    return (
      <Dialog use="ask-people" title="請每個人確認自己的資料" onClose={onClose}>
        {fields.length ? (
          <form onSubmit={(e) => { e.preventDefault(); start.run() }}>
            <Hint>每個人打開連結，會先看到自己的那幾筆，按「都對」或說哪裡要改。你不用一個一個問，也看得到誰還沒回覆。</Hint>
            <label>用哪個欄位找到本人<select value={field} onChange={(e) => setField(e.target.value)}>{fields.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            <label>想對大家說什麼<textarea rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
            {progress && (
              <div className="teams-preview">
                <strong>{progress.total === 0 ? `「${field}」都還沒填，不知道要請誰。` : `會請 ${progress.total} 位確認${progress.unknown ? `，有 ${progress.unknown} 筆沒有填是誰` : ''}。`}</strong>
                {strangers.length > 0 && <p>{strangers.length === progress.total ? '他們' : `其中 ${strangers.slice(0, 5).map((p) => short(p.email)).join('、')}${strangers.length > 5 ? `等 ${strangers.length} 位` : ''}`}都還不能使用這個資料庫，打不開連結。{onInvite ? '按下開始後，可以一次邀請他們。' : '請管理者先邀請他們。'}</p>}
              </div>
            )}
            {unseen}
            {error && <p className="error" role="alert">{error}</p>}
            {start.error && <p className="error" role="alert">{start.error}</p>}
            <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={start.busy || progress?.total === 0}>開始請大家確認</button></div>
          </form>
        ) : (
          <>
            <p>要先知道每一筆是誰的。{table.can.alter ? '請新增一個「人員」欄位，或名稱是「email」的文字欄位，填好後再回來。' : '這張表要有「人員」欄位，或名稱是「email」的文字欄位。你不能新增欄位，請管理者先加上。'}</p>
            <div className="actions"><button type="button" className="primary" onClick={onClose}>知道了</button></div>
          </>
        )}
      </Dialog>
    )
  }
  const filled = progress?.fixes.filter((f) => f.changes.length) ?? []
  const { fixes, total, unknown } = progress ?? { fixes: [], total: 0, unknown: 0 }
  return (
    <Dialog title="大家確認得怎麼樣了" onClose={onClose}>
      {note && <p className="notice warn" role="status">{note.text}<button className="link" onClick={note.open}>看那一筆</button></p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!progress && !error && <p className="hint">讀取中…</p>}
      {progress && (
        <>
          <p><strong>{total - waiting.length} 位已經回覆，共 {total} 位。</strong></p>
          <Hint>對方打開 tabloom 時，{side}會出現提醒。平常不太打開的人，把連結貼給他最快。</Hint>
          {/* 剛邀請的人用自己的連結就能確認，先說清楚，才不會分不出要傳哪一個。 */}
          {fresh && <p>他們打開你傳的個人連結就能確認。下面這個給已經登入過的人用。</p>}
          <button onClick={() => { if (copyToClipboard(link)) setCopied('link') }}>{copied === 'link' ? '已複製，貼到群組就可以了' : '複製確認連結，貼到群組'}</button>
          {fixes.length > 0 && (
            <section><h3>要你修改的（{fixes.length}）</h3>
              <ul className="ask-list">{fixes.map((f) => (
                <li key={f.row}><span><strong>{f.label}</strong>{f.email && <span className="hint" title={f.email}>　{short(f.email)} 說的</span>}<br />{f.changes.map((c) => { const field = table.fields.find((x) => x.name === c.field)!; return <span key={c.field} className="fix">{c.field} <del>{textOf(field, c.before, { ...c, labels: {} })}</del> → {textOf(field, c.after, { ...c, labels: {} })}</span> })}{f.note}</span>
                  <span className="ask-actions">{f.changes.length > 0 && <button className="link" disabled={apply.busy} onClick={() => apply.run([f])}>照他說的改</button>}
                    <button className="link" onClick={() => onOpenRow(f.row, `${f.label}：${[...f.changes.map((c) => `${c.field}改成 ${textOf(table.fields.find((x) => x.name === c.field)!, c.after, { ...c, labels: {} })}`), f.note].filter(Boolean).join('；')}`)}>打開來改</button>
                    <button className="link" onClick={() => { api.settleAsk(table.name, f.row).then(load, (e: Error) => setError(e.message)) }}>改好了</button></span></li>
              ))}</ul>
              {filled.length > 1 && <button disabled={apply.busy} onClick={() => apply.run(filled)}>這 {filled.length} 筆都照他們說的改</button>}
              {apply.error && <p className="error" role="alert">{apply.error}</p>}</section>
          )}
          {waiting.length > 0 && (
            <section><h3>還沒回覆的（{waiting.length} 位）</h3>
              <ul className="ask-list" aria-label="還沒回覆的人">{waiting.slice(0, 50).map((p) => (
                <li key={p.email}><span><strong title={p.email}>{short(p.email)}</strong>{p.member || strangers.length === waiting.length ? '' : '（還沒邀請）'}{p.pending && '（還沒打開他的連結）'}{p.blind && '（看不到這張表）'}<br />
                  <span className="hint">{p.rows.join('、')}{p.left > p.rows.length && '…'}</span></span><span className="ask-left">還有 {p.left} 筆</span></li>
              ))}</ul>
              {waiting.length > 50 && <p className="hint">還有 {waiting.length - 50} 位</p>}
              {reachable.length > 0 && <button onClick={() => { if (copyToClipboard(nudge)) setCopied('nudge') }}>{copied === 'nudge' ? '已複製，貼到群組就可以了' : '複製提醒的話，寫好還有誰、剩幾筆'}</button>}
              {strangers.length > 0 && <Hint>{strangers.length === waiting.length ? '他們' : `還沒邀請的 ${strangers.length} 位`}還不能使用這個資料庫，打不開連結。{onInvite ? '' : '請管理者先邀請他們。'}</Hint>}
              {strangers.length > 0 && onInvite && <button onClick={() => onInvite(strangers.map((p) => p.email))}>一次邀請這 {strangers.length} 位，只給看這張表</button>}
              {unseen}</section>
          )}
          {unknown > 0 && <section><h3>沒有人可以問的（{unknown} 筆）</h3><p>「{table.ask.field}」是空白的，填好後就會請那個人確認。</p></section>}
        </>
      )}
      <Hint>結束後不會再提醒大家，這次的回覆也會清掉；表格裡的資料都不變。</Hint>
      {stop.error && <p className="error" role="alert">{stop.error}</p>}
      {/* 還沒讀到有沒有人回覆時不能結束，不然會不問就清掉。 */}
      {ending ? (
        <div className="actions" role="alert"><span>{fixes.length > 0 ? `還有 ${fixes.length} 筆要修改的沒處理。` : waiting.length > 0 ? `還有 ${waiting.length} 位沒回覆。` : ''}結束後回覆就清掉了，不能復原。</span>
          <button type="button" onClick={() => setEnding(false)}>先不要</button><button className="danger" disabled={stop.busy} onClick={stop.run}>結束並清掉回覆</button></div>
      ) : <div className="actions"><button className="danger-text" disabled={stop.busy || !progress && !error} onClick={() => (!progress || total > waiting.length ? setEnding(true) : stop.run())}>結束這次確認</button><button className="primary" onClick={onClose}>關閉</button></div>}
    </Dialog>
  )
}

/** 本人確認自己的資料，一次一筆。 */
export function MyRowsDialog({ table, rows, onClose, onAnswered, onEdit }: { table: Table; rows: Row[]; onClose: () => void; onAnswered: (text: string) => void; /** 自己能改時直接改。 */ onEdit: ((row: Row) => void) | null }) {
  const api = useApi()
  const [left, setLeft] = useState(rows)
  const [wrong, setWrong] = useState(false)
  const [note, setNote] = useState('')
  const [draft, setDraft] = useState<Record<string, CellValue>>({})
  const row = left[0]!
  const changes = Object.entries(draft).filter(([f, v]) => (v ?? '') !== (row.values[f] ?? '')).map(([field, value]) => ({ field, value }))
  const answer = useAction(async () => {
    await api.answerAsk(table.name, { row: row.id!, ok: !wrong, note: wrong ? note : '', changes: wrong ? changes : [] })
    setWrong(false); setNote(''); setDraft({})
    if (left.length > 1) setLeft(left.slice(1))
    else { onAnswered(wrong ? `謝謝，已經告訴 ${table.ask?.by ? short(table.ask.by) : '維護的人'}` : '謝謝，你的資料確認好了'); onClose() }
  }, () => {})
  return (
    <Dialog use="answer" title={`你在「${table.name}」裡的資料還對嗎？`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); answer.run() }}>
        <p className="hint">{table.ask?.by && `${short(table.ask.by)}：`}{table.ask?.message}{left.length > 1 && `（還有 ${left.length} 筆）`}</p>
        {!wrong && <dl className="my-row" aria-label={rowTitle(table, row)}>
          {table.fields.filter((f) => !(f.primaryKey && f.readonly)).map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{(f.kind === 'checkbox' ? (row.values[f.name] ? '是' : '否') : display(f, row)) || <span className="hint">沒有填</span>}</dd></div>)}
        </dl>}
        {wrong && <div className="my-fix">
          <p>直接改成對的內容。送出後，維護的人確認才會改進表裡。</p>
          {table.fields.filter(canPropose).map((f, i) => <div key={f.name}><label htmlFor={`my-${i}`}>{f.name}</label><ValueInput id={`my-${i}`} field={f} value={f.name in draft ? draft[f.name]! : row.values[f.name] ?? null} onChange={(v) => setDraft((now) => ({ ...now, [f.name]: v }))} /></div>)}
        </div>}
        {wrong && <label>還有別的要說嗎？（可以不寫）<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：下個月起換人負責" /></label>}
        {answer.error && <p className="error" role="alert">{answer.error}</p>}
        <div className="actions">
          {wrong ? <><button type="button" onClick={() => { setWrong(false); setDraft({}) }}>返回</button><button className="primary" disabled={answer.busy || (!note.trim() && !changes.length)}>送出</button></>
            : <><button type="button" onClick={() => (onEdit ? onEdit(row) : setWrong(true))}>有要改的</button><button className="primary" disabled={answer.busy}>都對</button></>}
        </div>
      </form>
    </Dialog>
  )
}
