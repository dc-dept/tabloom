import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { canArrange, canBeAxis, canBeColumn, canBeInCell, emptyConfig, type ChartKey, type Every, type Field, type Span, type Table, type WideConfig, type WidePage } from '../../../shared/types.ts'
import { canBeInSet, joinSet, piecesOf, setTitle, sharedUnit, spelled, unitText } from '../../../shared/row/sets.ts'
import { follows, unitsOf, wideFields, type Unit } from '../../../shared/view/wide.ts'
import { useApi } from '../api.ts'
import { OnlyMe, useAction } from '../ui/dialogs.tsx'
import { canSum, guessWide } from './fits.ts'
import { display } from '../ui/format.ts'
import { tint, usePaint } from './marks.ts'
import { SetDialog } from './SetDialog.tsx'
import { Dialog, Hint, Popover } from '../ui/ui.tsx'
import { axisText, isDay, textOf } from './Wide.tsx'

// 寬表怎麼排：哪一欄當列、哪一欄橫著排、格子裡放什麼。新增時和之後調整用同一份。

const EVERY: [Every, string][] = [['day', '一天一欄'], ['week', '一週一欄'], ['month', '一個月一欄'], ['quarter', '一季一欄'], ['year', '一年一欄']]
const SPANS: Record<Span, string> = { week: '一次看一週', month: '一次看一個月', year: '一次看一年' }
const inRow = (text: string) => text.replace('一欄', '一列')
/** 一段至少要比一欄長。 */
const FITS: Record<Every, Span[]> = { day: ['week', 'month'], week: ['month', 'year'], month: ['year'], quarter: ['year'], year: [] }

export function WideFields({ table, value: wide, onReload, onChange }: { table: Table; value: WideConfig; /** 存好哪幾欄寫在同一格以後，再讀一次表格。 */ onReload?: () => Promise<void>; onChange: (wide: WideConfig) => void }) {
  const [making, setMaking] = useState<{ id?: string } | null>(null)
  const own = table.fields.filter((f) => !f.primaryKey), used = [...wide.rows, wide.column, ...wide.cells, ...wide.sheet ? [wide.sheet] : []]
  const field = (n: string) => table.fields.find((f) => f.name === n), column = field(wide.column), dated = column && isDay(column)
  const free = (f: Field) => !used.includes(f.name), axes = own.filter(canBeAxis), inside = own.filter(canBeInCell)
  const set = (patch: Partial<WideConfig>) => {
    const next = { ...wide, ...patch }, by = field(next.column), every = next.every ?? (by?.kind === 'datetime' ? 'day' : 'month'), lead = (rows: string[]) => rows.some((n) => { const f = field(n); return !!f && isDay(f) })
    // 換掉以後用不到的設定一起拿掉。日期搬到左邊時，先一天一列。
    if (!by || !isDay(by)) { delete next.span; if (!lead(next.rows)) delete next.every; else if (dated || !lead(wide.rows)) next.every = 'day'; else next.every = every } else { next.every = every; if (next.span && !FITS[every].includes(next.span)) next.span = FITS[every][0] }
    if (!next.span) delete next.span
    if (!next.sets?.length) delete next.sets
    for (const key of ['only', 'sums', 'blocks', 'sheet'] as const) if (!next[key]) delete next[key]
    onChange(next)
  }
  /** 選到別的地方正在用的那一欄時，兩邊對調，不必先去清掉。 */
  const swap = (from: string, to: string) => {
    const other = (n: string) => (n === from ? to : n === to ? from : n)
    set({ rows: wide.rows.map(other), column: other(wide.column), cells: wide.cells.map(other), ...(wide.sheet && { sheet: other(wide.sheet) }) })
  }
  const list = (label: string, names: string[], choices: Field[], change: (names: string[]) => void, more: string, most: number, /** 寫在同一格的那幾組。 */ sets?: ReactNode, moreSets?: ReactNode) => {
    const left = choices.filter(free)
    return (
      <div className="wide-pick" role="group" aria-label={label}>
        <span>{label}</span>
        <div>
          {sets}
          {names.map((n, i) => (
            <span key={n} className="wide-one">
              <select aria-label={i ? `${label}，第 ${i + 1} 個` : label} value={n} onChange={(e) => swap(n, e.target.value)}>
                {choices.map((f) => <option key={f.name} value={f.name} disabled={!free(f) && f.name !== n && !fitsBack(n, f.name)}>{f.name}</option>)}
              </select>
              {names.length > 1 && <button type="button" className="icon" aria-label={`拿掉「${n}」`} onClick={() => change(names.filter((x) => x !== n))}>✕</button>}
            </span>
          ))}
          {left.length > 0 && names.length < most && <select className="wide-more" aria-label={more} value="" onChange={(e) => change([...names, e.target.value])}><option value="">＋ {more}</option>{left.map((f) => <option key={f.name}>{f.name}</option>)}</select>}
          {moreSets}
        </div>
      </div>
    )
  }
  /** 對調以後，換過去的那一欄也要能放在那裡。 */
  const fitsBack = (mine: string, theirs: string) => {
    const f = field(mine)
    return !!f && (wide.column === theirs ? canBeColumn(f) : wide.cells.includes(theirs) ? canBeInCell(f) : canBeAxis(f))
  }
  const units = unitsOf(table, wide, wide.cells.flatMap((n) => field(n) ?? [])), joined = units.filter((u) => u.set), alone = wide.cells.filter((n) => !joined.some((u) => u.pieces.some((p) => p.field === n)))
  const busy = [...wide.rows, wide.column, wide.sheet]
  const offers = table.sets.flatMap((s) => { const pieces = piecesOf(table, s).filter((p) => !busy.includes(p.field)); return pieces.length > 1 && !joined.some((u) => u.set === s) ? [{ set: s, pieces }] : [] })
  const canMake = !!onReload && canArrange(table) && own.filter((f) => canBeInSet(f) && !busy.includes(f.name) && !table.sets.some((s) => s.parts.some((p) => p.field === f.name))).length > 1
  const use = (id: string, fields: string[]) => {
    // 放在其中第一欄原本的位置，不在格子裡的一起放進來。
    const at = wide.cells.findIndex((n) => fields.includes(n)), rest = wide.cells.filter((n) => !fields.includes(n)), before = at < 0 ? 0 : wide.cells.slice(0, at).filter((n) => !fields.includes(n)).length
    // 格子裡原本只有猜的那一欄時，換成這一組。
    set({ sets: [...new Set([...wide.sets ?? [], id])], cells: [...rest.slice(0, before), ...fields, ...rest.slice(before)].slice(0, 6) })
  }
  const joinedSets = joined.map((u) => <span key={u.key} className="wide-one wide-set"><b>{setTitle(u.set!, u.pieces)}</b>{onReload && canArrange(table) && <button type="button" className="link" onClick={() => setMaking({ id: u.set!.id })}>調整</button>}
    <button type="button" className="icon" aria-label={`「${setTitle(u.set!, u.pieces)}」改回並排`} title="改回並排的小欄" onClick={() => set({ sets: wide.sets!.filter((id) => id !== u.set!.id) })}>✕</button></span>)
  const moreSets = !wide.blocks && <>
    {offers.map(({ set: s, pieces }) => <button type="button" key={s.id} className="wide-offer" title={`寫在同一格：${spelled(pieces)}`} onClick={() => use(s.id, pieces.map((p) => p.field))}>＋ {setTitle(s, pieces)}</button>)}
    {canMake && <button type="button" className="link" onClick={() => setMaking({})}>＋ 把幾欄寫在同一格</button>}
  </>
  const numbers = wide.cells.map(field).filter((f) => f && canSum(f))
  return (
    <div className="wide-fields">
      <div className="segments" role="group" aria-label="怎麼改">
        <button type="button" aria-pressed={!wide.blocks} onClick={() => set({ blocks: undefined })}>直接打字，像 Excel</button>
        <button type="button" aria-pressed={!!wide.blocks} onClick={() => set({ blocks: true, ...(dated && !wide.span && { every: 'day', span: 'week' }) })}>一筆一塊，拖著換</button>
      </div>
      {list('每一列', wide.rows, axes, (rows) => set({ rows }), '前面再放一欄', 4)}
      {!dated && wide.rows.some((n) => { const f = field(n); return !!f && isDay(f) }) && <div className="wide-pick"><span /><div>
        <select aria-label="多久一列" value={wide.every ?? 'month'} onChange={(e) => set({ every: e.target.value as Every })}>{EVERY.map(([k, text]) => <option key={k} value={k}>{inRow(text)}</option>)}</select>
      </div></div>}
      <div className="wide-pick"><span>橫著排開</span><div>
        <select aria-label="橫著排開" value={wide.column} onChange={(e) => (free(field(e.target.value)!) ? set({ column: e.target.value }) : swap(wide.column, e.target.value))}>{own.filter(canBeColumn).map((f) => <option key={f.name} value={f.name} disabled={!free(f) && f.name !== wide.column && !fitsBack(wide.column, f.name)}>{f.name}</option>)}</select>
        {dated && <select aria-label="多久一欄" value={wide.every ?? 'month'} onChange={(e) => set({ every: e.target.value as Every })}>{EVERY.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>}
        {dated && FITS[wide.every ?? 'month'].length > 0 && <select aria-label="一次看多久" value={wide.span ?? ''} onChange={(e) => set({ span: (e.target.value || undefined) as Span | undefined })}><option value="">有資料的都列出來</option>{FITS[wide.every ?? 'month'].map((s) => <option key={s} value={s}>{SPANS[s]}</option>)}</select>}
      </div></div>
      {list('格子裡放', alone, inside, (cells) => set({ cells: [...joined.flatMap((u) => u.pieces.map((p) => p.field)), ...cells] }), '並排再放一欄', 6 - (wide.cells.length - alone.length), joinedSets, moreSets)}
      {making && <SetDialog table={table} set={table.sets.find((s) => s.id === making.id)} cells={wide.cells} taken={[...wide.rows, wide.column, ...wide.sheet ? [wide.sheet] : []]} onClose={() => setMaking(null)}
        onDone={async (id, fields) => { await onReload!(); if (id) use(id, fields); else set({ sets: wide.sets?.filter((x) => x !== making.id) }) }} />}
      <div className="wide-pick"><span>分成好幾頁</span><div>
        <select aria-label="分成好幾頁" value={wide.sheet ?? ''} onChange={(e) => set({ sheet: e.target.value || undefined })}><option value="">不分頁</option>{axes.filter((f) => free(f) || f.name === wide.sheet).map((f) => <option key={f.name} value={f.name}>{isDay(f) ? `「${f.name}」每年一頁` : `每個「${f.name}」一頁`}</option>)}</select>
      </div></div>
      {numbers.length > 0 && !wide.blocks && <label className="toggle"><input type="checkbox" checked={!!wide.sums} onChange={(e) => set({ sums: e.target.checked })} />最後面加上合計</label>}
      <label className="toggle"><input type="checkbox" checked={!wide.only} onChange={(e) => set({ only: !e.target.checked })} />還沒有資料的也列出來，才填得到</label>
    </div>
  )
}

/** 排不出來的說出原因；沒有問題是 null。 */
function wrong(table: Table, wide: WideConfig) {
  const parts = wideFields(table, wide)
  if (!parts) return '請選好每一列、橫著排開的，以及格子裡放什麼。'
  const lone = parts.rows.find((f) => f.lookup && !follows(parts.rows, f))
  return lone && !wide.rows.includes(lone.lookup!.link) ? `「${lone.name}」是從「${lone.lookup!.link}」帶出來的，把「${lone.lookup!.link}」也放進每一列，才能在空白的格子新增。` : null
}

/** 已經存好的寬表上，按了就能換排法。 */
export function WideArrange({ table, value, onReload, onChange }: { table: Table; value: WideConfig | undefined; onReload?: () => Promise<void>; onChange: (wide: WideConfig) => void }) {
  const [open, setOpen] = useState(false), wide = value ?? guessWide(table)
  if (!wide) return null
  const note = wrong(table, wide)
  return (
    <div className="anchor">
      <button className="tool" aria-expanded={open} onClick={() => setOpen(!open)}>怎麼排</button>
      {open && <Popover stay onClose={() => setOpen(false)} className="wide wide-setup"><WideFields table={table} value={wide} onReload={onReload} onChange={onChange} />{note && <Hint>{note}</Hint>}</Popover>}
    </div>
  )
}

/** 不能改的樣子：新增前先看一眼，以及印在紙上。 */
export function WideTable({ table, wide, page, most }: { table: Table; wide: WideConfig; page: WidePage; /** 最多幾欄。 */ most?: number }) {
  const parts = wideFields(table, wide), paint = usePaint(table)
  if (!parts) return null
  const units = unitsOf(table, wide, parts.cells), cells = units.flatMap((u) => u.pieces.map((p) => p.of)), many = units.length > 1 && !wide.blocks
  const { rows: leads, column } = parts, every: Every = wide.every ?? 'month', keys = page.columns.map((c) => c.key), columns = page.columns.slice(0, most), cut = columns.length < page.columns.length
  const sums = wide.sums && !wide.blocks && !cut ? cells.filter(canSum) : [], two = many || !wide.blocks && sums.length > 1
  const amount = (f: Field, v: string | null | undefined) => (v === null || v === undefined ? '' : display(f, { id: null, values: { [f.name]: v }, labels: {} }))
  const inside = (f: Field, cell: WidePage['lines'][number]['cells'][number]) => (cell && cell.count > 1 && canSum(f) ? amount(f, cell.sums[f.name]) : textOf(f, cell))
  /** 寫在同一格的：每一段各自上色，符號淡一點。 */
  const joinedCell = ({ pieces }: Unit, cell: WidePage['lines'][number]['cells'][number], ink: ReturnType<typeof paint> | null) => {
    if (!cell) return null
    const unit = sharedUnit(pieces), said = pieces.map(({ of }) => (of.kind === 'checkbox' && cell.count === 1 ? cell.rows[0]!.values[of.name] ? '☑' : '☐' : inside(unit ? { ...of, look: { ...of.look, unit: undefined } } : of, cell) || (ink?.says?.[of.name] ?? '')))
    if (said.every((s) => !s)) return null
    return <>{pieces.map((p, i) => <Fragment key={p.field}><span className="sep">{i ? p.before : p.before?.trimStart()}</span><span className="bit" {...tint(ink?.cells[p.field])}>{said[i] || '—'}</span><span className="sep">{p.after}</span></Fragment>)}{unit && said.at(-1) && unitText(unit)}</>
  }
  const lead = (k: ChartKey, i: number) => axisText(leads[i]!, k, every, [k.key, null])
  return (
    <div className="wide-still"><table>
      <thead>
        <tr>{leads.map((f) => <th key={f.name} rowSpan={two ? 2 : 1}>{f.name}</th>)}{columns.map((c) => <th key={String(c.key)} colSpan={wide.blocks ? 1 : units.length} rowSpan={two && !many ? 2 : 1}>{axisText(column, c, every, keys)}</th>)}{cut && <th rowSpan={two ? 2 : 1}>…</th>}{sums.length > 0 && <th colSpan={sums.length}>合計</th>}</tr>
        {two && <tr>{many && columns.map((c) => units.map((u) => <th key={`${c.key} ${u.key}`}>{u.set ? setTitle(u.set, u.pieces) : u.key}</th>))}{sums.map((f) => <th key={f.name}>{f.name}</th>)}</tr>}
      </thead>
      <tbody>{page.lines.map((l) => (
        <tr key={JSON.stringify(l.keys)}>
          {l.keys.map((k, i) => <th key={i} scope="row">{lead(k, i)}</th>)}
          {columns.map((c, i) => (wide.blocks ? <td key={String(c.key)}>{l.cells[i]?.rows.map((r) => <div key={r.id}>{cells.map((f) => display(f, r)).filter(Boolean).join('・')}</div>)}</td> : units.map((u) => { const cell = l.cells[i]!, ink = cell?.count === 1 ? paint(cell.rows[0]!) : null; return u.set ? <td key={`${c.key} ${u.key}`} data-joined="" {...tint(ink?.row)}>{joinedCell(u, cell, ink)}</td> : <td key={`${c.key} ${u.key}`} data-kind={u.pieces[0]!.of.kind} {...tint(ink?.cells[u.key] ?? ink?.row)}>{inside(u.pieces[0]!.of, cell) || ink?.says?.[u.key]}</td> })))}
          {cut && <td />}
          {sums.map((f) => <td key={f.name} data-kind="number"><strong>{amount(f, l.sums[f.name])}</strong></td>)}
        </tr>
      ))}</tbody>
      {sums.length > 0 && !most && <tfoot><tr><th colSpan={leads.length}>合計</th>{columns.map((c, i) => units.map((u) => <td key={`${c.key} ${u.key}`} data-kind={u.set ? undefined : 'number'} data-joined={u.set ? '' : undefined}>{u.set ? u.pieces.some((p) => canSum(p.of)) && joinSet(u.pieces, (f) => (canSum(f) ? amount(f, page.sums[i]?.[f.name]) : '')) : canSum(u.pieces[0]!.of) ? amount(u.pieces[0]!.of, page.sums[i]?.[u.key]) : ''}</td>))}{sums.map((f) => <td key={f.name} data-kind="number"><strong>{amount(f, page.all[f.name])}</strong></td>)}</tr></tfoot>}
    </table></div>
  )
}

export function NewWideDialog({ table, onReload, onClose, onCreated }: { table: Table; onReload?: () => Promise<void>; onClose: () => void; onCreated: (id: string, name: string, mine: boolean) => Promise<void> }) {
  const api = useApi(), first = useMemo(() => guessWide(table), [])
  const [wide, setWide] = useState<WideConfig | null>(first), [typed, setTyped] = useState<string | null>(null), [mine, setMine] = useState(false)
  const [page, setPage] = useState<WidePage | null>(null), key = wide && wideFields(table, wide) ? JSON.stringify(wide) : ''
  useEffect(() => {
    if (!key) return setPage(null)
    const abort = new AbortController()
    api.wide(table.name, { match: 'all', filters: [], search: '', wide: JSON.parse(key), limit: 6, offset: 0 }, abort.signal).then((p) => {
      // 資料都在同一個月裡，一個月一欄只會排出一欄，改成一天一欄。
      const now = JSON.parse(key) as WideConfig
      if (first && now.every === 'month' && key === JSON.stringify(first) && p.columns.length === 1 && p.columns[0]!.key !== null) {
        // 一天一筆數量、只有幾條線的，日期往下排比較像平常記的表；排人的還是人往下、日期橫著。
        const across = now.rows.length === 1 && p.lines.length <= 5 && now.cells.every((n) => { const f = table.fields.find((x) => x.name === n); return f && canSum(f) }) && table.fields.find((f) => f.name === now.rows[0])
        return setWide({ ...now, every: 'day', ...(across && canBeColumn(across) && across.kind !== 'person' && { rows: [now.column], column: across.name }) })
      }
      setPage(p)
    }, () => { if (!abort.signal.aborted) setPage(null) })
    return () => abort.abort()
  }, [api, table.name, key])
  const name = typed ?? (wide ? wide.blocks ? `${table.name.replace(/(紀錄|記錄|表)$/, '')}排班格` : `各${wide.rows.join('、')}的${wide.cells[0]}` : '寬表')
  const { error, busy, run } = useAction(async () => {
    const view = await api.createView(table.name, 'wide', name, { ...emptyConfig(), wide: wide! }, mine)
    await onCreated(view.id, name.trim(), mine)
  }, onClose)
  const note = wide && wrong(table, wide)
  return (
    <Dialog use="view" title="新增寬表" wide onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {wide ? <>
          <Hint>把一筆一筆的資料橫著排開，直接在格子裡改。存的仍然是一筆一筆，所以可以再排成別的樣子。</Hint>
          <WideFields table={table} value={wide} onReload={onReload} onChange={setWide} />
          {note && <Hint>{note}</Hint>}
          {page && key && <figure className="wide-preview"><figcaption className="hint">先看一眼排出來的樣子</figcaption>{page.columns.length && page.lines.length ? <WideTable table={table} wide={wide} page={page} most={7} /> : <p className="hint">這一段還沒有資料，建立後可以直接填。</p>}</figure>}
          <label>名稱<input value={name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTyped(e.target.value)} /></label>
          <OnlyMe checked={mine} onChange={setMine} />
        </> : <Hint>要有兩欄可以分類（例如產品和月份），再加一欄放進格子裡，才排得成寬表。</Hint>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions stay">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || !key}>建立寬表</button>
        </div>
      </form>
    </Dialog>
  )
}
