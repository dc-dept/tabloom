import { Hint } from '../ui/ui.tsx'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { formulaDepends, formulaFields, formulaKind, formulaOps, formulaText, isBorrowed, isShared, type Band, type Field, type FieldKind, type Formula, type FormulaOp, type FormulaSample, type FormulaStep, type Row, type Running, type Table } from '../../../shared/types.ts'
import { flushSync } from 'react-dom'
import { useApi } from '../api.ts'
import { companions, gapOf, grades, MEASURED, OWE_NAME, runningOf, shares, splitOf, zone } from '../ui/names.ts'
import { display, rowTitle } from '../ui/format.ts'

const OP_LABEL: Record<FormulaOp, string> = { '+': '＋ 加上', '-': '－ 減去', '*': '× 乘以', '/': '÷ 除以', to: '到哪一天，相差幾天' }
/** 日期可以算天數，也可以算幾個月、幾年。 */
type Way = Pick<FormulaStep, 'op' | 'unit'>
const wayOf = ({ op, unit }: FormulaStep): Way => ({ op, ...(unit && { unit }) })
const wayKey = ({ op, unit }: Way) => (unit ? `${op} ${unit}` : op)
const DATE_WAYS: [Way, string][] = [[{ op: 'to' }, '到哪一天，相差幾天'], [{ op: 'to', unit: 'month' }, '到哪一天，滿幾個月'], [{ op: 'to', unit: 'year' }, '到哪一天，滿幾年'], [{ op: '+' }, '＋ 加上幾天'], [{ op: '+', unit: 'month' }, '＋ 加上幾個月'], [{ op: '+', unit: 'year' }, '＋ 加上幾年'], [{ op: '-' }, '－ 減去幾天'], [{ op: '-', unit: 'month' }, '－ 減去幾個月']]
const stepWays = (kind: FieldKind): [Way, string][] => (kind === 'date' ? DATE_WAYS : formulaOps(kind).map((op) => [{ op }, opText(op, kind)]))
const opText = (op: FormulaOp, kind: FieldKind) => (kind === 'datetime' ? '到什麼時候，相差幾小時' : OP_LABEL[op])

/** 可以拿來計算的欄位；self 是正在修改的算式，不能用到它自己。 */
export const usable = (table: Table, self?: string) => {
  const fields = table.fields.filter((f) => formulaOps(f.kind).length > 0 && f.name !== self && !(self && f.formula && formulaDepends(table.fields, f.formula).has(self)) && !(f.primaryKey && f.readonly))
  return fields.filter((f) => f.kind !== 'datetime' || fields.some((x) => x !== f && x.kind === 'datetime'))
}

const careful = (f: Formula): Formula => (f.needAll === undefined && f.steps.some((s) => s.op === '-' && s.field) && formulaFields(f).some((n) => MEASURED.test(n)) ? { ...f, needAll: true } : f)

/** 最可能想算的：兩個數字相乘，或兩個日期相差幾天。 */
export function guessFormula(all: Field[]): Formula {
  const plain = all.filter((f) => !f.formula)
  const fields = plain.length ? plain : all
  const others = companions(all)
  const gap = gapOf(fields)
  if (gap) return gap.formula
  if (others) return { first: others.name, steps: [{ op: '+', number: '1' }] }
  const [a, b] = fields.filter((f) => f.kind === 'number')
  const price = fields.find((f) => f.kind === 'number' && /單價|價格|售價|定價|費率|時薪/.test(f.name))
  const count = price && fields.find((f) => f.kind === 'number' && f !== price && /數(?!字)/.test(f.name) && !/[天日月年]數/.test(f.name))
  const limit = fields.find((f) => f.kind === 'number' && !isBorrowed(f) && /預算|額度|上限|配額|名額|應[收付]/.test(f.name)), used = fields.find((f) => f !== limit && f.rollup?.total?.op === 'sum')
  if (limit && used) return { first: limit.name, steps: [{ op: '-', field: used.name }] }
  if (count) return { first: count.name, steps: [{ op: '*', field: price.name }] }
  if (a && b) return { first: a.name, steps: [{ op: '*', field: b.name }] }
  const [from, to] = fields.filter((f) => f.kind === 'date')
  if (from && to) return { first: from.name, steps: [{ op: 'to', field: to.name }] }
  // 「上次校驗日」加「校驗週期（月）」，就是下一次。
  const length = from && fields.find((f) => f.kind === 'number' && !isBorrowed(f) && /週期|間隔|期限|保固|效期|頻率|每隔/.test(f.name) && /[天日月年]/.test(f.name))
  if (from && length) return { first: from.name, steps: [{ op: '+', field: length.name, ...(/月/.test(length.name) ? { unit: 'month' as const } : /年/.test(length.name) ? { unit: 'year' as const } : {}) }] }
  const first = a ?? from ?? fields[0]!
  return { first: first.name, steps: [nextStep(fields, first)] }
}

/** 接在 from 後面的第一步；只有一個日期時，相差幾天是算到今天。 */
function nextStep(fields: Field[], from: Field, op?: FormulaOp): FormulaStep {
  const other = fields.findLast((f) => f.kind === from.kind && f !== from)
  const next = op ?? formulaOps(from.kind).find((o) => o !== 'to' || other)!
  return next === 'to' ? { op: next, ...(other ? { field: other.name } : { untilToday: zone() }) } : { op: next, number: '' }
}

/** 用挑選的方式組出算式，不必背函數。 */
export function FormulaEditor({ table, seen = [], self, value, onChange }: { table: Table; /** 畫面上正在看的那幾筆。 */ seen?: Row[] | undefined; self?: string; value: Formula; onChange: (value: Formula) => void }) {
  const update = onChange
  onChange = (next) => update(value.needAll !== undefined ? { ...next, needAll: value.needAll } : self ? next : careful(next))
  const api = useApi()
  const fields = usable(table, self)
  const [samples, setSamples] = useState<FormulaSample[] | string>([])
  const { first, steps } = value
  const start = fields.find((f) => f.name === first) ?? fields[0]!
  const kindOf = (name: string) => fields.find((f) => f.name === name)?.kind ?? 'number'
  const complete = formulaKind(table.fields, value) !== null
  const key = JSON.stringify(value)
  useEffect(() => {
    setSamples([])
    if (!complete) return
    let current = true
    const timer = setTimeout(() => api.previewFormula(table.name, JSON.parse(key)).then((s) => { if (current) setSamples(s) }, (e: Error) => { if (current) setSamples(e.message) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [api, table.name, key, complete])

  const setStep = (i: number, step: FormulaStep) => onChange({ first, steps: steps.with(i, step) })
  // 換成後面已經用到的那一欄，就是要對調。
  const setFirst = (name: string) => onChange({ first: name, steps: kindOf(name) === kindOf(first) ? steps.map((s) => (s.field === name ? { ...s, field: first } : s)) : [nextStep(fields, fields.find((f) => f.name === name)!)] })
  // 算到每一步之前是哪一種類型。
  const kinds = steps.map((_, i) => (steps.slice(0, i).some((s) => s.op === 'to') ? 'number' : kindOf(first)))
  const numbers = fields.filter((f) => f.kind === 'number')
  if (value.text) return <TextEditor table={table} seen={seen} self={self} value={value} samples={samples} complete={complete} onChange={update} />
  const how = value.share !== undefined ? 'split' : value.running ? 'run' : value.bands ? 'grade' : value.percent !== undefined ? 'share' : 'plain'
  const part = shares(fields), grade = grades(fields)
  const day = table.fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f)), money = numbers.find((f) => !f.formula) ?? numbers[0]
  const run: Formula | undefined = runningOf(table.fields) ?? (day && money && table.primaryKey ? { first: money.name, steps: [], running: { by: day.name } } : undefined)
  const last = steps.some((s) => s.op === 'to') ? 'number' : kindOf(first)
  const show = ({ row, kind, result }: FormulaSample) => {
    const field = (name: string) => table.fields.find((f) => f.name === name)!
    if (value.running) return `${display(field(value.running.by), row)} ${rowTitle(table, row)}：${[first, ...steps.map((s) => s.field!)].map((n, i) => (row.values[n] === null ? '' : `${i ? '－' : '＋'}${display(field(n), row)}`)).join(' ')} → 還有 ${display({ ...field(first), name: '', kind }, { id: null, values: { '': result }, labels: {} })}`
    if (value.share !== undefined) return `${rowTitle(table, row)}：${display(field(first), row)} → ${display({ ...field(first), name: '', kind }, { id: null, values: { '': result }, labels: {} })}`
    if (value.bands) return `${rowTitle(table, row)}：${display(field(first), row)} → ${result}`
    return `${rowTitle(table, row)}：${formulaText(value, (name) => display(field(name), row))} ＝ ${display({ ...field(first), name: '', kind }, { id: null, values: { '': result }, labels: {} })}${steps.length === 1 && steps[0]!.op === 'to' ? (steps[0]!.unit ? (steps[0]!.unit === 'year' ? ' 年' : ' 個月') : kindOf(first) === 'date' ? ' 天' : ' 小時') : ''}`
  }

  const users = self ? table.fields.filter((f) => f.formula && formulaDepends(table.fields, f.formula).has(self)).map((f) => `「${f.name}」`) : []

  const ways = [['plain', '相加減、乘除'], ...(part || how === 'share' ? [['share', '照比重算總分']] : []), ...(grade || how === 'grade' ? [['grade', '照數字分等級']] : []), ...(run || how === 'run' ? [['run', '一筆一筆往下累加']] : []), ...(table.primaryKey && splitOf(numbers) || how === 'split' ? [['split', '照比例分攤']] : [])] as const
  const result = (
    typeof samples === 'string' ? <p className="error" role="alert">{samples}</p> : complete && (
      <div className="notice" role="status">
        <strong>＝ {formulaText(value)}</strong>
        {samples.map((s) => <div key={s.row.id} className="hint">{show(s)}</div>)}
      </div>
    )
  )
  const chooser = ways.length > 1 && (
    <div className="in-out" role="group" aria-label="怎麼算">
      {ways.map(([w, text]) => <button key={w} type="button" aria-pressed={how === w} onClick={() => { if (w !== how) update(w === 'share' ? part! : w === 'grade' ? grade! : w === 'run' ? run! : w === 'split' ? splitOf(numbers)! : guessFormula(numbers.length ? numbers : fields)) }}>{text}</button>)}
    </div>
  )
  if (how === 'share') return <Shares fields={numbers} value={value} onChange={update}>{chooser}{result}{users.length > 0 && <p>{users.join('、')}用到這一欄，也會跟著重算。</p>}</Shares>
  if (how === 'run') return <Runs table={table} fields={numbers} value={value} onChange={update}>{chooser}{result}{users.length > 0 && <p>{users.join('、')}用到這一欄，也會跟著重算。</p>}</Runs>
  if (how === 'split') return (
    <div className="formula" role="group" aria-label="算式">
      {chooser}
      <div className="pair">
        <label>一共要分多少<input aria-label="一共要分多少" inputMode="decimal" placeholder="例如 128450" value={value.share} onChange={(e) => update({ ...value, share: e.target.value.replace(/[,，\s]/g, '') })} /></label>
        <label>照哪一欄的比例<select aria-label="照哪一欄的比例" value={first} onChange={(e) => update({ ...value, first: e.target.value })}>{numbers.filter((f) => !f.formula || !isShared(f.formula)).map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
      </div>
      {result}
      <Hint>加起來會剛好等於總數，四捨五入差的那一點算在最多的那一筆。下個月總數不一樣時，回來改這個數字就好。</Hint>
    </div>
  )
  if (how === 'grade') return <Grades fields={numbers} value={value} onChange={update}>{chooser}{result}</Grades>
  return (
    <div className="formula" role="group" aria-label="算式">
      {chooser}
      <select aria-label="從哪個欄位開始算" value={first} onChange={(e) => setFirst(e.target.value)}>
        {fields.map((f) => <option key={f.name}>{f.name}</option>)}
      </select>
      {steps.map((s, i) => {
        const kind = kinds[i]!
        const choices = fields.filter((f) => (s.op === 'to' ? f.kind === kind && f !== start : f.kind === 'number'))
        return (
          <div className="formula-step" key={i}>
            <select aria-label={`第 ${i + 1} 步怎麼算`} value={wayKey(s)} onChange={(e) => {
              const [{ op, unit }] = stepWays(kind).find(([w]) => wayKey(w) === e.target.value)!, { unit: _, ...rest } = s
              // 換成日期相差或天數時，後面的步驟不一定還適用。
              if ((op === 'to') === (s.op === 'to')) setStep(i, { ...rest, op, ...(unit && { unit }) })
              else onChange({ first, steps: [...steps.slice(0, i), { ...nextStep(fields, start, op), ...(unit && { unit }) }] })
            }}>
              {stepWays(kind).map(([w, text]) => <option key={wayKey(w)} value={wayKey(w)}>{text}</option>)}
            </select>
            <select aria-label={`第 ${i + 1} 步用什麼算`} value={s.field === undefined ? '' : `f${s.field}`} onChange={(e) => setStep(i, e.target.value ? { ...wayOf(s), field: e.target.value.slice(1), ...(s.field !== undefined && s.untilToday && { untilToday: s.untilToday }) } : s.op === 'to' ? { ...wayOf(s), untilToday: zone() } : { ...wayOf(s), number: '' })}>
              {choices.map((f) => <option key={f.name} value={`f${f.name}`}>{f.name}</option>)}
              <option value="">{s.op === 'to' ? '今天' : '固定的數字'}</option>
            </select>
            {s.number !== undefined && <input aria-label="固定的數字" inputMode="decimal" placeholder={kind === 'date' ? (s.unit === 'month' ? '幾個月' : s.unit ? '幾年' : '幾天') : s.op === '*' && /人數|數量|份數|位數/.test(first) ? '一份多少錢' : '例如 0.95'} value={s.number} onChange={(e) => setStep(i, { ...wayOf(s), number: e.target.value.trim() })} />}
            {s.op === 'to' && s.field !== undefined && <label className="toggle"><input type="checkbox" checked={s.untilToday !== undefined} onChange={(e) => setStep(i, { ...wayOf(s), field: s.field!, ...(e.target.checked && { untilToday: zone() }) })} />「{s.field}」還空白的，先算到今天</label>}
            {steps.length > 1 && <button type="button" className="icon" aria-label={`移除第 ${i + 1} 步`} onClick={() => {
              const rest = steps.toSpliced(i, 1)
              onChange({ first, steps: s.op === 'to' ? [nextStep(fields, start)] : rest })
            }}>✕</button>}
          </div>
        )
      })}
      {formulaOps(last).length > 0 && steps.length < 10 && <button type="button" className="link" onClick={() => onChange({ first, steps: [...steps, { op: '+', number: '' }] })}>＋ 再算一步</button>}
      {typeof samples === 'string' ? <p className="error" role="alert">{samples}</p> : (
        <div className="notice" role="status">
          <strong>＝ {formulaText(value)}</strong>
          {samples.map((s) => <div key={s.row.id} className="hint">{show(s)}</div>)}
        </div>
      )}
      {users.length > 0 && <p>{users.join('、')}用到這一欄，也會跟著重算。</p>}
      {kinds.some((k, i) => k === 'number' && steps[i]!.field && ['+', '-'].includes(steps[i]!.op)) && (
        <label className="toggle"><input type="checkbox" checked={!!value.needAll} onChange={(e) => update({ ...value, needAll: e.target.checked })} />有一格空白就先不算{value.needAll ? '' : '（現在空白當成 0）'}</label>
      )}
      <Hint>欄位的內容改變時會自動重算。乘除時有空白就不計算。</Hint>
    </div>
  )
}

/** 像寫訊息一樣打字，要換成每一筆內容的地方按一下欄位名稱。 */
function TextEditor({ table, seen, self, value, samples, complete, onChange }: { table: Table; seen: Row[]; self?: string | undefined; value: Formula; samples: FormulaSample[] | string; complete: boolean; onChange: (value: Formula) => void }) {
  const fields = table.fields.filter((f) => f.name !== self && f.kind !== 'other' && !(f.primaryKey && f.readonly) && !(self && f.formula && formulaDepends(table.fields, f.formula).has(self)))
  const numbers = fields.filter((f) => f.kind === 'number')
  const [text, setText] = useState(() => formulaText(value))
  const box = useRef<HTMLTextAreaElement>(null)
  const change = (next: string) => {
    setText(next)
    const parts = next.split(/(【[^【】]+】)/).filter(Boolean).map((p) => { const name = /^【(.+)】$/.exec(p)?.[1]; return fields.some((f) => f.name === name) ? { field: name! } : { text: p } })
    // 寫了還差多少錢，多半不必傳給已經繳清的人。
    const owe = parts.find((p) => p.field && numbers.some((f) => f.name === p.field) && OWE_NAME.test(p.field))?.field, had = value.text!.parts.some((p) => p.field === owe)
    onChange({ ...value, first: parts.find((p) => p.field !== undefined)?.field ?? '', text: { ...value.text!, parts, ...(owe && !had && value.text!.over === undefined && { over: owe }) } })
  }
  const put = (name: string) => {
    const el = box.current!, at = el.selectionStart, end = at + name.length + 2
    flushSync(() => change(`${text.slice(0, at)}【${name}】${text.slice(el.selectionEnd)}`))
    el.focus()
    el.setSelectionRange(end, end)
  }
  // 用眼前這幾筆當例子；看到別人的名字，會以為寫錯人。
  const mine = !complete ? [] : seen.flatMap((row) => { if (value.text!.over && !(Number(row.values[value.text!.over]) > 0)) return []; const said = value.text!.parts.map((p) => { if (p.field === undefined) return p.text!; const f = table.fields.find((x) => x.name === p.field)!; return f.kind === 'checkbox' ? (row.values[f.name] ? '是' : '否') : display(f, row) }); return row.id && !(value.needAll && said.includes('')) ? [{ id: row.id, text: said.join('') }] : [] }).slice(0, 2)
  const examples = mine.length ? mine : typeof samples === 'string' ? [] : samples.map((s) => ({ id: s.row.id!, text: s.result }))
  const wrong = [...text.matchAll(/【([^【】]+)】/g)].map((m) => m[1]!).find((n) => !fields.some((f) => f.name === n))
  return (
    <div className="formula" role="group" aria-label="算式">
      <label>要寫的文字<textarea ref={box} rows={4} maxLength={2000} value={text} onChange={(e) => change(e.target.value)} /></label>
      <p className="hint">每一筆不一樣的地方，按一下欄位放進去：</p>
      <div className="ideas" role="group" aria-label="放進哪個欄位">{fields.map((f) => <button type="button" key={f.name} onClick={() => put(f.name)}>＋ {f.name}</button>)}</div>
      {numbers.length > 0 && <label>哪幾筆要寫<select aria-label="哪幾筆要寫" value={value.text!.over ?? ''} onChange={(e) => { const { over: _, ...rest } = value.text!; onChange({ ...value, text: { ...rest, ...(e.target.value && { over: e.target.value }) } }) }}><option value="">每一筆都寫</option>{numbers.map((f) => <option key={f.name} value={f.name}>只寫「{f.name}」大於 0 的</option>)}</select></label>}
      {wrong && <p className="error" role="alert">沒有「{wrong}」這個欄位，會照原樣寫出來。請按上面的欄位名稱放進去。</p>}
      {!complete && <Hint>至少要放一個欄位，每一筆才會不一樣。</Hint>}
      {typeof samples === 'string' ? <p className="error" role="alert">{samples}</p> : examples.length > 0 && (
        <div className="notice" role="status"><strong>每一筆會寫成</strong>{examples.map((s) => <div key={s.id} className="said">{s.text}</div>)}</div>
      )}
      <label className="toggle"><input type="checkbox" checked={!!value.needAll} onChange={(e) => onChange({ ...value, needAll: e.target.checked })} />用到的欄位有空白的那一筆，先不寫</label>
      <Hint>內容改了，這段文字會自己跟著變。</Hint>
    </div>
  )
}

/** 每一項占百分之幾，加起來是 100%。 */
function Shares({ fields, value, onChange, children }: { fields: Field[]; value: Formula; onChange: (value: Formula) => void; children: ReactNode[] }) {
  const parts = [{ field: value.first, percent: value.percent }, ...value.steps]
  // 不要算的先留著打過的比重，勾回來時還在。
  const [all, setAll] = useState(() => fields.map((f) => { const p = parts.find((x) => x.field === f.name); return { name: f.name, on: !!p, percent: p?.percent ?? '' } }))
  const change = (next: typeof all) => {
    const [a, ...rest] = next.filter((p) => p.on)
    if (!a) return
    setAll(next)
    onChange({ ...value, first: a.name, percent: a.percent, steps: rest.map((p) => ({ op: '+', field: p.name, percent: p.percent })) })
  }
  const on = all.filter((p) => p.on)
  const sum = Math.round(on.reduce((n, p) => n + (Number(p.percent) || 0), 0) * 1e6) / 1e6
  /** 填完一格直接到下一格，中間的勾選框不用停。 */
  const hop = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key !== 'Tab' && e.key !== 'Enter') || e.shiftKey || e.nativeEvent.isComposing) return
    const boxes = [...e.currentTarget.closest('.formula')!.querySelectorAll<HTMLInputElement>('input[inputmode=decimal]')], next = boxes[boxes.indexOf(e.currentTarget) + 1]
    if (next) { e.preventDefault(); next.focus(); next.select() }
  }
  return (
    <div className="formula" role="group" aria-label="算式">
      {children[0]}
      <p className="hint">每一項占總分的百分之幾？<button type="button" className="link" onClick={() => onChange({ first: on[0]!.name, steps: on.slice(1).map((p) => ({ op: '+', field: p.name })), needAll: true })}>不分比重，直接加起來</button></p>
      {all.map((p, i) => (
        <div className="formula-step" key={p.name}>
          <label className="toggle share-name"><input type="checkbox" checked={p.on} onChange={(e) => change(all.with(i, { ...p, on: e.target.checked }))} />{p.name}</label>
          {p.on && <><input aria-label={`「${p.name}」占百分之幾`} inputMode="decimal" value={p.percent} onKeyDown={hop} onChange={(e) => change(all.with(i, { ...p, percent: e.target.value.replace(/[%％\s]/g, '') }))} />%</>}
        </div>
      ))}
      <p role="status" className={on.some((p) => Number(p.percent) < 0) || on.every((p) => p.percent) && sum !== 100 ? 'error' : 'hint'}>{on.some((p) => Number(p.percent) < 0) && '負的比重會倒扣分數。'}現在加起來 {sum}%{sum === 100 ? '，剛好' : sum < 100 ? `，還差 ${Math.round((100 - sum) * 1e6) / 1e6}%` : `，多了 ${Math.round((sum - 100) * 1e6) / 1e6}%`}</p>
      {children.slice(1)}
      <label className="toggle"><input type="checkbox" checked={!!value.needAll} onChange={(e) => onChange({ ...value, needAll: e.target.checked })} />有一項還沒填就先不算{value.needAll ? '' : '（現在空白當成 0 分）'}</label>
      <Hint>分數改了，總分會自動重算。</Hint>
    </div>
  )
}

/** 幾分以上是哪一級，由高到低比。 */
function Grades({ fields, value, onChange, children }: { fields: Field[]; value: Formula; onChange: (value: Formula) => void; children: ReactNode[] }) {
  const bands = value.bands!
  const set = (i: number, band: Partial<Band>) => onChange({ ...value, bands: bands.with(i, { ...bands[i]!, ...band }) })
  return (
    <div className="formula" role="group" aria-label="算式">
      {children[0]}
      <label>看哪一欄的數字<select aria-label="看哪一欄的數字" value={value.first} onChange={(e) => onChange({ ...value, first: e.target.value })}>{fields.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
      {bands.map((b, i) => (
        <div className="formula-step" key={i}>
          <input aria-label={`第 ${i + 1} 級從幾開始`} inputMode="decimal" placeholder="填多少" value={b.from} onChange={(e) => set(i, { from: e.target.value.trim() })} />
          <span>以上（含）是</span>
          <input aria-label={`第 ${i + 1} 級叫什麼`} placeholder="叫什麼" value={b.label} onChange={(e) => set(i, { label: e.target.value })} />
          {bands.length > 1 && <button type="button" className="icon" aria-label={`移除第 ${i + 1} 級`} onClick={() => onChange({ ...value, bands: bands.toSpliced(i, 1) })}>✕</button>}
        </div>
      ))}
      <div className="formula-step"><span>其他的都是</span><input aria-label="其他的叫什麼" placeholder="可以空著" value={value.below ?? ''} onChange={(e) => onChange({ ...value, below: e.target.value })} /></div>
      {bands.some((b, i) => i > 0 && b.from && bands[i - 1]!.from && Number(b.from) > Number(bands[i - 1]!.from)) && <p className="error" role="status">下面的比上面的還高，是不是填反了？會先看最高的那一級。</p>}
      {bands.length < 20 && <button type="button" className="link" onClick={() => onChange({ ...value, bands: [...bands, { from: '', label: '' }] })}>＋ 再加一級</button>}
      {children.slice(1)}
      <Hint>數字改了，等級會自動跟著變。還沒有數字的先空著。</Hint>
    </div>
  )
}

/** 一筆一筆往下算還有多少：加什麼、減什麼、照哪個日期。 */
function Runs({ table, fields, value, onChange, children }: { table: Table; fields: Field[]; value: Formula; onChange: (value: Formula) => void; children: ReactNode[] }) {
  const run = value.running!, out = value.steps[0]?.field ?? ''
  const numbers = fields.filter((f) => !f.formula?.running)
  const dates = table.fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && !f.formula?.running), kinds = table.fields.filter((f) => ['select', 'person', 'link', 'text'].includes(f.kind) && f.name !== table.labelField)
  const set = (next: Partial<Running>) => onChange({ ...value, running: { ...run, ...next } })
  return (
    <div className="formula" role="group" aria-label="算式">
      {children[0]}
      <div className="pair">
      <label>每一筆加上<select aria-label="每一筆加上" value={value.first} onChange={(e) => onChange({ ...value, first: e.target.value, steps: value.steps.filter((s) => s.field !== e.target.value) })}>{numbers.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
      <label>再減去<select aria-label="再減去" value={out} onChange={(e) => onChange({ ...value, steps: e.target.value ? [{ op: '-', field: e.target.value }] : [] })}><option value="">不用減</option>{numbers.filter((f) => f.name !== value.first).map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
      </div><div className="pair">
      <label>照哪個日期往下算<select aria-label="照哪個日期往下算" value={run.by} onChange={(e) => set({ by: e.target.value })}>{dates.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
      {kinds.length > 0 && <label>要不要分開算<select aria-label="要不要分開算" value={run.each ?? ''} onChange={(e) => set({ each: e.target.value || undefined })}><option value="">全部一起算</option>{kinds.map((f) => <option key={f.name} value={f.name}>每個「{f.name}」分開算</option>)}</select></label>}
      </div>
      <div className="formula-step"><span>一開始就有</span><input aria-label="一開始就有多少" inputMode="decimal" placeholder="沒有就空著" value={run.start ?? ''} onChange={(e) => set({ start: e.target.value.replace(/[,，\s]/g, '') || undefined })} /></div>
      {children.slice(1)}
      <Hint>同一天的照登記的先後。之後補登或改了前面的，後面會跟著重算。</Hint>
    </div>
  )
}
