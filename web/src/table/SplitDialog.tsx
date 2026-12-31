import { useEffect, useRef, useState } from 'react'
import { canSplit, canSplitBy, type Split, type SplitBack, type SplitPreview, type Table } from '../../../shared/types.ts'
import { SplitPicture } from '../care/Advice.tsx'
import { useApi } from '../api.ts'
import { Clashes, clashKey, keepList, type Kept } from './Clashes.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { groupText } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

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
  onDone: (created: string, moved: string[], back: SplitBack | null) => Promise<void>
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

  const [kept, setKept] = useState<Kept>(new Map())
  const keep = keepList(ready?.conflicts ?? [], kept)
  const picked = new Map(keep.map((k) => [clashKey(k), k.value]))
  // 小圖畫的是每一筆都抄得一樣的，才和他的表對得上。
  const plain = Math.max(0, ready?.keys.findIndex((k) => !ready.conflicts.some((c) => c.key === k)) ?? 0)
  const outcome = ready && (
    <div className="scroll"><table>
      <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{ready.samples.map((r, i) => <tr key={ready.keys[i]}>{r.map((v, j) => {
        const value = j ? picked.get(clashKey({ key: ready.keys[i]!, field: columns[j]! })) : undefined
        const differs = j > 0 && ready.conflicts.some((c) => c.key === ready.keys[i] && c.field === columns[j])
        return <td key={j}>{differs ? <mark>{value === undefined ? v : value && groupText(table.fields.find((f) => f.name === columns[j])!, value, null)}</mark> : v}</td>
      })}</tr>)}
        {ready.groups > ready.samples.length && <tr><td className="hint" colSpan={columns.length}>還有 {(ready.groups - ready.samples.length).toLocaleString()} 筆</td></tr>}</tbody>
    </table></div>
  )
  const { error, busy, run } = useAction(async () => {
    const created = await api.split(table.name, { by, fields, name: title, acceptLoss: ready!.lost, keep })
    await onDone(created.name, columns, created.back ?? null)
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
        {existing && <Hint className="notice">已經有「{existing}」這張表了。如果「{by}」就是裡面的名稱，不用拆開：在「{by}」的欄位設定裡，把類型改成「從另一張表挑一筆」。</Hint>}
        {by && <label>新的表叫什麼？<input value={title} onChange={(e) => setName(e.target.value)} /></label>}
    </>
  )

  return (
    <Dialog wide title={start ? `「${by}」的內容只記一次` : '拆成另一張表'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) run() }}>
        <p>同樣的內容每一筆都抄一次時，可以改成只記一次。「{table.name}」看起來和現在一樣，但以後只要改一個地方。</p>
        {!start && settings}
        {preview && by && (
          <>
            {preview.groups > 0 ? (
              <div className="split-result" role="status">
                <strong>「{table.name}」的 {preview.rows.toLocaleString()} 筆，會整理出 {preview.groups.toLocaleString()} 筆「{title || '新的表'}」</strong>
                {preview.groups === preview.rows && <Hint>「{by}」目前沒有重複，拆開的好處不大。</Hint>}
                {ready && fields.length > 0 && ready.samples[0] && <SplitPicture table={table.name} to={title || '新的表'} sample={ready.samples[plain]!} />}
                {ready && !ready.conflicts.length && outcome}
                {ready && ready.filled > 0 && <p>原本空白的 {ready.filled.toLocaleString()} 格，會補上同一個「{by}」的內容。</p>}
                {ready && ready.merged.length > 0 && <p>只差大小寫或空格的會當成同一筆：{ready.merged.join('；')}。</p>}
              </div>
            ) : <Hint className="notice">「{by}」都是空白的，沒有內容可以搬。</Hint>}
            {ready && ready.conflicts.length > 0 && <Clashes key={by} by={by} fields={table.fields} clashes={ready.conflicts} total={ready.lost - ready.orphans} kept={kept} onKeep={setKept} />}
            {ready && ready.conflicts.length > 0 && <div className="split-result"><strong>照上面挑的，「{title || '新的表'}」會是這樣</strong>{outcome}</div>}
            {ready && ready.orphans > 0 && <p className="notice warn" role="status">有 {ready.orphans.toLocaleString()} 筆沒有填「{by}」，它們的{quoted(columns.slice(1))}搬不過去，會變成空白。要留著的話，先回去補上「{by}」。</p>}
            {preview.groups > 0 && <ul className="hint split-notes">
              <li>「{table.name}」的每一筆都還在，內容也看得到。</li>
              <li>想反悔的話，按上方的「復原」，就會回到現在的樣子，不一樣的內容也都放回來。過了很久才想改回來，在「{table.name}」按「{preview.link}」這一欄的名稱，選「改回自己打字」，內容會寫回這張表。</li>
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
          <button className={ready?.orphans ? 'danger' : 'primary'} disabled={busy || !ready?.groups || !title.trim() || keep.some((k) => !k.value.trim())}>{ready?.orphans ? `拆開，並清空 ${ready.orphans.toLocaleString()} 筆的內容` : start ? '就這樣整理' : '拆開'}</button>
        </div>
      </form>
    </Dialog>
  )
}
