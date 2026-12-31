import { useEffect, useState } from 'react'
import { canFill, canSend, canTrigger, fitsFill, isComplete, type Automated, type Automation, type AutomationCheck, type AutomationConfig, type Condition, type Field, type Fill, type HookInfo, type Table } from '../../shared/types.ts'
import { AUTOMATED, clock, useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { A_KEY, Filters } from './Filters.tsx'
import { conditionText } from './format.ts'
import { linkTo } from './place.ts'
import { copyToClipboard, Dialog, Hint } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

const personName = (email: string) => email.split('@')[0]!

interface Props { table: Table; tables: Table[]; /** 只有管理者能通知其他系統。 */ owner: boolean; onClose: () => void; onDone: (text: string) => void; /** 一打開就看哪一個送出的紀錄。 */ show?: string }

/** 某一筆變成什麼樣子時，自動做什麼。 */
export function AutomationDialog({ table, tables, owner, onClose, onDone, show }: Props) {
  const api = useApi()
  const [list, setList] = useState<Automation[] | null>(null)
  const [people, setPeople] = useState<string[]>([])
  const [editing, setEditing] = useState<Automation | 'new' | null>(null)
  const [failed, setFailed] = useState('')
  const load = () => api.automations(table.name).then((r) => { setPeople(r.people); setList(r.automations); return r.automations })
  useEffect(() => { load().then((l) => { if (!l.length) setEditing('new') }, (e: Error) => setFailed(e.message)) }, [api, table])
  const { error, busy, run } = useAction(async (action: () => Promise<unknown>) => { await action(); await load() }, () => {})
  const [removing, setRemoving] = useState<string | null>(null)
  const [outside, setOutside] = useState<string | null>(show ?? null)

  if (editing) return <Edit table={table} tables={tables} owner={owner} people={people} was={editing === 'new' ? null : editing} title={editing === 'new' ? '新增自動化' : '修改自動化'}
    onClose={() => (list?.length ? setEditing(null) : onClose())}
    onDone={(text, id, sends) => { if (sends) { setEditing(null); setOutside(id); void load().catch(() => {}) } else { onClose(); onDone(text) } }} />
  return (
    <Dialog title={`「${table.name}」的自動化`} onClose={onClose}>
      {!list && !failed && <p className="hint">讀取中…</p>}
      <ul className="automations">
        {list?.map((a) => {
          const locked = !a.config || (!!a.config.send && !owner)
          return (
            <li key={a.id} data-off={!a.active || undefined}>
              <div>
                <strong>{a.name}</strong>
                <p>{a.config ? `變成${conditionText(a.config, table.fields)}時，${doingText(a.config)}` : '內容和你看不到的表格有關。'}</p>
                {a.error && <p className="error">{a.active ? '上次沒有做成：' : '已經停下來：'}{a.error}</p>}
                {!!a.unsent && <p className="error">有 {a.unsent} 筆沒有通知到其他系統{owner ? '' : '，請管理者處理'}。</p>}
                {a.trying && <p className={a.trying.error ? 'error' : 'hint'}>有 {a.trying.count} 筆還沒送到其他系統，{a.active && !a.error ? a.trying.error ? '會再試' : '正在送' : '重新啟用後才會送'}。{a.trying.error}</p>}
                <Hint>{a.last ? `上次在 ${when.format(new Date(a.last.at))}，${[a.last.told && `通知 ${a.last.told} 人`, a.last.made && `新增 ${a.last.made} 筆`, a.last.sent && !a.unsent && !a.trying && `送出 ${a.last.sent} 筆`].filter(Boolean).join('、') || (a.unsent || a.trying ? '有符合的' : a.config ? '沒有要做的' : '做過一次')}${a.last.note ? `。${a.last.note}` : ''}` : '還沒有遇到符合的'}{a.by && `　用 ${personName(a.by)} 的權限做`}</Hint>
              </div>
              <div className="automation-tools">
                <label className="toggle"><input type="checkbox" checked={a.active} disabled={busy || (!a.active && (locked || !!a.error))} onChange={(e) => { const on = e.target.checked; run(() => api.turnAutomation(a.id, on)) }} />啟用</label>
                {!locked && <button className="link" aria-label={`修改：${a.name}`} onClick={() => setEditing(a)}>修改</button>}
                {a.config?.send && owner && <button className="link" aria-expanded={outside === a.id} onClick={() => setOutside(outside === a.id ? null : a.id)}>送出的紀錄與簽章</button>}
                {removing === a.id ? <button className="link danger-text" disabled={busy} onClick={() => run(() => api.deleteAutomation(a.id))}>確定刪除</button>
                  : <button className="link" aria-label={`刪除：${a.name}`} onClick={() => setRemoving(a.id)}>刪除</button>}
              </div>
              {outside === a.id && <Outside id={a.id} name={a.name} table={table} fields={a.config!.send!.fields} onChanged={() => void load().catch(() => {})} />}
            </li>
          )
        })}
      </ul>
      {(failed || error) && <p className="error" role="alert">{failed || error}</p>}
      <div className="actions">
        <button type="button" onClick={onClose}>關閉</button>
        {list && <button className="primary" onClick={() => setEditing('new')}>＋ 再加一個</button>}
      </div>
    </Dialog>
  )
}

const quoted = (names: string[]) => names.map((n) => `「${n}」`).join('、')
function doingText({ notify, create, send }: AutomationConfig) {
  return [notify && `通知${[...notify.fields.map((f) => `「${f}」的人`), ...notify.people.map(personName)].join('、')}`, create && `在「${create.table}」新增一筆`, send && `把${quoted(send.fields.slice(0, 3))}${send.fields.length > 3 ? `等 ${send.fields.length} 欄` : ''}送給其他系統`].filter(Boolean).join('，並')
}

/** 先猜每一欄要填什麼，多半不必再改：連回這一筆、名稱一樣的照抄、日期填今天。 */
function guess(from: Table, to: Table): Fill[] {
  const fields = to.fields.filter(canFill), self = fields.find((f) => f.linkTable === from.name)
  return fields.flatMap((f): Fill[] => {
    if (f === self) return [{ field: f.name, self: true }]
    const same = from.fields.find((x) => x.name === f.name && fitsFill(f, x))
    if (same) return [{ field: f.name, from: same.name }]
    if (f.name === to.labelField) {
      const label = from.fields.find((x) => x.name === from.labelField)
      if (label && fitsFill(f, label)) return [{ field: f.name, from: label.name }]
    }
    if (f.kind === 'text' && /(單|文|編|序)號$/.test(f.name)) return [{ field: f.name, serial: true }]
    if (f.kind === 'select' && /狀態|進度|結果/.test(f.name) && f.options?.[0]) return [{ field: f.name, value: f.options[0] }]
    if (f.kind === 'date' && (f.required || /建立|申請|登記|開始|^日期$/.test(f.name))) return [{ field: f.name, days: 0 }]
    return []
  })
}

function Edit({ table, tables, owner, people, was, title, onClose, onDone }: Omit<Props, 'onDone'> & { people: string[]; was: Automation | null; title: string; onDone: (text: string, id: string, sends: boolean) => void }) {
  const api = useApi()
  const persons = table.fields.filter((f) => f.kind === 'person'), targets = tables.filter((t) => t.can.insert && t.primaryKey && t.fields.some(canFill))
  const [condition, setCondition] = useState<Condition>(was?.config ?? { match: 'all', filters: [] })
  const [notify, setNotify] = useState(was?.config?.notify)
  const [create, setCreate] = useState(was?.config?.create)
  const [send, setSend] = useState(was?.config?.send)
  const [url, setUrl] = useState('')
  const [named, setNamed] = useState(was?.name)
  const [agreed, setAgreed] = useState('')
  const fields = table.fields.filter(canTrigger)
  const ready = condition.filters.length > 0 && condition.filters.every(isComplete)
  const auto = ready ? conditionText(condition, table.fields).slice(0, 100) : ''
  const name = named ?? auto
  const to = create && tables.find((t) => t.name === create.table)
  // 選了要填、還沒填內容的不送出。
  const blank = create?.values.find((v) => v.value === '')?.field
  const config: AutomationConfig = { match: condition.match, filters: condition.filters, zone: clock().timeZone, ...(notify && { notify }), ...(create && { create }), ...(send && { send }) }
  const whole = ready && !blank && !!(notify || create || send) && (!notify || notify.fields.length + notify.people.length > 0) && (!create || create.values.length > 0) && (!send || send.fields.length > 0)
  const key = whole ? JSON.stringify(config) : ''
  const [check, setCheck] = useState<{ key: string; result?: AutomationCheck; error?: string } | null>(null)
  useEffect(() => {
    if (!key) return
    const abort = new AbortController()
    const timer = setTimeout(() => api.checkAutomation(table.name, config, abort.signal).then((result) => setCheck({ key, result }), (e: Error) => { if (!abort.signal.aborted) setCheck({ key, error: e.message }) }), 300)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table, key])
  const checked = check?.key === key && key ? check : null, seenBy = checked?.result?.seenBy ?? []
  const save = useAction(async () => {
    const r = await api.saveAutomation(table.name, was?.id ?? null, { name: name.trim() || auto, config: { ...config, ...(seenBy.length && { seenBy }) }, ...(send && url.trim() && { url: url.trim() }) })
    onDone(`${was ? '改好了' : '已經開始'}。之後有資料符合「${auto}」，就會${doingText(config)}`, r.id, !!send)
  }, () => {})
  const toggleIn = (list: string[], name: string, on: boolean) => (on ? [...list, name] : list.filter((n) => n !== name))

  return (
    <Dialog use="automate" title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <fieldset className="automate-when">
          <legend>「{table.name}」的某一筆，變成怎樣的時候？</legend>
          <Filters text="看哪個欄位？" fields={fields} value={condition} who={A_KEY} onChange={setCondition} />
          {ready && <Hint>原本不是，改成是的那一刻才做；新增的時候就是，也算。</Hint>}
        </fieldset>
        {ready && <fieldset className="automate-do">
          <legend>要自動做什麼？</legend>
          <label className="toggle"><input type="checkbox" checked={!!notify} onChange={(e) => setNotify(e.target.checked ? { fields: persons.slice(0, 1).map((f) => f.name), people: [] } : undefined)} />
            <span>通知同事<span className="hint">在他的 tabloom 左上角出現，按了就打開那一筆</span></span></label>
          {notify && <div className="automate-part">
            {persons.map((f) => <label className="toggle" key={f.name}><input type="checkbox" checked={notify.fields.includes(f.name)} onChange={(e) => setNotify({ ...notify, fields: toggleIn(notify.fields, f.name, e.target.checked) })} />那一筆「{f.name}」填的人</label>)}
            {notify.people.map((p) => <label className="toggle" key={p}><input type="checkbox" checked onChange={() => setNotify({ ...notify, people: toggleIn(notify.people, p, false) })} />{p}</label>)}
            <select aria-label="固定通知誰" value="" onChange={(e) => setNotify({ ...notify, people: [...notify.people, e.target.value] })}>
              <option value="" disabled>{persons.length || notify.people.length ? '＋ 每次也通知…' : '每次都通知誰？'}</option>
              {people.filter((p) => !notify.people.includes(p)).map((p) => <option key={p}>{p}</option>)}
            </select>
            <Hint>看不到那一筆的人不會收到。自己改的不會通知自己。</Hint>
          </div>}
          <label className="toggle"><input type="checkbox" checked={!!create} disabled={!targets.length} onChange={(e) => {
            // 不替他選同一張表：做完一件就會多一筆一樣的。
            const others = targets.filter((t) => t.name !== table.name), first = others.find((t) => t.fields.some((f) => f.linkTable === table.name && canFill(f))) ?? (others.length === 1 ? others[0] : undefined)
            setCreate(e.target.checked ? { table: first?.name ?? '', values: first ? guess(table, first) : [] } : undefined)
          }} />
            <span>在另一張表新增一筆<span className="hint">{targets.length ? '例如案子完成了，就在「驗收」加一筆' : '你沒有可以新增資料的表'}</span></span></label>
          {create && <div className="automate-part">
            <label>新增到哪張表？<select value={create.table} onChange={(e) => setCreate({ table: e.target.value, values: guess(table, tables.find((t) => t.name === e.target.value)!) })}>
              {!create.table && <option value="" disabled>請選擇</option>}
              {targets.toSorted((a, b) => Number(a.name === table.name) - Number(b.name === table.name)).map((t) => <option key={t.name} value={t.name}>{t.name}{t.name === table.name && '（就是這張表）'}</option>)}
            </select></label>
            {to && <Fills from={table} to={to} values={create.values} onChange={(values) => setCreate({ ...create, values })} />}
          </div>}
          {(owner || send) && <label className="toggle"><input type="checkbox" checked={!!send} onChange={(e) => setSend(e.target.checked ? { fields: table.labelField ? [table.labelField] : [] } : undefined)} />
            <span>通知其他系統（webhook）<span className="hint">送到你給的網址，由對方的程式接收</span></span></label>}
          {send && <div className="automate-part">
            <label>{was?.config?.send ? '換成另一個網址（不換就留空白）' : '對方給的網址'}<input type="url" value={url} autoComplete="off" placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></label>
            <p className="part-title">送出哪些欄位？</p>
            <div className="field-choices">{table.fields.filter(canSend).map((f) => <label className="toggle" key={f.name}><input type="checkbox" checked={send.fields.includes(f.name)} onChange={(e) => setSend({ fields: table.fields.map((x) => x.name).filter((n) => (n === f.name ? e.target.checked : send.fields.includes(n))) })} />{f.name}</label>)}</div>
            <Hint>勾選的內容會離開 tabloom，對方系統的人不受這裡的權限限制。</Hint>
          </div>}
        </fieldset>}
        {whole && <label>名稱（通知裡會看到）<input value={name} maxLength={100} onChange={(e) => setNamed(e.target.value)} /></label>}
        {checked?.result && <Preview config={config} check={checked.result} />}
        {seenBy.length > 0 && <label className="notice warn"><input type="checkbox" checked={agreed === seenBy.join()} onChange={(e) => setAgreed(e.target.checked ? seenBy.join() : '')} />
          <span>{seenBy.map(personName).join('、')}原本看不到條件或要填的部分內容，自動新增到「{create?.table}」後就會看到。這樣沒關係</span></label>}
        {(save.error || checked?.error) && <p className="error" role="alert">{save.error || checked?.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !checked?.result || (seenBy.length > 0 && agreed !== seenBy.join()) || (!!send && !was?.config?.send && !url.trim())}>{was ? '儲存' : '開始自動做'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 新增的那一筆，每一欄填什麼。 */
function Fills({ from, to, values, onChange }: { from: Table; to: Table; values: Fill[]; onChange: (values: Fill[]) => void }) {
  const set = (field: string, fill: Omit<Fill, 'field'> | null) => onChange([...values.filter((v) => v.field !== field), ...(fill ? [{ field, ...fill }] : [])])
  return (
    <div className="fills">
      <p className="part-title">新的那一筆填什麼？</p>
      {to.fields.filter(canFill).map((f) => {
        const v = values.find((x) => x.field === f.name), day = f.kind === 'date' || f.kind === 'datetime'
        const way = !v ? '' : v.from !== undefined ? `from:${v.from}` : v.self ? 'self' : v.days !== undefined ? 'days' : v.serial ? 'serial' : 'value'
        return (
          <div className="fill" key={f.name}>
            <span>{f.name}{f.required && '（必填）'}</span>
            <select aria-label={`「${f.name}」填什麼`} value={way} onChange={(e) => {
              const w = e.target.value
              set(f.name, w === '' ? null : w === 'self' ? { self: true } : w === 'days' ? { days: 0 } : w === 'serial' ? { serial: true } : w === 'value' ? { value: f.kind === 'checkbox' ? 'true' : '' } : { from: w.slice(5) })
            }}>
              <option value="">不填</option>
              {f.linkTable === from.name && <option value="self">連到這一筆</option>}
              {from.fields.filter((x) => fitsFill(f, x)).map((x) => <option key={x.name} value={`from:${x.name}`}>這一筆的「{x.name}」</option>)}
              {day && <option value="days">從當天算起</option>}
              {f.kind === 'text' && <option value="serial">接著編號</option>}
              {!f.linkTable && <option value="value">每次都一樣…</option>}
            </select>
            {way === 'days' && <label className="fill-more"><input type="number" aria-label={`「${f.name}」幾天後`} value={v!.days} min={-3650} max={3650} onChange={(e) => set(f.name, { days: Math.trunc(Number(e.target.value)) || 0 })} />天後{v!.days === 0 && '（當天）'}</label>}
            {way === 'value' && <div className="fill-more">{f.kind === 'checkbox'
              ? <select aria-label={`「${f.name}」的內容`} value={v!.value} onChange={(e) => set(f.name, { value: e.target.value })}><option value="true">有勾選</option><option value="false">沒有勾選</option></select>
              : <ValueInput autoFocus={!v!.value} field={f as Field} value={v!.value!} onChange={(x) => set(f.name, { value: x === null ? '' : String(x) })} />}</div>}
          </div>
        )
      })}
    </div>
  )
}

function Preview({ config, check: { now, sample } }: { config: AutomationConfig; check: AutomationCheck }) {
  return (
    <div className="notice" role="status">
      {sample && config.create && <><p>例如「{sample.label}」，會在「{config.create.table}」新增：</p><dl className="sample">{sample.values.map((v) => <div key={v.field}><dt>{v.field}</dt><dd>{v.text}</dd></div>)}</dl></>}
      <p>{now ? `現在已經有 ${now.toLocaleString()} 筆是這樣，不會補做，只算之後變成的。` : '現在還沒有這樣的資料。'}</p>
    </div>
  )
}

const STATES = { waiting: '還沒送到，會再試', sent: '已送到', failed: '沒送到', dropped: '沒送到，不再送' }
/** 送給其他系統的紀錄，以及讓對方確認是 tabloom 送的密鑰。 */
function Outside({ id, name, table, fields, onChanged }: { id: string; name: string; table: Table; fields: string[]; onChanged: () => void }) {
  const api = useApi()
  const [hook, setHook] = useState<HookInfo | null>(null)
  const [failed, setFailed] = useState('')
  const [said, setSaid] = useState('')
  const [shown, setShown] = useState(false)
  const load = () => api.hook(id).then(setHook, (e: Error) => setFailed(e.message))
  useEffect(() => { void load() }, [api, id])
  const act = useAction(async (action: () => Promise<unknown>, text: string) => { setSaid(''); await action(); setSaid(text); await load(); onChanged() }, () => {})
  if (!hook) return <p className={failed ? 'error' : 'hint'}>{failed || '讀取中…'}</p>
  const sample = { type: 'row.matched', timestamp: new Date(0).toISOString().replace('1970', '2026'), data: { automation: name, table: table.name, id: '1', values: Object.fromEntries(fields.map((n) => {
    const f = table.fields.find((x) => x.name === n)
    return [n, f?.linkTable ? { id: '1', name: '…' } : f?.kind === 'multi' ? ['…'] : f?.kind === 'checkbox' ? true : '…']
  })) } }
  const lost = hook.sends.filter((s) => s.state === 'failed').length
  return (
    <div className="outside">
      <p>送到 {hook.host}。<button type="button" className="link" disabled={act.busy} onClick={() => act.run(() => api.testHook(id), '對方收到測試了')}>送一則測試</button></p>
      <Hint>把這組密鑰交給對方的工程師，他的程式才能確認是 tabloom 送的（格式是 Standard Webhooks）。</Hint>
      <p className="secret"><code>{shown ? hook.secret : '•'.repeat(24)}</code><button type="button" className="link" onClick={() => setShown(!shown)}>{shown ? '藏起來' : '顯示'}</button><button type="button" className="link" onClick={() => { if (copyToClipboard(hook.secret)) setSaid('已複製密鑰') }}>複製</button></p>
      <details><summary>對方會收到什麼</summary><pre>{JSON.stringify(sample, null, 2)}</pre><Hint>每一筆各送一次（POST）。對方回覆 2xx 才算收到；太忙或連不上時，會隔 1 分鐘到 12 小時再試 5 次。同一筆重送時 webhook-id 不變。</Hint></details>
      {act.error ? <p className="error" role="alert">{act.error}</p> : said && <p className="notice" role="status">{said}</p>}
      {hook.sends.length === 0 ? <Hint>還沒有送過。</Hint> : <ul className="sends">{hook.sends.map((s) => <li key={s.id}><span className="ellipsis">{s.label ?? `第 ${s.row} 筆`}</span><span data-state={s.state}>{STATES[s.state]}</span><span className="hint">{when.format(new Date(s.at))}{s.error && `　${s.error}`}</span></li>)}</ul>}
      {lost > 0 && <button type="button" disabled={act.busy} onClick={() => act.run(() => api.retryHook(id), '正在重送，等一下再打開看結果')}>重送沒送到的</button>}
      {lost > 0 && <button type="button" className="link" disabled={act.busy} onClick={() => act.run(() => api.dropHook(id), '好，不再提醒這幾筆')}>不用再送</button>}
    </div>
  )
}

/** 剛才的修改自動做了什麼。 */
export function AutomatedNote({ db }: { db: string }) {
  const [list, setList] = useState<Automated[]>([])
  useEffect(() => {
    const show = (e: Event) => setList((e as CustomEvent<Automated[]>).detail)
    addEventListener(AUTOMATED, show)
    return () => removeEventListener(AUTOMATED, show)
  }, [])
  useEffect(() => { if (!list.length) return; const timer = setTimeout(() => setList([]), 12_000); return () => clearTimeout(timer) }, [list])
  const shown = list.flatMap((a) => {
    const what = [a.told && `已通知 ${a.told} 人`, a.made && `在「${a.made.table}」新增了 ${a.made.ids.length} 筆`, a.sent && `會通知其他系統 ${a.sent} 筆`, a.note].filter(Boolean).join('，')
    return what ? [{ a, what }] : []
  })
  if (!shown.length) return null
  return (
    <div className="automated" role="status">
      <ul>{shown.slice(0, 3).map(({ a, what }, i) => <li key={i}>自動：{what}{a.made && <> <a href={a.made.ids.length === 1 ? linkTo(db, a.made.table, a.made.ids[0]!) : `#${[db, a.made.table].map(encodeURIComponent).join('/')}`} onClick={() => setList([])}>打開</a></>}</li>)}</ul>
      <button className="icon" aria-label="關閉訊息" onClick={() => setList([])}>✕</button>
    </div>
  )
}
