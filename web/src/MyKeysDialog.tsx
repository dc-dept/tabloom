import { useCallback, useEffect, useState } from 'react'
import { FREE_ROWS, KEY_DAYS, type Change, type Database, type KeyChange, type KeyPreview, type KeySettings, type MemberKey, type Table } from '../../shared/types.ts'
import { TablePicker, Token } from './AccountsDialog.tsx'
import { account, useApi } from './api.ts'
import { RemoveButton } from './DatabaseDialogs.tsx'
import { useAction } from './dialogs.tsx'
import { textOf } from './RowHistory.tsx'
import { Dialog } from './ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = (at: string) => new Date(at).toLocaleDateString('zh-TW')
const lasts = (days: number) => (days === 365 ? '一年' : `${days} 天`)
export const canText = (k: Pick<MemberKey, 'write' | 'create'>) => ['查', ...(k.write ? ['新增與修改'] : []), ...(k.create ? ['建表'] : [])].join('、')
export const untilText = (k: MemberKey) => (new Date(k.expiresAt) < new Date() ? '已經到期' : `${day(k.expiresAt)} 到期`)
const what = (c: KeyChange) => (c.action === 'create' ? `建立了${c.table ? `「${c.table}」` : '一張表'}` : `在${c.table ? `「${c.table}」` : '看不到或已刪除的表格'}${c.action === 'insert' ? '新增' : '修改'} ${c.rows} 筆`)
const STATE: Record<KeyChange['state'], string> = { waiting: '等你確認', done: '', undone: '已復原', refused: '你沒有同意' }
const EMPTY: KeySettings = { name: '', tables: [], write: false, create: false }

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
      setShown({ key: { ...form, name: form.name.trim() }, token })
    }
    await load()
  }, stop)
  const writable = tables.some((t) => t.can.insert || t.can.update)

  return (
    <Dialog title="讓我的 AI 幫忙" onClose={onClose} wide>
      {!shown && data && (adding || editing || !data.keys.length) && (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <p className="hint">把金鑰交給你的 AI 助理，它就能用你的身分使用「{database.name}」。它看得到、改得到的不會超過你自己。</p>
          <label>給哪個 AI 用<input autoFocus required maxLength={100} placeholder="例如：我的助理" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <fieldset className="rule-kinds">
            <legend>它可以做什麼？</legend>
            <label className="toggle"><input type="checkbox" checked disabled /><span>查資料</span></label>
            <label className="toggle"><input type="checkbox" checked={form.write} disabled={!writable && !form.write} onChange={(e) => setForm({ ...form, write: e.target.checked })} />
              <span>新增與修改資料<span className="hint">{writable ? `紀錄會寫是你透過它改的，可以復原。一小時合計超過 ${FREE_ROWS} 筆時，會先請你看過，同意了才寫入` : '你自己只能檢視，所以它也不能修改'}</span></span></label>
            <label className="toggle"><input type="checkbox" checked={form.create} disabled={!data?.canCreate && !form.create} onChange={(e) => setForm({ ...form, create: e.target.checked })} />
              <span>建立新表<span className="hint">{data && !data.canCreate ? '你自己不能建立新表，所以它也不能' : '新表算是你建立的，同事也看得到'}</span></span></label>
            <p className="hint">不管怎麼勾，它都不能刪除資料、更改現有的欄位或調整權限。</p>
          </fieldset>
          <TablePicker legend="可以用哪些表格？" tables={tables} picked={form.tables} onChange={(picked) => setForm({ ...form, tables: picked })} hint="之後新增的表格不會自動開放，它自己建立的除外。" />
          {!editing && (
            <label>可以用多久
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}</select>
            </label>
          )}
          <div className="actions">{(editing || adding) && <button type="button" onClick={stop}>取消</button>}
            <button className="primary" disabled={save.busy || !data || !form.name.trim() || (!form.tables.length && !form.create)}>{editing ? '儲存' : save.busy ? '建立中…' : '建立金鑰'}</button></div>
        </form>
      )}
      {!data && !list.error && <p className="hint">讀取中…</p>}
      {(save.error || list.error) && <p className="error" role="alert">{save.error || list.error}</p>}
      {shown && <Token key={shown.token} name={shown.key.name} text={keyText(shown.key, shown.token)}>請現在複製，整段貼給「{shown.key.name}」就好，內容不必看懂。它要你分開填時，網址填「MCP 網址」那一行，金鑰填「金鑰」那一行。拿到這段的人就能用你的名義做上面勾選的事，不要傳給別人。</Token>}
      {message && <p className="notice" role="status">{message}</p>}
      {!!data?.keys.length && <h3>我開的金鑰</h3>}
      <ul className="people">
        {data?.keys.map((k) => (
          <li key={k.id}>
            <span className="what">{k.name}<span className="hint">可以{canText(k)}：{k.tables.length ? k.tables.join('、') : '還沒有表格'}<br />{untilText(k)}　{k.usedAt ? `上次使用 ${when.format(new Date(k.usedAt))}` : '還沒用過'}</span></span>
            <button className="link" aria-label={`更改「${k.name}」可以做什麼`} title={k.tables.join('、')} onClick={() => { setShown(null); setMessage(''); setForm({ name: k.name, tables: k.tables, write: k.write, create: k.create }); setEditing(k) }}>更改</button>
            <RemoveButton label={`更換「${k.name}」的金鑰`} text="換新金鑰" confirm={`舊的馬上失效，新的可以用${lasts(days)}，確定？`} action={async () => {
              const { token } = await account.renewMyKey(database.id, k.id, days)
              stop(); setMessage(''); setShown({ key: k, token })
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
      {!!data?.changes.length && <h3>AI 最近做了什麼</h3>}
      <ul className="people">
        {data?.changes.map((c) => (
          <li key={c.id}>
            <span className="what">{what(c)}<span className="hint">{when.format(new Date(c.at))}　{c.key}{STATE[c.state] && `　${STATE[c.state]}`}</span></span>
            {c.state === 'waiting' && c.table && <button className="primary" onClick={() => onReview(c)}>看過再決定</button>}
            {c.undoable && c.table && <RemoveButton label={`復原：${what(c)}`} text="復原" confirm={c.action === 'insert' ? '會移到最近刪除的資料，確定？' : '會改回原本的內容，確定？'} action={async () => {
              const { skipped } = await account.undoAiChange(database.id, c.id)
              setMessage(`已復原「${c.table}」${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}。`)
              await load()
              await onChanged(c.table)
            }} />}
          </li>
        ))}
      </ul>
      <div className="actions">{!!data?.keys.length && !editing && !adding && <button onClick={() => { setShown(null); setMessage(''); setAdding(true) }}>再開一把</button>}<button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function keyText({ name, write, create }: KeySettings, token: string) {
  const more = [write && 'write', create && 'create'].filter(Boolean).join(',')
  return [`這是「${name}」使用 tabloom 的金鑰，可以${canText({ write, create })}。支援 MCP 的 AI 助理用 MCP 網址，其他的匯入 API 說明。請不要公開金鑰。`,
    `MCP 網址：${location.origin}/mcp`, `API 說明（OpenAPI）：${location.origin}/api/v1/openapi.json${more && `?can=${more}`}`, `金鑰：${token}`, `標頭：Authorization: Bearer ${token}`].join('\n')
}

/** 一次改很多筆時，AI 不能自己決定；本人看過改前與改後才寫入。 */
export function ReviewDialog({ id, tables, onDone, onRefused, onClose }: { id: string; onRefused: (message: string) => void; tables: Table[]; onDone: (table: string, undo: Change, message: string) => Promise<void>; onClose: () => void }) {
  const api = useApi()
  const [shown, setShown] = useState<KeyPreview | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.aiChange(id).then(setShown, (e: Error) => setError(e.message)) }, [api, id])
  const table = tables.find((t) => t.name === shown?.change.table)
  const accept = useAction(async () => {
    const { done, skipped, undo } = await api.acceptAiChange(id)
    await onDone(table!.name, undo, `已寫入 ${done} 筆${skipped ? `，另外 ${skipped} 筆剛才有人改過，所以沒有動` : ''}`)
  }, onClose)
  const refuse = useAction(async () => { await api.refuseAiChange(id); onRefused(`沒有寫入，「${table!.name}」維持原樣`) }, onClose)
  const failed = error || accept.error || refuse.error
  if (!shown || !table) return <Dialog title="AI 想改資料" onClose={onClose}>{failed ? <p className="error" role="alert">{failed}</p> : <p className="hint">讀取中…</p>}<div className="actions"><button onClick={onClose}>關閉</button></div></Dialog>
  const { change, fields, rows } = shown
  const adding = change.action === 'insert'
  const stale = rows.filter((r) => r.stale).length, repeats = rows.filter((r) => r.repeat).length
  const cols = fields.map((n) => table.fields.find((f) => f.name === n)!).filter(Boolean)
  return (
    <Dialog title={`「${change.key}」想在「${table.name}」${adding ? '新增' : '修改'} ${rows.length} 筆`} onClose={onClose} wide>
      <p className="hint">{when.format(new Date(change.at))} 送來的，還沒有寫入。{adding ? '同意後才會新增下面這些' : '劃掉的是現在的內容，後面是要改成的內容'}{rows.length > 8 && `，往下捲可以看到全部 ${rows.length} 筆`}。</p>
      {stale > 0 && <p className="notice">有 {stale} 筆在它送來之後又被改過，確認時會跳過。</p>}
      {repeats > 0 && <p className="notice warn"><strong>{repeats === rows.length ? `這 ${repeats} 筆「${table.name}」裡都已經有了` : `有 ${repeats} 筆「${table.name}」裡已經有了`}</strong>，可能是它重複送出。再新增一次會變成兩份。</p>}
      <div className="ai-rows">
        <table>
          <thead><tr>{!adding && <th scope="col">哪一筆</th>}{repeats > 0 && repeats < rows.length && <th scope="col" />}{cols.map((f) => <th key={f.name} scope="col">{f.name}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} data-stale={r.stale || undefined}>
                {!adding && <th scope="row">{r.name}{r.stale && <span className="hint">會跳過</span>}</th>}
                {repeats > 0 && repeats < rows.length && <td className="hint">{r.repeat && '已經有了'}</td>}
                {cols.map((f) => {
                  const e = r.edits.find((x) => x.field === f.name)
                  return <td key={f.name}>{e && <>{!adding && <><del>{textOf(f, e.before, e)}</del> </>}{textOf(f, e.after, e)}</>}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failed && <p className="error" role="alert">{failed}</p>}
      <div className="actions"><button onClick={onClose}>晚點再看</button><button className={repeats === rows.length ? 'primary' : undefined} disabled={refuse.busy || accept.busy} onClick={() => refuse.run()}>不要寫入</button>
        <button className={repeats === rows.length ? undefined : 'primary'} disabled={accept.busy || refuse.busy} onClick={() => accept.run()}>{adding ? `${repeats === rows.length ? '還是要' : ''}新增這 ${rows.length} 筆` : `修改這 ${rows.length - stale} 筆`}</button></div>
    </Dialog>
  )
}
