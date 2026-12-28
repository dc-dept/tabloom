import { useEffect, useRef, useState } from 'react'
import { canSplit, canSplitBy, type Split, type SplitPreview, type Table } from '../../shared/types.ts'
import { SplitPicture } from './Advice.tsx'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'

const quoted = (names: string[]) => names.map((n) => `「${n}」`).join('、')

const baseOf = (by: string) => by.replace(/(編號|代號|代碼|名稱|姓名|名字)$/, '') || by
/** 「客戶編號」拆出來的是「客戶」；已經有同名的表就換一個。 */
function nameFor(by: string, tables: Table[]) {
  const base = baseOf(by)
  return [base, `${base}資料`, `${base}清單`].find((n) => !tables.some((t) => t.name === n)) ?? ''
}

/** 把一直重複的內容搬到新的表，原本的表改成用挑的。 */
export function SplitDialog({ table, tables, start, field, onClose, onDone }: {
  table: Table; tables: Table[]
  /** 已經找到的建議；沒有就打開後再找。 */
  start?: Split
  /** 從某個欄位打開時，先選好那個欄位。 */
  field?: string
  onClose: () => void
  onDone: (created: string, moved: string[]) => Promise<void>
}) {
  const api = useApi()
  const choices = table.fields.filter(canSplitBy)
  const [by, setBy] = useState(start?.by ?? field ?? '')
  // null 表示還沒選過，等看過內容再替他勾。
  const [chosen, setChosen] = useState<string[] | null>(start?.fields ?? null)
  const [name, setName] = useState<string | null>(null)
  // 自己選過之後，晚到的建議不能把它換掉。
  const touched = useRef(false)
  const [searched, setSearched] = useState(!!start)
  useEffect(() => {
    if (start) return
    let current = true
    api.splits().then((found) => {
      const here = found.find((s) => s.table === table.name)
      if (!current) return
      if (here && !touched.current && (!field || field === here.by)) { setBy(here.by); setChosen(here.fields) }
      setSearched(true)
    }, () => { if (current) setSearched(true) })
    return () => { current = false }
  }, [api, table.name, start, field])

  const others = table.fields.filter((f) => canSplit(f) && f.name !== by)
  const key = JSON.stringify({ by, fields: chosen ?? [] })
  const [result, setResult] = useState<{ key: string; by: string; preview?: SplitPreview; error?: string } | null>(null)
  useEffect(() => {
    if (!by) return
    const abort = new AbortController()
    api.previewSplit(table.name, JSON.parse(key), abort.signal).then((preview) => {
      setResult({ key, by, preview })
      // 日期、數字剛好相同的機會很大，讓人自己決定。
      setChosen((c) => c ?? others.filter((f) => !preview.differing[f.name] && ['text', 'longtext', 'select', 'person'].includes(f.kind)).map((f) => f.name))
    }, (e: Error) => { if (!abort.signal.aborted) setResult({ key, by, error: e.message }) })
    return () => abort.abort()
  }, [api, table.name, key])
  // 勾選時先留著同一欄的說明，畫面才不會一直跳。
  const shown = result?.by === by ? result : null
  const preview = shown?.preview
  const ready = shown?.key === key && preview ? preview : null
  const fields = chosen ?? []
  const existing = by && tables.find((t) => t !== table && t.labelField && t.name === baseOf(by))?.name
  const title = name ?? nameFor(by, tables)
  const columns = [by, ...others.filter((f) => fields.includes(f.name)).map((f) => f.name)]

  const { error, busy, run } = useAction(async () => {
    const created = await api.split(table.name, { by, fields, name: title, acceptLoss: ready!.lost })
    await onDone(created.name, columns)
  }, onClose)

  const settings = (
    <>
        <label>哪一欄的內容一直重複？
          <select autoFocus={!start} value={by} onChange={(e) => { touched.current = true; setBy(e.target.value); setChosen(null) }}>
            {!by && <option value="" disabled>{searched ? '請選擇，例如客戶名稱' : '正在找…'}</option>}
            {choices.map((f) => <option key={f.name}>{f.name}</option>)}
          </select>
        </label>
        {by && others.length > 0 && (
          <fieldset className="split-fields">
            <legend>「{by}」一樣時，哪些內容也應該一樣？這些會一起搬過去</legend>
            {others.map((f) => {
              const n = preview?.differing[f.name]
              return (
                <label className="toggle" key={f.name}>
                  <input type="checkbox" checked={fields.includes(f.name)} onChange={(e) => { touched.current = true; setChosen(e.target.checked ? [...fields, f.name] : fields.filter((x) => x !== f.name)) }} />
                  <span>{f.name}{n !== undefined && <span className="hint">{!n ? '目前都一樣' : fields.includes(f.name) ? `有 ${n.toLocaleString()} 個「${by}」的內容不一致` : '不一定一樣'}</span>}</span>
                </label>
              )
            })}
          </fieldset>
        )}
        {existing && <p className="notice">已經有「{existing}」這張表了。如果「{by}」就是裡面的名稱，不用拆開：在「{by}」的欄位設定裡，把類型改成「從另一張表挑一筆」。</p>}
        {by && <label>新的表叫什麼？<input value={title} onChange={(e) => setName(e.target.value)} /></label>}
    </>
  )

  return (
    <Dialog wide title={start ? `「${by}」的內容只記一次` : '拆成另一張表'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) run() }}>
        <p>同樣的內容每一筆都抄一次時，可以搬到新的表只記一次。「{table.name}」看起來和現在一樣，但以後只要改一個地方。</p>
        {!start && settings}
        {preview && by && (
          <>
            {preview.groups > 0 ? (
              <div className="split-result" role="status">
                <strong>「{table.name}」的 {preview.rows.toLocaleString()} 筆，會整理出 {preview.groups.toLocaleString()} 筆「{title || '新的表'}」</strong>
                {preview.groups === preview.rows && <p className="hint">「{by}」目前沒有重複，拆開的好處不大。</p>}
                {ready && fields.length > 0 && ready.samples[0] && <SplitPicture table={table.name} to={title || '新的表'} sample={ready.samples[0]} />}
                {ready && <div className="scroll"><table>
                  <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>{ready.samples.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}
                    {ready.groups > ready.samples.length && <tr><td className="hint" colSpan={columns.length}>還有 {(ready.groups - ready.samples.length).toLocaleString()} 筆</td></tr>}</tbody>
                </table></div>}
                {ready && ready.filled > 0 && <p>原本空白的 {ready.filled.toLocaleString()} 格，會補上同一個「{by}」的內容。</p>}
                {ready && ready.merged.length > 0 && <p>只差大小寫或空格的會當成同一筆：{ready.merged.join('；')}。</p>}
              </div>
            ) : <p className="notice">「{by}」都是空白的，沒有內容可以搬。</p>}
            {ready && ready.lost > 0 && (
              <div className="notice warn" role="status">
                <strong>有 {ready.lost.toLocaleString()} 處內容會消失</strong>
                {ready.conflicts.length > 0 && <>
                  <p>同一個「{by}」只能留一種寫法，會留下最常出現的。留錯了，拆開後到「{title || '新的表'}」改一次就好。</p>
                  <ul className="clashes">{ready.conflicts.map((c) => (
                    <li key={`${c.by}/${c.field}`}><strong>{c.by}</strong>
                      <span>{c.field}留下「{c.choices[0]!.value}」（{c.choices[0]!.count} 筆），捨棄{c.choices.slice(1, 5).map((x) => `「${x.value}」（${x.count} 筆）`).join('、')}{c.choices.length > 5 && '等'}</span></li>
                  ))}</ul></>}
                {ready.orphans > 0 && <p>有 {ready.orphans.toLocaleString()} 筆沒有填「{by}」，它們的{quoted(columns.slice(1))}搬不過去。</p>}
              </div>
            )}
            {preview.groups > 0 && <ul className="hint split-notes">
              <li>「{table.name}」的每一筆都還在，內容也看得到。</li>
              <li>後悔的話，按「{preview.link}」這一欄的名稱，選「改回自己打字」，就會變回一張表。</li>
              <li>看得到「{table.name}」的同事，也看得到新的表。</li>
            </ul>}
            {preview.groups > 0 && <details className="split-adjust"><summary>以前的修改紀錄、連接的報表會怎樣</summary><ul className="hint split-notes">
              <li>搬走的欄位，以前的修改紀錄不再顯示。之前刪除的資料救回來時，也不會有這幾欄。</li>
              <li>有報表之類的程式直接讀「{table.name}」的話，它的設定也要跟著改。</li>
            </ul></details>}
          </>
        )}
        {start && <details className="split-adjust"><summary>調整要搬哪些內容、新的表叫什麼</summary><div>{settings}</div></details>}
        {(error || shown?.error) && <p className="error" role="alert">{error || shown?.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className={ready?.lost ? 'danger' : 'primary'} disabled={busy || !ready?.groups || !title.trim()}>{ready?.lost ? `拆開，並捨棄 ${ready.lost.toLocaleString()} 處內容` : start ? '就這樣整理' : '拆開'}</button>
        </div>
      </form>
    </Dialog>
  )
}
