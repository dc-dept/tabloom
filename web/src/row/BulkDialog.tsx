import { Fragment, useEffect, useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../../shared/types.ts'
import { adjusted, amountOf, digitsOf, type Adjust } from './adjust.ts'
import { FieldChoices } from '../view/Filters.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { display, rowTitle } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { ValueInput } from './ValueInput.tsx'
import { paidOff, settledBy } from '../ui/names.ts'
import { unitOf } from '../view/PrintSheet.tsx'
import { LOT_NAME, lotsOf, lotStart, lotText } from './lots.ts'

const MOVES: [Adjust['by'], string][] = [['day', '天'], ['week', '週'], ['month', '個月'], ['year', '年']]
const SIZES: [Adjust['by'], string][] = [['percent', '%'], ['amount', '（固定的數）']]
const DIGITS: [number, string][] = [[0, '整數'], [1, '小數 1 位'], [2, '小數 2 位'], [-1, '十位'], [-2, '百位']]

const start = (field: Field, rows: Row[]): Adjust => (field.kind === 'date' ? { by: 'year', amount: '', down: false } : { by: 'percent', amount: '', down: false, digits: digitsOf(rows.map((r) => r.values[field.name])) })
/** 原本就各不相同的數字與日期，多半是要一起加減；預設成都改一樣，很容易把整欄蓋掉。 */
const usual = (field: Field, rows: Row[]) =>
  (['number', 'date'].includes(field.kind) && new Set(rows.map((r) => r.values[field.name]).filter((v) => v !== null && v !== undefined && v !== '')).size > rows.length / 2 ? start(field, rows) : null)

type Lots = { size: string; start: string; together: string | null }
type Part = { field: Field; value: CellValue; label: string | null; how: Adjust | null; /** 照順序編號的，每一筆各是什麼。 */ each?: Map<string, string> | undefined }
const moved = (f: Field, { by, amount, down }: Adjust) => (f.kind === 'date' ? `往${down ? '前' : '後'}移 ${amount} ${MOVES.find(([k]) => k === by)![1]}` : `調${down ? '低' : '高'} ${amount}${by === 'percent' ? '%' : ''}`)

/** 把選取的每一筆，同樣的欄位改成一樣的內容，或照各自原本的數字與日期加減。 */
export function BulkDialog({ table, fields, rows, first, adding, settling = false, onClose, onSave }: {
  table: Table; fields: Field[]; rows: Row[]; /** 順手新增來編號的那一欄叫什麼。 */ adding?: string | undefined; /** 打開時就選好都繳清。 */ settling?: boolean | undefined; /** 從欄位的選單打開時，已經知道要改哪一欄。 */ first?: Field; onClose: () => void; /** kept 是各自調整：選取的那幾筆多半還要改別的欄位。 */
  onSave: (fields: Field[], update: { id: string; values: Record<string, CellValue>; expect?: Record<string, CellValue> }[], kept: boolean, /** 表裡還沒有、要先加上的那一欄。 */ added?: string) => Promise<void>
}) {
  const freshOf = (name: string) => ({ name, kind: 'text', pgType: 'text', readonly: false, primaryKey: false } as unknown as Field)
  const [start0] = useState(() => (adding ? freshOf(adding) : null))
  const [field, setField] = useState<Field | null>(first ?? start0)
  const [value, setValue] = useState<CellValue>(first?.kind === 'checkbox' ? true : null)
  const [label, setLabel] = useState<string | null>(null)
  const [how, setHow] = useState<Adjust | null>(first ? usual(first, rows) : null)
  /** 編號多半是同部門的坐在一起；一整欄都一樣或都不一樣的，排在一起沒有意義。 */
  const sorts = table.fields.filter((f) => ['select', 'person', 'link', 'text'].includes(f.kind) && !f.primaryKey && f.name !== table.labelField && !LOT_NAME.test(f.name) && (() => { const n = new Set(rows.map((r) => r.values[f.name] ?? '')).size; return n > 1 && n <= rows.length / 2 })())
  const canLot = (f: Field) => (f.kind === 'text' || (f.kind === 'number' && (LOT_NAME.test(f.name) || rows.every((r) => r.values[f.name] === null || r.values[f.name] === undefined)))) && rows.length > 1
  const lotsFor = (f: Field, old?: Lots | null): Lots => ({ size: old?.size ?? '', together: old ? old.together : /桌/.test(f.name) ? sorts.find((s) => /部門|單位|課別/.test(s.name))?.name ?? null : null, start: lotStart(f.name, f.kind === 'number') })
  const lotting = (f: Field) => (canLot(f) && LOT_NAME.test(f.name) && rows.every((r) => { const v = r.values[f.name]; return v === null || v === undefined || v === '' }) ? lotsFor(f) : null)
  const [lots, setLots] = useState<Lots | null>(first ? lotting(first) : start0 && lotting(start0))
  const size = lots && /^[1-9]\d{0,4}$/.test(lots.size.trim()) ? Number(lots.size) : 0
  const made = field && lots && size && /\d/.test(lots.start) && (field.kind !== 'number' || /^\d+$/.test(lots.start.trim())) ? lotsOf(rows, size, lots.together) : []
  const unit = unitOf(table), owed = settledBy(table.fields), [paying, setPaying] = useState(settling)
  const paid = paying && owed && field === owed.paid ? new Map(rows.flatMap((r) => { const more = Number(r.values[owed.owe.name] ?? 0); return more > 0 ? [[r.id!, paidOff(r, owed)] as const] : [] })) : undefined
  /** 人數還空著的，不知道該繳多少，不能說他繳清了。 */
  const unsure = paid ? rows.filter((r) => [null, undefined, ''].includes(r.values[owed!.owe.name] as null)).length : 0
  const each = paid ? (paid.size ? paid : undefined) : made.length ? new Map(made.flatMap((l, i) => l.map((r) => [r.id!, lotText(lots!.start.trim(), i)] as const))) : undefined
  const covered = lots && field ? rows.filter((r) => { const v = r.values[field.name]; return v !== null && v !== undefined && v !== '' }).length : 0
  const changesOf = (f: Field, by: Adjust) => rows.flatMap((r) => { const to = adjusted(r.values[f.name], by); return to === null || to === r.values[f.name] ? [] : [{ row: r, to }] })
  const changes = field && how ? changesOf(field, how) : []
  /** 還要一起改的另外幾欄；how 是照各自原本的內容加減。 */
  const [others, setOthers] = useState<Part[]>([])
  const said = others.map((o) => o.each ? `「${o.field.name}」照順序編號` : o.how ? `「${o.field.name}」${moved(o.field, o.how)}` : `「${o.field.name}」改成「${o.field.kind === 'checkbox' ? (o.value ? '是' : '否') : display(o.field, { ...rows[0]!, values: { [o.field.name]: o.value }, labels: { [o.field.name]: o.label } })}」`)
  /** 順手新增來做記號的那一欄，例如「這次續約」。 */
  const [fresh, setFresh] = useState<Field | null>(start0)
  const isNew = field !== null && field === fresh
  const nameNew = (name: string) => { const f = freshOf(name), was = lots && field && lots.start === lotStart(field.name, false); setFresh(f); setField(f); setLabel(null); setHow(null); if (lots ? was : LOT_NAME.test(name)) setLots(lotsFor(f, lots)) }
  const taken = isNew && table.fields.some((f) => f.name === field.name.trim())
  const [typing, setTyping] = useState(false), [going, setGoing] = useState(false)
  const { error, busy, run } = useAction(() => {
    const parts: Part[] = [...others, ...(field ? [{ field, value, label, how, each }] : [])]
    return onSave(parts.map((p) => p.field), rows.flatMap((r) => {
      const values: Record<string, CellValue> = {}, expect: Record<string, CellValue> = {}
      for (const { field: { name }, value, how, each } of parts) {
        if (each) { const to = each.get(r.id!); if (to !== undefined) { values[name] = to; if (settledBy(table.fields)?.paid.name === name) expect[name] = r.values[name] ?? null; else if (r.values[name] !== null && r.values[name] !== undefined) expect[name] = r.values[name]! } continue }
        if (!how) { values[name] = value; continue }
        const to = adjusted(r.values[name], how)
        if (to !== null && to !== r.values[name]) { values[name] = to; expect[name] = r.values[name]! }
      }
      return Object.keys(values).length ? [{ id: r.id!, values, ...(Object.keys(expect).length && { expect }) }] : []
    }), parts.some((p) => p.how || p.each), parts.find((p) => p.field === fresh)?.field.name)
  }, onClose)
  const left = fields.filter((f) => !others.some((o) => o.field === f))
  const pick = (f: Field) => { setField(f); setValue(f.kind === 'checkbox' ? true : null); setLabel(null); setPaying(false); setLots(lotting(f)); setHow(usual(f, rows)) }
  const canAdjust = field?.kind === 'number' || field?.kind === 'date'
  const blank = field && how && amountOf(how.amount) ? rows.filter((r) => { const v = r.values[field.name]; return v === null || v === undefined || v === '' }).length : 0
  // 名稱一樣的（例如好幾台筆電）加上編號，才核對得出是哪幾筆。
  const titles = rows.map((r) => rowTitle(table, r)), code = new Set(titles).size < rows.length
    ? table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && new Set(rows.map((r) => r.values[f.name]).filter(Boolean)).size === rows.length) : undefined
  const named = (r: Row) => rowTitle(table, r) + (code ? `（${display(code, r)}）` : '')
  const [up, down] = field?.kind === 'date' ? ['往後移', '往前移'] : ['調高', '調低']
  const empty = value === null || value === ''
  // 還沒有選項的欄位是直接打字：打完就能按，按下去先記成選項再一起改。
  const typedIn = typing && empty && field?.kind === 'select' && !field.options?.length
  useEffect(() => { if (going && !empty) { setGoing(false); run() } }, [going, empty])
  return (
    <Dialog title={paying ? `登記 ${rows.length} ${unit}繳清了` : start0 ? `替 ${rows.length} ${unit}編號` : `一起修改${first ? '' : '選取的'} ${rows.length} 筆`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (typedIn) setGoing(true); else run() }} onInput={(e) => { const box = e.target as HTMLInputElement; if (box.id === 'bulk-value') setTyping(!!box.value.trim()) }}>
        <p className="hint">{rows.slice(0, 5).map(named).join('、')}{rows.length > 5 && `，還有 ${rows.length - 5} 筆`}</p>
        {others.length > 0 && <ul className="next-list" aria-label="要改的欄位">{others.map((o, i) => <li key={o.field.name}><span>{said[i]}</span><button type="button" className="link" aria-label={`不改「${o.field.name}」`} onClick={() => { setOthers(others.filter((x) => x !== o)); if (o.field === fresh) setFresh(null) }}>不改了</button></li>)}</ul>}
        {!field ? <FieldChoices text={others.length ? '還要改哪一欄？' : '要改哪一欄？'} fields={left} onPick={pick} onNew={table.can.alter && !fresh ? () => { nameNew('標記'); setValue(null) } : undefined} /> : (
          <>
            {isNew ? <label>新欄位的名稱<input value={field.name} onChange={(e) => nameNew(e.target.value)} /></label> : <label>要改哪一欄
              <select value={field.name} onChange={(e) => pick(fields.find((f) => f.name === e.target.value)!)}>
                {left.map((f) => <option key={f.name}>{f.name}</option>)}
              </select>
            </label>}
            {taken && <p className="error" role="alert">已經有「{field.name.trim()}」這一欄，請換一個名稱。</p>}
            {(canAdjust || canLot(field)) && (
              <div className="ideas" role="group" aria-label="怎麼改">
                <button type="button" aria-pressed={!how && !lots && !paid} onClick={() => { setPaying(false); setHow(null); setLots(null) }}>都改成一樣</button>
                {canAdjust && <button type="button" aria-pressed={!!how && !lots && !paid} onClick={() => { setPaying(false); setLots(null); setHow(how ?? start(field, rows)) }}>{field.kind === 'date' ? '各自往後或往前移' : '各自調高或調低'}</button>}
                {canLot(field) && <button type="button" aria-pressed={!!lots && !paid} onClick={() => { setPaying(false); setHow(null); setLots(lots ?? lotsFor(field)) }}>照順序，每幾{unit}編一號</button>}
                {owed && field === owed.paid && <button type="button" aria-pressed={!!paid} onClick={() => { setLots(null); setHow(null); setPaying(true) }}>都繳清了</button>}
              </div>
            )}
            {paid ? (
              <>
                {paid.size > 0 ? <ul className="next-list" aria-label="改好的樣子">
                  {rows.filter((r) => paid.has(r.id!)).slice(0, 6).map((r) => <li key={r.id}><span className="ellipsis">{rowTitle(table, r)}</span><span><s>{display(field, r)}</s> → <b>{display(field, { ...r, values: { ...r.values, [field.name]: paid.get(r.id!)! } })}</b></span></li>)}
                  {paid.size > 6 && <li className="hint">還有 {paid.size - 6} 筆</li>}
                </ul> : unsure < rows.length && <Hint>{unsure ? '其他幾筆' : '選的這幾筆'}都已經繳清了。</Hint>}
                {unsure > 0 && <p className="error" role="status">有 {unsure} 筆算不出「{owed!.owe.name}」（有欄位還空著），沒有登記，請先補齊。</p>}
                {paid.size > 0 && <Hint>把「{owed!.owe.name}」補進「{field.name}」，補完就是 0。{rows.length - paid.size - unsure > 0 && `有 ${rows.length - paid.size - unsure} 筆本來就繳清了，不會動。`}</Hint>}
              </>
            ) : lots ? (
              <>
                <div className="adjust every">每<input className="num" inputMode="numeric" aria-label="每幾筆編一號" autoFocus value={lots.size} onChange={(e) => setLots({ ...lots, size: e.target.value })} />{unit}放一起，第一組寫成<input aria-label="第一組寫成" className="lot-start" value={lots.start} onChange={(e) => setLots({ ...lots, start: e.target.value })} /></div>
                <label>順序
                  <select value={lots.together ?? ''} onChange={(e) => setLots({ ...lots, together: e.target.value || null })}>
                    <option value="">照畫面上的順序</option>
                    {sorts.map((f) => <option key={f.name} value={f.name}>同「{f.name}」的排在一起</option>)}
                  </select>
                </label>
                {made.length > 0 && each && (
                  <ul className="next-list" aria-label="編好的樣子">
                    {made.map((l, i) => ({ l, i })).filter(({ i }) => i < 4 || i === made.length - 1).map(({ l, i }) => <Fragment key={i}>{i > 4 && i === made.length - 1 && <li className="hint">⋯ 中間還有 {i - 4} 組</li>}<li><b>{lotText(lots.start.trim(), i)}</b><span className="ellipsis">{l.length} {unit}：{rowTitle(table, l[0]!)}{l.length > 1 && ` 到 ${rowTitle(table, l.at(-1)!)}`}</span></li></Fragment>)}
                    <li className="hint">一共 {made.length.toLocaleString()} 組{made.at(-1)!.length < size && `，最後一組 ${made.at(-1)!.length} ${unit}`}</li>
                  </ul>
                )}
                {!/\d/.test(lots.start) && <Hint>第一組要有號碼，例如「第 1 組」，後面的才能接著編。</Hint>}
              </>
            ) : how ? (
              <>
                <div className="adjust">
                  <select aria-label="調整的方向" value={how.down ? 'down' : 'up'} onChange={(e) => setHow({ ...how, down: e.target.value === 'down' })}><option value="up">{up}</option><option value="down">{down}</option></select>
                  <input className="num" inputMode="decimal" aria-label="調整多少" autoFocus value={how.amount} onChange={(e) => setHow({ ...how, amount: e.target.value })} />
                  <select aria-label="單位" value={how.by} onChange={(e) => setHow({ ...how, by: e.target.value } as Adjust)}>{(field.kind === 'date' ? MOVES : SIZES).map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>
                  {'digits' in how && <label>算完四捨五入到
                    <select value={how.digits} onChange={(e) => setHow({ ...how, digits: Number(e.target.value) })}>
                      {(DIGITS.some(([d]) => d === how.digits) ? DIGITS : [...DIGITS, [how.digits, `小數 ${how.digits} 位`] as const]).map(([d, text]) => <option key={d} value={d}>{text}</option>)}
                    </select>
                  </label>}
                </div>
                {changes.length > 0 && (
                  <ul className="next-list" aria-label="改好的樣子">
                    {changes.slice(0, 6).map(({ row, to }) => <li key={row.id}><span className="ellipsis">{rowTitle(table, row)}</span><span><s>{display(field, row)}</s> → <b>{display(field, { ...row, values: { ...row.values, [field.name]: to } })}</b></span></li>)}
                    {changes.length > 6 && <li className="hint">還有 {changes.length - 6} 筆</li>}
                  </ul>
                )}
                {blank > 0 && <Hint>有 {blank} 筆的「{field.name}」是空白的，不會改。</Hint>}
                {amountOf(how.amount) && !changes.length && <Hint>照這樣算，沒有一筆會變。</Hint>}
              </>
            ) : <><label htmlFor="bulk-value">{rows.length} 筆的「{field.name}」都改成</label>
            <ValueInput key={isNew ? '' : field.name} id="bulk-value" field={field} value={value} label={label} autoFocus onChange={(v, l) => { setValue(v); setLabel(l ?? null) }} /></>}
            {(left.length > 1 || isNew) && <button type="button" className="link" disabled={taken || (isNew && !field.name.trim()) || (lots || paid ? !each : how ? !changes.length : field.kind !== 'checkbox' && empty)} onClick={() => { setOthers([...others, { field, value, label, how, each }]); setField(null); setLots(null) }}>＋ 同時再改一欄</button>}
            {lots ? <p className={covered ? 'error' : 'hint'}>{covered ? `有 ${covered.toLocaleString()} 筆已經填了「${field.name}」，會被蓋掉。` : ''}編好可以按「復原」；之後有人加入或取消，再編一次就好。</p> : <Hint>原本的內容會被蓋掉，改完可以按「復原」。</Hint>}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {field && !isNew && !how && !lots && !paid && !others.length && field.kind !== 'checkbox' && empty && <button type="button" className="danger quiet" disabled={busy} onClick={run}>清空這一欄</button>}
          <button type="button" onClick={onClose}>取消</button>
          {(field || others.length > 0) && <button className="primary" disabled={busy || taken || (isNew && !field.name.trim()) || (field !== null && (lots || paid ? !each : how ? !changes.length : empty && !typedIn && field.kind !== 'checkbox'))}>改 {paid && !others.length ? paid.size : how && changes.length && !others.length ? changes.length : rows.length} 筆</button>}
        </div>
      </form>
    </Dialog>
  )
}
