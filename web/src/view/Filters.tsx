import { createContext, useContext, useState } from 'react'
import { comparable, isComplete, OPS, opNeedsValue, ANNUALS, PERIODS, halvesOf, quartersOf, type Field, type Filter, type FilterOp, type Condition } from '../../../shared/types.ts'
import { clock } from '../api.ts'
import { fieldIcon, opLabel } from '../ui/format.ts'
import { PEOPLE } from '../care/HandOver.tsx'
import { DONE, YEARLY } from '../ui/names.ts'
import { LAST, ValueInput } from '../row/ValueInput.tsx'

/** 還剩多少的多半要找太少的，差幾天的要找太久的，「完成」多半要找還沒完成的。 */
export const newFilter = (field: Field): Filter => ({ field: field.name, op: field.kind === 'number' && (field.formula?.running || /^(還?剩|餘)|[剩餘](下|餘|額|多少)?$|結餘/.test(field.name)) ? 'lt' : field.formula?.steps.at(-1)?.op === 'to' ? 'gt' : field.kind === 'checkbox' && DONE.test(field.name) ? 'isFalse' : OPS[field.kind][0]! })

/** 天數和日期不能互用，換條件時重新開始。 */
/** 同一個日期或數字已經有開頭了，再加一個多半是要填結尾。 */
const nextFilter = (filters: Filter[], f: Field): Filter => (filters.some((x) => x.field === f.name && ['gt', 'gte'].includes(x.op)) ? { field: f.name, op: 'lte' } : newFilter(f))

/** 比的是一段時間，例如這個月。 */
const spans = (op: FilterOp) => op === 'during' || op === 'notDuring'
const changeOp = (f: Filter, op: FilterOp): Filter =>
  f.than !== undefined && !['is', 'isNot', 'gt', 'gte', 'lt', 'lte'].includes(op) ? { field: f.field, op }
    : op === 'within' ? { ...f, op, value: '7' } : spans(op) ? { ...f, op, value: spans(f.op) ? f.value : '這個月' } : f.op === 'within' || spans(f.op) || f.op === 'oneOf' ? { field: f.field, op } : { ...f, op }

/** 替共用金鑰設定範圍；它不是任何人，所以不能選「是這位同事」。 */
export const A_KEY = '金鑰'
/** 一整個群組：「是他本人」對每個人各算各的。名稱由 asMember 決定。 */
export const isTeam = (who: string) => who.startsWith('群組「')

/** 一組條件。who 有值時是替別人設定範圍：「是我自己」指的是他，也不能用每天會變的條件。 */
export function Filters({ text, fields, value: { match, filters }, who, plain, onDone, onChange }: {
  /** 只和固定的內容比，不和別的欄位比。 */ plain?: boolean
  onDone?: () => void; text: string; fields: Field[]; value: Condition; who?: string; onChange: (value: Condition) => void
}) {
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const [more, setMore] = useState(false)
  const set = (filters: Filter[]) => onChange({ match, filters })
  if (!filters.length) return <FieldChoices text={text} fields={fields} onPick={(f) => set([newFilter(f)])} />
  const last = filters.at(-1)!
  // 填了從哪天起，接著多半要填到哪天。
  const from = isComplete(last) && !last.than && ['gt', 'gte'].includes(last.op) && ['date', 'datetime'].includes(byName(last.field).kind)
  const ended = byName(last.field).kind === 'select' ? byName(last.field).options!.find((o) => DONE.test(o)) : undefined
  // 挑了誰，接著多半只要某一天以後的，例如換班。
  const days = fields.filter((f) => f.kind === 'date'), since = !who && days.length === 1 && isComplete(last) && ['select', 'person', 'link'].includes(byName(last.field).kind) && !filters.some((f) => f.field === days[0]!.name) ? days[0] : undefined
  const onHand = useContext(HandTo), whom = who ? undefined : filters.find((f) => f.op === 'is' && isComplete(f) && !f.than && PEOPLE.test(f.field) && ['select', 'link'].includes(byName(f.field).kind))
  const blank = !isComplete(last) && OPS[byName(last.field).kind].includes('empty')
  const period = (p: string) => <button type="button" key={p} onClick={() => set(filters.with(-1, { field: last.field, op: 'during', value: p }))}>{p}</button>
  return (
    <>
      {filters.length > 1 && (
        <label className="match">符合
          <select value={match} onChange={(e) => onChange({ match: e.target.value as Condition['match'], filters })}>
            <option value="all">所有條件</option>
            <option value="any">任一條件</option>
          </select>
        </label>
      )}
      {filters.map((f, i) => {
        return (
          <div className="condition" key={i}>
            <ConditionInputs fields={fields} value={f} who={who} plain={plain} onDone={onDone} onChange={(next) => set(filters.with(i, next))} />
            <button type="button" className="icon" aria-label="移除條件" onClick={() => set(filters.toSpliced(i, 1))}>✕</button>
          </div>
        )
      })}
      {blank && !who && OPS[byName(last.field).kind].includes('during') && (
        <div className="ideas" role="group" aria-label="常用的時間">
          {LAST.test(last.field) && <button type="button" onClick={() => set(filters.with(-1, { field: last.field, op: 'notDuring', value: '這個月' }))}>這個月還沒有的</button>}
          {/* 手機上一次只看得到前面幾個，最常用的排在前面。 */}
          <button type="button" onClick={() => set(filters.with(-1, { field: last.field, op: 'past' }))}>已經過了</button>
          {['這個月', '上個月'].map(period)}
          {YEARLY.test(last.field) && ANNUALS.slice(0, 2).map((p) => <button type="button" key={p} onClick={() => set(filters.with(-1, { field: last.field, op: 'during', value: p }))}>{p.slice(0, 3)}{/生/.test(last.field) ? '生日' : '滿週年'}的</button>)}
          {filters.length === 1 && <button type="button" onClick={() => onChange({ match: 'any', filters: [{ field: last.field, op: 'past' }, { field: last.field, op: 'empty' }] })}>過了或沒填</button>}
          <button type="button" onClick={() => set(filters.with(-1, { field: last.field, op: 'empty' }))}>還沒填的</button>
          {['這個星期', '上個星期', '下個月', '今年', ...halvesOf(clock().today).slice(0, 2), '去年', '明年'].map(period)}
        </div>
      )}
      {blank && ended && <button type="button" className="link" onClick={() => set(filters.with(-1, { field: last.field, op: 'isNot', value: ended }))}>只看還沒「{ended}」的</button>}
      {blank && (who || !OPS[byName(last.field).kind].includes('during')) && <button type="button" className="link" onClick={() => set(filters.with(-1, { field: last.field, op: 'empty' }))}>只看沒填「{last.field}」的</button>}
      {blank && !OPS[byName(last.field).kind].includes('during') && OPS[byName(last.field).kind].includes('notEmpty') && <button type="button" className="link" onClick={() => set(filters.with(-1, { field: last.field, op: 'notEmpty' }))}>只看有填的</button>}
      {onHand && whom && <button type="button" className="link" onClick={() => onHand(whom.field, whom.value!, filters.find((f) => f.op === 'gte' && byName(f.field).kind === 'date')?.value)}>把「{whom.value}」換成別人…</button>}
      {since && <button type="button" className="link" onClick={() => set([...filters, { field: since.name, op: 'gte' }])}>＋ 從哪一天起</button>}
      {from && <button type="button" className="link" onClick={() => set([...filters, { field: last.field, op: 'lte' }])}>＋ 到哪一天為止</button>}
      <button type="button" className="link" onClick={() => setMore(!more)}>＋ 再加一個條件</button>
      {more && <FieldChoices text="再看哪個欄位？" fields={fields} onPick={(f) => { setMore(false); set([...filters, nextFilter(filters, f)]) }} />}
    </>
  )
}

/** 篩了某個人，接著多半是要把他的換給別人；since 是同時篩的開始日期。 */
export const HandTo = createContext<((field: string, name: string, since?: string) => void) | null>(null)
/** 貼了一整份名單來篩選的人，多半想知道的是誰不在；打開核對的畫面。 */
export const CheckAgainst = createContext<((text: string) => void) | null>(null)

/** 不是常用的時間，改成自己填開始與結束。 */
const OWN = 'own'

/** 一個條件：哪個欄位、怎麼比、比什麼。 */
export function ConditionInputs({ fields, value: f, who, only, plain, onDone, onChange: setFilter }: { fields: Field[]; value: Filter; who?: string; plain?: boolean | undefined; /** 只看這一欄，不換成別的。 */ only?: boolean; /** 勾好選項、按了「完成」以後。 */ onDone?: () => void; onChange: (value: Filter) => void }) {
  const byName = (name: string) => fields.find((x) => x.name === name)!
  const field = byName(f.field)
  // 每個人看得到哪些資料的條件只能比固定的內容。
  const others = who || plain ? [] : comparable(fields, f)
  // 選項可以直接勾好幾個，一個是「是」，好幾個是「是其中一個」；選項名稱裡有頓號的分不開，照原本的。
  const tick = field.kind === 'select' && ['is', 'oneOf'].includes(f.op) && !field.options!.some((o) => o.includes('、'))
  const ticked = tick ? (f.op === 'oneOf' ? (f.value ?? '').split('、').map((v) => v.trim()).filter(Boolean) : f.value ? [f.value] : []) : []
  const check = useContext(CheckAgainst), many = f.op === 'oneOf' && !who && !tick ? (f.value ?? '').split('、').filter((v) => v.trim()) : []
  return (
    <>
      {!only && <select aria-label="欄位" title={f.field} value={f.field} onChange={(e) => setFilter(newFilter(byName(e.target.value)))}>
        {fields.map((x) => <option key={x.name}>{x.name}</option>)}
      </select>}
      <select aria-label="條件" data-alone={!opNeedsValue(f.op) || undefined} data-long={opLabel(tick ? 'is' : f.op, field.kind).length > 6 || undefined} value={tick ? 'is' : f.op} onChange={(e) => setFilter(changeOp(f, e.target.value as FilterOp))}>
        {[...OPS[field.kind], ...(OPS[field.kind].includes(f.op) ? [] : [f.op])].filter((op) => (op !== 'oneOf' || !tick) && (!who || !['within', 'past', 'during', 'notDuring', ...(who === A_KEY ? ['isMe'] : [])].includes(op))).map((op) => <option key={op} value={op}>{who && op === 'isMe' ? (isTeam(who) ? '是他們每個人自己' : '是這位同事') : opLabel(op, field.kind)}</option>)}
      </select>
      {spans(f.op) ? (
        <select aria-label="哪段時間" value={f.value} onChange={(e) => setFilter(e.target.value === OWN ? { field: f.field, op: 'gte' } : { ...f, value: e.target.value })}>
          {PERIODS.map((p) => <option key={p}>{p}</option>)}
          {f.op === 'during' && <option value={OWN}>自己選從哪天到哪天…</option>}
          <optgroup label="不管哪一年（生日、週年）">{ANNUALS.map((p) => <option key={p}>{p}</option>)}</optgroup>
          <optgroup label="固定的半年或某一季">{[...new Set([...halvesOf(clock().today), ...quartersOf(clock().today), ...(f.value && !PERIODS.includes(f.value) && !ANNUALS.includes(f.value) ? [f.value] : [])])].map((p) => <option key={p}>{p}</option>)}</optgroup>
        </select>
      ) : f.than !== undefined ? (
        <div className="against">
          <select autoFocus aria-label="和哪一欄比" value={f.than.field} onChange={(e) => setFilter({ ...f, than: { field: e.target.value } })}>{others.map((x) => <option key={x.name} value={x.name}>「{x.name}」那一欄</option>)}</select>
          <button type="button" className="link" onClick={() => setFilter({ field: f.field, op: f.op })}>改成自己填</button>
        </div>
      ) : opNeedsValue(f.op) ? (
        <div className="against" onPasteCapture={!OPS[field.kind].includes('oneOf') || !['oneOf', 'is', 'contains'].includes(f.op) ? undefined : (e) => {
          // 從 Excel 貼上一整欄時，每一行是一個；直接貼進輸入框會黏成一串，什麼都找不到。
          const lines = e.clipboardData.getData('text').split(/[\r\n\t]+/).map((l) => l.trim()).filter(Boolean)
          if (lines.length < 2) return
          e.preventDefault()
          setFilter({ field: f.field, op: 'oneOf', value: [...new Set([...(f.op === 'oneOf' ? f.value ?? '' : '').split('、').map((v) => v.trim()).filter(Boolean), ...lines])].join('、') })
        }}>
          {tick ? <ValueInput autoFocus={!f.value} field={{ ...field, kind: 'multi', fixedOptions: true }} value={ticked.join('\n')} onDone={onDone}
            onChange={(v) => { const next = v === null ? [] : String(v).split('\n').filter(Boolean); setFilter(next.length > 1 ? { field: f.field, op: 'oneOf', value: next.join('、') } : { field: f.field, op: 'is', ...(next[0] && { value: next[0] }) }) }} />
            : /* 連結是用名稱篩選，所以輸入文字就好。 */ <ValueInput // 剛挑好欄位，接著就是填內容，游標直接放過去。
            autoFocus={!f.value} field={f.op === 'within' ? { ...field, kind: 'number' } : f.op === 'oneOf' || ['link', 'links', 'longtext', 'file'].includes(field.kind) ? { ...field, kind: 'text' } : field.kind === 'multi' ? { ...field, kind: 'select' } : field}
            value={f.value ?? ''} onChange={(v) => setFilter({ ...f, value: v === null ? '' : String(v) })} />}
          {check && many.length >= 5 && <button type="button" className="link" onClick={() => check(many.join('\n'))}>看這 {many.length} 個裡面誰沒找到</button>}
          {!f.value && others.length > 0 && <button type="button" className="link" onClick={() => setFilter({ field: f.field, op: f.op, than: { field: others[0]!.name } })}>和另一欄比</button>}
        </div>
      ) : null}
    </>
  )
}

export function FieldChoices({ text, fields, onPick, onNew }: { text: string; fields: Field[]; onPick: (field: Field) => void; onNew?: (() => void) | undefined }) {
  return (
    <>
      <p className="hint">{text}</p>
      <div className="field-choices">
        {fields.map((f) => (
          <button type="button" key={f.name} onClick={() => onPick(f)}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span> {f.name}</button>
        ))}
        {onNew && <button type="button" onClick={onNew}>＋ 新增一欄做記號</button>}
      </div>
    </>
  )
}
