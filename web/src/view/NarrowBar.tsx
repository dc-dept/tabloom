import { Hint } from '../ui/ui.tsx'
import { useEffect, useState } from 'react'
import { ANNUALS, opNeedsValue, type Filter, type Narrowing, type Table, type ViewConfig } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { fieldText, opLabel, personName, pickedCount, sortLabel } from '../ui/format.ts'

/** 一眼看得完的筆數，不必再縮小。 */
const FEW = 20
/** 沒有搜尋也沒有篩選時，超過一頁才提議。 */
const PAGE = 100
const CHOICES = 6

/** 結果還很多時，列出挑哪個條件最快變少；也寫出現在只看哪些，按一下就拿掉。 */
export function NarrowBar({ table, config: { match, filters, sorts }, search, total, named, idle, version, onEdit, onChange }: {
  /** 打開篩選來改。 */ onEdit: () => void
  table: Table; config: ViewConfig; search: string; total: number; /** 正在看存好的檢視，沒有另外調整。 */ named: boolean
  /** 沒有別的建議占著這個位置。 */ idle: boolean; version: number; onChange: (filters: Filter[]) => void
}) {
  const api = useApi()
  const narrowed = !!search.trim() || (filters.length > 0 && !named)
  const wanted = narrowed ? total > FEW : idle && total > PAGE
  const [options, setOptions] = useState<Narrowing[]>([])
  const [open, setOpen] = useState('')
  const key = JSON.stringify({ match, filters, search })
  useEffect(() => {
    if (!wanted) { setOptions([]); return }
    const abort = new AbortController()
    // 只是建議，讀不到就不顯示。
    api.narrow(table.name, JSON.parse(key), abort.signal).then(setOptions, () => { if (!abort.signal.aborted) setOptions([]) })
    return () => abort.abort()
  }, [api, table, key, wanted, version])

  const chips = named ? [] : pairs(filters)
  if (!chips.length && !options.length) return null
  return (
    <section className="narrow" aria-label="縮小範圍">
      {chips.length > 0 && (
        <p><span className="hint">{match === 'any' && filters.length > 1 ? '符合任何一項：' : '現在只看'}</span>
          {chips.map(({ text, at, fixed }) => (
            /* 剛改的那幾筆沒有條件可以改，整個都是拿掉。 */
            fixed ? <button key={text} className="picked" title="拿掉這個條件" onClick={() => onChange(filters.filter((_, i) => !at.includes(i)))}>{text} <span aria-hidden>✕</span></button> : <span key={text} className="picked"><button title="改這個條件" onClick={onEdit}>{text}</button><button title="拿掉這個條件" aria-label="拿掉這個條件" onClick={() => onChange(filters.filter((_, i) => !at.includes(i)))}>✕</button></span>
          ))}
          {sorts[0] && <span className="hint">{sorts.map((s) => { const f = table.fields.find((x) => x.name === s.field); return f && (filters.some((x) => x.field === f.name && x.op === 'during' && ANNUALS.includes(x.value!)) ? `依「${f.name}」是幾月幾號排` : `依「${f.name}」${sortLabel(f.kind, s.desc)}排`) }).filter(Boolean).join('，再')}</span>}</p>
      )}
      {options.length > 0 && <Hint>{narrowed && `還有 ${total.toLocaleString()} 筆。`}知道下面哪一項，按一下就少很多：</Hint>}
      {options.map(({ field, kinds, choices }) => {
        const all = open === field
        const f = table.fields.find((x) => x.name === field)!
        return (
          <p key={field} title={fieldText(f)}><b>{field}</b>
            {(all ? choices : choices.slice(0, CHOICES)).map((c) => (
              <button key={c.text} data-use="narrow" onClick={() => { setOpen(''); onChange([...filters, ...c.filters]) }}>{f.kind === 'person' ? personName(f, c.text) : f.kind === 'date' ? c.text.length === 4 ? `${c.text} 年` : c.text.replace('-', '/') : c.text} <span className="hint">{c.count.toLocaleString()}</span></button>
            ))}
            {kinds > CHOICES && <button className="link" onClick={() => setOpen(all ? '' : field)}>{all ? '收起' : `其他 ${kinds - CHOICES} 種`}</button>}
          </p>
        )
      })}
    </section>
  )

  /** 每個條件寫成一句；同一個日期的開始與結束合成一個。 */
  function pairs(list: Filter[]): { text: string; at: number[]; fixed?: true }[] {
    const done = new Set<number>()
    return list.flatMap((f, i) => {
      const field = table.fields.find((x) => x.name === f.field)
      if (done.has(i) || !field || (opNeedsValue(f.op) && !f.value)) return []
      const picked = pickedCount(f, table.fields)
      if (picked) return [{ text: `剛改的 ${picked.toLocaleString()} 筆`, at: [i], fixed: true }]
      const j = f.op === 'gte' ? list.findIndex((x, k) => k > i && x.field === f.field && x.op === 'lte') : -1
      if (j >= 0) {
        done.add(j)
        const [from, to] = [f.value!, list[j]!.value!]
        const whole = field.kind === 'date' && from.slice(0, 4) === to.slice(0, 4) && (from.endsWith('-01-01') && to.endsWith('-12-31') ? `${from.slice(0, 4)} 年` : from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && Number(to.slice(8)) >= 28 ? from.slice(0, 7).replace('-', '/') : '')
        return [{ text: `${f.field}：${whole || `${from} 到 ${to}`}`, at: [i, j] }]
      }
      const value = field.kind === 'person' && f.value ? personName(field, f.value) : f.value
      if (f.op === 'during' && ANNUALS.includes(f.value!)) return [{ text: `${f.field}在${f.value!.replace('（每年）', '')}（不管哪一年）`, at: [i] }]
      if (f.op === 'oneOf' && field.kind === 'select') return [{ text: `${f.field}：${f.value!.split('、').join(' 或 ')}`, at: [i] }]
      return [{ text: f.op === 'is' ? `${f.field}：${value}` : `${f.field}${field.kind === 'checkbox' ? '：' : ' '}${f.op === 'isTrue' ? '是' : f.op === 'isFalse' ? '否' : opLabel(f.op, field.kind)}${opNeedsValue(f.op) ? ` ${value}` : ''}`, at: [i] }]
    })
  }
}
