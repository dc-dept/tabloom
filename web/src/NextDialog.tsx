import { useState } from 'react'
import type { CellValue, Row, Table } from '../../shared/types.ts'
import { clock } from './api.ts'
import { useAction } from './dialogs.tsx'
import { rowTitle } from './format.ts'
import { fromOriginal, gapOf, gapText, nextDate, repeating, type Gap } from './next.ts'
import { Dialog } from './ui.tsx'

const GAPS: Gap[] = [1, 3, 6, 12, 24].map((n) => ({ n, unit: 'month' }))
const KEY = 'tabloom:next-gap'
const kept = (): Record<string, Gap> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Gap> } catch { return {} } }
const slashed = (d: CellValue | undefined) => (typeof d === 'string' ? d.replaceAll('-', '/') : '')

/** 做好了：記下哪天做的，並把日期往後排到下一次。 */
export function NextDialog({ table, rows, by, place, onClose, onSave }: {
  table: Table; rows: Row[]; /** 從哪個日期的提醒打開的。 */ by?: string; /** 記住這張表上次選的間隔。 */ place: string; onClose: () => void
  onSave: (update: { id: string; values: Record<string, CellValue>; expect: Record<string, CellValue> }[], text: string) => Promise<void>
}) {
  const plan = repeating(table, by)!
  const { next, last, period } = plan
  const own = rows.map((r) => gapOf(r, plan))
  const known = own.every((g) => g !== null)
  const [done, setDone] = useState(clock().today)
  const [picked, setPicked] = useState<Gap | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [original, setOriginal] = useState(fromOriginal(plan))
  const renew = fromOriginal(plan)
  // 接著原本的日期、又沒有地方記下哪天做的，就不必問。
  const ask = !!last || !original || rows.some((r) => !r.values[next.name])
  const spare = kept()[place] ?? { n: 12, unit: 'month' }
  const custom: Gap | null = typed === null ? null : { n: Number(typed), unit: 'month' }
  const gapFor = (i: number): Gap => custom ?? picked ?? own[i] ?? spare
  const valid = !!done && (typed === null || /^[1-9]\d{0,2}$/.test(typed))
  const update = valid ? rows.map((r, i) => ({
    id: r.id!, values: { [next.name]: nextDate(r.values[next.name], done, gapFor(i), original), ...(last && { [last.name]: done }) },
    expect: { [next.name]: r.values[next.name] ?? null },
  })) : []
  const behind = update.filter((u) => u.values[next.name]! <= clock().today).length
  const { error, busy, run } = useAction(async () => {
    const gap = custom ?? picked
    if (gap) localStorage.setItem(KEY, JSON.stringify({ ...kept(), [place]: gap }))
    const one = rows.length === 1
    await onSave(update, one ? `「${rowTitle(table.labelField, rows[0]!)}」的「${next.name}」排到 ${slashed(update[0]!.values[next.name])}` : `已排好 ${rows.length} 筆的「${next.name}」`)
  }, onClose)
  const same = (g: Gap) => typed === null && (picked ? picked.n === g.n && picked.unit === g.unit : !known && spare.n === g.n && spare.unit === g.unit)

  return (
    <Dialog title={rows.length === 1 ? `「${rowTitle(table.labelField, rows[0]!)}」${renew ? '更新好了' : '這次做好了'}` : `這 ${rows.length} 筆都${renew ? '更新' : '做'}好了`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {ask && <label>哪一天做好的<input type="date" required value={done} max="9999-12-31" onChange={(e) => setDone(e.target.value)} /></label>}
        <fieldset className="choices-list">
          <legend>{renew ? '這次延多久？' : '隔多久再做一次？'}</legend>
          <div className="ideas">
            {known && <button type="button" aria-pressed={typed === null && !picked} onClick={() => { setPicked(null); setTyped(null) }}>{new Set(own.map((g) => gapText(g!))).size > 1 ? '照每一筆自己的間隔' : `和之前一樣，${gapText(own[0]!)}`}</button>}
            {GAPS.map((g) => <button type="button" key={g.n} aria-pressed={same(g)} onClick={() => { setPicked(g); setTyped(null) }}>{gapText(g)}</button>)}
            <button type="button" aria-pressed={typed !== null} onClick={() => setTyped('')}>其他</button>
          </div>
          {typed !== null && <label>幾個月<input inputMode="numeric" className="num" autoFocus value={typed} onChange={(e) => setTyped(e.target.value.trim())} /></label>}
          {known && period && !picked && typed === null && <p className="hint">依「{period.name}」算出來的。</p>}
        </fieldset>
        {rows.some((r) => r.values[next.name] && r.values[next.name] !== done) && (
          <fieldset className="choices-list">
            <legend>從哪一天算起？</legend>
            <label className="toggle"><input type="radio" name="from" checked={!original} onChange={() => setOriginal(false)} />做好的那天</label>
            <label className="toggle"><input type="radio" name="from" checked={original} onChange={() => setOriginal(true)} />原本的「{next.name}」，日子每次都相同</label>
          </fieldset>
        )}
        {update.length > 0 && (
          <ul className="next-list" aria-label="排好的日期">
            {rows.slice(0, 6).map((r, i) => <li key={r.id}>{rows.length > 1 && <span className="ellipsis">{rowTitle(table.labelField, r)}</span>}<span>{next.name}：{r.values[next.name] && <><s>{slashed(r.values[next.name])}</s> → </>}<b>{slashed(update[i]!.values[next.name])}</b></span></li>)}
            {rows.length > 6 && <li className="hint">還有 {rows.length - 6} 筆</li>}
            {last && <li className="hint">「{last.name}」也會記成 {slashed(done)}。</li>}
          </ul>
        )}
        {behind > 0 && <p className="notice" role="status">{rows.length > 1 ? `有 ${behind} 筆` : ''}排好的日期已經過了，還是會出現在提醒裡。請看看間隔對不對。</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !valid}>{renew ? '改好日期' : '記下來，排好下一次'}</button>
        </div>
      </form>
    </Dialog>
  )
}
