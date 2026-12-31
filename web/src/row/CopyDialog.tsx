import { useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../../shared/types.ts'
import { adjusted, type Adjust } from './adjust.ts'
import { useAction } from '../ui/dialogs.tsx'
import { dateText } from '../../../shared/row/look.ts'
import { display, rowTitle } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { ValueInput } from './ValueInput.tsx'

type Do = 'keep' | 'move' | 'clear' | 'set' | 'swap'
/** 上一輪做出來的結果，新的一輪還沒有。 */
const RESULT = /實際|完成|結案|歸還|上次|結果|簽到|簽收|已|狀態|進度|status|done/i
/** 「原定完成日」是計畫，不是結果，跟著往後移。 */
const PLANNED = /原定|預定|預計|計畫|^應/
/** 新的一輪開始時的狀態；看得出來就先填好，不必留白。 */
const fresh = (f: Field) => (f.kind === 'select' ? f.options?.find((o) => /^(未|待|尚未|還沒|新|排定|規劃)/.test(o)) : undefined)
const canSwap = (f: Field) => ['select', 'person', 'link'].includes(f.kind)
const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/g

/** 貼上時看得懂的寫法；日期不加星期，數字不加單位。 */
const plain = (field: Field, row: Row) => {
  const v = row.values[field.name]
  return v === null || v === undefined ? '' : ['link', 'links', 'multi'].includes(field.kind) ? display(field, row) : typeof v === 'boolean' ? (v ? '是' : '') : String(v)
}

/** 把去年的幾筆當底，複製成今年的：日期一起往後，上次的結果留白。 */
export function CopyDialog({ table, rows, onClose, onSave }: { table: Table; rows: Row[]; onClose: () => void; /** linked 是照原本帶過去的欄位才接：自己改過要連到誰的，照他選的。 */ onSave: (fields: string[], rows: string[][], copied: Row[], linked: string[]) => Promise<void> }) {
  const once = new Set(table.rules.flatMap((r) => (r.kind === 'unique' && r.fields.length === 1 ? r.fields : [])))
  const fields = table.fields.filter((f) => !f.readonly && !f.primaryKey && f.kind !== 'other' && rows.some((r) => ![null, undefined, '', false].includes(r.values[f.name] as null)))
  const over = (f: Field) => f.name !== table.labelField && RESULT.test(f.name) && !PLANNED.test(f.name)
  const [plan, setPlan] = useState<Record<string, Do>>(() => Object.fromEntries(fields.map((f) => [f.name, once.has(f.name) ? 'clear' : over(f) ? (fresh(f) ? 'set' : 'clear') : f.kind === 'date' ? 'move' : 'keep'])))
  const [set, setSet] = useState<Record<string, { value: CellValue; label: string | null }>>(() => Object.fromEntries(fields.flatMap((f) => (over(f) && fresh(f) ? [[f.name, { value: fresh(f)!, label: null }]] : []))))
  const [from, setFrom] = useState<Record<string, string>>({})
  const typed = (f: Field) => { const s = set[f.name]; return !s ? '' : f.linkTable ? s.label ?? '' : s.value === true ? '是' : String(s.value ?? '') }
  const [how, setHow] = useState<Adjust>({ by: 'year', amount: '1', down: false })
  const [rename, setRename] = useState(true)
  const moving = fields.some((f) => plan[f.name] === 'move')
  const years = moving && how.by === 'year' && /^\d{1,2}$/.test(how.amount) ? Number(how.amount) : 0
  // 「2026 健康檢查」這樣把年份寫在名稱裡的，也一起換成新的一年。
  const said = new Set(fields.filter((f) => f.kind === 'date').flatMap((f) => rows.map((r) => String(r.values[f.name] ?? '').slice(0, 4))))
  const nextYear = (text: string) => text.replace(YEAR, (y) => (said.has(y) ? String(Number(y) + years) : y))
  const worded = (f: Field) => f.kind === 'text' && plan[f.name] === 'keep' && years > 0
  const example = rows.flatMap((r) => fields.filter(worded).map((f) => plain(f, r))).find((t) => nextYear(t) !== t)
  const made = rows.map((r) => fields.map((f) => {
    const to = plan[f.name]
    if (to === 'clear') return ''
    if (to === 'set') return typed(f)
    if (to === 'swap') return plain(f, r) === from[f.name] ? typed(f) || plain(f, r) : plain(f, r)
    if (to === 'move') return adjusted(r.values[f.name], how) ?? ''
    return worded(f) && rename ? nextYear(plain(f, r)) : plain(f, r)
  }))
  const shown = fields.filter((f) => plan[f.name] !== 'keep'), kept = fields.filter((f) => plan[f.name] === 'keep')
  const label = fields.findIndex((f) => f.name === table.labelField)
  const dates = fields.flatMap((f, i) => (f.kind === 'date' && plan[f.name] !== 'clear' ? [i] : []))
  // 和原本不同的欄位也列出來，按下去之前就看得到狀態會是什麼。
  const told = fields.flatMap((f, i) => (f.kind !== 'date' && ['clear', 'set', 'swap'].includes(plan[f.name]!) ? [i] : [])).slice(0, 3)
  const { error, busy, run } = useAction(() => onSave(fields.map((f) => f.name), made, rows, kept.map((f) => f.name)), onClose)
  const ready = fields.every((f) => plan[f.name] !== 'swap' || (from[f.name] && typed(f))) && (!moving || rows.some((r) => fields.some((f) => plan[f.name] === 'move' && adjusted(r.values[f.name], how))))

  return (
    <Dialog title={`用選取的 ${rows.length} 筆，複製成新的 ${rows.length} 筆`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>原本的 {rows.length} 筆不會變。</Hint>
        {moving && (
          <div className="adjust" role="group" aria-label="日期怎麼移">
            <span>日期往後移</span>
            <input className="num" inputMode="numeric" aria-label="往後移多少" value={how.amount} onChange={(e) => setHow({ ...how, amount: e.target.value } as Adjust)} />
            <select aria-label="單位" value={how.by} onChange={(e) => setHow({ ...how, by: e.target.value } as Adjust)}>
              <option value="year">年</option><option value="month">個月</option><option value="week">週</option><option value="day">天</option>
            </select>
          </div>
        )}
        {example && <label className="toggle"><input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} />名稱裡的年份也換，例如「{nextYear(example)}」</label>}
        <fieldset className="choices-list copy-fields">
          <legend>和原本不同的欄位</legend>
          {shown.map((f) => (
            <div key={f.name}>
              <label htmlFor={`copy-${f.name}`} className="ellipsis">{f.name}</label>
              <select id={`copy-${f.name}`} value={plan[f.name]} onChange={(e) => { setPlan({ ...plan, [f.name]: e.target.value as Do }); if (e.target.value === 'swap') setSet({ ...set, [f.name]: { value: null, label: null } }) }}>
                <option value="keep">照原本的</option>
                {f.kind === 'date' && <option value="move">日期往後移</option>}
                <option value="clear">留白</option>
                <option value="set">{f.kind === 'date' ? '自己填日期' : '自己填'}{rows.length > 1 ? '，每筆都一樣' : ''}</option>
                {canSwap(f) && <option value="swap">換掉其中一種</option>}
              </select>
              {plan[f.name] === 'swap' && (
                <span className="swap">把
                  <select aria-label="要換掉的" value={from[f.name] ?? ''} onChange={(e) => setFrom({ ...from, [f.name]: e.target.value })}>
                    <option value="" disabled>挑一種</option>
                    {[...new Set(rows.map((r) => plain(f, r)).filter(Boolean))].map((v) => <option key={v}>{v}</option>)}
                  </select>換成
                </span>
              )}
              {(plan[f.name] === 'set' || plan[f.name] === 'swap') && <ValueInput field={f} value={set[f.name]?.value ?? null} label={set[f.name]?.label} onChange={(value, l) => setSet({ ...set, [f.name]: { value, label: l ?? null } })} />}
              {once.has(f.name) && plan[f.name] === 'clear' && <span className="hint">不能重複，先留白</span>}
            </div>
          ))}
          {kept.length > 0 && <div className="kept"><span className="hint">照原本帶過去；要換人或改內容，按那一欄</span>
            <span className="ideas">{kept.map((f) => <button type="button" key={f.name} aria-label={`改「${f.name}」`} onClick={() => setPlan({ ...plan, [f.name]: canSwap(f) ? 'swap' : 'set' })}>{f.name}</button>)}</span></div>}
        </fieldset>
        <p className="hint">複製好的樣子</p>
        <ul className="next-list" aria-label="複製好的樣子">
          {made.slice(0, 3).map((m, i) => (
            <li key={rows[i]!.id}><span className="ellipsis">{(label >= 0 && m[label]) || rowTitle(table, rows[i]!)}</span>
              <span>{[...dates.slice(0, 2).map((d) => m[d] && dateText(m[d], fields[d]!.look)), ...told.map((x) => m[x] || `${fields[x]!.name}留白`)].filter(Boolean).join('、')}</span></li>
          ))}
          {made.length > 3 && <li className="hint">還有 {made.length - 3} 筆</li>}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !ready}>新增 {rows.length} 筆</button>
        </div>
      </form>
    </Dialog>
  )
}
