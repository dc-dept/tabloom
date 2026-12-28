import { useEffect, useRef, useState } from 'react'
import type { CellValue, Field } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { fromLocalInput, toLocalInput } from './format.ts'
import { isComposing } from './ui.tsx'

interface Props {
  id?: string
  field: Field
  value: CellValue
  label?: string | null
  autoFocus?: boolean
  onChange: (value: CellValue, label?: string | null) => void
}

/** 依欄位類型顯示對應的輸入方式；格子編輯與單筆資料面板共用。 */
export function ValueInput({ id, field, value, label, autoFocus, onChange }: Props) {
  const text = value === null || value === undefined ? '' : String(value)
  switch (field.kind) {
    case 'longtext':
      return <textarea id={id} autoFocus={autoFocus} rows={4} value={text} onChange={(e) => onChange(e.target.value)} />
    case 'number':
      return <input id={id} autoFocus={autoFocus} inputMode="decimal" className="num" value={text} onChange={(e) => onChange(e.target.value)} />
    case 'checkbox':
      return <input id={id} autoFocus={autoFocus} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
    case 'date':
      return <input id={id} autoFocus={autoFocus} type="date" max="9999-12-31" value={text} onChange={(e) => onChange(e.target.value || null)} />
    case 'datetime':
      return <input id={id} autoFocus={autoFocus} type="datetime-local" max="9999-12-31T23:59" value={toLocalInput(value)}
        onChange={(e) => onChange(fromLocalInput(e.target.value) || null)} />
    case 'select':
      return (
        <select id={id} autoFocus={autoFocus} value={text} onChange={(e) => onChange(e.target.value || null)}>
          <option value=""></option>
          {text && !field.options!.includes(text) && <option value={text}>{text}（已移除的選項）</option>}
          {field.options!.map((o) => <option key={o}>{o}</option>)}
        </select>
      )
    case 'link':
      return <LinkInput id={id} table={field.linkTable!} value={text} label={label ?? null} autoFocus={autoFocus} onChange={onChange} />
    default:
      return <input id={id} autoFocus={autoFocus} value={text} onChange={(e) => onChange(e.target.value)} />
  }
}

function LinkInput({ id, table, value, label, autoFocus, onChange }: {
  id?: string; table: string; value: string; label: string | null; autoFocus?: boolean
  onChange: (value: CellValue, label?: string | null) => void
}) {
  const api = useApi()
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [choices, setChoices] = useState<{ id: string; label: string | null }[] | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.choices(table, search, abort.signal).then(
        (c) => { setChoices(c); setActive(0); setError('') },
        (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, search ? 150 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, open, search, table])

  const pick = (choice: { id: string; label: string | null } | null) => {
    setOpen(false)
    setSearch('')
    onChange(choice?.id ?? null, choice?.label ?? null)
  }

  return (
    <div className="link-input" ref={box} onBlur={(e) => { if (!box.current!.contains(e.relatedTarget)) setOpen(false) }}>
      <input id={id} role="combobox" aria-expanded={open} autoFocus={autoFocus} placeholder={`搜尋「${table}」`}
        value={open ? search : value ? label || `#${value}` : ''}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(e) => { setOpen(true); setSearch(e.target.value) }}
        onKeyDown={(e) => {
          if (isComposing(e) || !open || !choices) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(active + 1, choices.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, 0)) }
          if (e.key === 'Enter' && choices[active]) { e.preventDefault(); e.stopPropagation(); pick(choices[active]) }
        }} />
      {open && (
        <ul className="choices" onPointerDown={(e) => e.preventDefault()}>
          {error && <li className="hint">{error}</li>}
          {value && <li onClick={() => pick(null)} className="clear">清除連結</li>}
          {choices?.map((c, i) => (
            <li key={c.id} aria-selected={i === active} onClick={() => pick(c)}>{c.label || `#${c.id}`}</li>
          ))}
          {choices?.length === 0 && <li className="hint">沒有符合的資料</li>}
        </ul>
      )}
    </div>
  )
}
