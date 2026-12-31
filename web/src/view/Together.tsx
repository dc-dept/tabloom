import { useCallback, useEffect, useRef, useState } from 'react'
import { familyOf } from '../../../shared/view/family.ts'
import { bareName } from '../../../shared/learn/templates.ts'
import { type CellValue, type Change, type FamilyList, type FamilyRows, type Field, type Row, type Table } from '../../../shared/types.ts'
import { PROPOSED, useApi, type ProposedDetail } from '../api.ts'
import { EditCell } from './EditRows.tsx'
import { rowTitle } from '../ui/format.ts'
import { useFresh } from '../notify/fresh.ts'
import { sentText } from '../access/Gate.tsx'
import { Cell } from './Grid.tsx'
import { forgetChange, recordFor } from '../row/history.ts'
import type { Edit } from './layout.ts'
import { At } from '../row/pictures.tsx'
import { linkTo, tableHref, togetherHref } from '../ui/place.ts'
import { RecordPanel } from '../row/RecordPanel.tsx'
import { Hint } from '../ui/ui.tsx'

/** 內容區比這個窄，要挑的清單就收成上面的一格，把寬度留給資料。左側欄可以拖寬，所以不看螢幕多寬。 */
const NARROW = 900
/** 比這個窄就一筆一張卡片、一張表一個分頁。 */
const SMALL = 600

const shownFields = (table: Table) => table.fields.filter((f) => !(f.primaryKey && f.readonly))
/** 名稱放最前面，往右捲時也看得出是哪一筆。 */
const labelFirst = (table: Table, fields: Field[]) => [...fields.filter((f) => f.name === table.labelField), ...fields.filter((f) => f.name !== table.labelField)]

/** 互相關聯的表當成一組來改：挑最上面的一筆，連到它的都在同一頁，改一格存一格。 */
export function Together({ db, tables, tops, top, chosen, manager }: { db: string; tables: Table[]; /** 這一組可以從哪幾張表開始挑。 */ tops: Table[]; top: Table; /** 挑好的那一筆。 */ chosen: string | undefined; manager: string | null }) {
  const api = useApi()
  const parts = familyOf(tables, top.name)
  const [search, setSearch] = useState('')
  const [list, setList] = useState<FamilyList | null>(null)
  const [family, setFamily] = useState<FamilyRows | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; undo: boolean } | null>(null)
  const [version, setVersion] = useState(0)
  /** 正在替哪張表新增；null 是沒有。 */
  const [adding, setAdding] = useState<Table | null>(null)
  const [tab, setTab] = useState('')
  const [picking, setPicking] = useState(false)
  /** 這一頁改過的每一步，不管改的是哪張表，照順序復原。 */
  const [steps, setSteps] = useState<{ table: string; undo: Change }[]>([])
  const [undoing, setUndoing] = useState(false)
  const refresh = () => setVersion((n) => n + 1)

  const page = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e!.contentRect.width))
    watch.observe(page.current!)
    return () => watch.disconnect()
  }, [])
  const small = width > 0 && width < SMALL, narrow = width > 0 && width < NARROW

  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(() => api.familyList(top.name, search, abort.signal).then((l) => { setList(l); setError('') }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) }), search ? 200 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, top.name, search, version])
  // 手機先挑；電腦右邊有位置，先打開第一筆。
  const id = chosen ?? (small || !width ? undefined : list?.rows[0]?.id)
  useEffect(() => {
    if (id === undefined) return setFamily(null)
    const abort = new AbortController()
    api.familyRows(top.name, id, abort.signal).then((f) => { setFamily(f); setError('') }, (e: Error) => { if (!abort.signal.aborted) { setFamily(null); setError(e.message) } })
    return () => abort.abort()
  }, [api, top.name, id, version])
  useEffect(() => { setAdding(null); setTab('') }, [top.name, id])
  useFresh([top.name, ...parts.map((p) => p.table.name)], refresh, { version })
  useEffect(() => {
    const sent = (e: Event) => { const { count, some } = (e as CustomEvent<ProposedDetail>).detail; setNotice({ text: sentText(count, some, undefined), undo: some }) }
    addEventListener(PROPOSED, sent)
    return () => removeEventListener(PROPOSED, sent)
  }, [])

  const record = (table: string, undo: Change | null) => {
    if (!undo) return
    recordFor(db, table, undo)
    setSteps((s) => [...s, { table, undo }])
  }
  const edit: Edit = async (table, change, done) => {
    if (!('update' in change)) return false
    setError('')
    try {
      const { undo, skipped, proposed } = await api.change(table.name, change)
      refresh()
      if (skipped) { setError('沒有存：同事剛改過這一格，已換成最新的內容。'); return false }
      record(table.name, undo)
      if (!proposed) setNotice({ text: `已存：${done}`, undo: !!undo })
      return true
    } catch (e) { setError(`沒有儲存：${(e as Error).message}`); return false }
  }
  const last = steps.at(-1)
  const undo = async () => {
    if (!last || undoing) return
    setUndoing(true)
    setNotice(null)
    try {
      await api.change(last.table, { ...last.undo, revive: true, back: true })
      setNotice({ text: `已復原「${last.table}」剛才的修改`, undo: false })
    } catch (e) { setError(`沒有復原：${(e as Error).message}`) }
    // 復原不了的那一步也拿掉，不然會一直卡在同一步。
    forgetChange(db, last.table, last.undo)
    setSteps((s) => s.slice(0, -1))
    setUndoing(false)
    refresh()
  }

  const go = (row: string | undefined) => { location.hash = togetherHref(db, top.name, row); setPicking(false) }
  const current = family?.row.id === id ? family : null
  /** 名稱寫在標題，直接改標題就好。 */
  const name = top.fields.find((f) => f.name === top.labelField && !f.primaryKey), facts = shownFields(top).filter((f) => f !== name)
  const title = current && rowTitle(top, current.row)

  /** 新增時先連好：直接連到這一筆的填這一筆，隔一層而且只有一筆可以連的也填好。 */
  const presetOf = (table: Table): { preset: Record<string, CellValue>; labels: Record<string, string | null> } => {
    const link = parts.find((p) => p.table.name === table.name)?.links.find((l) => !l.field.readonly)
    if (!link || !current) return { preset: {}, labels: {} }
    const above = link.to === top.name ? [current.row] : current.parts.find((p) => p.table === link.to)?.rows ?? []
    const parent = tables.find((t) => t.name === link.to)!, only = above.length === 1 ? above[0]! : null
    return only ? { preset: { [link.field.name]: only.id! }, labels: { [link.field.name]: rowTitle(parent, only) } } : { preset: {}, labels: {} }
  }

  const cell = (table: Table, f: Field, row: Row) => (
    <At table={table.name} row={row.id}>{table.can.update && !f.readonly ? <EditCell key={`${row.id} ${f.name}`} table={table} field={f} row={row} onEdit={edit} /> : <span className="edit-fixed"><Cell field={f} row={row} terms={[]} due={false} /></span>}</At>
  )
  const card = (table: Table, fields: Field[], row: Row) => (
    <dl key={row.id} className="family-card">{fields.map((f) => <div key={f.name} data-label={f.name === table.labelField || undefined}><dt>{f.name}</dt><dd>{cell(table, f, row)}</dd></div>)}</dl>
  )
  const section = ({ table }: { table: Table }) => {
    const part = current!.parts.find((p) => p.table === table.name)
    if (!part) return null
    // 直接連到這一筆的那一欄，每一列都一樣，不用再寫。
    const link = parts.find((p) => p.table.name === table.name)!.links, same = link.length === 1 && link[0]!.to === top.name && link[0]!.field.kind === 'link' ? link[0]!.field.name : null
    const fields = labelFirst(table, shownFields(table).filter((f) => f.name !== same))
    return (
      <section key={table.name} aria-label={table.name}>
        {!small && <header><h2>{table.name}</h2><span className="hint">{part.total.toLocaleString()}</span><a className="link" href={tableHref(db, table.name)}>打開整張表</a></header>}
        {part.rows.length > 0 && (small ? part.rows.map((r) => card(table, fields, r)) : (
          <div className="family-scroll"><table>
            <thead><tr>{fields.map((f) => <th key={f.name} className={f.kind === 'number' ? 'num' : undefined}>{f.name}</th>)}</tr></thead>
            <tbody>{part.rows.map((r) => <tr key={r.id}>{fields.map((f) => <td key={f.name} data-kind={f.kind} className={f.kind === 'number' ? 'num' : undefined}>{cell(table, f, r)}</td>)}</tr>)}</tbody>
          </table></div>
        ))}
        {part.total > part.rows.length && <Hint>只列最近的 {part.rows.length} 筆，其他的請打開整張表。</Hint>}
        {table.can.insert ? <button className="link" onClick={() => setAdding(table)}>＋ 新增{bareName(table.name)}</button> : !part.total && <Hint>還沒有資料。</Hint>}
      </section>
    )
  }

  const picker = (
    <nav className="family-list" aria-label={`挑一筆${top.name}`}>
      {tops.length > 1 ? <select aria-label="從哪張表開始" value={top.name} onChange={(e) => { setSearch(''); location.hash = togetherHref(db, e.target.value) }}>{tops.map((t) => <option key={t.name} value={t.name}>依{bareName(t.name)}看</option>)}</select> : <h2>{top.name}</h2>}
      <input type="search" aria-label="找" placeholder={`找${[top, ...parts.map((p) => p.table)].slice(0, 2).map((t) => bareName(t.name)).join('或')}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul>{list?.rows.map((r) => (
        <li key={r.id}><button aria-current={r.id === id ? 'true' : undefined} onClick={() => go(r.id)}>{r.label || `#${r.id}`}<small>{parts.slice(0, 2).map((p, i) => <span key={p.table.name}>{bareName(p.table.name)} {r.counts[i]!.toLocaleString()}</span>)}</small></button></li>
      ))}</ul>
      {list && !list.rows.length && <Hint>{search ? `沒有找到「${search}」。` : '還沒有資料。'}</Hint>}
      {list && list.total > list.rows.length && <Hint>還有 {(list.total - list.rows.length).toLocaleString()} 筆，打幾個字找。</Hint>}
    </nav>
  )
  const closeAdding = useCallback(() => setAdding(null), [])
  const start = adding && presetOf(adding)
  const tabs = [top.name, ...parts.map((p) => p.table.name)], at = tabs.includes(tab) ? tab : top.name

  return (
    <div className="family" ref={page} data-narrow={narrow || undefined} data-small={small || undefined}>
      {(small ? id === undefined : !narrow) && picker}
      {(!small || id !== undefined) && <div className="family-page">
        {small ? <button className="link" onClick={() => go(undefined)}>‹ {top.name}</button>
          : narrow && <div className="anchor"><button aria-expanded={picking} onClick={() => setPicking(!picking)}>換一筆{top.name} ▾</button>{picking && <div className="family-drop">{picker}</div>}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {current && <>
          <header className="family-title"><h1>{name ? cell(top, name, current.row) : title}</h1><button className="link" disabled={!last || undoing} onClick={undo}>↶ 復原</button></header>
          {small && <div className="family-tabs" role="tablist">{tabs.map((t) => <button key={t} role="tab" aria-selected={t === at} onClick={() => setTab(t)}>{t}{t !== top.name && ` ${current.parts.find((p) => p.table === t)?.total ?? 0}`}</button>)}</div>}
          {small ? at === top.name && facts.length > 0 && card(top, facts, current.row)
            : <dl className="family-facts">{facts.map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{cell(top, f, current.row)}</dd></div>)}</dl>}
          {parts.filter((p) => !small || p.table.name === at).map(section)}
          <a className="link family-more" href={linkTo(db, top.name, current.row.id!)}>留言、修改紀錄</a>
        </>}
      </div>}
      {adding && start && current && (
        <RecordPanel key={adding.name} table={adding} row={null} manager={manager} preset={start.preset} presetLabels={start.labels} link={() => ''} onDelete={() => {}} onRevert={() => {}} onClose={closeAdding}
          onSave={async (values) => {
            const made = await api.insert(adding.name, values)
            refresh()
            if (!made.id) return
            record(adding.name, { remove: [made.id] })
            setNotice({ text: `已新增「${rowTitle(adding, made)}」`, undo: true })
          }} />
      )}
      {notice && <p className="toast" role="status">{notice.text}{notice.undo && last && <button className="link" onClick={undo}>復原</button>}<button className="link" aria-label="關閉訊息" onClick={() => setNotice(null)}>✕</button></p>}
    </div>
  )
}
