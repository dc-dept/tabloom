import { useState } from 'react'
import { canBeUnique, canLookUp, CONVERTIBLE, ruleFields, formulaKind, rollupOps, ruleText, type Formula, type Rollup, type RollupOp, type ConvertPreview, type EditableKind, type Field, type FieldKind, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { kindFromName, OptionsEditor, type Option } from './FieldEditor.tsx'
import { FormulaEditor, guessFormula, usable } from './FormulaEditor.tsx'
import { KIND_LABEL, KINDS, totalLabel } from './format.ts'
import { KIND_GIVES } from './gains.ts'
import { Dialog } from './ui.tsx'

/** 類型很多，依「怎麼填」分開比較好找。 */
const KIND_GROUPS: [string, FieldKind[]][] = [
  ['自己填', ['text', 'longtext', 'number', 'date', 'datetime', 'checkbox', 'other']], ['用挑的，不會打錯', ['select', 'multi', 'person', 'link', 'links']],
]

interface Props {
  table: Table
  tables: Table[]
  /** null 表示新增欄位。 */
  field: Field | null
  onClose: () => void
  onDone: () => Promise<void>
  /** 設定這個欄位不能重複；不能設定時是 null。 */
  onRules: ((field: Field) => void) | null
}

export function FieldDialog({ table, tables, field, onClose, onDone, onRules }: Props) {
  const api = useApi()
  const [name, setName] = useState(field?.name ?? '')
  // null 表示還沒選過，依名稱自動判斷。
  const [chosen, setChosen] = useState<EditableKind | 'other' | 'formula' | 'lookup' | 'rollup' | null>(field?.formula ? 'formula' : field?.rollup ? 'rollup' : field?.kind ?? null)
  // 新增欄位時，也可以從已經連結的表格帶出內容。
  const links = field ? [] : table.fields.flatMap((f) => {
    const from = tables.find((t) => t.name === f.linkTable)
    const fields = from ? showableIn(from).filter((x) => !table.fields.some((l) => l.lookup?.link === f.name && l.lookup.field === x.name)) : []
    return f.kind === 'link' && fields.length ? [{ link: f, fields }] : []
  })
  const named = links.find((l) => l.fields.some((f) => f.name === name.trim()))
  const [via, setVia] = useState<string | null>(null)
  const source = links.find((l) => l.link.name === via) ?? named
  // 也可以統計別張表有哪些資料連過來。
  const incoming = tables.flatMap((t) => t.fields.flatMap((f) => (f.linkTable === table.name && !f.lookup ? [{ table: t.name, link: f.name }] : [])))
  const [rollup, setRollup] = useState<Rollup | null>(field?.rollup ?? null)
  const operands = usable(table)
  const guessed = named ? 'lookup' : /(小計|金額|總價|總額|合計)$/.test(name.trim()) && operands.filter((f) => f.kind === 'number').length > 1 ? 'formula' : kindFromName(name.trim())
  const kind = chosen ?? guessed
  const [formula, setFormula] = useState<Formula | null>(() => field?.formula ?? (operands.length ? guessFormula(operands) : null))
  const [options, setOptions] = useState<Option[]>(() => field?.options?.map((o) => ({ name: o, was: o })) ?? [{ name: '' }])
  const linkable = tables.filter((t) => t.primaryKey)
  const [linkTable, setLinkTable] = useState(field?.linkTable ?? linkable[0]?.name ?? '')
  const [untouched] = useState<string[]>(() => table.fields.flatMap((f) => (field && f.lookup?.link === field.name ? [f.lookup.field] : [])))
  const [shown, setShown] = useState(untouched)
  const target = kind === 'link' ? tables.find((t) => t.name === linkTable) : undefined
  // 連結本身已經顯示對方的名稱。
  const showable = target ? showableIn(target) : []
  // 名稱剛好是對方的欄位時，直接替他勾好。
  const picked = source && shown === untouched && named === source ? [name.trim()] : shown
  const [preview, setPreview] = useState<ConvertPreview | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const toMany = field?.kind === 'link' && !field.readonly && !field.primaryKey
  const canConvert = !field || toMany || (!field.primaryKey && !field.readonly && !field.fixedOptions && CONVERTIBLE.includes(field.kind))
  const kinds = !field ? KINDS : toMany ? KINDS.filter((k) => k === 'link' || k === 'links') : canConvert ? KINDS.filter((k) => CONVERTIBLE.includes(k)) : [field.kind]
  const converting = field !== null && kind !== 'formula' && kind !== 'rollup' && kind !== field.kind
  // 文字轉單選時選項由現有資料產生，不需要先輸入。
  const showOptions = (kind === 'select' || kind === 'multi') && !field?.fixedOptions && !converting

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    action().then(onDone).then(onClose, (e: Error) => { setError(e.message); setBusy(false) })
  }

  const chooseKind = (value: string) => {
    const next = value.startsWith('lookup:') ? 'lookup' : value as EditableKind | 'formula'
    if (value.startsWith('rollup:')) {
      const from = incoming[Number(value.slice(7))]!
      setChosen('rollup')
      setRollup(from)
      if (!name.trim()) setName(`${from.table}筆數`)
      return
    }
    setChosen(next)
    if (next === 'lookup') { setVia(value.slice(7)); setShown([]); return }
    setPreview(null)
    setError('')
    if (field && next !== 'formula' && next !== 'links' && next !== field.kind) api.previewConversion(table.name, field.name, next).then(setPreview, (e: Error) => setError(e.message))
  }

  const submit = () => run(async () => {
    if (kind === 'lookup') {
      const now = table.fields.flatMap((f) => (f.lookup?.link === source!.link.name ? [f.lookup.field] : []))
      return api.setLookups(table.name, source!.link.name, [...now, ...picked])
    }
    if (kind === 'rollup') return api.saveRollup(table.name, name, rollup!, field?.name)
    if (kind === 'formula') return api.saveFormula(table.name, name, formula!, field?.name)
    if (!field) {
      await api.addField(table.name, {
        name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options.map((o) => o.name) }),
        ...((kind === 'link' || kind === 'links') && { linkTable }),
      })
      return kind === 'link' && shown.length ? api.setLookups(table.name, name.trim(), shown) : undefined
    }
    const saved = await api.changeField(table.name, field.name, {
      name,
      ...(converting && { kind: kind as EditableKind, acceptLoss: preview?.failing }),
      ...(showOptions && { options }),
    })
    return kind === 'link' ? api.setLookups(table.name, saved.name, shown) : undefined
  })

  if (deleting) {
    return (
      <Dialog title={`刪除欄位「${field!.name}」？`} onClose={onClose}>
        <p>{field!.formula || field!.rollup ? '這個欄位是算出來的，刪除後可以再建立一個。' : '這個欄位裡的所有資料會一起刪除，無法復原。'}{table.rules.filter((r) => ruleFields(r).includes(field!.name)).map((r) => `這條規則也會跟著移除：${ruleText(r)}。`)}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button onClick={() => setDeleting(false)}>取消</button>
          <button className="danger" disabled={busy} onClick={() => run(() => api.deleteField(table.name, field!.name))}>刪除欄位</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog use={field ? undefined : 'field'} title={field ? '編輯欄位' : '新增欄位'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit() }}>
        {(kind !== 'lookup' || !via) && <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>}
        <label>類型
          <select value={kind === 'rollup' ? `rollup:${incoming.findIndex((i) => i.table === rollup!.table && i.link === rollup!.link)}` : kind === 'lookup' ? `lookup:${source!.link.name}` : kind} disabled={!canConvert} onChange={(e) => chooseKind(e.target.value)}>
            {!field?.rollup && KIND_GROUPS.map(([label, list]) => [label, kinds.filter((k) => list.includes(k))] as const).filter(([, list]) => list.length).map(([label, list]) => (
              <optgroup key={label} label={label}>{list.map((k) => <option key={k} value={k} disabled={(k === 'link' || k === 'links') && !linkable.length}>{KIND_LABEL[k]}</option>)}</optgroup>
            ))}
            {(!field || field.rollup) && incoming.map((from, i) => <option key={i} value={`rollup:${i}`}>統計「{from.table}」（{incoming.some((x) => x !== from && x.table === from.table) ? `用「${from.link}」連過來的，` : ''}有幾筆、合計多少）</option>)}
            {links.map(({ link, fields }) => <option key={link.name} value={`lookup:${link.name}`}>帶出「{link.name}」的內容（{fields.slice(0, 3).map((f) => f.name).join('、')}{fields.length > 3 ? '…' : ''}）</option>)}
            {(field?.formula || (!field && formula)) && <option value="formula">自動計算（從其他欄位算出來）</option>}
          </select>
        </label>
        {!field && KIND_GIVES[kind as keyof typeof KIND_GIVES] && <p className="gives">{KIND_GIVES[kind as keyof typeof KIND_GIVES]}</p>}
        {kind === 'rollup' && <RollupEditor from={tables.find((t) => t.name === rollup!.table)!} value={rollup!} onChange={setRollup} />}
        {kind === 'formula' && formula && <FormulaEditor table={table} value={formula} onChange={setFormula} />}
        {(kind === 'link' || kind === 'links') && (
          <label>從哪張表挑選
            <select value={linkTable} disabled={!!field} onChange={(e) => { setLinkTable(e.target.value); setShown([]) }}>
              {linkable.map((t) => <option key={t.name}>{t.name}</option>)}
            </select>
          </label>
        )}
        {showable.length > 0 && <ShowFields from={linkTable} fields={showable} value={shown} onChange={setShown} />}
        {kind === 'lookup' && <ShowFields from={source!.link.linkTable!} fields={source!.fields} value={picked} onChange={setShown} />}
        {kind === 'person' && <p className="hint">可以挑選已經加入這個資料庫的同事。要挑選沒有 tabloom 帳號的人，請改用單選。</p>}
        {showOptions && <OptionsEditor options={options} onChange={setOptions} />}
        {field && !converting && table.rules.filter((r) => ruleFields(r).includes(field.name)).map((r) => <p className="hint" key={r.name}>規則：{ruleText(r)}</p>)}
        {field && onRules && canBeUnique(field) && !converting && <button type="button" className="link" onClick={() => onRules(field)}>避免重複或撞期…</button>}
        {converting && kind === 'links' && (
          <div className="notice" role="status">
            原本挑好的都會保留，之後每一筆可以再多挑幾個。改了以後不能再改回只挑一筆，不能用來分組，這個欄位以前的修改紀錄也不再顯示。
            {untouched.length > 0 && <strong>　從「{linkTable}」帶出來的{untouched.map((n) => `「${n}」`).join('、')}會移除，內容仍然在「{linkTable}」。</strong>}
          </div>
        )}
        {converting && preview && (preview.failing > 0 ? (
          <div className="notice warn" role="status">
            {preview.total} 筆資料中有 <strong>{preview.failing} 筆無法轉換</strong>，轉換後會變成空白，例如：
            {preview.samples.map((s) => `「${s}」`).join('、')}
          </div>
        ) : <div className="notice" role="status">{preview.total ? `${preview.total} 筆資料都可以轉換。` : '這個欄位還沒有資料，可以直接轉換。'}</div>)}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {field && !field.primaryKey && <button type="button" className="danger quiet" onClick={() => setDeleting(true)}>刪除欄位</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className={converting && preview?.failing ? 'danger' : 'primary'} disabled={busy || (kind === 'lookup' ? !picked.length : !name.trim()) || (kind === 'formula' && !formulaKind(table.fields, formula!)) || (converting && !preview && kind !== 'links')}>
            {!field ? '新增' : converting && preview?.failing ? `轉換並清空 ${preview.failing} 筆` : '儲存'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 連結本身已經顯示對方的名稱，不必再帶一次。 */
const showableIn = (from: Table) => from.fields.filter((f) => canLookUp(f) && f.name !== from.labelField)

function ShowFields({ from, fields, value, onChange }: { from: string; fields: Field[]; value: string[]; onChange: (value: string[]) => void }) {
  return (
    <fieldset className="show-fields">
      <legend>顯示「{from}」的哪些內容</legend>
      {fields.map((f) => (
        <label className="toggle" key={f.name}>
          <input type="checkbox" checked={value.includes(f.name)} onChange={(e) => onChange(e.target.checked ? [...value, f.name] : value.filter((n) => n !== f.name))} />{f.name}
        </label>
      ))}
      <p className="hint">選好是哪一筆「{from}」後，這些內容會自動帶出來。內容仍然在「{from}」，要修改請到那張表。</p>
    </fieldset>
  )
}

/** 統計連過來的資料：有幾筆，或某個欄位的合計。 */
function RollupEditor({ from, value, onChange }: { from: Table; value: Rollup; onChange: (value: Rollup) => void }) {
  const { total: _, ...via } = value
  return (
    <>
      <label>統計什麼
        <select value={value.total ? `${value.total.op}:${value.total.field}` : ''} onChange={(e) => {
          const [op, ...field] = e.target.value.split(':')
          onChange(op ? { ...via, total: { op: op as RollupOp, field: field.join(':') } } : via)
        }}>
          <option value="">有幾筆</option>
          {from.fields.flatMap((f) => rollupOps(f).map((op) => <option key={`${op}:${f.name}`} value={`${op}:${f.name}`}>{f.name}：{totalLabel(op, f.kind)}</option>))}
        </select>
      </label>
      <p className="hint">「{from.name}」新增或修改時會自動更新。</p>
    </>
  )
}
