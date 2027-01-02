import { useEffect, useState } from 'react'
import type { Compared, Content, MeasureItem } from '../../../shared/measure/api.ts'
import type { Condition, Piece, Recipe, Result, Scope } from '../../../shared/measure/recipe.ts'
import { numberOf, valueOf } from '../../../shared/measure/say.ts'
import { canChartTotal, canDistinct, isComplete, type Filter, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { Filters } from '../view/Filters.tsx'
import { linkedNumbers, conditionText, filterFields, scopeText, timed, toCondition, TOTALS } from './measures.ts'

const isDay = (f: { kind: string }) => f.kind === 'date' || f.kind === 'datetime'

function Box({ tables, piece, value, changed }: { tables: Table[]; piece: Piece; value?: string | null; /** 和現在的不一樣。 */ changed?: boolean }) {
  const table = tables.find((t) => t.name === piece.table)
  const only = piece.filters.map((f) => conditionText(tables, table, f)).join(piece.match === 'any' ? '，或 ' : '，')
  return (
    <div className="piece" data-changed={changed || undefined}>
      <p><strong>{piece.table}</strong>{value != null && <span>{numberOf(value)}</span>}</p>
      <p>{piece.total === 'count' ? '筆數' : piece.total === 'distinct' ? `有幾種${piece.field}` : `${piece.with?.op === 'times' ? `${piece.field} × ${piece.with.field} 的` : piece.with ? `從${piece.with.field}到${piece.field}的` : piece.field}${TOTALS[piece.total]}${piece.with?.op === 'since' ? '天數' : ''}`}</p>
      <p className="hint">{only ? `只算${only}` : '全部都算'}{piece.date && `，照${piece.date}分月份`}</p>
      {changed && <mark>這裡改了</mark>}
    </div>
  )
}
const differs = (a: Piece, b: Piece) => [a.table, a.total, a.field, a.with?.op, a.with?.field, a.date, a.filters.length > 1 && a.match].join() !== [b.table, b.total, b.field, b.with?.op, b.with?.field, b.date, b.filters.length > 1 && b.match].join() || JSON.stringify(a.filters.map((f) => [f.field, f.op, f.value])) !== JSON.stringify(b.filters.map((f) => [f.field, f.op, f.value]))
/** 一份算法畫成一塊或兩塊。 */
export const RecipeBoxes = ({ tables, recipe: { first, then, percent }, was, pieces = [] }: { /** 標出和它不一樣的地方。 */ was?: Recipe; tables: Table[]; recipe: Recipe; pieces?: (string | null)[] }) => (
  <div className="pieces" data-two={!!then || undefined}>
    <Box tables={tables} piece={first} value={pieces[0]} changed={!!was && differs(was.first, first)} />
    {then && <><span className="piece-op" role="img" aria-label={then.op === 'minus' ? '減掉' : '除以'}>{then.op === 'minus' ? '−' : '÷'}</span><Box tables={tables} piece={then.piece} value={pieces[1]} changed={!!was && (was.then?.op !== then.op || differs(was.then.piece, then.piece))} /></>}
    {percent && <span className="hint">寫成百分比</span>}
  </div>
)

const newPiece = (table: Table): Piece => {
  const sum = table.fields.find((f) => !f.primaryKey && canChartTotal(f)), date = table.fields.find(isDay)
  return { table: table.name, total: sum ? 'sum' : 'count', ...(sum && { field: sum.name }), match: 'all', filters: [], ...(date && { date: date.name }) }
}

function PieceInputs({ label, tables, piece, onChange }: { label: string; tables: Table[]; piece: Piece; onChange: (p: Piece) => void }) {
  const table = tables.find((t) => t.name === piece.table)!, numbers = [...table.fields.filter((f) => !f.primaryKey && canChartTotal(f)), ...linkedNumbers(tables, table)], days = table.fields.filter(isDay)
  const kinds = table.fields.filter(canDistinct), spans = days.length > 1, { field, with: first, ...rest } = piece, each = numbers.filter((f) => f.name !== field)
  const pick = (total: Piece['total'], name: string | undefined) => {
    const day = days.some((f) => f.name === name)
    onChange(total === 'count' ? { ...rest, total } : total === 'distinct' ? { ...rest, total, field: name ?? kinds[0]!.name } : day ? { ...rest, total, field: name!, with: { op: 'since', field: days.find((f) => f.name !== name)!.name } } : { ...rest, total, field: name ?? numbers[0]?.name ?? '' })
  }
  const set = (total: Piece['total']) => pick(total, total === 'distinct' || (field !== undefined && piece.total !== 'distinct') ? field : numbers.length ? undefined : days.at(-1)!.name)
  return (
    <fieldset className="piece-inputs">
      <legend>{label}</legend>
      <div className="piece-row">
        <label>哪張表<select value={piece.table} onChange={(e) => onChange(newPiece(tables.find((t) => t.name === e.target.value)!))}>{tables.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>
        <label>怎麼算<select value={piece.total} onChange={(e) => set(e.target.value as Piece['total'])}>{(Object.keys(TOTALS) as Piece['total'][]).filter((t) => t === 'count' || (t === 'distinct' ? kinds.length : numbers.length || spans)).map((t) => <option key={t} value={t}>{TOTALS[t]}</option>)}</select></label>
        {field !== undefined && <label>哪一欄<select value={field} onChange={(e) => pick(piece.total, e.target.value)}>{(piece.total === 'distinct' ? kinds : numbers).map((f) => <option key={f.name}>{f.name}</option>)}{piece.total !== 'distinct' && spans && <optgroup label="算相差幾天">{days.map((f) => <option key={f.name}>{f.name}</option>)}</optgroup>}</select></label>}
        {first?.op === 'since' ? <label>從哪個日期起算<select value={first.field} onChange={(e) => onChange({ ...piece, with: { op: 'since', field: e.target.value } })}>{days.filter((f) => f.name !== field).map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
          : field !== undefined && piece.total !== 'distinct' && each.length > 0 && <label>每一筆先<select value={first?.field ?? ''} onChange={(e) => onChange({ ...rest, field, ...(e.target.value && { with: { op: 'times' as const, field: e.target.value } }) })}><option value="">直接算</option>{each.map((f) => <option key={f.name} value={f.name}>乘上{f.name}</option>)}</select></label>}
        <label>用哪個日期分月份<select value={piece.date ?? ''} onChange={(e) => { const { date: _, ...rest } = piece; onChange({ ...rest, ...(e.target.value && { date: e.target.value }) }) }}>{days.map((f) => <option key={f.name}>{f.name}</option>)}<option value="">不看日期</option></select></label>
      </div>
      <div className="piece-filters">
        {piece.filters.length > 0 && <span className="hint">只算符合的</span>}
        <Only tables={tables} table={table} match={piece.match} filters={piece.filters} onChange={(match, filters) => onChange({ ...piece, match, filters })} />
      </div>
    </fieldset>
  )
}
/** 只算符合條件的；還沒加時只有一個按鈕，不先列出全部的欄位。 */
export function Only({ tables, table, fields, match, filters, text = '＋ 只算符合條件的', onChange }: { tables: Table[]; table: Table; fields?: Table['fields']; match: Piece['match']; filters: Condition[]; text?: string; onChange: (match: Piece['match'], filters: Condition[]) => void }) {
  const [open, setOpen] = useState(filters.length > 0)
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>{text}</button>
  return <Filters plain text="看哪個欄位？" fields={fields ?? filterFields(tables, table, filters)} value={{ match, filters: filters as Filter[] }} onChange={(v) => { onChange(v.match, v.filters.map((f) => ({ field: f.field, op: f.op, ...(f.value !== undefined && { value: f.value }) }))); if (!v.filters.length) setOpen(false) }} />
}

const whole = (r: Recipe) => [r.first, ...(r.then ? [r.then.piece] : [])].every((p) => p.filters.every((f) => isComplete(f as Filter)))
const cleaned = (r: Recipe): Recipe => { const one = (p: Piece): Piece => ({ ...p, filters: p.filters.map((f) => toCondition(f as Filter)) }); return { ...r, first: one(r.first), ...(r.then && { then: { ...r.then, piece: one(r.then.piece) } }) } }

/** 同一組題目，現在和改了以後各算一次。 */
export function Tests({ tables, recipe, compared: { tests, worse }, unit }: { tables: Table[]; recipe: Recipe; compared: Compared; unit: string }) {
  if (!tests.length) return null
  const say = (v: string | null) => valueOf({ value: v, pieces: [] }, unit, recipe.percent)
  return (
    <div className="measure-tests">
      <p role="status" data-worse={worse > 0 || undefined}>{worse ? `有 ${worse} 題原本對，改了變錯` : tests.every((t) => t.right) ? `${tests.length} 題都對` : `${tests.filter((t) => t.right).length} / ${tests.length} 題對，沒有變差`}</p>
      <div className="measure-scroll"><table><thead><tr><th scope="col">題目</th><th scope="col">應該是</th><th scope="col">現在</th><th scope="col">改了以後</th></tr></thead>
        <tbody>{tests.map((t) => <tr key={t.id}><th scope="row">{scopeText(tables, recipe, t.scope)}</th><td>{say(t.expected)}</td><td>{t.wasRight ? '✓' : '✗'} {say(t.now)}</td><td data-worse={t.wasRight && !t.right || undefined}>{t.right ? '✓' : '✗'} {say(t.next)}</td></tr>)}</tbody></table></div>
    </div>
  )
}

/** 新增或改一個算法；一邊改，一邊看算出多少。 */
export function MeasureDialog({ tables, item, scope, onClose, onDone }: { tables: Table[]; /** 沒有就是新的。 */ item?: MeasureItem; scope: Scope; onClose: () => void; onDone: (id: string, state: 'saved' | 'asked' | 'new') => void }) {
  const api = useApi(), usable = tables.filter((t) => t.fields.length)
  const [name, setName] = useState(''), [recipe, setRecipe] = useState<Recipe>(item?.recipe ?? { first: newPiece(usable[0]!) })
  const [unit, setUnit] = useState(item?.unit ?? ''), [note, setNote] = useState(item?.note ?? ''), [also, setAlso] = useState(item?.also.join('、') ?? ''), [why, setWhy] = useState('')
  const [shown, setShown] = useState<{ result: Result; compared?: Compared } | null>(null), [cannot, setCannot] = useState('')
  const ready = whole(recipe), at = JSON.stringify(ready ? cleaned(recipe) : null), span = timed(recipe) ? scope : {}, when = JSON.stringify(span)
  const altered = !!item && at !== JSON.stringify(item.recipe)
  useEffect(() => {
    if (at === 'null') return
    let live = true
    const timer = setTimeout(() => {
      const r = JSON.parse(at) as Recipe, s = JSON.parse(when) as Scope
      (altered ? api.compareMeasure(item!.id, s, r).then((c) => ({ result: c.next, compared: c })) : api.previewMeasure(r, s).then(({ result }) => ({ result })))
        .then((x) => { if (live) { setShown(x); setCannot('') } }, (e: Error) => { if (live) { setShown(null); setCannot(e.message) } })
    }, 300)
    return () => { live = false; clearTimeout(timer) }
  }, [api, at, when, altered])
  const { error, busy, run } = useAction(async () => {
    const content: Content = { recipe: cleaned(recipe), unit: unit.trim(), note: note.trim(), also: also.split(/[、,，\n]/).map((w) => w.trim()).filter(Boolean) }
    if (!item) return onDone((await api.addMeasure({ ...content, name: name.trim() })).id, 'new')
    onDone(item.id, (await api.changeMeasure(item.id, { ...content, base: item.n, why: why.trim() })).state)
  }, onClose)
  const then = recipe.then, say = (r: Result) => valueOf(r, unit, recipe.percent)
  const second = (op: string) => {
    const { then: _, percent: __, ...rest } = recipe
    setRecipe(op === '' ? rest : { ...rest, then: { op: op === 'minus' ? op : 'over', piece: then?.piece ?? (op === 'minus' ? newPiece(usable.find((t) => t.name !== recipe.first.table) ?? usable[0]!) : { ...recipe.first, filters: [] }) }, ...(op === 'share' && { percent: true as const }) })
  }
  const direct = !item || item.can === 'change'
  return (
    <Dialog wide title={item ? `改「${item.name}」的算法` : '新增算法'} onClose={onClose}>
      <form className="measure-form" onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>只算這個資料庫裡的資料，不是公司的正式數字。</Hint>
        {!item && <label>這個數字叫什麼<input autoFocus maxLength={60} value={name} placeholder="例如：準時完成率" onChange={(e) => setName(e.target.value)} /></label>}
        <PieceInputs label="怎麼算" tables={usable} piece={recipe.first} onChange={(first) => { setRecipe({ ...recipe, first }); const days = first.with?.op === 'since'; if (days !== (recipe.first.with?.op === 'since')) setUnit(days && !unit ? '天' : !days && unit === '天' ? '' : unit) }} />
        <label className="measure-then">還要再算一步嗎<select aria-label="再怎麼算" value={recipe.percent ? 'share' : then?.op ?? ''} onChange={(e) => second(e.target.value)}><option value="">不用再算</option><option value="share">算占百分之幾</option><option value="minus">減掉另一個數字</option><option value="over">除以另一個數字</option></select></label>
        {then && <PieceInputs label={then.op === 'minus' ? '減掉' : recipe.percent ? '占這個數字的百分之幾' : '除以'} tables={usable} piece={then.piece} onChange={(piece) => setRecipe({ ...recipe, then: { ...then, piece } })} />}
        <div className="measure-preview" aria-live="polite">
          {!ready ? <span className="hint">條件還沒填完</span> : cannot ? <span className="error" role="alert">{cannot}</span> : !shown ? <span className="hint">計算中…</span>
            : <><span className="hint">{scopeText(tables, recipe, span)}</span>{shown.compared && altered && <><span>現在 {shown.compared.now ? say(shown.compared.now) : '算不出來'}</span><span aria-hidden>→</span></>}<strong>{say(shown.result)}</strong></>}
        </div>
        {shown?.compared && altered && <Tests tables={tables} recipe={recipe} compared={shown.compared} unit={unit} />}
        <div className="piece-row">
          {!recipe.percent && <label>單位<input maxLength={10} value={unit} placeholder="例如：小時、件" onChange={(e) => setUnit(e.target.value)} /></label>}
          <label>大家也叫它<input maxLength={600} value={also} placeholder="用頓號分開，例如：準時率、達成率" onChange={(e) => setAlso(e.target.value)} /></label>
        </div>
        <label>要注意什麼<input maxLength={1000} value={note} placeholder="例如：不含加班" onChange={(e) => setNote(e.target.value)} /></label>
        {item && <label>為什麼要改<input maxLength={300} value={why} onChange={(e) => setWhy(e.target.value)} /></label>}
        {!direct && <Hint>會先告訴負責人，決定之前大家看到的數字不變。</Hint>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !ready || !!cannot || !item && !name.trim()}>{!item ? '開始用' : direct ? '換成這個算法' : '提出修改'}</button>
        </div>
      </form>
    </Dialog>
  )
}
