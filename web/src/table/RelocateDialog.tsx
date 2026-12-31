import { useState } from 'react'
import { alongWith, linkedIn, type RelocateDone, type Relocated } from '../../../shared/table/relocate.ts'
import { SIGN_LENGTH } from '../../../shared/row/sign.ts'
import { canKeep, isBorrowed, type Database, type Table } from '../../../shared/types.ts'
import { databaseApi, useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint, Tallies } from '../ui/ui.tsx'

const some = (list: string[], most = 3) => list.slice(0, most).map((v) => `「${v}」`).join('、') + (list.length > most ? `等 ${list.length} 個` : '')
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** 把這張表（或選的幾筆）搬到另一個資料庫：選表、核對、搬過去。核對時什麼都不會動。 */
export function RelocateDialog({ db, table, tables, only, elsewhere, onClose, onDone, onOpen }: { db: string; table: Table; tables: Table[]; /** 只搬這幾筆。 */ only?: string[]; /** 可以搬去的資料庫。 */ elsewhere: Database[]; onClose: () => void; /** 原本的表多了告示，或拿掉了。 */ onDone: () => Promise<void>; onOpen: (db: string, table: string) => void }) {
  const api = useApi()
  const [to, setTo] = useState(elsewhere.length === 1 ? elsewhere[0]!.id : '')
  const [more, setMore] = useState<string[]>([])
  const [fresh, setFresh] = useState<string[]>([])
  const [samples, setSamples] = useState(false)
  const [sign, setSign] = useState<string | null>(null)
  const [checked, setChecked] = useState<RelocateDone | null>(null)
  const [done, setDone] = useState<RelocateDone | null>(null)

  const target = elsewhere.find((d) => d.id === to), chosen = [table.name, ...more], moving = alongWith(tables, chosen)
  const details = new Set(tables.flatMap((t) => t.fields.flatMap((f) => f.cell?.table ?? [])))
  const must = moving.filter((n) => !chosen.includes(n) && !details.has(n)), may = only ? [] : linkedIn(tables, moving).filter((n) => !details.has(n))
  const usedBy = (n: string) => tables.find((t) => moving.includes(t.name) && t.name !== n && t.fields.some((f) => !isBorrowed(f) && f.linkTable === n))?.name

  const send = (check: boolean, options: { fresh: string[]; samples: boolean }) => databaseApi(to).relocate({
    from: db, tables: [...new Set([...chosen, ...options.fresh])].map((name) => ({ name, ...(name === table.name && only && { only }), ...(options.fresh.includes(name) && { fresh: true as const }) })),
    ...(options.samples && { samples: true }), ...(!check && sign?.trim() && { sign: sign.trim() }), ...(!check && { seal: checked!.seal }), timeZone: zone(), check,
  })
  const look = useAction(async (options: { fresh: string[]; samples: boolean }) => {
    const seen = await send(true, options)
    setFresh(options.fresh); setSamples(options.samples); setChecked(seen)
    if (!checked && !only && canKeep(table) && !table.sign) setSign(`已搬到「${target!.name}」，請到那邊填`)
  }, () => {})
  const move = useAction(async () => {
    try { setDone(await send(false, { fresh, samples })) } catch (e) {
      // 內容可能剛被別人改過：換成最新的核對結果，再說為什麼沒有搬。
      await send(true, { fresh, samples }).then(setChecked, () => {})
      throw e
    }
    await onDone()
  }, () => {})
  const undo = useAction(async () => {
    const there = databaseApi(to), { tables: moved, signed } = done!
    const made = moved.filter((t) => t.how === 'new' && !t.part)
    if (made.length) await there.undoBooks(made.map((t) => ({ name: t.name, rows: t.rows })))
    // 連過去的先拿掉，被連的才刪得掉。
    const left: string[] = []
    for (const t of moved.toReversed()) if (t.how === 'add' && t.batch) { const back = await there.revertImport(t.name, t.batch); if (back.removed < t.rows) left.push(`「${t.name}」${(t.rows - back.removed).toLocaleString()} 筆`) }
    for (const name of signed) await api.removeSign(name)
    await onDone()
    setDone({ ...done!, tables: [], signed: [] })
    if (left.length) throw new Error(`${left.join('、')}已經有人改過或用到，所以留著。其他的都退回了。`)
  }, onClose)

  const shown = (list: RelocateDone) => list.tables.filter((t) => !t.part)
  const line = (t: Relocated) => [
    t.rows > 0 && `搬 ${t.rows.toLocaleString()} 筆`, t.same > 0 && `${t.same.toLocaleString()} 筆那邊已經有`, t.differ.count > 0 && `${t.differ.count.toLocaleString()} 筆內容不同`, t.samples > 0 && `${t.samples.toLocaleString()} 筆範例不搬`,
  ].filter(Boolean).join('，') || '沒有資料，只搬欄位'

  if (done) {
    if (!done.tables.length) return <Dialog title="退回了" onClose={onClose}><p className="error" role="alert">{undo.error}</p><div className="actions"><button type="button" className="primary" onClick={onClose}>知道了</button></div></Dialog>
    const list = shown(done), main = list.find((t) => t.from === table.name)!, drafts = list.some((t) => t.how === 'new')
    return (
      <Dialog title="搬好了，筆數都對" onClose={onClose}>
        <Tallies list={[[list.length, '張表', 'main'], [list.reduce((n, t) => n + t.rows, 0), '筆', 'main']]} />
        <ul className="relocate-list">{list.map((t) => <li key={t.from}><b className="ellipsis">{t.name}</b><small>{t.rows.toLocaleString()} 筆，逐格核對過</small></li>)}</ul>
        <p>原本那份還在{done.signed.length > 0 && '，已經貼上告示'}。</p>
        {drafts && <Hint>新的表先是草稿，看過再變成正式。</Hint>}
        {undo.error && <p className="error" role="alert">{undo.error}</p>}
        <div className="actions">
          <button type="button" className="danger quiet" disabled={undo.busy} onClick={() => undo.run()}>{undo.busy ? '退回中…' : '全部退回'}</button>
          <button type="button" className="primary" disabled={undo.busy} onClick={() => onOpen(to, main.name)}>打開搬好的表</button>
        </div>
      </Dialog>
    )
  }

  const busy = look.busy || move.busy, error = move.error || look.error, title = only ? `搬 ${only.length.toLocaleString()} 筆到另一個資料庫` : '搬到另一個資料庫'
  if (checked) {
    const list = shown(checked), count = list.reduce((n, t) => n + t.rows, 0), again = (o: Partial<{ fresh: string[]; samples: boolean }>) => look.run({ fresh, samples, ...o })
    const notes = [
      checked.outsiders.length > 0 && `${checked.outsiders.slice(0, 3).join('、')}${checked.outsiders.length > 3 ? `等 ${checked.outsiders.length} 人` : ''}還不能使用「${target!.name}」。名字會留著，要他看得到請管理者邀請。`,
      ...list.flatMap((t) => [
        t.why && !fresh.includes(t.from) && `「${t.from}」會另外建成「${t.name}」：${t.why}。`,
        t.differ.count > 0 && `「${t.name}」的${some(t.differ.names)}${t.differ.count > t.differ.names.length ? `等 ${t.differ.count.toLocaleString()} 筆` : ''}和那邊的不一樣，照那邊的，不會蓋掉。`,
        ...t.unlinked.map((u) => `「${t.name}」有 ${u.count.toLocaleString()} 筆的「${u.field}」連到沒有搬的資料，會變空白。`),
        t.dropped.length > 0 && `「${t.name}」的${some(t.dropped)}用到沒有一起搬的表，不會帶過去。`,
      ]),
    ].filter((n): n is string => !!n)
    return (
      <Dialog use="relocate" title={title} onClose={onClose}>
        <form className="relocate" onSubmit={(e) => { e.preventDefault(); move.run() }}>
          <p>核對好了，還沒有搬。要搬到「{target!.name}」：</p>
          <ul className="relocate-list">{list.map((t) => <li key={t.from}>
            <b className="ellipsis">{t.name}</b><span>{t.how === 'new' ? '建新的' : '加進已有的'}</span><small>{line(t)}</small>
            {(t.how === 'add' || fresh.includes(t.from)) && <button type="button" className="link" disabled={busy} onClick={() => again({ fresh: t.how === 'add' ? [...fresh, t.from] : fresh.filter((n) => n !== t.from) })}>{t.how === 'add' ? '改成另外建一張' : '改回加進已有的'}</button>}
          </li>)}</ul>
          {notes.length > 0 && <div className="notice warn" role="status"><strong>搬之前要知道</strong><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
          {(samples || list.some((t) => t.samples > 0)) && <label className="toggle"><input type="checkbox" checked={samples} disabled={busy} onChange={(e) => again({ samples: e.target.checked })} />範例也一起搬</label>}
          {!only && canKeep(table) && !table.sign && <>
            <label className="toggle"><input type="checkbox" checked={sign !== null} disabled={busy} onChange={(e) => setSign(e.target.checked ? `已搬到「${target!.name}」，請到那邊填` : null)} />在原本的表貼告示</label>
            {sign !== null && <input aria-label="告示的內容" value={sign} maxLength={SIGN_LENGTH} disabled={busy} onChange={(e) => setSign(e.target.value)} />}
          </>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions stay">
            <button type="button" disabled={busy} onClick={() => { setChecked(null); setFresh([]); setSamples(false); setSign(null) }}>上一步</button>
            <button className="primary" disabled={busy || !count && !list.some((t) => t.how === 'new')}>{move.busy ? '搬過去…' : look.busy ? '核對中…' : count ? `開始搬 ${count.toLocaleString()} 筆` : list.some((t) => t.how === 'new') ? '開始搬' : '那邊都已經有了'}</button>
          </div>
        </form>
      </Dialog>
    )
  }

  return (
    <Dialog use="relocate" title={title} onClose={onClose}>
      <form className="relocate" onSubmit={(e) => { e.preventDefault(); look.run({ fresh: [], samples: false }) }}>
        <label>搬到哪裡<select value={to} required disabled={busy} onChange={(e) => setTo(e.target.value)}>
          <option value="" disabled>選一個資料庫</option>
          {elsewhere.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <fieldset className="relocate-tables" disabled={busy}>
          <legend>要搬的表</legend>
          <label className="toggle"><input type="checkbox" checked disabled />{table.name}{only && <small>只搬選的 {only.length.toLocaleString()} 筆</small>}</label>
          {must.map((n) => <label className="toggle" key={n}><input type="checkbox" checked disabled />{n}<small>{usedBy(n) ? `「${usedBy(n)}」會用到${only ? '的那幾筆' : ''}` : '一起搬'}</small></label>)}
          {[...more, ...may].map((n) => <label className="toggle" key={n}><input type="checkbox" checked={more.includes(n)} onChange={(e) => setMore(e.target.checked ? [...more, n] : more.filter((x) => x !== n))} />{n}<small>連到這裡，可以一起搬</small></label>)}
        </fieldset>
        <Hint>原本那份會留著，不會不見。誰看得到、留言、修改紀錄和自動通知不會跟著過去。</Hint>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !to}>{busy ? '核對中…' : '先核對'}</button>
        </div>
      </form>
    </Dialog>
  )
}
