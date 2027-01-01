import { HOME, hosted } from '../platform/hosted.ts'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ownsTable, type AccessKey, type AppAccount, type AppConnection, type Database, KEY_DAYS, type MemberKey, type RowLimit, type Table } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { names, RemoveButton } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { canText, untilText } from './MyKeysDialog.tsx'
import { A_KEY } from '../view/Filters.tsx'
import { columnsText, isComplete, isOpen, LimitFields, savedLimit } from '../access/LimitDialog.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { readSample } from '../../../shared/ai/howto.ts'
import { lasts } from './ProgramsDialog.tsx'

const ACCESS: Record<AppAccount['access'], string> = { view: '只能讀', edit: '可以讀和修改' }

type Shown = { id: string; name: string; token: string } | AppConnection

/** 讓 AI 助理或其他系統用金鑰查詢；報表工具可以直接連到資料庫。 */
export function AccountsDialog({ onMine, database, tables, onClose }: { /** 改成替自己的 AI 開金鑰。 */ onMine: () => void; database: Database; tables: Table[]; onClose: () => void }) {
  const [data, setData] = useState<{ keys: AccessKey[]; colleagues: MemberKey[]; accounts: AppAccount[]; canCreateAccounts: boolean } | null>(null)
  const [how, setHow] = useState<'key' | 'account'>(hosted ? 'account' : 'key')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  // 沒有限制的也要寫出來，伺服器才知道是真的要全部開放。
  // 選到的表格只開放哪幾筆、哪幾欄；limiting 是正在設定的那一張。
  const [limits, setLimits] = useState<Record<string, RowLimit>>({})
  const [limiting, setLimiting] = useState<{ table: Table; limit: RowLimit } | null>(null)
  const chosen = () => Object.fromEntries(picked.map((t) => [t, limits[t] ?? savedLimit(undefined, undefined)]))
  /** 0 是沒有期限。 */
  const [days, setDays] = useState(365)
  const [access, setAccess] = useState<AppAccount['access']>('view')
  const [editing, setEditing] = useState<AccessKey | null>(null)
  /** 正在改名稱或權限的帳號。 */
  const [changing, setChanging] = useState<AppAccount | null>(null)
  /** 要開放給它的表。 */
  const [opening, setOpening] = useState<string[]>([])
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
      const { token } = await account.addKey(database.id, name, picked, chosen(), days || undefined)
      setShown({ id: '', name: name.trim(), token })
    } else {
      const { connection, unshared } = await account.addAccount(database.id, name, access, days || undefined)
      setShown(connection)
      if (unshared.length) setMessage(`你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。`)
    }
    setName(''); setPicked([]); setLimits({})
    await load()
  }, () => {})
  const save = useAction(async () => {
    await account.setKeyTables(database.id, editing!.id, name, picked, chosen())
    setMessage(`已更改「${name.trim()}」，馬上生效。`)
    await load()
  }, () => stopEditing())
  const change = useAction(async () => {
    const { unshared } = await account.changeAccount(database.id, changing!.id, name, access, opening)
    setMessage(`已更改「${name.trim()}」，密碼不變。${unshared.length ? `你的資料庫帳號不能完整分享${names(unshared)}，請資料庫管理者開放。` : ''}`)
    await load()
  }, () => stopEditing())
  const stopEditing = () => { if (editing || changing) setName(''); setChanging(null); setOpening([]); setAccess('view'); setEditing(null); setPicked([]); setLimits({}); setLimiting(null) }
  const limitable = { limits, onLimit: (table: Table) => setLimiting({ table, limit: limits[table.name] ?? savedLimit(undefined, undefined) }) }
  const error = add.error || save.error || change.error || list.error

  const accessChoice = (
    <>
      <label>可以做什麼
        <select value={access} onChange={(e) => setAccess(e.target.value as AppAccount['access'])}>
          <option value="view">只能讀：可以查詢，不能修改</option>
          <option value="edit">可以讀和修改：能新增、修改和刪除資料</option>
        </select>
      </label>
      {access === 'edit' && <p className="notice warn"><strong>它的修改不經過 tabloom</strong>：沒有修改紀錄，也不能復原。</p>}
    </>
  )

  if (limiting) {
    const { table, limit } = limiting, back = () => setLimiting(null)
    return (
      <Dialog title={`「${name.trim() || '這把金鑰'}」看得到「${table.name}」的哪些資料`} onClose={back} wide>
        <form onSubmit={(e) => { e.preventDefault(); setLimits({ ...limits, [table.name]: limit }); back() }}>
          {!ownsTable(table) ? <p className="error">這張表不是用你的資料庫帳號建立的，不能設定。請資料庫管理者處理。</p>
            : <LimitFields database={database.id} table={table} limit={limit} who={A_KEY} preview={(l) => account.previewKeyLimit(database.id, table.name, l)} onChange={(limit) => setLimiting({ table, limit })} />}
          <Hint>按「完成」後，還要再按「{editing ? '儲存' : '建立金鑰'}」才會生效。</Hint>
          <div className="actions"><button type="button" onClick={back}>取消</button><button className="primary" disabled={!ownsTable(table) || !isComplete(limit)}>完成</button></div>
        </form>
      </Dialog>
    )
  }
  return (
    <Dialog title={`讓其他程式或 AI 使用「${database.name}」`} onClose={onClose} wide>
      {data && !data.canCreateAccounts
        ? <Hint>你的資料庫帳號不能建立其他帳號。請資料庫管理者開放 CREATEROLE，或直接向他申請一個帳號。</Hint>
        : editing ? (
          <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
            <label>給誰用<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
            <TablePicker legend="看得到哪些表格？" tables={tables} picked={picked} onChange={setPicked} {...limitable} />
            {editing.past.some((l) => picked.includes(l.table)) && <Hint className="notice" role="status">{names(editing.past.map((l) => l.table).filter((t) => picked.includes(t)))}以前開放過，先沿用當時的限制；要改請按那張表右邊的字。</Hint>}
            <div className="actions"><button type="button" onClick={stopEditing}>取消</button><button className="primary" disabled={save.busy || !picked.length || !name.trim()}>儲存</button></div>
          </form>
        ) : changing ? (
          <form onSubmit={(e) => { e.preventDefault(); change.run() }}>
            <label>給誰用<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} /></label>
            {accessChoice}
            {changing.closed.length > 0 && (
              <fieldset className="audience">
                <legend>還看不到的表格</legend>
                <Hint>這幾張刪除之後才開這個帳號，所以救回來時先不給它看。要開放請勾選。</Hint>
                {changing.closed.map((t) => <label className="toggle" key={t}><input type="checkbox" checked={opening.includes(t)} onChange={(e) => setOpening(e.target.checked ? [...opening, t] : opening.filter((n) => n !== t))} />{t}</label>)}
              </fieldset>
            )}
            <div className="actions"><button type="button" onClick={stopEditing}>取消</button><button className="primary" disabled={change.busy || !name.trim()}>儲存</button></div>
          </form>
        ) : !shown && (
          <form onSubmit={(e) => { e.preventDefault(); add.run() }}>
            <label>給誰用<input autoFocus required placeholder="例如：公司的 AI 助理、每月報表" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <fieldset className="rule-kinds">
              <legend>什麼要用這裡的資料？</legend>
              {hosted ? <Hint>平台不會把金鑰轉給 tabloom，所以其他系統只能直接連到資料庫。AI 助理請每個人在「讓我的 AI 幫忙」各自開放。</Hint>
                : <label className="toggle"><input type="radio" name="how" checked={how === 'key'} onChange={() => setHow('key')} />
                  <span>AI 助理或其他系統<span className="hint">大家共用的，只能查；看得到哪些表格、哪幾欄由你選</span></span></label>}
              <label className="toggle"><input type="radio" name="how" checked={how === 'account'} onChange={() => setHow('account')} />
                <span>報表工具<span className="hint">可以選只能讀；直接連到資料庫，看得到所有表格，以及之後新增的</span></span></label>
            </fieldset>
            {how === 'key' && <p className="notice">只有你自己的 AI 助理要用，或想讓它幫你改資料？<button type="button" className="link" onClick={onMine}>讓我的 AI 幫忙</button></p>}
            {how === 'key' ? <TablePicker legend="看得到哪些表格？" tables={tables} picked={picked} onChange={setPicked} {...limitable} /> : accessChoice}
            <label>可以用多久
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}<option value={0}>沒有期限</option></select></label>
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
            <button className="link" aria-label={`更改「${k.name}」的名稱與看得到的表格`} title={k.tables.map((t) => { const l = k.limits.find((x) => x.table === t); return l ? `${t}（${limitText(l)}）` : t }).join('、')} onClick={() => { setShown(null); setMessage(''); setChanging(null); setName(k.name); setPicked(k.tables); setLimits(Object.fromEntries([...k.past, ...k.limits].map((l) => [l.table, savedLimit(tables.find((t) => t.name === l.table), l)]))); setEditing(k) }}>
              {!k.tables.length ? '什麼都看不到' : k.tables.length > 2 ? `看得到 ${k.tables.length} 張表` : `只看得到${names(k.tables)}`}{k.limits.some((l) => !l.active) ? '，限制已失效，重新設定' : `${k.limits.length ? '的一部分' : ''}，更改`}</button>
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
            <button className="link" aria-label={`更改「${a.name}」的名稱或權限`} onClick={() => { stopEditing(); setShown(null); setMessage(''); setName(a.name); setAccess(a.access); setChanging(a) }}>{ACCESS[a.access]}{a.closed.length > 0 && `，${a.closed.length} 張表還沒開放`}，更改</button>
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

const limitText = (l: RowLimit) => [l.filters.length ? '部分資料' : '', columnsText(l.columns)].filter(Boolean).join('，')

export function TablePicker({ legend, tables, picked, onChange, hint, limits, onLimit }: { /** 只開放哪幾筆、哪幾欄。 */ limits?: Record<string, RowLimit>; onLimit?: (table: Table) => void; hint?: string; legend: string; tables: Table[]; picked: string[]; onChange: (picked: string[]) => void }) {
  // 給其他系統的金鑰讀不到草稿；自己的金鑰和本人看得到的一樣。
  const closed = (t: Table) => !!onLimit && !!t.draft
  // 連到沒有選的表格時，那個欄位不會出現，要先說。
  const missing = tables.filter((t) => picked.includes(t.name)).flatMap((t) => t.fields.filter((f) => f.linkTable && !f.lookup && !picked.includes(f.linkTable)).map((f) => ({ table: t.name, field: f.name, to: f.linkTable! })))
  const hiddenDetails = [...new Set(tables.filter((t) => picked.includes(t.name)).flatMap((t) => t.fields.flatMap((f) => f.cell?.table ?? [])))].filter((d) => !picked.includes(d))
  return (
    <fieldset className="audience">
      <legend>{legend}</legend>
      <div className="people">
        {tables.map((t) => (
          <div className="inline" key={t.name}>
          <label className="toggle"><input type="checkbox" checked={picked.includes(t.name)} disabled={closed(t) && !picked.includes(t.name)} onChange={(e) => onChange(e.target.checked ? [...picked, t.name] : picked.filter((n) => n !== t.name))} />
            <span className="ellipsis">{t.name}</span>{t.draft && <small className="side-stage">{closed(t) ? '草稿，變成正式才能開放' : '草稿'}</small>}</label>
          {onLimit && picked.includes(t.name) && <button type="button" className="link" aria-label={`「${t.name}」看得到哪些資料`} onClick={() => onLimit(t)}>{limits?.[t.name] && !isOpen(limits[t.name]!) ? `${limitText(limits[t.name]!)}，更改` : '只給看一部分？'}</button>}
          </div>
        ))}
      </div>
      {hiddenDetails.length > 0 && <Hint className="notice">{hiddenDetails.map((d) => `「${d}」`).join('、')}存的是寬表的每一格，那幾欄的內容也會一起開放；裡面另外加的欄位不會。</Hint>}
      {missing.length > 0 && <Hint className="notice">{missing.map((m) => `「${m.table}」的「${m.field}」`).join('、')}要一起勾選{[...new Set(missing.map((m) => `「${m.to}」`))].join('、')}才看得到。</Hint>}
      {picked.length > 0 && <Hint>{hint ?? `拿到金鑰的程式看得到這${picked.length > 1 ? `${picked.length} 張` : '張'}表${picked.some((t) => limits?.[t] && !isOpen(limits[t]!)) ? '的內容，除了上面設定不給看的' : '的全部內容，包含你對某些同事藏起來的'}。之後新增的表格不會自動開放。`}</Hint>}
    </fieldset>
  )
}

function Copyable({ label, text, children, onCopied }: { label: string; text: string; children: ReactNode; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false), done = () => { setCopied(true); onCopied?.() }
  const box = useRef<HTMLTextAreaElement>(null)
  return (
    <div className="notice" role="status">
      {children}
      <textarea ref={box} readOnly aria-label={label} rows={text.split('\n').length + 5} value={text} onCopy={onCopied} onFocus={(e) => e.target.select()} />
      <div className="inline"><button type="button" className="primary" onClick={() => {
        box.current!.select()
        // 內網沒有加密連線時，瀏覽器不提供 clipboard，改用舊的寫法。
        if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => {})
        else if (document.execCommand('copy')) done()
      }}>{copied ? '已複製' : '複製'}</button></div>
    </div>
  )
}

export function Key({ name, token, onCopied }: { name: string; token: string; onCopied?: () => void }) {
  const text = readSample(name, token, HOME)
  return <Token name={name} text={text} onCopied={onCopied}>請現在複製，交給管理那個 AI 助理或系統的人。AI 助理用 MCP 網址；不支援 MCP 的，匯入 API 說明。</Token>
}

/** 剛建立或更換的金鑰。 */
export function Token({ name, text, children, onCopied }: { name: string; text: string; children: ReactNode; onCopied?: () => void }) {
  return (
    <Copyable label="金鑰" text={text} onCopied={onCopied}>
      <strong>「{name}」的金鑰只顯示這一次。</strong>{children}
      {['localhost', '127.0.0.1'].includes(location.hostname) && <p className="error">你是用 {location.hostname} 打開的，其他電腦上的程式連不到這個網址。</p>}
    </Copyable>
  )
}

export function Connection({ name, host, port, database, schema, ssl, username, password, onCopied }: AppConnection & { onCopied?: () => void }) {
  const inUrl = (h: string) => (h.includes(':') ? `[${h}]` : h)
  const mode = { verify: 'verify-full', require: 'require', disable: 'disable' }[ssl]
  const text = [
    `主機：${host}`, `連接埠：${port}`, `資料庫：${database}`, ...(schema === 'public' ? [] : [`Schema：${schema}`]), `帳號：${username}`, `密碼：${password}`,
    `連線字串：postgresql://${username}:${password}@${inUrl(host)}:${port}/${encodeURIComponent(database)}?sslmode=${mode}`,
  ].join('\n')
  // 沒有網域的名稱（例如 localhost、db）只有同一台主機或同一個內部網路找得到。
  const local = !/[.:]/.test(host) || ['127.0.0.1', '::1'].includes(host)
  return (
    <Copyable label="連線資料" text={text} onCopied={onCopied}>
      <strong>「{name}」的連線資料。密碼只顯示這一次</strong>，請現在複製，貼到那個程式的 PostgreSQL 連線設定。
      {local && <p className="error">主機「{host}」是內部的名稱，其他電腦上的程式多半連不到。請問架設 tabloom 的人：「從別台電腦連資料庫，主機名稱是什麼？」再換掉下面的「{host}」。</p>}
    </Copyable>
  )
}
