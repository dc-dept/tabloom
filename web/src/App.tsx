import { useCallback, useEffect, useRef, useState } from 'react'
import { emptyConfig, type CellValue, type Field, type Row, type RowPage, type Table, type View, type ViewConfig } from '../../shared/types.ts'
import { api } from './api.ts'
import { FieldDialog } from './FieldDialog.tsx'
import { Grid } from './Grid.tsx'
import { RecordPanel } from './RecordPanel.tsx'
import { Toolbar } from './Toolbar.tsx'
import { Dialog, Popover } from './ui.tsx'

const PAGE = 100

/** 網址記住目前的表格與檢視，重新整理或分享連結時會回到同一處。 */
function readHash() {
  try {
    const [table = '', view = ''] = location.hash.slice(1).split('/').map(decodeURIComponent)
    return { table, view }
  } catch {
    return { table: '', view: '' }
  }
}
const go = (table: string, view = '') => { location.hash = [table, view].filter(Boolean).map(encodeURIComponent).join('/') }

export function App() {
  const [tables, setTables] = useState<Table[] | null>(null)
  const [place, setPlace] = useState(readHash)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  const reload = useCallback(() => api.tables().then((t) => { setTables(t); setError('') }, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void reload()
    const onHash = () => setPlace(readHash())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [reload])

  const table = tables?.find((t) => t.name === place.table) ?? tables?.[0]
  const view = table?.views.find((v) => v.id === place.view)

  return (
    <div className="app">
      <nav className="sidebar" aria-label="表格">
        <div className="brand">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden fill="none" strokeWidth="3.5">
            <path className="warp" d="M7 2v8m0 8v4M17 2v4m0 8v8" /><path className="weft" d="M2 7h2m6 0h12M2 17h12m6 0h2" />
          </svg>
          tabloom
        </div>
        <ul>
          {tables?.map((t) => (
            <li key={t.name}>
              <button className="ellipsis" aria-current={t === table ? 'page' : undefined} onClick={() => go(t.name)}>{t.name}</button>
            </li>
          ))}
        </ul>
        <button className="link" onClick={() => setCreating(true)}>＋ 新增表格</button>
      </nav>
      <main>
        {error && <p className="banner error" role="alert">{error} <button className="link" onClick={reload}>重試</button></p>}
        {table && <TableView key={`${table.name}/${view?.id ?? ''}`} table={table} view={view} tables={tables!} reload={reload} />}
        {tables?.length === 0 && (
          <div className="empty">
            <h1>建立第一張表格</h1>
            <p>每張表格都是 PostgreSQL 裡真正的資料表，其他工具也能直接使用。</p>
            <button className="primary" onClick={() => setCreating(true)}>新增表格</button>
          </div>
        )}
      </main>
      {creating && (
        <NameDialog title="新增表格" action="新增" onClose={() => setCreating(false)}
          onSubmit={async (name) => { const t = await api.createTable(name); await reload(); go(t.name) }} />
      )}
    </div>
  )
}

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

type Modal = { type: 'field'; field: Field | null } | { type: 'renameTable' | 'deleteTable' | 'newView' | 'renameView' | 'deleteView' }

function TableView({ table, view, tables, reload }: { table: Table; view?: View; tables: Table[]; reload: () => Promise<void> }) {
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
  }, [table, queryKey, version])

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

  return (
    <>
      <header className="table-head">
        <div className="title">
          <h1 className="ellipsis">{table.name}</h1>
          <div className="anchor">
            <button className="icon" aria-label="表格選項" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
            {menu && (
              <Popover onClose={closeMenu} className="menu">
                <button onClick={() => { setMenu(false); setModal({ type: 'renameTable' }) }}>重新命名表格</button>
                {view && <button onClick={() => { setMenu(false); setModal({ type: 'renameView' }) }}>重新命名檢視</button>}
                {view && <button onClick={() => { setMenu(false); setModal({ type: 'deleteView' }) }}>刪除檢視</button>}
                <button className="danger-text" onClick={() => { setMenu(false); setModal({ type: 'deleteTable' }) }}>刪除表格</button>
              </Popover>
            )}
          </div>
        </div>
        <div className="views" role="navigation" aria-label="檢視">
          <button aria-current={!view ? 'page' : undefined} onClick={() => go(table.name)}>全部資料</button>
          {table.views.map((v) => (
            <button key={v.id} aria-current={v.id === view?.id ? 'page' : undefined} onClick={() => go(table.name, v.id)}>{v.name}</button>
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
      <div className="content">
        {page && (
          <Grid table={table} fields={fields} rows={page.rows} offset={offset} onSave={saveCell}
            onOpen={(row) => setPanel({ row })} onAddRow={addRow}
            onAddField={() => setModal({ type: 'field', field: null })} onEditField={(field) => setModal({ type: 'field', field })} />
        )}
        {panel && <RecordPanel key={panel.row?.id ?? 'new'} table={table} row={panel.row} onClose={() => setPanel(null)} onChanged={refresh} />}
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
      {modal?.type === 'renameTable' && (
        <NameDialog title="重新命名表格" action="儲存" initial={table.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { const t = await api.renameTable(table.name, name); await reload(); go(t.name, view?.id) }} />
      )}
      {modal?.type === 'newView' && (
        <NameDialog title="另存新檢視" action="儲存" onClose={() => setModal(null)}
          onSubmit={async (name) => { const v = await api.createView(table.name, name, config); await reload(); go(table.name, v.id) }} />
      )}
      {modal?.type === 'renameView' && (
        <NameDialog title="重新命名檢視" action="儲存" initial={view!.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { await api.updateView(view!.id, { name }); await reload() }} />
      )}
      {modal?.type === 'deleteView' && (
        <ConfirmDialog title={`刪除檢視「${view!.name}」？`} text="只會刪除這組篩選與排序，資料不受影響。" action="刪除檢視" onClose={() => setModal(null)}
          onConfirm={async () => { await api.deleteView(view!.id); go(table.name); await reload() }} />
      )}
      {modal?.type === 'deleteTable' && (
        <ConfirmDialog title={`刪除表格「${table.name}」？`} text="表格裡的所有資料與檢視會一起刪除，無法復原。" action="刪除表格" onClose={() => setModal(null)}
          onConfirm={async () => { await api.deleteTable(table.name); go(''); await reload() }} />
      )}
    </>
  )
}

function useAction(action: () => Promise<void>, onClose: () => void) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = () => {
    setBusy(true)
    setError('')
    action().then(onClose, (e: Error) => { setError(e.message); setBusy(false) })
  }
  return { error, busy, run }
}

function NameDialog({ title, action, initial = '', onClose, onSubmit }: {
  title: string; action: string; initial?: string; onClose: () => void; onSubmit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initial)
  const { error, busy, run } = useAction(() => onSubmit(name), onClose)
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim()}>{action}</button>
        </div>
      </form>
    </Dialog>
  )
}

function ConfirmDialog({ title, text, action, onClose, onConfirm }: {
  title: string; text: string; action: string; onClose: () => void; onConfirm: () => Promise<void>
}) {
  const { error, busy, run } = useAction(onConfirm, onClose)
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button autoFocus onClick={onClose}>取消</button>
        <button className="danger" disabled={busy} onClick={run}>{action}</button>
      </div>
    </Dialog>
  )
}
