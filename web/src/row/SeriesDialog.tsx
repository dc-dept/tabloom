import { useEffect, useState } from 'react'
import { dateText } from '../../../shared/row/look.ts'
import type { Field, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { gapText } from './next.ts'
import { after, seriesOf, type Every, type Series } from './series.ts'
import { usePhone } from '../ui/phone.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const WEEK = '日一二三四五六'
const CHOICES: Every[] = [{ n: 1, unit: 'day' }, 'weekday', { n: 7, unit: 'day' }, { n: 14, unit: 'day' }, { n: 1, unit: 'month' }, { n: 3, unit: 'month' }]
const everyText = (e: Every) => (e === 'weekday' ? '每個工作天' : e.unit === 'day' && e.n === 1 ? '每天' : e.unit === 'day' && e.n === 7 ? '每週' : `每 ${gapText(e)}${e.day ? `（${e.day === 31 ? '最後一天' : `${e.day} 日`}）` : ''}`)

/** 照原本的間隔和順序，再往下排幾次。 */
export function SeriesDialog({ table, onClose, onSave }: { table: Table; onClose: () => void; onSave: (fields: string[], rows: string[][]) => Promise<void> }) {
  const api = useApi()
  const [found, setFound] = useState<Series | null>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    const date = table.fields.find((f) => f.kind === 'date' && !f.readonly)
    if (!date) return setFound(null)
    api.query(table.name, { match: 'all', filters: [], sorts: [{ field: date.name, desc: true }], search: '', offset: 0, limit: 500 })
      .then((p) => setFound(seriesOf(table, p.rows.toReversed())), (e: Error) => setFailed(e.message))
  }, [api, table])
  return (
    <Dialog title="照順序接著往下排" onClose={onClose}>
      {failed ? <p className="error" role="alert">{failed}</p> : found === undefined ? <p className="hint">讀取中…</p>
        : found ? <Plan series={found} onClose={onClose} onSave={onSave} />
          : <><p>看不出這張表的順序。要有固定間隔的日期（例如每週一次），而且最近兩輪都照同樣的順序，才能接著排。</p><Hint>其他情況可以勾選做過的那幾筆，按「複製成新的」。</Hint><div className="actions"><button onClick={onClose}>知道了</button></div></>}
    </Dialog>
  )
}

function Plan({ series, onClose, onSave }: { series: Series; onClose: () => void; onSave: (fields: string[], rows: string[][]) => Promise<void> }) {
  const { date, last, each, turns, blank } = series
  // 每一欄都要看得到：手機和欄位很多時，一次排成一塊，不必往右捲。
  const stack = usePhone() || turns.length > 4
  const [every, setEvery] = useState(series.every)
  const [times, setTimes] = useState('12')
  // 對調過或另外改人的那幾筆：第幾筆、哪一欄。
  const [changed, setChanged] = useState<Record<string, string>>({})
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const turning = turns.filter((t) => t.order.length > 1)
  const n = /^\d{1,3}$/.test(times) ? Math.min(Number(times), Math.floor(500 / each)) : 0
  const usual = (t: Series['turns'][number], i: number) => { const order = t.order.filter((v) => !out.has(`${t.field.name}\n${v}`)); return order[i % order.length]! }
  const at = (t: Series['turns'][number], i: number) => changed[`${t.field.name}\n${i}`] ?? usual(t, i)
  const made = Array.from({ length: n * each }, (_, i) => ({ day: after(last, every, Math.floor(i / each) + 1), values: turns.map((t) => at(t, i)) }))
  const choices = CHOICES.some((c) => JSON.stringify(c) === JSON.stringify(series.every)) ? CHOICES : [series.every, ...CHOICES]
  const { error, busy, run } = useAction(() => onSave([date.name, ...turns.map((t) => t.field.name)], made.map((m) => [m.day, ...m.values])), onClose)
  const swap = (t: Series['turns'][number], i: number) => setChanged({ ...changed, [`${t.field.name}\n${i}`]: at(t, i + each), [`${t.field.name}\n${i + each}`]: at(t, i) })
  const show = (f: Field, d: string) => dateText(d, f.look?.style === 'weekday' ? {} : f.look)
  return (
    <form onSubmit={(e) => { e.preventDefault(); run() }}>
      <Hint>目前排到 {show(date, last)}（{WEEK[new Date(`${last}T00:00:00Z`).getUTCDay()]}）。原本的不會變。</Hint>
      <div className="adjust every" role="group" aria-label="怎麼排">
        <select aria-label="多久一次" value={JSON.stringify(every)} onChange={(e) => setEvery(JSON.parse(e.target.value))}>{choices.map((c) => <option key={JSON.stringify(c)} value={JSON.stringify(c)}>{everyText(c)}</option>)}</select>
        <span>再排</span>
        <input className="num" inputMode="numeric" aria-label="再排幾次" autoFocus value={times} onChange={(e) => setTimes(e.target.value)} />
        <span>次{made.length > 0 && `，到 ${show(date, made.at(-1)!.day)}`}</span>
      </div>
      {turning.map((t) => (
        <fieldset key={t.field.name} className="rotation"><legend>「{t.field.name}」照這個順序輪；不排的人請取消勾選</legend>
          {[...new Set(t.order)].map((v) => {
            const id = `${t.field.name}\n${v}`, left = new Set(t.order.filter((x) => !out.has(`${t.field.name}\n${x}`)))
            return <label key={v} className="toggle"><input type="checkbox" checked={!out.has(id)} disabled={left.size === 1 && left.has(v)} onChange={() => { const next = new Set(out); if (!next.delete(id)) next.add(id); setOut(next); setChanged({}) }} />{v}</label>
          })}
        </fieldset>
      ))}
      <div className="paste-table series" data-stack={stack || undefined}>
        <table>
          <thead><tr><th>{date.name}</th>{turns.map((t) => <th key={t.field.name}>{t.field.name}</th>)}</tr></thead>
          <tbody>
            {made.map((m, i) => (
              <tr key={i}><td>{show(date, m.day)}（{WEEK[new Date(`${m.day}T00:00:00Z`).getUTCDay()]}）</td>
                {turns.map((t) => (
                  <td key={t.field.name} data-name={t.field.name} data-new={changed[`${t.field.name}\n${i}`] !== undefined || undefined}>
                    {t.order.length > 1 ? (
                      <span className="turn">
                        <select aria-label={`${show(date, m.day)} 的${t.field.name}`} value={at(t, i)} onChange={(e) => setChanged({ ...changed, [`${t.field.name}\n${i}`]: e.target.value })}>{[...new Set(t.order)].map((v) => <option key={v}>{v}</option>)}</select>
                        {i + each < made.length && at(t, i) !== at(t, i + each) && <button type="button" className="link" aria-label={`${show(date, m.day)} 和下一次對調`} onClick={() => swap(t, i)}>⇅ {stack ? '和下次對調' : '和下一次對調'}</button>}
                      </span>
                    ) : at(t, i)}
                  </td>
                ))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {blank.length > 0 && <Hint>{blank.map((f) => `「${f.name}」`).join('、')}先留白。</Hint>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>取消</button>
        <button className="primary" disabled={busy || !made.length}>新增 {made.length} 筆</button>
      </div>
    </form>
  )
}
