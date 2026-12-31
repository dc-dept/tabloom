import { useId } from 'react'
import { MARKS, ORIGINAL, partsFor, type Arranged, type Choice, type MarkKey, type NewPart, type PartKind, type Together } from '../../../shared/import/pieces.ts'
import { MAX_PARTS } from '../../../shared/types.ts'
import { KINDS as KIND } from '../../../shared/table/kinds.ts'

const KINDS: PartKind[] = ['text', 'number', 'select', 'date', 'checkbox']
/** 對照用的，看得出規則就好。 */
const FEW = 3

/** 分開以後多了什麼好處，照內容說。 */
function why(parts: NewPart[]) {
  const kinds = parts.map((p) => p.kind)
  if (kinds.every((k) => k === 'number')) return '分開以後，才能各自排序、算平均。'
  if (kinds.includes('date')) return '分開以後，才能照日期排序和提醒。'
  if (kinds[0] === 'checkbox') return '分開以後，才能只看還沒打勾的。'
  const state = parts[kinds.indexOf('select')]
  return state ? `分開以後，才能只看「${state.options?.[0] ?? state.sample}」的。` : '分開以後，才能各自搜尋和篩選。'
}

/** 一格寫了好幾個值：建議各放一欄，先給看分開前後的樣子。 */
export function SplitCells({ title, rows, about, together: t, choice, left, arranged, disabled, onChange }: { title: string[]; rows: string[][]; /** 表格上面的標題。 */ about: string[]; together: Together; choice: Choice; left: Arranged['left'][number]; arranged: Arranged; disabled: boolean; onChange: (t: Together, choice: Choice) => void }) {
  const id = useId()
  const wide = t.columns.length > 1, first = t.columns[0]!, header = title[first]!, cells = t.columns.flatMap((i) => rows.map((r) => r[i] ?? ''))
  const sample = rows.flatMap((r) => t.columns.map((i) => r[i] ?? '')).find((v) => cells.includes(v) && v.includes(t.parts[0]!.sample) && v.length > t.parts[0]!.sample.length) ?? cells.find(Boolean) ?? ''
  const change = (next: Partial<Together>) => onChange({ ...t, ...next }, choice), pick = (way: Choice['way']) => onChange(t, { ...choice, way })
  const part = (n: number, next: Partial<NewPart>) => {
    const parts = t.parts.with(n, { ...t.parts[n]!, ...next })
    // 改成選項時，只認得現在有的這幾種。
    if (next.kind) parts[n] = { ...parts[n]!, options: undefined }
    // 每一段的單位通常一樣，第一次寫就一起填。
    change({ parts: next.unit !== undefined && !n && t.parts.every((p) => p.unit === t.parts[0]!.unit) ? parts.map((p) => (p.kind === 'number' ? { ...p, unit: next.unit! } : p)) : parts })
  }
  const from = (mark: MarkKey) => (mark === t.mark ? t.parts : partsFor(mark, wide ? '' : header, cells, wide ? about : []))
  const radio = (way: NonNullable<Choice['way']>, label: string, hint: string) => (
    <label className="toggle"><input type="radio" name={id} checked={choice.way === way} onChange={() => pick(way)} /><span>{label}<span className="hint">{hint}</span></span></label>
  )
  const context = title.map((_, i) => i).find((i) => !t.columns.includes(i))
  const shown = t.columns.slice(0, 3), odd = [...new Set(left.odd.filter((v) => !left.turned.includes(v)))]
  const keep = arranged.from.flatMap((c, i) => (c === context || t.columns.includes(c) ? [i] : []))
  // 攤開後筆數不同，就從頭看；否則挑有寫的那幾筆。
  const filled = rows.flatMap((r, i) => (r[first] ? [i] : [])), at = (arranged.rows.length === rows.length && !wide && filled.length ? filled : rows.map((_, i) => i)).slice(0, FEW)
  const before = at.map((i) => rows[i]!), after = wide ? arranged.rows.slice(0, FEW) : at.map((i) => arranged.rows[i] ?? [])
  const table = (label: string, head: string[], body: string[][]) => (
    <figure><figcaption>{label}</figcaption><div className="paste-table" tabIndex={0}><table>
      <thead><tr>{head.map((h, i) => <th key={i}>{h || '還沒取名'}</th>)}</tr></thead>
      <tbody>{body.map((r, i) => <tr key={i}>{r.map((v, c) => <td key={c}>{v}</td>)}</tr>)}</tbody>
    </table></div></figure>
  )
  return (
    <fieldset className="split-cells" disabled={disabled}>
      <legend>{t.unsure ? `「${header}」的「${sample}」是什麼意思？` : `${wide ? '' : `「${header}」`}一格裡有${t.parts.length === 2 ? '兩' : ` ${t.parts.length} `}個值，要分開存嗎？`}</legend>
      <p className="hint">{t.unsure ? '可能是日期，也可能是兩個值，請你選。' : `例如「${sample}」。${why(t.parts)}`}</p>
      {radio('split', t.unsure ? '兩個值' : '分開存（建議）', t.unsure ? `${t.parts.map((p) => p.sample).join(' 和 ')}，各自一欄` : '每個值各有自己的欄位')}
      {t.unsure && radio('date', '日期', `${sample.split(/[/／]/).map(Number).join(' 月 ')} 日`)}
      {radio('keep', t.unsure ? '其他，照原樣' : '照 Excel 原樣', t.unsure ? '例如分數或編號，不拆開' : '整格當成文字')}
      {choice.way === 'split' && <>
        <div className="split-setup">
          <label>從哪裡分開
            <select value={t.mark} onChange={(e) => { const mark = e.target.value as MarkKey, parts = from(mark); if (parts) change({ mark, parts }) }}>
              {MARKS.filter((m) => from(m.key)).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </label>
          {wide && <label>「{shown.map((i) => title[i]).join('、')}」是什麼<input value={t.top} maxLength={60} placeholder="例如：容量" onChange={(e) => change({ top: e.target.value })} /></label>}
        </div>
        <ul className="split-parts">
          {t.parts.map((p, n) => (
            <li key={n}>
              <span className="split-sample" title={p.sample}>{p.sample || '（空白）'}</span>
              <label>欄位名稱<input aria-label={`「${p.sample}」的欄位名稱`} value={p.name} maxLength={60} placeholder="這是什麼" onChange={(e) => part(n, { name: e.target.value })} /></label>
              <label>類型<select aria-label={`「${p.sample}」的類型`} value={p.kind} onChange={(e) => part(n, { kind: e.target.value as PartKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND[k].label}</option>)}</select></label>
              {p.kind === 'number' && <label>單位<input aria-label={`「${p.sample}」的單位`} value={p.unit} maxLength={20} placeholder="可以不填" onChange={(e) => part(n, { unit: e.target.value })} /></label>}
            </li>
          ))}
        </ul>
      </>}
      {choice.way && <div className="split-look">
        {table('你的 Excel', [...(context === undefined ? [] : [title[context]!]), ...shown.map((i) => title[i]!)], before.map((r) => [...(context === undefined ? [] : [r[context] ?? '']), ...shown.map((i) => r[i] ?? '')]))}
        {table(wide && choice.way === 'split' ? `存進來會是 ${arranged.rows.length.toLocaleString()} 筆` : '存進來的樣子', keep.map((i) => arranged.header[i]!), after.map((r) => keep.map((i) => r[i]!)))}
      </div>}
      {choice.way === 'split' && <>
        {left.alone.length > 0 && <label className="toggle"><input type="checkbox" checked={choice.alone} onChange={(e) => onChange(t, { ...choice, alone: e.target.checked })} /><span>有 {left.alone.length.toLocaleString()} 格只寫{[...new Set(left.alone)].slice(0, 3).map((v) => `「${v}」`).join('、')}，放進「{t.parts[0]!.name || '第一欄'}」，其他留空白</span></label>}
        {left.turned.length > 0 && <p className="notice warn">有 {left.turned.length.toLocaleString()} 格被 Excel 改成日期了，例如「{left.turned[0]}」，會留空白。請在 Excel 改回來再匯入，或匯入後補上。</p>}
        {odd.length > 0 && <p className="notice warn">有 {(left.odd.length - left.turned.length).toLocaleString()} 格分不開，會留空白：{odd.slice(0, 4).map((v) => `「${v}」`).join('、')}{odd.length > 4 && '…'}</p>}
        {t.parts.length <= MAX_PARTS && <label className="toggle"><input type="checkbox" checked={!choice.loose} onChange={(e) => onChange(t, { ...choice, loose: !e.target.checked })} /><span>記住這幾欄是一組<span className="hint">{wide ? '匯入後照原本的樣子排好，' : '寬表裡能照原樣寫在同一格，'}存的仍是一欄一欄</span></span></label>}
        <p className="hint">Excel 原本寫的字也會留著，放在最後的「{ORIGINAL}」。</p>
      </>}
    </fieldset>
  )
}
