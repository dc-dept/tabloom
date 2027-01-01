import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

/** 甘特圖能做的每一件事。做到了會自己打勾；只看不改的，按「看到了」打勾。 */
export type Skill = 'add' | 'move' | 'edit' | 'say' | 'line' | 'cut' | 'push' | 'part' | 'mark' | 'clash' | 'plan'
export interface SkillStep {
  key: Skill; group: '排時程' | '看關係' | '看狀況'; name: string; how: string
  /** 圖上要指出來的地方。 */
  at?: string
  /** 有地方可以直接按的，按了就做給他看。 */
  act?: { text: string; run: () => void }
  /** 只要看一眼，不必動手。 */
  look?: boolean
}

const KEY = 'tabloom:gantt-try'
interface Kept { done: Skill[]; shut?: boolean }
const read = (): Kept => { try { const k = JSON.parse(localStorage.getItem(KEY) ?? '') as Partial<Kept>; return { ...k, done: Array.isArray(k.done) ? k.done : [] } } catch { return { done: [] } } }
let kept = read()
const heard = new Set<() => void>()
const keep = (next: Kept) => { kept = next; try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* 存不了就只記到關掉這一頁。 */ } for (const f of heard) f() }
export const did = (...keys: Skill[]) => { const more = keys.filter((k) => !kept.done.includes(k)); if (more.length) keep({ ...kept, done: [...kept.done, ...more] }) }
/** 範例上一開始就打開，關掉後不再自己出現；其他的表按了才打開。 */
export function useTry(sample: boolean): [open: boolean, turn: (on: boolean) => void] {
  const { shut } = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f) }, () => kept)
  const [asked, setAsked] = useState<boolean | null>(null)
  return [asked ?? (sample && !shut), (on) => { setAsked(on); if (!on) keep({ ...kept, shut: true }) }]
}

/** 列出能做的每一件事，一次試一件：說怎麼做，同時在圖上指出來。 */
export function GanttTry({ steps, phone, onClose }: { steps: SkillStep[]; phone: boolean; onClose: () => void }) {
  const { done } = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f) }, () => kept)
  const [at, setAt] = useState<Skill>(() => steps.find((s) => !kept.done.includes(s.key))?.key ?? steps[0]!.key), [all, setAll] = useState(!phone)
  const index = Math.max(0, steps.findIndex((s) => s.key === at)), step = steps[index]!, next = steps[index + 1], ok = done.includes(step.key), count = steps.filter((s) => done.includes(s.key)).length
  // 改了資料、換了比例，要指的地方可能重新畫過，所以每次都再找一次。
  useEffect(() => {
    const el = step.at ? document.querySelector(step.at) : null
    el?.setAttribute('data-try', '')
    return () => el?.removeAttribute('data-try')
  })
  // 說明展開後超出框框的，捲進來。
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!phone) body.current?.scrollIntoView({ block: 'nearest' }) }, [at, phone])
  const go = (key: Skill) => {
    setAt(key); if (phone) setAll(false)
    const where = steps.find((s) => s.key === key)?.at
    if (where) document.querySelector(where)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }
  const shown = step.act || step.look && !ok || ok || (!phone && next)
  const now = (
    <div className="try-now" ref={body} role="status">
      <p>{step.how}</p>
      {shown && <div>
        {step.act && <button type="button" onClick={step.act.run}>{step.act.text}</button>}
        {step.look && !ok && <button type="button" onClick={() => did(step.key)}>看到了</button>}
        {ok && <span className="try-ok">✓ 做到了</span>}
        {next && (!phone || ok) && <button type="button" className={ok ? undefined : 'link'} onClick={() => go(next.key)}>{ok ? '下一個' : '先跳過'}</button>}
      </div>}
    </div>
  )
  return (
    <section className="gantt-try" aria-label="甘特圖能做的事">
      <header>
        {phone ? <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `能做的 ${steps.length} 件事 ▴` : `${index + 1}/${steps.length}　${step.name} ▾`}</button> : <strong>能做的 {steps.length} 件事</strong>}
        <span className="hint">{(!phone || all) && `試過 ${count}`}</span>
        {phone && !all && next && !ok && <button type="button" className="link" onClick={() => go(next.key)}>先跳過</button>}
        <button type="button" className="icon" aria-label="關掉" title="關掉。要再看，按上面的「能做什麼」" onClick={onClose}>✕</button>
      </header>
      {phone && !all && now}
      {all && (['排時程', '看關係', '看狀況'] as const).map((group) => (
        <div key={group} role="group" aria-label={group}><span className="try-group">{group}</span>
          <ol>{steps.map((s, i) => s.group === group && (
            <li key={s.key} value={i + 1} data-done={done.includes(s.key) || undefined}>
              <button type="button" aria-label={`${s.name}${done.includes(s.key) ? '，試過了' : ''}`} aria-current={s.key === at ? 'step' : undefined} onClick={() => go(s.key)}><i aria-hidden>{done.includes(s.key) ? '✓' : i + 1}</i>{s.name}</button>
              {!phone && s.key === at && now}
            </li>
          ))}</ol>
        </div>
      ))}
    </section>
  )
}
