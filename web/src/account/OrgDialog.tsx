import { DutiesList } from '../care/Handoff.tsx'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { REACH, readRoster, type OrgNews, type RegroupInput, type RegroupPreview, type RegroupStart, type RosterInput, type RosterPreview, type Shift } from '../../../shared/account/org.ts'
import type { PeopleGroups } from '../../../shared/types.ts'
import { AccessLog } from '../access/AccessReview.tsx'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { emailsOf, PeopleInput, useNames, type Pick } from './PeopleInput.tsx'
import { untilText } from '../access/Sharing.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

type Tab = 'news' | 'roster' | 'regroup' | 'log'
const TABS: [Tab, string][] = [['news', '登入系統帶來的'], ['roster', '貼上名單'], ['regroup', '合併、拆分'], ['log', '變動紀錄']]

/** 部門調整：都先看誰會多看到、少看到什麼，確認了才套用。 */
export function OrgDialog({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab | null>(null)
  const [news, setNews] = useState<OrgNews | null>(null)
  const load = useCallback(() => account.orgNews().then((n) => { setNews(n); setTab((t) => t ?? (n.held.length || n.renamed.length ? 'news' : 'roster')) }), [])
  const first = useAction(load, () => {})
  useEffect(() => { first.run() }, [load])
  const waiting = (news?.held.length ?? 0) + (news?.renamed.length ?? 0)
  const changed = () => { onChanged(); void load() }
  return (
    <Dialog wide title="部門調整" onClose={onClose}>
      <div className="way" role="group" aria-label="要做什麼">{TABS.map(([key, text]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{text}{key === 'news' && waiting > 0 && `（${waiting}）`}</button>)}</div>
      {first.error && <p className="error" role="alert">{first.error}</p>}
      {tab === 'news' && news && <News news={news} onDone={changed} onRoster={() => setTab('roster')} />}
      {tab === 'roster' && <RosterPaste onDone={changed} />}
      {tab === 'regroup' && <Regroup onDone={changed} />}
      {tab === 'log' && <AccessLog />}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

const People = ({ list, text }: { list: string[]; text: string }) => (list.length ? <details><summary>{text}</summary><p className="org-people">{list.join('、')}</p></details> : null)

function News({ news: { held, renamed, source }, onDone, onRoster }: { news: OrgNews; onDone: () => void; onRoster: () => void }) {
  const [done, setDone] = useState('')
  const accept = useAction(async (h: OrgNews['held'][number]) => { await account.acceptChange(h.claim, h.change); setDone(`「${h.group}」照登入系統的更新了。`); onDone() }, () => {})
  const follow = useAction(async (r: OrgNews['renamed'][number]) => { await account.followClaim(r.group, r.to); setDone(`「${r.name}」改成跟著「${r.to}」，大家照常能用。`); onDone() }, () => {})
  const error = accept.error || follow.error
  return (
    <div className="org-news">
      {done && <p className="notice" role="status">{done}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {renamed.map((r) => (
        <section key={r.group}>
          <h3>「{r.name}」好像改名了</h3>
          <p>有 {r.people} 人的部門從「{r.from}」變成「{r.to}」。</p>
          <Hint>是同一個部門的話，按了之後大家不會中斷。不是的話不用按，這些人會照新的部門處理。</Hint>
          <button className="primary" disabled={follow.busy} onClick={() => follow.run(r)}>是同一個部門</button>
        </section>
      ))}
      {held.map((h) => (
        <section key={`${h.change}${h.claim}`}>
          <h3>「{h.group}」一下子{h.change === 'lose' ? '少' : '多'}了很多人</h3>
          <p>{h.change === 'lose' ? `有 ${h.people.length} 人先照舊${h.until ? `，最晚到 ${untilText(h.until)}` : ''}。` : `有 ${h.people.length} 人先不給新的權限。`}{h.done > 0 && `另外 ${h.done} 人已經照新的處理了。`}</p>
          <People list={h.people} text={`看是哪 ${h.people.length} 人`} />
          <Hint>登入系統弄錯的話不用按，修好後重新登入就會恢復。真的有調整，才按下面的按鈕。</Hint>
          <button disabled={accept.busy} onClick={() => accept.run(h)}>{h.change === 'lose' ? '沒有弄錯，讓他們離開' : '沒有弄錯，讓他們加入'}</button>
        </section>
      ))}
      {!held.length && !renamed.length && (source.reads
        ? <p>{source.latest ? '登入系統帶來的部門都正常。' : `已經設定讀「${source.reads}」，但還沒有人帶來部門。`}</p>
        : <><p>現在沒有從登入系統讀部門。</p><p><button className="primary" onClick={onRoster}>改用貼上名單</button></p></>)}
      {source.fields.length > 0 && <Hint>登入系統最近給的欄位：{source.fields.join('、')}。只記欄位的名稱，沒有記內容。</Hint>}
    </div>
  )
}

const KINDS: [string, Shift['kind'][]][] = [['會多看到，或能做更多', ['gain', 'more']], ['看得到的範圍會不同', ['range']], ['會少看到，或能做更少', ['less', 'lose']]]
const shiftText = (s: Shift) => (s.kind === 'gain' ? `開始${REACH[s.to!]}` : s.kind === 'lose' ? '不能再用' : s.kind === 'range' ? '能看的內容換成新部門的' : `從${REACH[s.from!]}改成${REACH[s.to!]}`)

/** 套用之後，誰在哪個資料庫會不一樣。 */
function Shifts({ shifts }: { shifts: Shift[] }) {
  if (!shifts.length) return <p className="notice">套用後，每個人看得到的資料都和現在一樣。</p>
  return (
    <div className="org-shifts">{KINDS.map(([title, kinds]) => {
      const rows = new Map<string, { database: string; text: string; people: string[] }>()
      for (const s of shifts) if (kinds.includes(s.kind)) {
        const text = shiftText(s), key = JSON.stringify([s.database, text]), row = rows.get(key) ?? { database: s.database, text, people: [] }
        row.people.push(s.email); rows.set(key, row)
      }
      return rows.size > 0 && <section key={title} data-less={kinds.includes('lose') || undefined}><h3>{title}</h3><ul>{[...rows].map(([key, r]) => (
        <li key={key}><span>「{r.database}」{r.text}：</span>{r.people.length > 4 ? <People list={r.people} text={`${r.people.length} 人`} /> : <b>{r.people.join('、')}</b>}</li>
      ))}</ul></section>
    })}</div>
  )
}

function RosterPaste({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const [create, setCreate] = useState<string[]>([])
  const [plan, setPlan] = useState<{ input: RosterInput; result: RosterPreview } | null>(null)
  const [sure, setSure] = useState(false)
  const [done, setDone] = useState('')
  const roster = useMemo(() => readRoster(text), [text]), teams = [...new Set(roster.rows.flatMap((r) => r.groups))]
  const look = useAction(async (make: string[] = create) => {
    const input = { rows: roster.rows, create: make }
    setPlan({ input, result: await account.previewRoster(input) }); setSure(false); setDone('')
  }, () => {})
  const apply = useAction(async () => {
    await account.applyRoster({ ...plan!.input, seen: plan!.result.seen, sure })
    setPlan(null); setText(''); setCreate([]); setDone('照名單更新了，權限已經跟著變。'); onDone()
  }, () => {})
  const p = plan?.result, moving = p ? p.groups.reduce((n, g) => n + g.join.length + g.leave.length, 0) + p.stop.length : 0
  const toggle = (name: string, on: boolean) => { const next = on ? [...create, name] : create.filter((n) => n !== name); setCreate(next); look.run(next) }
  return (
    <div className="org-roster">
      {done && <p className="notice" role="status">{done}</p>}
      {!p && <form onSubmit={(e) => { e.preventDefault(); look.run() }}>
        <label>從 Excel 或人事系統複製整份名單，貼在這裡
          <textarea autoFocus rows={8} value={text} placeholder={'email\t部門\t狀態\nada@example.com\t業務部\t在職\nbo@example.com\t採購部\t離職'} onChange={(e) => setText(e.target.value)} /></label>
        <Hint>要有 email 和部門兩欄，部門寫名稱或代號都行。先看會變成怎樣，確認後才會更新；名單沒提到的群組不會動。</Hint>
        {text.trim() && <p>{roster.rows.length ? `讀到 ${roster.rows.length} 人、${teams.length} 個部門${teams.length ? `：${teams.slice(0, 6).join('、')}${teams.length > 6 ? '…' : ''}` : '，請確認第一列有「部門」這個標題'}。` : '還沒讀到 email。'}</p>}
        {roster.skipped.length > 0 && <details className="notice warn"><summary>有 {roster.skipped.length} 行沒有 email，會略過</summary><ul>{roster.skipped.slice(0, 50).map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
        <p><button className="primary" disabled={!roster.rows.length || look.busy}>{look.busy ? '整理中…' : '看會變成怎樣'}</button></p>
      </form>}
      {p && <>
        {p.alarms.length > 0 && <div className="notice warn" role="alert"><b>變動很大，請先確認名單是不是完整</b><ul>{p.alarms.map((a) => <li key={a}>{a}</li>)}</ul></div>}
        {p.unknown.length > 0 && <fieldset className="notice"><legend>名單有、這裡還沒有的部門</legend>{p.unknown.map((u) => <label key={u.name} className="toggle"><input type="checkbox" disabled={look.busy} checked={create.includes(u.name)} onChange={(e) => toggle(u.name, e.target.checked)} />建立「{u.name}」（{u.size} 人）</label>)}</fieldset>}
        {create.length > 0 && <p>會建立：{create.map((c) => <label key={c} className="toggle"><input type="checkbox" checked disabled={look.busy} onChange={() => toggle(c, false)} />「{c}」</label>)}</p>}
        <Shifts shifts={p.shifts} />
        {p.groups.length > 0 && <section><h3>群組的成員</h3><ul>{p.groups.map((g) => <li key={g.name}>「{g.name}」{[g.join.length && `加入 ${g.join.length} 人`, g.leave.length && `離開 ${g.leave.length} 人`].filter(Boolean).join('，')}<People list={[...g.join.map((e) => `${e}（加入）`), ...g.leave.map((e) => `${e}（離開）`)]} text="看是誰" /></li>)}</ul></section>}
        {p.stay.length > 0 && <section className="notice warn"><h3>還留在原本的部門</h3><ul>{p.stay.slice(0, 20).map((s) => <li key={s.email}><b>{s.email}</b> 仍然在{s.groups.map((g) => `「${g}」`).join('')}，那邊的權限也還在</li>)}</ul>
          {p.stay.length > 20 && <p>還有 {p.stay.length - 20} 人也是。</p>}<p>名單沒提到的部門不會動。要讓他們離開，請把那個部門的人一起貼上，或到「群組」移除。</p></section>}
        {p.stop.length > 0 && <section><h3>名單寫著離職，會停用帳號</h3><p className="org-people">{p.stop.join('、')}</p><DutiesList duties={p.duties} /></section>}
        {p.spared.length > 0 && <p className="hint">系統管理員不會因為名單停用：{p.spared.join('、')}。</p>}
        <People list={p.missing} text={`${p.missing.length} 人不在名單上，帳號先不動`} />
        <People list={p.stopped} text={`${p.stopped.length} 人的帳號停用中，不會自動恢復`} />
        {p.company.length > 0 && <p className="hint">跟著公司帳號的群組，名單改不了：{p.company.join('、')}。</p>}
        {!moving && <p>名單和現在一樣，沒有要更新的。</p>}
        {p.alarms.length > 0 && <label className="toggle"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />名單是完整的，照樣更新</label>}
        <p className="org-go"><button type="button" onClick={() => { setPlan(null); setCreate([]) }}>回去改名單</button><button className="primary" disabled={(!moving && !create.length) || apply.busy || look.busy || (p.alarms.length > 0 && !sure)} onClick={() => apply.run()}>{apply.busy ? '更新中…' : '確認，照名單更新'}</button></p>
      </>}
      {(apply.error || look.error) && <p className="error" role="alert">{apply.error || look.error}</p>}
    </div>
  )
}

interface Dest { name: string; claim: string }
function Regroup({ onDone }: { onDone: () => void }) {
  const [groups, setGroups] = useState<PeopleGroups | null>(null)
  const [from, setFrom] = useState<string[]>([])
  const [start, setStart] = useState<RegroupStart | null>(null)
  const [to, setTo] = useState<Dest[]>([])
  /** 每個人到第幾個新部門；-1 是都不去。 */
  const [place, setPlace] = useState<Record<string, number>>({})
  const [shares, setShares] = useState<Record<string, { to: number[]; keep: boolean }>>({})
  const [plan, setPlan] = useState<{ input: RegroupInput; result: RegroupPreview } | null>(null)
  const [picks, setPicks] = useState<Pick[]>([]), [target, setTarget] = useState(1)
  const [done, setDone] = useState('')
  const load = useAction(async () => setGroups(await account.groups()), () => {})
  useEffect(() => { load.run() }, [])
  const people = [...new Map(start?.groups.flatMap((g) => g.people).map((p) => [p.id, p])).values()].toSorted((a, b) => (a.email < b.email ? -1 : 1))
  const claims = groups?.company.filter((c) => !groups.groups.some((g) => g.claim === c.value && !from.includes(g.id))) ?? []
  /** 合併時先只留給原本的人；拆分時每個新部門都給，和現在一樣。 */
  const begin = useAction(async (many: boolean) => {
    const s = await account.startRegroup(from)
    setStart(s); setDone(''); setPlace({})
    const names = many ? [s.groups[0]!.name, ''] : [s.groups.length > 1 ? '' : s.groups[0]!.name]
    setTo(names.map((name) => ({ name, claim: '' })))
    setShares(Object.fromEntries(s.shares.map((x) => [x.id, many && !x.shut ? { to: names.map((_, i) => i), keep: false } : { to: [], keep: true }])))
  }, () => {})
  const input = (): RegroupInput => ({
    from, to: to.map((t, i) => ({ name: t.name, claim: t.claim || null, people: to.length > 1 ? people.filter((p) => (place[p.id] ?? 0) === i).map((p) => p.id) : null })),
    shares: start!.shares.map((s) => ({ id: s.id, ...shares[s.id]! })),
  })
  const look = useAction(async () => { const i = input(); setPlan({ input: i, result: await account.previewRegroup(i) }) }, () => {})
  const apply = useAction(async () => {
    await account.applyRegroup({ ...plan!.input, seen: plan!.result.seen })
    setPlan(null); setStart(null); setFrom([]); setDone('部門調整好了，也請各資料庫的管理者看一次。'); onDone(); load.run()
  }, () => {})
  const error = load.error || begin.error || look.error || apply.error
  const label = (i: number) => (to[i]!.name.trim() ? `「${to[i]!.name.trim()}」` : `第 ${i + 1} 個新部門`)
  const setShare = (id: string, next: Partial<{ to: number[]; keep: boolean }>) => setShares({ ...shares, [id]: { ...shares[id]!, ...next } })
  const known = useNames(people.map((p) => p.email)), move = emailsOf(picks), found = people.filter((p) => move.includes(p.email))
  return (
    <div className="org-regroup">
      {done && <p className="notice" role="status">{done}</p>}
      {!start && <>
        <Hint>選原本的部門。只是改名的話，到「群組」按「改名」就好，權限不會變。</Hint>
        <div className="choices-list">{groups?.groups.filter((g) => !g.leftover).map((g) => <label key={g.id} className="toggle"><input type="checkbox" checked={from.includes(g.id)} onChange={(e) => setFrom(e.target.checked ? [...from, g.id] : from.filter((x) => x !== g.id))} />{g.name}<small className="hint">{g.size} 人，{g.used} 個資料庫</small></label>)}</div>
        {groups && !groups.groups.length && <p>還沒有群組，不用調整。</p>}
        <p className="org-go"><button className="primary" disabled={from.length < 2 || begin.busy} onClick={() => begin.run(false)}>合併成一個部門</button><button disabled={!from.length || begin.busy} onClick={() => begin.run(true)}>拆成幾個部門</button></p>
      </>}
      {start && !plan && <form onSubmit={(e) => { e.preventDefault(); look.run() }}>
        <p>{start.groups.map((g) => `「${g.name}」`).join('和')}共 {people.length} 人，{to.length > 1 ? '拆成：' : '合併成：'}</p>
        {to.map((t, i) => (
          <div key={i} className="org-dest">
            <label>{to.length > 1 ? `第 ${i + 1} 個新部門的名稱` : '新部門的名稱'}<input required autoFocus={i === to.length - 1} maxLength={100} value={t.name} onChange={(e) => setTo(to.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></label>
            {claims.length > 0 && <label>以後成員從哪裡來<select value={t.claim} onChange={(e) => setTo(to.map((x, j) => (j === i ? { ...x, claim: e.target.value } : x)))}><option value="">我自己加人</option>{claims.map((c) => <option key={c.value} value={c.value}>跟著公司帳號的「{c.value}」</option>)}</select></label>}
          </div>
        ))}
        {to.length > 1 && <>
          <p><button type="button" className="link" onClick={() => { setTo([...to, { name: '', claim: '' }]); setShares(Object.fromEntries(Object.entries(shares).map(([id, s]) => [id, s.to.length === to.length ? { ...s, to: [...s.to, to.length] } : s]))) }}>再多一個部門</button></p>
          <h3>每個人到哪裡</h3>
          <ul className="people">{people.map((p) => <li key={p.id}><span className="ellipsis">{p.email}</span><select aria-label={`${p.email} 到哪個部門`} value={place[p.id] ?? 0} onChange={(e) => setPlace({ ...place, [p.id]: Number(e.target.value) })}>{to.map((_, i) => <option key={i} value={i}>{label(i)}</option>)}<option value={-1}>都不去</option></select></li>)}</ul>
          {people.length > 8 && <details><summary>一次貼上很多人</summary><label>要到<select value={target} onChange={(e) => setTarget(Number(e.target.value))}>{to.map((_, i) => <option key={i} value={i}>{label(i)}</option>)}</select></label><PeopleInput label="哪些人" from={known} value={picks} onChange={setPicks} />
            <button type="button" disabled={!found.length} onClick={() => { setPlace({ ...place, ...Object.fromEntries(found.map((p) => [p.id, target])) }); setPicks([]) }}>移動這 {found.length} 人</button></details>}
        </>}
        {start.shares.length > 0 && <>
          <h3>原本分享的資料給誰</h3>
          <Hint>{to.length > 1 ? '勾選的部門才看得到。不確定時，先只給一定要用的。' : '不確定時，先只留給原本的人，不會有人多看到。'}</Hint>
          <ul className="org-shares">{start.shares.map((s) => (
            <li key={s.id}><b>「{s.database}」</b><small className="hint">原本給「{start.groups.find((g) => g.id === s.group)!.name}」，{REACH[s.access]}{s.limited && '，有些內容看不到'}{s.shut && '，已經停用'}</small>
              <span>{!s.shut && to.map((_, i) => <label key={i} className="toggle"><input type="checkbox" checked={shares[s.id]!.to.includes(i)} onChange={(e) => setShare(s.id, { to: e.target.checked ? [...shares[s.id]!.to, i].toSorted() : shares[s.id]!.to.filter((x) => x !== i) })} />{label(i)}全部的人</label>)}
                <label className="toggle"><input type="checkbox" checked={shares[s.id]!.keep} onChange={(e) => setShare(s.id, { keep: e.target.checked })} />原本的人先照舊</label></span></li>
          ))}</ul>
        </>}
        <p className="org-go"><button type="button" onClick={() => setStart(null)}>重新選部門</button><button className="primary" disabled={look.busy}>{look.busy ? '整理中…' : '看會變成怎樣'}</button></p>
      </form>}
      {plan && <>
        <Shifts shifts={plan.result.shifts} />
        {plan.result.unplaced.length > 0 && <div className="notice warn"><b>有 {plan.result.unplaced.length} 人沒有分到新部門</b><p className="org-people">{plan.result.unplaced.join('、')}</p></div>}
        {plan.result.leftover.length > 0 && <Hint>原本的人會放在 {plan.result.leftover.map((n) => `「${n}」`).join('')}。之後加入的人看不到這些資料，管理者會收到確認。</Hint>}
        <p className="org-go"><button type="button" onClick={() => setPlan(null)}>回去改</button><button className="primary" disabled={apply.busy} onClick={() => apply.run()}>{apply.busy ? '調整中…' : '確認，這樣調整'}</button></p>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
