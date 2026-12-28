import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppAccount, AppConnection, Database } from '../../shared/types.ts'
import { account } from './api.ts'
import { names, RemoveButton } from './DatabaseDialogs.tsx'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'

const ACCESS: Record<AppAccount['access'], string> = { view: '只能讀', edit: '可以讀和修改' }

/** 其他程式直接連線到同一份資料，不經過 tabloom。 */
export function AccountsDialog({ database, onClose }: { database: Database; onClose: () => void }) {
  const [data, setData] = useState<{ accounts: AppAccount[]; canCreateAccounts: boolean } | null>(null)
  const [name, setName] = useState('')
  const [access, setAccess] = useState<AppAccount['access']>('view')
  const [shown, setShown] = useState<AppConnection | null>(null)
  const [message, setMessage] = useState('')
  const load = useCallback(() => account.accounts(database.id).then(setData), [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const add = useAction(async () => {
    const { connection, unshared } = await account.addAccount(database.id, name, access)
    setShown(connection)
    setMessage(unshared.length ? `你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。` : '')
    setName('')
    await load()
  }, () => {})
  const error = add.error || list.error

  return (
    <Dialog title={`讓其他程式或 AI 使用「${database.name}」`} onClose={onClose} wide>
      {data && !data.canCreateAccounts
        ? <p className="hint">你的資料庫帳號不能建立其他帳號。請資料庫管理者開放 CREATEROLE，或直接向他申請一個帳號。</p>
        : !shown && (
          <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
            <p className="hint">建立一組專用的帳號，報表工具、其他系統或 AI 助理就能直接連線，用的是同一份資料。包含所有表格，以及之後新增的表格。</p>
            <label>給誰用<input autoFocus required placeholder="例如：每月報表" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>可以做什麼
              <select value={access} onChange={(e) => setAccess(e.target.value as AppAccount['access'])}>
                <option value="view">只能讀：可以查詢，不能修改</option>
                <option value="edit">可以讀和修改：能新增、修改和刪除資料</option>
              </select>
            </label>
            {access === 'edit' && <p className="notice warn"><strong>它的修改不經過 tabloom</strong>，所以不會留下修改紀錄，也不能在這裡復原。只給信得過的程式使用。</p>}
            <div className="actions"><button className="primary" disabled={add.busy || !data || !name.trim()}>{add.busy ? '建立中…' : '建立帳號'}</button></div>
          </form>
        )}
      {error && <p className="error" role="alert">{error}</p>}
      {shown && <Connection key={shown.password} {...shown} />}
      {message && <p className="notice" role="status">{message}</p>}
      <ul className="people">
        {data?.accounts.map((a) => (
          <li key={a.id}>
            <span className="ellipsis" title={a.username}>{a.name}</span>
            <span className="hint">{ACCESS[a.access]}</span>
            <RemoveButton label={`更換「${a.name}」的密碼`} text="換新密碼" confirm="舊密碼會馬上失效，確定？" action={async () => setShown(await account.resetAccount(database.id, a.id))} />
            <RemoveButton label={`刪除「${a.name}」`} text="刪除" confirm="對方會馬上連不進來，確定？" action={async () => {
              await account.removeAccount(database.id, a.id)
              setShown((s) => (s?.username === a.username ? null : s))
              await load()
            }} />
          </li>
        ))}
      </ul>
      <div className="actions">{shown && <button onClick={() => setShown(null)}>再建立一個</button>}<button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function Connection({ name, host, port, database, schema, ssl, username, password }: AppConnection) {
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const inUrl = (h: string) => (h.includes(':') ? `[${h}]` : h)
  const mode = { verify: 'verify-full', require: 'require', disable: 'disable' }[ssl]
  const text = [
    `主機：${host}`, `連接埠：${port}`, `資料庫：${database}`, ...(schema === 'public' ? [] : [`Schema：${schema}`]), `帳號：${username}`, `密碼：${password}`,
    `連線字串：postgresql://${username}:${password}@${inUrl(host)}:${port}/${encodeURIComponent(database)}?sslmode=${mode}`,
  ].join('\n')
  // 沒有網域的名稱（例如 localhost、db）只有同一台主機或同一個內部網路找得到。
  const local = !/[.:]/.test(host) || ['127.0.0.1', '::1'].includes(host)
  return (
    <div className="notice" role="status">
      <strong>「{name}」的連線資料。密碼只顯示這一次</strong>，請現在複製，貼到那個程式的 PostgreSQL 連線設定。
      {local && <p className="error">主機「{host}」是內部的名稱，其他電腦上的程式多半連不到。請問架設 tabloom 的人：「從別台電腦連資料庫，主機名稱是什麼？」再換掉下面的「{host}」。</p>}
      <textarea ref={box} readOnly aria-label="連線資料" rows={text.split('\n').length + 2} value={text} onFocus={(e) => e.target.select()} />
      <div className="inline"><button type="button" className="primary" onClick={() => {
        box.current!.select()
        navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})
      }}>{copied ? '已複製' : '複製'}</button></div>
    </div>
  )
}
