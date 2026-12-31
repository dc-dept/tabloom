import { Fragment, useEffect, useState } from 'react'
import type { Field, PastQuery, PastRow, PastTable, Row, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { display } from '../ui/format.ts'
import { linkTo } from '../ui/place.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const day = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' })
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const ago = (days: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days) }
/** 看的是那一天結束時的內容。 */
const endOf = (date: string) => { const [y, m, d] = date.split('-').map(Number) as [number, number, number]; return new Date(new Date(y, m - 1, d + 1).getTime() - 1).toISOString() }
const PAGE = 100
type Show = PastQuery['show']

const textOf = (f: Field, row: Row) => (f.kind === 'checkbox' ? (row.values[f.name] === true ? '已勾選' : '未勾選') : display(f, row) || '空白')
const UNSURE = '這一格中間有沒記到的修改，那天的內容不一定是這樣'

/** 整張表某一天的樣子，和現在並排。只能看；要改回去就照平常的方式改，會留下新的紀錄。 */
export function PastDialog({ db, table, onClose }: { db: string; table: Table; onClose: () => void }) {
  const api = useApi()
  const [date, setDate] = useState(iso(ago(1)))
  const [show, setShow] = useState<Show>('changed')
  const [typed, setTyped] = useState(''), [search, setSearch] = useState('')
  const [data, setData] = useState<PastTable | null>(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const oldest = iso(ago(364)), latest = iso(ago(1)), valid = date >= oldest && date <= latest

  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 300); return () => clearTimeout(t) }, [typed])
  useEffect(() => {
    if (!valid) return
    let stale = false
    setBusy(true)
    api.past(table.name, { at: endOf(date), show, search }).then((d) => { if (!stale) { setData(d); setError('') } }, (e: Error) => { if (!stale) setError(e.message) }).finally(() => { if (!stale) setBusy(false) })
    return () => { stale = true }
  }, [api, table.name, date, show, search, valid])
  const more = async () => {
    setBusy(true)
    try { const next = await api.past(table.name, { at: endOf(date), show, search, offset: data!.rows.length }); setData({ ...next, rows: [...data!.rows, ...next.rows] }) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const said = valid ? day.format(new Date(`${date}T12:00:00`)) : ''
  const fields = (data?.fields ?? []).flatMap((name) => table.fields.find((f) => f.name === name && !(f.primaryKey && f.readonly)) ?? [])
  const title = fields.find((f) => f.name === table.labelField) ?? fields.find((f) => f.primaryKey)
  const nameOf = (r: PastRow) => { const row = r.was ?? r.now!; return (title && display(title, row)) || `#${r.id}` }
  const link = (r: PastRow) => (r.now ? <a href={linkTo(db, table.name, r.id)} onClick={onClose}>{nameOf(r)}</a> : nameOf(r))
  const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 0)
  const picks: [string, string][] = [['昨天', latest], ['一週前', iso(ago(7))], ['上個月底', iso(lastMonth)]]
  const tabs: [Show, string, number][] = data ? [['changed', '改過的', data.count.changed], ['added', '後來新增的', data.count.added], ['removed', '後來刪除的', data.count.removed], ['all', '那天的整張表', data.count.then - data.missing.gone - data.missing.lost]] : []
  const cell = (f: Field, row: Row, unsure: boolean) => <>{textOf(f, row)}{unsure && <span className="unsure" title={UNSURE}> （不確定）</span>}</>
  const hidden = data ? data.missing.gone + data.missing.lost : 0

  return (
    <Dialog title={`回看「${table.name}」某一天的樣子`} onClose={onClose}>
      <div className="past">
        <Hint>看的是那一天結束時的內容，只能看，不會改到現在的資料。</Hint>
        <div className="past-day">
          <label className="toggle">哪一天<input type="date" aria-label="哪一天" value={date} min={oldest} max={latest} onChange={(e) => setDate(e.target.value)} /></label>
          {picks.map(([text, d]) => <button key={text} type="button" aria-pressed={date === d} onClick={() => setDate(d)}>{text}</button>)}
        </div>
        {!valid && <p className="error" role="alert">請選一年以內、昨天或更早的日期。</p>}
        {valid && error && <p className="error" role="alert">{error}</p>}
        {valid && !data && !error && <p className="hint">讀取中…</p>}
        {valid && data && (
          <>
            <p role="status"><strong>{said}</strong>有 {data.count.then.toLocaleString()} 筆，到現在{data.count.changed + data.count.added + data.count.removed + hidden ? <>改過 {data.count.changed.toLocaleString()} 筆、新增 {data.count.added.toLocaleString()} 筆、刪除 {(data.count.removed + hidden).toLocaleString()} 筆。</> : '沒有查到不一樣的地方。'}</p>
            {data.first === null && data.whole ? <p className="notice warn">這張表最近一年沒有任何修改紀錄，所以看到的就是現在的內容。</p>
              : data.first !== null && Date.parse(data.first) > Date.parse(endOf(date)) && <p className="notice warn">這張表的紀錄從 {day.format(new Date(data.first))}開始，更早有沒有改過查不到。</p>}
            {data.missing.gone > 0 && <p className="notice warn">有 {data.missing.gone.toLocaleString()} 筆後來刪除了，這裡列不出內容。別人刪除的，管理者才看得到。</p>}
            {data.missing.lost > 0 && <p className="notice warn">有 {data.missing.lost.toLocaleString()} 筆不是在 tabloom 裡刪除的，沒有留下內容。</p>}
            <div className="past-tools">
              <div className="past-tabs" role="group" aria-label="要看什麼">{tabs.map(([key, text, n]) => <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)}>{text} {n.toLocaleString()}</button>)}</div>
              <input type="search" aria-label="搜尋" placeholder="搜尋" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
            {!data.rows.length ? <p>{search ? '沒有符合的資料。' : show === 'changed' ? '沒有改過的資料。' : show === 'added' ? '那天之後沒有新增資料。' : show === 'removed' ? '那天之後沒有刪除資料。' : '那天這張表還沒有資料。'}</p> : (
              <div className="past-scroll" tabIndex={0} role="region" aria-label="內容" aria-busy={busy}>
                {show === 'changed' ? (
                  <table>
                    <thead><tr><th>哪一筆</th><th>欄位</th><th>那天</th><th>現在</th></tr></thead>
                    <tbody>{data.rows.map((r) => {
                      const list = fields.filter((f) => r.changed.includes(f.name))
                      return <Fragment key={r.id}>{list.map((f, i) => (
                        <tr key={f.name}>{i === 0 && <th scope="rowgroup" rowSpan={list.length}>{link(r)}</th>}<td>{f.name}</td><td data-kind={f.kind} className="was">{cell(f, r.was!, r.unsure.includes(f.name))}</td><td data-kind={f.kind}>{textOf(f, r.now!)}</td></tr>
                      ))}</Fragment>
                    })}</tbody>
                  </table>
                ) : (
                  <table>
                    <thead><tr>{fields.map((f) => <th key={f.name}>{f.name}</th>)}</tr></thead>
                    <tbody>{data.rows.map((r) => (
                      <tr key={r.id}>{fields.map((f) => {
                        const row = r.was ?? r.now!, differs = r.changed.includes(f.name), text = f.kind === 'checkbox' ? textOf(f, row) : display(f, row)
                        return <td key={f.name} data-kind={f.kind} className={differs ? 'was' : undefined}>{f === title && r.now ? link(r) : text}{r.unsure.includes(f.name) && <span className="unsure" title={UNSURE}> （不確定）</span>}{differs && <span className="hint">現在：{textOf(f, r.now!)}</span>}{f === title && show === 'all' && !r.now && <span className="hint">現在已經刪除</span>}</td>
                      })}</tr>
                    ))}</tbody>
                  </table>
                )}
              </div>
            )}
            {data.rows.length < data.found && <p><button type="button" disabled={busy} onClick={more}>再列出 {Math.min(PAGE, data.found - data.rows.length)} 筆</button>　<span className="hint">共 {data.found.toLocaleString()} 筆，列出 {data.rows.length.toLocaleString()} 筆</span></p>}
            <details className="hint"><summary>有些修改查不到，看說明</summary>
              <ul>
                <li>只知道在 tabloom 裡做的修改。{data.outside ? '這個資料庫有其他程式的帳號可以直接寫入，那些修改這裡不知道。' : '直接寫進資料庫的修改這裡不知道。'}</li>
                <li>調整欄位時一起變的內容（例如選項改名、刪除欄位），看到的是現在的樣子。</li>
                {data.left.length > 0 && <li>{data.left.map((n) => `「${n}」`).join('')}是從別張表帶來或打開時才算的，沒有那天的內容，所以不列。</li>}
                {!data.whole && <li>你只看得到這張表的一部分，所以只列你現在看得到的資料；刪除了哪些也看不到。</li>}
              </ul>
            </details>
          </>
        )}
        <div className="actions"><button type="button" onClick={onClose}>關閉</button></div>
      </div>
    </Dialog>
  )
}
