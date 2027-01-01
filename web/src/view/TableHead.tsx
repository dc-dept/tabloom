import type { TableParts } from './tableParts.ts'
import { StateTag } from '../access/StageDialog.tsx'
import { Peers } from '../account/Peers.tsx'
import { LinkedRow } from '../table/Relations.tsx'
import { Toolbar } from './Toolbar.tsx'
import { showCards } from '../ui/phone.ts'
import { StatusTabs } from './StatusTabs.tsx'
import { MarksLegend } from './MarksDialog.tsx'
import { markFilters, type Table } from '../../../shared/types.ts'
import { betterName } from './Chart.tsx'
import { ViewTabs } from './ViewTabs.tsx'
import { ViewMenu } from './ViewMenu.tsx'
import { go } from '../ui/place.ts'
import { TableMenu } from './TableMenu.tsx'
import { useState, useCallback } from 'react'
import { Popover } from '../ui/ui.tsx'

/** 表名。寫過說明的，按一下就看到這張表記了什麼；手機沒有滑鼠，不能只放在 title。 */
function TableName({ table, onEdit }: { table: Table; onEdit: (() => void) | null }) {
  const [open, setOpen] = useState(false), close = useCallback(() => setOpen(false), [])
  // 手機上長的表名縮小、分成兩行，才看得出是哪一張。
  const long = table.name.length > 7 || undefined
  if (!table.note) return <h1 className="ellipsis" data-long={long}>{table.name}</h1>
  return (
    <div className="anchor named">
      <h1 data-long={long}><button type="button" aria-expanded={open} title={table.note} onClick={() => setOpen(!open)}><span className="ellipsis">{table.name}</span><span className="noted" aria-hidden>ⓘ</span></button></h1>
      {open && <Popover onClose={close} className="about-table"><p>{table.note}</p>{onEdit && <button type="button" className="link" onClick={() => { close(); onEdit() }}>修改說明</button>}</Popover>}
    </div>
  )
}

/** 表名、選單、畫面分頁、工具列與狀態那一排。 */
export function TableHead({ parts }: { parts: TableParts }) {
  const {
    onMap, canCreate, db, table, view, tables, reload, onPasteData, api, phone, head, cards, setDraft, search, setSearch, setOffset, page, setPicking,
    setError, setModal, setMenu, setPanel, setNotice, history, version, adding, setAdding, tool, setTool, closeAdding, layout, shared, own, editable,
    isForm, config, dirty, arrangement, arrange, folded, taken, say, saying, setSaying, canSay, step, change, total, groupBy, narrowed, printLayout,
    exportCsv, setPill, byPill, status, tabs, careLine, low, pickable, add, beside, choosing, tucked, long, careAt,
  } = parts
  // 手機上放在篩選的下面：放在上面的話，一按篩選整頁往下跳，接著按搜尋會按到「回到原本的畫面」。
  const keepBar = dirty && !byPill && (!layout?.page || layout.drafts) && (
            <span className="draft">
              <span title="資料改了就已經存好，這裡存的只是畫面的樣子，例如篩選與顏色">{layout ? '資料都已存好。' : ''}這樣的畫面要常用嗎？</span>
              {own && view && <button onClick={() => api.updateView(view.id, { config: { ...config, ...arrangement, search: search.trim() || undefined } }).then(reload).then(() => {
                setDraft(null)
                // 手機上篩選佔了半個畫面，存好就收起來，才看得到結果。
                if (phone) setTool(null)
                const better = view.kind === 'chart' ? betterName(view.name, config.chart) : null
                say(better ? `已儲存${view.mine ? '' : '，大家都看得到'}` : `已儲存「${view.name}」${view.mine ? '' : '，大家看到的都是這個樣子'}`, false, better ? { text: `改名「${better}」`, run: async () => { await api.updateView(view.id, { name: better }); await reload(); say(`名稱改成「${better}」了`, () => api.updateView(view.id, { name: view.name }).then(reload)) } } : undefined)
              }, (e: Error) => setError(e.message))}>更新「{view.name}」{!view.mine && '，大家都會看到'}</button>}
              <button onClick={() => setModal({ type: 'newView' })}>{view ? '另外存成新的' : '把這個畫面存起來'}</button>
              <button className="link" title="只是把篩選、排序這些設定改回來，填好的資料都還在" onClick={() => { setDraft(null); setOffset(0); setTool(null); setNotice(null) }}>回到原本的畫面</button>
            </span>
          )
  const switcher = (
    <ViewTabs phone={phone} tight={table.name.length > 3} options={view && own ? [
      { text: '改名', run: () => setModal({ type: 'renameView' }) },
      { text: '刪除', danger: true, run: () => setModal({ type: 'deleteView' }) },
    ] : []} onAdd={shared ? () => { setTool(null); setAdding(true) } : null} tabs={tabs}>
      {shared && <div className="anchor">
        <button className="link" data-guide="views" aria-expanded={adding} onClick={() => { setTool(null); setAdding(!adding) }} title="加上圖表、日曆、看板…">＋<span className="more-kinds"> 圖表、日曆…</span></button>
        {adding && (
          <ViewMenu table={table} tables={tables} canCreate={canCreate} onClose={closeAdding} onPick={(choice) => { setAdding(false); setModal(choice) }} onOpen={(id) => { setAdding(false); go(db, table.name, id) }} />
        )}
      </div>}
    </ViewTabs>
  )

  return (
    <header className="table-head" ref={head} data-short data-choosing={choosing || undefined}>
      <div className="title">
        <TableName key={table.name} table={table} onEdit={table.can.alter ? () => setModal({ type: 'notes' }) : null} />
        <StateTag table={table} crowded={tabs.length > 1 || long} onOpen={() => { setMenu(false); setModal({ type: 'stage' }) }} />
        {tucked && switcher}
        {phone && careAt === 'title' && careLine}
        <TableMenu parts={parts} />
        <Peers />
      </div>
      {phone && !choosing && (pickable || careAt === 'row') && <div className="pick-line">{careAt === 'row' && careLine}{pickable && <button className="link" onClick={() => setPicking(true)}>選取</button>}</div>}
      {!isForm && !low && !layout?.page && !(phone && (editable || own)) && <LinkedRow db={db} table={table} tables={tables} onMap={onMap} />}
      {/* 比較晚才讀到，所以放在後面，要按的表名才不會移動。 */}
      {!phone && !low && careLine}
      {!tucked && switcher}
      {isForm ? own && (
        <div className="toolbar">
          <button className="tool" onClick={() => setModal({ type: 'editForm' })}>修改表單</button>
          <button className="tool" data-guide="share-form" onClick={() => setModal({ type: 'shareForm' })}>請同事填寫</button>
        </div>
      ) : layout?.page ? null : <Toolbar labelField={table.labelField ?? ''} open={tool} onOpen={setTool} adder={beside && add(true)} say={canSay ? { on: saying, set: setSaying } : null} extra={phone && cards && !layout && <><button className="tool" onClick={() => showCards(false)}>改看表格</button>{table.can.alter && <button className="tool" onClick={() => setModal({ type: 'field', field: null })}>＋ 新增欄位</button>}{table.can.insert && table.can.update && <button className="tool" onClick={() => onPasteData()}>貼上資料</button>}{table.primaryKey && <button className="tool" onClick={() => setModal({ type: 'recent' })}>最近改了什麼</button>}</>} arrangement={arrangement} onArrange={arrange} onAdd={!layout?.summary && !cards && table.can.insert ? () => setPanel({ row: null }) : null} fields={table.fields} config={config} search={search} history={history} onStep={step} onDownload={() => { taken.current = true; exportCsv() }} byGroup={!layout && !!folded && groupBy.length > 0} narrowed={narrowed && page ? total : null} onPrint={layout ? (layout.paper ? printLayout : null) : () => setModal({ type: 'print' })} onCross={shared && !layout ? (by, split, sum) => { setTool(null); setModal({ type: 'layout', kind: 'chart', by, cross: { split, ...(sum && { sum }) }, own: true }) } : null} onMark={shared ? () => setModal({ type: 'marks' }) : null} onRemind={shared ? () => setModal({ type: 'remind' }) : null} marked={table.marks.length > 0} reminded={table.views.some((v) => v.config.remind)} editable={editable} layout={layout} onConfig={change} onSearch={(s) => { setSearch(s); setOffset(0) }} />}
    {beside ? <div className="pill-row" data-total={page ? `共 ${total.toLocaleString()} 筆` : ''}><StatusTabs key={status!.name} table={table} field={status!} config={config} search={search} version={version} onPick={(filters) => { setPill(JSON.stringify([db, table.name, view?.id, filters])); change({ ...config, filters }) }} /></div> : status && <StatusTabs key={status.name} table={table} field={status} config={config} search={search} version={version} onPick={(filters) => { setPill(JSON.stringify([db, table.name, view?.id, filters])); change({ ...config, filters }) }} />}
    {!isForm && !layout?.summary && !layout?.page && <MarksLegend table={table} onPick={(m) => { change({ ...config, match: 'all', filters: markFilters(m) }) }} />}
    {keepBar}
    </header>
  )
}
