import { useState } from 'react'
import { CONVERTIBLE, type ConvertPreview, type EditableKind, type Field, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { KIND_LABEL, KINDS } from './format.ts'
import { Dialog } from './ui.tsx'

interface Props {
  table: Table
  tables: Table[]
  /** null 表示新增欄位。 */
  field: Field | null
  onClose: () => void
  onDone: () => Promise<void>
}

export function FieldDialog({ table, tables, field, onClose, onDone }: Props) {
  const api = useApi()
  const [name, setName] = useState(field?.name ?? '')
  const [kind, setKind] = useState(field?.kind ?? 'text')
  const [options, setOptions] = useState<{ name: string; was?: string }[]>(() => field?.options?.map((o) => ({ name: o, was: o })) ?? [{ name: '' }])
  const linkable = tables.filter((t) => t.primaryKey)
  const [linkTable, setLinkTable] = useState(field?.linkTable ?? linkable[0]?.name ?? '')
  const [preview, setPreview] = useState<ConvertPreview | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const canConvert = !field || (!field.primaryKey && !field.readonly && !field.fixedOptions && CONVERTIBLE.includes(field.kind))
  const kinds = !field ? KINDS : canConvert ? KINDS.filter((k) => CONVERTIBLE.includes(k)) : [field.kind]
  const converting = field !== null && kind !== field.kind
  // 文字轉單選時選項由現有資料產生，不需要先輸入。
  const showOptions = kind === 'select' && !field?.fixedOptions && !converting

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    action().then(onDone).then(onClose, (e: Error) => { setError(e.message); setBusy(false) })
  }

  const chooseKind = (next: EditableKind) => {
    setKind(next)
    setPreview(null)
    setError('')
    if (field && next !== field.kind) api.previewConversion(table.name, field.name, next).then(setPreview, (e: Error) => setError(e.message))
  }

  const submit = () => run(() => {
    if (!field) {
      return api.addField(table.name, {
        name, kind: kind as EditableKind,
        ...(kind === 'select' && { options: options.map((o) => o.name) }),
        ...(kind === 'link' && { linkTable }),
      })
    }
    return api.changeField(table.name, field.name, {
      name,
      ...(converting && { kind: kind as EditableKind, acceptLoss: preview!.failing }),
      ...(showOptions && { options }),
    })
  })

  if (deleting) {
    return (
      <Dialog title={`刪除欄位「${field!.name}」？`} onClose={onClose}>
        <p>這個欄位裡的所有資料會一起刪除，無法復原。</p>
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
          <select value={kind} disabled={!canConvert} onChange={(e) => chooseKind(e.target.value as EditableKind)}>
            {kinds.map((k) => <option key={k} value={k} disabled={k === 'link' && !linkable.length}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        {kind === 'link' && (
          <label>連結到
            <select value={linkTable} disabled={!!field} onChange={(e) => setLinkTable(e.target.value)}>
              {linkable.map((t) => <option key={t.name}>{t.name}</option>)}
            </select>
          </label>
        )}
        {showOptions && (
          <fieldset>
            <legend>選項</legend>
            {options.map((o, i) => (
              <div className="option" key={i}>
                <input aria-label={`選項 ${i + 1}`} value={o.name} onChange={(e) => setOptions(options.with(i, { ...o, name: e.target.value }))} />
                <button type="button" className="icon" aria-label="移除選項" onClick={() => setOptions(options.toSpliced(i, 1))}>✕</button>
              </div>
            ))}
            <button type="button" className="link" onClick={() => setOptions([...options, { name: '' }])}>＋ 新增選項</button>
          </fieldset>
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
          <button className={converting && preview?.failing ? 'danger' : 'primary'} disabled={busy || !name.trim() || (converting && !preview)}>
            {!field ? '新增' : converting && preview?.failing ? `轉換並清空 ${preview.failing} 筆` : '儲存'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
