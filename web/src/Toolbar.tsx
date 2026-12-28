import { useState } from 'react'
import { canGroup, OPS, opNeedsValue, type ChangeResult, type Field, type Filter, type FilterOp, type ViewConfig } from '../../shared/types.ts'
import { KIND_ICON, opLabel } from './format.ts'
import type { History } from './history.ts'
import type { Layout } from './layout.ts'
import { Popover } from './ui.tsx'
import { ValueInput } from './ValueInput.tsx'

interface Props {
  fields: Field[]
  config: ViewConfig
  search: string
  /** 看板等版面可以改變依據的欄位。 */
  layout?: Layout
  onConfig: (config: ViewConfig) => void
  onSearch: (search: string) => void
  history: History
  onDownload: () => void
  /** 只能看的人不能設定大家共用的提醒。 */
  onRemind: (() => void) | null
  /** 只能看的人沒有東西可以復原。 */
  editable: boolean
  onStep: (step: () => Promise<ChangeResult | null>) => void
}

export function Toolbar({ fields, config, search, layout, onConfig, onSearch, history, onStep, onDownload, onRemind, editable }: Props) {
  const [open, setOpen] = useState<'filter' | 'sort' | 'group' | 'hide' | null>(null)
  const close = () => setOpen(null)
  // 自動編號對新手沒有意義，不列在選單裡；已經用到的除外。
  const listed = fields.filter((f) => !(f.primaryKey && f.readonly) || config.filters.some((x) => x.field === f.name) || config.sorts.some((x) => x.field === f.name))
  const groupable = listed.filter((f) => canGroup(f.kind))
  const { filters, sorts, hidden } = config
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (patch: Partial<ViewConfig>) => onConfig({ ...config, ...patch })
  const setFilter = (i: number, f: Filter) => set({ filters: filters.with(i, f) })
  const newFilter = (field: Field): Filter => ({ field: field.name, op: OPS[field.kind][0]! })
  const unsorted = listed.filter((f) => !sorts.some((s) => s.field === f.name))

  const button = (key: 'filter' | 'sort' | 'group' | 'hide', text: string, n: number) => (
    <button className="tool" data-active={n > 0} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
      {text}{n > 0 && <span className="count">{n}</span>}
    </button>
  )

  return (
    <div className="toolbar">
      {layout && (
        <select className="layout-by" aria-label={layout.by} title={layout.by} value={config.by ?? ''} onChange={(e) => set({ by: e.target.value })}>
          {!config.by && <option value="">{layout.by}</option>}
          {fields.filter((f) => layout.kinds.includes(f.kind)).map((f) => <option key={f.name} value={f.name}>依「{f.name}」</option>)}
        </select>
      )}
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
            {filters.length === 0 && <FieldChoices text="只看符合條件的資料。依哪個欄位？" fields={listed} onPick={(f) => set({ filters: [newFilter(f)] })} />}
            {filters.map((f, i) => {
              const field = byName(f.field)
              return (
                <div className="condition" key={i}>
                  <select aria-label="欄位" value={f.field} onChange={(e) => setFilter(i, newFilter(byName(e.target.value)))}>
                    {listed.map((x) => <option key={x.name}>{x.name}</option>)}
                  </select>
                  <select aria-label="條件" value={f.op} onChange={(e) => setFilter(i, changeOp(f, e.target.value as FilterOp))}>
                    {OPS[field.kind].map((op) => <option key={op} value={op}>{opLabel(op, field.kind)}</option>)}
                  </select>
                  {opNeedsValue(f.op) ? (
                    // 連結是用名稱篩選，所以輸入文字就好。
                    <ValueInput field={f.op === 'within' ? { ...field, kind: 'number' } : field.kind === 'link' || field.kind === 'longtext' ? { ...field, kind: 'text' } : field.kind === 'multi' ? { ...field, kind: 'select' } : field}
                      value={f.value ?? ''} onChange={(v) => setFilter(i, { ...f, value: v === null ? '' : String(v) })} />
                  ) : <span />}
                  <button className="icon" aria-label="移除條件" onClick={() => set({ filters: filters.toSpliced(i, 1) })}>✕</button>
                </div>
              )
            })}
            {filters.length > 0 && <button className="link" onClick={() => set({ filters: [...filters, newFilter(listed[0]!)] })}>＋ 再加一個條件</button>}
          </Popover>
        )}
      </div>
      <div className="anchor">
        {button('sort', '排序', sorts.length)}
        {open === 'sort' && (
          <Popover onClose={close}>
            {sorts.length === 0 && <FieldChoices text="目前依建立順序排列。改依哪個欄位？" fields={listed} onPick={(f) => set({ sorts: [{ field: f.name, desc: false }] })} />}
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
            {sorts.length > 0 && unsorted.length > 0 && <button className="link" onClick={() => set({ sorts: [...sorts, { field: unsorted[0]!.name, desc: false }] })}>＋ 再加一個排序</button>}
          </Popover>
        )}
      </div>
      {!layout && (
        <div className="anchor">
          {button('group', '分組', (config.group ? 1 : 0) + (config.subgroup ? 1 : 0))}
          {open === 'group' && (
            <Popover onClose={close}>
              {config.group ? (
                <>
                  <label>先依
                    <select aria-label="分組的欄位" value={config.group} onChange={(e) => set({ group: e.target.value, ...(e.target.value === config.subgroup && { subgroup: undefined }) })}>
                      {groupable.map((x) => <option key={x.name}>{x.name}</option>)}
                    </select>
                  </label>
                  <label>再依
                    <select aria-label="每一組裡再依哪個欄位分組" value={config.subgroup ?? ''} onChange={(e) => set({ subgroup: e.target.value || undefined })}>
                      <option value="">不再細分</option>
                      {groupable.filter((x) => x.name !== config.group).map((x) => <option key={x.name}>{x.name}</option>)}
                    </select>
                  </label>
                  <label className="toggle"><input type="checkbox" checked={!!config.folded} onChange={(e) => set({ folded: e.target.checked || undefined })} />只看每組的筆數與合計</label>
                  <button className="link" onClick={() => { set({ group: undefined, subgroup: undefined, folded: undefined }); close() }}>取消分組</button>
                </>
              ) : <FieldChoices text="把相同內容的資料排在一起，看每組幾筆、合計多少。依哪個欄位？" fields={groupable} onPick={(f) => set({ group: f.name })} />}
            </Popover>
          )}
        </div>
      )}
      <div className="anchor">
        {button('hide', '隱藏欄位', hidden.length)}
        {open === 'hide' && (
          <Popover onClose={close}>
            {listed.map((f) => (
              <label className="toggle" key={f.name}>
                <input type="checkbox" checked={!hidden.includes(f.name)}
                  onChange={(e) => set({ hidden: e.target.checked ? hidden.filter((h) => h !== f.name) : [...hidden, f.name] })} />
                {f.name}
              </label>
            ))}
          </Popover>
        )}
      </div>
      {onRemind && <div className="anchor"><button className="tool" onClick={onRemind}>提醒</button></div>}
      <div className="steps">
        {editable && <><button className="tool" disabled={!history.undo} title="Ctrl+Z" onClick={() => onStep(history.undo!)}>↶ 復原</button>
        <button className="tool" disabled={!history.redo} title="Ctrl+Shift+Z" onClick={() => onStep(history.redo!)}>↷ 重做</button></>}
        <button className="tool" title="下載畫面上看到的內容，可以用 Excel 打開" onClick={onDownload}>⤓ 下載 Excel 檔</button>
      </div>
      <input type="search" className="search" placeholder="搜尋這張表" aria-label="搜尋這張表" value={search} onChange={(e) => onSearch(e.target.value)} />
    </div>
  )
}

/** 天數和日期不能互用，換條件時重新開始。 */
const changeOp = (f: Filter, op: FilterOp): Filter =>
  op === 'within' ? { ...f, op, value: '7' } : f.op === 'within' ? { field: f.field, op } : { ...f, op }

function FieldChoices({ text, fields, onPick }: { text: string; fields: Field[]; onPick: (field: Field) => void }) {
  return (
    <>
      <p className="hint">{text}</p>
      <div className="field-choices">
        {fields.map((f) => (
          <button key={f.name} onClick={() => onPick(f)}><span className="kind" data-kind={f.kind} aria-hidden>{KIND_ICON[f.kind]}</span> {f.name}</button>
        ))}
      </div>
    </>
  )
}
