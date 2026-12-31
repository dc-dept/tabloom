import { useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../../shared/types.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, optionHue } from '../ui/format.ts'
import { Dialog } from '../ui/ui.tsx'

const MOST = 12
/** 可以用來分批的欄位：每一種都有好幾筆，例如部門。 */
export const groupers = (table: Table, field: Field, rows: Row[]) => table.fields.filter((f) => f.name !== field.name && ['select', 'person', 'link', 'text'].includes(f.kind) && !f.primaryKey && f.name !== table.labelField
  && (() => { const n = new Set(rows.map((r) => r.values[f.name] ?? '')).size; return n > 1 && n <= MOST && n <= rows.length / 2 })())
/** 剛加好、整欄還空著的單選，最適合一次填好。 */
export const canFill = (field: Field, rows: Row[]) => field.kind === 'select' && !field.readonly && (field.options?.length ?? 0) > 0 && (field.options?.length ?? 0) <= 8 && rows.length > 1 && rows.every((r) => (r.values[field.name] ?? '') === '')

/** 一次填好一整欄：全部一樣，或依部門這種欄位一組按一下。 */
export function FillDialog({ table, field, rows, onOther, onClose, onSave }: { table: Table; field: Field; rows: Row[]; /** 要加減、編號這類的，改用「一起修改」。 */ onOther: () => void; onClose: () => void; onSave: (update: { id: string; values: Record<string, CellValue> }[]) => Promise<void> }) {
  const ways = groupers(table, field, rows)
  const [by, setBy] = useState<Field | null>(ways.find((f) => /部門|單位|課別/.test(f.name)) ?? null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const groups = new Map<string, Row[]>()
  for (const r of rows) { const k = by ? display(by, r) : ''; groups.set(k, [...groups.get(k) ?? [], r]) }
  const update = [...groups].flatMap(([k, list]) => (picked[k] ? list.map((r) => ({ id: r.id!, values: { [field.name]: picked[k]! } })) : []))
  const { error, busy, run } = useAction(() => onSave(update), onClose)
  const swap = (f: Field | null) => { setBy(f); setPicked({}) }
  return (
    <Dialog wide title={`一次填好「${field.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {ways.length > 0 && <div className="way" role="group" aria-label="怎麼填">
          <button type="button" aria-pressed={!by} onClick={() => swap(null)}>全部一樣</button>
          {ways.slice(0, 3).map((f) => <button type="button" key={f.name} aria-pressed={by === f} onClick={() => swap(f)}>依「{f.name}」</button>)}
        </div>}
        <ul className="fill-groups">
          {[...groups].sort((a, b) => b[1].length - a[1].length).map(([k, list]) => (
            <li key={k} data-done={!!picked[k] || undefined}>
              <span><strong>{by ? k || '空白' : `全部 ${rows.length.toLocaleString()} 筆`}</strong>{by && <span className="hint">{list.length.toLocaleString()} 筆</span>}</span>
              <span className="option-pills" role="group" aria-label={k || '全部'}>
                {field.options!.map((o) => <button type="button" key={o} data-hue={optionHue(field, o)} aria-pressed={picked[k] === o} onClick={() => setPicked((p) => { const { [k]: was, ...rest } = p; return was === o ? rest : { ...rest, [k]: o } })}>{o}</button>)}
              </span>
            </li>
          ))}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" className="link" onClick={onOther}>用別的方式修改</button><button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !update.length}>{busy ? '儲存中…' : update.length ? `填好 ${update.length.toLocaleString()} 筆` : '填好'}</button></div>
      </form>
    </Dialog>
  )
}
