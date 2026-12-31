// 看懂一批 Excel 的關聯之後，決定每一份怎麼搬：來源建成表，查來的改成連結，算出來的改成畫面。
import { fieldNames, kindsForNew, labelFieldOf } from './csv.ts'
import type { FormulaUse, Lineage, LookupUse, Node, StatOp, StatUse, Twin } from './lineage.ts'
import { fold, isKey } from './samelist.ts'
import { findSpread, periodOf, yearIn } from '../table/spread.ts'
import { tableTitle } from './tidy.ts'
import { canGroup, canSingleOut, emptyConfig, formulaFields, formulaKind, type EditableKind, type Field, type FieldKind, type Formula, type Rollup, type ViewConfig, type ViewKind } from '../types.ts'

/** 使用者改過的決定；沒寫的照建議。 */
export interface Choices {
  move: Record<number, boolean>
  names: Record<number, string>
  /** 兩份不一樣時以哪一份為準；both 是兩份都留。 */
  keep: Record<string, number | 'both'>
  /** 不要接成一張的，用第一份的編號。 */
  apart: number[]
  /** add 是把找不到的也加進來源。 */
  link: Record<string, 'on' | 'add' | 'off'>
  long: Record<number, boolean>
}
export const noChoices = (): Choices => ({ move: {}, names: {}, keep: {}, apart: [], link: {}, long: {} })
export const twinKey = (t: Pick<Twin, 'a' | 'b'>) => `${t.a},${t.b}`

/** 送給伺服器的內容；全部在同一個交易裡建立，有一樣不行就都不建立。 */
export interface BooksRequest {
  tables: { name: string; file: string; fields: string[]; kinds: EditableKind[]; rows: string[][]; order: string[]; /** 攤開的月份改成一格一筆。 */ long?: { fields: string[]; year?: number } }[]
  /** keys 是每一筆原本寫的內容，照 to 的 by 找到那一筆。 */
  links: { table: string; name: string; to: string; by: string; keys: string[] }[]
  computed: ({ table: string; name: string } & ({ lookup: { link: string; field: string } } | { formula: Formula } | { rollup: Rollup }))[]
  views: { table: string; kind: ViewKind; name: string; config: ViewConfig }[]
}
/** 搬好之後的結果；檢查時也是這個樣子。 */
export interface BooksDone { table: string; tables: { name: string; rows: number }[]; rows: number; /** 格式不符、會變成空白的格數。 */ blanked: number; samples: { table: string; row: number; field: string; value: string }[] }
export interface PlannedLink { key: string; /** 哪一欄變成用挑的。 */ field: string; to: string; toId: number; columns: string[]; missing: string[]; state: 'on' | 'add' | 'off'; same: boolean; /** 和來源不同、所以照原本的留著的欄位。 */ differs: { name: string; count: number }[]; /** 做不到的原因。 */ why?: string }
export interface PlannedTable {
  id: number
  /** 由哪幾份接成。 */
  nodes: number[]
  name: string
  rows: number
  header: string[]
  sample: string[][]
  by?: string
  links: PlannedLink[]
  formulas: { name: string; formula: Formula }[]
  rollups: string[]
  /** 照檔案裡的結果存，以後不會自己變；說明為什麼。 */
  frozen: { name: string; why: string }[]
  long?: { fields: string[]; on: boolean }
}
export interface PlannedView { id: number; name: string; table: string; /** 和檔案上不同的數字有幾個。 */ wrong: { row: string; column: string; said: string }[]; short?: number; left: string[] }
export interface Plan {
  tables: PlannedTable[]
  views: PlannedView[]
  /** 算出來的、沒有辦法照做成畫面。 */
  stuck: { id: number; name: string; why: string }[]
  /** 和別份一樣，所以不必再搬一次；of 是留下來的那一份。 */
  copies: { id: number; of: number }[]
  skipped: number[]
  /** 還沒決定以哪一份為準。 */
  waits: Twin[]
  request: BooksRequest
}

/** PostgreSQL 的名稱最多 63 個位元組。 */
const fit = (name: string, most = 63) => { let s = name.trim(); while (new TextEncoder().encode(s).length > most) s = [...s].slice(0, -1).join(''); return s.trim() }
const free = (name: string, taken: Set<string>) => { let n = fit(name); for (let i = 2; taken.has(n); i++) n = `${fit(name, 58)} ${i}`; taken.add(n); return n }
const field = (name: string, kind: FieldKind): Field => ({ name, kind, pgType: '', primaryKey: false, readonly: false, required: false })

/** 好幾萬筆要看一下才知道每一欄是什麼；改一個決定時，沒有變的不必重看。 */
const kindsOf = new WeakMap<Lineage, Map<string, EditableKind[]>>()
const remembered = <T>(all: Map<string, T>, key: string, make: () => T) => { if (!all.has(key)) all.set(key, make()); return all.get(key)! }

interface Making {
  id: number; nodes: Node[]; name: string; file: string
  header: string[]; rows: string[][]; kinds: EditableKind[]
  by?: string
  /** 別張有寫、這裡原本沒有的。 */
  added: string[][]
  /** 這幾欄不照原本的內容存。 */
  gone: Set<string>
  /** 別張表靠這一欄找到它，要照原樣留著。 */
  pinned: Set<string>
  links: PlannedLink[]
  /** 真的建立的連結，名稱可能換過。 */
  made: { name: string; key: string; to: Making; by: string; more: { name: string; field: string }[] }[]
  formulas: { name: string; formula: Formula }[]; rollups: { name: string; rollup: Rollup }[]
  frozen: PlannedTable['frozen']; long?: PlannedTable['long']
}

export function planMoving(lineage: Lineage, choices: Choices, { files, existing = [], timeZone = 'Asia/Taipei' }: { /** 每一份在哪個檔案。 */ files: string[]; /** 已經有的表格名稱。 */ existing?: string[]; timeZone?: string }): Plan {
  const { nodes } = lineage
  // ---- 哪幾份要搬 ----
  const waits: Twin[] = [], copyOf = new Map<number, { of: number; map: Map<string, string> }>()
  const wants = (n: Node) => n.rows.length > 0 && (choices.move[n.id] ?? n.role === 'source')
  for (const t of lineage.twins) {
    const [a, b] = [nodes[t.a]!, nodes[t.b]!]
    if (!wants(a) || !wants(b) || copyOf.has(a.id) || copyOf.has(b.id)) continue
    const picked = choices.keep[twinKey(t)] ?? (t.exact ? t.keep : undefined)
    if (picked === undefined) { waits.push(t); continue }
    if (picked === 'both') continue
    const pairs = t.compared.map.flatMap((to, i) => (to === null ? [] : [[a.header[i]!, b.header[to]!] as const]))
    copyOf.set(picked === a.id ? b.id : a.id, { of: picked, map: new Map(picked === a.id ? pairs.map(([x, y]) => [y, x]) : pairs) })
  }
  const taken = new Set(existing), making: Making[] = [], home = new Map<number, Making>()
  const apart = new Set(choices.apart)
  const stacked = lineage.stacks.filter((s) => !apart.has(s.nodes[0]!))
  for (const n of nodes) {
    if (!wants(n) || copyOf.has(n.id) || home.has(n.id)) continue
    const stack = stacked.find((s) => s.nodes.includes(n.id)), group = (stack?.nodes ?? [n.id]).map((id) => nodes[id]!).filter((x) => wants(x) && !copyOf.has(x.id))
    let header = [...n.header], rows = group.flatMap((x) => x.rows.map((r) => n.header.map((h) => r[x === n ? x.header.indexOf(h) : x.header.findIndex((y) => fold(y) === fold(h))] ?? '')))
    const many = group.length > 1
    if (many) { header = [stack!.by, ...header]; const at = group.flatMap((x) => x.rows.map(() => stack!.values[stack!.nodes.indexOf(x.id)]!)); rows = rows.map((r, i) => [at[i]!, ...r]) }
    // 不照它為準的那一份，多出來的筆數與欄位也帶過來。
    if (!many) for (const t of lineage.twins) {
      const other = t.a === n.id ? t.b : t.b === n.id ? t.a : -1
      if (other < 0 || copyOf.get(other)?.of !== n.id) continue
      const mine = t.a === n.id, o = nodes[other]!, back = copyOf.get(other)!.map
      const extra = o.header.filter((h) => !back.has(h)), names = fieldNames([...header, ...extra]).slice(header.length)
      const pair = new Map(t.compared.both.map((x) => (mine ? [x.a, x.b] : [x.b, x.a])))
      rows = rows.map((r, i) => { const from = o.rows[pair.get(i) ?? -1]; return [...r, ...extra.map((h) => from?.[o.header.indexOf(h)] ?? '')] })
      const width = header.length
      header = [...header, ...names]
      for (const i of mine ? t.compared.onlyB : t.compared.onlyA) rows.push(header.map((h, c) => o.rows[i]![o.header.findIndex((x) => (c < width ? back.get(x) === h : x === extra[c - width]))] ?? ''))
    }
    const base = choices.names[n.id] ?? (many ? stackName(group, stack!.by, files) : n.title)
    const m: Making = { id: n.id, nodes: group, name: free(base || n.title, taken), file: [...new Set(group.map((x) => files[x.given]!))].join('、').slice(0, 200), header, rows, kinds: [], ...(many && { by: stack!.by }),
      added: [], gone: new Set(), pinned: new Set(), links: [], made: [], formulas: [], rollups: [], frozen: [] }
    making.push(m)
    for (const x of group) home.set(x.id, m)
  }
  /** 某一份的某一欄，搬過去之後在哪張表、叫什麼。 */
  const place = (id: number, column: number): { m: Making; name: string } | null => {
    const n = nodes[id]!, copy = copyOf.get(id), m = home.get(copy?.of ?? id)
    if (!m) return null
    const name = copy ? copy.map.get(n.header[column]!) : m.header.find((h) => fold(h) === fold(n.header[column]!))
    return name === undefined ? null : { m, name }
  }

  // ---- 查來的改成連結 ----
  const candidates: { differs: PlannedLink['differs']; m: Making; to: Making; key: string; by: string; uses: LookupUse[]; columns: { name: string; field: string }[]; id: string }[] = []
  for (const m of making) {
    const first = m.nodes[0]!
    for (const l of first.lookups) {
      const to = place(l.to, l.by)
      const id = `${m.id}:${l.key}:${l.to}:${l.by}`
      if (!to || to.m === m) { if (!l.same) for (const c of l.columns) m.frozen.push({ name: first.header[c.column]!, why: `「${nodes[l.to]!.title}」沒有一起搬` }); continue }
      // 接成一張的，每一份都要一樣查。
      const each = m.nodes.map((n) => n.lookups.find((x) => n.header[x.key] === first.header[l.key] && x.same === l.same && place(x.to, x.by)?.m === to.m && place(x.to, x.by)?.name === to.name))
      if (each.some((x) => !x)) continue
      const differs: PlannedLink['differs'] = []
      const columns = l.columns.flatMap((c) => {
        const name = first.header[c.column]!, from = place(l.to, c.field)
        const wrong = m.nodes.reduce((n, x, i) => n + (each[i]!.columns.find((y) => x.header[y.column] === name)?.wrong.length ?? Infinity), 0)
        if (!from) return []
        if (wrong) {
          if (wrong < Infinity) differs.push({ name, count: wrong })
          if (!l.same) m.frozen.push({ name, why: wrong === Infinity ? '不是每一份都這樣查' : `有 ${wrong} 筆手動改過，和「${to.m.name}」不同` })
          return []
        }
        return [{ name, field: from.name }]
      })
      candidates.push({ differs, m, to: to.m, key: first.header[l.key]!, by: to.name, uses: each as LookupUse[], columns, id })
    }
  }
  for (const c of candidates) c.to.pinned.add(c.by)
  for (const c of candidates) {
    const { m, to, key, by } = c, at = m.header.indexOf(key), place = to.header.indexOf(by)
    const known = new Set(to.rows.map((r) => fold(r[place]!)))
    const missing = [...new Map(m.rows.flatMap((r) => { const v = r[at]!.trim(); return v && !known.has(fold(v)) ? [[fold(v), v] as const] : [] })).values()]
    const same = c.uses[0]!.same
    const why = !isKey(to.rows, place) ? `「${to.name}」的「${by}」有重複或空白` : m.pinned.has(key) ? `別張表用「${key}」找到這一張` : m.links.some((l) => l.field === key && l.state !== 'off') ? `「${key}」已經連到另一張` : undefined
    const state = why ? 'off' : choices.link[c.id] ?? (same || missing.length ? 'off' : 'on')
    m.links.push({ key: c.id, field: key, to: to.name, toId: to.id, columns: c.columns.map((x) => x.name), missing, state: state === 'on' && missing.length ? 'off' : state, same, differs: c.differs, ...(why && { why }) })
    if (state === 'off' || state === 'on' && missing.length) { if (!same) for (const x of c.columns) m.frozen.push({ name: x.name, why: why ?? (missing.length ? `有 ${missing.length} 個「${key}」在「${to.name}」找不到` : '你選了不要連') }); continue }
    if (state === 'add') for (const v of missing) { const row = to.header.map((h) => (h === by ? v : '')); to.rows.push(row); to.added.push(row) }
    m.gone.add(key)
    for (const x of c.columns) m.gone.add(x.name)
    m.made.push({ name: key, key, to, by, more: c.columns })
  }
  const known = kindsOf.get(lineage) ?? kindsOf.set(lineage, new Map()).get(lineage)!
  for (const m of making) m.kinds = remembered(known, JSON.stringify([m.nodes.map((n) => n.id), [...copyOf].flatMap(([id, c]) => (c.of === m.id ? [id] : [])), m.header, m.added.length]), () => kindsForNew(m.header, m.rows)).map((k, i) => (m.header[i] === m.by && k === 'text' ? 'select' : k))
  const kindOf = (m: Making, name: string): FieldKind => {
    const f = m.formulas.find((x) => x.name === name)
    if (f) return formulaKind(m.header.filter((h) => h !== name).map((h) => field(h, kindOf(m, h))), f.formula) ?? 'other'
    const link = m.made.find((l) => l.name === name)
    if (link) return 'link'
    for (const l of m.made) { if (l.key === name) return kindOf(l.to, l.by); const x = l.more.find((y) => y.name === name); if (x) return kindOf(l.to, x.field) }
    return m.kinds[m.header.indexOf(name)] ?? 'text'
  }

  // ---- 同一筆裡的計算改成公式欄位 ----
  for (const m of making) {
    const uses = m.nodes[0]!.formulas.filter((f) => m.nodes.every((n) => { const o = n.formulas.find((x) => n.header[x.column] === m.nodes[0]!.header[f.column]); return o && JSON.stringify(o.formula) === JSON.stringify(f.formula) }))
    // 用到別的算式的，等那一個先好。
    for (let left = uses, more = true; more && left.length;) {
      more = false
      for (const f of left) {
        const name = m.nodes[0]!.header[f.column]!, waiting = left.some((x) => x !== f && formulaFields(f.formula).includes(m.nodes[0]!.header[x.column]!))
        if (waiting || m.pinned.has(name) || m.gone.has(name)) continue
        left = left.filter((x) => x !== f); more = true
        const formula = withZone(f, timeZone), kind = formulaKind(m.header.filter((h) => h !== name).map((h) => field(h, kindOf(m, h))), formula)
        if (kind === null) { m.frozen.push({ name, why: '算式用到的欄位不是數字或日期' }); continue }
        m.formulas.push({ name, formula }); m.gone.add(name)
      }
    }
    for (const n of m.nodes) for (const i of n.stuck) if (!m.gone.has(n.header[i]!) && !m.frozen.some((x) => x.name === n.header[i])) m.frozen.push({ name: n.header[i]!, why: '公式比較複雜，沒有辦法照做' })
  }

  // ---- 名單旁邊的統計，改成自動統計連過來的資料 ----
  for (const m of making) for (const s of m.nodes.length === 1 ? m.nodes[0]!.stats : []) {
    const name = m.nodes[0]!.header[s.column]!, mine = s.by.filter((b) => 'column' in b.from), only = s.by.filter((b) => 'text' in b.from)
    const no = (why: string) => { m.frozen.push({ name, why }) }
    const from = s.by[0] && place(s.to, s.by[0].field)
    if (!from) { no(`「${nodes[s.to]!.title}」沒有一起搬`); continue }
    if (s.wrong.length) { no(`有 ${s.wrong.length} 個數字和重新算的不同`); continue }
    if (mine.length !== 1 || only.length > 1 || from.m === m) { no('公式比較複雜，沒有辦法照做'); continue }
    const other = from.m, key = place(s.to, mine[0]!.field)!.name, by = m.header[m.header.indexOf(m.nodes[0]!.header[(mine[0]!.from as { column: number }).column]!)]!
    let link = other.made.find((l) => l.key === key && l.to === m && l.by === by)
    if (!link) {
      const known = new Set(m.rows.map((r) => fold(r[m.header.indexOf(by)]!))), at = other.header.indexOf(key)
      if (!isKey(m.rows, m.header.indexOf(by)) || other.gone.has(key) || other.pinned.has(key) || m.gone.has(by) || other.rows.some((r) => r[at]!.trim() && !known.has(fold(r[at]!)))) { no(`「${other.name}」的「${key}」對不上這張表`); continue }
      other.made.push(link = { name: key, key, to: m, by, more: [] }); other.gone.add(key); m.pinned.add(by)
      other.links.push({ key: `${other.id}:s:${m.id}`, field: key, to: m.name, toId: m.id, columns: [], missing: [], state: 'on', same: false, differs: [] })
    }
    const total = s.field === null ? null : place(s.to, s.field), one = only[0] && place(s.to, only[0].field)
    if (s.op !== 'count' && (!total || kindOf(other, total.name) !== 'number') || only[0] && (!one || other.gone.has(one.name) || !canSingleOut(field(one.name, kindOf(other, one.name))))) { no('公式比較複雜，沒有辦法照做'); continue }
    m.rollups.push({ name, rollup: { table: other.name, link: link.name, ...(s.op !== 'count' && { total: { op: s.op, field: total!.name } }), ...(one && { only: { field: one.name, value: (only[0]!.from as { text: string }).text } }) } })
    m.gone.add(name)
  }

  // ---- 連結叫什麼名稱：料號查到品名時，用品名來挑，料號跟著帶出來 ----
  for (const m of making) for (const l of m.made) {
    const real = l.to.header.filter((h) => !l.to.gone.has(h)), label = labelFieldOf(real.map((h) => ({ name: h, kind: kindOf(l.to, h) })))
    if (label === l.by || label === null) continue
    // 補進去的還沒有名稱，先用編號，挑的時候才認得出來。
    for (const r of l.to.added) r[l.to.header.indexOf(label)] ||= r[l.to.header.indexOf(l.by)]!
    const shown = l.more.find((x) => x.field === label)
    l.name = shown?.name ?? free(l.to.name, new Set([...m.header, ...m.made.filter((x) => x !== l).map((x) => x.name)]))
    l.more = [...l.more.filter((x) => x !== shown), { name: l.key, field: l.by }]
    for (const o of making) for (const r of o.rollups) if (r.rollup.table === m.name && r.rollup.link === l.key && l.to === o) r.rollup.link = l.name
  }

  // ---- 每月各一欄的，改成一格一筆 ----
  for (const m of making) {
    const real = m.header.filter((h) => !m.gone.has(h)), group = findSpread(real.map((h) => field(h, kindOf(m, h))), new Set(real.filter((h) => m.rows.every((r) => !r[m.header.indexOf(h)]))))
    if (!group) continue
    const fields = group.columns.map((c) => c.field), used = new Set(fields)
    const busy = making.some((o) => o.made.some((l) => l.to === m && [l.by, ...l.more.map((x) => x.field)].some((f) => used.has(f))) || o.rollups.some((r) => r.rollup.table === m.name && used.has(r.rollup.total?.field ?? '')))
      || m.formulas.some((f) => { const mine = formulaFields(f.formula).filter((x) => used.has(x)); return mine.length && (mine.length < fields.length || f.formula.steps.some((s) => s.op !== '+' || !s.field || !used.has(s.field))) })
      || nodes.some((n) => n.stats.some((s) => [s.field ?? -1, ...s.by.map((b) => b.field)].some((f) => f >= 0 && place(s.to, f)?.m === m && used.has(place(s.to, f)!.name))))
    if (busy) continue
    const year = group.dated ? undefined : yearIn(`${m.name} ${m.file}`) ?? undefined
    m.long = { fields, on: choices.long[m.id] ?? (group.dated || group.unit === 'month' && year !== undefined) }
  }

  // ---- 算出來的改成畫面 ----
  const views: PlannedView[] = [], stuck: Plan['stuck'] = [], request: BooksRequest = { tables: [], links: [], computed: [], views: [] }
  for (const n of nodes) {
    if (n.role !== 'computed' || home.has(n.id) || choices.move[n.id] === false) continue
    const made = viewOf(n, nodes, place, kindOf, lineage)
    if ('why' in made) { stuck.push({ id: n.id, name: n.title, why: made.why }); continue }
    const name = choices.names[n.id] || n.title
    request.views.push({ table: made.table.name, kind: made.kind, name, config: { ...emptyConfig(), ...made.config } })
    views.push({ id: n.id, name, table: made.table.name, wrong: made.wrong, left: made.left, ...(made.short && { short: made.short }) })
  }

  for (const m of making) {
    const keep = m.header.flatMap((h, i) => (m.gone.has(h) ? [] : [i]))
    const order = m.header.flatMap((h) => [...m.made.filter((l) => l.key === h && !m.header.includes(l.name)).map((l) => l.name), h])
    const year = m.long?.on && !periodOf(m.long.fields[0]!)?.dated ? yearIn(`${m.name} ${m.file}`) : null
    request.tables.push({ name: m.name, file: m.file, fields: keep.map((i) => m.header[i]!), kinds: keep.map((i) => m.kinds[i]!), rows: m.rows.map((r) => keep.map((i) => r[i]!)), order, ...(m.long?.on && { long: { fields: m.long.fields, ...(year !== null && { year }) } }) })
    for (const l of m.made) {
      const at = m.header.indexOf(l.key)
      request.links.push({ table: m.name, name: l.name, to: l.to.name, by: l.by, keys: m.rows.map((r) => r[at]!) })
      for (const x of l.more) request.computed.push({ table: m.name, name: x.name, lookup: { link: l.name, field: x.field } })
    }
    for (const f of m.formulas) request.computed.push({ table: m.name, ...f })
    for (const r of m.rollups) request.computed.push({ table: m.name, ...r })
  }
  return {
    waits, views, stuck, request,
    tables: making.map((m) => ({ id: m.id, nodes: m.nodes.map((n) => n.id), name: m.name, rows: m.rows.length, header: m.header, sample: m.rows.slice(0, 5), ...(m.by && { by: m.by }), links: m.links, formulas: m.formulas, rollups: m.rollups.map((r) => r.name),
      frozen: m.frozen.filter((f, i, all) => !m.gone.has(f.name) && all.findIndex((x) => x.name === f.name) === i), ...(m.long && { long: m.long }) })),
    copies: [...copyOf].map(([id, { of }]) => ({ id, of })),
    skipped: nodes.filter((n) => !home.has(n.id) && !copyOf.has(n.id) && !views.some((v) => v.id === n.id) && !stuck.some((s) => s.id === n.id)).map((n) => n.id),
  }
}

/** 「1月、2月、3月」接起來叫檔名；「業務部名冊、行政部名冊」叫相同的那一段。 */
function stackName(group: Node[], by: string, files: string[]) {
  // 同一個檔案裡的 1月、2月、3月，檔名才說得出是什麼。
  const from = new Set(group.map((n) => files[n.given]!))
  if (from.size === 1 && group.every((n) => periodOf(n.title))) return tableTitle([...from][0]!.replace(/\.[^.]+$/, ''))
  const titles = group.map((n) => n.title), first = titles[0]!
  if (new Set(titles).size === 1) return first
  let tail = first, head = first
  while (tail && !titles.every((t) => t.endsWith(tail))) tail = tail.slice(1)
  while (head && !titles.every((t) => t.startsWith(head))) head = head.slice(0, -1)
  const best = [tail, head].map((s) => s.replace(/^[\s\-_()（）\d年月]+|[\s\-_()（）\d年月]+$/g, '')).toSorted((a, b) => b.length - a.length)[0]!
  return best.length > 1 ? best : by === '月份' ? '各月資料' : `${first}等 ${group.length} 份`
}
const withZone = (f: FormulaUse, zone: string): Formula => ({ ...f.formula, steps: f.formula.steps.map((s) => (s.untilToday === undefined ? s : { ...s, untilToday: zone })) })

type Found = { table: Making; kind: ViewKind; config: Partial<ViewConfig>; wrong: PlannedView['wrong']; left: string[]; short?: number } | { why: string }
/** 一張彙總表換成來源表上的一個畫面。 */
function viewOf(n: Node, nodes: Node[], place: (id: number, column: number) => { m: Making; name: string } | null, kindOf: (m: Making, name: string) => FieldKind, lineage: Lineage): Found {
  if (!n.stats.length) return { why: lineage.edges.some((e) => e.to === n.id && e.how.includes('copy')) && !n.stuck.length ? '內容是從別張帶過來的，看原本那張就好' : '公式比較複雜，沒有辦法自動做成畫面' }
  const same = <T>(list: T[]) => new Set(list.map((x) => JSON.stringify(x))).size === 1
  const { stats } = n, rowOf = (s: StatUse) => s.by.filter((b) => 'column' in b.from), textOf = (s: StatUse) => s.by.filter((b) => 'text' in b.from)
  const missing = [...new Set(stats.map((s) => s.to))].find((id) => !place(id, 0) && !nodes[id]!.header.some((_, i) => place(id, i)))
  if (missing !== undefined) return { why: `「${nodes[missing]!.title}」沒有一起搬` }
  if (!same(stats.map((s) => s.to)) || !same(stats.map(rowOf)) || rowOf(stats[0]!).length < 1 || rowOf(stats[0]!).length > 2) return { why: '一張裡面有好幾種算法，沒有辦法自動做成一個畫面' }
  const at = (column: number) => place(stats[0]!.to, column), rows = rowOf(stats[0]!).map((b) => at(b.field))
  if (rows.some((r) => !r || !canGroup(kindOf(r.m, r.name)))) return { why: '分組的欄位沒有一起搬，或不能用來分組' }
  const table = rows[0]!.m, cells = n.rows.length * stats.length, wrong = stats.reduce((s, x) => s + x.wrong.length, 0)
  // 大多對不上時，多半是看錯了意思。
  if (wrong * 2 > cells) return { why: '照公式重算的結果和檔案上不一樣' }
  const label = (rowOf(stats[0]!)[0]!.from as { column: number }).column
  const more = {
    table, wrong: stats.flatMap((s) => s.wrong.map((i) => ({ row: n.rows[i]![label]!, column: n.header[s.column]!, said: n.rows[i]![s.column]! }))),
    ...(stats.some((s) => s.short) && { short: Math.min(...stats.map((s) => s.short ?? Infinity)) }),
    left: n.header.filter((_, i) => !stats.some((s) => s.column === i) && !rowOf(stats[0]!).some((b) => 'column' in b.from && b.from.column === i) && !n.formulas.some((f) => f.column === i && f.formula.steps.every((x) => x.op === '+'))),
  }
  const one = stats[0]!, total = (s: StatUse) => (s.field === null ? undefined : at(s.field))
  if (stats.some((s) => s.field !== null && (!total(s) || kindOf(table, total(s)!.name) !== 'number'))) return { why: '加總的欄位沒有一起搬，或不是數字' }
  const op = (s: StatUse) => s.op as Exclude<StatOp, 'count'>
  // 接成一張的，這份彙總只看其中一個月。
  const group = lineage.stacks.find((s) => s.nodes.includes(one.to)), part = table.by && group ? [{ field: table.by, op: 'is' as const, value: group.values[group.nodes.indexOf(one.to)]! }] : []
  const texts = stats.map(textOf)
  if (texts.every((t) => !t.length)) {
    const totals: NonNullable<ViewConfig['totals']> = {}
    for (const s of stats) if (s.field !== null) { const name = total(s)!.name; if (totals[name] && totals[name] !== s.op) return { why: '同一欄有好幾種算法，沒有辦法放在同一個畫面' }; totals[name] = op(s) }
    return { ...more, kind: 'grid', config: { filters: part, group: rows[0]!.name, ...(rows[1] && { subgroup: rows[1].name }), folded: true, totals } }
  }
  if (rows.length > 1 || texts.some((t) => t.length !== 1) || !same(texts.map((t) => t[0]!.field)) || !same(stats.map((s) => [s.op, s.field]))) return { why: '條件比較多，沒有辦法自動做成一個畫面' }
  const split = at(texts[0]![0]!.field)
  if (!split || !canGroup(kindOf(table, split.name))) return { why: '分組的欄位沒有一起搬，或不能用來分組' }
  return { ...more, kind: 'chart', config: { filters: part, by: rows[0]!.name, chart: { shape: 'table', split: split.name, ...(one.field !== null && { total: { op: op(one), field: total(one)!.name } }) } } }
}
