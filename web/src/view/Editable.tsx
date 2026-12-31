import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Field, ViewKind } from '../../../shared/types.ts'
import { extrasOf, type Extra } from './fits.ts'
import { fieldIcon, whyFixed } from '../ui/format.ts'
import { closeGains, gainsClosed } from './gains.ts'
import type { LayoutProps } from './layout.ts'
import { usePhone } from '../ui/phone.ts'
import { LockIcon, Popover } from '../ui/ui.tsx'

/** 平常收著，資料先看得到；展開過的人，之後每張圖都展開。 */
const OPENED = 'tabloom:editable-open'
const MOST = 5

/** 名稱已經有人用時接著編號。 */
export const freeName = (name: string, fields: Field[]) => { let own = name; for (let n = 2; fields.some((f) => f.name === own); n++) own = `${name} ${n}`; return own }

const Names = ({ fields, tip, locked }: { fields: Field[]; tip: (f: Field) => string; locked?: boolean }) => <>
  {fields.slice(0, MOST).map((f) => <span key={f.name} className="need" data-locked={locked || undefined} title={tip(f)}><span className="kind" data-kind={f.kind} aria-hidden>{locked ? <LockIcon /> : fieldIcon(f)}</span>{f.name}</span>)}
  {fields.length > MOST && <span className="hint" title={fields.slice(MOST).map((f) => f.name).join('、')}>還有 {fields.length - MOST} 欄</span>}
</>

/** 圖的上方：哪些欄位拖著就能改、哪些要點開、哪些只能看，以及這種畫面還少了哪個常用的欄位。 */
export function Editable({ kind, drag = [], how = '拖著改', first = '按住，再', open, opens = '點開改', sums, now, onExtra, beside, ...props }: Pick<LayoutProps, 'table' | 'query' | 'paper' | 'onNewField' | 'onShare'> & {
  kind: ViewKind
  /** 在圖上拖就能改的。 */ drag?: (Field | undefined)[]; how?: string; /** 手機上拖之前要先做什麼。 */ first?: string
  /** 點開才改的。 */ open: (Field | undefined)[]; opens?: string
  /** 排在同一行前面的工具，手機上少佔一行。 */ beside?: ReactNode
  /** 圖自己加出來的數字叫什麼。 */ sums?: string
  /** 這個畫面現在用的欄位。 */ now: { by?: string; end?: string; color?: string }
  /** 這個畫面自己會加的，例如時間軸的結束日。 */ onExtra?: (extra: Extra) => (() => Promise<unknown>) | undefined
}) {
  const { table, query } = props
  const phone = usePhone()
  const key = `圖/${table.name}/${kind}`
  const [away, setAway] = useState(() => gainsClosed(key))
  /** 手機上放不下，展開只算這一次。 */
  const [on, setOn] = useState(() => { try { return !phone && localStorage.getItem(OPENED) !== null } catch { return false } })
  const [busy, setBusy] = useState(false)
  // 電腦上放在最下面那一排，按了往上展開，圖的上方只留工具。沒有那一排的畫面（例如整頁的圖）留在原地。
  const [slot, setSlot] = useState<Element | null>(null)
  useLayoutEffect(() => { const at = phone ? null : document.querySelector('.status > .about'); setSlot(at); if (at) setOn(false) }, [phone])
  if (props.paper) return null
  const can = table.can.update && !!table.primaryKey
  const only = (list: (Field | undefined)[]) => [...new Set(list.flatMap((f) => (f && !f.primaryKey ? [f] : [])))]
  const pulled = only(drag).filter((f) => can && !f.readonly), all = only([...drag, ...open])
  const opened = all.filter((f) => can && !f.readonly && !pulled.includes(f)), fixed = all.filter((f) => !can || f.readonly)
  const toggle = () => {
    setOn(!on)
    if (phone || slot) return
    try { if (on) localStorage.removeItem(OPENED); else localStorage.setItem(OPENED, '1') } catch { /* 存不了就只收這一次。 */ }
  }
  // 表裡已經有的誰都能選；要加新欄位的，能改欄位的人才看得到。
  const extras = away || !can ? [] : extrasOf(kind, table, now).filter((x) => x.field || props.onNewField)
  const add = async (x: Extra) => {
    setBusy(true)
    try {
      const own = onExtra?.(x)
      if (own) return void await own()
      const name = x.field?.name ?? await props.onNewField!({ name: freeName(x.name, table.fields), kind: x.kind, ...(x.options && { options: x.options }) })
      if (!name) return
      await props.onShare?.(x.slot === 'by' ? { by: name } : x.slot ? { timeline: { ...query.config.timeline, [x.slot]: name } } : {}, x.field ? undefined : `已加上「${name}」，點開一筆就能填`)
    } finally { setBusy(false) }
  }
  const button = <>
      {!can ? <span className="editable-set" data-how="fixed"><b><LockIcon />你只能看</b></span> : <button className="link" aria-expanded={on} title={on ? '收起' : '列出拖著改、點開改和只能看的欄位'} onClick={toggle}>哪些能改{!on && extras.length > 0 && `，還能加 ${extras.length} 欄`} {on || slot ? '▾' : '▸'}</button>}
  </>
  const sets = <>
      {can && on && <>
        {pulled.length > 0 && <span className="editable-set" data-how="drag"><b><i className="grip-mark" aria-hidden />{phone && first}{how}</b><Names fields={pulled} tip={(f) => `「${f.name}」${phone ? first : ''}${how}`} /></span>}
        {opened.length > 0 && <span className="editable-set" data-how="open"><b>{opens}</b><Names fields={opened} tip={(f) => `「${f.name}」${opens}`} /></span>}
        {(fixed.length > 0 || sums) && <span className="editable-set" data-how="fixed"><b>只能看</b><Names fields={fixed} tip={whyFixed} locked />
          {sums && <span className="need" data-locked title="自動加總；改底下的資料，數字就跟著變"><span className="kind" aria-hidden><LockIcon /></span>{sums}</span>}</span>}
      </>}
      {extras.length > 0 && on && (
        <span className="editable-set" data-how="more" role="group" aria-label="建議加上">
          <b>建議加上</b>
          {extras.map((x) => <button key={x.name} className="need" data-missing disabled={busy} onClick={() => void add(x)} title={x.field ? `用表裡的「${x.field.name}」，${x.why}` : `新增「${x.name}」欄位，${x.why}`} aria-label={x.field ? `用「${x.field.name}」，${x.why}` : `加上${x.name}，${x.why}`}>
            <span className="kind" data-kind={x.field?.kind ?? x.kind} aria-hidden>{fieldIcon(x.field ?? x as unknown as Field)}</span>{x.field ? `用「${x.field.name}」` : `＋ ${x.name}`}<span className="hint">{x.why}</span></button>)}
          <button className="icon" aria-label="不再顯示這些建議" title="不再顯示這些建議" onClick={() => { closeGains(key); setAway(true) }}>✕</button>
        </span>
      )}
  </>
  if (slot) return <>
    {beside && <div className="editable screen-only">{beside}</div>}
    {createPortal(<div className="editable anchor screen-only" role="group" aria-label="哪些能改">{button}{on && <Popover className="up can-edit" onClose={toggle}>{sets}</Popover>}</div>, slot)}
  </>
  return <div className="editable screen-only" role="group" aria-label="哪些能改">{beside}{button}{sets}</div>
}
