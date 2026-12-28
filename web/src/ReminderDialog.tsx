import { useState } from 'react'
import { emptyConfig, OPS, type Field, type Filter, type Table, type ViewConfig } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'

/** 猜出怎樣算是做完了，做完的不必再提醒。 */
function openOnly(fields: Field[]): { text: string; filter: Filter } | null {
  for (const f of fields) {
    if (f.kind === 'checkbox' && /完成|結案|歸還|繳|付清|取消/.test(f.name)) return { text: `已勾選「${f.name}」的不用提醒`, filter: { field: f.name, op: 'isFalse' } }
    const done = f.kind === 'select' && f.options!.find((o) => /^(已|全部)?(完成|結案|歸還|結束|付清)/.test(o))
    if (done) return { text: `「${f.name}」是「${done}」的不用提醒`, filter: { field: f.name, op: 'isNot', value: done } }
  }
  return null
}

/** 提醒就是一個存起來的篩選，另外在側欄顯示有幾筆。 */
export function ReminderDialog({ table, date: wanted, onClose, onCreated }: { table: Table; /** 先選好的日期。 */ date?: string; onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const api = useApi()
  const dates = table.fields.filter((f) => f.kind === 'date' || f.kind === 'datetime')
  const fillable = table.fields.filter((f) => !f.readonly && OPS[f.kind].includes('empty'))
  const people = table.fields.filter((f) => f.kind === 'person')
  const open = openOnly(table.fields)

  const [type, setType] = useState<'due' | 'missing'>(dates.length ? 'due' : 'missing')
  // 「截止日」「到期日」比「建立日期」更可能是要提醒的。
  const [date, setDate] = useState(wanted ?? (dates.find((f) => /截止|到期|期限|預計|歸還/.test(f.name)) ?? dates[0])?.name ?? '')
  const [days, setDays] = useState('7')
  const [missing, setMissing] = useState((people[0] ?? fillable[0])?.name ?? '')
  const [skipDone, setSkipDone] = useState(true)
  const [mine, setMine] = useState(true)
  const person = people.find((f) => type === 'due' || f.name !== missing)

  const { error, busy, run } = useAction(async () => {
    const config: ViewConfig = {
      ...emptyConfig(), remind: true,
      filters: [
        type === 'due' ? { field: date, op: 'within', value: days.trim() } : { field: missing, op: 'empty' },
        ...(open && skipDone ? [open.filter] : []),
        ...(person && mine ? [{ field: person.name, op: 'isMe' } as const] : []),
      ],
      sorts: type === 'due' ? [{ field: date, desc: false }] : [],
    }
    const name = type === 'due' ? `快到期的${table.name}` : `沒填${missing}的${table.name}`
    await onCreated((await api.createView(table.name, 'grid', name, config)).id)
  }, onClose)

  return (
    <Dialog use="remind" title={`提醒「${table.name}」裡要處理的資料`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">設定好後，每次打開 tabloom，左邊都會顯示有幾筆。其他成員也看得到。</p>
        <fieldset className="choices-list">
          <legend>要提醒什麼？</legend>
          <label className="toggle"><input type="radio" name="type" checked={type === 'due'} disabled={!dates.length} onChange={() => setType('due')} />
            快到期或已經過期的{!dates.length && <span className="hint">（這張表沒有日期欄位）</span>}</label>
          <label className="toggle"><input type="radio" name="type" checked={type === 'missing'} disabled={!fillable.length} onChange={() => setType('missing')} />漏填的</label>
        </fieldset>
        {type === 'due' ? (
          <>
            <label>依哪個日期<select value={date} onChange={(e) => setDate(e.target.value)}>{dates.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            <label>提前幾天提醒<input inputMode="numeric" className="num" value={days} onChange={(e) => setDays(e.target.value)} /></label>
          </>
        ) : <label>哪個欄位沒填<select value={missing} onChange={(e) => setMissing(e.target.value)}>{fillable.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>}
        {open && <label className="toggle"><input type="checkbox" checked={skipDone} onChange={(e) => setSkipDone(e.target.checked)} />{open.text}</label>}
        {person && <label className="toggle"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />每個人只看到「{person.name}」是自己的</label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || (type === 'due' ? !/^\d{1,4}$/.test(days.trim()) : !missing)}>開始提醒</button>
        </div>
      </form>
    </Dialog>
  )
}
