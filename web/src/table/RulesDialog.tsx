import { useEffect, useState } from 'react'
import { emptyConfig, canBePeriod, canBeResource, canBeUnique, OPS, ruleText, type Field, type NewRule, type Row, type Rule, type RuleCheck, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, rowTitle } from '../ui/format.ts'
import { RETURN } from '../ui/names.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

interface Props {
  table: Table
  /** 從某個欄位打開時，先選好那個欄位。 */
  field?: Field
  /** 改好衝突的資料後回來，接著同一種規則。 */
  start?: NewRule['kind']
  onClose: () => void
  onDone: (message: string, undo?: () => Promise<unknown>) => Promise<void>
  /** 在表格上只看這幾筆。 */
  onShow: (rows: Row[], sortBy: string[], kind: NewRule['kind']) => void
}

const END = /結束|截止|歸還|退房|完成|迄|訖|到期|止$/

/** 猜最可能的開始與結束，通常不必再選。 */
function guessPeriod(fields: Field[]) {
  const pairs = ['datetime', 'date'].map((kind) => fields.filter((f) => f.kind === kind)).filter((x) => x.length > 1)
  const same = pairs[0]
  if (!same) return null
  const end = same.find((f, i) => i > 0 && END.test(f.name)) ?? same[1]!
  return { start: same.find((f) => f !== end && !END.test(f.name)) ?? same.find((f) => f !== end)!, end }
}

/** 去掉資料庫裡的名稱，只留規則的內容。 */
const bare = (r: Rule): NewRule => (r.kind === 'unique' ? { kind: r.kind, fields: r.fields } : { kind: r.kind, resource: r.resource, start: r.start, end: r.end, ...(r.open && { open: true }) })

export function RulesDialog({ table, field, start: resume, onClose, onDone, onShow }: Props) {
  const api = useApi()
  const periods = table.fields.filter(canBePeriod)
  const guess = guessPeriod(table.fields)
  const resources = table.fields.filter(canBeResource)
  const [kind, setKind] = useState<'unique' | 'overlap' | null>(resume ?? (field ? (canBePeriod(field) && guess ? 'overlap' : 'unique') : null))
  const [same, setSame] = useState<string[]>(field && canBeUnique(field) ? [field.name] : [])
  // null 是整張表只有一個；undefined 是還沒選。
  const [resource, setResource] = useState<string | null | undefined>(resources.find((f) => f.kind === 'link' || f.kind === 'select')?.name)
  const [start, setStart] = useState(guess?.start.name ?? '')
  const [end, setEnd] = useState(guess?.end.name ?? '')
  // 借出去的東西，還沒還就是還在用。
  const [open, setOpen] = useState(RETURN.test(guess?.end.name ?? ''))
  /** 正在改哪一條。 */
  const [was, setWas] = useState<Rule | null>(null)
  const edit = (r: Rule) => {
    setWas(r); setKind(r.kind)
    if (r.kind === 'unique') return setSame(r.fields)
    setResource(r.resource); setStart(r.start); setEnd(r.end); setOpen(!!r.open)
  }
  const ends = periods.filter((f) => f.name !== start && f.kind === periods.find((x) => x.name === start)?.kind)

  const rule: NewRule | null = kind === 'unique' ? (same.length ? { kind, fields: table.fields.map((f) => f.name).filter((n) => same.includes(n)) } : null)
    : kind === 'overlap' && resource !== undefined && ends.some((f) => f.name === end) ? { kind, resource, start, end, ...(open && { open }) } : null
  const key = JSON.stringify(rule)
  const [check, setCheck] = useState<{ key: string; result?: RuleCheck; error?: string } | null>(null)
  useEffect(() => {
    if (!rule) return
    const abort = new AbortController()
    api.checkRule(table.name, rule, abort.signal).then((result) => setCheck({ key, result }), (e: Error) => { if (!abort.signal.aborted) setCheck({ key, error: e.message }) })
    return () => abort.abort()
  }, [api, table, key])
  const checked = check?.key === key ? check : null
  const wrong = checked?.result ? checked.result.total + checked.result.reversed.total : 0

  const { error, busy, run } = useAction(async (action: () => Promise<unknown>, message: string, more?: () => Promise<string>, undo?: () => Promise<unknown>) => { await action(); await onDone(message + (more ? await more().catch(() => '') : ''), undo) }, onClose)

  /** 用他自己的一筆說明現在會擋下什麼，不必試著登記一次。 */
  const example = async (r: NewRule) => {
    if (r.kind !== 'overlap' || !r.open || !r.resource) return ''
    const { rows } = await api.query(table.name, { ...emptyConfig(), filters: [{ field: r.end, op: 'empty' }, { field: r.resource, op: 'notEmpty' }, { field: r.start, op: 'notEmpty' }], sorts: [{ field: r.start, desc: true }], search: '', limit: 1, offset: 0 })
    return rows[0] ? `。例如「${display(table.fields.find((f) => f.name === r.resource)!, rows[0])}」還沒填「${r.end}」，現在就不能再登記` : ''
  }

  return (
    <Dialog use="rule" title="避免重複或撞期" onClose={onClose}>
      {table.rules.length > 0 && (
        <ul className="rules">
          {table.rules.map((r) => (
            <li key={r.name}>
              <span>{ruleText(r)}{r.kind === 'overlap' && r.own && !r.open && !kind && <> <button className="link" onClick={() => { setKind('overlap'); setResource(r.resource); setStart(r.start); setEnd(r.end); setOpen(true) }}>還沒填「{r.end}」的也算</button></>}</span>
              {r.own ? <span className="row-actions">{was === r ? <span className="hint">正在修改</span> : <button className="link" aria-label={`修改規則：${ruleText(r)}`} onClick={() => edit(r)}>修改</button>}
                <button className="link" disabled={busy} aria-label={`移除規則：${ruleText(r)}`} onClick={() => run(() => api.deleteRule(table.name, r.name), `已移除規則：${ruleText(r)}`, undefined, () => api.addRule(table.name, bare(r)))}>移除</button></span>
                : <span className="hint">資料庫原本的設定</span>}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); if (rule) run(() => (was ? api.changeRule(table.name, was.name, rule) : api.addRule(table.name, rule)), `已開始檢查：${ruleText(rule)}，以後這樣登記會被擋下`, () => example(rule)) }}>
        <fieldset className="rule-kinds">
          <legend>{was ? '改成擋下什麼？' : table.rules.length ? '再加一條，要擋下什麼？' : '要擋下什麼？'}</legend>
          <label className="toggle"><input type="radio" name="kind" checked={kind === 'unique'} onChange={() => setKind('unique')} />
            <span>重複的資料<span className="hint">例如同一個編號登記兩次</span></span></label>
          <label className="toggle"><input type="radio" name="kind" checked={kind === 'overlap'} disabled={!guess} onChange={() => setKind('overlap')} />
            <span>重疊的時段<span className="hint">{guess ? '例如同一間會議室，同一時間有兩個人預約' : '需要「開始」和「結束」兩個日期或時間欄位'}</span></span></label>
        </fieldset>
        {kind === 'unique' && (
          <fieldset className="same">
            <legend>哪些欄位一樣，就算重複？</legend>
            <div className="field-choices">
              {table.fields.filter(canBeUnique).map((f) => (
                <label className="toggle" key={f.name}><input type="checkbox" checked={same.includes(f.name)}
                  onChange={(e) => setSame(e.target.checked ? [...same, f.name] : same.filter((n) => n !== f.name))} />{f.name}</label>
              ))}
            </div>
            <Hint>{same.length > 1 ? '勾選的欄位全部一樣，才算重複。' : '勾選好幾個時，全部一樣才算重複。'}空白的不算。</Hint>
          </fieldset>
        )}
        {kind === 'overlap' && (
          <>
            <label>什麼東西同一時間只能有一筆？
              <select value={resource === undefined ? '' : JSON.stringify(resource)} onChange={(e) => setResource(JSON.parse(e.target.value))}>
                {resource === undefined && <option value="" disabled>請選擇</option>}
                {resources.map((f) => <option key={f.name} value={JSON.stringify(f.name)}>同一個「{f.name}」</option>)}
                <option value="null">整張表（表裡登記的都是同一個東西）</option>
              </select>
            </label>
            <div className="pair">
              <label>開始<select value={start} onChange={(e) => {
                const next = periods.find((f) => f.name === e.target.value)!
                setStart(next.name)
                if (next.name === end || periods.find((f) => f.name === end)?.kind !== next.kind) setEnd(periods.find((f) => f !== next && f.kind === next.kind)?.name ?? '')
              }}>{periods.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
              <label>結束<select value={end} onChange={(e) => setEnd(e.target.value)}>
                {!ends.some((f) => f.name === end) && <option value="" disabled>沒有同類型的欄位</option>}
                {ends.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            </div>
            {end && <label className="toggle"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /><span>還沒填「{end}」的，也算還在使用中<span className="hint">（例如還沒歸還，就不能再借給別人）</span></span></label>}
            <Hint>{periods.find((f) => f.name === start)?.kind !== 'date' ? '前一筆結束的同時，下一筆可以開始。' : open ? `「${end}」那一天就可以再登記。` : '結束那一天也算使用中。'}{open ? `「${start}」空白的先不檢查。` : '有一格空白就先不檢查，還沒填結束的不會被擋下。'}</Hint>
          </>
        )}
        {rule && !checked && <p className="hint" role="status">正在檢查現有的資料…</p>}
        {rule && checked?.result && <Result table={table} rule={rule} check={checked.result} onShow={onShow} />}
        {(error || checked?.error) && <p className="error" role="alert">{error || checked?.error}</p>}
        <div className="actions">
          {wrong > 0 && <span className="hint why-not">先改好上面列的</span>}
          <button type="button" onClick={onClose}>{table.rules.length && !kind ? '關閉' : '取消'}</button>
          {kind && <button className="primary" disabled={busy || !checked?.result || wrong > 0 || (!!was && key === JSON.stringify(bare(was)))}>{was ? '儲存' : '開始擋下'}</button>}
        </div>
      </form>
    </Dialog>
  )
}

/** 現有資料的檢查結果。只列出來，由使用者決定怎麼改。 */
function Result({ table, rule, check, onShow }: { table: Table; rule: NewRule; check: RuleCheck; onShow: Props['onShow'] }) {
  const { total, groups, reversed } = check
  if (!total && !reversed.total) return <Hint className="notice" role="status">現有的資料都沒有問題，可以開始擋下。</Hint>
  const field = (name: string) => table.fields.find((f) => f.name === name)!
  const text = (row: Row, name: string) => display(field(name), row)
  const rows = [...new Map([...groups.flatMap((g) => g.rows), ...reversed.rows].map((r) => [r.id, r])).values()]
  const canShow = OPS[field(table.primaryKey!).kind].includes('is')
  return (
    <div className="notice warn" role="status">
      <strong>{[total && (rule.kind === 'unique' ? `有 ${total} 組資料重複` : `有 ${total} 筆和別人的時段重疊`), reversed.total && `有 ${reversed.total} 筆結束早於開始`].filter(Boolean).join('，')}</strong>
      <ul className="clashes">
        {groups.map((g, i) => (
          <li key={i}>{rule.kind === 'unique' ? `${rule.fields.map((n) => text(g.rows[0]!, n)).join('、')}：${g.count} 筆`
            : <>{rule.resource !== null && <strong>{text(g.rows[0]!, rule.resource)}</strong>}
              {g.rows.map((r) => <span key={r.id}><strong>{rowTitle(table, r)}</strong>，{text(r, rule.start)} {text(r, rule.end) ? `到 ${text(r, rule.end)}` : `起，還沒填「${rule.end}」`}</span>)}</>}</li>
        ))}
        {rule.kind === 'overlap' && reversed.rows.map((r) => <li key={r.id}><span><strong>{rowTitle(table, r)}</strong>，{text(r, rule.start)} 到 {text(r, rule.end)}</span></li>)}
      </ul>
      {canShow && <button type="button" onClick={() => onShow(rows, rule.kind === 'unique' ? rule.fields : [...(rule.resource === null ? [] : [rule.resource]), rule.start], rule.kind)}>
        到表格上看這 {rows.length} 筆</button>}
    </div>
  )
}
