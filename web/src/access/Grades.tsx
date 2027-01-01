import { useEffect, useRef, useState } from 'react'
import type { GradeAsk, GradeAsks, Graded, Level } from '../../../shared/access/grades.ts'
import type { WhySees } from '../../../shared/access/why.ts'
import { Eye } from '../account/SeenAs.tsx'
import { TOPICS, type GradePolicy, type Topic } from '../../../shared/database/grade.ts'
import { account, useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

// 系統覺得敏感的欄位，請這張表的負責人決定。變成正式之前、和「誰看得到」都用這一塊。

const SAYS: Record<Level, string> = { open: '都看得到', mask: '遮一部分', hide: '看不到' }
const EYE = { open: 'show', mask: 'mask', hide: 'hide' } as const

/** 讀這張表的建議；不是負責人或管理者時沒有建議，是 null。 */
export function useGrades(table: string) {
  const api = useApi(), [asks, setAsks] = useState<GradeAsks | null>(null), [picked, setPicked] = useState<Record<string, Level>>({})
  const load = () => api.grades(table).then((a) => { setAsks(a); setPicked({}) }, () => setAsks(null))
  useEffect(() => { void load() }, [api, table])
  const now = (f: GradeAsk) => picked[f.name] ?? f.decided ?? f.level
  /** 要送出的：還沒決定過的，和改了的。 */
  const levels = Object.fromEntries((asks?.fields ?? []).filter((f) => (f.level !== 'open' && !f.decided) || (f.name in picked && picked[f.name] !== f.decided)).map((f) => [f.name, now(f)]))
  const save = async (): Promise<Graded | null> => (Object.keys(levels).length ? api.decideGrades(table, levels) : null)
  return { asks, now, levels, pick: (name: string, level: Level) => setPicked((p) => ({ ...p, [name]: level })), save, load }
}

/** 一欄一欄選：預設照系統的建議。 */
export function GradePicks({ grades: { asks, now, pick } }: { grades: ReturnType<typeof useGrades> }) {
  if (!asks?.fields.length) return null
  return (
    <fieldset className="audience grades">
      <legend>{asks.pending ? `這 ${asks.fields.length} 欄可能是敏感資料，由你決定` : '可能是敏感資料的欄位'}</legend>
      <ul className="who-sees">
        {asks.fields.map((f) => (
          <li key={f.name}>
            <span className="grade-name"><strong className="ellipsis">{f.name}</strong><span className="hint">{f.why}</span></span>
            <span className="see-ways" role="group" aria-label={`別人看不看得到「${f.name}」`}>
              {f.ways.map((w) => <button type="button" key={w} data-as={EYE[w]} aria-pressed={now(f) === w} onClick={() => pick(f.name, w)}><Eye as={EYE[w]} />{SAYS[w]}</button>)}
            </span>
          </li>
        ))}
      </ul>
      <Hint>收起來的欄位，透過群組進來的人看不到；個別邀請的人照舊。</Hint>
    </fieldset>
  )
}

/** 存好之後說有幾個群組變了，和沒辦法照著做的。 */
export function GradedNote({ done }: { done: Graded }) {
  return (
    <div role="status">
      <strong className="saved">✓ 已經生效{done.changed > 0 && `，${done.changed} 個群組看到的變了`}</strong>
      {done.skipped.map((s) => <p className="hint" key={s.who}>{s.who}：{s.why}</p>)}
    </div>
  )
}

/** 系統管理員說一次全公司的原則：哪幾類資料算敏感，加上自己的關鍵字。之後系統照這個建議，每張表的負責人決定。 */
export function GradePolicyDialog({ onClose }: { onClose: () => void }) {
  const [policy, setPolicy] = useState<GradePolicy | null>(null), [lost, setLost] = useState(''), [word, setWord] = useState(''), [level, setLevel] = useState<Level>('mask')
  useEffect(() => { account.gradePolicy().then(setPolicy, (e: Error) => setLost(e.message)) }, [])
  const save = useAction(async () => { await account.setGradePolicy(withWord(policy!)) }, onClose)
  /** 打了字還沒按「加入」的也算。 */
  const withWord = (p: GradePolicy): GradePolicy => (word.trim() ? { ...p, words: [...p.words.filter((w) => w.word !== word.trim()), { word: word.trim(), level }] } : p)
  if (!policy) return <Dialog title="敏感資料的原則" onClose={onClose}>{lost ? <p className="error" role="alert">{lost}</p> : <p className="hint">正在讀取…</p>}</Dialog>
  const toggle = (t: Topic, on: boolean) => setPolicy({ ...policy, topics: on ? [...policy.topics, t] : policy.topics.filter((x) => x !== t) })
  return (
    <Dialog title="敏感資料的原則" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>勾選的那幾類，系統會建議先收起來。<br />最後由每張表的負責人決定。</Hint>
        <fieldset className="audience grades">
          <legend>哪幾類資料算敏感</legend>
          {(Object.keys(TOPICS) as Topic[]).map((t) => (
            <label className="toggle" key={t}>
              <input type="checkbox" checked={policy.topics.includes(t)} onChange={(e) => toggle(t, e.target.checked)} />
              <span className="grade-name"><strong>{TOPICS[t].name}</strong><span className="hint">例如{TOPICS[t].example}；建議{SAYS[TOPICS[t].level]}</span></span>
            </label>
          ))}
        </fieldset>
        <fieldset className="audience grades">
          <legend>另外指定的關鍵字</legend>
          <Hint>欄位名稱裡有這個字，就照這裡的建議。</Hint>
          {policy.words.map((w) => (
            <div className="inline" key={w.word}>
              <strong className="ellipsis">{w.word}</strong><span className="hint">建議{SAYS[w.level]}</span>
              <button type="button" className="link" aria-label={`不再指定「${w.word}」`} onClick={() => setPolicy({ ...policy, words: policy.words.filter((x) => x !== w) })}>移除</button>
            </div>
          ))}
          <div className="inline">
            <input aria-label="關鍵字" value={word} maxLength={30} placeholder="例如：專案代號" onChange={(e) => setWord(e.target.value)} />
            <select aria-label="建議怎麼處理" value={level} onChange={(e) => setLevel(e.target.value as Level)}>{(['mask', 'hide', 'open'] as const).map((l) => <option key={l} value={l}>{SAYS[l]}</option>)}</select>
            <button type="button" disabled={!word.trim()} onClick={() => { setPolicy(withWord(policy)); setWord('') }}>加入</button>
          </div>
        </fieldset>
        <Hint>改了只影響之後的建議，負責人決定過的不會變。</Hint>
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={save.busy}>{save.busy ? '儲存中…' : '儲存'}</button></div>
      </form>
    </Dialog>
  )
}

const SEES: Record<WhySees['sees'], string> = { all: '看得到全部', part: '只看得到一部分', none: '看不到', unknown: '不確定' }

/** 有人說看不到：打他的 email，照實際判斷的順序說出是哪一條。 */
export function WhyNot({ table }: { table: string }) {
  const api = useApi(), [who, setWho] = useState(''), [found, setFound] = useState<WhySees | null>(null)
  // 答案在最下面，手機上剛好在看得到的範圍外。
  const answer = useRef<HTMLDivElement>(null)
  useEffect(() => { if (found) answer.current?.scrollIntoView({ block: 'nearest' }) }, [found])
  const ask = useAction(async () => { setFound(null); setFound(await api.whySees(table, who.trim())) }, () => {})
  return (
    <form className="grade-ask why-not" onSubmit={(e) => { e.preventDefault(); ask.run() }}>
      <label>有人說看不到？打他的 email 查原因
        <span className="inline grades"><input type="email" value={who} placeholder="name@example.com" onChange={(e) => setWho(e.target.value)} /><button disabled={ask.busy || !who.trim()}>{ask.busy ? '查詢中…' : '查原因'}</button></span>
      </label>
      {ask.error && <p className="error" role="alert">{ask.error}</p>}
      {found && (
        <div className="why-found" ref={answer} role="status" data-sees={found.sees}>
          <strong>{found.who}：{SEES[found.sees]}</strong>
          {found.lines.map((l) => <p key={l}>{l}</p>)}
          {found.fix && <p className="hint">{found.fix}</p>}
        </div>
      )}
    </form>
  )
}
