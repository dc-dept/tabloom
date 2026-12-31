import { Hint } from '../ui/ui.tsx'
import { enter } from '../ui/focus.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CellValue, Field, Row, Table } from '../../../shared/types.ts'
import { rowTitle } from '../ui/format.ts'
import { floorOf } from '../ui/phone.ts'
import { ValueInput } from '../row/ValueInput.tsx'
import { between, dayKey, dayName, onDay, parseDay, plusDays, rowDay } from './Calendar.tsx'

/** 時間軸上按一條，或剛拖出一條：就在旁邊改最常改的幾項。row 是 null 時是新增。 */
export function BarCard({ table, fields, by, end, row, preset, labels, at, part, more, onShift, onSave, onOpen, onClose }: {
  table: Table; fields: Field[]; /** 開始日與完成日。 */ by: Field; end?: Field; row: Row | null; preset: Record<string, CellValue>; labels?: Record<string, string | null>; at: { x: number; y: number }; /** 記屬於哪個大項的欄位。 */ part?: { name: string; first: { id: string; label: string | null }[] }; /** 拖出了好幾天，但表裡沒有結束日：按一下就加上。 */ more?: { until: string; name?: string; add: () => Promise<void> }; /** 大項的日期照小項算，要改就整組延後或提前。 */ onShift?: () => void
  /** 沒有存成時回傳原因，或 false（原因已經在別處說了）。 */ onSave: (values: Record<string, CellValue>) => Promise<boolean | string>; /** 打開完整的一筆；新增時帶著已經填好的內容。 */ onOpen: (values: Record<string, CellValue>) => void; onClose: () => void
}) {
  const [values, setValues] = useState<Record<string, CellValue>>(preset), [names, setNames] = useState<Record<string, string | null>>(labels ?? {})
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  /** 有還沒存的內容時按關閉，先問一聲。 */
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLFormElement>(null), [place, setPlace] = useState({ left: at.x, top: at.y })
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect()
    setPlace({ left: Math.max(8, Math.min(at.x + 10, innerWidth - width - 12)), top: Math.max(8, at.y + 24 + height > floorOf() ? Math.min(at.y - height - 24, floorOf() - height - 12) : at.y + 24) })
  }, [at])
  // 說出哪裡不對、多一欄時卡片會變高，往上移才按得到「儲存」。
  useEffect(() => {
    const see = new ResizeObserver(() => {
      const { height } = box.current!.getBoundingClientRect()
      setPlace((p) => (p.top + height <= floorOf() - 12 ? p : { ...p, top: Math.max(8, floorOf() - height - 12) }))
    })
    see.observe(box.current!)
    return () => see.disconnect()
  }, [])
  // 卡片還開著，又在圖上畫了另一段：日期換成最後畫的，其他打好的留著。
  const first = useRef(preset), [again, setAgain] = useState(0)
  useEffect(() => {
    if (row || preset === first.current) return
    first.current = preset
    setValues((now) => ({ ...now, ...preset })); setNames((now) => ({ ...now, ...labels })); setOwn(false); setError('')
    // 日期的格子自己記著打的字，要重新放一次才會換。
    setAgain((n) => n + 1)
  }, [preset])
  useEffect(() => { enter(box.current, 'input') }, [])
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !changed.current) onClose() }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])
  const edits = Object.fromEntries(Object.entries(values).filter(([k, v]) => !row || String(v ?? '') !== String(row.values[k] ?? '')))
  /** 改到一半時點到旁邊不能默默丟掉。 */
  const changed = useRef(false)
  /** 真的打過字；剛拖出一條、什麼都還沒填的可以直接關掉。 */
  const typed = useRef(false)
  typed.current = row ? Object.keys(edits).length > 0 : Object.entries(values).some(([k, v]) => String(v ?? '') !== String(preset[k] ?? ''))
  changed.current = row ? Object.keys(edits).length > 0 : true
  const close = () => (typed.current ? setAsking(true) : onClose())
  /** 正在填的日期是星期幾、要做幾天，不必自己翻月曆。 */
  const said = () => {
    const [from, to] = [by, end].map((f) => f && fields.includes(f) && rowDay(f, { ...row, values } as Row))
    if (!from || !/^\d{4}-/.test(from)) return ''
    if (!to || to === from || !/^\d{4}-/.test(to)) return dayName(from)
    const days = between(from, to) + 1
    if (days < 1 || days > 3700) return ''
    const work = Array.from({ length: days }, (_, i) => plusDays(parseDay(from), i).getDay() % 6).filter(Boolean).length
    return `${dayName(from)}到 ${dayName(dayKey(parseDay(to)))}，${days} 天${work < days ? `，平日 ${work} 天` : ''}`
  }
  const span = said()
  // 改開始日多半是整件往後或往前，完成日跟著走、天數不變；自己改過完成日的就不動。
  const [own, setOwn] = useState(false)
  const follows = end && fields.includes(end) && !end.readonly ? end : undefined
  const dayOf = (f: Field, v: Record<string, CellValue>) => { const d = rowDay(f, { ...row, values: v } as Row); return d && /^[12]\d{3}-\d\d-\d\d$/.test(d) ? d : null }
  const [was, until] = [dayOf(by, preset), follows && dayOf(follows, preset)]
  const change = (f: Field, v: CellValue) => setValues((now) => {
    const next = { ...now, [f.name]: v }
    if (f !== by || own || !follows || !was || !until || until < was) return next
    const start = dayOf(by, next)
    return start ? { ...next, [follows.name]: onDay(follows, dayKey(plusDays(parseDay(until), between(was, start))), preset[follows.name] ?? null) } : next
  })
  const start = dayOf(by, values), moved = !own && follows && was && until && start && until >= was ? between(was, start) : 0
  const label = table.fields.find((f) => f.name === table.labelField)
  const missing = !row && label && !label.primaryKey && !String(values[label.name] ?? '').trim()
  return (
    <form className="bar-card" ref={box} style={place} aria-label={row ? `改「${rowTitle(table, row)}」` : '新增一件事'} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}
      onSubmit={(e) => { e.preventDefault(); if (busy || missing) return; if (row && !changed.current) return onClose(); setBusy(true); setError(''); void onSave(edits).then((ok) => { setBusy(false); if (ok === true) onClose(); else if (ok) setError(ok) }) }}>
      <header><strong>{row ? '改這件事' : '新增一件事'}</strong><button type="button" className="icon" aria-label="關閉" onClick={close}>✕</button></header>
      {fields.map((f, i) => (
        <div className="bar-line" key={`${f.name} ${again}`}><label htmlFor={`bar-${f.name}`}>{f.name}</label>
          <ValueInput fresh={f.name === part?.name ? { name: '大項', first: part.first, not: row?.id ?? undefined } : undefined} onFinish={row && !missing ? () => box.current!.requestSubmit() : undefined} self={f.linkTable === table.name ? row?.id ?? undefined : undefined} id={`bar-${f.name}`} field={f} value={values[f.name] ?? null} label={names[f.name] ?? null} autoFocus={i === 0 && (!row || !table.fields.includes(f))} onChange={(v, l) => { if (f === follows) setOwn(true); change(f, v); if (l !== undefined) setNames((now) => ({ ...now, [f.name]: l })) }} /></div>
      ))}
      {span && <p className="hint bar-span">{span}</p>}
      {more && <Hint className="notice bar-more">{row ? `要做到 ${dayName(more.until)}嗎？這張表還沒有結束日。` : `你拖到 ${dayName(more.until)}，但這張表沒有結束日，只會記第一天。`}<button type="button" className={row ? 'primary' : undefined} disabled={busy} onClick={() => { setBusy(true); void more.add().finally(() => setBusy(false)) }}>{more.name ? `記到「${more.name}」` : '加上結束日，記到這天'}</button></Hint>}
      {moved !== 0 && row && <Hint>「{follows!.name}」跟著{moved > 0 ? '延後' : '提前'} {Math.abs(moved)} 天。<button type="button" className="link" onClick={() => { setOwn(true); setValues((now) => ({ ...now, [follows!.name]: preset[follows!.name] ?? null })) }}>「{follows!.name}」不要動</button></Hint>}
      {onShift && <Hint>日期跟著底下的小項。<button type="button" className="link" onClick={onShift}>整組延後或提前幾天</button></Hint>}
      {error && <p className="error" role="alert">{error}</p>}
      {asking ? <div className="actions" role="alert"><span>還沒儲存。</span><button type="button" onClick={onClose}>不要了</button><button type="button" onClick={() => setAsking(false)}>繼續填</button><button className="primary" disabled={busy || !!missing}>{row ? '儲存' : '新增'}</button></div>
      : <div className="actions"><button type="button" className="link" onClick={() => onOpen(values)}>{row ? '看完整內容' : '填更多內容'}</button><button className={row && more ? undefined : 'primary'} disabled={busy || !!missing}>{row ? '儲存' : '新增'}</button></div>}
    </form>
  )
}
