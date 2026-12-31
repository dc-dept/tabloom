import { useEffect, useState } from 'react'
import { LEAST, MOST, type Mission } from '../../../shared/care/missions.ts'
import { reason } from '../../../shared/care/suspects.ts'
import { stageOf, type Sprout } from '../../../shared/learn/sprout.ts'
import { account, useApi } from '../api.ts'
import { useSprout } from '../learn/Joy.tsx'
import { SproutArt } from '../learn/SproutArt.tsx'
import { SPROUT } from '../learn/Sprout.tsx'
import { linkTo } from '../ui/place.ts'
import { useShared } from '../ui/shared.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 全組一起處理的那一件；只有能修改那張表的人讀得到。 */
export const useMission = () => useShared<Mission>(useApi(), 'missions', (api) => api.missions())

const CAPE = { wear: 'wear-team' }, NAME = '團隊披風'
/** 按了「幫忙補一筆」，到了「要處理的」先捲到這張表；那一頁要看完每張表才知道位置。 */
let aim: string | null = null
export const takeAim = () => { const at = aim; aim = null; return at }

const titleOf = (m: Mission) => (m.done ? `「${m.table}」一起補完了` : `一起把「${m.table}」補完`)
/** 每個人看到的是自己的那一隻，穿上這次的造型。 */
const Pet = ({ sprout, cheer }: { sprout: Sprout; cheer?: boolean }) => <SproutArt worn={{ ...sprout.worn, ...CAPE }} stage={stageOf(sprout.total)} mood={cheer ? 'cheer' : 'calm'} />

/** 首頁：全組做到哪裡。收起來就不再出現；絨絨獸收起來的人只看得到進度。 */
export function HomeMission({ db, onTodo }: { db: string; onTodo: () => void }) {
  const mission = useMission().find((m) => !m.folded)
  return mission ? <Progress db={db} mission={mission} onTodo={onTodo} /> : null
}

function Progress({ db, mission, onTodo }: { db: string; mission: Mission; onTodo: () => void }) {
  const { sprout } = useSprout(), [open, setOpen] = useState<string | null>(null)
  const { id, table, total, left, done } = mission
  const help = () => { aim = table; onTodo() }
  return (
    <section className="mission" aria-label="團隊任務">
      {sprout && <button className="mission-pet" tabIndex={-1} aria-hidden="true" onClick={() => setOpen(id)}><Pet sprout={sprout} /></button>}
      <button className="mission-what" title={done ? undefined : '看還缺什麼'} onClick={() => setOpen(id)}>
        <strong>{titleOf(mission)}</strong>
        <progress max={total} value={total - left} aria-label="全組的進度" />
        <span className="hint">{done ? `${total} 項都處理好了` : `還剩 ${left} 項`}{sprout && (done ? `，大家都拿到「${NAME}」` : `，補完全組都拿到「${NAME}」`)}</span>
      </button>
      {done ? <button onClick={() => setOpen(id)}>看看</button> : <button onClick={help}>幫忙補一筆</button>}
      {open === id && (done ? <Won mission={mission} sprout={sprout} onClose={() => setOpen(null)} /> : <MissionDialog db={db} mission={mission} sprout={sprout} onHelp={help} onClose={() => setOpen(null)} />)}
    </section>
  )
}

function useRun(onDone: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  return { busy, error, run: (what: () => Promise<unknown>) => { setBusy(true); setError(''); what().then(onDone, (e: Error) => setError(e.message)).finally(() => setBusy(false)) } }
}

function MissionDialog({ db, mission, sprout, onHelp, onClose }: { db: string; mission: Mission; sprout: Sprout | null; onHelp: () => void; onClose: () => void }) {
  const api = useApi(), { busy, error, run } = useRun(onClose), marking = useRun(() => {})
  const { id, table, total, left, parts, open, mine } = mission
  return (
    <Dialog title={titleOf(mission)} wide onClose={onClose}>
      <div className={sprout ? 'sprout' : 'sprout mission-plain'}>
        {sprout && <div className="sprout-now"><Pet sprout={sprout} /><b>{NAME}</b><p className="hint">補完後，全組每個人都拿到</p></div>}
        <div className="mission-parts">
          <h3>處理好 {total - left} / {total} 項</h3>
          {parts.map((p) => { const [title] = reason({ ...p, items: [] }); return (
            <div key={`${p.kind} ${p.field} ${p.other}`}><span>{title}</span><span className="hint">{p.left ? `剩 ${p.left} 項` : '✓ 好了'}</span><progress max={p.total} value={p.total - p.left} aria-label={title} /></div>
          ) })}
          <p className="hint">查不到的標「查不到」，也算處理好，不用猜一個填上去。</p>
          <details><summary>看是哪幾筆</summary><ul className="mission-open">{open.map((i) => (
            <li key={i.key}><a href={linkTo(db, table, i.row, i.field)}>{i.label}</a><span className="hint">{i.field}</span><button className="link" disabled={marking.busy} aria-label={`「${i.label}」的「${i.field}」查不到`} onClick={() => marking.run(() => api.markUnknown(id, i.key, true))}>查不到</button></li>
          ))}</ul></details>
        </div>
      </div>
      {(error || marking.error) && <p className="error" role="alert">{error || marking.error}</p>}
      <div className="actions sprout-foot"><p className="hint">只看得到全組的進度，不列誰做了幾項。</p>
        {mine && <button className="link" disabled={busy} title="全組都不再看到這一件，已經改好的資料不受影響" onClick={() => run(() => api.endMission(id))}>不做了，結束</button>}
        <button className="link" disabled={busy} title="只有你的首頁不再出現" onClick={() => run(() => api.foldMission(id))}>收起來</button>
        <button className="primary" onClick={onHelp}>幫忙補一筆</button></div>
    </Dialog>
  )
}

function Won({ mission, sprout, onClose }: { mission: Mission; sprout: Sprout | null; onClose: () => void }) {
  const api = useApi(), { busy, error, run } = useRun(onClose)
  const fold = () => run(() => api.foldMission(mission.id))
  const wear = () => run(async () => { dispatchEvent(new CustomEvent(SPROUT, { detail: await account.wearSkins({ ...sprout!.worn, ...CAPE }) })); await api.foldMission(mission.id) })
  return (
    <Dialog title={titleOf(mission)} onClose={fold}>
      <div className="mission-won">{sprout && <><Pet sprout={sprout} cheer /><b>大家都拿到「{NAME}」</b></>}
        <p className="hint">{mission.total} 項都處理好了，看這張表的人不用再問。</p></div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">{sprout ? <><button disabled={busy} onClick={fold}>先收著</button><button className="primary" disabled={busy} onClick={wear}>戴上</button></> : <button className="primary" disabled={busy} onClick={fold}>知道了</button>}</div>
    </Dialog>
  )
}

/** 「可能有錯的」每張表的標題旁：正在一起補的說進度，還沒有的可以請大家一起。 */
export function MissionLine({ table, count, keep }: { table: string; /** 還有幾項可能有錯。 */ count: number; /** 能替整張表負責的人才能開始。 */ keep: boolean }) {
  const missions = useMission().filter((m) => !m.done), here = missions.find((m) => m.table === table)
  const [asking, setAsking] = useState(false)
  if (here) return <span className="mission-here" role="status">一起補，還剩 {here.left} 項</span>
  if (missions.length || !keep || count < LEAST) return null
  return <><button className="link" onClick={() => setAsking(true)}>請同事一起補</button>{asking && <StartDialog table={table} count={count} onClose={() => setAsking(false)} />}</>
}

function StartDialog({ table, count, onClose }: { table: string; count: number; onClose: () => void }) {
  const api = useApi(), { busy, error, run } = useRun(onClose)
  const [people, setPeople] = useState<number | null>(null)
  useEffect(() => { let live = true; api.checkers(table).then((r) => { if (live) setPeople(r.length) }, () => { if (live) setPeople(0) }); return () => { live = false } }, [api, table])
  const alone = people === 1
  return (
    <Dialog title={`一起把「${table}」補完`} onClose={onClose}>
      <p>{alone ? '這張表現在只有你能修改。先讓同事可以修改，才能一起補。' : <>能修改這張表的{people ? ` ${people} 位` : '同事'}，首頁都會出現這 <b>{Math.min(count, MOST)}</b> 項的進度。{count > MOST && `一共有 ${count.toLocaleString()} 項，先補這些。`}</>}</p>
      {!alone && <Hint>補完後每個人都拿到「{NAME}」。只看得到全組的進度，不列誰做了幾項；沒做完也不會怎樣。</Hint>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>{alone ? '關閉' : '取消'}</button>{!alone && <button className="primary" disabled={busy || people === null} onClick={() => run(() => api.startMission(table))}>開始</button>}</div>
    </Dialog>
  )
}
