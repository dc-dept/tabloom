import { useCallback, useEffect, useState } from 'react'
import { canBeUnique, isBorrowed, KEY_DAYS, KEY_SOON, ownsTable, type Database, type Field, type MadeTable, type Program, type ProgramNews, type ProgramSettings, type ProgramTable, type Table } from '../../../shared/types.ts'
import { Token } from './AccountsDialog.tsx'
import { account, CHANGED, useApi, type DatabaseApi } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import { HOME } from '../platform/hosted.ts'
import { useAction } from '../ui/dialogs.tsx'
import type { Duty } from '../notify/Reminders.tsx'
import { tableHref } from '../ui/place.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = (at: string) => new Date(at).toLocaleDateString('zh-TW')
const lasts = (days: number) => (days === 365 ? '一年' : `${days} 天`)
const short = (email: string) => email.split('@')[0]
const EMPTY: ProgramSettings = { name: '', tables: [], create: true, remove: false }

const canSend = (f: Field) => !f.readonly && !f.primaryKey && f.kind !== 'file' && f.kind !== 'other'
const canWrite = (t: Table) => (t.can.insert || t.can.update) && !!t.primaryKey && !t.archived
/** 可以拿來認出同一筆的：已經設定不能重複的排前面；不是自己負責的表只能用已經設定好的。 */
function keysOf(t: Table): string[][] {
  const set = t.rules.flatMap((r) => (r.kind === 'unique' && r.fields.every((n) => t.fields.some((f) => f.name === n && canSend(f))) ? [r.fields] : []))
  const label = (a: Field) => (a.name === t.labelField ? 0 : 1)
  return [...set, ...(ownsTable(t) ? t.fields.filter((f) => canSend(f) && !isBorrowed(f) && canBeUnique(f) && !set.some((s) => s.length === 1 && s[0] === f.name)).sort((a, b) => label(a) - label(b)).map((f) => [f.name]) : [])]
}

/** 要提醒的，和「要處理的」其他事放在一起。 */
export function useProgramDuties(api: DatabaseApi | null, open: () => void): Duty[] {
  const [news, setNews] = useState<ProgramNews | null>(null)
  useEffect(() => {
    setNews(null)
    if (!api) return
    let live = true, timer: ReturnType<typeof setTimeout>
    const load = () => { api.programNews().then((n) => { if (live) setNews(n) }, () => {}) }
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 500) }
    load()
    addEventListener(CHANGED, soon)
    addEventListener('focus', soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon); removeEventListener('focus', soon) }
  }, [api])
  if (!news) return []
  const left = (at: string) => Math.max(1, Math.ceil((Date.parse(at) - Date.now()) / 86_400_000))
  return [
    ...news.due.map((p) => ({ key: `program ${p.id}`, count: 1, open, text: { soon: `「${p.name}」的金鑰 ${left(p.expiresAt)} 天後到期`, expired: `「${p.name}」的金鑰到期了，程式寫不進來`, paused: `「${p.name}」的金鑰停用了，程式寫不進來`, gone: `開「${p.name}」金鑰的人離開了，要接手嗎？` }[p.why] })),
    ...news.tables.map((t) => ({ key: `made ${t.table}`, count: 1, open, title: `「${t.program}」建的表`, text: t.like ? `「${t.table}」和「${t.like}」很像，是同一件事嗎？` : `「${t.table}」還沒有寫說明` })),
  ]
}

/** 寫程式的人自己開金鑰、選程式能寫哪些表與欄位，不必等人；管理者看得到每一把，可以停用。 */
export function ProgramsDialog({ database, tables, onChanged, onClose }: { database: Database; tables: Table[]; onChanged: () => Promise<void>; onClose: () => void }) {
  const [data, setData] = useState<{ programs: Program[]; others: Program[]; made: MadeTable[]; canCreate: boolean } | null>(null)
  const [form, setForm] = useState<ProgramSettings>(EMPTY)
  const [days, setDays] = useState(365)
  const [editing, setEditing] = useState<Program | null>(null), [adding, setAdding] = useState(false)
  const [shown, setShown] = useState<{ key: ProgramSettings; token: string } | null>(null)
  const [message, setMessage] = useState('')
  const load = useCallback(async () => setData(await account.programs(database.id)), [database.id])
  const list = useAction(load, () => {})
  useEffect(() => { list.run() }, [load])
  const stop = () => { setEditing(null); setAdding(false); setForm(EMPTY) }
  const save = useAction(async () => {
    setMessage('')
    const to = { ...form, name: form.name.trim(), create: form.create && !!data?.canCreate }
    if (editing) { await account.changeProgram(database.id, editing.id, to); setMessage(`已更改「${to.name}」，馬上生效。`) }
    else setShown({ key: to, token: (await account.addProgram(database.id, to, days)).token })
    await load()
    await onChanged()
  }, stop)
  const act = (run: () => Promise<unknown>, said: string) => async () => { await run(); setMessage(said); await load() }
  const forming = !!data && !shown && (adding || !!editing || !data.programs.length)
  const set = (t: Table, to: Partial<ProgramTable>) => setForm({ ...form, tables: form.tables.map((x) => (x.table === t.name ? { ...x, ...to } : x)) })
  const pick = (t: Table, on: boolean) => {
    const [match = []] = canWrite(t) ? keysOf(t) : []
    setForm({ ...form, tables: on ? [...form.tables, { table: t.name, match, fields: match.length && ownsTable(t) ? t.fields.filter(canSend).map((f) => f.name) : [...match] }] : form.tables.filter((x) => x.table !== t.name) })
  }

  return (
    <Dialog title="讓程式寫入" onClose={onClose} wide>
      {forming && (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <Hint>一支程式開一把金鑰，它就能把資料寫進「{database.name}」。寫了什麼都有紀錄，也查得到是哪一把。</Hint>
          <label>給哪支程式<input autoFocus required maxLength={100} placeholder="例如：每晚速度測試" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <fieldset className="rule-kinds">
            <legend>它可以做什麼？</legend>
            <label className="toggle"><input type="checkbox" checked={form.create && !!data.canCreate} disabled={!data.canCreate} onChange={(e) => setForm({ ...form, create: e.target.checked })} />
              <span>建立新表<span className="hint">{data.canCreate ? '先是草稿，程式自己能變成正式；不必等人' : '你自己不能建立新表，所以它也不能'}</span></span></label>
            <label className="toggle"><input type="checkbox" checked={form.remove} onChange={(e) => setForm({ ...form, remove: e.target.checked })} />
              <span>刪除資料<span className="hint">刪掉的 7 天內救得回來</span></span></label>
          </fieldset>
          <fieldset className="audience programs-tables">
            <legend>現有的表，它能寫哪些？</legend>
            {tables.filter((t) => !t.archived && !t.sampled && !t.practice).map((t) => {
              const picked = form.tables.find((x) => x.table === t.name), keys = canWrite(t) ? keysOf(t) : []
              return (
                <div key={t.name}>
                  <label className="toggle"><input type="checkbox" checked={!!picked} onChange={(e) => pick(t, e.target.checked)} />
                    <span className="ellipsis">{t.name}{picked && !picked.match.length && <small className="hint">　只能查{canWrite(t) && !keys.length ? '；要寫入，請負責的人先設定哪一欄不能重複' : ''}</small>}</span></label>
                  {picked && keys.length > 0 && (
                    <div className="within">
                      <label>靠哪一欄認出同一筆
                        <select value={JSON.stringify(picked.match)} onChange={(e) => { const match = JSON.parse(e.target.value) as string[]; set(t, { match, fields: match.length ? [...new Set([...match, ...picked.fields])] : [] }) }}>
                          {keys.map((k) => <option key={JSON.stringify(k)} value={JSON.stringify(k)}>{k.join('＋')}</option>)}
                          <option value="[]">不寫入，只能查</option>
                        </select></label>
                      {picked.match.length > 0 && !t.rules.some((r) => r.kind === 'unique' && r.fields.length === picked.match.length && r.fields.every((n) => picked.match.includes(n))) && <Hint>這一欄會設定成不能重複，畫面上填也一樣。</Hint>}
                      {picked.match.length > 0 && <div><span className="hint">能寫哪幾欄</span><div className="chips" role="group" aria-label={`「${t.name}」能寫的欄位`}>
                        {t.fields.filter(canSend).map((f) => <label className="toggle" key={f.name}><input type="checkbox" disabled={picked.match.includes(f.name)} checked={picked.fields.includes(f.name) || picked.match.includes(f.name)}
                          onChange={(e) => set(t, { fields: e.target.checked ? [...picked.fields, f.name] : picked.fields.filter((n) => n !== f.name) })} />{f.name}</label>)}</div></div>}
                    </div>
                  )}
                </div>
              )
            })}
            <Hint>沒勾的表看不到，沒勾的欄位寫不進去。它自己建的表會自動加進來。</Hint>
          </fieldset>
          {!editing && <label>可以用多久
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{KEY_DAYS.map((d) => <option key={d} value={d}>{lasts(d)}</option>)}</select></label>}
          <div className="actions">{(editing || adding) && <button type="button" onClick={stop}>取消</button>}
            <button className="primary" disabled={save.busy || !form.name.trim() || (!form.tables.length && !(form.create && data.canCreate))}>{editing ? '儲存' : save.busy ? '建立中…' : '建立金鑰'}</button></div>
        </form>
      )}
      {!data && !list.error && <p className="hint">讀取中…</p>}
      {(save.error || list.error) && <p className="error" role="alert">{save.error || list.error}</p>}
      {shown && <Token key={shown.token} name={shown.key.name} text={sample(shown.key, shown.token, tables)}>請現在複製。下面是可以直接執行的 Python，改掉內容就能用。金鑰不要放進公開的程式碼。</Token>}
      {message && <p className="notice" role="status">{message}</p>}
      {!!data?.programs.length && !forming && <><h3>我開的金鑰</h3>
        <ul className="people">
          {data.programs.map((p) => (
            <li key={p.id}>
              <span className="what">{p.name}<span className="hint">{canText(p)}<br />{stateText(p)}</span></span>
              {p.stopped || Date.parse(p.expiresAt) < Date.now() + KEY_SOON * 86_400_000
                ? <RemoveButton label={`${p.stopped === 'paused' ? '恢復' : '延長'}「${p.name}」`} text={p.stopped === 'paused' ? '恢復' : '延長'} confirm={`從今天起再用${lasts(days)}，程式不用改，確定？`} action={act(() => account.resumeProgram(database.id, p.id, days), `「${p.name}」可以繼續用${lasts(days)}。`)} />
                : <RemoveButton label={`停用「${p.name}」`} text="停用" confirm="程式會馬上寫不進來，確定？" action={act(() => account.pauseProgram(database.id, p.id), `「${p.name}」停用了，隨時可以恢復。`)} />}
              <button className="link" aria-label={`更改「${p.name}」可以做什麼`} onClick={() => { setShown(null); setMessage(''); setForm({ name: p.name, tables: p.tables, create: p.create, remove: p.remove }); setEditing(p) }}>更改</button>
              <RemoveButton label={`更換「${p.name}」的金鑰`} text="換新金鑰" confirm={`舊的馬上失效，新的可以用${lasts(days)}，確定？`} action={async () => { const { token } = await account.renewProgram(database.id, p.id, days); setMessage(''); setShown({ key: p, token }); await load() }} />
              <RemoveButton label={`刪除「${p.name}」`} text="刪除" confirm="程式會馬上寫不進來，確定？" action={act(async () => { await account.removeProgram(database.id, p.id); setShown(null) }, `已刪除「${p.name}」，它寫的資料都還在。`)} />
            </li>
          ))}
        </ul></>}
      {!!data?.others.length && !forming && <><h3>同事開的</h3>
        <ul className="people">
          {data.others.map((p) => (
            <li key={p.id}>
              <span className="what">{p.name}<span className="hint">{short(p.who!)} 開的　{canText(p)}<br />{stateText(p)}</span></span>
              {p.stopped === 'gone' && <RemoveButton label={`接手「${p.name}」`} text="由我接手" confirm="程式不用改，之後照你的權限寫入，確定？" action={act(() => account.takeProgram(database.id, p.id), `「${p.name}」由你接手了。`)} />}
              {!p.stopped && <RemoveButton label={`停用「${p.name}」`} text="停用" confirm="程式會馬上寫不進來，確定？" action={act(() => account.pauseProgram(database.id, p.id), `「${p.name}」停用了，${short(p.who!)} 會收到提醒。`)} />}
              {p.stopped && <RemoveButton label={`刪除「${p.name}」`} text="刪除" confirm="刪了就要重開一把，確定？" action={act(() => account.removeProgram(database.id, p.id), `已刪除「${p.name}」。`)} />}
            </li>
          ))}
        </ul></>}
      {!!data?.made.length && !forming && <><h3>程式建的表</h3>
        <ul className="people">{data.made.map((t) => <Made key={t.table} db={database.id} table={t} onDone={async () => { await load(); await onChanged() }} />)}</ul></>}
      <div className="actions">{!!data?.programs.length && !forming && <button onClick={() => { setShown(null); setMessage(''); setAdding(true) }}>再開一把</button>}<button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

const canText = (p: Program) => [p.tables.length ? `可以用：${p.tables.map((t) => (t.match.length ? t.table : `${t.table}（只能查）`)).join('、')}` : '還沒有表', p.create && '能建表', p.remove && '能刪除'].filter(Boolean).join('　')
const stateText = (p: Program) => `${{ gone: '開的人離開了，先停下來', paused: '停用中', expired: '已經到期', use: `${day(p.expiresAt)} 到期` }[p.stopped ?? 'use']}　${p.usedAt ? `上次使用 ${when.format(new Date(p.usedAt))}` : '還沒用過'}`

/** 誰、用哪一把、什麼時候建的，以及現在要補什麼。 */
function Made({ db, table: t, onDone }: { db: string; table: MadeTable; onDone: () => Promise<void> }) {
  const api = useApi(), [note, setNote] = useState('')
  const save = useAction(async () => { await api.saveNotes(t.table, { table: note.trim(), fields: {} }); await onDone() }, () => {})
  return (
    <li>
      <span className="what"><a href={tableHref(db, t.table)}>{t.table}</a>{t.draft && <small className="side-stage">草稿</small>}<span className="hint">{short(t.by)} 用「{t.program}」建的　{when.format(new Date(t.at))}{t.keeper !== t.by && `　現在由 ${short(t.keeper)} 負責`}</span></span>
      {t.mine && t.like && <><span className="hint">和「{t.like}」很像</span><RemoveButton label={`「${t.table}」和「${t.like}」不是同一件事`} text="不是同一件事" action={async () => { await api.apart(t.table); await onDone() }} /></>}
      {t.mine && t.noNote && <form className="made-note" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <input aria-label={`「${t.table}」的說明`} placeholder="一句話：這張表放什麼" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        <button disabled={save.busy || !note.trim()}>存說明</button>{save.error && <span className="error" role="alert">{save.error}</span>}</form>}
    </li>
  )
}

const example = (f: Field) => (f.kind === 'number' ? '1' : f.kind === 'checkbox' ? 'True' : f.kind === 'date' ? '"2026-12-31"' : f.kind === 'datetime' ? '"2026-12-31T09:00:00+08:00"' : JSON.stringify(f.options?.[0] ?? (f.kind === 'text' ? 'A-001' : '')))
/** 複製下來就能執行的一段；照選的表填好欄位。 */
function sample(p: ProgramSettings, token: string, tables: Table[]) {
  const to = p.tables.find((t) => t.match.length), table = to && tables.find((t) => t.name === to.table)
  const fields = table && [...to.match, ...to.fields.filter((f) => !to.match.includes(f))].slice(0, 5).flatMap((n) => table.fields.find((f) => f.name === n) ?? [])
  const name = to?.table ?? '測試結果'
  return [
    `# 「${p.name}」寫入 tabloom 用的`, 'import requests', '', `URL = "${HOME}api/v1/tables"`, `HEAD = {"Authorization": "Bearer ${token}"}`, '',
    ...(!fields && p.create ? ['# 建表；已經建好就直接用，每次執行都可以留著這一段', 'r = requests.post(URL, headers=HEAD, json={', `    "name": "${name}", "key": ["結果編號"], "description": "這張表放什麼",`, '    "fields": [{"name": "結果編號", "kind": "text"}, {"name": "實測值", "kind": "number"}],', '})', 'print(r.json())', ''] : []),
    ...(fields || p.create ? ['# 寫入：有就更新，沒有就新增；一次最多 200 筆', `r = requests.put(f"{URL}/${name}/rows", headers=HEAD, json={"rows": [`, `    {${fields ? fields.map((f) => `${JSON.stringify(f.name)}: ${example(f)}`).join(', ') : '"結果編號": "A-001", "實測值": 95.2'}},`, ']})', 'print(r.json())  # 寫錯時會列出哪一筆、哪一欄']
      : ['# 查詢', `r = requests.post(f"{URL}/${p.tables[0]?.table}/query", headers=HEAD, json={"limit": 100})`, 'print(r.json())']),
    ...(!fields && p.create ? ['', '# 試好了，變成正式，同事就看得到', `# requests.put(f"{URL}/${name}/stage", headers=HEAD, json={"draft": False})`] : []),
    ...(fields && p.create ? ['', '# 也能建新表：', '# requests.post(URL, headers=HEAD, json={"name": "測試結果", "key": ["結果編號"],', '#     "fields": [{"name": "結果編號", "kind": "text"}, {"name": "實測值", "kind": "number"}]})'] : []),
    '', `# 其他寫法：${HOME}api/v1/openapi.json?can=program`,
  ].join('\n')
}
