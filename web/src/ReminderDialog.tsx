import { useEffect, useState } from 'react'
import { emptyConfig, OPS, type Field, type Filter, type Table, type View, type ViewConfig } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useSide } from './phone.ts'
import { useAction } from './dialogs.tsx'
import { lowOf, usualDue } from './names.ts'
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

/** 要先約時間或跑流程的，一週前才提醒來不及。 */
const SLOW = /校驗|校正|合約|契約|續約|證照|執照|憑證|授權|保險/
const daysOf = (v: View | undefined, date: string) => v?.config.filters.find((f) => f.op === 'within' && f.field === date)?.value
const alike = (a: Filter, b: Filter) => a.field === b.field && a.op === b.op && a.value === b.value && a.than?.field === b.than?.field

/** 提醒就是一個存起來的篩選，另外在側欄顯示有幾筆。 */
export function ReminderDialog({ table, view, date: wanted, onClose, onCheck, onCreated }: { table: Table; /** 正在看的檢視；是提醒的話就改它。 */ view?: View; /** 先選好的日期。 */ date?: string; onClose: () => void; /** 改成約定多久確認一次整張表。 */ onCheck: (() => void) | null; onCreated: (id: string) => Promise<void> }) {
  const side = useSide()
  const api = useApi()
  const dates = table.fields.filter((f) => f.kind === 'date' || f.kind === 'datetime')
  const fillable = table.fields.filter((f) => !f.readonly && OPS[f.kind].includes('empty'))
  const people = table.fields.filter((f) => f.kind === 'person')
  const open = openOnly(table.fields)

  const low = lowOf(table.fields)
  const [level, setLevel] = useState(low?.level[0]!.name ?? '')
  const floor = low?.floor[0]!.name
  const [type, setType] = useState<'due' | 'missing' | 'low'>(low && !wanted ? 'low' : dates.length ? 'due' : 'missing')
  // 「截止日」「到期日」比「建立日期」更可能是要提醒的。
  const current = view?.config.remind ? view.config.filters.find((f) => f.op === 'within')?.field : undefined
  const [date, setDate] = useState(wanted ?? current ?? usualDue(dates)?.name ?? '')
  // 同一個日期已經有提醒時，多半是想改天數，不是要兩個。
  const [another, setAnother] = useState(false)
  const same = type === 'due' && !another ? [view, ...table.views].find((v) => v?.config.remind && daysOf(v, date) !== undefined) : undefined
  const [typed, setDays] = useState<string | null>(null)
  const days = typed ?? daysOf(same, date) ?? (SLOW.test(table.name + date) ? '30' : '7')
  const [missing, setMissing] = useState((people[0] ?? fillable[0])?.name ?? '')
  const [skipPicked, setSkipDone] = useState<boolean | null>(null)
  const skipDone = skipPicked ?? (!same || same.config.filters.some((f) => !!open && alike(f, open.filter)))
  const [minePicked, setMine] = useState<boolean | null>(null)
  const mine = minePicked ?? (!same || same.config.filters.some((f) => f.op === 'isMe'))

  const person = people.find((f) => type !== 'missing' || f.name !== missing)
  const config: ViewConfig = {
    ...emptyConfig(), remind: true, ...(same && { match: same.config.match }),
    filters: [
      type === 'due' ? { field: date, op: 'within', value: days.trim() } : type === 'low' ? { field: level, op: 'lt', than: { field: floor! } } : { field: missing, op: 'empty' },
      ...(open && skipDone ? [open.filter] : []),
      ...(person && mine ? [{ field: person.name, op: 'isMe' } as const] : []),
      // 自己另外加的條件要留著。
      ...(same?.config.filters.filter((f) => !(f.op === 'within' && f.field === date) && !(open && alike(f, open.filter)) && !(f.op === 'isMe' && f.field === person?.name)) ?? []),
    ],
    sorts: type === 'due' ? [{ field: date, desc: false }] : [],
  }
  const valid = type === 'due' ? /^\d{1,4}$/.test(days.trim()) : type === 'low' || !!missing
  // 先看現在有幾筆，才知道天數夠不夠。
  const asked = valid ? JSON.stringify(config) : ''
  const [now, setNow] = useState<{ asked: string; count: number; /** 七天內沒有時，一個月內有幾筆。 */ soon: number } | null>(null)
  useEffect(() => {
    if (!asked) return
    const abort = new AbortController(), c = JSON.parse(asked) as ViewConfig
    const count = (filters: Filter[]) => api.query(table.name, { match: c.match, filters, sorts: [], search: '', offset: 0, limit: 1 }, abort.signal).then((p) => p.total)
    const timer = setTimeout(async () => {
      try {
        const n = await count(c.filters)
        setNow({ asked, count: n, soon: n || type !== 'due' || Number(days) >= 30 ? 0 : await count(c.filters.map((f) => (f.op === 'within' ? { ...f, value: '30' } : f))) })
      } catch { /* 只是先看看，算不出來也能設定。 */ }
    }, 200)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table.name, asked])
  const { error, busy, run } = useAction(async () => {
    if (same) {
      await api.updateView(same.id, { config: { ...same.config, filters: config.filters } })
      return onCreated(same.id)
    }
    const name = type === 'due' ? `快到期的${table.name}` : type === 'low' ? `該補的${table.name}` : `沒填${missing}的${table.name}`
    // 同一張表有兩個日期要提醒時，名稱要分得出是哪一個。
    const which = config.filters[0]?.field, taken = (n: string) => table.views.some((v) => v.name === n)
    await onCreated((await api.createView(table.name, 'grid', taken(name) && which ? `${name}（${which}）` : name, config)).id)
  }, onClose)

  return (
    <Dialog use="remind" title={`提醒「${table.name}」裡要處理的資料`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">設定好後，每次打開 tabloom，{side}都會顯示有幾筆。其他成員也看得到。</p>
        <fieldset className="choices-list">
          <legend>要提醒什麼？</legend>
          <label className="toggle"><input type="radio" name="type" checked={type === 'due'} disabled={!dates.length} onChange={() => setType('due')} />
            快到期或已經過期的{!dates.length && <span className="hint">（這張表沒有日期欄位）</span>}</label>
          {low && <label className="toggle"><input type="radio" name="type" checked={type === 'low'} onChange={() => setType('low')} />低於「{floor}」的</label>}
          <label className="toggle"><input type="radio" name="type" checked={type === 'missing'} disabled={!fillable.length} onChange={() => setType('missing')} />漏填的</label>
          {onCheck && <p className="hint">想要每個月或每一季提醒你把整張表看過一遍？<button type="button" className="link" onClick={onCheck}>改用「定期確認內容」</button></p>}
        </fieldset>
        {type === 'due' ? (
          <>
            <label>依哪個日期<select value={date} onChange={(e) => setDate(e.target.value)}>{dates.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            <label>提前幾天提醒<input inputMode="numeric" className="num" value={days} onChange={(e) => setDays(e.target.value)} /></label>
            <div className="ideas" role="group" aria-label="常用的天數">{['7', '14', '30', '60'].map((d) => <button type="button" key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{d} 天前</button>)}</div>
          </>
        ) : type === 'low' ? <label>哪一欄是現在有多少<select value={level} onChange={(e) => setLevel(e.target.value)}>{low!.level.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
        : <label>哪個欄位沒填<select value={missing} onChange={(e) => setMissing(e.target.value)}>{fillable.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>}
        {open && <label className="toggle"><input type="checkbox" checked={skipDone} onChange={(e) => setSkipDone(e.target.checked)} />{open.text}</label>}
        {person && <label className="toggle"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />每個人只看到「{person.name}」是自己的</label>}
        {asked && now?.asked === asked && <p className="hint" role="status">這樣設定，現在有 {now.count.toLocaleString()} 筆要處理{now.count ? '' : now.soon ? `，30 天內有 ${now.soon.toLocaleString()} 筆` : type === 'due' ? '，快到時才會出現' : type === 'low' ? '，不夠時才會出現' : ''}。</p>}
        {same && <p className="notice" role="status">「{same.name}」已經在提醒這個日期，會直接改它。<button type="button" className="link" onClick={() => setAnother(true)}>另外建立一個</button></p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !valid}>{same ? '改好了' : '開始提醒'}</button>
        </div>
      </form>
    </Dialog>
  )
}
