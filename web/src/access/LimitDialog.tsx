import { useEffect, useState } from 'react'
import { canMask, maskText } from '../../../shared/access/mask.ts'
import { ownsTable, formulaDepends, isBorrowed, opNeedsValue, type ColumnLimit, type Field, type Member, type MemberLimit, type RowLimit, type Table, type Row } from '../../../shared/types.ts'
import { account, databaseApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { A_KEY, Filters, isTeam } from '../view/Filters.tsx'
import { Eye, SeenAs } from '../account/SeenAs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const NONE: RowLimit = { match: 'all', filters: [] }
const HIDDEN: RowLimit = { ...NONE, hidden: true }

/** 沒有任何限制。 */
export const isOpen = ({ hidden, filters, columns }: RowLimit) => !hidden && !filters.length && !Object.keys(columns ?? {}).length
export const isComplete = ({ filters }: RowLimit) => filters.every((f) => !opNeedsValue(f.op) || !!f.value)
/** 可以用來決定看得到哪幾筆的欄位。 */
const choosable = (table: Table) => table.fields.filter((f) => !(f.primaryKey && f.readonly) && !isBorrowed(f) && !f.via)
/** 可以藏起來或遮住的欄位；從別處帶來的跟著原本那一欄。 */
export const closable = (table: Table) => table.fields.filter((f) => !f.primaryKey && !isBorrowed(f) && !f.cell)

/** 存好的設定。在 tabloom 之外刪掉的欄位不再列出來。 */
export function savedLimit(table: Table | undefined, saved: MemberLimit | undefined): RowLimit {
  if (!table || !saved) return NONE
  if (saved.hidden) return HIDDEN
  const rows = choosable(table), columns = Object.entries(saved.columns ?? {}).filter(([name]) => closable(table).some((f) => f.name === name))
  return { match: saved.match, filters: saved.filters.filter((f) => rows.some((x) => x.name === f.field)), ...(columns.length && { columns: Object.fromEntries(columns) }) }
}

/** 例如「看不到「薪資」，遮住「手機」」。 */
export function columnsText(columns: RowLimit['columns']) {
  const say = (as: ColumnLimit, text: string) => { const list = Object.entries(columns ?? {}).filter(([, v]) => v === as).map(([n]) => n); return !list.length ? '' : list.length > 2 ? `${text} ${list.length} 欄` : `${text}${list.map((n) => `「${n}」`).join('')}` }
  return [say('hide', '看不到'), say('mask', '遮住')].filter(Boolean).join('，')
}

/** 一張表開放哪幾筆、哪幾欄。同事與共用金鑰用同一套。 */
export function LimitFields({ database, table, limit, who, rowsOnly = false, preview, onChange }: {
  rowsOnly?: boolean; database: string; table: Table; limit: RowLimit; who: string; preview: (limit: RowLimit) => Promise<{ total: number; visible: number }>; onChange: (limit: RowLimit) => void
}) {
  const [count, setCount] = useState<{ total: number; visible: number } | string | null>(null)
  const complete = isComplete(limit), key = JSON.stringify({ match: limit.match, filters: limit.filters })
  useEffect(() => {
    setCount(null)
    if (!complete) return
    let current = true
    const timer = setTimeout(() => preview(JSON.parse(key)).then((c) => { if (current) setCount(c) }, (e: Error) => { if (current) setCount(e.message) }), 200)
    return () => { current = false; clearTimeout(timer) }
  }, [table.name, key, complete])
  const people = who === A_KEY || limit.filters.length ? [] : choosable(table).filter((f) => f.kind === 'person'), team = isTeam(who)
  /** 整個群組各看各的：筆數是大家加起來的。 */
  const each = team && limit.filters.some((f) => f.op === 'isMe')
  const it = who === A_KEY ? '拿到金鑰的程式' : '對方'
  return (
    <>
      {!rowsOnly && <ColumnLimits database={database} table={table} limit={limit} it={it} canEdit={who !== A_KEY} onChange={onChange} />}
      {!rowsOnly && <h3>看得到哪幾筆</h3>}
      {people.length > 0 && <div className="ideas" role="group" aria-label="只給看自己的">{people.map((f) => <button type="button" key={f.name} onClick={() => onChange({ ...limit, match: 'all', filters: [{ field: f.name, op: 'isMe' }] })}>{team ? '每個人只看自己的' : '只給看他自己的'}（照「{f.name}」）</button>)}</div>}
      <Filters text="現在每一筆都看得到。只想給其中幾筆的話，依哪個欄位決定？" fields={choosable(table)} value={limit} who={who} onChange={({ match, filters }) => onChange({ ...limit, match, filters })} />
      {typeof count === 'string' ? <p className="error" role="alert">{count}</p>
        : count && each ? <Hint className="notice" role="status">每個人只看得到自己的{count.visible < count.total ? <>，還有 <strong>{(count.total - count.visible).toLocaleString()} 筆</strong>分不出是誰的，他們都看不到</> : ''}。</Hint>
        : count && <Hint className="notice" role="status">{it}看得到 <strong>{count.visible.toLocaleString()} 筆</strong>，全部有 {count.total.toLocaleString()} 筆。</Hint>}
      {limit.filters.length > 0 && <Hint>不符合條件的資料，{it}完全看不到，也不會算進筆數與合計。之後新增或修改的資料會自動依條件判斷。</Hint>}
    </>
  )
}

/** 每一欄看得到、遮住一部分還是看不到。 */
function ColumnLimits({ database, table, limit, it, canEdit, onChange }: { database: string; table: Table; limit: RowLimit; it: string; canEdit: boolean; onChange: (limit: RowLimit) => void }) {
  const fields = closable(table), columns = limit.columns ?? {}, closed = Object.keys(columns).length
  // 欄位不多就直接攤開，免得先去按下面的條件，以為那是在選要藏的欄位。
  const [open, setOpen] = useState(closed > 0 || fields.length <= 8)
  // 用真的內容示範遮住以後的樣子。
  const [samples, setSamples] = useState<Record<string, string>>({})
  const [rows, setRows] = useState<Row[]>([])
  const masking = Object.values(columns).includes('mask')
  useEffect(() => {
    let current = true
    databaseApi(database).query(table.name, { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }).then(({ rows }) => {
      if (current) setRows(rows)
      if (current) setSamples(Object.fromEntries(fields.flatMap((f) => { const v = rows.map((r) => r.values[f.name]).find((v) => v !== null && v !== undefined && v !== ''); return v === undefined ? [] : [[f.name, String(v)]] })))
    }, () => {})
    return () => { current = false }
  }, [database, table.name])
  if (!fields.length) return null
  const set = (next: Record<string, ColumnLimit>) => { const { columns: _, ...rest } = limit; onChange(Object.keys(next).length ? { ...rest, columns: next } : rest) }
  const pick = (name: string, as: string) => { const { [name]: _, ...rest } = columns; set(as === 'show' ? rest : { ...rest, [name]: as as ColumnLimit }) }
  const used = (f: Field) => limit.filters.some((x) => x.field === f.name)
  const free = fields.filter((f) => !used(f))
  // 用藏起來的欄位算出來的，看得到結果就推得回去，所以會一起藏。
  const follows = fields.filter((f) => !columns[f.name] && (f.formula ? [...formulaDepends(table.fields, f.formula)].some((n) => columns[n]) : f.ai && columns[f.ai.from]))
  return (
    <details className="which" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>看得到哪些欄位：{closed ? columnsText(columns) : '每一欄都看得到'}（更改）</summary>
      {fields.length > 2 && <p><button type="button" className="link" onClick={() => set(closed ? {} : Object.fromEntries(free.map((f) => [f.name, 'hide' as const])))}>{closed ? '全部都給看' : '先全部藏起來，只開放要給的'}</button></p>}
      <ul className="column-limits">
        {fields.map((f) => (
          <li key={f.name} data-as={follows.includes(f) ? 'hide' : columns[f.name]}>
            <Eye as={follows.includes(f) ? 'hide' : columns[f.name] ?? 'show'} />
            <span className="ellipsis" title={f.name}>{f.name}</span>
            {columns[f.name] === 'mask' && samples[f.name] !== undefined && <span className="hint">會看到 {maskText(f.kind, samples[f.name]!)}</span>}
            {used(f) ? <span className="hint">下面用它決定看得到哪幾筆，所以要看得到</span> : follows.includes(f) ? <span className="hint">{f.ai ? `AI 看「${f.ai.from}」填的` : '用到藏起來的欄位'}，會一起看不到</span> : (
              <select aria-label={`「${f.name}」看不看得到`} value={columns[f.name] ?? 'show'} onChange={(e) => pick(f.name, e.target.value)}>
                <option value="show">看得到</option>
                {canMask(f.kind) && table.primaryKey && <option value="mask">遮住一部分</option>}
                <option value="hide">看不到</option>
              </select>
            )}
          </li>
        ))}
      </ul>
      {closed > 0 && !limit.filters.length && <SeenAs table={table} rows={rows} who={it} columns={{ ...columns, ...Object.fromEntries(follows.map((f) => [f.name, 'hide' as const])) }} />}
      {closed > 0 && (
        <Hint>
          {Object.values(columns).includes('hide') && `看不到的欄位，${it}連名稱都不會看到。`}
          {masking && `遮住的欄位只看得出有沒有填，不能搜尋、篩選或下載原文。`}
          {canEdit && table.can.update && '看不到全部欄位的人，不能修改這些欄位，也不能刪除整筆資料。'}之後新增的欄位先不給看，要給的話再到這裡打開。
        </Hint>
      )}
    </details>
  )
}

/** 替一位同事設定每張表看得到哪些資料。 */
export function LimitDialog({ database, member, tables, only = false, send, onDone, onClose }: {
  /** 回答別人的申請：只有這張表，存的時候一起同意。 */
  send?: (limit: RowLimit) => Promise<unknown>;
  /** 已經挑好是哪一張表，只要決定看得到哪幾筆。 */
  only?: boolean; database: string; member: Member; tables: Table[]; onDone: (text: string) => Promise<void>; onClose: () => void
}) {
  const [name, setName] = useState(member.limits[0]?.table ?? (tables.length === 1 ? tables[0]!.name : ''))
  const table = tables.find((t) => t.name === name)
  const saved = member.limits.find((l) => l.table === name)
  const [draft, setDraft] = useState<RowLimit | null>(null)
  const limit = draft ?? savedLimit(table, saved)
  const save = useAction(async () => {
    await (send ? send(limit) : account.setLimit(database, member.userId, name, limit))
    await onDone(`已存好 ${member.email} 看「${name}」的範圍。${limit.hidden ? '他看不到這張表。' : limit.filters.length || Object.keys(limit.columns ?? {}).length ? '馬上開始，他正開著的畫面也會換成新的範圍。' : '他看得到全部。'}`)
  }, onClose)
  const others = member.limits.filter((l) => l.table !== name).map((l) => `「${l.table}」`)

  const hint = (table: string) => { const l = member.limits.find((x) => x.table === table); return !l ? '' : l.hidden ? '（看不到）' : l.filters.length ? '（部分資料）' : '（部分欄位）' }

  return (
    <Dialog title={send ? `只給 ${member.email} 看「${name}」的一部分` : only ? `${member.email} 看得到「${name}」的哪幾筆` : `${member.email} 看得到哪些資料`} onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        {!only && !send && <label>哪一張表
          <select value={name} onChange={(e) => { setName(e.target.value); setDraft(null) }}>
            {!name && <option value="">請選擇</option>}
            {tables.map((t) => <option key={t.name} value={t.name}>{t.name}{hint(t.name)}{t.draft && '（草稿）'}</option>)}
          </select>
        </label>}
        {saved && !saved.active && <p className="error" role="alert">這個限制已經在 tabloom 之外被移除，對方現在看得到全部。再按一次「儲存」就會恢復。</p>}
        {table?.draft && <Hint className="notice">這張表還是草稿，變成正式後才照這裡設定的給看。</Hint>}
        {table && !ownsTable(table) && <p className="error">這張表不是用你的資料庫帳號建立的，不能設定。請資料庫管理者處理。</p>}
        {table && ownsTable(table) && (
          <>
            {!only && !send && <label className="toggle"><input type="checkbox" checked={!!limit.hidden} onChange={(e) => setDraft(e.target.checked ? HIDDEN : saved?.hidden ? NONE : null)} />完全不給看這張表</label>}
            {limit.hidden ? <Hint className="notice" role="status">對方看不到內容，但要建類似的表時會知道有「{name}」。那時只說表名、相近的欄位和找誰開放。其他表格裡連到它的欄位也不會出現。連名稱都要保密的，請留在草稿。</Hint> : <>
            <LimitFields key={name} rowsOnly={only} database={database} table={table} limit={limit} who={member.email} preview={(l) => account.previewLimit(database, member.userId, name, l)} onChange={setDraft} />
            </>}
          </>
        )}
        {!only && !send && <Hint>{others.length ? `${others.join('、')}也有限制；其他表格` : name ? '其他表格' : '沒有設定的表格'}與之後新增的表格，對方都看得到全部。還沒建立的表，在建立的時候就能選誰看不到。</Hint>}
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !table || !ownsTable(table) || !isComplete(limit) || (!draft && saved?.active !== false)}>{save.busy ? '儲存中…' : send ? '同意，只給看這些' : '儲存'}</button>
        </div>
      </form>
    </Dialog>
  )
}
