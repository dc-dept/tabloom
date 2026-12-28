import { useState } from 'react'
import { OPS, opNeedsValue, type Field, type Filter, type FilterOp, type ViewConfig } from '../../shared/types.ts'
import { opLabel } from './format.ts'
import { Popover } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

interface Props {
  fields: Field[]
  config: ViewConfig
  search: string
  onConfig: (config: ViewConfig) => void
  onSearch: (search: string) => void
}

export function Toolbar({ fields, config, search, onConfig, onSearch }: Props) {
  const [open, setOpen] = useState<'filter' | 'sort' | 'hide' | null>(null)
  const close = () => setOpen(null)
  const { filters, sorts, hidden } = config
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (patch: Partial<ViewConfig>) => onConfig({ ...config, ...patch })
  const setFilter = (i: number, f: Filter) => set({ filters: filters.with(i, f) })
  const newFilter = (field: Field): Filter => ({ field: field.name, op: OPS[field.kind][0]! })
  const unsorted = fields.filter((f) => !sorts.some((s) => s.field === f.name))

  const button = (key: 'filter' | 'sort' | 'hide', text: string, n: number) => (
    <button className="tool" data-active={n > 0} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
      {text}{n > 0 && <span className="count">{n}</span>}
    </button>
  )

  return (
    <div className="toolbar">
      <div className="anchor">
        {button('filter', '篩選', filters.length)}
        {open === 'filter' && (
          <Popover onClose={close} className="wide">
            {filters.length > 1 && (
              <label className="match">符合
                <select value={config.match} onChange={(e) => set({ match: e.target.value as 'all' | 'any' })}>
                  <option value="all">所有條件</option>
                  <option value="any">任一條件</option>
                </select>
              </label>
            )}
            {filters.length === 0 && <p className="hint">目前顯示所有資料。</p>}
            {filters.map((f, i) => {
              const field = byName(f.field)
              return (
                <div className="condition" key={i}>
                  <select aria-label="欄位" value={f.field} onChange={(e) => setFilter(i, newFilter(byName(e.target.value)))}>
                    {fields.map((x) => <option key={x.name}>{x.name}</option>)}
                  </select>
                  <select aria-label="條件" value={f.op} onChange={(e) => setFilter(i, { ...f, op: e.target.value as FilterOp })}>
                    {OPS[field.kind].map((op) => <option key={op} value={op}>{opLabel(op, field.kind)}</option>)}
                  </select>
                  {opNeedsValue(f.op) ? (
                    // 連結是用名稱篩選，所以輸入文字就好。
                    <ValueInput field={field.kind === 'link' || field.kind === 'longtext' ? { ...field, kind: 'text' } : field}
                      value={f.value ?? ''} onChange={(v) => setFilter(i, { ...f, value: v === null ? '' : String(v) })} />
                  ) : <span />}
                  <button className="icon" aria-label="移除條件" onClick={() => set({ filters: filters.toSpliced(i, 1) })}>✕</button>
                </div>
              )
            })}
            <button className="link" disabled={!fields.length} onClick={() => set({ filters: [...filters, newFilter(fields[0]!)] })}>＋ 新增條件</button>
          </Popover>
        )}
      </div>
      <div className="anchor">
        {button('sort', '排序', sorts.length)}
        {open === 'sort' && (
          <Popover onClose={close}>
            {sorts.length === 0 && <p className="hint">目前依建立順序排列。</p>}
            {sorts.map((s, i) => (
              <div className="condition sort" key={s.field}>
                <select aria-label="欄位" value={s.field} onChange={(e) => set({ sorts: sorts.with(i, { ...s, field: e.target.value }) })}>
                  {[byName(s.field), ...unsorted].map((x) => <option key={x.name}>{x.name}</option>)}
                </select>
                <select aria-label="方向" value={String(s.desc)} onChange={(e) => set({ sorts: sorts.with(i, { ...s, desc: e.target.value === 'true' }) })}>
                  <option value="false">由小到大</option>
                  <option value="true">由大到小</option>
                </select>
                <button className="icon" aria-label="移除排序" onClick={() => set({ sorts: sorts.toSpliced(i, 1) })}>✕</button>
              </div>
            ))}
            <button className="link" disabled={!unsorted.length} onClick={() => set({ sorts: [...sorts, { field: unsorted[0]!.name, desc: false }] })}>＋ 新增排序</button>
          </Popover>
        )}
      </div>
      <div className="anchor">
        {button('hide', '隱藏欄位', hidden.length)}
        {open === 'hide' && (
          <Popover onClose={close}>
            {fields.map((f) => (
              <label className="toggle" key={f.name}>
                <input type="checkbox" checked={!hidden.includes(f.name)}
                  onChange={(e) => set({ hidden: e.target.checked ? hidden.filter((h) => h !== f.name) : [...hidden, f.name] })} />
                {f.name}
              </label>
            ))}
          </Popover>
        )}
      </div>
      <input type="search" className="search" placeholder="搜尋這張表" aria-label="搜尋這張表" value={search} onChange={(e) => onSearch(e.target.value)} />
    </div>
  )
}
