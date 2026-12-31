import { Hint } from '../ui/ui.tsx'
import { useState } from 'react'
import type { Field, SplitKeep, SplitPreview } from '../../../shared/types.ts'
import { groupText } from '../ui/format.ts'

type Clash = SplitPreview['conflicts'][number]
export type Kept = ReadonlyMap<string, { value: string; own?: boolean }>
export const clashKey = (c: Pick<Clash, 'key' | 'field'>) => JSON.stringify([c.key, c.field])
/** 沒有挑過的，留最常出現的。 */
export const keepList = (clashes: Clash[], kept: Kept): SplitKeep[] => clashes.flatMap((c) => { const k = kept.get(clashKey(c)); return k ? [{ key: c.key, field: c.field, value: k.value }] : [] })

/** 先列幾個，其他的按了才看。 */
const FEW = 6

/** 同一個東西抄了好幾次、內容不一樣時，逐一挑要留下哪一個。 */
export function Clashes({ by, fields, clashes, total, kept, onKeep }: { by: string; fields: Field[]; clashes: Clash[]; /** 全部有幾處，可能比列出來的多。 */ total: number; kept: Kept; onKeep: (next: Kept) => void }) {
  const [all, setAll] = useState(false)
  const latest = clashes.some((c) => c.choices.some((x) => x.last))
  const chosen = (c: Clash) => kept.get(clashKey(c)) ?? { value: c.choices[0]!.value }
  const put = (c: Clash, value: string, own?: boolean) => onKeep(new Map(kept).set(clashKey(c), { value, own }))
  const every = (pick: (c: Clash) => string) => onKeep(new Map(clashes.map((c) => [clashKey(c), { value: pick(c) }])))
  const groups = [...new Set(clashes.map((c) => c.key))].map((key) => clashes.filter((c) => c.key === key))
  const shown = all ? groups : groups.slice(0, FEW)
  return (
    <section className="keep-list" aria-label="內容不一樣的">
      <p><strong>有 {total.toLocaleString()} 處內容不一樣，挑一個留下來</strong><br />同一個「{by}」以後只記一份。已經先選好最常出現的，不對的再改。</p>
      {latest && clashes.length > 2 && <p className="keep-all">全部一起選：<button type="button" className="link" onClick={() => onKeep(new Map())}>最常出現的</button><button type="button" className="link" onClick={() => every((c) => (c.choices.find((x) => x.last) ?? c.choices[0]!).value)}>最近新增的那一筆寫的</button></p>}
      <ul>{shown.map((group) => (
        <li key={group[0]!.key}><strong>{group[0]!.by}</strong>
          {group.map((c) => {
            const f = fields.find((x) => x.name === c.field)!
            const typed = f.kind === 'text' || f.kind === 'longtext'
            const now = chosen(c)
            const both = c.choices.map((x) => x.value).join('、')
            const name = clashKey(c)
            const pick = (value: string) => ({ type: 'radio' as const, name, checked: !now.own && now.value === value, onChange: () => put(c, value) })
            return (
              <fieldset key={c.field}><legend>{c.field}</legend>
                {c.choices.map((x) => <label key={x.value} className="toggle"><input {...pick(x.value)} /><span>{groupText(f, x.value, null)} <span className="hint">{x.count.toLocaleString()} 筆</span>{x.last && <strong className="tag">最近新增</strong>}</span></label>)}
                {typed && c.choices.length <= 3 && both.length <= 200 && <label className="toggle"><input {...pick(both)} /><span>都留著 <span className="hint">{both}</span></span></label>}
                {typed && <label className="toggle"><input type="radio" name={name} checked={!!now.own} onChange={() => put(c, '', true)} /><span>都不對，自己打</span></label>}
                {typed && now.own && <input autoFocus aria-label={`「${c.by}」的${c.field}`} value={now.value} onChange={(e) => put(c, e.target.value, true)} />}
              </fieldset>
            )
          })}</li>
      ))}</ul>
      {!all && groups.length > FEW && <button type="button" onClick={() => setAll(true)}>還有 {(groups.length - FEW).toLocaleString()} 個「{by}」要挑，全部列出來</button>}
      {total > clashes.length && <Hint>這裡只列前 {clashes.length} 處，其他的留最常出現的，拆開後再到新的表改。</Hint>}
    </section>
  )
}
