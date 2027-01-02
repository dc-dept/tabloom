import { PeopleInput, useNames, usePicks } from '../account/PeopleInput.tsx'
import { useEffect, useState } from 'react'
import type { Channel, DeliveryInfo, DeliveryPlan, TeamsPreview, Tile } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { clockText, WholeChannel } from './TeamsDialog.tsx'
import { Dialog, Hint, isComposing } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
const HOURS = Array.from({ length: 14 }, (_, i) => i + 6)
const WEEK = ['一', '二', '三', '四', '五', '六', '日']
const dayText = ({ every, day }: Pick<DeliveryPlan, 'every' | 'day'>) => (every === 'week' ? `每週${WEEK[day - 1]}` : `每月 ${day} 號`)
/** 例如「每週一早上 8 點」。 */
export const planText = (plan: Pick<DeliveryPlan, 'every' | 'day' | 'hour'>) => `${dayText(plan)}${clockText(plan.hour)}`

/** 下次是哪一天，例如「1/1」。今天的時間還沒到就是今天。 */
export function nextText({ every, day, hour }: Pick<DeliveryPlan, 'every' | 'day' | 'hour'>) {
  const d = new Date()
  if (d.getHours() >= hour) d.setDate(d.getDate() + 1)
  while (every === 'week' ? d.getDay() !== day % 7 : d.getDate() !== day) d.setDate(d.getDate() + 1)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 月初送「這個月」的報告幾乎是空的，所以先幫忙選成上個月。 */
const usualSpan = (every: DeliveryPlan['every'], tiles: Tile[]): DeliveryPlan['span'] =>
  (every === 'month' && tiles.some((t) => t.during?.value === '這個月') ? '上個月' : every === 'week' && tiles.some((t) => t.during?.value === '這個星期') ? '上個星期' : null)

/** 每週或每月自動把一份報告送出去；what 是報告的編號，或每週整理。 */
export function DeliveryDialog({ what, name, owner, tiles = [], onClose, onDone }: { what: string; /** 加頻道與改頻道只有管理者能做；負責人挑已經加好的。 */ owner: boolean; name: string; tiles?: Tile[]; onClose: () => void; onDone: (text: string) => void | Promise<void> }) {
  const api = useApi(), weekly = what === 'weekly'
  const [info, setInfo] = useState<DeliveryInfo | null>(null)
  const [plan, setPlan] = useState<DeliveryPlan>({ every: 'week', day: 1, hour: 8, span: usualSpan('week', tiles), detail: false, channel: null, people: [] })
  const [preview, setPreview] = useState<TeamsPreview | null | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState('')
  const [failed, setFailed] = useState('')
  const set = (patch: Partial<DeliveryPlan>) => setPlan((p) => ({ ...p, ...patch }))
  useEffect(() => {
    api.delivery(what).then((i) => {
      setInfo(i)
      if (i.saved) { const { at: _, sent: __, error: ___, ...saved } = i.saved; setPlan(saved) }
    }, (e: Error) => setFailed(e.message))
  }, [api, what])
  const known = useNames(info?.people.map((p) => p.email) ?? [])
  const [mails, setMails] = usePicks(info?.people.flatMap((p) => (plan.people.includes(p.id) ? p.email : [])) ?? [], (list) => set({ people: info!.people.flatMap((p) => (list.includes(p.email) ? p.id : [])) }))
  const { span, detail, channel } = plan, whole = plan.whole === true
  useEffect(() => {
    if (!info) return
    let live = true
    api.previewDelivery(what, { span, detail, channel, whole }).then((p) => { if (live) { setPreview(p.preview); setFailed('') } }, (e: Error) => { if (live) setFailed(e.message) })
    return () => { live = false }
  }, [api, what, info, span, detail, channel, whole])
  const save = useAction(async () => { await api.saveDelivery(what, plan); 
    const to = [info!.channels.find((c) => c.id === channel)?.name, plan.people.length && `${plan.people.length} 位同事的信箱`].filter(Boolean).join('和')
    await onDone(`設定好了，下次 ${nextText(plan)} ${clockText(plan.hour)}送到${to}${span ? `，算的是${span}` : ''}`)
  }, onClose)
  const stop = useAction(async () => { await api.removeDelivery(what); await onDone('不會再自動送出了') }, onClose)
  const last = info?.saved
  const nowhere = channel === null && !plan.people.length

  return (
    <Dialog use="delivery" title={`定時送出「${name}」`} onClose={onClose}>
      <form className="delivery" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>只送摘要和連結。</Hint>
        {last?.error && <p className="error">上次有沒送成功的（{when.format(new Date(last.at!))}）：{last.error.split('\n').map((l) => <span key={l} className="hint">{l}</span>)}</p>}
        {last?.at && !last.error && <Hint>上次：{when.format(new Date(last.at))}，{last.sent ? `送出 ${last.sent} 份` : '沒有變化，所以沒有送'}。</Hint>}
        <div className="delivery-when">
          {!weekly && <label>多久送一次<select value={plan.every} onChange={(e) => { const every = e.target.value as DeliveryPlan['every']; set({ every, day: 1, span: usualSpan(every, tiles) }) }}><option value="week">每週</option><option value="month">每月</option></select></label>}
          <label>哪一天<select value={plan.day} onChange={(e) => set({ day: Number(e.target.value) })}>
            {plan.every === 'week' ? WEEK.map((d, i) => <option key={d} value={i + 1}>{weekly ? '每週' : '星期'}{d}</option>) : Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1} 號</option>)}
          </select></label>
          <label>幾點<select value={plan.hour} onChange={(e) => set({ hour: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{clockText(h)}</option>)}</select></label>
          {!weekly && <label>數字算哪段時間<select value={span ?? ''} onChange={(e) => set({ span: (e.target.value || null) as DeliveryPlan['span'] })}>
            <option value="">照報告原本的</option>{plan.every === 'week' ? <option value="上個星期">上個星期</option> : <option value="上個月">上個月</option>}
          </select></label>}
        </div>
        <label>送到 Teams 頻道<select value={adding ? 'new' : channel ?? ''} disabled={!info} onChange={(e) => { setAdding(e.target.value === 'new'); set({ channel: e.target.value === 'new' ? null : e.target.value || null }) }}>
          <option value="">不送到 Teams</option>
          {info?.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {owner && <option value="new">＋ 加一個頻道…</option>}
        </select></label>
        {!owner && info?.channels.length === 0 && <Hint>還沒有頻道可以挑，請管理者先加一個。</Hint>}
        {adding && info && <NewChannel onAdded={(c) => { setInfo({ ...info, channels: [...info.channels, c] }); setAdding(false); setAdded(c.id); set({ channel: c.id }) }} />}
        {channel !== null && channel === added && <Hint className="notice" role="status">已經送了一則過去，請到 Teams 看看有沒有收到。</Hint>}
        {channel !== null && <Hint>頻道裡的每個人都看得到，沒有 tabloom 帳號的人也一樣。{preview?.everyone && !whole ? '裡面只有全公司看得到的內容。' : '內容用你的權限產生。'}
          {' '}{owner && <ManageChannel key={channel} channel={info!.channels.find((c) => c.id === channel) ?? { id: channel, name: '' }} onRenamed={(name) => setInfo({ ...info!, channels: info!.channels.map((c) => (c.id === channel ? { ...c, name } : c)) })} onGone={() => { setInfo({ ...info!, channels: info!.channels.filter((c) => c.id !== channel) }); set({ channel: null }) }} />}</Hint>}
        {channel !== null && owner && info?.everyone && <WholeChannel checked={whole} onChange={(on) => set({ whole: on })} />}
        {info?.mail ? (
          <div className="delivery-people">
            <PeopleInput label="寄 email 給" from={known} value={mails} onChange={setMails} />
            <Hint>各自只收到看得到的資料。{weekly && '只列出能修改資料的人。'}</Hint>
          </div>
        ) : info && <Hint>想用 email 寄給同事，要先請架設 tabloom 的人設定郵件伺服器。</Hint>}
        <label className="toggle"><input type="checkbox" checked={detail} onChange={(e) => set({ detail: e.target.checked })} />也列出是哪幾筆的名稱（每項最多 5 筆）</label>
        {preview !== undefined && (
          <div className="teams-preview" aria-label="會送出的內容">
            <p className="hint">會送出的內容</p>
            {preview ? <><strong>{preview.title}</strong><ul>{preview.lines.map((l, i) => <li key={i}>{l}</li>)}</ul></> : <p>{weekly ? '上週沒有變化。沒有變化的那一週不會送。' : '這份報告還是空的。'}</p>}
          </div>
        )}
        {(failed || save.error || stop.error) && <p className="error" role="alert">{failed || save.error || stop.error}</p>}
        <div className="actions">
          {info && nowhere && <span className="hint why-not">{adding ? '先接好頻道' : '先選送到哪裡'}</span>}
          {last && <button type="button" className="danger-text" disabled={stop.busy} onClick={stop.run}>不要再送了</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !info || nowhere}>{save.busy ? '正在確認送得到…' : `${planText(plan)}自動送`}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 網址只要貼一次，之後別的報告也能挑這個頻道。 */
function NewChannel({ onAdded }: { onAdded: (c: Channel) => void }) {
  const api = useApi()
  const [name, setName] = useState(''), [url, setUrl] = useState('')
  const add = useAction(async () => { onAdded(await api.addChannel(name.trim(), url.trim())) }, () => {})
  return (
    <div className="delivery-channel">
      <ol className="steps-list">
        <li>在 Teams 找到要通知的頻道，按旁邊的「⋯」，選「工作流程」（Workflows）。</li>
        <li>選「將 Webhook 警示傳送到頻道」（Send webhook alerts to a channel），照畫面儲存。</li>
        <li>複製最後出現的網址，貼到下面。</li>
      </ol>
      <label>Teams 給的網址<input type="url" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" autoComplete="off" /></label>
      <label>這是哪個頻道<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="例如 專案進度" /></label>
      {add.error && <p className="error" role="alert">{add.error}</p>}
      <Hint>頻道會先出現一行「這個頻道接上 tabloom 了」，還不會送出報告。</Hint>
      <button type="button" disabled={add.busy || !name.trim() || !url.trim()} onClick={() => add.run()}>{add.busy ? '正在送…' : '先送一則過去，確定收得到'}</button>
    </div>
  )
}

function ManageChannel({ channel: { id, name: was }, onRenamed, onGone }: { channel: Channel; onRenamed: (name: string) => void; onGone: () => void }) {
  const api = useApi()
  const [name, setName] = useState<string | null>(null)
  const forget = useAction(async () => { await api.removeChannel(id); onGone() }, () => {})
  const rename = useAction(async () => { await api.renameChannel(id, name!.trim()); onRenamed(name!.trim()) }, () => setName(null))
  const error = forget.error || rename.error
  return (
    <span className="manage-channel">
      {name === null ? <><button type="button" className="link" onClick={() => setName(was)}>頻道改名</button>{' '}
        <button type="button" className="link" disabled={forget.busy} onClick={() => forget.run()}>從清單移除這個頻道</button></>
        : <><input aria-label="頻道的名稱" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); if (name.trim()) rename.run() } }} />
          <button type="button" disabled={rename.busy || !name.trim()} onClick={() => rename.run()}>儲存名稱</button><button type="button" className="link" onClick={() => setName(null)}>取消</button></>}
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  )
}
