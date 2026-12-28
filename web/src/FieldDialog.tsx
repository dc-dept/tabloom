import { useState } from 'react'
import { canBeUnique, canLookUp, CONVERTIBLE, ruleFields, formulaKind, ruleText, type Formula, type ConvertPreview, type EditableKind, type Field, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { kindFromName, OptionsEditor, type Option } from './FieldEditor.tsx'
import { FormulaEditor, guessFormula, usable } from './FormulaEditor.tsx'
import { KIND_LABEL, KINDS } from './format.ts'
import { Dialog } from './ui.tsx'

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
  const [chosen, setChosen] = useState<EditableKind | 'other' | 'formula' | null>(field?.formula ? 'formula' : field?.kind ?? null)
  const operands = usable(table)
  const guessed = /(小計|金額|總價|總額|合計)$/.test(name.trim()) && operands.filter((f) => f.kind === 'number').length > 1 ? 'formula' : kindFromName(name.trim())
  const kind = chosen ?? guessed
  const [formula, setFormula] = useState<Formula | null>(() => field?.formula ?? (operands.length ? guessFormula(operands) : null))
  const [options, setOptions] = useState<Option[]>(() => field?.options?.map((o) => ({ name: o, was: o })) ?? [{ name: '' }])
  const linkable = tables.filter((t) => t.primaryKey)
  const [linkTable, setLinkTable] = useState(field?.linkTable ?? linkable[0]?.name ?? '')
  const [shown, setShown] = useState<string[]>(() => table.fields.flatMap((f) => (field && f.lookup?.link === field.name ? [f.lookup.field] : [])))
  const target = kind === 'link' ? tables.find((t) => t.name === linkTable) : undefined
  // 連結本身已經顯示對方的名稱。
  const showable = target?.fields.filter((f) => canLookUp(f) && f.name !== target.labelField) ?? []
  const [preview, setPreview] = useState<ConvertPreview | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const canConvert = !field || (!field.primaryKey && !field.readonly && !field.fixedOptions && CONVERTIBLE.includes(field.kind))
  const kinds = !field ? KINDS : canConvert ? KINDS.filter((k) => CONVERTIBLE.includes(k)) : [field.kind]
  const converting = field !== null && kind !== 'formula' && kind !== field.kind
  // 文字轉單選時選項由現有資料產生，不需要先輸入。
  const showOptions = (kind === 'select' || kind === 'multi') && !field?.fixedOptions && !converting

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    action().then(onDone).then(onClose, (e: Error) => { setError(e.message); setBusy(false) })
  }

  const chooseKind = (next: EditableKind | 'formula') => {
    setChosen(next)
    setPreview(null)
    setError('')
    if (field && next !== 'formula' && next !== field.kind) api.previewConversion(table.name, field.name, next).then(setPreview, (e: Error) => setError(e.message))
  }

  const submit = () => run(async () => {
    if (kind === 'formula') return api.saveFormula(table.name, name, formula!, field?.name)
    if (!field) {
      await api.addField(table.name, {
        name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options.map((o) => o.name) }),
        ...(kind === 'link' && { linkTable }),
      })
      return kind === 'link' && shown.length ? api.setLookups(table.name, name.trim(), shown) : undefined
    }
    const saved = await api.changeField(table.name, field.name, {
      name,
      ...(converting && { kind: kind as EditableKind, acceptLoss: preview!.failing }),
      ...(showOptions && { options }),
    })
    return kind === 'link' ? api.setLookups(table.name, saved.name, shown) : undefined
  })

  if (deleting) {
    return (
      <Dialog title={`刪除欄位「${field!.name}」？`} onClose={onClose}>
        <p>{field!.formula ? '這個欄位是算出來的，刪除後可以再建立一個。' : '這個欄位裡的所有資料會一起刪除，無法復原。'}{table.rules.filter((r) => ruleFields(r).includes(field!.name)).map((r) => `這條規則也會跟著移除：${ruleText(r)}。`)}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button onClick={() => setDeleting(false)}>取消</button>
          <button className="danger" disabled={busy} onClick={() => run(() => api.deleteField(table.name, field!.name))}>刪除欄位</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog title={field ? '編輯欄位' : '新增欄位'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit() }}>
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>類型
          <select value={kind} disabled={!canConvert} onChange={(e) => chooseKind(e.target.value as EditableKind | 'formula')}>
            {kinds.map((k) => <option key={k} value={k} disabled={k === 'link' && !linkable.length}>{KIND_LABEL[k]}</option>)}
            {(field?.formula || (!field && formula)) && <option value="formula">自動計算（從其他欄位算出來）</option>}
          </select>
        </label>
        {kind === 'formula' && formula && <FormulaEditor table={table} value={formula} onChange={setFormula} />}
        {kind === 'link' && (
          <label>從哪張表挑選
            <select value={linkTable} disabled={!!field} onChange={(e) => { setLinkTable(e.target.value); setShown([]) }}>
              {linkable.map((t) => <option key={t.name}>{t.name}</option>)}
            </select>
          </label>
        )}
        {showable.length > 0 && (
          <fieldset className="show-fields">
            <legend>同時顯示「{linkTable}」的哪些內容</legend>
            {showable.map((f) => (
              <label className="toggle" key={f.name}>
                <input type="checkbox" checked={shown.includes(f.name)} onChange={(e) => setShown(e.target.checked ? [...shown, f.name] : shown.filter((n) => n !== f.name))} />{f.name}
              </label>
            ))}
            <p className="hint">選好對象後會自動帶出來。內容仍然在「{linkTable}」，要修改請到那張表。</p>
          </fieldset>
        )}
        {kind === 'person' && <p className="hint">可以挑選已經加入這個資料庫的同事。要挑選沒有 tabloom 帳號的人，請改用單選。</p>}
        {showOptions && <OptionsEditor options={options} onChange={setOptions} />}
        {field && !converting && table.rules.filter((r) => ruleFields(r).includes(field.name)).map((r) => <p className="hint" key={r.name}>規則：{ruleText(r)}</p>)}
        {field && onRules && canBeUnique(field) && !converting && <button type="button" className="link" onClick={() => onRules(field)}>避免重複或撞期…</button>}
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
          <button className={converting && preview?.failing ? 'danger' : 'primary'} disabled={busy || !name.trim() || (kind === 'formula' && !formulaKind(table.fields, formula!)) || (converting && !preview)}>
            {!field ? '新增' : converting && preview?.failing ? `轉換並清空 ${preview.failing} 筆` : '儲存'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
