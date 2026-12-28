import { useState } from 'react'
import { canGroup, type ChangeResult, type Field, type ViewConfig } from '../../shared/types.ts'
import { FieldChoices, Filters } from './Filters.tsx'
import type { History } from './history.ts'
import type { Layout } from './layout.ts'
import { usePhone } from './phone.ts'
import { Popover } from './ui.tsx'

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
  /** 看板與日曆不能列印。 */
  onPrint: (() => void) | null
  /** 只能看的人不能設定大家共用的提醒。 */
  onRemind: (() => void) | null
  /** 只能看的人沒有東西可以復原。 */
  editable: boolean
  onStep: (step: () => Promise<ChangeResult | null>) => void
}

export function Toolbar({ fields, config, search, layout, onConfig, onSearch, history, onStep, onDownload, onPrint, onRemind, editable }: Props) {
  const [open, setOpen] = useState<'filter' | 'sort' | 'group' | 'hide' | null>(null)
  const phone = usePhone()
  const close = () => setOpen(null)
  // 自動編號對新手沒有意義，不列在選單裡；已經用到的除外。
  const listed = fields.filter((f) => !(f.primaryKey && f.readonly) || config.filters.some((x) => x.field === f.name) || config.sorts.some((x) => x.field === f.name))
  const groupable = listed.filter((f) => canGroup(f.kind))
  const { filters, sorts, hidden } = config
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (patch: Partial<ViewConfig>) => onConfig({ ...config, ...patch })
  const unsorted = listed.filter((f) => !sorts.some((s) => s.field === f.name))

  const button = (key: 'filter' | 'sort' | 'group' | 'hide', text: string, n: number) => (
    <button className="tool" data-guide={key} data-active={n > 0} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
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
            <Filters text="只看符合條件的資料。依哪個欄位？" fields={listed} value={config} onChange={({ match, filters }) => set({ match, filters })} />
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
      {onRemind && <div className="anchor"><button className="tool" data-guide="remind" onClick={onRemind}>提醒</button></div>}
      <div className="steps">
        {editable && <><button className="tool" data-guide="undo" disabled={!history.undo} title="Ctrl+Z" onClick={() => onStep(history.undo!)}>↶ 復原</button>
        <button className="tool" disabled={!history.redo} title="Ctrl+Shift+Z" onClick={() => onStep(history.redo!)}>↷ 重做</button></>}
        <button className="tool" data-guide="download" title="下載畫面上看到的內容，可以用 Excel 打開" onClick={onDownload}>⤓ 下載 Excel 檔</button>
        {onPrint && <button className="tool" data-guide="print" title="只印表格，不會印出選單與按鈕" onClick={onPrint}>列印</button>}
      </div>
      <input type="search" className="search" placeholder={phone ? '搜尋這張表，用空格隔開幾個詞' : '搜尋這張表'} title="用空格隔開幾個詞，可以找得更準" aria-label="搜尋這張表" value={search} onChange={(e) => onSearch(e.target.value)} />
    </div>
  )
}
