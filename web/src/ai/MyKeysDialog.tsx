import { useCallback, useEffect, useState } from 'react'
import { KEY_DAYS, type Database, type KeyChange, type KeySettings, type MemberKey, type Table } from '../../../shared/types.ts'
import { TablePicker, Token } from './AccountsDialog.tsx'
import { account } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { HOME, hosted } from '../platform/hosted.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { AiWork } from './AiWork.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = (at: string) => new Date(at).toLocaleDateString('zh-TW')
const lasts = (days: number) => (days === 365 ? '一年' : `${days} 天`)
export const canText = (k: Pick<MemberKey, 'write' | 'create' | 'auto'>) => ['查', ...(k.write ? [k.auto ? '新增與修改（一般的表直接寫入）' : '新增與修改'] : []), ...(k.create ? ['建表'] : [])].join('、')
export const untilText = (k: MemberKey) => (new Date(k.expiresAt) < new Date() ? '已經到期' : `${day(k.expiresAt)} 到期`)
/** 預設關著；平台的 AI 也用同一句。 */
export const AUTO = '一般的表直接寫入，不用等我按'
export const AUTO_HINT = '寫好會告訴你，不對就按「改回去」。重要的表、有疑問的、一次很多筆的，還是先等你按「對」。'
const EMPTY: KeySettings = { name: '', tables: [], write: false, create: false }

/** 每個人都能開自己的金鑰，讓 AI 用自己的權限做事；能做什麼由本人勾選。 */
export function MyKeysDialog({ database, tables, onReview, onChanged, onClose }: { database: Database; tables: Table[]; onReview: (c: KeyChange) => void; onChanged: (table: string | null) => Promise<void>; onClose: () => void }) {
  const [data, setData] = useState<{ keys: MemberKey[]; changes: KeyChange[]; canCreate: boolean; canAuto: boolean } | null>(null)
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
      if (hosted || !token) setMessage(`「${form.name.trim()}」可以用了。平台上的 AI 助理替你做事時，就照這裡勾選的。`)
      else setShown({ key: { ...form, name: form.name.trim() }, token })
    }
    await load()
  }, stop)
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
            <label className="toggle"><input type="checkbox" checked={form.write} disabled={!writable && !form.write} onChange={(e) => setForm({ ...form, write: e.target.checked, auto: false })} />
              <span>新增與修改資料<span className="hint">{writable ? '先列出要改什麼，你按「對」才會改；也能提議調整欄位' : '你自己只能檢視，所以它也不能修改'}</span></span></label>
            {form.write && data?.canAuto && <label className="toggle"><input type="checkbox" checked={!!form.auto} onChange={(e) => setForm({ ...form, auto: e.target.checked })} />
              <span>{AUTO}<span className="hint">{AUTO_HINT}</span></span></label>}
            <label className="toggle"><input type="checkbox" checked={form.create} disabled={!data?.canCreate && !form.create} onChange={(e) => setForm({ ...form, create: e.target.checked })} />
              <span>建立新表<span className="hint">{data && !data.canCreate ? '你自己不能建立新表，所以它也不能' : '新表先是草稿，只有你看得到；你看過再變成正式'}</span></span></label>
            <Hint>不管怎麼勾，它都不能刪除欄位或改同事看得到什麼。刪除資料、改欄位、分享，一律要你看過再按。</Hint>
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
      {data && <AiWork database={database} changes={data.changes} load={load} onReview={onReview} onChanged={onChanged} onSaid={setMessage} />}
      {!!data?.keys.length && <h3>{hosted ? '我開放給 AI 的' : '我開的金鑰'}</h3>}
      <ul className="people">
        {data?.keys.map((k) => (
          <li key={k.id}>
            <span className="what">{k.name}<span className="hint">可以{canText(k)}：{k.tables.length ? k.tables.join('、') : '還沒有表格'}<br />{untilText(k)}　{k.usedAt ? `上次使用 ${when.format(new Date(k.usedAt))}` : '還沒用過'}</span></span>
            <button className="link" aria-label={`更改「${k.name}」可以做什麼`} title={k.tables.join('、')} onClick={() => { setShown(null); setMessage(''); setForm({ name: k.name, tables: k.tables, write: k.write, create: k.create, auto: !!k.auto }); setEditing(k) }}>更改</button>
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

function keyText({ name, write, create }: KeySettings, token: string) {
  const more = [write && 'write', create && 'create', 'history'].filter(Boolean).join(',')
  return [`這是「${name}」使用 tabloom 的金鑰，可以${canText({ write, create })}。支援 MCP 的 AI 助理用 MCP 網址，其他的匯入 API 說明。請不要公開金鑰。`,
    `MCP 網址：${HOME}mcp`, `API 說明（OpenAPI）：${HOME}api/v1/openapi.json?can=${more}`, `金鑰：${token}`, `標頭：Authorization: Bearer ${token}`].join('\n')
}
