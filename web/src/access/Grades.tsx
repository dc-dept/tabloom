import { useEffect, useState } from 'react'
import type { GradeAsk, GradeAsks, Graded, Level } from '../../../shared/access/grades.ts'
import { Eye } from '../account/SeenAs.tsx'
import { useApi } from '../api.ts'
import { Hint } from '../ui/ui.tsx'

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
            <span className="grade-name"><strong className="ellipsis">{f.name}</strong><span className="hint">{f.why}{f.look && '，公開前請看一下內容'}</span></span>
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
