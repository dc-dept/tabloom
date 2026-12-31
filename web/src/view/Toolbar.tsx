import { useEffect, useState, type ReactNode } from 'react'
import { canGroup, type Arrangement, type Field, type ViewConfig } from '../../../shared/types.ts'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { yearsOf } from '../../../shared/table/spread.ts'
import { FieldChoices, Filters } from './Filters.tsx'
import { sortLabel } from '../ui/format.ts'
import type { History, Stepped } from '../row/history.ts'
import type { Layout } from './layout.ts'
import { usePhone } from '../ui/phone.ts'
import { BarIcon, MenuItem, Popover, Hint } from '../ui/ui.tsx'
import { Eye } from '../account/SeenAs.tsx'
import { useWhoSees } from '../access/WhoSees.tsx'

export type Tool = 'filter' | 'sort' | 'group' | 'hide'

interface Props {
  open: Tool | null
  onOpen: (tool: Tool | null) => void
  fields: Field[]
  config: ViewConfig
  search: string
  /** 看板等版面可以改變依據的欄位。 */
  layout?: Layout
  /** 每一筆的名稱是哪一欄；卡片上一定有，不必挑。 */
  labelField: string
  /** 手機上的「新增」，和搜尋排在一起。 */
  adder?: React.ReactNode
  onConfig: (config: ViewConfig) => void
  onSearch: (search: string) => void
  history: History
  onDownload: () => void
  /** 正在搜尋或篩選時剩下幾筆；看全部時是 null。 */
  narrowed: number | null
  /** 畫面上只有每組的數字，下載的也是。 */
  byGroup: boolean
  /** 看板與日曆不能列印。 */
  onPrint: (() => void) | null
  /** 只能看的人不能設定大家共用的提醒。 */
  onRemind: (() => void) | null
  /** 只有手機清單才有的：選取、改看表格。 */ extra?: ReactNode
  /** 用說的改。 */ say?: { on: boolean; set: (on: boolean) => void } | null
  /** 依條件上色，同樣是大家共用的。 */
  /** 依兩個欄位分組時，改排成一列一個、一欄一個的小表。 */
  onCross: ((by: string, split: string, sum?: string) => void) | null
  onMark: (() => void) | null
  /** 這張表已經有上色的條件、有提醒。 */
  marked: boolean
  reminded: boolean
  /** 只能看的人沒有東西可以復原。 */
  editable: boolean
  /** 不能新增，或畫面上已經有別的入口時是 null。 */
  onAdd: (() => void) | null
  arrangement: Arrangement
  onArrange: (patch: Arrangement) => void
  onStep: (step: () => Promise<Stepped | null>) => void
}

export function Toolbar({ adder, labelField, open, onOpen: setOpen, onAdd, arrangement, onArrange, fields, config, search, layout, onConfig, onSearch, history, onStep, onDownload, narrowed, byGroup, onPrint, onRemind, onCross, onMark, marked, reminded, editable, extra, say }: Props) {
  const phone = usePhone(), whoSees = useWhoSees()
  // 手機畫面小，只留搜尋與篩選，其他的按一下才列出來。
  const [more, setMore] = useState(false)
  const close = () => { setOpen(null); if (phone) setMore(false) }
  // 按了資料就把工具收起來，不占掉半個畫面。等那一下做完才收，不會按到別的地方；「哪些能改」也是工具，按了要留著。
  useEffect(() => {
    if (!phone || !more) return
    const away = (e: MouseEvent) => { const at = e.target as Element; if (at.closest('.content, .cards, .bottombar') && !at.closest('.editable, .lane-tool')) setTimeout(() => setMore(false)) }
    document.addEventListener('click', away)
    return () => document.removeEventListener('click', away)
  }, [phone, more])
  // 自動編號對新手沒有意義，不列在選單裡；已經用到的除外。
  const listed = fields.filter((f) => !(f.primaryKey && f.readonly) || config.filters.some((x) => x.field === f.name) || config.sorts.some((x) => x.field === f.name))
  // 遮住的欄位只能看，不能用來找或排。
  const usable = listed.filter((f) => f.kind !== 'masked')
  const groupable = listed.filter((f) => canGroup(f.kind))
  const { filters, sorts, hidden } = config
  const isDay = (name: string) => byName(name)?.kind === 'date'
  const byName = (name: string) => fields.find((f) => f.name === name)!
  const set = (patch: Partial<ViewConfig>) => onConfig({ ...config, ...patch })
  // 可以加總的欄位；分機、年份這類代號加起來沒有意義。
  const summable = listed.filter((f) => f.kind === 'number' && !CODE_NAME.test(f.name) && !hidden.includes(f.name))
  const unsorted = usable.filter((f) => !sorts.some((s) => s.field === f.name))

  const marking = layout?.summary ? null : onMark
  const download = byGroup ? '下載每組的數字' : narrowed === null ? '下載 Excel 檔' : `下載這 ${narrowed.toLocaleString()} 筆`
  const rest = [
    ...(!phone && !layout?.summary && !layout?.cards && !hidden.length ? [{ use: 'hide', name: '隱藏欄位', text: '隱藏欄位', hint: '只是這個畫面不列出來', run: () => setOpen('hide') }] : []),
    ...(marking && !marked ? [{ use: 'mark', name: '上色', text: '上色', hint: '例如過期的標成紅色', run: marking }] : []),
    ...(onRemind ? [{ use: 'remind', name: '提醒', text: reminded ? '修改提醒' : '提醒', hint: reminded ? '這張表已經設定提醒' : '快到期、漏填的，打開就看到有幾筆', run: onRemind }] : []),
    { use: 'download', name: '下載', text: download, hint: '下載畫面上看到的內容，可以用 Excel 打開', run: onDownload },
    ...(onPrint ? [{ use: 'print', name: '列印', text: '列印', hint: '只印內容，不會印出選單與按鈕', run: onPrint }] : []),
  ]

  /** 選單裡有什麼直接寫在按鈕上，只寫真的有的。 */
  const first = rest.find((r) => r.use === 'mark' || r.use === 'remind')
  const inside = reminded && !!onRemind ? '有提醒、下載…' : first ? `${first.name}、下載…` : onPrint ? '下載、列印' : '下載…'
  /** 現在設了什麼；動手練習用來認出做到哪裡。 */
  const chosen: Partial<Record<Tool, string>> = { filter: filters.map((f) => `${f.field}：${f.value ?? ''}`).join('、'), group: config.group ?? '' }
  const button = (key: Tool, text: string, n: number) => (
    <button className="tool" data-guide={key} data-chosen={chosen[key] || undefined} data-active={n > 0} aria-expanded={open === key} onClick={() => { setOpen(open === key ? null : key); if (phone && key === 'filter') setMore(false) }}>
      <BarIcon kind={key} />{text}{n > 0 && <span className="count">{n}</span>}
    </button>
  )

  const hide = !layout?.summary && <div className="anchor" data-keep={layout?.cards}>
      {button('hide', layout?.cards ? '卡片上放什麼' : '隱藏欄位', layout?.cards ? 0 : hidden.length)}
      {open === 'hide' && (
        <Popover stay onClose={close}>
          {whoSees && !layout?.cards && hidden.length > 0 && (
            <div className="only-me">
              <span data-as="hide"><Eye as="hide" />這個畫面<b>不列出</b></span><span data-as="show"><Eye as="show" />同事<b>還看得到</b></span>
              <button type="button" onClick={() => { close(); whoSees(hidden.at(-1)) }}><Eye as="hide" />「{hidden.at(-1)}」不給某些人看</button>
            </div>
          )}
          {!(whoSees && !layout?.cards && hidden.length > 0) && <Hint>{layout?.cards ? '勾選的會放在卡片上；沒勾的，點開卡片還是看得到。' : '只是這個畫面不列出來，同事還是查得到。'}</Hint>}
          {yearsOf(listed).map(({ year, fields }) => {
            const shown = fields.filter((n) => !hidden.includes(n))
            return <button type="button" className="link" key={year} onClick={() => set({ hidden: shown.length ? [...hidden, ...shown] : hidden.filter((h) => !fields.includes(h)) })}>{shown.length ? '藏起' : '顯示'} {year} 年的 {shown.length || fields.length} 個月</button>
          })}
          {listed.filter((f) => !layout?.cards || (f.name !== config.by && f.name !== labelField)).map((f) => (
            <label className="toggle" key={f.name}>
              <input type="checkbox" checked={!hidden.includes(f.name)}
                onChange={(e) => set({ hidden: e.target.checked ? hidden.filter((h) => h !== f.name) : [...hidden, f.name] })} />
              {f.name}
            </label>
          ))}
          {whoSees && !layout?.cards && !hidden.length && <button type="button" className="not-for" onClick={() => { close(); whoSees() }}><Eye as="hide" />不給某些人看…</button>}
        </Popover>
      )}
    </div>

  return (
    <div className="toolbar" data-more={phone ? more : undefined}>
      {onAdd && <button className="tool primary" data-guide="add" onClick={onAdd}>＋ 新增一筆</button>}
      {/* 圖庫的照片放哪一欄很少改，手機上收在其他工具裡。 */}
      {layout && !layout.own && !(phone && config.by && !more) && !(!phone && layout.tucks && config.by) && (
        <select className="layout-by" aria-label={layout.by} title={layout.by} value={config.by ?? ''} onChange={(e) => set({ by: e.target.value || undefined })}>
          {(!config.by || layout.free !== undefined) && <option value="">{layout.free ?? layout.by}</option>}
          {fields.filter((f) => layout.kinds.includes(f.kind)).map((f) => <option key={f.name} value={f.name}>{layout.cards ? '照片：' : '依'}「{f.name}」</option>)}
        </select>
      )}
      {layout && !phone && <div className="view-tools" />}
      <div className="anchor">
        {button('filter', '篩選', filters.length)}
        {open === 'filter' && (
          <Popover stay onClose={close} className="wide">
            <Filters onDone={phone ? close : undefined} text="只看符合條件的資料。依哪個欄位？" fields={usable} value={config} onChange={({ match, filters: next }) => {
              set({ match, filters: next })
              // 手機上挑好就收起來，才看得到結果。
              const last = next.at(-1)
              if (phone && last?.value && last.value !== filters.at(-1)?.value && ['person', 'checkbox'].includes(byName(last.field).kind)) close()
            }} />
          </Popover>
        )}
      </div>
      {layout?.cards && hide}
      {phone && <button className="tool" aria-expanded={more} onClick={() => { if (!more) setOpen(null); setMore(!more) }}>{more ? '收起工具' : '其他工具'}</button>}
      {!layout?.summary && <div className="anchor">
        {button('sort', '排序', sorts.length)}
        {open === 'sort' && (
          <Popover stay onClose={close}>
            {sorts.length === 0 && <FieldChoices text="目前依建立順序排列。改依哪個欄位？" fields={usable} onPick={(f) => set({ sorts: [{ field: f.name, desc: f.kind === 'number' && !CODE_NAME.test(f.name) }] })} />}
            {sorts.map((s, i) => (
              <div className="condition sort" key={s.field}>
                <select aria-label="欄位" value={s.field} onChange={(e) => set({ sorts: sorts.with(i, { ...s, field: e.target.value }) })}>
                  {[byName(s.field), ...unsorted].map((x) => <option key={x.name}>{x.name}</option>)}
                </select>
                <select aria-label="方向" value={String(s.desc)} onChange={(e) => set({ sorts: sorts.with(i, { ...s, desc: e.target.value === 'true' }) })}>
                  <option value="false">{sortLabel(byName(s.field).kind, false)}</option>
                  <option value="true">{sortLabel(byName(s.field).kind, true)}</option>
                </select>
                <button className="icon" aria-label="移除排序" onClick={() => set({ sorts: sorts.toSpliced(i, 1) })}>✕</button>
              </div>
            ))}
            {sorts.length > 0 && unsorted.length > 0 && <button className="link" onClick={() => set({ sorts: [...sorts, { field: unsorted[0]!.name, desc: false }] })}>＋ 再加一個排序</button>}
          </Popover>
        )}
      </div>}
      {!layout && (
        <div className="anchor">
          {button('group', '分組', (config.group ? 1 : 0) + (config.subgroup ? 1 : 0))}
          {open === 'group' && (
            <Popover stay onClose={close}>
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
                  {onCross && config.subgroup && !(isDay(config.group) && isDay(config.subgroup)) && (
                    <button className="tool" onClick={() => {
                      const [by, split] = isDay(config.subgroup!) ? [config.subgroup!, config.group!] : [config.group!, config.subgroup!]
                      onCross(by, split, summable.find((f) => arrangement.totals?.[f.name] === 'sum')?.name)
                    }}>排成對照表（{isDay(config.group) || isDay(config.subgroup) ? '一個月一列' : `一個「${config.group}」一列`}）</button>
                  )}
                  <label className="toggle"><input type="checkbox" checked={!!config.folded} onChange={(e) => set({ folded: e.target.checked || undefined })} />只看每組的筆數與合計</label>
                  {summable.map((f) => (
                    <label className="toggle" key={f.name}><input type="checkbox" checked={arrangement.totals?.[f.name] === 'sum'} onChange={(e) => {
                      const { [f.name]: _, ...rest } = arrangement.totals ?? {}
                      onArrange({ totals: e.target.checked ? { ...rest, [f.name]: 'sum' } : rest })
                    }} />加總「{f.name}」</label>
                  ))}
                  <button className="link" onClick={() => { set({ group: undefined, subgroup: undefined, folded: undefined }); close() }}>取消分組</button>
                </>
              ) : <FieldChoices text="把相同內容的資料排在一起，看每組幾筆、合計多少。依哪個欄位？" fields={groupable} onPick={(f) => { set({ group: f.name }); /* 手機上收起來，才看得到分好的樣子。 */ if (phone) { close(); setMore(false) } }} />}
            </Popover>
          )}
        </div>
      )}
      {!layout?.cards && (phone || hidden.length > 0 || open === 'hide') && hide}
      {/* 用到了才留在外面，看得出正在生效；沒用到的收在後面那一顆。 */}
      {marking && (phone || marked) && <div className="anchor"><button className="tool" data-guide="mark" data-active={marked} title="例如過期的標成紅色" onClick={() => { setMore(false); marking() }}>上色</button></div>}
      {onRemind && phone && <div className="anchor"><button className="tool" data-guide="remind" data-active={reminded} onClick={() => { setMore(false); onRemind() }}>提醒</button></div>}
      {say && <button className="tool" data-use="say" aria-pressed={say.on} onClick={() => { setMore(false); say.set(!say.on) }}>用說的改</button>}
      <div className="steps">
        {editable && <><button className="tool" data-guide="undo" disabled={!history.undo} title={history.undoes ? `${history.undoes}（Ctrl+Z）` : 'Ctrl+Z'} onClick={() => onStep(history.undo!)}>↶ 復原</button>
        {(phone || history.redo) && <button className="tool" disabled={!history.redo} title="重做（Ctrl+Shift+Z）" aria-label="重做" onClick={() => onStep(history.redo!)}>↷</button>}</>}
        {phone ? <>
          <button className="tool" data-guide="download" title="下載畫面上看到的內容，可以用 Excel 打開" onClick={onDownload}>⤓ {download}</button>
          {onPrint && <button className="tool" data-guide="print" title="只印內容，不會印出選單與按鈕" onClick={onPrint}>列印</button>}
          {/* 按了之後就收起工具，不然工具占滿畫面，看不到剛換好的清單。 */}
          {extra && <span className="contents" onClick={() => setMore(false)}>{extra}</span>}
        </> : <div className="anchor">
          {/* 裡面有什麼直接寫在按鈕上，不用打開來找。 */}
          <button className="tool" data-use="tools" data-guide={rest.map((r) => r.use).join(' ')} aria-expanded={more} onClick={() => setMore(!more)}>{inside} ▾</button>
          {more && <Popover className="menu" onClose={() => setMore(false)}>{rest.map((r) => <MenuItem key={r.use} use={r.use} text={r.text} hint={r.hint} onClick={() => { setMore(false); r.run() }} />)}</Popover>}
        </div>}
      </div>
      {adder}
      <input type="search" className="search" placeholder={phone ? '搜尋' : '搜尋這張表'} title="用空格隔開幾個詞，可以找得更準" aria-label="搜尋這張表" value={search} onChange={(e) => onSearch(e.target.value)} />
    </div>
  )
}
