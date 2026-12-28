import { useCallback, useEffect, useRef, useState } from 'react'
import { emptyConfig, type CellValue, type Field, type Row, type RowPage, type Table, type View, type ViewConfig } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { ConfirmDialog, NameDialog } from './dialogs.tsx'
import { FieldDialog } from './FieldDialog.tsx'
import { Grid } from './Grid.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import { go } from './place.ts'
import { RecordPanel } from './RecordPanel.tsx'
import { Toolbar } from './Toolbar.tsx'
import { TrashDialog } from './TrashDialog.tsx'
import { Popover } from './ui.tsx'

const PAGE = 100

const same = (a: ViewConfig, b: ViewConfig) =>
  a.match === b.match && ['filters', 'sorts', 'hidden'].every((k) => {
    const key = k as 'filters' | 'sorts' | 'hidden'
    return JSON.stringify(a[key]) === JSON.stringify(b[key])
  })

/** 拿掉已不存在的欄位，例如在 tabloom 之外被刪除的。 */
function clean(config: ViewConfig, table: Table): ViewConfig {
  const known = (name: string) => table.fields.some((f) => f.name === name)
  return {
    match: config.match,
    filters: config.filters.filter((f) => known(f.field)).map(({ field, op, value }) => ({ field, op, value })),
    sorts: config.sorts.filter((s) => known(s.field)).map(({ field, desc }) => ({ field, desc })),
    hidden: config.hidden.filter(known),
  }
}

type Modal = { type: 'field'; field: Field | null } | { type: 'renameTable' | 'deleteTable' | 'newView' | 'renameView' | 'deleteView' | 'import' | 'trash' }

export function TableView({ db, table, view, tables, reload }: { db: string; table: Table; view?: View; tables: Table[]; reload: () => Promise<void> }) {
  const api = useApi()
  const saved = clean(view?.config ?? emptyConfig(), table)
  // 尚未儲存的篩選與排序只影響自己的畫面；按「儲存檢視」才會套用給所有人。
  const [draft, setDraft] = useState<ViewConfig | null>(null)
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<RowPage | null>(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState<Modal | null>(null)
  const [menu, setMenu] = useState(false)
  const [panel, setPanel] = useState<{ row: Row | null } | null>(null)
  const [deleted, setDeleted] = useState<{ label: string; trash: string } | null>(null)
  const [version, setVersion] = useState(0)
  const closeMenu = useCallback(() => setMenu(false), [])

  const config = draft ? clean(draft, table) : saved
  const dirty = draft !== null && !same(config, saved)
  const refresh = () => setVersion((v) => v + 1)
  const queryKey = JSON.stringify({ ...config, hidden: [], search, offset })

  const first = useRef(true)
  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.query(table.name, { ...JSON.parse(queryKey), limit: PAGE }, abort.signal).then(
        (p) => {
          setError('')
          // 最後一頁的資料刪光了就往前一頁。
          if (!p.rows.length && offset > 0) setOffset(Math.max(0, Math.floor((p.total - 1) / PAGE) * PAGE))
          else setPage(p)
        },
        (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, first.current ? 0 : 200)
    first.current = false
    return () => { clearTimeout(timer); abort.abort() }
    // table 物件在每次重新載入結構後都會更新，藉此重新取得資料。
  }, [api, table, queryKey, version])

  const replaceRow = (row: Row) => setPage((p) => p && { ...p, rows: p.rows.map((r) => (r.id === row.id ? row : r)) })

  const saveCell = (row: Row, field: Field, value: CellValue, label?: string | null) => {
    replaceRow({ ...row, values: { ...row.values, [field.name]: value }, labels: { ...row.labels, [field.name]: label ?? null } })
    api.update(table.name, row.id!, { [field.name]: value }).then(
      (next) => {
        setError('')
        // 主鍵本身被修改時，舊的 id 已經不能用了。
        if (next.id === row.id) replaceRow(next)
        else refresh()
      },
      (e: Error) => { setError(`沒有儲存：${e.message}`); replaceRow(row) })
  }

  const addRow = () => {
    // 有必填欄位時先填表單，否則直接加一筆空白的。
    if (table.fields.some((f) => f.required)) return setPanel({ row: null })
    api.insert(table.name, {}).then((row) => {
      setError('')
      setPage((p) => p && { rows: [...p.rows, row], total: p.total + 1 })
    }, (e: Error) => setError(e.message))
  }

  const change = (next: ViewConfig) => { setDraft(next); setOffset(0) }
  const fields = table.fields.filter((f) => !config.hidden.includes(f.name) && !(f.primaryKey && f.readonly))
  const total = page?.total ?? 0

  /** 匯出畫面上看到的內容：同樣的篩選、排序與欄位，但包含所有頁。 */
  const exportCsv = () => {
    api.exportCsv(table.name, config, search, fields.map((f) => f.name)).then((blob) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${table.name}${view ? ` - ${view.name}` : ''}.csv`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    }, (e: Error) => setError(e.message))
  }

  const undoDelete = () => {
    api.restore(table.name, deleted!.trash).then(() => { setDeleted(null); refresh() }, (e: Error) => setError(e.message))
  }

  return (
    <>
      <header className="table-head">
        <div className="title">
          <h1 className="ellipsis">{table.name}</h1>
          <div className="anchor">
            <button className="icon" aria-label="表格選項" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
            {menu && (
              <Popover onClose={closeMenu} className="menu">
                <button onClick={() => { setMenu(false); exportCsv() }}>匯出 CSV</button>
                {table.can.insert && <button onClick={() => { setMenu(false); setModal({ type: 'import' }) }}>匯入 CSV</button>}
                {table.can.delete && table.restorable && <button onClick={() => { setMenu(false); setModal({ type: 'trash' }) }}>最近刪除的資料</button>}
                {table.can.alter && <button onClick={() => { setMenu(false); setModal({ type: 'renameTable' }) }}>重新命名表格</button>}
                {view && <button onClick={() => { setMenu(false); setModal({ type: 'renameView' }) }}>重新命名檢視</button>}
                {view && <button onClick={() => { setMenu(false); setModal({ type: 'deleteView' }) }}>刪除檢視</button>}
                {table.can.alter && <button className="danger-text" onClick={() => { setMenu(false); setModal({ type: 'deleteTable' }) }}>刪除表格</button>}
              </Popover>
            )}
          </div>
        </div>
        <div className="views" role="navigation" aria-label="檢視">
          <button aria-current={!view ? 'page' : undefined} onClick={() => go(db, table.name)}>全部資料</button>
          {table.views.map((v) => (
            <button key={v.id} aria-current={v.id === view?.id ? 'page' : undefined} onClick={() => go(db, table.name, v.id)}>{v.name}</button>
          ))}
          {dirty && (
            <span className="draft">
              有尚未儲存的檢視設定
              {view && <button className="link" onClick={() => api.updateView(view.id, { config }).then(reload).then(() => setDraft(null), (e: Error) => setError(e.message))}>儲存檢視</button>}
              <button className="link" onClick={() => setModal({ type: 'newView' })}>另存新檢視</button>
              <button className="link" onClick={() => { setDraft(null); setOffset(0) }}>還原</button>
            </span>
          )}
        </div>
        <Toolbar fields={table.fields} config={config} search={search} onConfig={change} onSearch={(s) => { setSearch(s); setOffset(0) }} />
      </header>
      {!table.primaryKey && <p className="banner">這張表沒有單一欄位的主鍵，無法辨識每一筆資料，所以只能檢視。</p>}
      {error && <p className="banner error" role="alert">{error} <button className="icon" aria-label="關閉訊息" onClick={() => setError('')}>✕</button></p>}
      {deleted && (
        <p className="banner info" role="status">已刪除「{deleted.label}」。<button className="link" onClick={undoDelete}>復原</button>
          <button className="icon" aria-label="關閉訊息" onClick={() => setDeleted(null)}>✕</button></p>
      )}
      <div className="content">
        {page && (
          <Grid table={table} fields={fields} rows={page.rows} offset={offset} onSave={saveCell}
            onOpen={(row) => setPanel({ row })} onAddRow={addRow}
            onAddField={() => setModal({ type: 'field', field: null })} onEditField={(field) => setModal({ type: 'field', field })} />
        )}
        {panel && <RecordPanel key={panel.row?.id ?? 'new'} table={table} row={panel.row} onClose={() => setPanel(null)} onChanged={refresh}
          onDeleted={(label, trash) => setDeleted(trash ? { label, trash } : null)} />}
      </div>
      <footer className="status">
        <span>共 {total.toLocaleString()} 筆</span>
        {total > PAGE && (
          <span className="pager">
            <button disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}>上一頁</button>
            {Math.floor(offset / PAGE) + 1} / {Math.ceil(total / PAGE)}
            <button disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>下一頁</button>
          </span>
        )}
      </footer>
      {modal?.type === 'field' && <FieldDialog table={table} tables={tables} field={modal.field} onClose={() => setModal(null)} onDone={reload} />}
      {modal?.type === 'import' && <ImportDialog table={table} onClose={() => setModal(null)} onDone={async () => refresh()} />}
      {modal?.type === 'trash' && <TrashDialog table={table} onClose={() => setModal(null)} onRestored={() => { setDeleted(null); refresh() }} />}
      {modal?.type === 'renameTable' && (
        <NameDialog title="重新命名表格" action="儲存" initial={table.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { const t = await api.renameTable(table.name, name); await reload(); go(db, t.name, view?.id) }} />
      )}
      {modal?.type === 'newView' && (
        <NameDialog title="另存新檢視" action="儲存" onClose={() => setModal(null)}
          onSubmit={async (name) => { const v = await api.createView(table.name, name, config); await reload(); go(db, table.name, v.id) }} />
      )}
      {modal?.type === 'renameView' && (
        <NameDialog title="重新命名檢視" action="儲存" initial={view!.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { await api.updateView(view!.id, { name }); await reload() }} />
      )}
      {modal?.type === 'deleteView' && (
        <ConfirmDialog title={`刪除檢視「${view!.name}」？`} text="只會刪除這組篩選與排序，資料不受影響。" action="刪除檢視" onClose={() => setModal(null)}
          onConfirm={async () => { await api.deleteView(view!.id); go(db, table.name); await reload() }} />
      )}
      {modal?.type === 'deleteTable' && (
        <ConfirmDialog title={`刪除表格「${table.name}」？`} text="表格裡的所有資料與檢視會一起刪除，無法復原。" action="刪除表格" onClose={() => setModal(null)}
          onConfirm={async () => { await api.deleteTable(table.name); go(db); await reload() }} />
      )}
    </>
  )
}
