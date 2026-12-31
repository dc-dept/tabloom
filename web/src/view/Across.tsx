import { Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { type Condition, type Field, type Filter, type RollupOp, type Table } from '../../../shared/types.ts'
import { anchorOf, canGroupBy, columnField, columnSource, columnTitle, complete, dropColumns, seenAcross, statOps, type AcrossColumn, type AcrossConfig, type AcrossGroup, type AcrossPage, type AcrossRow } from '../../../shared/view/across.ts'
import { AcrossFieldsDialog, rowText } from './AcrossFields.tsx'
import { useApi } from '../api.ts'
import { NameDialog } from '../ui/dialogs.tsx'
import { excelFrom, saveFile } from '../ui/files.ts'
import { useOrigin } from './origin.ts'
import { FieldChoices, Filters } from './Filters.tsx'
import { conditionText, groupText, sortLabel, totalLabel, totalText } from '../ui/format.ts'
import { Cell, RowMenu } from './Grid.tsx'
import type { LayoutProps } from './layout.ts'
import { partsOf } from '../../../shared/access/seen.ts'
import { useCards } from '../ui/phone.ts'
import { linkTo } from '../ui/place.ts'
import { Dialog, Popover } from '../ui/ui.tsx'
import { LinkedTables } from '../row/ValueInput.tsx'

const PAGE = 100

/** 一欄要用到的：field 的名稱是它的 id，shown 用原本欄位的名稱，才知道哪些是編號、要不要加逗點。 */
interface Shown { column: AcrossColumn; field: Field; shown: Field; title: string; /** 條件的選單裡的名稱，不會重複。 */ named: Field; source: Table; /** 點下去打開哪張表的那一筆。 */ opens: string }

type Asking = { type: 'fields' } | { type: 'name' | 'only'; column: AcrossColumn }

export function Across({ table, tables, query, name, onConfig, dirty }: LayoutProps) {
  const api = useApi(), origin = useOrigin(), { db } = useContext(LinkedTables), cards = useCards()
  const base = table.name, { version } = query
  const config = useMemo(() => seenAcross(tables, base, query.config.across ?? { rows: [], columns: [], match: 'all', filters: [], sorts: [] }), [tables, base, query.config.across])
  const [tool, setTool] = useState<'filter' | 'sort' | 'group' | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [typed, setTyped] = useState(''), [search, setSearch] = useState('')
  const [error, setError] = useState(''), [said, setSaid] = useState('')
  useEffect(() => { const timer = setTimeout(() => setSearch(typed.trim()), 250); return () => clearTimeout(timer) }, [typed])
  const closeMenu = useCallback(() => setMenu(null), [])
  const set = (patch: Partial<AcrossConfig>) => onConfig({ across: { ...config, ...patch } })

  const shown = useMemo(() => {
    const titles = new Set<string>()
    return config.columns.map((column): Shown => {
      const field = columnField(tables, base, column)!, found = columnSource(tables, base, column)!, title = columnTitle(tables, base, config.columns, column)
      let unique = title
      for (let n = 2; titles.has(unique); n++) unique = `${title} ${n}`
      titles.add(unique)
      const from = column.op ? anchorOf(tables, base, config.rows, column.path) : column.path
      return { column, field, title, named: { ...field, name: unique }, shown: { ...field, name: column.op === 'count' ? '筆數' : found.field!.name }, source: tables.find((t) => t.name === found.table.name)!, opens: from.at(-1)?.table ?? base }
    })
  }, [config, tables, base])
  const byId = (id: string) => shown.find((s) => s.column.id === id)!
  // 條件用看得懂的名稱挑，存的時候換回是哪一欄。
  const swap = (filters: Filter[], to: (name: string) => string): Filter[] => filters.map((f) => ({ ...f, field: to(f.field), ...(f.than && { than: { ...f.than, field: to(f.than.field) } }) }))
  const named = (id: string) => byId(id).named.name, idOf = (n: string) => shown.find((s) => s.named.name === n)!.column.id
  const usable = shown.filter((s) => s.field.kind !== 'masked'), groupable = shown.filter((s) => canGroupBy(s.column, s.field))

  const asked = useMemo(() => complete(config), [config])
  const key = JSON.stringify([asked, search])
  const [page, setPage] = useState<(AcrossPage & { key: string }) | null>(null)
  const [groups, setGroups] = useState<{ key: string; groups: AcrossGroup[]; count: number; repeated: string[] } | null>(null)
  const grouped = config.group !== undefined
  useEffect(() => {
    if (!asked.columns.length) return
    const abort = new AbortController()
    const fail = (e: Error) => { if (!abort.signal.aborted) setError(e.message) }
    api.across(base, { across: asked, search, limit: grouped ? 1 : PAGE, offset: 0 }, abort.signal).then((p) => { setPage({ ...p, key }); setError('') }, fail)
    if (grouped) api.acrossGroups(base, { across: asked, search, offset: 0 }, abort.signal).then((g) => setGroups({ ...g, key }), fail)
    return () => abort.abort()
  }, [api, base, key, version, grouped])
  const more = () => api.across(base, { across: asked, search, limit: PAGE, offset: page!.rows.length }).then((p) => setPage((was) => (was?.key === key ? { ...was, rows: [...was.rows, ...p.rows] } : was)), (e: Error) => setError(e.message))
  const moreGroups = () => api.acrossGroups(base, { across: asked, search, offset: groups!.groups.length }).then((g) => setGroups((was) => (was?.key === key ? { ...was, groups: [...was.groups, ...g.groups] } : was)), (e: Error) => setError(e.message))

  const move = (c: AcrossColumn, by: number) => { const i = config.columns.indexOf(c), columns = config.columns.toSpliced(i, 1); columns.splice(i + by, 0, c); set({ columns }) }
  const total = (id: string, op: RollupOp | null) => { const { [id]: _, ...rest } = config.totals ?? {}; set({ totals: op ? { ...rest, [id]: op } : rest }) }
  const sortBy = (id: string, desc: boolean) => set({ sorts: [{ field: id, desc }] })
  const download = () => {
    setSaid('')
    api.exportAcross(base, asked, search).then(async (csv) => {
      const blob = await excelFrom(csv, shown.map((s) => s.shown), await origin(table, { view: { name }, said: asked.filters.length ? conditionText({ match: asked.match, filters: swap(asked.filters, named) }, shown.map((s) => s.named)) : '', search, also: shown.map((s) => s.source) }))
      setSaid(`已下載「${saveFile(blob, `${name}${asked.filters.length || search ? '（篩選後）' : ''}.${blob === csv ? 'csv' : 'xlsx'}`)}」`)
    }, (e: Error) => setError(e.message))
  }

  const open = (s: Shown, row: AcrossRow) => { const id = row.ids[s.column.id]; return id ? linkTo(db, s.opens, id) : undefined }
  const visit = (href: string, e: React.MouseEvent) => {
    if ((e.target as Element).closest('a') || getSelection()?.toString()) return
    // 還沒存的樣子不能因為打開一筆就不見。
    if (dirty || e.ctrlKey || e.metaKey) window.open(href, '_blank', 'noreferrer')
    else location.hash = new URL(href).hash
  }
  const cell = (s: Shown, row: AcrossRow) => <Cell field={s.shown} row={{ id: null, values: { [s.shown.name]: row.values[s.column.id]! }, labels: s.column.id in row.labels ? { [s.shown.name]: row.labels[s.column.id]! } : {} }} terms={[]} due={false} />
  const totalOf = (s: Shown, totals: Record<string, string | null>) => {
    const { column: { id, op } } = s, chosen = config.totals?.[id]
    if (!chosen || !(id in totals)) return null
    const how = op && op !== 'count' ? op : op ? 'sum' : chosen
    return <><small>{totalLabel(how, s.field.kind)}</small> <strong>{totalText(s.shown, how, totals[id])}</strong></>
  }

  const lines = (rows: AcrossRow[], before?: AcrossRow) => rows.map((row, i) => {
    const last = rows[i - 1] ?? before
    return (
      <tr key={i}>
        {shown.map((s) => {
          const href = open(s, row), id = row.ids[s.column.id]
          return (
            <td key={s.column.id} data-kind={s.field.kind} data-same={(config.rows.length > 0 && !!id && last?.ids[s.column.id] === id && s.opens !== config.rows.at(-1)!.table) || undefined} data-opens={!!href || undefined}
              title={href && `打開「${s.opens}」裡的這一筆`} onClick={href ? (e) => visit(href, e) : undefined}>
              {cell(s, row)}{href && <a className="goto" href={href} target={dirty ? '_blank' : undefined} rel="noreferrer" tabIndex={-1} aria-label={`打開「${s.opens}」裡的這一筆`} />}
            </td>
          )
        })}
      </tr>
    )
  })
  /** 和上一筆是同一筆專案、同一個客戶的，不再寫一次。 */
  const cardOf = (row: AcrossRow, i: number, all: AcrossRow[]) => {
    const again = (s: (typeof shown)[number]) => config.rows.length > 0 && !!row.ids[s.column.id] && all[i - 1]?.ids[s.column.id] === row.ids[s.column.id] && s.opens !== config.rows.at(-1)!.table
    const same = again(shown[0]!), [first, ...rest] = shown, href = open(first!, row)
    return (
      <li className="card" key={i} data-again={same || undefined}>
        {same ? null : href ? <a className="card-title" href={href} target={dirty ? '_blank' : undefined} rel="noreferrer">{cell(first!, row) ?? '未命名'}</a> : <strong>{cell(first!, row)}</strong>}
        <dl>{rest.filter((s) => !again(s) && row.values[s.column.id] !== null).map((s) => { const to = open(s, row); return <div className="pair" key={s.column.id}><dt>{s.title}</dt><dd onClick={to ? (e) => visit(to, e) : undefined}>{cell(s, row)}</dd></div> })}</dl>
      </li>
    )
  }
  const groupField = config.group !== undefined ? byId(config.group) : null
  const label = (g: AcrossGroup) => groupText(groupField!.shown, g.key, g.label)
  const ready = grouped ? groups?.key === key : page?.key === key
  const unit = config.rows.length ? '列' : '筆'
  const limited = [...new Set([table, ...config.columns.flatMap((c) => c.path.map((p) => tables.find((t) => t.name === p.table)!))])].filter((t) => t && (t.limit || t.partial || partsOf(t, tables).length > 0))

  const tab = (t: NonNullable<typeof tool>, text: string, n: number, inside: ReactNode) => (
    <div className="anchor">
      <button className="tool" data-active={n > 0} aria-expanded={tool === t} onClick={() => setTool(tool === t ? null : t)}>{text}{n > 0 && <span className="count">{n}</span>}</button>
      {tool === t && <Popover stay onClose={() => setTool(null)} className="wide">{inside}</Popover>}
    </div>
  )
  const unsorted = usable.filter((s) => !config.sorts.some((x) => x.field === s.column.id))
  const [opened, setOpened] = useState(false)
  const picked = menu && shown.find((s) => s.column.id === menu.id)

  return (
    <div className="across">
      <div className="toolbar" data-more={opened || undefined}>
        {cards && <button className="tool more-tools" aria-expanded={opened} onClick={() => setOpened(!opened)}>{opened ? '收起工具' : '其他工具'}</button>}
        <button className="tool" data-guide="across-fields" onClick={() => setAsking({ type: 'fields' })}>挑欄位</button>
        {tab('filter', '篩選', config.filters.length, <Filters text="只看符合條件的。依哪一欄？" fields={usable.map((s) => s.named)} value={{ match: config.match, filters: swap(config.filters, named) }} onChange={({ match, filters }) => set({ match, filters: swap(filters, idOf) })} />)}
        {tab('sort', '排序', config.sorts.length, <>
          {!config.sorts.length && <FieldChoices text="依哪一欄排？" fields={usable.map((s) => s.named)} onPick={(f) => set({ sorts: [{ field: idOf(f.name), desc: f.kind === 'number' }] })} />}
          {config.sorts.map((s, i) => (
            <div className="condition sort" key={s.field}>
              <select aria-label="欄位" value={s.field} onChange={(e) => set({ sorts: config.sorts.with(i, { ...s, field: e.target.value }) })}>{[byId(s.field), ...unsorted].map((x) => <option key={x.column.id} value={x.column.id}>{x.title}</option>)}</select>
              <select aria-label="方向" value={String(s.desc)} onChange={(e) => set({ sorts: config.sorts.with(i, { ...s, desc: e.target.value === 'true' }) })}>{[false, true].map((d) => <option key={String(d)} value={String(d)}>{sortLabel(byId(s.field).field.kind, d)}</option>)}</select>
              <button className="icon" aria-label="移除排序" onClick={() => set({ sorts: config.sorts.toSpliced(i, 1) })}>✕</button>
            </div>
          ))}
          {config.sorts.length > 0 && unsorted.length > 0 && <button className="link" onClick={() => set({ sorts: [...config.sorts, { field: unsorted[0]!.column.id, desc: false }] })}>＋ 再加一個排序</button>}
        </>)}
        {tab('group', '分組', grouped ? 1 : 0, groupField ? <>
          <label className="match">依<select aria-label="分組的欄位" value={config.group} onChange={(e) => set({ group: e.target.value })}>{groupable.map((s) => <option key={s.column.id} value={s.column.id}>{s.title}</option>)}</select></label>
          <button className="link" onClick={() => { set({ group: undefined }); setTool(null) }}>取消分組</button>
        </> : <FieldChoices text="把相同內容的排在一起，看每組多少。依哪一欄？" fields={groupable.map((s) => s.named)} onPick={(f) => set({ group: idOf(f.name) })} />)}
        <button className="tool" data-use="download" disabled={!shown.length} onClick={download}>⤓ 下載 Excel 檔</button>
        <input type="search" className="search" placeholder="搜尋這個畫面" aria-label="搜尋這個畫面" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!shown.length ? <div className="empty"><h2>還沒有挑欄位</h2><button className="primary" onClick={() => setAsking({ type: 'fields' })}>挑欄位</button></div>
        : cards ? (
          <div className="cards" data-loading={!ready || undefined}>
            {!grouped && page && <ul>{page.rows.map(cardOf)}</ul>}
            {grouped && groups && groups.groups.map((g) => <Group key={`${key}${g.key}`} {...{ base, asked, search, version, group: g }} render={(open, rows, toggle, next) => (
              <section className="card-group"><button className="group-label" aria-expanded={open} onClick={toggle}>{open ? '▾' : '▸'} {label(g)}<span className="hint">{g.count.toLocaleString()} {unit}</span></button>
                <p className="card-totals">{shown.map((s) => { const t = totalOf(s, g.totals); return t && <span key={s.column.id}>{s.title} {t}　</span> })}</p>
                {open && <ul>{rows?.map(cardOf)}</ul>}{next}</section>
            )} />)}
            {page && <p className="card-totals">{shown.map((s) => { const t = totalOf(s, page.totals); return t && <span key={s.column.id}>{s.title} {t}　</span> })}</p>}
          </div>
        ) : (
          <div className="grid" tabIndex={0} aria-label={name} data-loading={!ready || undefined}>
            <table>
              <colgroup>{shown.map((s) => <col key={s.column.id} style={{ width: widthOf(s) }} />)}</colgroup>
              <thead><tr>{shown.map((s) => {
                const sort = config.sorts.find((x) => x.field === s.column.id)
                return <th key={s.column.id} data-kind={s.field.kind} title={[base, ...s.column.path.map((p) => p.table), s.shown.name].join(' › ')}>
                  <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ id: s.column.id, x: r.left, y: r.bottom + 2 }) }}><span className="ellipsis">{s.title}</span>{sort && <span className="hint">{sort.desc ? '↓' : '↑'}</span>}<span className="caret" aria-hidden>▾</span></button></th>
              })}</tr></thead>
              {!grouped && page && <tbody>{lines(page.rows)}</tbody>}
              {grouped && groups && <tbody>{groups.groups.map((g) => <Group key={`${key}${g.key}`} {...{ base, asked, search, version, group: g }} render={(open, rows, toggle, next) => (
                <Fragment><tr className="group">{shown.map((s, i) => <td key={s.column.id} data-kind={i ? s.field.kind : undefined}>{i ? null : <button className="across-group" aria-expanded={open} onClick={toggle}><span aria-hidden>{open ? '▾' : '▸'}</span> <strong>{label(g)}</strong> <span className="hint">{g.count.toLocaleString()} {unit}</span></button>}{totalOf(s, g.totals)}</td>)}</tr>
                  {open && rows && lines(rows)}{open && next && <tr><td colSpan={shown.length}>{next}</td></tr>}</Fragment>
              )} />)}</tbody>}
              {page && Object.keys(page.totals).length > 0 && <tfoot><tr>{shown.map((s) => <td key={s.column.id} data-kind={s.field.kind}>{totalOf(s, page.totals)}</td>)}</tr></tfoot>}
            </table>
            {ready && page?.total === 0 && <p className="empty">{asked.filters.length || search ? '沒有符合條件的資料。' : '還沒有資料。'}</p>}
          </div>
        )}
      <footer className="status">
        <span role="status">{page && ready ? <>共 {page.total.toLocaleString()} {unit}{config.rows.length > 0 && `，一列是${rowText(base, config.rows)}`}
          {config.rows.length > 0 && Object.keys(page.totals).length > 0 && '。合計裡同一筆只算一次'}
          {grouped && groups!.repeated.length > 0 && `。${groups!.repeated.map((id) => `「${byId(id)?.title}」`).join('')}有同一筆出現在好幾組，各組加起來會比合計多`}
          {limited.length > 0 && <span className="hint">。只算你看得到的資料</span>}</> : shown.length ? '讀取中…' : ''}{said && <span className="hint">　{said}</span>}</span>
        {!grouped && page && ready && page.rows.length < page.total && <button className="link" onClick={() => { void more() }}>再看 {Math.min(PAGE, page.total - page.rows.length)} {unit}（已看到 {page.rows.length.toLocaleString()}）</button>}
        {grouped && ready && groups!.groups.length < groups!.count && <button className="link" onClick={() => { void moreGroups() }}>再看其他組（共 {groups!.count.toLocaleString()} 組）</button>}
      </footer>

      {menu && picked && (() => {
        const { column: c, field, source } = picked, i = config.columns.indexOf(c), chosen = config.totals?.[c.id]
        const item = (text: string, run: () => void) => <button key={text} onClick={() => { closeMenu(); run() }}>{text}</button>
        return (
          <RowMenu x={menu.x} y={menu.y} onClose={closeMenu}>
            {field.kind !== 'masked' && [false, true].map((d) => item(`${sortLabel(field.kind, d)}排`, () => sortBy(c.id, d)))}
            {canGroupBy(c, field) && config.group !== c.id && item('依這一欄分組', () => set({ group: c.id }))}
            {c.op ? item(chosen ? '不用合計' : '在最下面加上合計', () => total(c.id, chosen ? null : c.op === 'count' ? 'sum' : c.op as RollupOp))
              : <>{statOps(columnSource(tables, base, c)!.field!).filter((op) => op !== chosen).map((op) => item(`最下面寫${totalLabel(op, field.kind)}`, () => total(c.id, op)))}{chosen && item('不用合計', () => total(c.id, null))}</>}
            {c.op && item(c.only?.filters.length ? '改只算哪些' : `只算某些「${source.name}」`, () => setAsking({ type: 'only', column: c }))}
            {item('改這一欄的名稱', () => setAsking({ type: 'name', column: c }))}
            {i > 0 && item('往左移', () => move(c, -1))}
            {i < shown.length - 1 && item('往右移', () => move(c, 1))}
            {item('拿掉這一欄', () => onConfig({ across: dropColumns(config, (x) => x.id === c.id) }))}
          </RowMenu>
        )
      })()}
      {asking?.type === 'fields' && <AcrossFieldsDialog table={table} tables={tables} value={config} onClose={() => setAsking(null)} onDone={(across) => onConfig({ across })} />}
      {asking?.type === 'name' && <NameDialog title="這一欄的名稱" action="改名稱" hint="只改這個畫面上的名稱，原本的表不變。" initial={byId(asking.column.id).title} onClose={() => setAsking(null)}
        onSubmit={async (title) => set({ columns: config.columns.map((c) => (c.id === asking.column.id ? { ...c, title: title.trim() } : c)) })} />}
      {asking?.type === 'only' && <OnlyDialog source={byId(asking.column.id).source} value={asking.column.only ?? { match: 'all', filters: [] }} onClose={() => setAsking(null)}
        onDone={(only) => set({ columns: config.columns.map((c) => { if (c.id !== asking.column.id) return c; const { only: _, ...rest } = c; return only.filters.length ? { ...rest, only } : rest }) })} />}
    </div>
  )
}

const widthOf = ({ field, title }: Shown) => Math.max(['number', 'date', 'checkbox'].includes(field.kind) ? 118 : field.kind === 'select' ? 130 : field.kind === 'longtext' ? 240 : 170, Math.min(260, title.length * 14 + 46))

function OnlyDialog({ source, value, onClose, onDone }: { source: Table; value: Condition; onClose: () => void; onDone: (only: Condition) => void }) {
  const [only, setOnly] = useState(value)
  return (
    <Dialog title={`只算哪些「${source.name}」`} wide onClose={onClose}>
      <Filters text="依哪一欄？" fields={source.fields.filter((f) => f.kind !== 'masked')} value={only} onChange={setOnly} />
      <div className="actions"><button onClick={onClose}>取消</button><button className="primary" onClick={() => { onDone(only); onClose() }}>完成</button></div>
    </Dialog>
  )
}

/** 一組；打開才讀裡面的。 */
function Group({ base, asked, search, version, group, render }: { base: string; asked: AcrossConfig; search: string; version: number; group: AcrossGroup; render: (open: boolean, rows: AcrossRow[] | null, toggle: () => void, more: ReactNode) => ReactNode }) {
  const api = useApi()
  const [open, setOpen] = useState(false), [rows, setRows] = useState<AcrossRow[] | null>(null), [error, setError] = useState('')
  const read = (offset: number, limit: number) => api.across(base, { across: { ...asked, totals: {} }, search, inside: { key: group.key }, offset, limit }).then((p) => p.rows)
  useEffect(() => {
    if (!open) return
    let live = true
    read(0, Math.max(PAGE, Math.min(500, rows?.length ?? 0))).then((r) => { if (live) { setRows(r); setError('') } }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [open, version])
  const next = error ? <span className="error" role="alert">{error}</span> : open && rows && rows.length < group.count
    ? <button className="link" onClick={() => { read(rows.length, PAGE).then((r) => setRows([...rows, ...r]), (e: Error) => setError(e.message)) }}>這一組再看 {Math.min(PAGE, group.count - rows.length)} 列</button> : null
  return render(open, rows, () => setOpen(!open), next)
}
