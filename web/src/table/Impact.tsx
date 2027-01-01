import { useEffect, useState, type ReactNode } from 'react'
import { aboutText, HOW, isUsed, MAX_PLAN_NOTE, outsiders, planText, resetBy, type Impact, type NewPlan, type Use } from '../../../shared/table/impact.ts'
import { clock, useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Hint } from '../ui/ui.tsx'

/** 誰在用這一欄。on 是要不要找；找到以前是 null，找不到時 error 有原因。 */
export function useImpact(table: string, field: string | undefined, on: boolean) {
  const api = useApi()
  const [found, setFound] = useState<Impact | null>(null)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!on || field === undefined) return
    const abort = new AbortController()
    setError('')
    api.impact(table, field, abort.signal).then(setFound, (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table, field, on, again])
  return { impact: found, error, reload: () => setAgain((n) => n + 1) }
}

const GROUPS: [string, Use['kind'][]][] = [
  ['會一起刪除的欄位', ['field']], ['畫面', ['view', 'across', 'base']], ['報告', ['report']], ['表單', ['form']], ['自動化', ['automation']], ['數字的算法', ['measure']], ['請大家確認、修改要先經過同意', ['ask', 'gate']],
]
/** 每一種先列幾個。 */
const FEW = 5

function said(u: Use, table: string): { name: string; about: string } {
  const how = u.how.map((h) => HOW[h]).join('、')
  const name = u.kind === 'base' ? '全部資料' : u.kind === 'ask' ? '正在請大家確認' : u.kind === 'gate' ? '修改要先經過同意' : u.name
  return { name, about: [u.table !== table && `在「${u.table}」`, how, u.through && `用到「${u.through}」`, u.sends && '會定時送出', u.kind === 'ask' && '會停止', u.kind === 'measure' && '會算不出來'].filter(Boolean).join('，') }
}

function Group({ title, note, plain, children }: { title: string; note?: string; /** 不寫有幾個。 */ plain?: boolean; children: ReactNode[] }) {
  const [all, setAll] = useState(false)
  return (
    <fieldset>
      <legend>{title}{!plain && `（${children.length} 個）`}</legend>
      {note && <p className="hint">{note}</p>}
      <ul>
        {(all ? children : children.slice(0, FEW)).map((c, i) => <li key={i}>{c}</li>)}
        {!all && children.length > FEW && <li><button type="button" className="link" onClick={() => setAll(true)}>再看 {children.length - FEW} 個</button></li>}
      </ul>
    </fieldset>
  )
}

/** 列出誰在用。way 是要做什麼：刪除全部都算；換類型只算會拿掉的；改名時 tabloom 裡的會自己跟著改，只剩外面的。 */
export function UsedBy({ impact, table, way }: { impact: Impact; table: string; way: NewPlan['action'] }) {
  const uses = way === 'delete' ? impact.uses : way === 'kind' ? resetBy(impact.uses) : [], { unseen, readers } = impact
  const others = way === 'delete' ? [unseen.mine > 0 && `同事只給自己看的畫面 ${unseen.mine} 個`, unseen.other > 0 && `別的地方 ${unseen.other} 個，名稱請問管理者`].flatMap((t) => t || []) : []
  const outside = [...readers.map((r) => <><b>{r.name}</b><span className="hint">{r.kind === 'account' ? '直接連資料庫' : r.usedAt ? `上次使用 ${new Date(r.usedAt).toLocaleDateString('zh-TW')}` : '還沒用過'}</span></>),
    ...(unseen.ai ? [<><b>同事自己的 AI</b><span className="hint">{unseen.ai} 位</span></>] : [])]
  if (!uses.length && !others.length && !outside.length) return null
  return (
    <div className="attached" role="group" aria-label="誰在用這一欄">
      {GROUPS.map(([title, kinds]) => {
        const list = uses.filter((u) => kinds.includes(u.kind))
        return list.length > 0 && <Group key={title} title={title} {...(title === '自動化' && { note: way === 'delete' ? '刪除後會停下來。' : '換完請打開看看。' })}>{list.map((u) => { const { name, about } = said(u, table); return <><b>{name}</b>{about && <span className="hint">{about}</span>}</> })}</Group>
      })}
      {others.length > 0 && <Group title="你看不到的" plain>{others.map((t) => <span key={t}>{t}</span>)}</Group>}
      {outside.length > 0 && <Group title="讀得到的 AI 與其他系統" plain note="有沒有用到，要問管的人。">{outside}</Group>}
    </div>
  )
}

/** 先告訴用到的同事：哪天改、想說什麼。 */
export function TellThem({ table, field, impact, action, to, onDone, onBack }: { table: string; field: string; impact: Impact; action: NewPlan['action']; to?: string; onDone: () => void; onBack: () => void }) {
  const api = useApi()
  const [on, setOn] = useState(impact.plan?.on ?? ''), [note, setNote] = useState(impact.plan?.note ?? '')
  const { error, busy, run } = useAction(async () => { await api.planField(table, field, { action, ...(to && { to }), ...(on && { on }), ...(note.trim() && { note }) }) }, onDone)
  return (
    <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); run() }}>
      <Hint>{`通知會出現在他們的「要處理的」。訂閱這張表或最近 30 天打開過的同事會收到。自己的畫面或 AI 用到的也會。看不到這一欄的人不會收到。`}</Hint>
      <label>哪一天改（可以不填）<input type="date" min={clock().today} value={on} onChange={(e) => setOn(e.target.value)} /></label>
      <label>想說的話（可以不填）<textarea rows={2} maxLength={MAX_PLAN_NOTE} value={note} placeholder="例如：以後請看「保管單位」" onChange={(e) => setNote(e.target.value)} /></label>
      <p className="notice" aria-label="他們會看到">{planText({ action, table, field, done: false, ...(to && { to }), ...(on && { on }) })}{note.trim() && `：${note.trim()}`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onBack}>返回</button>
        <button className="primary" disabled={busy}>通知最近看過的同事（{aboutText(impact.people)}）</button>
      </div>
    </form>
  )
}

/** 之前通知過的；不改了可以收回。 */
export function Told({ table, field, impact, onWithdrawn }: { table: string; field: string; impact: Impact; onWithdrawn: () => void }) {
  const api = useApi(), { plan } = impact
  const { error, busy, run } = useAction(async () => { await api.unplanField(table, field) }, onWithdrawn)
  if (!plan) return null
  return <p className="notice" role="status"><strong>✓ 已通知同事（{aboutText(plan.people)}，{new Date(plan.at).toLocaleDateString('zh-TW')}）：</strong>{planText({ ...plan, table, field, done: false })}。<button type="button" className="link" disabled={busy} onClick={run}>不改了，收回通知</button>{error && <span className="error" role="alert"> {error}</span>}</p>
}

/** 編輯欄位時，改名或換類型會影響到誰；沒有就什麼都不顯示。 */
export function Affects({ table, impact, way, onTell }: { table: string; impact: Impact; way: 'rename' | 'kind'; onTell: () => void }) {
  const any = way === 'rename' ? outsiders(impact) > 0 : outsiders(impact) > 0 || resetBy(impact.uses).length > 0
  if (!any) return way === 'rename' && isUsed(impact) ? <Hint>用到它的畫面、報告和自動化會自己換成新的名稱。</Hint> : null
  return (
    <section className="affects" aria-label="會影響誰">
      <p><strong>{way === 'rename' ? '外面的系統還是找原本的名稱' : '這些地方換完類型後可能要重設'}</strong></p>
      <UsedBy impact={impact} table={table} way={way} />
      {impact.people > 0 && <button type="button" className="link" onClick={onTell}>先通知用到的同事</button>}
    </section>
  )
}
