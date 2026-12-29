import { useMemo, useState } from 'react'
import { canChartTotal, emptyConfig, isBorrowed, type Field, type RollupOp, type Table } from '../../shared/types.ts'
import { columnSource, columnTitle, dropColumns, fits, linkOf, manyPart, MAX_COLUMNS, MAX_STEPS, samePath, seenAcross, startsWith, statOps, type AcrossColumn, type AcrossConfig, type StatOp, type Step } from '../../shared/across.ts'
import { useApi } from './api.ts'
import { OnlyMe, useAction } from './dialogs.tsx'
import { fieldIcon, titleField, totalLabel } from './format.ts'
import { isMoney, isTotal } from './names.ts'
import { Dialog } from './ui.tsx'

// 跨表畫面挑欄位：從一張表開始，每一個連結都能再打開，往下一張表走。

export interface Place { step: Step; table: Table; many: boolean; name: string; hint: string }

/** 存起來再讀出來，內容的順序可能不同，不能直接整個拿來比。 */
const pathKey = (path: Step[]) => JSON.stringify(path.map((s) => [s.table, s.link, !!s.back]))

/** 從這裡可以再走到哪裡。剛走過來的那個連結不再走回去。 */
export function placesFrom(tables: Table[], base: string, path: Step[]): Place[] {
  if (path.length >= MAX_STEPS) return []
  const at = path.at(-1)?.table ?? base, last = path.at(-1), before = path.at(-2)?.table ?? base
  const table = tables.find((t) => t.name === at)
  const returning = (s: Step) => !!last && s.link === last.link && !s.back === !!last.back && s.table === before
  const ahead = (table?.fields ?? []).flatMap((f): Place[] => {
    const to = tables.find((t) => t.name === f.linkTable), step = { table: f.linkTable!, link: f.name }
    if (!to?.primaryKey || !linkOf(tables, at, step) || returning(step)) return []
    return [{ step, table: to, many: f.kind === 'links', name: f.name, hint: f.kind === 'links' ? `好幾筆「${to.name}」` : to.name === f.name ? '' : `在「${to.name}」` }]
  })
  const behind = tables.flatMap((from) => {
    const links = from.primaryKey ? from.fields.filter((f) => f.linkTable === at && !isBorrowed(f) && (f.kind === 'link' || f.kind === 'links')) : []
    return links.flatMap((f): Place[] => {
      const step: Step = { table: from.name, link: f.name, back: true }
      return returning(step) ? [] : [{ step, table: from, many: true, name: from.name, hint: `好幾筆${links.length > 1 || from.name === at ? `，用「${f.name}」連到這裡的` : ''}` }]
    })
  })
  return [...ahead, ...behind]
}

/** 一列要展開到哪裡：直接挑了哪一層的內容，就展開到那一層。 */
const rowsFor = (tables: Table[], base: string, columns: AcrossColumn[]) =>
  columns.filter((c) => !c.op).map((c) => manyPart(tables, base, c.path)).reduce<Step[]>((far, p) => (p.length > far.length ? p : far), [])

/** 換了欄位之後，一列是什麼跟著變；用不到的條件也拿掉。 */
export function withColumns(tables: Table[], base: string, config: AcrossConfig, columns: AcrossColumn[]): AcrossConfig {
  const rows = rowsFor(tables, base, columns)
  return dropColumns({ ...config, columns, rows }, (c) => !fits(tables, base, rows, c))
}

const newId = (columns: AcrossColumn[]) => { for (let n = columns.length + 1; ; n++) if (!columns.some((c) => c.id === `c${n}`)) return `c${n}` }
/** 加一欄；金額這類的順便加總。 */
export function addColumn(tables: Table[], base: string, config: AcrossConfig, column: Omit<AcrossColumn, 'id'>): AcrossConfig {
  const id = newId(config.columns), { field } = columnSource(tables, base, { id, ...column }) ?? {}
  const sum = column.op ? column.op === 'count' || column.op === 'sum' : field && canChartTotal(field) && (isMoney(field) || isTotal(field)) && !/單價|費率/.test(field.name) && statOps(field).includes('sum')
  return withColumns(tables, base, { ...config, ...(sum && { totals: { ...config.totals, [id]: 'sum' } }) }, [...config.columns, { id, ...column }])
}

/** 一列是什麼，用一句話說。 */
export function rowText(base: string, rows: Step[]) {
  const last = rows.at(-1)
  return last ? `一筆「${last.table}」` : `一筆「${base}」`
}

export function AcrossFields({ table, tables, value: config, onChange }: { table: Table; tables: Table[]; value: AcrossConfig; onChange: (config: AcrossConfig) => void }) {
  const base = table.name, { columns, rows } = config
  const [find, setFind] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(columns.flatMap((c) => c.path.map((_, i) => pathKey(c.path.slice(0, i + 1))))))
  /** 看統計還是一筆一列，記在會變成好幾筆的那一層。 */
  const [modes, setModes] = useState<Record<string, 'each' | 'stat'>>({})
  const full = columns.length >= MAX_COLUMNS
  const plain = (path: Step[], field: string) => columns.find((c) => !c.op && c.field === field && samePath(c.path, path))
  const stat = (path: Step[], field?: string) => columns.find((c) => c.op && c.field === field && samePath(c.path, path))
  const drop = (c: AcrossColumn) => onChange(withColumns(tables, base, config, columns.filter((x) => x !== c)))
  const add = (column: Omit<AcrossColumn, 'id'>) => onChange(addColumn(tables, base, config, column))
  const toggle = (path: Step[], field: string) => { const has = plain(path, field); if (has) drop(has); else add({ path, field }) }

  const box = (path: Step[], f: Field) => (
    <label className="toggle" key={f.name}><input type="checkbox" checked={!!plain(path, f.name)} disabled={full && !plain(path, f.name)} onChange={() => toggle(path, f.name)} />
      <span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span>{f.name}</label>
  )
  const usable = (t: Table) => t.fields.filter((f) => !(f.primaryKey && f.readonly) || t.labelField === f.name)

  const stats = (path: Step[], t: Table) => {
    const count = stat(path)
    return (
      <div className="across-fields">
        <label className="toggle"><input type="checkbox" checked={!!count} disabled={full && !count} onChange={() => (count ? drop(count) : add({ path, op: 'count' }))} />有幾筆</label>
        {usable(t).filter((f) => statOps(f).length).map((f) => {
          const has = stat(path, f.name), ops = statOps(f)
          return (
            <div className="across-stat" key={f.name}>
              <label className="toggle"><input type="checkbox" checked={!!has} disabled={full && !has} onChange={() => (has ? drop(has) : add({ path, field: f.name, op: ops.includes('sum') ? 'sum' : 'max' }))} />
                <span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span>{f.name}</label>
              {has && <select aria-label={`「${f.name}」怎麼算`} value={has.op} onChange={(e) => {
                const op = e.target.value as StatOp
                onChange({ ...config, columns: columns.map((c) => (c === has ? { ...c, op } : c)), totals: { ...config.totals, [has.id]: op as RollupOp } })
              }}>{ops.map((op) => <option key={op} value={op}>{totalLabel(op, f.kind)}</option>)}</select>}
            </div>
          )
        })}
      </div>
    )
  }

  const place = (path: Step[], p: Place) => {
    const next = [...path, p.step], key = pathKey(next), shown = open.has(key), many = manyPart(tables, base, next)
    const inside = columns.filter((c) => startsWith(c.path, next)).length
    // 已經依別的展開時，這裡只能看統計；兩邊都展開會互相相乘。
    const other = many.length > 0 && !startsWith(rows, many) && !startsWith(many, rows)
    const at = pathKey(many), mode = !many.length ? 'each' : other ? 'stat' : modes[at] ?? (columns.some((c) => c.op && samePath(manyPart(tables, base, c.path), many)) && !startsWith(rows, many) ? 'stat' : 'each')
    const lost = other ? columns.filter((c) => !fits(tables, base, many, c)) : []
    return (
      <li key={key}>
        <button type="button" className="across-place" aria-expanded={shown} onClick={() => setOpen((was) => { const now = new Set(was); if (!now.delete(key)) now.add(key); return now })}>
          <span aria-hidden>{shown ? '▾' : '▸'}</span><strong>{p.name}</strong><span className="hint">{p.hint}</span>{inside > 0 && <span className="count">{inside}</span>}
        </button>
        {shown && (
          <div className="across-inside">
            {p.many && !other && (
              <div className="across-mode" role="radiogroup" aria-label={`「${p.name}」怎麼放`}>
                <label className="toggle"><input type="radio" checked={mode === 'each'} onChange={() => setModes({ ...modes, [at]: 'each' })} />每一筆「{p.table.name}」一列</label>
                <label className="toggle"><input type="radio" checked={mode === 'stat'} onChange={() => { setModes({ ...modes, [at]: 'stat' }); if (startsWith(rows, many)) onChange(withColumns(tables, base, config, columns.filter((c) => c.op || !startsWith(c.path, many)))) }} />只看統計，例如有幾筆、合計</label>
              </div>
            )}
            {p.many && other && (
              <p className="hint">現在是{rowText(base, rows)}一列，所以這裡看的是統計。
                <button type="button" className="link" onClick={() => onChange(addColumn(tables, base, withColumns(tables, base, config, columns.filter((c) => !lost.includes(c))), { path: next, field: titleField(p.table) ?? usable(p.table)[0]!.name }))}>改成一筆「{p.table.name}」一列{lost.length > 0 && `（會拿掉 ${lost.length} 欄）`}</button></p>
            )}
            {mode === 'stat' ? stats(next, p.table) : <div className="across-fields">{usable(p.table).map((f) => box(next, f))}</div>}
            {branches(next)}
          </div>
        )}
      </li>
    )
  }
  const branches = (path: Step[]) => {
    const places = placesFrom(tables, base, path)
    return places.length > 0 && <ul className="across-places">{places.map((p) => place(path, p))}</ul>
  }

  /** 走得到的地方，近的在前；繞回走過的表就不再往下。 */
  const reach = useMemo(() => {
    const all: { path: Step[]; table: Table; names: string[] }[] = [{ path: [], table, names: [] }]
    for (let i = 0; i < all.length && all.length < 300; i++) {
      const { path, names } = all[i]!
      for (const p of placesFrom(tables, base, path)) if (p.table.name !== base && !path.some((s) => s.table === p.table.name)) all.push({ path: [...path, p.step], table: p.table, names: [...names, p.name] })
    }
    return all
  }, [tables, table, base])
  const wanted = find.trim().toLowerCase()
  const found = !wanted ? [] : reach.flatMap(({ path, table: t, names }) => {
    const many = manyPart(tables, base, path)
    return usable(t).filter((f) => f.name.toLowerCase().includes(wanted) || t.name.toLowerCase().includes(wanted)).map((f) => ({ path, names, field: f, ok: !many.length || startsWith(rows, many) || startsWith(many, rows), table: t }))
  }).slice(0, 40)

  return (
    <div className="across-pick">
      <ul className="across-picked" aria-label="已經挑的欄位">
        {columns.map((c) => <li key={c.id}>{columnTitle(tables, base, columns, c)}<button type="button" className="icon" aria-label={`拿掉「${columnTitle(tables, base, columns, c)}」`} onClick={() => drop(c)}>✕</button></li>)}
        {!columns.length && <li className="hint">還沒有挑欄位</li>}
      </ul>
      <p className="hint across-row-is" role="status">一列是{rowText(base, rows)}{rows.length > 0 && `。沒有「${rows.at(-1)!.table}」的「${base}」也會留一列`}</p>
      <input type="search" aria-label="找欄位" placeholder="找欄位，也找得到連過去的表" value={find} onChange={(e) => setFind(e.target.value)} />
      {wanted ? (
        <ul className="across-found">
          {found.map(({ path, names, field, ok, table: t }) => (
            <li key={JSON.stringify([path, field.name])}>
              <label className="toggle"><input type="checkbox" checked={!!plain(path, field.name)} disabled={!ok || (full && !plain(path, field.name))} onChange={() => toggle(path, field.name)} />
                <span>{field.name}<span className="hint">　{[base, ...names].join(' › ')}{!ok && `，這裡只能看統計，請從「${t.name}」裡挑`}</span></span></label>
            </li>
          ))}
          {!found.length && <li className="hint">連得到的表裡沒有這個欄位</li>}
        </ul>
      ) : (
        <div className="across-tree">
          <h3>{base}</h3>
          <div className="across-fields">{usable(table).map((f) => box([], f))}</div>
          {branches([])}
          {!placesFrom(tables, base, []).length && <p className="hint">「{base}」還沒有和別張表連起來。先在欄位的設定裡，把其中一欄改成連到另一張表，再回來這裡。</p>}
        </div>
      )}
      {full && <p className="hint">最多 {MAX_COLUMNS} 欄。</p>}
    </div>
  )
}

/** 建立時先放好這張表的名稱。 */
const starter = (table: Table, tables: Table[]): AcrossConfig => {
  const empty: AcrossConfig = { rows: [], columns: [], match: 'all', filters: [], sorts: [] }, label = titleField(table)
  return label ? addColumn(tables, table.name, empty, { path: [], field: label }) : empty
}

/** 挑好才套用；挑到一半關掉，原本的不變。 */
export function AcrossFieldsDialog({ table, tables, value, onClose, onDone }: { table: Table; tables: Table[]; value: AcrossConfig; onClose: () => void; onDone: (config: AcrossConfig) => void }) {
  const [config, setConfig] = useState(value)
  return (
    <Dialog title="挑欄位" wide onClose={onClose}>
      <AcrossFields table={table} tables={tables} value={config} onChange={setConfig} />
      <div className="actions stay">
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" className="primary" disabled={!config.columns.length} onClick={() => { onDone(config); onClose() }}>完成</button>
      </div>
    </Dialog>
  )
}

export function NewAcrossDialog({ table, tables, onClose, onCreated }: { table: Table; tables: Table[]; onClose: () => void; onCreated: (id: string, name: string, mine: boolean) => Promise<void> }) {
  const api = useApi()
  const [name, setName] = useState(`${table.name}總表`), [mine, setMine] = useState(false)
  const [config, setConfig] = useState(() => starter(table, tables))
  const { error, busy, run } = useAction(async () => {
    const view = await api.createView(table.name, 'across', name, { ...emptyConfig(), across: seenAcross(tables, table.name, config) }, mine)
    await onCreated(view.id, name.trim(), mine)
  }, onClose)
  return (
    <Dialog use="view" title="新增跨表畫面" wide onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">從「{table.name}」開始，把連過去的表的欄位也挑進來。內容永遠是最新的，不會另外存一份。</p>
        <label>名稱<input value={name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} /></label>
        <AcrossFields table={table} tables={tables} value={config} onChange={setConfig} />
        <OnlyMe checked={mine} onChange={setMine} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions stay">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || !config.columns.length}>建立跨表畫面</button>
        </div>
      </form>
    </Dialog>
  )
}
