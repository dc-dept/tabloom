import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CellValue, Field, Row, Table } from '../../shared/types.ts'
import { display, KIND_ICON, KIND_LABEL, rowTitle } from './format.ts'
import { Chip, isComposing } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

interface Props {
  table: Table
  fields: Field[]
  rows: Row[]
  offset: number
  onSave: (row: Row, field: Field, value: CellValue, label?: string | null) => void
  onOpen: (row: Row) => void
  onAddRow: () => void
  onAddField: () => void
  onEditField: (field: Field) => void
}

type Pos = { r: number; c: number }
type Edit = Pos & { value: CellValue; label?: string | null }

const WIDTH: Partial<Record<Field['kind'], number>> = { text: 200, longtext: 240, checkbox: 96, number: 128, date: 132, datetime: 190 }

export function Grid({ table, fields, rows, offset, onSave, onOpen, onAddRow, onAddField, onEditField }: Props) {
  const [sel, setSel] = useState<Pos | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  // finish() 移走焦點時會觸發輸入框的 blur，這時不能再存一次（按 Esc 時更不能存）。
  const finishing = useRef(false)
  const canEdit = table.can.update

  // 資料或欄位變少時，選取範圍跟著收回來。
  const pos = sel && rows.length && fields.length
    ? { r: Math.min(sel.r, rows.length - 1), c: Math.min(sel.c, fields.length - 1) } : null

  useLayoutEffect(() => {
    if (pos) grid.current?.querySelector(`[data-cell="${pos.r}-${pos.c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pos?.r, pos?.c])

  // 編輯中的那一筆若已不在畫面上（換頁、篩選），結束編輯。
  useEffect(() => { setEdit(null); setSel(null) }, [table.name, offset])

  const save = (at: Pos, value: CellValue, label?: string | null) => {
    const row = rows[at.r], field = fields[at.c]
    if (row && field && (row.values[field.name] ?? null) !== value) onSave(row, field, value, label)
  }

  const startEdit = (at: Pos, replace = false) => {
    const row = rows[at.r]!, field = fields[at.c]!
    if (!canEdit || field.readonly) return
    if (field.kind === 'checkbox') return save(at, row.values[field.name] !== true)
    setEdit({ ...at, value: replace ? '' : row.values[field.name] ?? null, label: row.labels[field.name] })
  }

  const finish = (commit: boolean, dr = 0, dc = 0, picked?: Edit) => {
    const e = picked ?? edit
    if (!e) return
    if (commit) save(e, e.value, e.label)
    setEdit(null)
    setSel({ r: Math.min(e.r + dr, rows.length - 1), c: Math.max(0, Math.min(e.c + dc, fields.length - 1)) })
    finishing.current = true
    grid.current?.focus({ preventScroll: true })
    finishing.current = false
  }

  const onGridKey = (e: React.KeyboardEvent) => {
    if (edit || !pos || e.target !== grid.current) return
    const move = (dr: number, dc: number) => {
      e.preventDefault()
      setSel({ r: Math.max(0, Math.min(pos.r + dr, rows.length - 1)), c: Math.max(0, Math.min(pos.c + dc, fields.length - 1)) })
    }
    const field = fields[pos.c]!
    switch (e.key) {
      case 'ArrowUp': return move(-1, 0)
      case 'ArrowDown': return move(1, 0)
      case 'ArrowLeft': return move(0, -1)
      case 'ArrowRight': return move(0, 1)
      // 到了邊界就讓 Tab 離開表格，鍵盤使用者才不會被困住。
      case 'Tab': {
        const next = pos.c + (e.shiftKey ? -1 : 1)
        return next < 0 || next >= fields.length ? undefined : move(0, e.shiftKey ? -1 : 1)
      }
      case 'Enter': case 'F2': e.preventDefault(); return startEdit(pos)
      case ' ':
        e.preventDefault()
        return field.kind === 'checkbox' ? startEdit(pos) : onOpen(rows[pos.r]!)
      case 'Delete': case 'Backspace':
        e.preventDefault()
        if (canEdit && !field.readonly) save(pos, field.kind === 'checkbox' ? false : null)
        return
    }
    // 直接打字就開始編輯。同步顯示輸入框，讓這次按鍵（包含中文輸入法）落在裡面。
    const typing = (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) || e.key === 'Process' || e.keyCode === 229
    if (typing && ['text', 'longtext', 'number', 'link'].includes(field.kind)) flushSync(() => startEdit(pos, true))
  }

  return (
    <div className="grid" ref={grid} tabIndex={0} role="grid" aria-label={table.name} aria-rowcount={rows.length} onKeyDown={onGridKey}
      onFocus={(e) => { if (e.target === grid.current && !sel && rows.length) setSel({ r: 0, c: 0 }) }}>
      <table>
        <colgroup>
          <col style={{ width: 64 }} />
          {fields.map((f) => <col key={f.name} style={{ width: WIDTH[f.kind] ?? 168 }} />)}
          <col style={{ width: 56 }} />
        </colgroup>
        <thead>
          <tr>
            <th className="rownum" aria-label="列號" />
            {fields.map((f) => (
              <th key={f.name}>
                <button disabled={!table.can.alter} onClick={() => onEditField(f)} title={`${KIND_LABEL[f.kind]}（${f.pgType}）`}>
                  <span className="kind" data-kind={f.kind} aria-hidden>{KIND_ICON[f.kind]}</span>
                  <span className="ellipsis">{f.name}</span>
                </button>
              </th>
            ))}
            <th className="add">{table.can.alter && <button onClick={onAddField} aria-label="新增欄位" title="新增欄位">＋</button>}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={row.id ?? r}>
              <td className="rownum">
                <span>{offset + r + 1}</span>
                <button onClick={() => onOpen(row)} aria-label={`打開「${rowTitle(table.labelField, row)}」`} title="打開這筆資料">⤢</button>
              </td>
              {fields.map((f, c) => {
                const editing = edit?.r === r && edit.c === c
                const selected = pos?.r === r && pos.c === c
                return (
                  <td key={f.name} data-cell={`${r}-${c}`} data-kind={f.kind} role="gridcell" aria-selected={selected}
                    className={`${selected ? 'selected' : ''} ${editing ? 'editing' : ''} ${f.readonly ? 'readonly' : ''}`}
                    onClick={() => {
                      if (editing) return
                      if (f.kind === 'checkbox') startEdit({ r, c })
                      setSel({ r, c })
                    }}
                    onDoubleClick={() => { if (!editing && f.kind !== 'checkbox') startEdit({ r, c }) }}>
                    {editing ? (
                      <div className="editor"
                        onBlur={(e) => { if (!finishing.current && !e.currentTarget.contains(e.relatedTarget)) { save(edit, edit.value, edit.label); setEdit(null) } }}
                        onKeyDown={(e) => {
                          if (isComposing(e)) return
                          if (e.key === 'Escape') { e.preventDefault(); finish(false) }
                          else if (e.key === 'Tab') { e.preventDefault(); finish(true, 0, e.shiftKey ? -1 : 1) }
                          else if (e.key === 'Enter' && !(f.kind === 'longtext' && e.shiftKey)) { e.preventDefault(); finish(true, 1) }
                        }}>
                        <ValueInput field={f} value={edit.value} label={edit.label} autoFocus
                          onChange={(value, label) => {
                            const next = { ...edit, value, label }
                            // 選單類型選好就算完成。
                            if (f.kind === 'link' || f.kind === 'select') finish(true, 0, 0, next)
                            else setEdit(next)
                          }} />
                      </div>
                    ) : <Cell field={f} row={row} />}
                  </td>
                )
              })}
              <td className="add" />
            </tr>
          ))}
        </tbody>
      </table>
      {table.can.insert && <button className="add-row" onClick={onAddRow}>＋ 新增一筆</button>}
    </div>
  )
}

function Cell({ field, row }: { field: Field; row: Row }) {
  const v = row.values[field.name]
  if (field.kind === 'checkbox') return <span className="check" data-on={v === true}>{v === true ? '✓' : ''}</span>
  const text = display(field, row)
  if (!text) return null
  if (field.kind === 'select') return <Chip field={field} value={text} />
  if (field.kind === 'link') return <span className="linked">{text}</span>
  return <span className="ellipsis">{text}</span>
}
