import { hosted } from './hosted.ts'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AccessKey, AppAccount, AppConnection, Database, MemberKey, Table } from '../../shared/types.ts'
import { account } from './api.ts'
import { names, RemoveButton } from './DatabaseDialogs.tsx'
import { useAction } from './dialogs.tsx'
import { canText, untilText } from './MyKeysDialog.tsx'
import { Dialog } from './ui.tsx'

const ACCESS: Record<AppAccount['access'], string> = { view: '只能讀', edit: '可以讀和修改' }

type Shown = { id: string; name: string; token: string } | AppConnection

/** 讓 AI 助理或其他系統用金鑰查詢；報表工具可以直接連到資料庫。 */
export function AccountsDialog({ onMine, database, tables, onClose }: { /** 改成替自己的 AI 開金鑰。 */ onMine: () => void; database: Database; tables: Table[]; onClose: () => void }) {
  const [data, setData] = useState<{ keys: AccessKey[]; colleagues: MemberKey[]; accounts: AppAccount[]; canCreateAccounts: boolean } | null>(null)
  const [how, setHow] = useState<'key' | 'account'>(hosted ? 'account' : 'key')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [access, setAccess] = useState<AppAccount['access']>('view')
  const [editing, setEditing] = useState<AccessKey | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [message, setMessage] = useState('')
  const load = useCallback(async () => {
    const [keys, colleagues, accounts] = await Promise.all([account.keys(database.id), account.memberKeys(database.id), account.accounts(database.id)])
    setData({ keys, colleagues, ...accounts })
  }, [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const add = useAction(async () => {
    setMessage('')
    if (how === 'key') {
      const { token } = await account.addKey(database.id, name, picked)
      setShown({ id: '', name: name.trim(), token })
    } else {
      const { connection, unshared } = await account.addAccount(database.id, name, access)
      setShown(connection)
      if (unshared.length) setMessage(`你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。`)
    }
    setName(''); setPicked([])
    await load()
  }, () => {})
  const save = useAction(async () => {
    await account.setKeyTables(database.id, editing!.id, picked)
    setMessage(`已更改「${editing!.name}」看得到的表格，馬上生效。`)
    await load()
  }, () => stopEditing())
  const stopEditing = () => { setEditing(null); setPicked([]) }
  const error = add.error || save.error || list.error

  return (
    <Dialog title={`讓其他程式或 AI 使用「${database.name}」`} onClose={onClose} wide>
      {data && !data.canCreateAccounts
        ? <p className="hint">你的資料庫帳號不能建立其他帳號。請資料庫管理者開放 CREATEROLE，或直接向他申請一個帳號。</p>
        : editing ? (
          <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
            <TablePicker legend={`「${editing.name}」看得到哪些表格？`} tables={tables} picked={picked} onChange={setPicked} />
            <div className="actions"><button type="button" onClick={stopEditing}>取消</button><button className="primary" disabled={save.busy || !picked.length}>儲存</button></div>
          </form>
        ) : !shown && (
          <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
            <label>給誰用<input autoFocus required placeholder="例如：公司的 AI 助理、每月報表" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <fieldset className="rule-kinds">
              <legend>什麼要用這裡的資料？</legend>
              {hosted ? <p className="hint">平台不會把金鑰轉給 tabloom，所以其他系統只能直接連到資料庫。AI 助理請每個人在「讓我的 AI 幫忙」各自開放。</p>
                : <label className="toggle"><input type="radio" name="how" checked={how === 'key'} onChange={() => setHow('key')} />
                  <span>AI 助理或其他系統<span className="hint">大家共用的，只能查；看得到哪些表格由你選</span></span></label>}
              <label className="toggle"><input type="radio" name="how" checked={how === 'account'} onChange={() => setHow('account')} />
                <span>報表工具<span className="hint">可以選只能讀；直接連到資料庫，看得到所有表格，以及之後新增的</span></span></label>
            </fieldset>
            {how === 'key' && <p className="notice">只有你自己的 AI 助理要用，或想讓它幫你改資料？<button type="button" className="link" onClick={onMine}>讓我的 AI 幫忙</button></p>}
            {how === 'key' ? <TablePicker legend="看得到哪些表格？" tables={tables} picked={picked} onChange={setPicked} /> : (
              <>
                <label>可以做什麼
                  <select value={access} onChange={(e) => setAccess(e.target.value as AppAccount['access'])}>
                    <option value="view">只能讀：可以查詢，不能修改</option>
                    <option value="edit">可以讀和修改：能新增、修改和刪除資料</option>
                  </select>
                </label>
                {access === 'edit' && <p className="notice warn"><strong>它的修改不經過 tabloom</strong>，所以不會留下修改紀錄，也不能在這裡復原。只給信得過的程式使用。</p>}
              </>
            )}
            <div className="actions"><button className="primary" disabled={add.busy || !data || !name.trim() || (how === 'key' && !picked.length)}>
              {add.busy ? '建立中…' : how === 'key' ? '建立金鑰' : '建立帳號'}</button></div>
          </form>
        )}
      {error && <p className="error" role="alert">{error}</p>}
      {shown && ('token' in shown ? <Key key={shown.token} {...shown} /> : <Connection key={shown.password} {...shown} />)}
      {message && <p className="notice" role="status">{message}</p>}
      {!!data?.keys.length && <h3>AI 助理與其他系統</h3>}
      <ul className="people">
        {data?.keys.map((k) => (
          <li key={k.id}>
            <span className="ellipsis" title={k.name}>{k.name}</span>
            <span className="hint">{k.usedAt ? `上次使用 ${new Date(k.usedAt).toLocaleString('zh-TW', { dateStyle: 'short', timeStyle: 'short', hour12: false })}` : '還沒用過'}</span>
            <button className="link" aria-label={`更改「${k.name}」看得到的表格`} title={k.tables.join('、')} onClick={() => { setShown(null); setMessage(''); setPicked(k.tables); setEditing(k) }}>
              {!k.tables.length ? '什麼都看不到' : k.tables.length > 2 ? `看得到 ${k.tables.length} 張表` : `只看得到${names(k.tables)}`}，更改</button>
            <RemoveButton label={`更換「${k.name}」的金鑰`} text="換新金鑰" confirm="舊金鑰會馬上失效，確定？" action={async () => {
              const { token } = await account.renewKey(database.id, k.id)
              stopEditing()
              setShown({ id: k.id, name: k.name, token })
            }} />
            <RemoveButton label={`刪除「${k.name}」`} text="刪除" confirm="對方會馬上查不到，確定？" action={async () => {
              const { leftover } = await account.removeKey(database.id, k.id)
              stopEditing(); setShown(null)
              setMessage(leftover.length ? `金鑰已經失效，但資料庫裡的帳號 ${leftover.join('、')} 刪不掉，請資料庫管理者刪除。` : '')
              await load()
            }} />
          </li>
        ))}
      </ul>
      {!!data?.colleagues.length && <h3>每個人自己開的 AI 金鑰</h3>}
      <ul className="people">
        {data?.colleagues.map((k) => (
          <li key={k.id}>
            <span className="ellipsis" title={`${k.who}：${k.name}`}>{k.who}：{k.name}</span>
            <span className="hint" title={k.tables.join('、')}>可以{canText(k)}　{k.tables.length} 張表　{untilText(k)}</span>
            <RemoveButton label={`停用 ${k.who} 的「${k.name}」`} text="停用" confirm="它會馬上不能用，確定？" action={async () => { await account.removeMemberKey(database.id, k.id); await load() }} />
          </li>
        ))}
      </ul>
      {!!data?.accounts.length && <h3>直接連到資料庫的程式</h3>}
      <ul className="people">
        {data?.accounts.map((a) => (
          <li key={a.id}>
            <span className="ellipsis" title={a.username}>{a.name}</span>
            <span className="hint">{ACCESS[a.access]}</span>
            <RemoveButton label={`更換「${a.name}」的密碼`} text="換新密碼" confirm="舊密碼會馬上失效，確定？" action={async () => { const next = await account.resetAccount(database.id, a.id); stopEditing(); setShown(next) }} />
            <RemoveButton label={`刪除「${a.name}」`} text="刪除" confirm="對方會馬上連不進來，確定？" action={async () => {
              await account.removeAccount(database.id, a.id)
              setShown((s) => (s && 'username' in s && s.username === a.username ? null : s))
              await load()
            }} />
          </li>
        ))}
      </ul>
      <div className="actions">{shown && <button onClick={() => setShown(null)}>再建立一個</button>}<button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

export function TablePicker({ legend, tables, picked, onChange, hint }: { hint?: string; legend: string; tables: Table[]; picked: string[]; onChange: (picked: string[]) => void }) {
  // 連到沒有選的表格時，那個欄位不會出現，要先說。
  const missing = tables.filter((t) => picked.includes(t.name)).flatMap((t) => t.fields.filter((f) => f.linkTable && !f.lookup && !picked.includes(f.linkTable)).map((f) => ({ table: t.name, field: f.name, to: f.linkTable! })))
  const hiddenDetails = [...new Set(tables.filter((t) => picked.includes(t.name)).flatMap((t) => t.fields.flatMap((f) => f.cell?.table ?? [])))].filter((d) => !picked.includes(d))
  return (
    <fieldset className="audience">
      <legend>{legend}</legend>
      <div className="people">
        {tables.map((t) => (
          <label className="toggle" key={t.name}><input type="checkbox" checked={picked.includes(t.name)} onChange={(e) => onChange(e.target.checked ? [...picked, t.name] : picked.filter((n) => n !== t.name))} />
            <span className="ellipsis">{t.name}</span></label>
        ))}
      </div>
      {hiddenDetails.length > 0 && <p className="notice">{hiddenDetails.map((d) => `「${d}」`).join('、')}存的是寬表的每一格，那幾欄的內容也會一起開放；裡面另外加的欄位不會。</p>}
      {missing.length > 0 && <p className="notice">{missing.map((m) => `「${m.table}」的「${m.field}」`).join('、')}要一起勾選{[...new Set(missing.map((m) => `「${m.to}」`))].join('、')}才看得到。</p>}
      {picked.length > 0 && <p className="hint">{hint ?? `拿到金鑰的程式看得到這${picked.length > 1 ? `${picked.length} 張` : '張'}表的全部內容，包含你對某些同事藏起來的。之後新增的表格不會自動開放。`}</p>}
    </fieldset>
  )
}

function Copyable({ label, text, children }: { label: string; text: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  return (
    <div className="notice" role="status">
      {children}
      <textarea ref={box} readOnly aria-label={label} rows={text.split('\n').length + 5} value={text} onFocus={(e) => e.target.select()} />
      <div className="inline"><button type="button" className="primary" onClick={() => {
        box.current!.select()
        // 內網沒有加密連線時，瀏覽器不提供 clipboard，改用舊的寫法。
        if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})
        else setCopied(document.execCommand('copy'))
      }}>{copied ? '已複製' : '複製'}</button></div>
    </div>
  )
}

function Key({ name, token }: { name: string; token: string }) {
  const text = [`這是「${name}」查詢 tabloom 資料用的金鑰，只能查，不能修改。支援 MCP 的 AI 助理用 MCP 網址，其他的匯入 API 說明。請不要公開金鑰。`, `MCP 網址：${location.origin}/mcp`, `API 說明（OpenAPI）：${location.origin}/api/v1/openapi.json`, `金鑰：${token}`, `標頭：Authorization: Bearer ${token}`].join('\n')
  return <Token name={name} text={text}>請現在複製，交給管理那個 AI 助理或系統的人。AI 助理用 MCP 網址；不支援 MCP 的，匯入 API 說明。</Token>
}

/** 剛建立或更換的金鑰。 */
export function Token({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  return (
    <Copyable label="金鑰" text={text}>
      <strong>「{name}」的金鑰只顯示這一次。</strong>{children}
      {['localhost', '127.0.0.1'].includes(location.hostname) && <p className="error">你是用 {location.hostname} 打開的，其他電腦上的程式連不到這個網址。</p>}
    </Copyable>
  )
}

function Connection({ name, host, port, database, schema, ssl, username, password }: AppConnection) {
  const inUrl = (h: string) => (h.includes(':') ? `[${h}]` : h)
  const mode = { verify: 'verify-full', require: 'require', disable: 'disable' }[ssl]
  const text = [
    `主機：${host}`, `連接埠：${port}`, `資料庫：${database}`, ...(schema === 'public' ? [] : [`Schema：${schema}`]), `帳號：${username}`, `密碼：${password}`,
    `連線字串：postgresql://${username}:${password}@${inUrl(host)}:${port}/${encodeURIComponent(database)}?sslmode=${mode}`,
  ].join('\n')
  // 沒有網域的名稱（例如 localhost、db）只有同一台主機或同一個內部網路找得到。
  const local = !/[.:]/.test(host) || ['127.0.0.1', '::1'].includes(host)
  return (
    <Copyable label="連線資料" text={text}>
      <strong>「{name}」的連線資料。密碼只顯示這一次</strong>，請現在複製，貼到那個程式的 PostgreSQL 連線設定。
      {local && <p className="error">主機「{host}」是內部的名稱，其他電腦上的程式多半連不到。請問架設 tabloom 的人：「從別台電腦連資料庫，主機名稱是什麼？」再換掉下面的「{host}」。</p>}
    </Copyable>
  )
}
