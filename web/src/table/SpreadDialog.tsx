import { useEffect, useState } from 'react'
import { canSpread, periodName, periodOf, withYear } from '../../../shared/table/spread.ts'
import type { SpreadPreview, SpreadSuggestion, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const some = (names: string[]) => (names.length > 3 ? `${names[0]}、${names[1]}…${names.at(-1)}` : names.join('、'))

/** 「1月、2月、3月…」改成一格存一筆。填的畫面不變，所以重點是讓人看到前後各是什麼樣子。 */
export function SpreadDialog({ table, start, field, onClose, onDone }: {
  table: Table
  /** 已經認出來的；沒有就讓他自己挑。 */
  start?: SpreadSuggestion
  /** 從某個欄位打開時，先選好那個欄位。 */
  field?: string
  onClose: () => void
  onDone: (detail: string) => Promise<void>
}) {
  const api = useApi()
  const [names, setNames] = useState<string[]>(start?.columns.map((c) => c.field) ?? (field === undefined ? [] : [field]))
  const [found, setFound] = useState<SpreadSuggestion | null>(start ?? null)
  const [failed, setFailed] = useState('')
  const picked = JSON.stringify(names)
  /** found 是照哪幾欄認的；剛多勾一欄時還是上一次的，不能拿來存。 */
  const [foundFor, setFoundFor] = useState(start && picked)
  useEffect(() => {
    if (start && picked === JSON.stringify(start.columns.map((c) => c.field))) { setFound(start); setFoundFor(picked); setFailed(''); return }
    if (names.length < 2) { setFound(null); setFailed(''); return }
    let current = true
    api.suggestSpread(table.name, names).then((s) => { if (current) { setFound(s); setFoundFor(picked); setFailed('') } }, (e: Error) => { if (current) { setFound(null); setFailed(e.message) } })
    return () => { current = false }
  }, [api, table.name, picked, start])

  // 名稱只寫「1月」時，要知道是哪一年，之後才接得到下一年。
  const undated = found?.unit === 'month' && found.columns.every((c) => periodOf(c.field)?.dated === false)
  const now = new Date().getFullYear()
  const guessed = undated && found.dated ? Number(found.columns[0]!.at.slice(0, 4)) : now
  const [chosenYear, setYear] = useState<number | null>(null)
  const year = undated ? chosenYear ?? guessed : 0
  const [labels, setLabels] = useState<{ name?: string; by?: string; values?: Record<string, string> }>({})
  const plain = found && undated ? found.columns.map((c) => ({ ...c, at: periodOf(c.field)!.at })) : found?.columns
  const spread = found && {
    columns: year ? withYear({ unit: 'month', dated: false, columns: plain! }, year).columns : plain!,
    dated: undated ? year > 0 : found.dated,
    by: labels.by ?? found.by,
    values: found.values.map((v) => ({ ...v, value: labels.values?.[v.measure] ?? v.value })),
  }
  const name = labels.name ?? found?.name ?? ''
  const key = spread && JSON.stringify(spread)
  const [result, setResult] = useState<{ key: string; preview?: SpreadPreview; error?: string } | null>(null)
  useEffect(() => {
    if (!key) return
    const abort = new AbortController()
    api.previewSpread(table.name, JSON.parse(key), abort.signal).then((preview) => setResult({ key, preview }), (e: Error) => { if (!abort.signal.aborted) setResult({ key, error: e.message }) })
    return () => abort.abort()
  }, [api, table.name, key])
  const ready = result?.key === key && foundFor === picked ? result?.preview : undefined
  const shown = spread ? ready ?? result?.preview : undefined

  const { error, busy, run } = useAction(async () => { await onDone((await api.spread(table.name, { ...spread!, name })).name) }, onClose)

  // 勾完馬上按，預覽還沒算好：記得他按過，算好就接著做，不用再按一次。又改了什麼就不算。
  const [wanted, setWanted] = useState(false), wrong = !!failed || (result?.key === key && !!result?.error)
  useEffect(() => {
    if (!wanted || (!ready && !wrong)) return
    setWanted(false)
    if (ready) run()
  })

  const first = table.fields.find((f) => f.name === names[0])
  const choices = table.fields.filter((f) => canSpread(f) && (!first || f.kind === first.kind || names.includes(f.name) || periodOf(f.name)))
  const pick = (
    <fieldset className="split-fields">
      <legend>哪幾欄記的是同一種內容，只是月份、地區或對象不同？</legend>
      {choices.map((f) => (
        <label className="toggle" key={f.name}><input type="checkbox" checked={names.includes(f.name)}
          onChange={(e) => setNames(e.target.checked ? table.fields.filter((x) => names.includes(x.name) || x === f).map((x) => x.name) : names.filter((n) => n !== f.name))} />{f.name}</label>
      ))}
    </fieldset>
  )

  return (
    <Dialog wide title={start ? `讓「${some(start.columns.map((c) => c.field))}」也能篩選、合計、畫圖` : '把好幾欄改成一格存一筆'} onClose={onClose}>
      <form onChange={() => setWanted(false)} onSubmit={(e) => { e.preventDefault(); if (ready) run(); else setWanted(true) }}>
        <p><strong>填的方式完全不變：</strong>「{table.name}」還是這幾欄，大家照舊填。</p>
        {!start && pick}
        {spread && shown && <SpreadPicture table={table} spread={spread} unit={found!.unit} name={name} preview={shown} />}
        {undated && (
          <label>這幾欄是哪一年的？
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[...new Set([guessed + 1, guessed, guessed - 1, guessed - 2, now])].toSorted((a, b) => b - a).map((y) => <option key={y} value={y}>{y} 年</option>)}
              <option value={0}>不分年份，每年都填在同一格</option>
            </select>
          </label>
        )}
        {shown && spread && (
          <ul className="hint split-notes">
            {shown.totals.map((t) => <li key={t.field}><strong>「{t.field}」以後會自己加總</strong>，不必再填。目前每一列都剛好相符。</li>)}
            <li>目前填了 {shown.cells.toLocaleString()} 格。空白的不會存；填 0 的會存成 0，和空白分得開。</li>
            <li>後悔的話，按這幾欄任何一欄的名稱，選「改回原本的樣子」。</li>
            <li>看得到「{table.name}」的同事，也看得到「{name}」。</li>
          </ul>
        )}
        {spread && <details className="split-adjust"><summary>{start ? '調整有哪幾欄、名稱怎麼寫' : '調整名稱'}</summary><div>
          {start && pick}
          <label>多出來的那張表叫什麼<input value={name} onChange={(e) => setLabels({ ...labels, name: e.target.value })} /></label>
          <label>「{some(names)}」是哪一種東西<input value={spread.by} onChange={(e) => setLabels({ ...labels, by: e.target.value })} /></label>
          {spread.values.map((v) => <label key={v.measure}>{v.measure ? `「${v.measure}」` : ''}格子裡填的是什麼
            <input value={v.value} onChange={(e) => setLabels({ ...labels, values: { ...labels.values, [v.measure]: e.target.value } })} /></label>)}
        </div></details>}
        {(error || failed || (result?.key === key && result?.error)) && <p className="error" role="alert">{error || failed || result?.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || wanted || wrong || !shown || names.length < 2 || !name.trim()}>就這樣改</button>
        </div>
      </form>
    </Dialog>
  )
}

const ROWS = 6
/** 用他自己的資料畫出兩邊：填的還是一列一個部門，存的是一格一筆。 */
function SpreadPicture({ table, spread, unit, name, preview }: { table: Table; spread: Pick<SpreadSuggestion, 'columns' | 'by' | 'values'>; unit: string; name: string; preview: SpreadPreview }) {
  const label = table.labelField ?? table.name
  // 內容最多的那兩列最看得出差別。
  const rows = preview.samples.slice(0, 2)
  const wide = spread.columns.slice(0, 3)
  const keys = [...new Set(spread.columns.map((c) => c.at))]
  const long = rows.flatMap((r) => keys.flatMap((at) => {
    const cells = spread.values.map((v) => { const c = spread.columns.find((x) => x.at === at && x.measure === v.measure); return c ? r.values[c.field] ?? null : null })
    return cells.some((v) => v !== null) ? [[r.name, periodName(at, unit), ...cells]] : []
  }))
  return (
    <div className="spread-picture">
      <figure><figcaption>你填的「{table.name}」：和現在一樣</figcaption><div className="scroll"><table>
        <thead><tr><th>{label}</th>{wide.map((c) => <th key={c.field}>{c.field}</th>)}{spread.columns.length > wide.length && <th>…</th>}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>{r.name}</td>{wide.map((c) => <td key={c.field}>{r.values[c.field]}</td>)}{spread.columns.length > wide.length && <td>…</td>}</tr>)}</tbody>
      </table></div></figure>
      <span aria-hidden>→</span>
      <figure><figcaption>另外自動存成「{name}」</figcaption><div className="scroll"><table>
        <thead><tr><th>{preview.link}</th><th>{spread.by}</th>{spread.values.map((v) => <th key={v.measure}>{v.value}</th>)}</tr></thead>
        <tbody>{long.slice(0, ROWS).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}
          {preview.cells > Math.min(long.length, ROWS) && <tr><td className="hint" colSpan={2 + spread.values.length}>還有 {(preview.cells - Math.min(long.length, ROWS)).toLocaleString()} 筆</td></tr>}</tbody>
      </table></div></figure>
    </div>
  )
}

/** 改回原本的樣子之前，說清楚會少掉什麼。 */
export function UnspreadDialog({ table, detail, onClose, onDone }: { table: Table; detail: string; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi()
  const names = table.fields.filter((f) => f.cell?.table === detail).map((f) => f.name)
  const { error, busy, run } = useAction(async () => { await api.unspread(table.name, detail); await onDone() }, onClose)
  return (
    <Dialog title={`「${some(names)}」改回原本的樣子`} onClose={onClose}>
      <p>填好的內容都會留在這幾欄。「{detail}」這張表會刪除，用它做的圖表與檢視也會一起刪除。</p>
      <Hint>這幾欄以前的修改紀錄不再顯示。</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>取消</button><button className="primary" disabled={busy} onClick={run}>改回原本的樣子</button></div>
    </Dialog>
  )
}
