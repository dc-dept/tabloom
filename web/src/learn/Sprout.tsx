import { useEffect, useState } from 'react'
import { GAINS, has, IDEA, isGlory, isNew, INCOME, isOut, QUESTS, REASONS, SETS, SKINS, SLOTS, SPENDING, STAGES, stageOf, THANKS, VISIT, type Month, type Reason, type SetId, type Skin, type Slot, type Sprout, type ThanksPage } from '../../../shared/learn/sprout.ts'
import { account } from '../api.ts'
import { roomOpen } from '../../../shared/learn/room.ts'
import { FAR, MONTHS, plan, WORLD } from '../../../shared/learn/places.ts'
import { Room } from './Room.tsx'
import { SproutArt } from './SproutArt.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 換了造型或收起來時，首頁上的也跟著變。 */
export const SPROUT = 'tabloom:sprout'

/** 首頁右上角的絨絨獸，按了打開。沒讀到或收起來時不佔位置。 */
export function SproutCard({ onOpen }: { onOpen: () => void }) {
  const [sprout, setSprout] = useState<Sprout | null>(null)
  useEffect(() => {
    let live = true
    account.sprout().then((s) => { if (live) setSprout(s) }, () => {})
    const again = (e: Event) => setSprout((e as CustomEvent<Sprout>).detail)
    addEventListener(SPROUT, again)
    return () => { live = false; removeEventListener(SPROUT, again) }
  }, [])
  if (!sprout || sprout.off) return null
  const { left, today, total, worn, thanked } = sprout
  return (
    <button className="sprout-card" title="你的絨絨獸：看任務、換造型" aria-label={`我的絨絨獸，陽光 ${left} 點${today ? `，今天多了 ${today} 點` : ''}${thanked ? '，有同事謝謝你' : ''}`} onClick={onOpen}>
      <SproutArt worn={worn} stage={stageOf(total)} mood={thanked ? 'happy' : 'calm'} />
      <span>陽光 {left.toLocaleString()}{today > 0 && <b> +{today}</b>}</span>
    </button>
  )
}

const today = () => new Intl.DateTimeFormat('en-CA').format(new Date())
/** 圖鑑裡的一套，第一款推出前 60 天才看得到。 */
const SOON = 60 * 86_400_000
const PAGES = { skins: '造型', book: '圖鑑', room: '房間', grow: '長大', quests: '任務', thanks: '謝謝', gains: '陽光' }

/** 謝謝同事：挑一位、挑原因；下面是收到的。 */
function Thanks({ busy, onThank }: { busy: boolean; onThank: (to: string, why: Reason) => void }) {
  const [page, setPage] = useState<ThanksPage | null>(null)
  const [to, setTo] = useState('')
  const [why, setWhy] = useState<Reason>('found')
  const [error, setError] = useState('')
  useEffect(() => { account.sproutThanks().then(setPage, (e: Error) => setError(e.message)) }, [])
  if (!page) return error ? <p className="error" role="alert">{error}</p> : null
  const { people, times, got } = page
  return (
    <div className="sprout-thanks">
      {!people.length ? <Hint>還沒有一起用資料庫的同事。</Hint> : !times ? <Hint>這個月的 {THANKS.month} 次都送出去了，下個月再謝。</Hint> : <form onSubmit={(e) => { e.preventDefault(); onThank(to, why) }}>
        <label>謝謝誰<select value={to} required onChange={(e) => setTo(e.target.value)}><option value="">選一位同事</option>{people.map((p) => <option key={p.id} value={p.id} disabled={p.once}>{p.email}{p.once ? '（這個月謝過了）' : ''}</option>)}</select></label>
        <div className="segments" role="group" aria-label="為了什麼">{(Object.keys(REASONS) as Reason[]).map((r) => <button key={r} type="button" aria-pressed={r === why} onClick={() => setWhy(r)}>{REASONS[r]}</button>)}</div>
        <div className="actions"><Hint>這個月還能謝 {times} 次。只有他看得到是你送的；收到的可以換造型，不能再送出去。</Hint><button className="primary" disabled={busy || !to}>送 {THANKS.each} 點陽光</button></div>
      </form>}
      <h3>收到的謝謝</h3>
      {got.length ? <ul>{got.map((g, i) => <li key={i}><b>{g.by ?? '已經離開的同事'}</b><span>{REASONS[g.why]}</span><span className="hint">{g.day.slice(5).replace('-', '/')}</span></li>)}</ul> : <p className="hint">還沒有。</p>}
    </div>
  )
}

/** 收支：這個月與上個月並排，加上六個月的收入。 */
function Months() {
  const [months, setMonths] = useState<Month[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { account.sproutMonths().then(setMonths, (e: Error) => setError(e.message)) }, [])
  if (!months) return error ? <p className="error" role="alert">{error}</p> : null
  const now = months.at(-1)!, last = months.at(-2)!, name = (m: Month) => `${Number(m.month.slice(5))} 月`
  const sum = (x: object) => Object.values(x).reduce((a: number, b: number) => a + b, 0), most = Math.max(1, ...months.map((m) => sum(m.gains)))
  const rows = <K extends string>(names: Record<K, string>, of: (m: Month) => Partial<Record<K, number>>, sign: string) => (Object.keys(names) as K[]).filter((k) => of(now)[k] || of(last)[k])
    .map((k) => <tr key={k}><th scope="row">{names[k]}</th>{[now, last].map((m) => <td key={m.month}>{of(m)[k] ? sign : ''}{(of(m)[k] ?? 0).toLocaleString()}</td>)}</tr>)
  return (
    <div className="sprout-months">
      <h3>{name(now)}得到 {sum(now.gains).toLocaleString()} 點</h3>
      <ol aria-label="每個月得到的陽光">{months.map((m) => <li key={m.month}><span>{sum(m.gains).toLocaleString()}</span><i style={{ height: `${(sum(m.gains) / most) * 72}px` }} data-now={m === now || undefined} /><span className="hint">{name(m)}</span></li>)}</ol>
      <table><thead><tr><th scope="col">收支</th><th scope="col">{name(now)}</th><th scope="col">{name(last)}</th></tr></thead>
        <tbody>{rows(INCOME, (m) => m.gains, '+')}{rows(SPENDING, (m) => m.spent, '−')}</tbody>
        <tfoot><tr><th scope="row">剩下</th>{[now, last].map((m) => <td key={m.month}>{m.end.toLocaleString()}</td>)}</tr></tfoot></table>
    </div>
  )
}

/** 接下來去哪裡：旅行要提早安排，長得愈大能看到愈後面的月份。 */
function Trip({ day, total }: { day: string; total: number }) {
  const stage = stageOf(total), far = FAR[stage]!, next = STAGES[stage + 1], month = (n: number) => (Number(day.slice(5, 7)) - 1 + n) % 12
  const [ahead, setAhead] = useState(far), at = month(ahead), { taiwan, fruit, world } = MONTHS[at]!
  return (
    <section className="sprout-trip" aria-label="接下來去哪裡">
      <h3>接下來去哪裡</h3>
      <div className="sprout-slots" role="group" aria-label="哪個月">{Array.from({ length: far + 1 }, (_, n) => <button key={n} className="link" aria-pressed={n === ahead} onClick={() => setAhead(n)}>{month(n) + 1} 月</button>)}</div>
      <SproutArt worn={{ scene: WORLD[at] }} stage={1} />
      <dl><dt>世界</dt><dd><b>{world.name}</b><span className="hint">{world.where}，{world.when}</span></dd><dt>台灣</dt><dd><b>{taiwan.name}</b><span className="hint">{taiwan.where}，{taiwan.when}</span></dd><dt>當季</dt><dd><b>{fruit}</b></dd><dt>現在</dt><dd><b>{plan(ahead)}</b><span className="hint">{ahead ? `還有 ${ahead} 個月` : '就是這個月'}</span></dd></dl>
      {next && <p className="hint">再 {(next.from - total).toLocaleString()} 點就{next.name}，能看到 {month(FAR[stage + 1]!) + 1} 月</p>}
    </section>
  )
}

export function SproutDialog({ onClose }: { onClose: () => void }) {
  const [sprout, setSprout] = useState<Sprout | null>(null)
  const [page, setPage] = useState<keyof typeof PAGES>('skins')
  const [slot, setSlot] = useState<Slot>('hat')
  /** 還沒有的先穿在身上看看。 */
  const [trying, setTrying] = useState<Skin | null>(null)
  /** 剛按的那一款，有生活知識就說一句。 */
  const [told, setTold] = useState<Skin | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { account.sprout().then(setSprout, (e: Error) => setError(e.message)) }, [])
  const act = (run: Promise<Sprout>) => {
    setBusy(true); setError('')
    return run.then((s) => { setSprout(s); setTrying(null); dispatchEvent(new CustomEvent(SPROUT, { detail: s })) }, (e: Error) => setError(e.message)).finally(() => setBusy(false))
  }
  if (!sprout || sprout.off) {
    return (
      <Dialog title="我的絨絨獸" onClose={onClose}>
        {sprout && <><Hint>絨絨獸收起來了。這段時間不會記錄，之前的陽光和造型都還在。</Hint><div className="actions"><button className="primary" disabled={busy} onClick={() => act(account.hideSprout(false))}>再帶回來</button></div></>}
        {error && <p className="error" role="alert">{error}</p>}
      </Dialog>
    )
  }
  const { total, left, today: gained, visits, seen, thanked, worn, feats } = sprout, day = today()
  /** 這一輪來了幾天；剛滿的那天還看得到全滿。 */
  const came = visits && gained >= VISIT.first + VISIT.more && visits % VISIT.days === 0 ? VISIT.days : visits % VISIT.days
  const stage = stageOf(total), now = STAGES[stage]!, next = STAGES[stage + 1]
  const shown = trying ? { ...worn, [trying.slot]: trying.id } : worn
  const quest = trying?.quest && QUESTS.find((q) => q.id === trying.quest)
  const pick = (k: Skin) => {
    setError(''); setTold(k)
    if (!has(sprout, k)) return setTrying(trying?.id === k.id ? null : k)
    const { [k.slot]: on, ...rest } = worn
    act(account.wearSkins(on === k.id ? rest : { ...worn, [k.slot]: k.id }))
  }
  /** 一個造型：還沒推出的只看得到影子（圖鑑）或變淡。 */
  const tile = (k: Skin) => {
    const mine = has(sprout, k), on = worn[k.slot] === k.id, soon = !mine && !isOut(k, day), glory = isGlory(k)
    const [, month, date] = (k.since ?? '').split('-').map(Number)
    const says = on ? '戴著' : mine ? '已經有' : soon ? (k.set ? `${month}/${date} 推出` : `${month} 月推出`) : k.quest ? '任務' : k.prize ? '集滿' : `${k.price} 點`
    return <li key={k.id}><button aria-pressed={on || trying?.id === k.id} data-mine={mine || undefined} data-glory={glory || undefined} disabled={busy || soon} onClick={() => pick(k)}><SproutArt worn={soon && k.slot === 'scene' ? {} : { [k.slot]: k.id }} stage={2} ahead={soon && !!k.set} /><b>{k.name}</b><span className="hint">{says}{glory && <em>榮耀</em>}{!mine && isNew(k, day) && <em>新</em>}</span></button></li>
  }
  return (
    <Dialog title="我的絨絨獸" wide onClose={onClose}>
      <div className="sprout" data-page={page}>
        <div className="sprout-now">
          <SproutArt worn={shown} stage={stage} label={`你的絨絨獸，${now.name}`} />
          <p className="sprout-sun"><strong>陽光 {left.toLocaleString()}</strong>{gained > 0 && <span>今天 +{gained}</span>}</p>
          {next ? <>
            <progress max={next.from - now.from} value={total - now.from} aria-label={`離「${next.name}」還差多少`} />
            <p className="hint">{now.name}，再 {(next.from - total).toLocaleString()} 點就{next.name}</p>
          </> : <p className="hint">{now.name}，已經長到最大了</p>}
          {!trying && <p className="sprout-days hint"><i aria-hidden>{Array.from({ length: VISIT.days }, (_, i) => <span key={i} data-on={i < came || undefined} />)}</i>{came === VISIT.days ? `滿 ${VISIT.days} 天，多了 ${VISIT.more} 點` : `再來 ${VISIT.days - came} 天多 ${VISIT.more} 點`}</p>}
          {!trying && thanked > 0 && <button className="link" onClick={() => setPage('thanks')}>有同事謝謝你</button>}
          {!trying && seen !== null && <p>上次來之後，有{seen ? ` ${seen} 位以上的` : ''}同事看了你整理的資料</p>}
          {told?.fact && <p className="hint">{told.name}：{told.fact}</p>}
          {trying && (
            <div className="sprout-buy" role="status">
              {trying.prize ? <p><b>{trying.name}</b> 要集滿「{SETS[trying.prize]}」才會得到</p>
                : quest ? <p><b>{trying.name}</b> 要完成任務「{quest.name}」：{quest.text}</p>
                : left >= trying.price ? <button className="primary" disabled={busy} onClick={() => act(account.buySkin(trying.id))}>用 {trying.price} 點換「{trying.name}」</button>
                  : <p><b>{trying.name}</b> 還差 {trying.price - left} 點</p>}
              <button className="link" onClick={() => setTrying(null)}>先不要</button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <div className="sprout-more">
          <div className="segments" role="group" aria-label="看什麼">{(Object.keys(PAGES) as (keyof typeof PAGES)[]).filter((p) => p !== 'room' || roomOpen(sprout, day)).map((p) => <button key={p} aria-pressed={p === page} onClick={() => setPage(p)}>{PAGES[p]}</button>)}</div>
          {page === 'skins' && <>
            <div className="sprout-slots" role="group" aria-label="換哪裡">{(Object.keys(SLOTS) as Slot[]).map((s) => <button key={s} className="link" aria-pressed={s === slot} onClick={() => setSlot(s)}>{SLOTS[s]}</button>)}</div>
            <ul className="sprout-skins">{SKINS.filter((k) => k.slot === slot && (!k.set || isOut(k, day) || has(sprout, k))).toSorted((a, b) => Number(isNew(b, day)) - Number(isNew(a, day))).map((k) => tile(k))}</ul>
          </>}
          {page === 'book' && <Trip day={day} total={total} />}
          {page === 'book' && (Object.keys(SETS) as SetId[]).filter((id) => SKINS.some((k) => k.set === id && (!k.since || Date.parse(k.since) - Date.parse(day) < SOON || has(sprout, k)))).map((id) => {
            const all = SKINS.filter((k) => k.set === id), got = all.filter((k) => has(sprout, k)).length, prize = SKINS.find((k) => k.prize === id)!
            return <section key={id} className="sprout-book"><h3>{SETS[id]}<span className="hint">{got} / {all.length}</span></h3><Hint>每{id === 'world' ? '個月' : '週'}推出一款，之後一直都能換。集滿得到榮耀造型「{prize.name}」。</Hint><ul className="sprout-skins">{[...all, prize].map((k) => tile(k))}</ul></section>
          })}
          {page === 'room' && <Room sprout={sprout} day={day} busy={busy} error={error} act={act} />}
          {page === 'grow' && <ol className="sprout-grow">{STAGES.map((g, i) => (
            <li key={g.name} data-now={i === stage || undefined}><SproutArt worn={i > stage ? {} : worn} stage={i} ahead={i > stage} /><b>{g.name}</b><span className="hint">{i === stage ? '現在' : i < stage ? '長過了' : `還差 ${(g.from - total).toLocaleString()} 點`}</span></li>
          ))}</ol>}
          {page === 'quests' && <ul className="sprout-quests">{QUESTS.map((q) => {
            const at = Math.min(feats[q.of], q.goal), gift = SKINS.find((k) => k.quest === q.id)!
            return <li key={q.id} data-done={at >= q.goal || undefined}><SproutArt worn={{ [gift.slot]: gift.id }} stage={2} /><div><b>{q.name}</b><span>{q.text}</span><progress max={q.goal} value={at} aria-label={`「${q.name}」的進度`} /><span className="hint">{at >= q.goal ? `完成了，得到「${gift.name}」` : `${at} / ${q.goal}，完成得到「${gift.name}」`}</span></div></li>
          })}</ul>}
          {page === 'thanks' && <Thanks key={left} busy={busy} onThank={(to, why) => act(account.thank(to, why))} />}
          {page === 'gains' && <>
            <Months key={left} />
            <h3>怎麼得到</h3>
            <ul className="sprout-gains"><li><b>+{VISIT.first}</b><div>當天做的第一件事<span className="hint">改一筆、查一張表都算；每來滿 {VISIT.days} 天再多 {VISIT.more} 點，不必連續</span></div></li><li><b>+{IDEA}</b><div>你提的意見做好了<span className="hint">每一件算一次</span></div></li>{Object.values(GAINS).map((g) => <li key={g.text}><b>+{g.each}</b><div>{g.text}<span className="hint">{g.how}</span></div></li>)}</ul>
            <Hint>用程式或 AI 送出的不算。每一種一天都有上限，一直重複按不會比較多。照固定間隔送出、快得不像人在操作的，也不算。</Hint>
          </>}
        </div>
      </div>
      <div className="actions sprout-foot"><Hint>只有你自己看得到，沒有排名，管理員的畫面上也不會有。</Hint><button className="link" disabled={busy} onClick={() => act(account.hideSprout(true))}>收起絨絨獸</button><button className="primary" onClick={onClose}>完成</button></div>
    </Dialog>
  )
}
