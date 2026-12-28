import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { CellValue, Field } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { fromLocalInput, toLocalInput } from './format.ts'
import { isComposing } from './ui.tsx'

/** 直接在格子裡新增單選的選項；沒有權限時是 null。 */
export const AddOption = createContext<((field: Field, option: string) => Promise<void>) | null>(null)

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
      return <DateInput id={id} autoFocus={autoFocus} value={text} onChange={(v) => onChange(v || null)} />
    case 'datetime':
      return <input id={id} autoFocus={autoFocus} type="datetime-local" max="9999-12-31T23:59" value={toLocalInput(value)}
        onChange={(e) => onChange(fromLocalInput(e.target.value) || null)} />
    case 'select':
      return <SelectInput id={id} field={field} value={text} autoFocus={autoFocus} onChange={(v) => onChange(v || null)} />
    case 'link':
      return <LinkInput id={id} table={field.linkTable!} value={text} label={label ?? null} autoFocus={autoFocus} onChange={onChange} />
    default:
      return <input id={id} autoFocus={autoFocus} value={text} onChange={(e) => onChange(e.target.value)} />
  }
}

/** 接受 2026/12/1、12/1、今天等寫法；看不懂的原樣送出，由伺服器說明。 */
export function parseDate(text: string): string {
  const t = text.trim()
  const pad = (n: number | string) => String(n).padStart(2, '0')
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  if (t === '昨天') return day(-1)
  if (t === '今天') return day(0)
  if (t === '明天') return day(1)
  const m = /^(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t)
  return m ? `${m[1] ?? new Date().getFullYear()}-${pad(m[2]!)}-${pad(m[3]!)}` : t
}

function DateInput({ id, value, autoFocus, onChange }: { id?: string; value: string; autoFocus?: boolean; onChange: (value: string) => void }) {
  const [text, setText] = useState(value.replaceAll('-', '/'))
  const picker = useRef<HTMLInputElement>(null)
  return (
    <div className="date-input">
      <input id={id} autoFocus={autoFocus} placeholder="年/月/日" value={text} onChange={(e) => { setText(e.target.value); onChange(parseDate(e.target.value)) }} />
      <button type="button" className="icon" aria-label="從日曆挑選" tabIndex={-1} onClick={() => picker.current!.showPicker()}>▾</button>
      <input ref={picker} type="date" tabIndex={-1} aria-hidden max="9999-12-31" value={/^\d{4}-\d{2}-\d{2}$/.test(parseDate(text)) ? parseDate(text) : ''}
        onChange={(e) => { setText(e.target.value.replaceAll('-', '/')); onChange(e.target.value) }} />
    </div>
  )
}

interface Choice { id: string; label: string | null }

function SelectInput({ id, field, value, autoFocus, onChange }: {
  id?: string; field: Field; value: string; autoFocus?: boolean; onChange: (value: string) => void
}) {
  const addOption = useContext(AddOption)
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const choices: Choice[] = field.options!.filter((o) => o.toLowerCase().includes(q)).map((o) => ({ id: o, label: o }))
  const isNew = q !== '' && addOption !== null && !field.fixedOptions && !field.options!.some((o) => o.toLowerCase() === q)
  return (
    <Picker id={id} autoFocus={autoFocus} placeholder="挑選" text={value} search={search} onSearch={setSearch}
      choices={choices} empty={isNew ? null : field.options!.length || !addOption ? '沒有符合的選項' : '還沒有選項，直接打字就能新增'} clear={value ? '清除' : null}
      create={isNew ? { label: `＋ 新增選項「${search.trim()}」`, run: async () => { await addOption(field, search.trim()); onChange(search.trim()) } } : null}
      onPick={(c) => onChange(c?.id ?? '')} />
  )
}

function LinkInput({ id, table, value, label, autoFocus, onChange }: {
  id?: string; table: string; value: string; label: string | null; autoFocus?: boolean
  onChange: (value: CellValue, label?: string | null) => void
}) {
  const api = useApi()
  const [search, setSearch] = useState('')
  const [choices, setChoices] = useState<Choice[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.choices(table, search, abort.signal).then(
        (c) => { setChoices(c); setError('') },
        (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, search ? 150 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, open, search, table])

  return (
    <Picker id={id} autoFocus={autoFocus} placeholder={`搜尋「${table}」`} text={value ? label || `#${value}` : ''} search={search} onSearch={setSearch}
      onOpen={setOpen} choices={choices} empty={error || '沒有符合的資料'} clear={value ? '清除連結' : null} create={null}
      onPick={(c) => onChange(c?.id ?? null, c?.label ?? null)} />
  )
}

/** 可以打字搜尋的下拉選單。 */
function Picker({ id, autoFocus, placeholder, text, search, choices, empty, clear, create, onSearch, onOpen, onPick }: {
  id?: string; autoFocus?: boolean; placeholder: string; text: string; search: string
  choices: Choice[] | null; empty: string | null; clear: string | null; create: { label: string; run: () => Promise<void> } | null
  onSearch: (search: string) => void; onOpen?: (open: boolean) => void; onPick: (choice: Choice | null) => void
}) {
  const [open, setOpenState] = useState(false)
  const [active, setActive] = useState(0)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const setOpen = (o: boolean) => { setOpenState(o); onOpen?.(o) }
  const items = choices ?? []
  const at = Math.min(active, items.length - 1 + (create ? 1 : 0))
  const pick = (choice: Choice | null) => { setOpen(false); onSearch(''); onPick(choice) }
  const add = () => { create!.run().then(() => { setOpen(false); onSearch('') }, (e: Error) => setError(e.message)) }

  return (
    <div className="link-input" ref={box} onBlur={(e) => { if (!box.current!.contains(e.relatedTarget)) { setOpen(false); onSearch('') } }}>
      <input id={id} role="combobox" aria-expanded={open} autoFocus={autoFocus} placeholder={open && text ? text : placeholder} value={open ? search : text}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(e) => { setOpen(true); setActive(0); onSearch(e.target.value) }}
        onKeyDown={(e) => {
          if (isComposing(e) || !open) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(at + 1, items.length - 1 + (create ? 1 : 0))) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(at - 1, 0)) }
          if (e.key === 'Enter' && (items[at] || create)) { e.preventDefault(); e.stopPropagation(); if (items[at]) pick(items[at]); else add() }
        }} />
      <span className="arrow" aria-hidden>▾</span>
      {open && (
        <ul className="choices" onPointerDown={(e) => e.preventDefault()}>
          {error && <li className="hint error">{error}</li>}
          {clear && !search && <li onClick={() => pick(null)} className="clear">{clear}</li>}
          {items.map((c, i) => <li key={c.id} aria-selected={i === at} onClick={() => pick(c)}>{c.label || `#${c.id}`}</li>)}
          {create && <li aria-selected={at === items.length} className="create" onClick={add}>{create.label}</li>}
          {choices && !items.length && empty && <li className="hint">{empty}</li>}
        </ul>
      )}
    </div>
  )
}
