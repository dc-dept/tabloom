import { Fragment, useCallback, useEffect, useState } from 'react'
import { FREE_ROWS, KEY_DAYS, type CellValue, type Change, type Field, type FieldEdit, isBorrowed, type Row, type Database, type KeyChange, type KeyPreview, type KeySettings, type MemberKey, type Table } from '../../shared/types.ts'
import { TablePicker, Token } from './AccountsDialog.tsx'
import { account, useApi } from './api.ts'
import { RemoveButton } from './DatabaseDialogs.tsx'
import { useAction } from './dialogs.tsx'
import { textOf } from './RowHistory.tsx'
import { CODE_NAME } from '../../shared/csv.ts'
import { hosted } from './hosted.ts'
import { Dialog, isComposing, Hint } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = (at: string) => new Date(at).toLocaleDateString('zh-TW')
const lasts = (days: number) => (days === 365 ? '一年' : `${days} 天`)
export const canText = (k: Pick<MemberKey, 'write' | 'create'> & { confirm?: boolean }) => ['查', ...(k.write ? [`新增與修改${k.confirm ? '（每次先確認）' : ''}`] : []), ...(k.create ? ['建表'] : [])].join('、')
export const untilText = (k: MemberKey) => (new Date(k.expiresAt) < new Date() ? '已經到期' : `${day(k.expiresAt)} 到期`)
const what = (c: KeyChange) => (c.action === 'create' ? `建立了${c.table ? `「${c.table}」` : '一張表'}` : `在${c.table ? `「${c.table}」` : '看不到或已刪除的表格'}${c.action === 'insert' ? '新增' : '修改'} ${c.rows} 筆`)
const STATE: Record<KeyChange['state'], string> = { waiting: '等你確認', done: '', undone: '已復原', refused: '你沒有同意' }
const EMPTY: KeySettings = { name: '', tables: [], write: false, create: false, confirm: true }

/** 每個人都能開自己的金鑰，讓 AI 用自己的權限做事；能做什麼由本人勾選。 */
export function MyKeysDialog({ database, tables, onReview, onChanged, onClose }: { database: Database; tables: Table[]; onReview: (c: KeyChange) => void; onChanged: (table: string | null) => Promise<void>; onClose: () => void }) {
  const [data, setData] = useState<{ keys: MemberKey[]; changes: KeyChange[]; canCreate: boolean } | null>(null)
  const [form, setForm] = useState<KeySettings>(EMPTY)
  const [days, setDays] = useState(90)
  const [editing, setEditing] = useState<MemberKey | null>(null)
  const [shown, setShown] = useState<{ key: KeySettings; token: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState('')
  const load = useCallback(async () => setData(await account.myKeys(database.id)), [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const stop = () => { setEditing(null); setAdding(false); setForm(EMPTY) }
  const save = useAction(async () => {
    setMessage('')
    if (editing) {
      await account.changeMyKey(database.id, editing.id, form)
      setMessage(`已更改「${form.name.trim()}」，馬上生效。`)
    } else {
      const { token } = await account.addMyKey(database.id, form, days)
      if (hosted) setMessage(`「${form.name.trim()}」可以用了。平台上的 AI 助理替你做事時，就照這裡勾選的。`)
      else setShown({ key: { ...form, name: form.name.trim() }, token })
    }
    await load()
  }, stop)
  /** 同一把金鑰十分鐘內接著改的算一次，例如一封信改了好幾張表；新的在前面，照這個順序復原。 */
  const undoable = (data?.changes ?? []).filter((c) => c.undoable && c.table)
  const runs = undoable.reduce<KeyChange[][]>((all, c) => {
    const last = all.at(-1), before = last?.at(-1)
    if (before && before.key === c.key && Date.parse(before.at) - Date.parse(c.at) < 10 * 60_000) last!.push(c); else all.push([c])
    return all
  }, [])
  const first = (c: KeyChange) => runs.find((r) => r.length > 1 && r[0] === c)
  const writable = tables.some((t) => t.can.insert || t.can.update)

  return (
    <Dialog title="讓我的 AI 幫忙" onClose={onClose} wide>
      {!shown && data && (adding || editing || !data.keys.length) && (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <Hint>{hosted ? `平台上的 AI 助理替你做事時，可以使用「${database.name}」裡你在這裡勾選的，不用另外複製金鑰。每個人只有一份，在這裡開放就會取代你以前開放的，其他資料庫的也一樣。` : `把金鑰交給你的 AI 助理，它就能用你的身分使用「${database.name}」。`}它看得到、改得到的不會超過你自己。</Hint>
          <label>給哪個 AI 用<input autoFocus required maxLength={100} placeholder="例如：我的助理" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <fieldset className="rule-kinds">
            <legend>它可以做什麼？</legend>
            <label className="toggle"><input type="checkbox" checked disabled /><span>查資料</span></label>
            {hosted ? <Hint>它不能修改；發現有錯或查不到時，會先問你，再替你告訴維護的人</Hint> : <>
            <label className="toggle"><input type="checkbox" checked={form.write} disabled={!writable && !form.write} onChange={(e) => setForm({ ...form, write: e.target.checked, confirm: editing?.write ? editing.confirm : true })} />
              <span>新增與修改資料<span className="hint">{writable ? '有紀錄、可以復原' : '你自己只能檢視，所以它也不能修改'}</span></span></label>
            {form.write && <label className="toggle within"><input type="checkbox" checked={!!form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.checked })} />
              <span>寫入前都先讓我確認<span className="hint">{form.confirm ? '它先列出要改什麼，你同意才會寫入' : `直接寫入；有疑問或一小時超過 ${FREE_ROWS} 筆時才會先問你`}</span></span></label>}
            <label className="toggle"><input type="checkbox" checked={form.create} disabled={!data?.canCreate && !form.create} onChange={(e) => setForm({ ...form, create: e.target.checked })} />
              <span>建立新表<span className="hint">{data && !data.canCreate ? '你自己不能建立新表，所以它也不能' : '新表先是草稿，只有你看得到；你看過再變成正式'}</span></span></label>
            <Hint>不管怎麼勾，它都不能刪除資料、更改現有的欄位或調整權限。</Hint></>}
          </fieldset>
          <TablePicker legend="可以用哪些表格？" tables={tables} picked={form.tables} onChange={(picked) => setForm({ ...form, tables: picked })} hint="之後新增的表格不會自動開放，它自己建立的除外。" />
          {!editing && (
            <label>可以用多久
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}</select>
            </label>
          )}
          <div className="actions">{(editing || adding) && <button type="button" onClick={stop}>取消</button>}
            <button className="primary" disabled={save.busy || !data || !form.name.trim() || (!form.tables.length && (!!hosted || !form.create))}>{editing ? '儲存' : save.busy ? '建立中…' : hosted ? '開放給 AI' : '建立金鑰'}</button></div>
        </form>
      )}
      {!data && !list.error && <p className="hint">讀取中…</p>}
      {(save.error || list.error) && <p className="error" role="alert">{save.error || list.error}</p>}
      {shown && <Token key={shown.token} name={shown.key.name} text={keyText(shown.key, shown.token)}>請現在複製，整段貼給「{shown.key.name}」就好，內容不必看懂。它要你分開填時，網址填「MCP 網址」那一行，金鑰填「金鑰」那一行。拿到這段的人就能用你的名義做上面勾選的事，不要傳給別人。</Token>}
      {message && <p className="notice" role="status">{message}</p>}
      {!!data?.changes.length && <h3>AI 最近做了什麼</h3>}
      <ul className="people">
        {data?.changes.map((c) => { const all = first(c); return (
          <li key={c.id}>
            {all && <div className="together"><span className="hint">{when.format(new Date(c.at))} 前後，「{c.key}」一共改了 {all.length} 次</span>
              <RemoveButton label={`${all.length} 次一起復原`} text={`${all.length} 次一起復原`} confirm="新增的會移到最近刪除的資料，修改的會改回原本的內容，確定？" action={async () => {
                let skipped = 0
                for (const x of all) skipped += (await account.undoAiChange(database.id, x.id)).skipped
                setMessage(`已復原 ${all.length} 次修改${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}。`)
                await load()
                await onChanged(null)
              }} /></div>}
            <span className="what">{what(c)}<span className="hint">{when.format(new Date(c.at))}　{c.key}{STATE[c.state] && `　${STATE[c.state]}`}</span></span>
            {c.state === 'waiting' && c.table && <button className="primary" onClick={() => onReview(c)}>看過再決定</button>}
            {c.undoable && c.table && <RemoveButton label={`復原：${what(c)}`} text="復原" confirm={c.action === 'insert' ? '會移到最近刪除的資料，確定？' : '會改回原本的內容，確定？'} action={async () => {
              const { skipped } = await account.undoAiChange(database.id, c.id)
              setMessage(`已復原「${c.table}」${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}。`)
              await load()
              await onChanged(c.table)
            }} />}
          </li>
        ) })}
      </ul>
      {!!data?.keys.length && <h3>{hosted ? '我開放給 AI 的' : '我開的金鑰'}</h3>}
      <ul className="people">
        {data?.keys.map((k) => (
          <li key={k.id}>
            <span className="what">{k.name}<span className="hint">可以{hosted ? '查' : canText(k)}：{k.tables.length ? k.tables.join('、') : '還沒有表格'}<br />{untilText(k)}　{k.usedAt ? `上次使用 ${when.format(new Date(k.usedAt))}` : '還沒用過'}</span></span>
            <button className="link" aria-label={`更改「${k.name}」可以做什麼`} title={k.tables.join('、')} onClick={() => { setShown(null); setMessage(''); setForm({ name: k.name, tables: k.tables, write: k.write, create: k.create, confirm: k.confirm }); setEditing(k) }}>更改</button>
            <RemoveButton label={`更換「${k.name}」的金鑰`} text={hosted ? '延長' : '換新金鑰'} confirm={hosted ? `從今天起再用${lasts(days)}，確定？` : `舊的馬上失效，新的可以用${lasts(days)}，確定？`} action={async () => {
              const { token } = await account.renewMyKey(database.id, k.id, days)
              stop(); setMessage(hosted ? `「${k.name}」可以繼續用${lasts(days)}。` : ''); if (!hosted) setShown({ key: k, token })
              await load()
            }} />
            <RemoveButton label={`刪除「${k.name}」`} text="刪除" confirm="它會馬上不能用，確定？" action={async () => {
              await account.removeMyKey(database.id, k.id)
              stop(); setShown(null)
              await load()
            }} />
          </li>
        ))}
      </ul>
      <div className="actions">{!!data?.keys.length && !editing && !adding && <button onClick={() => { setShown(null); setMessage(''); setAdding(true) }}>{hosted ? '重新開放' : '再開一把'}</button>}<button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function keyText({ name, write, create, confirm }: KeySettings, token: string) {
  const more = [write && 'write', create && 'create', 'history'].filter(Boolean).join(',')
  return [`這是「${name}」使用 tabloom 的金鑰，可以${canText({ write, create, confirm })}。支援 MCP 的 AI 助理用 MCP 網址，其他的匯入 API 說明。請不要公開金鑰。`,
    `MCP 網址：${location.origin}/mcp`, `API 說明（OpenAPI）：${location.origin}/api/v1/openapi.json?can=${more}`, `金鑰：${token}`, `標頭：Authorization: Bearer ${token}`].join('\n')
}

interface Typed { value: CellValue; label: string | null }
/** 點一下就能改的一格。 */
function Editable({ field, edit, typed, onType }: { field: Field; edit: FieldEdit; typed?: Typed; onType: (t: Typed) => void }) {
  const [open, setOpen] = useState(false)
  const value = typed ? typed.value : edit.after
  if (!open) return <button type="button" className="edit-value" title="點一下就能改" aria-label={`改「${field.name}」`} onClick={() => setOpen(true)}>{textOf(field, value, typed ? { ...edit, labels: { ...edit.labels, [String(value)]: typed.label } } : edit)}</button>
  return (
    <div className="editing"
      onKeyDown={(e) => { if (!isComposing(e) && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.stopPropagation(); setOpen(false) } }}>
      <ValueInput field={field} value={value} label={typed?.label ?? edit.labels[String(value)] ?? null} autoFocus
        onChange={(v, label = null) => { onType({ value: v, label }); if (['link', 'select', 'person'].includes(field.kind)) setOpen(false) }} />
    </div>
  )
}

/** 換成表裡的另一筆；同名的很多，所以連代號一起列出來。 */
function OtherRow({ table, onPick, onCancel }: { table: Table; onPick: (id: string) => void; onCancel: () => void }) {
  const api = useApi()
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(() => api.query(table.name, { match: 'all', filters: [], sorts: [], search: search.trim(), limit: 6, offset: 0 }, abort.signal).then((p) => { setFound(p.rows); setError('') }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) }), search ? 150 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table.name, search])
  const code = table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && !isBorrowed(f) && CODE_NAME.test(f.name))
  const label = table.fields.find((f) => f.name === table.labelField)
  return (
    <div className="other-row" onKeyDown={(e) => { if (!isComposing(e) && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() } }}>
      <input autoFocus type="search" aria-label="搜尋要換成哪一筆" placeholder={`搜尋${[code?.name, label?.name].filter(Boolean).join('或') || '內容'}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      {found?.map((r) => <button type="button" key={r.id} className="link" onClick={() => onPick(r.id!)}>{(label && (r.labels[label.name] ?? r.values[label.name])) || `#${r.id}`} {code && <span className="code">{r.values[code.name]}</span>}</button>)}
      {found && !found.length && <Hint>找不到，換個字試試。</Hint>}
      <button type="button" className="link" onClick={onCancel}>不換了</button>
    </div>
  )
}

/** 在原文裡標出 AI 用了哪個數字或日期，抄錯時一眼就看得到。 */
function Quote({ text, edits, fields }: { text: string; edits: FieldEdit[]; fields: Field[] }) {
  const used = new Set(edits.flatMap(({ field, after }) => {
    const kind = fields.find((f) => f.name === field)?.kind
    return after === null ? [] : kind === 'date' ? [String(after).split('-').slice(1).map(Number).join('/')] : kind === 'number' ? [String(Number(after))] : []
  }))
  const plain = (s: string) => s.split(/[/月.-]/).map(Number).join('/')
  return text.split(/((?<![\w-])\d{1,2}[/月-]\d{1,2}(?!\d)|(?<![\w.-])\d[\d,]*(?:\.\d+)?)/).map((s, i) => (i % 2 && used.has(/[/月-]/.test(s) ? plain(s) : String(Number(s.replaceAll(',', '')))) ? <mark key={i}>{s}</mark> : s))
}

/** 要本人決定的理由；AI 說的和 tabloom 發現的分開寫，才知道是誰說的。 */
const reasons = (r: KeyPreview['rows'][number]) => [r.doubt && `AI 不確定：${r.doubt}`, r.check && `請留意：${r.check}`, r.repeat && '表裡已經有一樣的，可能是重複送出'].filter(Boolean) as string[]

/** AI 不能自己決定的，本人看過改前與改後才寫入；可以只同意其中幾筆。 */
export function ReviewDialog({ id, tables, onDone, onRefused, onClose }: { id: string; onRefused: (message: string) => void; tables: Table[]; onDone: (table: string, undo: Change, message: string) => Promise<void>; onClose: () => void }) {
  const api = useApi()
  const [shown, setShown] = useState<KeyPreview | null>(null)
  const [error, setError] = useState('')
  const [typed, setTyped] = useState<Record<number, Record<string, Typed>>>({})
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set())
  // 有疑問的先不勾，一筆一筆看過才寫入。
  useEffect(() => { api.aiChange(id).then((p) => { setShown(p); setPicked(new Set(p.rows.flatMap((r, i) => (r.stale || reasons(r).length ? [] : [i])))) }, (e: Error) => setError(e.message)) }, [api, id])
  const table = tables.find((t) => t.name === shown?.change.table)
  const [swapping, setSwapping] = useState<number | null>(null)
  /** 換好之後不再是「要你決定」，但留在原來的位置。 */
  const [first, setFirst] = useState<ReadonlySet<number>>(new Set())
  const swap = async (row: number, to: string) => {
    setError('')
    try {
      await api.retargetAiChange(id, row, to)
      setFirst((now) => new Set(now).add(row))
      setShown(await api.aiChange(id)); setPicked((now) => new Set(now).add(row)); setSwapping(null)
    } catch (e) { setError((e as Error).message) }
  }
  const accept = useAction(async () => {
    const skip = shown!.rows.flatMap((r, i) => (picked.has(i) || r.stale ? [] : [i]))
    const edit = Object.entries(typed).filter(([i]) => picked.has(Number(i))).map(([i, cells]) => ({ row: Number(i), values: Object.fromEntries(Object.entries(cells).map(([n, t]) => [n, t.value])) }))
    const { done, skipped, undo } = await api.acceptAiChange(id, skip, edit)
    await onDone(table!.name, undo, `已寫入 ${done} 筆${skip.length ? `，沒勾的 ${skip.length} 筆還留著等你決定` : ''}${skipped ? `，另外 ${skipped} 筆剛才有人改過，所以沒有動` : ''}`)
  }, onClose)
  const refuse = useAction(async () => { await api.refuseAiChange(id); onRefused(`沒有寫入，「${table!.name}」維持原樣`) }, onClose)
  const failed = error || accept.error || refuse.error
  if (!shown || !table) return <Dialog title="AI 想改資料" onClose={onClose}>{failed ? <p className="error" role="alert">{failed}</p> : <p className="hint">讀取中…</p>}<div className="actions"><button onClick={onClose}>關閉</button></div></Dialog>
  const { change, fields, rows } = shown
  const adding = change.action === 'insert'
  const stale = rows.filter((r) => r.stale).length, open = rows.map((_, i) => i).filter((i) => !rows[i]!.stale)
  const asked = open.filter((i) => reasons(rows[i]!).length)
  // 要決定的排在最前面，不必往下找。
  const top = (i: number) => asked.includes(i) || first.has(i), order = [...rows.keys()].sort((a, b) => Number(top(b)) - Number(top(a)))
  const cols = fields.map((n) => table.fields.find((f) => f.name === n)!).filter(Boolean)
  const toggle = (i: number) => { const next = new Set(picked); if (!next.delete(i)) next.add(i); setPicked(next) }
  const verb = adding ? '新增' : '修改'
  return (
    <Dialog title={`「${change.key}」想在「${table.name}」${verb} ${rows.length} 筆`} onClose={onClose} wide>
      <Hint>{when.format(new Date(change.at))} 送來的，還沒有寫入。只有勾起來的會{verb}，{adding ? '' : '劃掉的是現在的內容，'}點一下內容就能改。{rows.some((r) => r.source) ? '每一筆都請和下面的原文對一次，AI 用到的數字有標出來。' : asked.length < open.length && '沒有特別標出來的也請看過，它可能抄錯。'}{rows.length > 5 && `往下捲可以看到全部 ${rows.length} 筆。`}</Hint>
      {asked.length > 0 && <p className="notice warn">{asked.some((i) => !picked.has(i)) ? <><strong>有 {asked.filter((i) => !picked.has(i)).length} 筆要你決定</strong>。對的勾起來，不對的點一下就能改{!adding && '，認錯了按「換一筆」'}。</> : '要你決定的都勾起來了。'}</p>}
      {stale > 0 && <Hint className="notice">有 {stale} 筆在它送來之後又被改過，會跳過。</Hint>}
      {!!shown.missed?.length && <div className="notice warn unhandled"><strong>原文裡有 {shown.missed.length} 句沒有對應的修改，</strong>請看 AI 是不是漏了。漏了可以請它補送，或自己在表裡改。
        <ul>{shown.missed.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
      <div className="ai-rows">
        <table>
          <thead><tr>
            <th scope="col" className="choose"><input type="checkbox" aria-label="全部勾選" checked={open.length > 0 && picked.size === open.length} onChange={(e) => setPicked(new Set(e.target.checked ? open : []))} /></th>
            {!adding && <th scope="col">哪一筆</th>}{cols.map((f) => <th key={f.name} scope="col">{f.name}</th>)}
          </tr></thead>
          <tbody>
            {order.map((i) => {
              const r = rows[i]!, why = r.stale ? [] : reasons(r), name = r.name ?? `第 ${i + 1} 筆`, below = why.length > 0 || !!r.source
              const swapper = !adding && !r.stale && (swapping === i ? <OtherRow table={table} onPick={(to) => swap(i, to)} onCancel={() => setSwapping(null)} />
                : <button type="button" className="link swap" title="AI 認錯了，換成對的那一筆" aria-label={`「${name}」換一筆`} onClick={() => setSwapping(i)}>換一筆</button>)
              return (
                <Fragment key={i}>
                  <tr data-more={below || undefined} data-stale={r.stale || undefined} data-asked={(why.length > 0 && !picked.has(i)) || undefined}>
                    <td className="choose"><input type="checkbox" aria-label={`${verb}${name}`} disabled={r.stale} checked={picked.has(i)} onChange={() => toggle(i)} /></td>
                    {!adding && <th scope="row">{r.name} {r.code && <span className="code">{r.code}</span>}{!below && swapper}{r.stale && <span className="hint">會跳過</span>}</th>}
                    {cols.map((f) => {
                      const e = r.edits.find((x) => x.field === f.name)
                      return <td key={f.name}>{e && <>{!adding && <><del>{textOf(f, e.before, e)}</del> </>}{r.stale ? textOf(f, e.after, e) : <Editable field={f} edit={e} typed={typed[i]?.[f.name]} onType={(t) => { setTyped((now) => ({ ...now, [i]: { ...now[i], [f.name]: t } })); setPicked((now) => new Set(now).add(i)) }} />}</>}</td>
                    })}
                  </tr>
                  {below && <tr className="why" data-asked={(why.length > 0 && !picked.has(i)) || undefined}><td className="choose" /><td colSpan={cols.length + (adding ? 0 : 1)}>{why.map((w) => <span key={w}>{w}</span>)}{r.source && <span className="quote">原文：<Quote text={r.source} edits={r.edits} fields={table.fields} /></span>}{swapper}</td></tr>}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {failed && <p className="error" role="alert">{failed}</p>}
      <div className="actions"><button onClick={onClose}>晚點再看</button><button disabled={refuse.busy || accept.busy} onClick={() => refuse.run()}>{rows.length > 1 ? '全部不要' : '不要寫入'}</button>
        <button className="primary" disabled={accept.busy || refuse.busy || !picked.size} onClick={() => accept.run()}>{picked.size ? `${verb}${picked.size === rows.length ? '這' : '勾選的'} ${picked.size} 筆` : '還沒有勾選'}</button></div>
    </Dialog>
  )
}
