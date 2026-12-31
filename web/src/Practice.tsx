import { useCallback, useEffect, useRef, useState } from 'react'
import hall from '../../server/samples/venue-hall.webp'
import { LEVELS, SCENES, sceneOf, STAGES, stepsOf, TASK_FIELDS, TASKS, type Practice, type Move, type PracticeNow, type PracticeStep } from '../../shared/practice.ts'
import { sampleDay } from '../../shared/templates.ts'
import type { Table } from '../../shared/types.ts'
import { ACTED, CHANGED, clock, useApi, type DatabaseApi } from './api.ts'
import { saveFile, saveSheet } from './files.ts'
import { useNextMove } from './nextMove.ts'
import { usePhone } from './phone.ts'
import { LevelPic } from './PracticePics.tsx'
import { Dialog, Hint } from './ui.tsx'

const HIDDEN = 'tabloom:practice-hidden'
const LAST = LEVELS.length

/** 做到哪裡。每做一個動作就重新看一次，做對了旁邊馬上打勾；reload 是重新讀取表格清單。 */
export function usePractice(api: DatabaseApi | null, reload: () => Promise<void>) {
  const [practice, setPractice] = useState<Practice | null>(null)
  const [open, setOpen] = useState(() => localStorage.getItem(HIDDEN) === null)
  const show = (to: boolean) => { setOpen(to); if (to) localStorage.removeItem(HIDDEN); else localStorage.setItem(HIDDEN, '1') }
  /** 剛改了什麼、還不知道做對了沒；這時先不圈，不然會退回去圈第一個。 */
  const [checking, setChecking] = useState(false)
  const last = useRef<Practice | null>(null)
  const put = useCallback((p: Practice | null) => { last.current = p; setPractice(p) }, [])
  useEffect(() => {
    put(null)
    if (!api) return
    let live = true, timer = 0, turn = 0
    // 看不到進度不影響平常使用，下次再問。
    const look = () => { const mine = turn; return api.practice().then((p) => {
      // 後來又做了別的，就等那一次的結果；晚到的舊答案會把打好的勾蓋掉。
      if (!live || mine !== turn) return
      const was = last.current
      put(p)
      if (was?.now && JSON.stringify([was.now.steps, was.now.tables]) !== JSON.stringify([p.now?.steps, p.now?.tables])) void reload().then(() => dispatchEvent(new Event(CHANGED)))
    }, () => {}).finally(() => { if (live && mine === turn) setChecking(false) }) }
    void look()
    const again = () => { if (last.current?.now) { clearTimeout(timer); turn++; setChecking(true); timer = window.setTimeout(look, 150) } }
    addEventListener(ACTED, again)
    return () => { live = false; clearTimeout(timer); removeEventListener(ACTED, again) }
  }, [api, reload, put])
  return { practice, put, open, show, checking }
}

const stageOf = (no: number) => STAGES.findLast((s) => s.from <= no)!
const levelName = ({ level, scene }: Pick<PracticeNow, 'level' | 'scene'>) => `第 ${level} 關：${sceneOf(scene)?.name ?? LEVELS[level - 1]!.name}`
/** 入口上寫的話：從頭開始、接著練，或全部練完了。 */
export const practiceText = ({ now, done }: Practice) => (now ? `接著練${levelName(now)}` : done.length ? '接著動手練習' : '動手練習')

/** 畫面上的入口；和只看不動的導讀分開說。 */
export const PracticeEntry = ({ practice, onOpen }: { practice: Practice; onOpen: () => void }) => (
  <button className="practice-entry" data-use="practice" onClick={onOpen}>{practiceText(practice)}<small>{practice.done.length ? `過了 ${practice.done.length} / ${LAST} 關` : '用假資料自己做一遍，做對了會打勾'}</small></button>
)

/** 挑一關。由淺入深排好，但想從哪一關開始都可以。 */
export function PracticeDialog({ practice, onStarted, onContinue, onCleared, onClose }: { practice: Practice; onCleared: (now: Practice) => void; onStarted: (table: string | null, now: Practice) => void; onContinue: () => void; onClose: () => void }) {
  const api = useApi()
  const [picking, setPicking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const { now, done, scenes } = practice, next = LEVELS.find((l) => !done.includes(l.no))?.no ?? LAST
  const start = (level: number, scene?: string) => {
    if (level === LAST && !scene) return setPicking(true)
    setBusy(true); setError('')
    api.startPractice(level, scene).then((r) => onStarted(r.table, r.practice), (e: Error) => { setError(e.message); setBusy(false) })
  }
  // 抽的時候先抽還沒做過的。
  const draw = () => { const left = SCENES.filter((s) => !scenes.includes(s.id)), from = left.length ? left : SCENES; start(LAST, from[Math.floor(Math.random() * from.length)]!.id) }
  return (
    <Dialog wide title={picking ? '綜合挑戰：挑一個情境' : '動手練習'} onClose={onClose}>
      {picking ? <>
        <Hint>只給目標，不給步驟。怎麼做都可以，做出來就算。</Hint>
        <div className="practice-scenes">{SCENES.map((s) => <button key={s.id} disabled={busy} onClick={() => start(LAST, s.id)}><strong>{s.name}{scenes.includes(s.id) && <i>✓ 做過了</i>}</strong><span>{s.story}</span></button>)}</div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button onClick={() => setPicking(false)}>回到九關</button><button className="primary" disabled={busy} onClick={draw}>幫我抽一題</button></div>
      </> : <>
        <Hint>從頭到尾辦一場活動。內容是編的，只有你看得到。</Hint>
        {STAGES.map((stage) => (
          <section key={stage.name} className="practice-stage" aria-label={stage.name}>
            <h3>{stage.name}</h3>
            <div>{LEVELS.filter((l) => stageOf(l.no) === stage).map((l) => (
              <button key={l.no} data-done={done.includes(l.no)} aria-current={l.no === (now?.level ?? next) || undefined} disabled={busy} onClick={() => start(l.no)}>
                <LevelPic no={l.no} /><b aria-hidden>{done.includes(l.no) ? '✓' : l.no}</b><strong>{l.name}</strong>
              </button>
            ))}</div>
          </section>
        ))}
        {error && <p className="error" role="alert">{error}</p>}
        {now ? <div className="actions"><button disabled={busy} title="過了哪幾關仍然記得" onClick={() => { setBusy(true); setError(''); api.endPractice().then(onCleared, (e: Error) => { setError(e.message); setBusy(false) }) }}>清掉練習的表</button><button className="primary" disabled={busy} onClick={onContinue}>接著練{levelName(now)}</button></div>
          : <div className="actions"><button className="primary" disabled={busy} onClick={() => start(next)}>{done.length ? `開始第 ${next} 關` : '從第 1 關開始'}</button></div>}
      </>}
    </Dialog>
  )
}

/** 要做的事畫成一串：按鈕畫成按鈕的樣子，自己打的字加底色，一眼就看得完。 */
const Way = ({ way }: { way: Move[] }) => (
  <ol className="practice-way">{way.flatMap((m, i) => {
    const before = way[i - 1], typed = (move: Move | undefined) => !!move && ('cell' in move || ('press' in move && !!move.fill)), joined = typed(m) && way[i + 1] && 'act' in way[i + 1]! ? way[i + 1] : undefined
    return typed(before) && 'act' in m ? [] : [<li key={i} data-at={i} data-with={joined && i + 1}><One move={m} />{joined && <One move={joined} />}</li>]
  })}</ol>
)
const One = ({ move: m }: { move: Move }) => ('press' in m ? <kbd>{m.press}</kbd> : 'cell' in m ? <span className="at-cell"><b>{m.cell}</b><i>{m.field}</i></span> : <span className="act">{m.act}</span>)

/** 放在旁邊，邊看邊做。手機上縮在下面，只留正在做的那一步。 */
export function PracticePanel({ practice, checking, tables, table, onTable, onStarted, onPick, onCleared, onHide }: {
  practice: Practice & { now: PracticeNow }; checking: boolean; tables: Table[]; /** 正在看的表格。 */ table: string | undefined
  onTable: (name: string) => void; onStarted: (table: string | null, now: Practice) => void
  onPick: () => void; onCleared: (now: Practice) => void; onHide: () => void
}) {
  const api = useApi(), usesPhone = usePhone(), { now, owner } = practice, { level, scene } = now, last = level === LAST
  const steps = stepsOf(level, scene, owner), reached = new Set(now.steps), current = steps.find((s) => !reached.has(s.id))
  const [picked, setPicked] = useState<string | null>(null), [hinted, setHinted] = useState<string[]>([]), [given, setGiven] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  // 做到新的一步，就接著看下一步。
  useEffect(() => { setPicked(null); setError('') }, [now.steps.join(), level, scene])
  const shown = steps.find((s) => s.id === picked) ?? current
  const run = <T,>(work: Promise<T>, then: (r: T) => void) => { setBusy(true); setError(''); work.then((r) => { setBusy(false); then(r) }, (e: Error) => { setBusy(false); setError(e.message) }) }
  const start = (to: number, on?: string) => run(api.startPractice(to, on), (r) => onStarted(r.table, r.practice))
  const give = (what: 'sheet' | 'photo') => {
    const { today } = clock()
    setGiven([...given, what])
    if (what === 'sheet') saveSheet(practice.sheet, TASK_FIELDS.map(([, kind]) => kind), [TASK_FIELDS.map(([name]) => name), ...TASKS.map((t) => t.map((v) => (v && typeof v === 'object' && 'day' in v ? sampleDay(today, v.day) : String(v))))], [])
    else run(fetch(hall).then((r) => r.blob()), (blob) => saveFile(blob, '練習照片-大禮堂.webp'))
  }
  const placeOf = (s: PracticeStep) => (s.at ? now.tables[s.at] : undefined)
  const place = shown && placeOf(shown), away = !!place && place !== table, wanting = !!shown?.give && !given.includes(shown.give), blank = last && !!shown && !hinted.includes(shown.id)
  const way = shown ? (usesPhone && shown.phone) || shown.way : []
  // 綜合挑戰要自己想，問了才指。
  useNextMove(shown && !checking && !reached.has(shown.id) && !away && !wanting && !blank ? way : null)
  const other = SCENES.filter((s) => s.id !== scene), fresh = other.find((s) => !practice.scenes.includes(s.id)) ?? other[0]!
  return (
    <aside className="help practice" aria-label="動手練習">
      <header><p className="hint">動手練習　{level} / {LAST}</p><button className="link practice-pick" onClick={onPick}>換一關</button><button className="icon" aria-label="先收起練習" title="先收起來，之後從「怎麼用」接著練" onClick={onHide}>✕</button></header>
      <h2>{sceneOf(scene)?.name ?? LEVELS[level - 1]!.name}</h2>
      {last && <p className="practice-story">{sceneOf(scene)!.story}</p>}
      <div className="practice-dots" role="group" aria-label={`做到 ${reached.size} / ${steps.length}`}>{steps.map((s, i) => (
        <button key={s.id} data-done={reached.has(s.id)} aria-current={s === shown || undefined} aria-label={`第 ${i + 1} 步：${s.goal}${reached.has(s.id) ? '，做好了' : ''}`} title={s.goal} onClick={() => setPicked(s === current ? null : s.id)}>{reached.has(s.id) ? '✓' : i + 1}</button>
      ))}</div>
      {shown && (
        <section className="practice-step" key={shown.id} data-done={reached.has(shown.id)} aria-live="polite">
          <h3>{shown.goal}</h3>
          {(shown.give || away) && <p className="practice-do">
            {shown.give && <button data-next={wanting || undefined} onClick={() => give(shown.give!)}>{shown.give === 'sheet' ? '↓ 下載練習檔' : '↓ 下載練習照片'}</button>}
            {away && <button data-next={!wanting || undefined} onClick={() => onTable(place)}>打開「{place}」</button>}
          </p>}
          {blank ? <button className="link" onClick={() => setHinted([...hinted, shown.id])}>想不起來？</button> : <Way way={way} />}
        </section>
      )}
      {!current && (
        <div className="practice-won" role="status">
          <LevelPic no={level} />
          <strong>{last ? '都做出來了！' : `第 ${level} 關過了！`}</strong>
          {last ? <button disabled={busy} onClick={() => start(LAST, fresh.id)}>換一題：{fresh.name}</button> : <button disabled={busy} onClick={() => (level + 1 === LAST ? onPick() : start(level + 1))}>下一關：{LEVELS[level]!.name}</button>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="practice-foot" data-won={!current || undefined}><button className="link" disabled={busy} onClick={() => start(level, scene)}>這一關重來</button><button className="link" disabled={busy} title="過了哪幾關仍然記得" onClick={() => run(api.endPractice(), onCleared)}>{tables.some((t) => t.practice) ? '練完了，清掉練習的表' : '不練了'}</button></p>
    </aside>
  )
}
