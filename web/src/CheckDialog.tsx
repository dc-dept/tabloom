import { useEffect, useState } from 'react'
import { CHECK_EVERY, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useSide } from './phone.ts'
import { useAction } from './dialogs.tsx'
import { Dialog, Hint } from './ui.tsx'

const day = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium' })
/** 同一年的不寫年，標題那一排才放得下。 */
const when = (at: string) => { const d = new Date(at); return d.getFullYear() === new Date().getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : day.format(d) }
const short = (email: string) => email.split('@')[0]!

/** 上次確認到現在有沒有超過約定的時間；還沒確認過也算。 */
export const isStale = ({ check }: Table) => !!check && (check.at === null || Date.parse(check.at) + check.every * 86_400_000 <= Date.now())

/** 來查的人看這一行，就知道內容還能不能信。 */
export function CheckedOn({ table }: { table: Table }) {
  const { check } = table
  if (!check) return null
  const stale = isStale(table)
  return (
    <span className="checked-on" data-stale={stale} title={`${CHECK_EVERY[check.every]}確認一次，由 ${check.who} 負責`}>
      {!check.at || (stale && !check.by) ? `還沒確認過內容，由 ${short(check.who)} 負責`
        : !check.by ? `${CHECK_EVERY[check.every]}確認一次內容`
        : stale ? `上次確認是 ${when(check.at)}，${short(check.by)}，可能不是最新的` : `✓ ${when(check.at)} ${short(check.by)} 確認過`}
    </span>
  )
}

/** 約定多久確認一次、由誰負責。 */
export function CheckDialog({ table, me, onClose, onDone }: { table: Table; me: string; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const { check } = table, side = useSide()
  const [every, setEvery] = useState(check?.every ?? 90)
  const [who, setWho] = useState(check?.who ?? me)
  const [people, setPeople] = useState<string[]>([])
  useEffect(() => { api.checkers(table.name).then(setPeople, () => {}) }, [api, table.name])
  const save = useAction(async () => {
    await api.saveCheck(table.name, { every, who })
    await onDone(who === me ? `設定好了。${day.format(new Date((check?.at ? Date.parse(check.at) : Date.now()) + every * 86_400_000))}${side}會出現「提醒」，請你再看一次` : `設定好了，會請 ${short(who)} 確認`)
  }, onClose)
  const stop = useAction(async () => { await api.removeCheck(table.name); await onDone('不再定期確認了') }, onClose)
  return (
    <Dialog use="check" title={`定期確認「${table.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>到期時請負責的人看一遍，沒問題就按一下。來查的人會看到哪一天確認過，不用再問「這是最新的嗎？」</Hint>
        <label>多久確認一次<select value={every} onChange={(e) => setEvery(Number(e.target.value))}>{Object.entries(CHECK_EVERY).map(([days, text]) => <option key={days} value={days}>{text}</option>)}</select></label>
        <label>誰負責<select value={who} onChange={(e) => setWho(e.target.value)}>{[...new Set([me, who, ...people])].map((p) => <option key={p} value={p}>{p === me ? `我（${short(p)}）` : p}</option>)}</select></label>
        {!check && who === me && <Hint>按下後，今天就算確認過一次。</Hint>}
        {(save.error || stop.error) && <p className="error" role="alert">{save.error || stop.error}</p>}
        <div className="actions">
          {check && <button type="button" className="danger-text" disabled={stop.busy} onClick={stop.run}>不要再確認了</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy}>{check ? '儲存' : '開始定期確認'}</button>
        </div>
      </form>
    </Dialog>
  )
}
