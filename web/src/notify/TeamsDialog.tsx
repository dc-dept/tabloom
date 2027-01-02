import { useEffect, useState } from 'react'
import type { TeamsNotice, TeamsPreview, View } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
const HOURS = Array.from({ length: 14 }, (_, i) => i + 6)
export const clockText = (h: number) => (h < 12 ? `早上 ${h} 點` : h === 12 ? '中午 12 點' : `${h < 18 ? '下午' : '晚上'} ${h - 12} 點`)

/** 管理者的例外：確定頻道裡都是該看的人，就照他看得到的送。預設不勾。 */
export function WholeChannel({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return <>
    <label className="toggle"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />這個頻道裡都是該看的人，照我看得到的內容送</label>
    {checked && <Hint className="notice" role="status">全公司看不到的內容也會出現在頻道。之後加進頻道的人也看得到，所以頻道的成員請自己顧好。</Hint>}
  </>
}

/** 把一個提醒每天送到 Teams 的頻道。 */
export function TeamsDialog({ view, onClose, onDone }: { view: View; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const [now, setNow] = useState<TeamsNotice | null | undefined>(typeof view.teams === 'number' ? undefined : null)
  const [preview, setPreview] = useState<TeamsPreview | null>(null)
  const [url, setUrl] = useState('')
  const [hour, setHour] = useState(8)
  const [whole, setWhole] = useState(false)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    api.teams(view.id).then((t) => { setNow(t.notice); setPreview(t.preview); if (t.notice) { setHour(t.notice.hour); setWhole(t.notice.whole && !!t.preview.whole) } }, (e: Error) => setFailed(e.message))
  }, [api, view])
  const save = useAction(async () => {
    await api.saveTeams(view.id, { ...(url.trim() && { url: url.trim() }), hour, whole })
    await onDone(`已經送出第一則，請到 Teams 看看。之後每個工作天${clockText(hour)}會再送`)
  }, onClose)
  const stop = useAction(async () => { await api.removeTeams(view.id); await onDone('不會再送到 Teams 了') }, onClose)

  const shown = whole && preview?.whole ? preview.whole : preview
  return (
    <Dialog use="teams" title={`把「${view.name}」送到 Teams`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>每個工作天送一次，週末不送，沒有要處理的也不送。頻道裡的每個人都看得到，沒有 tabloom 帳號的人也一樣。</Hint>
        {now && <p className={now.error ? 'error' : 'hint'}>{now.error ? `上次沒有送成功：${now.error}` : `上次${now.count ? `送出 ${now.count} 筆` : '沒有要處理的，所以沒有送'}（${when.format(new Date(now.at))}）`}</p>}
        {!now && (
          <ol className="steps-list">
            <li>在 Teams 找到要通知的頻道，按旁邊的「⋯」，選「工作流程」（Workflows）。</li>
            <li>選「將 Webhook 警示傳送到頻道」（Send webhook alerts to a channel），照畫面儲存。</li>
            <li>複製最後出現的網址，貼到下面。</li>
          </ol>
        )}
        {preview && shown && (
          <div className="teams-preview" aria-label="頻道裡會看到的內容">
            <p className="hint">現在送出的話，頻道裡會看到：</p>
            <strong>{shown.title}</strong>
            <ul>{shown.lines.slice(0, 4).map((l, i) => <li key={i} className="ellipsis">{l}</li>)}{shown.lines.length > 4 && <li className="hint">⋯⋯共 {shown.lines.length} 行</li>}</ul>
            {view.config.filters.some((f) => f.op === 'isMe') && <p><strong>頻道是大家一起看的，所以是全部的筆數。</strong>你畫面上的只算自己的。</p>}
            {preview.everyone && !whole && <Hint>頻道裡只會出現全公司看得到的內容。</Hint>}
            {preview.whole && <WholeChannel checked={whole} onChange={setWhole} />}
            {shown.lines.length > 0 && <Hint>有不該出現的，先按「取消」，調整這個提醒的篩選。</Hint>}
          </div>
        )}
        <label>{now ? '換成另一個頻道的網址（不換就留空白）' : 'Teams 給的網址'}
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" autoComplete="off" /></label>
        <label>幾點送（週末不送）<select value={hour} onChange={(e) => setHour(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{clockText(h)}</option>)}</select></label>
        {(failed || save.error || stop.error) && <p className="error" role="alert">{failed || save.error || stop.error}</p>}
        <div className="actions">
          {now && <button type="button" className="danger-text" disabled={stop.busy} onClick={stop.run}>不要再送了</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || now === undefined || (!now && !url.trim())}>{save.busy ? '正在送出第一則…' : now ? '儲存，並馬上送一則到頻道' : '馬上送一則到頻道，之後工作天自動送'}</button>
        </div>
      </form>
    </Dialog>
  )
}
