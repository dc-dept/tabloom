import { go } from '../ui/place.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ACTIONS, SECRECY, type About, type AboutInput, type DbState, type Keep, type Secrecy } from '../../../shared/database/registry.ts'
import type { Database } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { leftoverText } from './DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { PeopleInput, useNames, usePicks } from '../account/PeopleInput.tsx'
import { ago, day, howLong, sizeText } from './life.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

export const SECRECY_HINT: Record<Secrecy, string> = { public: '公司外的人看到也沒關係', internal: '同事都可以看', secret: '只給有需要的人看', top: '外洩會造成嚴重損失' }
const keepText = ({ keep, keepUntil }: Pick<About, 'keep' | 'keepUntil'>) =>
  keep === 'forever' ? '長期保留，不能刪除' : keep === 'until' ? `要保存到 ${day(keepUntil!)}` : keep === 'none' ? '沒有規定，不用了就可以刪除' : '還沒有填'
export const stateText = (state: DbState) => ({ active: '使用中', readonly: '已停用，只能看', archived: '已封存，打不開，資料還在' })[state]

/** 這個資料庫由誰負責、能不能停用。每位成員都能看；負責人在這裡決定。 */
export function AboutDialog({ database, onChanged, onClose }: { database: Database; onChanged: () => Promise<void>; onClose: () => void }) {
  const [about, setAbout] = useState<About | null>(null)
  const [error, setError] = useState('')
  const [step, setStep] = useState<DbState | 'delete' | null>(null)
  const [said, setSaid] = useState('')
  const load = useCallback(() => account.about(database.id).then(setAbout, (e: Error) => setError(e.message)), [database.id])
  useEffect(() => { void load() }, [load])
  // 做完一步回來時，不要停在填寫的欄位，看起來像還有東西沒填。
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (said && !step) close.current?.focus() }, [said, step])
  const done = async (message: string) => { setSaid(message); setStep(null); await Promise.all([load(), onChanged()]) }

  if (about && step === 'delete') return <DeleteDialog about={about} onBack={() => setStep(null)} onDone={async () => { go(''); await onChanged(); onClose() }} />
  if (about && step && step !== 'delete') return <MoveDialog about={about} to={step} onBack={() => setStep(null)} onDone={done} />
  return (
    <Dialog wide title={`關於「${database.name}」`} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {said && <p className="notice" role="status">{said}</p>}
      {about && (
        <>
          {about.can.take && <TakeOver about={about} onDone={done} />}
          {about.owner?.question && <Question about={about} onDone={done} />}
          <dl className="facts">
            <dt>負責人</dt><dd>{about.manager}{about.can.take && '（帳號已經停用）'}{about.can.edit && <small className="hint">（要換人，請到「邀請同事、設定權限」最下面）</small>}</dd>
            {!about.can.edit && <><dt>代理人</dt><dd>{about.deputyEmail ?? '還沒有指定'}</dd></>}
            {!about.can.edit && about.dept && <><dt>部門</dt><dd>{about.dept}</dd></>}
            {!about.can.edit && <><dt>用途</dt><dd>{about.purpose || '還沒有填'}</dd></>}
            {!about.can.edit && <><dt>機密等級</dt><dd>{about.secrecy ? `${SECRECY[about.secrecy]}：${SECRECY_HINT[about.secrecy]}` : '還沒有填'}</dd></>}
            {!about.can.edit && <><dt>保留多久</dt><dd>{keepText(about)}</dd></>}
            <dt>狀態</dt><dd>{stateText(about.state)}{about.state !== 'active' && `（${day(about.stateAt)}起）`}</dd>
            {about.why && <><dt>原因</dt><dd>{about.why}</dd></>}
            {about.owner && <Facts about={about} owner={about.owner} />}
          </dl>
          {about.state === 'readonly' && !about.can.edit && <Objection about={about} onDone={done} />}
          {about.owner && about.state !== 'active' && <Life about={about} onStep={(s) => { setSaid(''); setStep(s) }} />}
          {about.owner && <InfoForm key={JSON.stringify([about.dept, about.purpose, about.secrecy, about.keep, about.keepUntil, about.deputy])} about={about} onDone={done} />}
          {about.owner && about.state === 'active' && <Life about={about} onStep={(s) => { setSaid(''); setStep(s) }} />}
          {about.owner && about.owner.exports.length > 0 && (
            <details><summary>最近誰下載過</summary>
              <ul className="log">{about.owner.exports.map((e, i) => <li key={i}><span>{e.email ?? '已移除的使用者'} 從「{e.table}」下載 {e.rows.toLocaleString()} 筆</span><small className="hint">{ago(e.at)}</small></li>)}</ul></details>
          )}
          {about.owner && about.owner.events.length > 0 && (
            <details><summary>以前做過的決定</summary>
              <ul className="log">{about.owner.events.map((e) => <li key={e.id}><span>{e.who} {ACTIONS[e.action]}{e.note && `：${e.note}`}</span><small className="hint">{day(e.at)}</small></li>)}</ul></details>
          )}
        </>
      )}
      <div className="actions"><button ref={close} onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

function Facts({ about, owner }: { about: About; owner: NonNullable<About['owner']> }) {
  return (
    <>
      <dt>最近打開</dt><dd>{owner.usedAt ? ago(owner.usedAt) : '還沒有紀錄'}</dd>
      {owner.changedAt && <><dt>最近修改</dt><dd>{ago(owner.changedAt)}{about.state !== 'active' && '（停用以前）'}</dd></>}
      {owner.size !== null && <><dt>大小</dt><dd>{sizeText(owner.size)}{owner.largest[0] && `，最大的是「${owner.largest[0].name}」（${sizeText(owner.largest[0].size)}）`}{owner.stored > 0 && `；另外有圖片與附件 ${sizeText(owner.stored)}`}</dd></>}
      {owner.outsideAt && <><dt>別的程式</dt><dd>{ago(owner.outsideAt)}發現有別的程式直接寫入，沒有經過 tabloom。停用擋不住它，要請資料庫管理者處理。</dd></>}
      {owner.own.length > 0 && about.state !== 'active' && <><dt>自己的帳號</dt><dd>{ownText(owner.own, about.state)}</dd></>}
    </>
  )
}

/** 這些人的帳號不是 tabloom 建立的，tabloom 改不了它在資料庫裡的權限。 */
const ownText = (own: string[], to: DbState) => `${own.join('、')} 用的是自己的資料庫帳號。從 tabloom 進來${to === 'archived' ? '打不開' : '不能改'}，但用別的程式直接連線時擋不住，要請資料庫管理者處理。`

/** 負責人的帳號停用了，由代理人決定要不要接手。 */
function TakeOver({ about, onDone }: { about: About; onDone: (message: string) => Promise<void> }) {
  const take = useAction(async () => {
    const { leftover } = await account.takeOver(about.id)
    await onDone(`現在由你負責了。請在下面選一位新的代理人。前一位負責人可能還知道資料庫的密碼，也可能留著給其他程式的金鑰。密碼請資料庫管理者換掉，再到資料庫名稱旁「⋯」裡的「更換我的資料庫帳號」更新；金鑰到「給其他程式或 AI 使用」重設。${leftover.length ? leftoverText(leftover) : ''}`)
  }, () => {})
  return (
    <div className="notice warn">
      <p>負責人（{about.manager}）帳號已經停用。你是代理人，可以接手。</p>
      <p>接手後，你看得到所有表格，也由你管理。資料和其他人的權限都不變。</p>
      {take.error && <p className="error" role="alert">{take.error}</p>}
      <p><button className="primary" disabled={take.busy} onClick={() => take.run()}>{take.busy ? '接手中…' : '由我接手'}</button></p>
    </div>
  )
}

/** 系統在等負責人決定的事。 */
function Question({ about, onDone }: { about: About; onDone: (message: string) => Promise<void> }) {
  const { question, usedAt } = about.owner!
  const keep = useAction(async () => { await account.keepDatabase(about.id); await onDone('好，繼續留著。') }, () => {})
  if (question !== 'idle' && question !== 'expired') return null
  return (
    <div className="notice warn">
      <p>{question === 'idle' ? `已經 ${howLong(usedAt ?? about.stateAt)}沒有人用了，還要留著嗎？` : '保存期限到了，還要留著嗎？'}不用的話，可以在下面停用。</p>
      {keep.error && <p className="error" role="alert">{keep.error}</p>}
      <p><button disabled={keep.busy} onClick={() => keep.run()}>還要留著</button></p>
    </div>
  )
}

function InfoForm({ about, onDone }: { about: About; onDone: (message: string) => Promise<void> }) {
  const [d, setD] = useState<AboutInput>({ dept: about.dept, purpose: about.purpose, secrecy: about.secrecy, keep: about.keep, keepUntil: about.keepUntil, deputy: about.deputy })
  const same = d.dept === about.dept && d.purpose === about.purpose && d.secrecy === about.secrecy && d.keep === about.keep && d.keepUntil === about.keepUntil && d.deputy === about.deputy
  const others = about.owner!.people, people = useNames(others.map((p) => p.email)), gone = !!about.deputy && !others.some((p) => p.id === about.deputy)
  // 已經不能使用的人先照舊，選了別人才換掉。
  const [deputy, setDeputy] = usePicks(others.flatMap((p) => (p.id === d.deputy ? p.email : [])), ([email]) => setD((now) => ({ ...now, deputy: others.find((p) => p.email === email)?.id ?? null })))
  const { error, busy, run } = useAction(async () => { await account.saveAbout(about.id, { ...d, keepUntil: d.keep === 'until' ? d.keepUntil : null }); await onDone('已儲存。') }, () => {})
  return (
    <form className="about-form" onSubmit={(e) => { e.preventDefault(); run() }}>
      <label>部門<input value={d.dept} maxLength={60} placeholder="例如：總務部" onChange={(e) => setD({ ...d, dept: e.target.value })} /></label>
      <label>用途<input value={d.purpose} maxLength={500} placeholder="例如：記錄每台設備借給誰、什麼時候要還" onChange={(e) => setD({ ...d, purpose: e.target.value })} /></label>
      <div className="pair">
        <PeopleInput single label="代理人" placeholder="還沒有指定" from={people} value={deputy} onChange={setDeputy} hint={gone ? `${about.deputyEmail}已經不能使用，請換人。` : ''} />
        <label>機密等級
          <select value={d.secrecy ?? ''} onChange={(e) => setD({ ...d, secrecy: (e.target.value || null) as Secrecy | null })}>
            <option value="">還沒有選</option>
            {Object.entries(SECRECY).map(([k, label]) => <option key={k} value={k}>{label}：{SECRECY_HINT[k as Secrecy]}</option>)}
          </select></label>
      </div>
      <div className="pair">
        <label>要保留多久
          <select value={d.keep ?? ''} onChange={(e) => setD({ ...d, keep: (e.target.value || null) as Keep | null })}>
            <option value="">還沒有選</option>
            <option value="none">沒有規定，不用了就可以刪除</option>
            <option value="until">要保存到某一天</option>
            <option value="forever">長期保留，不能刪除</option>
          </select></label>
        {d.keep === 'until' && <label>保存到<input type="date" required max="9999-12-31" value={d.keepUntil ?? ''} onChange={(e) => setD({ ...d, keepUntil: e.target.value || null })} /></label>}
      </div>
      <Hint>{about.owner!.people.length ? '你不在時，由代理人決定。你的帳號停用後，他可以接手，看得到所有表格。' : '先邀請同事，才能選代理人。'}不急著填，知道了再補。要保留多久，先問公司有沒有規定；到期只會提醒你，不會自動刪除。</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="primary" disabled={busy || same}>儲存</button></div>
    </form>
  )
}

/** 停用 → 封存 → 刪除，一次只走一步，每一步都說接下來會怎樣。 */
function Life({ about, onStep }: { about: About; onStep: (to: DbState | 'delete') => void }) {
  const { policy, state, next, owner } = about
  const wait = !!next && Date.parse(next) > Date.now()
  return (
    <section className="life">
      <h3>不再需要時</h3>
      <ol className="steps-line" aria-label="目前到哪一步">
        {(['active', 'readonly', 'archived'] as const).map((s) => <li key={s} aria-current={s === state ? 'step' : undefined}>{{ active: '使用中', readonly: '停用', archived: '封存' }[s]}</li>)}<li>刪除</li>
      </ol>
      {state === 'active' && <>
        <p>先停用：大家還看得到，但不能改。{policy.readonly} 天內沒有人說還要用，再封存：打不開，但資料還在，可以取回。每一步都由你決定，不會自動往下走，也不會自動刪除。</p>
        <p><button onClick={() => onStep('readonly')}>停用…</button></p>
      </>}
      {state === 'readonly' && <>
        {owner!.objections.length > 0
          ? <><p>有 {owner!.objections.length} 個人說還要用：</p><ul className="log">{owner!.objections.map((o) => <li key={o.email}><span>{o.email}：{o.note}</span><small className="hint">{ago(o.at)}</small></li>)}</ul></>
          : <p>到現在還沒有人說要用。</p>}
        {wait && <Hint>最快 {day(next)}可以封存，讓還需要的人來得及說。</Hint>}
        <Hint>封存以後打不開，但資料還在，可以取回。每一步都由你決定，不會自動封存或刪除。</Hint>
        <p className="buttons"><button className={owner!.objections.length ? 'primary' : undefined} onClick={() => onStep('active')}>恢復使用</button><button disabled={wait} onClick={() => onStep('archived')}>封存…</button></p>
      </>}
      {state === 'archived' && <>
        <p>現在誰都打不開，資料還在資料庫裡，沒有刪除。</p>
        {owner!.blocked && <p className="hint">{owner!.blocked}{wait && `（最快 ${day(next)}）`}</p>}
        <p className="buttons"><button onClick={() => onStep('readonly')}>取回，讓大家可以看</button><button className={owner!.blocked ? undefined : 'danger'} disabled={!!owner!.blocked} onClick={() => onStep('delete')}>刪除全部資料…</button></p>
      </>}
    </section>
  )
}

const MOVES: Record<DbState, { title: string; action: string; text: (a: About) => string[]; done: string }> = {
  readonly: {
    title: '停用', action: '停用',
    text: (a) => (a.state === 'archived'
      ? ['大家又可以打開來看、下載，但不能修改。', '直接連線的程式也恢復，但只能讀。']
      : ['每個人都還可以看、可以下載，但不能新增、修改或刪除，你自己也一樣。', '直接連線的程式、AI 助理與開放填寫的表單，也都不能再寫入。', `成員打開時會看到已經停用，可以說「我還要用」。最快 ${a.policy.readonly} 天後，你再決定要不要封存。`, '隨時可以恢復使用；不會自動封存或刪除。']),
    done: '現在大家只能看、不能改。',
  },
  active: { title: '恢復使用', action: '恢復使用', text: () => ['每個人都回到原本的權限，可以改的人又可以改。', '如果有程式直接連到這個資料庫，也會恢復原本的權限。'], done: '已經恢復使用，大家下次打開就能改。' },
  archived: {
    title: '封存', action: '封存',
    text: (a) => ['從現在起，誰都打不開，直接連線的程式也連不進來。', '資料還在資料庫裡，沒有刪除；你隨時可以取回。', a.keep === 'forever' ? '這份資料設定為長期保留，之後也不會刪除。' : `${a.policy.archived} 天後你才能決定要不要刪除，沒有人會自動刪除。`],
    done: '已經封存。資料還在，隨時可以取回。',
  },
}

function MoveDialog({ about, to, onBack, onDone }: { about: About; to: DbState; onBack: () => void; onDone: (message: string) => Promise<void> }) {
  const move = MOVES[to], [note, setNote] = useState('')
  const objections = about.owner!.objections
  const { error, busy, run } = useAction(async () => {
    const left = await account.setState(about.id, to, note, objections.length)
    await onDone(move.done + (to === 'active' && objections.length ? `tabloom 不會另外通知，可以告訴說還要用的 ${objections.map((o) => o.email).join('、')}。` : '') + (left.length ? `但直接連線的「${left.join('」、「')}」改不了權限，仍然照舊。請把這句話給資料庫管理者處理。` : ''))
  }, () => {})
  return (
    <Dialog title={`${about.state === 'archived' ? '取回' : move.title}「${about.name}」`} onClose={onBack}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <ul className="bullets">{move.text(about).map((t) => <li key={t}>{t}</li>)}{to !== 'active' && about.owner!.own.length > 0 && <li>{ownText(about.owner!.own, to)}</li>}</ul>
        {to === 'archived' && objections.length > 0 && <div className="notice warn"><p>這些人說還要用，請先和他們確認：</p><ul className="bullets">{objections.map((o) => <li key={o.email}>{o.email}：{o.note}</li>)}</ul></div>}
        {to !== 'active' && about.state !== 'archived' && <label>原因（同事看得到）<input autoFocus value={note} maxLength={500} placeholder="例如：已經換到新的系統" onChange={(e) => setNote(e.target.value)} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onBack}>取消</button><button className="primary" disabled={busy}>{about.state === 'archived' ? '取回' : move.action}</button></div>
      </form>
    </Dialog>
  )
}

/** 不能復原，所以先看會刪掉哪些表，再把名稱打一次。 */
function DeleteDialog({ about, onBack, onDone }: { about: About; onBack: () => void; onDone: () => Promise<void> }) {
  const [tables, setTables] = useState<string[] | null>(null)
  const [name, setName] = useState(''), [problem, setProblem] = useState('')
  const [leftover, setLeftover] = useState<string[] | null>(null)
  useEffect(() => { account.dataOf(about.id).then(setTables, (e: Error) => setProblem(e.message)) }, [about.id])
  const { error, busy, run } = useAction(async () => setLeftover(await account.destroyData(about.id, name, tables!)), () => {})
  if (leftover) {
    return (
      <Dialog title="已經刪除" onClose={() => void onDone()}>
        <p>「{about.name}」的資料已經從資料庫刪除。舊的備份裡還會有，等備份到期才會消失。</p>
        {leftover.length > 0 && <p className="notice warn">資料庫帳號「{leftover.join('」、「')}」刪不掉，請資料庫管理者刪除。</p>}
        <div className="actions"><button className="primary" autoFocus onClick={() => void onDone()}>關閉</button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title={`刪除「${about.name}」的全部資料`} onClose={onBack}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p>這一步<b>不能復原</b>。{tables && `會刪掉這 ${tables.length} 張表和裡面的全部內容：`}</p>
        {tables && <ul className="doomed">{tables.map((t) => <li key={t}>{t}</li>)}</ul>}
        <Hint>在 tabloom 裡的看板、提醒、修改紀錄與設定{about.owner!.stored > 0 && `，還有圖片與附件（${sizeText(about.owner!.stored)}）`}，也會一起刪除。</Hint>
        <label>確定要刪除的話，請打一次名稱「{about.name}」<input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
        <div className="actions"><button type="button" autoFocus onClick={onBack}>取消</button><button className="danger" disabled={busy || !tables || name.trim() !== about.name}>{busy ? '刪除中…' : '刪除全部資料'}</button></div>
      </form>
    </Dialog>
  )
}

/** 停用期間還要用的人在這裡說。 */
function Objection({ about, onDone }: { about: About; onDone: (message: string) => Promise<void> }) {
  const [note, setNote] = useState(about.mine ?? '')
  const [editing, setEditing] = useState(!about.mine)
  const { error, busy, run } = useAction(async (text: string) => { await account.object(about.id, text); if (!text) setNote(''); await onDone(text ? `已經記下來。${about.manager} 打開 tabloom 就會看到，封存之前也一定會先看到。tabloom 不會另外通知你們，急的話直接告訴他；也可以先到表格上按「下載 Excel 檔」留一份。` : '好，已經收回。'); setEditing(!text) }, () => {})
  if (!editing) {
    return (
      <section>
        <p>你說還要用：「{about.mine}」</p>
        <p>已經交給 {about.manager}，由他決定要不要恢復；決定以前你還是可以看和下載。</p>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="buttons"><button disabled={busy} onClick={() => setEditing(true)}>修改</button><button disabled={busy} onClick={() => run('')}>不用了，收回</button></p>
      </section>
    )
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(note) }}>
      <label>你還要用嗎？寫下要用來做什麼，負責人封存之前會看到
        <input autoFocus required value={note} maxLength={500} placeholder="例如：每個月報告還要查去年的數字" onChange={(e) => setNote(e.target.value)} /></label>
      <Hint>你現在還是可以看和下載。按下去只會告訴負責人，要不要恢復由他決定。</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">{about.mine && <button type="button" onClick={() => { setNote(about.mine!); setEditing(false) }}>取消</button>}<button className="primary" disabled={busy || !note.trim() || note === about.mine}>{about.mine ? '更新' : '我還要用'}</button></div>
    </form>
  )
}
