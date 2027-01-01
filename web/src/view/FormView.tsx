import { SayBar } from '../ask/Say.tsx'
import { canSayField, fillExample, sayFields, storedOf } from '../ask/sayFields.ts'
import { canListen } from '../ask/listen.ts'
import { dayKey } from './Calendar.tsx'
import { hosted, privateStorage } from '../platform/hosted.ts'
import { useEffect, useRef, useState } from 'react'
import { questionsNow, renameRules, withRules } from '../../../shared/view/formRules.ts'
import { emptyConfig, isAgreed, type CellValue, type Field, type FormConfig, type Member, type OpenForm, type Table, type View } from '../../../shared/types.ts'
import { account, useApi } from '../api.ts'
import { display } from '../ui/format.ts'
import { deciders, RuleEditor, ruleText, unfinishedRule } from './FormRules.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { BrandMark, Dialog, Hint } from '../ui/ui.tsx'
import { asMember } from '../access/Sharing.tsx'
import { ValueInput } from '../row/ValueInput.tsx'

/** 收到以後自己填的，例如處理狀態、處理人、完成日；做表單時先不勾。 */
const OURS = /狀態|進度|處理|承辦|審核|核准|簽核|驗收|結案|完成|完工|實際|負責人/
const answerable = (table: Table) => table.fields.filter((f) => !f.readonly)
/** 勾選沒有「沒填」的狀態，所以不能設為必填。 */
const canRequire = (f: Field) => f.kind !== 'checkbox'
const isBlank = (value: CellValue | undefined) => value === undefined || value === null || (typeof value === 'string' && !value.trim())

/** 填得不對時要顯示在那一題下面的說明；沒問題就是 null。 */
function problemOf(f: Field, required: boolean, value: CellValue | undefined): string | null {
  if (isBlank(value)) return required ? `請填寫「${f.name}」` : null
  if (f.kind === 'number' && !Number.isFinite(Number(value))) return '請填數字，不要加逗號或單位'
  if (f.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return '請填日期，例如 2027/1/5'
  return null
}

/** 沒受邀的人打開的表單：整個畫面只有這一份，看不到表格與其他人填的。 */
export function GuestForm({ db, view, form, email, onSignOut, onHome }: { db: string; view: string; form: OpenForm; email: string; onSignOut: () => void; /** 自己有別的資料可以看時才有。 */ onHome: (() => void) | null }) {
  const fields = form.questions.map((q): Field => ({ ...q, /* 必填寫在表單設定裡；這裡寫了會變成一直都要問。 */ required: false, pgType: '', primaryKey: false, readonly: false }))
  const names = fields.map((f) => f.name)
  const [kept] = useState(() => keptAnswers(view, email))
  return (
    <main className="guest">
      <header><span className="brand"><BrandMark /></span><span className="ellipsis hint" title={email}>{email}</span>
        {onHome && <button className="link" onClick={onHome}>回到我的資料</button>}{!hosted && <button className="link" onClick={onSignOut}>登出</button>}</header>
      <FormView guest kept={kept} view={{ id: view, kind: 'form', name: form.name, config: { ...emptyConfig(), form: { intro: form.intro, fields: names, required: form.questions.filter((q) => q.required).map((q) => q.name), ...(form.when && { when: form.when }), ...(form.must && { must: form.must }) } } }}
        table={{ name: '', primaryKey: null, labelField: null, fields, views: [], rules: [], layout: {}, marks: [], can: { insert: true } } as unknown as Table}
        onSubmit={async (values) => { const sent = await account.sendForm(db, view, values); rememberForm(email, { name: form.name, at: location.hash }); return sent }} onWithdraw={null} />
    </main>
  )
}

/** 填過哪幾份，下個月要再填時不用翻以前的訊息；只記在這個瀏覽器，而且只記名稱與連結。 */
interface Filled { name: string; at: string }
const filledStore = hosted ? privateStorage : localStorage
const filledBy = (email: string): Filled[] => { try { return JSON.parse(filledStore.getItem(`tabloom:filled:${email}`) ?? '[]') as Filled[] } catch { return [] } }
function rememberForm(email: string, form: Filled) {
  try { filledStore.setItem(`tabloom:filled:${email}`, JSON.stringify([form, ...filledBy(email).filter((f) => f.at !== form.at)].slice(0, 10))) } catch { /* 存不下就算了 */ }
}
export function FilledForms({ email }: { email: string }) {
  const forms = filledBy(email)
  if (!forms.length) return null
  return <section className="filled"><h2>你填過的表單</h2><ul>{forms.map((f) => <li key={f.at}><a href={f.at}>{f.name}</a></li>)}</ul></section>
}

interface Kept { values: Record<string, CellValue>; save: (values: Record<string, CellValue>) => void }
/** 手機切出去再回來常常會重新整理，填到一半的先留在這個分頁；換人登入就不留。 */
function keptAnswers(view: string, email: string): Kept {
  const key = `tabloom:form:${view}`
  let values: Kept['values'] = {}
  try {
    const old = JSON.parse(privateStorage.getItem(key) ?? 'null') as { email: string; values: Kept['values'] } | null
    if (old?.email === email) values = old.values
  } catch { /* 沒有暫存空間 */ }
  return { values, save: (next) => { try { if (Object.keys(next).length) privateStorage.setItem(key, JSON.stringify({ email, values: next })); else privateStorage.removeItem(key) } catch { /* 存不下就算了 */ } } }
}

/** 照上一筆改時，備註多半只跟那一筆有關，帶過去會變成錯的資料。 */
const alike = (fields: Field[], values: Record<string, CellValue>) => Object.fromEntries(Object.entries(values).filter(([name]) => fields.some((f) => f.name === name && f.kind !== 'longtext') && !/備註|附註|註記|備考|說明/.test(name)))

/** 把表格變成一頁表單。只負責新增，看不到其他人填的內容。 */
export function FormView<T>({ table, view, keeper, guest, kept, onSubmit, onWithdraw }: {
  table: Table; view: View
  /** 可以改這份表單。 */
  keeper?: boolean
  /** 填的人不是成員，或只能看：送出後看不到自己填的那一筆。 */
  guest?: boolean
  /** 重新整理前填到一半的內容。 */
  kept?: Kept
  onSubmit: (values: Record<string, CellValue>) => Promise<T>
  /** 收回剛送出的一筆；沒有權限或救不回來時是 null。 */
  onWithdraw: ((row: T) => Promise<unknown>) | null
}) {
  const config = view.config.form ?? { intro: '', fields: [], required: [] }, { intro, fields: picked } = config
  // 資料庫規定要填的欄位一定要出現，否則送不出去。
  const all = answerable(table).filter((f) => f.required || picked.includes(f.name))
  const pending = pendingOf(table.fields, view)
  const [values, setValues] = useState<Record<string, CellValue>>(kept?.values ?? {})
  // 依現在的答案，還要問的題目。藏起來的先留在畫面的記憶裡，點錯再點回來才不必重打，但不會送出，也不會暫存。
  const shown = questionsNow(all, config, values), questions = shown.map((q) => q.field)
  const visible = () => Object.fromEntries(questions.flatMap((f) => (f.name in values ? [[f.name, values[f.name]!]] : [])))
  const [labels, setLabels] = useState<Record<string, string | null>>({})
  // 按過送出才開始提醒，之後邊改邊消失。
  const [checking, setChecking] = useState(false)
  const [sent, setSent] = useState<{ row: T } | null>(null)
  // 送出後就不必再留。
  useEffect(() => { if (!sent) kept?.save(visible()) }, [values])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const run = (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    action().catch((e: Error) => setError(e.message)).finally(() => setBusy(false))
  }
  const submit = () => {
    const wrong = shown.findIndex(({ field: f, must }) => problemOf(f, must, values[f.name]))
    setChecking(wrong >= 0)
    if (wrong >= 0) return form.current!.querySelector<HTMLElement>(`#question-${wrong}`)?.focus()
    // 打了字卻沒挑好的那一格，不能當成空的送出。
    const undone = form.current!.querySelector<HTMLInputElement>('input[role=combobox]:invalid')
    if (undone) return undone.reportValidity()
    if (form.current!.querySelector('[data-uploading]')) return setError('檔案還在上傳，請等一下再送出。')
    run(async () => {
      // 只送出現在還看得到的問題；沒勾的就是「否」。
      const answers = questions.flatMap((f) => (f.name in values ? [[f.name, values[f.name]!]] : f.kind === 'checkbox' ? [[f.name, false]] : []))
      setSent({ row: await onSubmit(Object.fromEntries(answers)) })
      // 照著改一改再填時，藏起來的也不會跑回來。
      setValues(visible())
      kept?.save({})
    })
  }
  const [saying, setSaying] = useState(false), before = useRef<Record<string, CellValue>[]>([])
  const canSay = canListen() && questions.some(canSayField)
  const again = () => { before.current = []; setValues({}); setLabels({}); setError(''); setSent(null) }
  const filled = questions.flatMap((f) => { const text = display(f, { id: null, values, labels: Object.fromEntries(Object.entries(labels).map(([n, l]) => [n, l ?? ''])) }) || (f.kind === 'checkbox' ? (values[f.name] ? '是' : '否') : ''); return text ? [{ name: f.name, text: f.kind === 'checkbox' ? (values[f.name] ? '是' : '否') : text }] : [] })

  if (!table.can.insert && !guest) return <div className="empty"><h2>你還不能填寫這份表單</h2><p>你可以看「{table.name}」，但沒有新增資料的權限，請資料庫的管理者開放。</p></div>
  return (
    <div className="form-page">
      {sent ? (
        <section className="form-sheet" role="status">
          <h2>已送出</h2>
          <p>{(sent.row as { proposed?: number } | null)?.proposed ? `你填的內容已經送出，負責人同意後才會加進${guest ? '去' : `「${table.name}」`}。` : guest ? '已經收到你填的內容。要修改的話，請告訴給你這個連結的人。' : `你填的內容已經加進「${table.name}」。`}</p>
          {filled.length > 0 && <dl className="my-row" aria-label="你剛才填的內容">{filled.map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{f.text}</dd></div>)}</dl>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="form-actions">
            <button className="primary" autoFocus onClick={again}>再填一筆</button>
            <button onClick={() => { setValues(alike(questions, values)); setError(''); setSent(null) }}>照這次的改一改，再填一筆</button>
            {onWithdraw && !(sent.row as { proposed?: number } | null)?.proposed && <button disabled={busy} onClick={() => run(async () => { await onWithdraw(sent.row); setSent(null) })}>填錯了，收回重填</button>}
          </div>
        </section>
      ) : (
        <>{saying && canSay && <SayBar form on={{ today: dayKey(new Date()), items: [], fields: sayFields(questions) }} example={fillExample(questions)}
          onChange={async ([c]) => { before.current.push(values); setValues((all) => ({ ...all, ...storedOf(questions, c!.values) })); return '' }}
          onUndo={before.current.length ? () => setValues(before.current.pop()!) : null} onClose={() => setSaying(false)} />}
        <form className="form-sheet" ref={form} noValidate onSubmit={(e) => { e.preventDefault(); submit() }}
          // 在格子裡按 Enter 不送出，避免填到一半就送走。
          onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }}>
          <h2>{view.name}</h2>
          {intro && <p className="form-intro">{intro}</p>}
          {canSay && !saying && <button type="button" className="say-open" data-use="say" onClick={() => setSaying(true)}>用說的填</button>}
          {shown.map(({ field: f, must }, i) => {
            const id = `question-${i}`
            const problem = checking ? problemOf(f, must, values[f.name]) : null
            return (
              <div className="record-field" key={f.name} data-question={f.name} data-wrong={problem !== null}>
                <label htmlFor={id}>{f.name}{must && <span className="required">必填</span>}</label>
                <ValueInput id={id} field={f} value={values[f.name] ?? null} label={labels[f.name]}
                  onChange={(v, label) => {
                    setValues((all) => ({ ...all, [f.name]: v }))
                    if (f.linkTable) setLabels((all) => ({ ...all, [f.name]: label ?? null }))
                  }} />
                {problem && <p className="error" role="alert">{problem}</p>}
              </div>
            )
          })}
          {pending.length > 0 && <p className="notice warn">{pending.map((f) => `「${f.name}」`).join('')}有新的內容，還沒受邀的同事看不到；管理者按「請同事填寫」就能給他們看。</p>}
          {!all.length && <Hint>{keeper ? '這份表單還沒有問題，請按上方的「修改表單」選擇要問什麼。' : '這份表單還沒有問題，請等管理者選好。'}</Hint>}
          {error && <p className="error" role="alert">{error.startsWith('沒有送出') ? error : `沒有送出：${error}`}</p>}
          {questions.length > 0 && <div className="form-actions"><button className="primary" disabled={busy}>送出</button></div>}
        </form></>
      )}
    </div>
  )
}

/** 建立或修改表單：名稱、說明，以及要問哪些問題。 */
export function FormDialog({ table, view, owner, onClose, onSaved }: {
  table: Table; view?: View; /** 管理這個資料庫的人。 */ owner?: boolean; onClose: () => void; /** asked 是這次新加的題目。 */ onSaved: (id: string, asked: string[]) => Promise<void>
}) {
  const api = useApi()
  const fields = answerable(table)
  const [name, setName] = useState(view?.name ?? `${table.name}表單`)
  // 全部都像自己填的，就照原本全部問。
  const ours = fields.filter((f) => !f.required && f.name !== table.labelField && OURS.test(f.name)), left = !view?.config.form && ours.length < fields.length - 1 ? ours : []
  const [form, setForm] = useState<FormConfig>(view?.config.form
    // 沒有名稱的資料之後很難認出是哪一筆，所以預設必填。
    ?? { intro: '', fields: fields.filter((f) => !left.includes(f)).map((f) => f.name), required: fields.filter((f) => f.name === table.labelField).map((f) => f.name) })
  const asks = (f: Field) => f.required || form.fields.includes(f.name)
  // 按過儲存才提醒，補好就消失。
  const wrong = unfinishedRule(fields.filter(asks), form), [tried, setTried] = useState(false)
  const { error, busy, run } = useAction(async () => {
    const known = (list: string[]) => fields.filter((f) => list.includes(f.name)).map((f) => f.name)
    const asked = known(form.fields), kept = fields.filter(asks).map((f) => f.name)
    const config = { ...(view?.config ?? emptyConfig()), form: { ...withRules(form, renameRules(form, (f) => (kept.includes(f) ? f : null))), intro: form.intro.trim(), fields: asked, required: known(form.required).filter((f) => asked.includes(f)) } }
    const saved = view ? (await api.updateView(view.id, { name, config })) : await api.createView(table.name, 'form', name, config)
    await onSaved(saved.id, view ? asked.filter((f) => !view.config.form?.fields.includes(f)) : [])
  }, onClose)
  const toggle = (key: 'fields' | 'required', field: string, on: boolean) => {
    // 改成一直都必填，或一直都不必填，原本依答案決定的就不用了。
    const { [field]: _, ...must } = form.must ?? {}
    setForm({ ...form, ...(key === 'required' && { must }), [key]: on ? [...form[key], field] : form[key].filter((f) => f !== field) })
  }
  /** 正在設定哪一題的條件。 */
  const [ruling, setRuling] = useState<string | null>(null)

  return (
    <Dialog use={view ? undefined : 'view'} title={view ? '修改表單' : '新增表單'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!wrong) run() }}>
        {!view && <Hint>讓同事照著填。每送出一次，「{table.name}」就會多一筆。建好後按「請同事填寫」，{owner ? '就能決定誰可以填' : '把連結傳給可以新增資料的同事'}。</Hint>}
        <label>表單名稱<input autoFocus onFocus={(e) => { if (!view) e.currentTarget.select() }} value={name} onChange={(e) => setName(e.target.value)} /></label>
        {view?.config.anyone && <Hint>這份表單開放給每個同事填。{owner ? '這裡新加的題目，他們馬上就看得到。' : '新加的題目，要管理者再同意才會給他們看。'}</Hint>}
        <label>給填寫的人看的說明（可以不填）
          <textarea rows={2} value={form.intro} onChange={(e) => setForm({ ...form, intro: e.target.value })} />
        </label>
        <fieldset className="questions">
          <legend>要問哪些問題？</legend>
          {fields.filter(asks).length > 1 && <Hint>選了「其他」才問「原因」？按「原因」那一列的「依答案決定」。</Hint>}
          {left.length > 0 && <Hint>{left.map((f) => `「${f.name}」`).join('')}看起來是收到以後自己填的，先沒有勾。</Hint>}
          <ul>
            {fields.map((f) => { const asked = fields.filter(asks), text = asks(f) ? ruleText(asked, form, f.name) : ''; return (
              <li key={f.name}>
                <label className="toggle"><input type="checkbox" checked={asks(f)} disabled={f.required} onChange={(e) => toggle('fields', f.name, e.target.checked)} />{f.name}</label>
                {asks(f) && canRequire(f) && (
                  <label className="toggle hint"><input type="checkbox" aria-label={`「${f.name}」必填`} checked={f.required || form.required.includes(f.name)} disabled={f.required}
                    onChange={(e) => toggle('required', f.name, e.target.checked)} />必填</label>
                )}
                {asks(f) && !f.required && (ruling === f.name || text || deciders(asked, form, f.name).length > 0) && (
                  <button type="button" className="link" aria-expanded={ruling === f.name} aria-label={`「${f.name}」依答案決定`} onClick={() => setRuling(ruling === f.name ? null : f.name)}>{ruling === f.name ? '收起' : text ? '改條件' : '依答案決定'}</button>
                )}
                {text && ruling !== f.name && <p className="hint">{text}</p>}
                {ruling === f.name && asks(f) && <RuleEditor field={f} asked={asked} form={form} onChange={setForm} />}
              </li>
            ) })}
          </ul>
        </fieldset>
        {(tried && wrong || error) && <p className="error" role="alert">{tried && wrong || error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || !fields.some(asks)}>{view ? '儲存' : '建立表單'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 表單上有、但管理者還沒同意給每個人看的題目。 */
const pendingOf = (fields: Field[], view: View) => {
  const { form, anyone } = view.config
  return form && anyone ? fields.filter((f) => !f.readonly && (f.required || form.fields.includes(f.name)) && !isAgreed(f, anyone)) : []
}

/** 顯示連結並說明誰能打開。不是 https 時瀏覽器不讓網頁複製，所以連結也要能自己選取。 */
export function ShareFormDialog({ url, table, tableFields, view, database, onChanged, onClose, onInvite, keeps }: { url: string; /** 由他決定誰可以填：管理者，或這張表的負責人。 */ keeps: boolean; table: string; tableFields: Field[]; view: View; database: string; onChanged: () => Promise<void>; onClose: () => void; /** 可以邀請同事的人才有。 */ onInvite: (() => void) | null }) {
  const api = useApi()
  const [copied, setCopied] = useState(false)
  const link = useRef<HTMLInputElement>(null)
  /** 登入用的是不是公司帳號。 */
  const [company, setCompany] = useState(false)
  useEffect(() => { account.me().then((r) => setCompany(r.companySignIn), () => {}) }, [])
  /** 誰已經可以填；只有管理者查得到，查不到就只寫條件。 */
  const [people, setPeople] = useState<Member[]>([])
  useEffect(() => { if (onInvite) account.members(database).then((r) => setPeople([...r.members, ...r.groups.map(asMember)]), () => {}) }, [database])
  const others = people.filter((p) => !p.owner), hiddenFrom = (p: Member) => p.limits.some((l) => l.table === table && l.hidden)
  const [able, unable] = [others.filter((p) => p.access && p.access !== 'view' && !hiddenFrom(p)), others.filter((p) => p.access === 'view' || p.access && hiddenFrom(p))]
  // 按下去就先換，沒有成功再換回來。
  const [anyone, setAny] = useState(!!view.config.anyone)
  /** 哪幾題擋住了；拿掉就能開放。 */
  const [blocked, setBlocked] = useState<{ problem: string; drop: string[] } | null>(null)
  const nobody = !anyone && !blocked && people.length > 0 && !able.length
  /** 開放之後，別人加的題目或選項；管理者還沒同意，同事看不到。 */
  const late = pendingOf(tableFields, view)
  const [dropped, setDropped] = useState<string[]>([])
  const { error, busy, run } = useAction(async (next: boolean, without: string[] = []) => {
    setBlocked(null)
    setDropped(without)
    if (without.length) {
      const keep = (list: string[]) => list.filter((f) => !without.includes(f)), was = view.config.form!, form = withRules(was, renameRules(was, (f) => (without.includes(f) ? null : f)))
      await api.updateView(view.id, { config: { ...view.config, form: { ...form, fields: keep(form.fields), required: keep(form.required) } } })
    } setAny(next); 
    const { problem, drop = [] } = await account.setAnyone(database, view.id, next).catch((e) => { setAny(!next); throw e })
    if (problem) { setAny(!!view.config.anyone); setBlocked({ problem, drop }) }
    if (!problem || without.length) await onChanged()
  }, () => {})
  const list = (all: Member[]) => all.slice(0, 5).map((p) => p.email).join('、') + (all.length > 5 ? `等 ${all.length} 位` : '')
  const copy = async () => {
    link.current!.select()
    await navigator.clipboard?.writeText(link.current!.value).then(() => setCopied(true), () => {})
  }
  return (
    <Dialog title="請同事填寫" onClose={onClose}>
      {(onInvite || keeps) && <fieldset className="who-fills" disabled={busy}>
        <legend>誰可以填？</legend>
        <label className="toggle"><input type="radio" name="who" checked={!anyone} onChange={() => run(false)} /><span>只有受邀的同事<span className="hint">也能看到與修改「{table}」</span></span></label>
        <label className="toggle"><input type="radio" name="who" checked={anyone} onChange={() => run(true)} /><span>{company ? '每個同事，用公司帳號登入就能填' : '每個有 tabloom 帳號的人，登入就能填'}<span className="hint">只能填，看不到別人填的{!company && '；沒有帳號的，先請系統管理員給'}</span></span></label>
        {blocked && <div className="notice warn" role="alert"><p>{blocked.problem}</p>{blocked.drop.length > 0 && <button type="button" className="primary" onClick={() => run(true, blocked.drop)}>不問{blocked.drop.map((f) => `「${f}」`).join('')}，開放給每個同事</button>}</div>}
        {anyone && !busy && late.length > 0 && <div className="notice warn"><p>{late.map((f) => `「${f.name}」`).join('')}是開放之後才加的，或類型、選項改過，同事還看不到新的部分。</p><button type="button" className="primary" onClick={() => run(true)}>也給同事看</button></div>}
        {anyone && !busy && dropped.length > 0 && <p className="ok">已經不問{dropped.map((f) => `「${f}」`).join('')}，其他題目都還在。</p>}
        {anyone && !busy && <Hint>是誰填的會記下來：在「{table}」打開那一筆，按「誰改過這筆資料」就看得到。</Hint>}
        {error && <p className="error" role="alert">{error}</p>}
      </fieldset>}
      {nobody && <p className="notice warn">還沒有同事可以填。改成每個同事都能填，或按「邀請同事來填」。</p>}
      {!blocked && <><p>把這個連結傳給同事，打開就是這份表單。</p>
      <div className="inline">
        <input ref={link} readOnly aria-label="表單的連結" value={url} onFocus={(e) => e.target.select()} />
        {navigator.clipboard && <button className={nobody ? '' : 'primary'} onClick={copy}>{copied ? '已複製' : '複製連結'}</button>}
      </div></>}
      {!anyone && !blocked && <p>同事要先受邀、有 tabloom 的帳號，而且可以新增資料，才能填寫。{onInvite && '從這裡邀請的，會自動可以新增。'}</p>}
      {onInvite && !anyone && !blocked && people.length > 0 && <div className="hint">
        {able.length > 0 && <p>已經可以填的：{list(able)}。</p>}
        {unable.length > 0 && <p>還不能填的：{list(unable)}，到「邀請同事、設定權限」改成「可以改」就能填。</p>}
      </div>}
      <div className="actions"><button onClick={onClose}>關閉</button>{onInvite && !anyone && <button className={nobody ? 'primary' : ''} title="邀請時已經選好可以新增資料" onClick={onInvite}>邀請同事來填</button>}</div>
    </Dialog>
  )
}
