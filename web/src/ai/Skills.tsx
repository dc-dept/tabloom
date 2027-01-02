import { useCallback, useEffect, useState } from 'react'
import { changedLines, MAX_NAME, MAX_STEPS, MAX_WHEN, outward, skillFile, zipOne, type SkillDetail, type SkillItem, type SkillText, type SkillVersion } from '../../../shared/ai/skills.ts'
import { emailsOf, PeopleInput, picksOf, unsettled } from '../account/PeopleInput.tsx'
import { CHANGED, useApi } from '../api.ts'
import { ConfirmDialog, useAction } from '../ui/dialogs.tsx'
import { saveFile } from '../ui/files.ts'
import { useShared } from '../ui/shared.ts'
import { Dialog, Hint, MenuItem, Popover } from '../ui/ui.tsx'

// 我教 AI 怎麼做：左邊挑一份，右邊是整份步驟、現在開著還是試用、分享給誰。權限不在這裡設定，AI 永遠只用我自己的。

const short = (email: string) => email.split('@')[0]!
const dayText = (at: string) => new Intl.DateTimeFormat('sv').format(new Date(at))
const EMPTY: SkillText = { name: '', when: '', steps: '' }
/** 附的範例：用自己的話寫就好，工具怎麼用 AI 本來就知道。 */
const SAMPLE: SkillText = { name: '整理名片', when: '我給名片的照片或文字，要存起來的時候', steps: `一、放進「我的名片」。沒有這張表時，先問我要不要建一張。
二、同一張名片的正面和背面放在同一筆。
三、看不清楚的不要猜，標出來給我看。
四、名字、手機或 email 已經有的，先問我要更新原本那一筆，還是另外加一筆。
五、備註寫在哪裡認識的。我沒說的話，全部整理好再問我一次。` }
const whole = ({ name, when, steps }: SkillText) => `名稱：${name}\n什麼時候用：${when}\n${steps}`
function stateText({ state, waits, from }: SkillItem) {
  if (waits === 'draft') return state === 'draft' ? 'AI 寫好了，等你看過' : 'AI 想改，等你看過'
  if (waits === 'asked') return `${short(from!)} 分享，等你看過`
  const now = { draft: '', asked: '', trial: '試用中', on: '開著', off: '停用' }[state]
  return `${now}${from ? `・${short(from)} 分享` : ''}${waits === 'newer' ? '・有新的一版' : ''}`
}

/** 這一頁、選單與「要處理的」用同一份；還沒讀到時是 undefined。 */
export const useSkills = (api: ReturnType<typeof useApi> | null) => useShared(api, 'skills', async (a) => [(await a.skills()).skills])[0]

type Said = { text: string; undo?: () => Promise<void> }
type Tell = (text: string, undo?: () => Promise<void>) => void

export function Skills({ chosen, onPick }: { /** 網址裡的那一份。 */ chosen: string; onPick: (id: string) => void }) {
  const api = useApi(), all = useSkills(api), [found, setFound] = useState<(SkillText & { key: string })[] | null>(null), builtIn = found ?? []
  // 讀不到時只是少了內建的，自己的照樣能用。
  useEffect(() => { api.builtInSkills().then((r) => setFound(r.skills), () => setFound([])) }, [api])
  const [adding, setAdding] = useState<SkillText | null>(null), [said, setSaid] = useState<Said | null>(null)
  const list = all ?? [], item = list.find((s) => s.id === chosen) ?? (chosen ? undefined : list[0]), ours = builtIn.find((b) => b.key === chosen)
  const tell: Tell = (text, undo) => setSaid({ text, ...(undo && { undo }) })
  return (
    <section className="measures skills" aria-label="教 AI 怎麼做" data-chosen={!!chosen || undefined}>
      <header className="table-head"><div className="title"><h1>教 AI 怎麼做</h1>{list.length > 0 && <button onClick={() => setAdding(EMPTY)}>新增步驟</button>}</div></header>
      {said && <p className="measure-said" role="status">{said.text}{said.undo && <button className="link" onClick={() => void said.undo!().then(() => setSaid(null), (e: Error) => setSaid({ text: e.message }))}>復原</button>}<button className="icon" aria-label="關閉" onClick={() => setSaid(null)}>✕</button></p>}
      {all && !list.length && !chosen && <div className="measure-none"><h2>把你的做法教給 AI，下次它就照著做</h2>
        <Hint>也可以直接跟你的 AI 說「以後都這樣做」，它會寫好給你看。</Hint>
        <div className="toolbar"><button className="primary" onClick={() => setAdding(SAMPLE)}>從「整理名片」開始</button><button onClick={() => setAdding(EMPTY)}>自己寫一份</button></div></div>}
      {(list.length > 0 || builtIn.length > 0 || chosen) && <div className="measure-body">
        <nav aria-label="所有步驟">{list.map((s) => <button key={s.id} aria-current={s.id === item?.id ? 'true' : undefined} onClick={() => onPick(s.id)}><strong>{s.name}</strong><span className="hint">{stateText(s)}</span></button>)}
          {builtIn.length > 0 && <><h2>tabloom 內建</h2>{builtIn.map((b) => <button key={b.key} aria-current={b === ours ? 'true' : undefined} onClick={() => onPick(b.key)}><strong>{b.name}</strong></button>)}</>}</nav>
        {chosen && <button className="link measure-back" onClick={() => onPick('')}>‹ 所有步驟</button>}
        {item ? <One key={item.id} item={item} onSaid={tell} onPick={onPick} /> : ours ? <><div className="measure-main"><Steps text={ours} /></div><aside aria-label={`「${ours.name}」怎麼用`}><div><h2>現在</h2><p>隨時能用<span className="hint">　跟著 tabloom 更新。跟你的 AI 說要做什麼，它會自己來拿。</span></p></div><div className="measure-acts"><button onClick={() => setAdding(ours)}>複製成我的，自己改</button></div></aside></>
          : all && found && chosen && <p className="error" role="alert">找不到這份步驟，可能已經刪除，或沒有分享給你。</p>}
      </div>}
      {adding && <SkillDialog title="新增步驟" text={adding} action="存好，先試用" onClose={() => setAdding(null)} onSave={async (api, text) => { onPick((await api.addSkill(text)).id) }} />}
    </section>
  )
}

function One({ item, onSaid, onPick }: { item: SkillItem; onSaid: Tell; onPick: (id: string) => void }) {
  const api = useApi(), { id, name } = item
  const [detail, setDetail] = useState<SkillDetail | null>(null), [error, setError] = useState('')
  const [open, setOpen] = useState<'edit' | 'draft' | 'share' | 'delete' | null>(null), [menu, setMenu] = useState(false)
  const look = useCallback(() => { api.skill(id).then((d) => { setDetail(d); setError('') }, (e: Error) => setError(e.message)) }, [api, id])
  useEffect(() => { look(); addEventListener(CHANGED, look); return () => removeEventListener(CHANGED, look) }, [look])
  const act = useAction(async (run: () => Promise<unknown>, text: string, undo?: () => Promise<void>) => { await run(); onSaid(text, undo) }, () => {})
  if (!detail) return error ? <p className="error" role="alert">{error}</p> : <p className="hint">讀取中…</p>
  const { state, from, draft, newer, n } = detail, busy = act.busy
  const turn = (to: 'on' | 'off') => act.run(() => api.turnSkill(id, to), to === 'on' ? `「${name}」開始用了` : `停用「${name}」了，AI 不會再照著做`, async () => { await api.turnSkill(id, state as 'trial' | 'on' | 'off') })
  const leave = () => act.run(async () => { await api.removeSkill(id); onPick('') }, `不用「${name}」了`)
  const copy = () => act.run(async () => { onPick((await api.copySkill(id)).id) }, '複製好了，這一份是你的，先試用')
  const save = () => { const { folder, text } = skillFile(detail); saveFile(new Blob([zipOne(`${folder}/SKILL.md`, text)], { type: 'application/zip' }), `${name}.zip`) }
  return (
    <>
      <div className="measure-main">
        {(error || act.error) && <p className="error" role="alert">{error || act.error}</p>}
        {draft && <div className="skill-ask"><h2>{n ? 'AI 想改成這樣' : 'AI 替你寫好了'}</h2>
          {n ? <Changes before={detail} after={draft} /> : <Steps text={draft} />}
          <div className="toolbar"><button className="primary" disabled={busy} onClick={() => act.run(() => api.changeSkill(id, n, draft), n ? '換成新的了' : '開始試用了')}>{n ? '對，換成新的' : '對，開始試用'}</button><button disabled={busy} onClick={() => setOpen('draft')}>改一下</button>
            <button disabled={busy} onClick={() => act.run(async () => { await api.refuseSkill(id); if (!n) onPick('') }, n ? '照舊，沒有換' : '沒有留下來')}>不要</button></div></div>}
        {state === 'asked' && <div className="skill-ask"><h2>{short(from!)} 分享給你</h2><Hint>你的 AI 只用你自己的權限，每次修改都先給你看過。</Hint><Steps text={detail} /><Outward steps={detail.steps} />
          <div className="toolbar"><button className="primary" disabled={busy} onClick={() => act.run(() => api.joinSkill(id, n), '加入了，你的 AI 會照著做')}>看過了，加入</button><button disabled={busy} onClick={leave}>不要</button></div></div>}
        {newer && <div className="skill-ask"><h2>{short(from!)} 改了步驟</h2><Hint>你現在照舊用第 {n} 版，不換也可以。</Hint><Changes before={detail} after={newer} /><Outward steps={newer.steps} />
          <div className="toolbar"><button className="primary" disabled={busy} onClick={() => act.run(() => api.joinSkill(id, newer.n), '換成新的了')}>看過了，換成新的</button></div></div>}
        {state === 'trial' && !draft && <div className="skill-ask"><h2>試用中</h2><p>跟你的 AI 說「照「{name}」做」試一次。{detail.uses ? `已經用過 ${detail.uses} 次。` : ''}<span className="hint">試用時每次修改都先給你看過，也還不能分享。</span></p>
          <div className="toolbar"><button className={detail.uses ? 'primary' : undefined} disabled={busy} onClick={() => turn('on')}>開始用</button></div></div>}
        {state !== 'draft' && state !== 'asked' && <Steps text={detail} />}
      </div>
      {state !== 'draft' && state !== 'asked' && <aside aria-label={`「${name}」的狀態與設定`}>
        <div><h2>現在</h2><p>{stateText({ ...item, waits: null })}<span className="hint">　{detail.uses ? `AI 用過 ${detail.uses} 次，最近 ${dayText(detail.last!)}` : 'AI 還沒用過'}</span></p></div>
        {!from && detail.readers.length > 0 && <div><h2>分享給</h2><ul className="people">{detail.readers.map((r) => <li key={r.email}><span className="what">{short(r.email)}<span className="hint">{r.state === 'asked' ? '還沒加入' : r.state === 'off' ? '停用' : r.n! < n ? `用第 ${r.n} 版` : '在用'}</span></span></li>)}</ul></div>}
        {!from && <History detail={detail} onBack={async (v) => { await api.changeSkill(id, n, v); onSaid(`改回第 ${v.n} 版了`) }} />}
        <div className="measure-acts">
          {!from && <button onClick={() => setOpen('edit')}>改步驟</button>}
          {!from && state === 'on' && <button onClick={() => setOpen('share')}>分享</button>}
          {state === 'off' ? <button disabled={busy} onClick={() => turn('on')}>打開</button> : state === 'on' && <button disabled={busy} onClick={() => turn('off')}>停用</button>}
          <span className="toolbar"><button aria-expanded={menu} onClick={() => setMenu(!menu)}>更多 ⋯</button>{menu && <Popover className="menu" onClose={() => setMenu(false)} onPick={() => setMenu(false)}>
            <MenuItem text="下載，帶到別的 AI" hint="通用的 SKILL.md 格式，放在 ZIP 裡" onClick={save} />
            <MenuItem text={from ? '複製成我的，自己改' : '複製一份'} onClick={copy} />
            {from ? <MenuItem text="不用了" onClick={leave} /> : <MenuItem text="刪除" danger onClick={() => setOpen('delete')} />}</Popover>}</span>
        </div>
      </aside>}
      {open === 'edit' && <SkillDialog title="改步驟" text={detail} action="儲存" onClose={() => setOpen(null)} onSave={async (a, text) => { await a.changeSkill(id, n, text); onSaid('改好了') }} />}
      {open === 'draft' && draft && <SkillDialog title="改一下再用" text={draft} action={n ? '換成這樣' : '存好，先試用'} onClose={() => setOpen(null)} onSave={async (a, text) => { await a.changeSkill(id, n, text); onSaid(n ? '換成新的了' : '開始試用了') }} />}
      {open === 'share' && <ShareDialog detail={detail} onClose={() => setOpen(null)} onSaid={onSaid} />}
      {open === 'delete' && <ConfirmDialog title={`刪除「${name}」？`} text={detail.people ? `分享給的 ${detail.people} 位同事也不能再用。` : 'AI 不會再照著做，資料不會動。'} action="刪除" onClose={() => setOpen(null)} onConfirm={async () => { await api.removeSkill(id); onSaid(`刪除「${name}」了`, async () => { await api.restoreSkill(id) }); onPick('') }} />}
    </>
  )
}

const Steps = ({ text: { name, when, steps } }: { text: SkillText }) => <article className="skill-text"><h2>{name}</h2><p className="hint">{when}</p><div>{steps}</div></article>
/** 只列改了的與前後各一行，其餘用「…」，很長的步驟也一眼看得出改了哪裡。 */
function Changes({ before, after }: { before: SkillText; after: SkillText }) {
  const lines = changedLines(whole(before), whole(after)), near = lines.map((_, i) => [i - 1, i, i + 1].some((n) => lines[n]?.is))
  return <div className="skill-text skill-changes">{lines.map((l, i) => (!near[i] ? (i === 0 || near[i - 1]) && <div key={i} className="hint">…</div> : l.is < 0 ? <del key={i}>{l.text || ' '}</del> : l.is > 0 ? <ins key={i}>{l.text || ' '}</ins> : <div key={i}>{l.text || ' '}</div>))}</div>
}
function Outward({ steps }: { steps: string }) {
  const found = outward(steps)
  return found.length ? <p className="notice warn" role="status"><strong>步驟裡有網址或 email，先確認它要做什麼。</strong>{found.slice(0, 5).join('、')}</p> : null
}

function History({ detail, onBack }: { detail: SkillDetail; onBack: (v: SkillVersion) => Promise<void> }) {
  const [latest, ...old] = detail.versions, back = useAction(onBack, () => {})
  if (!latest) return null
  return (
    <div><h2>改過幾次</h2><p>第 {latest.n} 版 <span className="hint">{dayText(latest.at)}{latest.ai && '，AI 寫的，你看過'}</span></p>
      {old.length > 0 && <details><summary>看以前的 {old.length} 版</summary><ol>{old.map((v) => <li key={v.n}><strong>第 {v.n} 版</strong><span className="hint">{dayText(v.at)}</span><details><summary>看這一版</summary><Steps text={v} /></details><button className="link" disabled={back.busy} onClick={() => back.run(v)}>改回這一版</button></li>)}</ol></details>}
      {back.error && <p className="error" role="alert">{back.error}</p>}</div>
  )
}

function SkillDialog({ title, text, action, onSave, onClose }: { title: string; text: SkillText; action: string; onSave: (api: ReturnType<typeof useApi>, text: SkillText) => Promise<void>; onClose: () => void }) {
  const api = useApi(), [now, setNow] = useState<SkillText>({ name: text.name, when: text.when, steps: text.steps })
  const { error, busy, run } = useAction(() => onSave(api, now), onClose), set = (to: Partial<SkillText>) => setNow({ ...now, ...to })
  return (
    <Dialog wide title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus required maxLength={MAX_NAME} value={now.name} placeholder="例如：整理名片" onChange={(e) => set({ name: e.target.value })} /></label>
        <label>什麼時候用<input required maxLength={MAX_WHEN} value={now.when} placeholder="例如：給我名片的照片，要存起來的時候" onChange={(e) => set({ when: e.target.value })} /></label>
        <label>怎麼做<textarea required rows={12} maxLength={MAX_STEPS} value={now.steps} placeholder={'一行一步，像在教新同事。例如：\n一、放進「名片」那張表。\n二、電話不確定的先問我。'} onChange={(e) => set({ steps: e.target.value })} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !now.name.trim() || !now.when.trim() || !now.steps.trim()}>{action}</button></div>
      </form>
    </Dialog>
  )
}

function ShareDialog({ detail, onClose, onSaid }: { detail: SkillDetail; onClose: () => void; onSaid: Tell }) {
  const api = useApi(), [picks, setPicks] = useState(() => picksOf(detail.readers.map((r) => r.email)))
  const { error, busy, run } = useAction(async () => { await api.shareSkill(detail.id, emailsOf(picks)); onSaid(picks.length ? `分享給 ${emailsOf(picks).length} 位同事` : '沒有分享給任何人了') }, onClose)
  return (
    <Dialog title={`分享「${detail.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <PeopleInput label="分享給誰" autoFocus value={picks} onChange={setPicks} hint="他們看得到整份步驟，包含裡面寫到的表名，按「加入」才會用；用的是他們自己的權限。之後你改了，他們看過才會換。" />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || unsettled(picks).length > 0}>好</button></div>
      </form>
    </Dialog>
  )
}
