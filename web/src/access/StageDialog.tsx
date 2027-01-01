import { useEffect, useState } from 'react'
import type { StaleDraft, Table, TableStage } from '../../../shared/types.ts'
import { CHANGED, useApi, type DatabaseApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { GradePicks, useGrades } from './Grades.tsx'

/** 兩種狀態各是做什麼用的；建立時、狀態視窗與說明都用同一句。 */
export const STAGES = {
  draft: { name: '草稿', what: '只有你和管理者看得到' },
  live: { name: '正式', what: '大家照自己的權限看' },
} as const

/** 放了一陣子、該由我決定的草稿。 */
export function useStaleDrafts(api: DatabaseApi | null, tables: Table[] | undefined) {
  const [stale, setStale] = useState<StaleDraft[]>([])
  const any = !!tables?.some((t) => t.draft && t.can.alter)
  useEffect(() => {
    if (!api || !any) return setStale([])
    let live = true
    const load = () => { api.staleDrafts().then((d) => { if (live) setStale(d) }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api, tables, any])
  return stale
}

/** 表名旁邊唯一的狀態：不管是哪一種，都只佔這一格。能調整這張表的人按下去可以改。 */
export function StateTag({ table, crowded, onOpen }: { table: Table; /** 旁邊還有好幾個畫面的名稱：正式的不寫，草稿一定要寫；選單裡都還能改。 */ crowded: boolean; onOpen: () => void }) {
  const { draft } = table, state = draft ? 'draft' : 'live'
  // 用的人預設看到的就是正式的，不必每張表都寫一次。
  if (!draft && (crowded || !table.can.alter)) return null
  if (draft?.of) return <span className="stage-tag" data-stage={state} title={`跟著「${draft.of}」，它變成正式就一起開放`}>{STAGES[state].name}</span>
  if (!table.can.alter) return <span className="stage-tag" data-stage={state} title={`還在準備，內容可能會改；${draft?.by ?? '負責的人'}邀請你先看`}>{STAGES[state].name}</span>
  return <button type="button" className="stage-tag" data-stage={state} data-guide="stage" aria-label={`這張表現在是${STAGES[state].name}`} title={`${STAGES[state].what}。按一下可以改`} onClick={onOpen}>{STAGES[state].name}</button>
}

/** 兩種狀態並排，看得出現在在哪一邊、另一邊有什麼不同。 */
function Both({ now }: { now: keyof typeof STAGES }) {
  return (
    <ul className="stages">
      {(['draft', 'live'] as const).map((s) => (
        <li key={s} aria-current={s === now || undefined}><b>{STAGES[s].name}</b>{s === now && <small>現在</small>}<span>{STAGES[s].what}</span></li>
      ))}
    </ul>
  )
}

const listed = (names: string[], most = 4) => names.slice(0, most).join('、') + (names.length > most ? `等 ${names.length} 個` : '')
const quoted = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 這張表現在是草稿還是正式，以及換到另一邊。 */
export function StageDialog({ table, stale, onHand, onDelete, onClose, onDone }: { table: Table; /** 放了一陣子，要他決定。 */ stale?: StaleDraft; /** 只有管理者能交給別人。 */ onHand: (() => void) | null; onDelete: () => void; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const [stage, setStage] = useState<TableStage | null>(null), [lost, setLost] = useState('')
  const [guests, setGuests] = useState<string[]>([]), [alone, setAlone] = useState<string[]>([])
  const [back, setBack] = useState(false), [agreed, setAgreed] = useState(false)
  useEffect(() => {
    let current = true
    api.stage(table.name).then((s) => { if (current) { setStage(s); setGuests(s.draft?.guests ?? []) } }, (e: Error) => { if (current) setLost(e.message) })
    return () => { current = false }
  }, [api, table.name])

  const invite = useAction(async () => {
    await api.setStage(table.name, { draft: true, guests })
    await onDone(guests.length ? '名單存好了，還是草稿' : '名單存好了，只有你看得到')
  }, onClose)
  const grades = useGrades(table.name)
  const publish = useAction(async () => {
    const also = stage!.linked.filter((n) => !alone.includes(n))
    // 先收起來再開放，別人不會先看到。
    if (table.draft) await grades.save()
    await api.setStage(table.name, { draft: false, also })
    await onDone(`「${table.name}」${also.length ? `和${quoted(also)}` : ''}是正式的了，大家照各自的權限使用`)
  }, onClose)
  const withdraw = useAction(async () => {
    await api.setStage(table.name, { draft: true, guests, agreed: true })
    await onDone(`「${table.name}」改回草稿了，資料都還在`)
  }, onClose)
  const wait = useAction(async () => { await api.waitDraft(table.name); await onDone('好，兩個星期後再問你') }, onClose)
  const keep = useAction(async () => { await api.waitDraft(table.name, true); await onDone('好，這張留給你自己用，不再問') }, onClose)
  const busy = keep.busy || wait.busy || invite.busy || publish.busy || withdraw.busy, error = lost || keep.error || wait.error || invite.error || publish.error || withdraw.error

  const now = table.draft ? 'draft' as const : 'live' as const
  const title = `「${table.name}」現在是${STAGES[now].name}`
  if (!stage) return <Dialog use="stage" title={title} onClose={onClose}><Both now={now} />{error ? <p className="error" role="alert">{error}</p> : <p className="hint">正在讀取誰看得到…</p>}</Dialog>

  const { people, linked, outside } = stage
  /** 名稱只有管理者看得到，其他人只知道有幾個。 */
  const apps = !stage.apps.count ? '' : stage.apps.names.length ? `給其他程式用的${quoted(stage.apps.names)}` : `${stage.apps.count} 個其他程式`
  const changed = guests.length !== (stage.draft?.guests.length ?? 0) || guests.some((g) => !stage.draft?.guests.includes(g))
  const picker = (
    <fieldset className="audience">
      <legend>{stage.draft ? '邀請誰先看' : '改回草稿後，還要給誰看'}</legend>
      <div className="people">
        {people.map((p) => (
          <label className="toggle" key={p.user}>
            <input type="checkbox" disabled={p.will === 'none'} checked={guests.includes(p.user)} onChange={(e) => setGuests(e.target.checked ? [...guests, p.user] : guests.filter((g) => g !== p.user))} />
            <span className="ellipsis">{p.name}{p.group && '（整個群組）'}</span>{p.will === 'none' && <span className="hint">權限設定成看不到</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )

  if (stage.draft) {
    const will = people.filter((p) => p.will !== 'none').map((p) => p.name)
    return (
      <Dialog use="stage" title={title} onClose={onClose}>
        {stale && (
          <div className="notice stale" role="status">
            <strong>放了 {stale.days} 天，大家都還看不到。</strong>{!stale.mine && <span>由 {stale.who} 負責</span>}
            <div>
              <button type="button" disabled={busy} onClick={() => wait.run()}>還在準備，兩週後再問</button>
              {stale.mine && <button type="button" disabled={busy} onClick={() => keep.run()}>只給我自己用，不用再問</button>}
              {onHand && <button type="button" onClick={onHand}>交給別人負責</button>}
              <button type="button" className="danger-text" onClick={onDelete}>不要了，刪除</button>
            </div>
          </div>
        )}
        <Both now="draft" />
        <p className="hint">換過去時資料不會搬動。<br />只是想試功能的話，請用「測試區」，那裡每天重來。</p>
        {people.length > 0 && picker}
        {linked.length > 0 && (
          <fieldset className="audience">
            <legend>和它相連的草稿，一起變成正式</legend>
            {linked.map((n) => <label className="toggle" key={n}><input type="checkbox" checked={!alone.includes(n)} onChange={(e) => setAlone(e.target.checked ? alone.filter((x) => x !== n) : [...alone, n])} />{n}</label>)}
            {alone.length > 0 && <Hint>留在草稿的，大家在這張表看不到連過去的內容。</Hint>}
          </fieldset>
        )}
        <GradePicks grades={grades} />
        <p>變成正式後，{will.length ? `${will.length} 位同事就看得到：${listed(will)}` : '同事就看得到。現在還沒有邀請別人，之後加入的一來就看得到'}{apps && `，${apps}也讀得到`}。</p>
        {outside.length > 0 && <Hint>{listed(outside)} 用自己的資料庫帳號，現在直接連資料庫就讀得到。要擋住的話，請資料庫管理者處理。</Hint>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          {changed && <button type="button" disabled={busy} onClick={() => invite.run()}>先存名單，還是草稿</button>}
          <button type="button" className="primary" disabled={busy} onClick={() => publish.run()}>變成正式</button>
        </div>
      </Dialog>
    )
  }

  const losing = people.filter((p) => p.sees && !guests.includes(p.user)).map((p) => p.name)
  const hurts = losing.length + stage.apps.count + stage.stops.length + stage.from.length > 0
  return (
    <Dialog use="stage" title={title} onClose={onClose}>
      <Both now="live" />
      {!back ? <Hint>要大改、又不想讓大家看到一半時，可以先改回草稿。資料都留著，改好再變成正式。</Hint> : (
        <>
          {people.some((p) => p.sees) && picker}
          {hurts && (
            <div className="notice warn" role="status">
              <strong>改回草稿後：</strong>
              <ul>
                {losing.length > 0 && <li>{listed(losing)} 會看不到這張表{stage.busy > 0 && `；最近 30 天有 ${stage.busy} 位同事改過`}</li>}
                {stage.from.length > 0 && <li>大家在{quoted(stage.from)}看不到連過來的內容</li>}
                {stage.stops.length > 0 && <li>{stage.stops.join('、')}會先停下來</li>}
                {apps && <li>{apps}會讀不到</li>}
              </ul>
              變成正式時，這些都會照原本的恢復。
            </div>
          )}
          {outside.length > 0 && <Hint>{listed(outside)} 用自己的資料庫帳號，直接連資料庫還是讀得到。</Hint>}
          {hurts && <label className="toggle"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />我知道會影響這些，仍然要改</label>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>{back ? '取消' : '關閉'}</button>
        {back ? <button type="button" className="danger" disabled={busy || (hurts && !agreed)} onClick={() => withdraw.run()}>改回草稿</button>
          : <button type="button" onClick={() => setBack(true)}>改回草稿…</button>}
      </div>
    </Dialog>
  )
}
