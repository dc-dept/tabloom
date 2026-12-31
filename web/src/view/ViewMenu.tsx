import type { ReactNode } from 'react'
import { emptyConfig, type Field, type Table, type ViewConfig, type ViewKind } from '../../../shared/types.ts'
import { fitOf, picksOf, type Fit, type ViewPick } from './fits.ts'
import { fieldIcon } from '../ui/format.ts'
import type { Layout } from './layout.ts'
import { laneFields } from './LaneBoard.tsx'
import { LAYOUTS } from './layouts.ts'
import { WHO } from '../ui/names.ts'
import { MenuGroup, Popover, ViewIcon } from '../ui/ui.tsx'

/** 選了哪一種畫面；由表格的畫面接著打開對應的視窗。 */
export type ViewChoice = { type: 'layout'; kind: ViewKind; /** 看板再依誰分成幾排。 */ lane?: string } | { type: 'newForm' | 'plan' } | { type: 'newView'; name?: string; config?: ViewConfig } | { type: 'remind'; date: string } | { type: 'field'; field: null; name: string }

/** 會用到的欄位；還沒有的用虛線框，前面是「＋」。 */
const Needs = ({ fit }: { fit: Fit }) => (
  <span className="needs">
    {fit.uses.map((f) => <span className="need" key={f.name} title={`用現有的「${f.name}」`}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span>{f.name}</span>)}
    {fit.missing.map((m) => <span className="need" data-missing key={m.name} title={`還差「${m.name}」`} aria-label={`還差「${m.name}」`}><span className="kind" data-kind={m.kind} aria-hidden>{fieldIcon(m as Field)}</span>＋ {m.name}</span>)}
  </span>
)

/** 是誰的事。 */
const whoOf = (table: Table, by: string) => { const all = laneFields(table, by); return all.find((f) => f.kind === 'person') ?? all.find((f) => WHO.test(f.name)) }

/** 新增畫面的選單：先列現有的欄位就做得出來的，還差欄位的放最後，並標出差哪一個。 */
export function ViewMenu({ table, tables, canCreate, onClose, onPick, onOpen }: { table: Table; tables: Table[]; canCreate: boolean; onClose: () => void; onPick: (choice: ViewChoice) => void; /** 已經有的畫面，直接過去。 */ onOpen: (view: string) => void }) {
  const layouts = (Object.entries(LAYOUTS) as [ViewKind, Layout][]).map(([kind, l]) => ({ kind, l, fit: fitOf(kind, l.kinds, table, tables) }))
    // 有開始又有結束的，最常要的就是甘特圖。
    .toSorted((a, b) => Number(b.kind === 'timeline' && b.fit.uses.length > 1) - Number(a.kind === 'timeline' && a.fit.uses.length > 1))
  const picks = picksOf(table)
  const item = (key: string, kind: ViewKind, label: ReactNode, hint: string, onClick: () => void, fit?: Fit) => (
    <button key={key} data-ready={fit?.ready ?? true} onClick={onClick}><span className="top"><strong><ViewIcon kind={kind} />{label}</strong>{fit && <Needs fit={fit} />}</span><span className="hint">{hint}</span></button>
  )
  const layoutItem = ({ kind, l, fit }: typeof layouts[number]) => item(kind, kind, <><span>{l.label}</span>{l.also && `（${l.also}）`}</>, l.hint, () => onPick({ type: 'layout', kind }), fit)
  // 看板不寫「誰的」，要一眼看出每個人手上的事時找不到，所以單獨列出來。
  const board = layouts.find((x) => x.kind === 'kanban' && x.fit.ready)?.fit, state = board?.uses[0], who = state && whoOf(table, state.name)
  const pickItem = (p: ViewPick) => item(p.name, 'grid', <span>{p.name}</span>, p.view ? `已經有「${p.view.name}」，按了就打開` : p.hint, () => {
    if (p.view) onOpen(p.view.id)
    else if (p.type === 'due') onPick({ type: 'remind', date: p.date })
    else if (p.type === 'open') onPick({ type: 'newView', name: p.name, config: { ...emptyConfig(), filters: [p.filter], sorts: p.sort ? [{ field: p.sort, desc: false }] : [] } })
    else onPick({ type: 'field', field: null, name: p.fit.missing[0]!.name })
  }, p.fit)
  const lacking = [...layouts.filter((x) => !x.fit.ready).map(layoutItem), ...picks.filter((p) => !p.fit.ready).map(pickItem)]
  return (
    <Popover onClose={onClose} className="layouts">
      <MenuGroup text="只看一部分" />
      {picks.filter((p) => p.fit.ready).map(pickItem)}
      {item('grid', 'grid', <span>表格</span>, '把目前的篩選與排序存起來', () => onPick({ type: 'newView' }))}
      <MenuGroup text="換個方式看或填寫" />
      {who && item('people', 'kanban', <span>每個人手上的事</span>, '一人一排，拖一次就換人、改狀態', () => onPick({ type: 'layout', kind: 'kanban', lane: who.name }), { ...board!, uses: [who, state] })}
      {layouts.filter((x) => x.fit.ready).map(layoutItem)}
      {table.can.insert && item('form', 'form', <span>表單</span>, '一頁一筆，請同事照著填', () => onPick({ type: 'newForm' }))}
      {canCreate && item('plan', 'chart', <span>在圖上畫計畫</span>, '拖出每個月的數字，存成新表', () => onPick({ type: 'plan' }))}
      {lacking.length > 0 && <MenuGroup text={table.can.alter ? '還差欄位' : '還差欄位，要請管理的人先加'} />}
      {lacking}
    </Popover>
  )
}
