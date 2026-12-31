import { useEffect, useState } from 'react'
import { SIGN_DAYS, SIGN_LENGTH, SIGNS, type Sign } from '../../../shared/row/sign.ts'
import type { Table } from '../../../shared/types.ts'
import { clock, useApi } from '../api.ts'
import { dayKey } from '../view/Calendar.tsx'
import { EXPERT } from '../platform/hosted.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

export const dayText = (day: string) => { const [y, m, d] = day.split('-').map(Number); return `${y === new Date().getFullYear() ? '' : `${y}年`}${m}月${d}日` }
const after = (days: number) => { const d = new Date(); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)) }

/** 告示都列出來、不收合，因為它說的是下面的內容能不能用；印出來時也在。home 是正在看的表，別張表的要寫出是哪一張。 */
export function Signs({ list, home, onVisit, onEdit }: { list: { table: string; sign: Sign }[]; home?: string; onVisit?: (table: string) => void; onEdit?: () => void }) {
  // 開著的時候到期也要拿掉。計時器最長約 24 天，更久的到時再算一次。
  const [, again] = useState(0)
  const left = list.map((s) => Date.parse(s.sign.ends) - Date.now()).filter((ms) => ms > 0)
  const next = left.length ? Math.min(...left, 86_400_000) : null
  useEffect(() => { if (next === null) return; const timer = setTimeout(() => again((n) => n + 1), next + 50); return () => clearTimeout(timer) })
  return list.filter((s) => Date.parse(s.sign.ends) > Date.now()).map(({ table, sign }) => (
    <p key={table} className="table-sign" role="status" aria-label={`「${table}」的告示`}>
      <strong>{table === home ? '' : `「${table}」：`}{sign.text}</strong>
      <small>{sign.by && `${sign.by.split('@')[0]} 貼的，`}{dayText(sign.until)}之後自動拿掉</small>
      {sign.instead && (onVisit ? <button className="link" onClick={() => onVisit(sign.instead!)}>打開「{sign.instead}」</button> : <span>請看「{sign.instead}」</span>)}
      {table === home && onEdit && <button className="link" onClick={onEdit}>修改或拿掉</button>}
    </p>
  ))
}

/** 寫告示：挑一種說法、選貼到哪一天。 */
export function SignDialog({ table, tables, onClose, onDone }: { table: Table; tables: Table[]; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi(), { sign } = table
  const [text, setText] = useState(sign?.text ?? '')
  const [until, setUntil] = useState(sign?.until ?? after(7))
  const [moved, setMoved] = useState(!!sign?.instead)
  const [instead, setInstead] = useState(sign?.instead ?? '')
  const others = tables.filter((t) => t.name !== table.name)
  const save = useAction(async () => {
    await api.saveSign(table.name, { text: text.trim(), until, ...(moved && instead && { instead }), clock: clock() })
    await onDone(`貼好了，打開「${table.name}」的人都會看到，${dayText(until)}之後自動拿掉`)
  }, onClose)
  const remove = useAction(async () => { await api.removeSign(table.name); await onDone('告示拿掉了') }, onClose)
  return (
    <Dialog use="sign" title={`在「${table.name}」貼告示`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>貼在表格最上面，看得到這張表的人都會看到。用到這張表的報告{!EXPERT && '、問問看'}，以及用金鑰查資料的 AI 與其他系統也會一起收到。</Hint>
        <label>要讓大家知道什麼<input autoFocus={!sign} required maxLength={SIGN_LENGTH} value={text} placeholder="例如：盤點中，數量先別引用" onChange={(e) => setText(e.target.value)} /></label>
        <div className="sign-picks" role="group" aria-label="常用的說法">
          {SIGNS.filter((s) => !s.instead || others.length > 0).map((s) => <button key={s.name} type="button" aria-pressed={text === s.text} onClick={() => { setText(s.text); setMoved(!!s.instead) }}>{s.name}</button>)}
        </div>
        {moved && <label>改看哪一張<select required value={instead} onChange={(e) => setInstead(e.target.value)}><option value="">選一張表</option>{others.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>}
        <label>貼到哪一天（過了自動拿掉）<input type="date" required min={after(0)} max={after(SIGN_DAYS - 1)} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
        <div className="sign-picks" role="group" aria-label="貼多久">
          {([['今天', 0], ['3 天', 3], ['1 週', 7], ['2 週', 14], ['1 個月', 30]] as const).map(([name, days]) => <button key={name} type="button" aria-pressed={until === after(days)} onClick={() => setUntil(after(days))}>{name}</button>)}
        </div>
        {(save.error || remove.error) && <p className="error" role="alert">{save.error || remove.error}</p>}
        <div className="actions">
          {sign && <button type="button" className="danger-text" disabled={remove.busy} onClick={remove.run}>現在就拿掉</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy}>{sign ? '儲存' : '貼上告示'}</button>
        </div>
      </form>
    </Dialog>
  )
}
