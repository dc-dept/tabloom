// 跨表畫面：從一張表出發，沿著已有的連結挑好幾張表的欄位，合成一個畫面。只存怎麼挑，內容每次現讀。

import { canGroup, isBorrowed, isComplete, totalsFor, type Condition, type Field, type Filter, type RollupOp, type Row, type Sort, type Table } from '../types.ts'

/** 走到 table 這張表。平常 link 是前一張表的連結欄位；back 是反過來，由 table 用 link 連過來。 */
export interface Step { table: string; link: string; back?: true }
export type StatOp = 'count' | RollupOp
export interface AcrossColumn {
  /** 條件、排序與分組用它指是哪一欄。 */
  id: string
  /** 從最前面那張表怎麼走到這一欄；空的就是最前面那張表。 */
  path: Step[]
  /** 算筆數時沒有。 */
  field?: string
  /** 有這個就是把走得到的每一筆合起來算，同一筆只算一次。 */
  op?: StatOp
  /** 只算符合這些條件的，條件是最後那張表的欄位。 */
  only?: Condition
  title?: string
}
export interface AcrossConfig {
  /** 一列是什麼：沿著這條路，每一筆各一列；空的就是最前面那張表一筆一列。 */
  rows: Step[]
  columns: AcrossColumn[]
  /** 條件與排序的 field 是欄位的 id。 */
  match: 'all' | 'any'
  filters: Filter[]
  sorts: Sort[]
  group?: string
  totals?: Record<string, RollupOp>
}
/** ids 是每一欄的內容來自哪一筆，用來打開它；統計的是從哪一筆開始算。 */
export interface AcrossRow extends Row { ids: Record<string, string | null> }
export interface AcrossPage { rows: AcrossRow[]; total: number; totals: Record<string, string | null> }
/** key 是 null 表示空白。 */
export interface AcrossGroup { key: string | null; label: string | null; count: number; totals: Record<string, string | null> }
/** repeated 是同一筆算在好幾組的欄位，所以各組加起來會比全部多。 */
export interface AcrossGroups { groups: AcrossGroup[]; count: number; repeated: string[] }

/** 最多走幾步，以及最多幾欄。 */
export const MAX_STEPS = 10
export const MAX_COLUMNS = 60

export type Known = Pick<Table, 'name' | 'fields' | 'primaryKey'>
export const samePath = (a: Step[], b: Step[]) => a.length === b.length && startsWith(a, b)
export const startsWith = (path: Step[], prefix: Step[]) => prefix.length <= path.length && prefix.every((s, i) => s.table === path[i]!.table && s.link === path[i]!.link && !s.back === !path[i]!.back)

/** 這一步用的連結欄位；連結已經不在、看不到或改連到別張表時是 null。 */
export function linkOf(tables: Known[], from: string, step: Step): Field | null {
  const [owner, target] = step.back ? [step.table, from] : [from, step.table]
  const link = tables.find((t) => t.name === owner)?.fields.find((f) => f.name === step.link)
  return link && (link.kind === 'link' || link.kind === 'links') && !isBorrowed(link) && link.linkTable === target ? link : null
}
/** 走這一步會不會變成好幾筆。 */
export const isMany = (step: Step, link: Field) => !!step.back || link.kind === 'links'

/** 沿路每一步的連結與走到的表；有一步走不通就是 null。 */
export function walk(tables: Known[], base: string, path: Step[]): { table: Known; link: Field; many: boolean }[] | null {
  const found: { table: Known; link: Field; many: boolean }[] = []
  let at = base
  for (const step of path) {
    const link = linkOf(tables, at, step), table = tables.find((t) => t.name === step.table)
    if (!link || !table?.primaryKey) return null
    found.push({ table, link, many: isMany(step, link) })
    at = step.table
  }
  return found
}
/** 走到最後一個會變成好幾筆的地方為止。 */
export function manyPart(tables: Known[], base: string, path: Step[]): Step[] {
  const steps = walk(tables, base, path) ?? []
  return path.slice(0, steps.findLastIndex((s) => s.many) + 1)
}

/** 統計從哪裡開始算：一列展開到的地方之後，第一個會變成好幾筆的那一步。 */
export function anchorOf(tables: Known[], base: string, rows: Step[], path: Step[]): Step[] {
  const steps = walk(tables, base, path) ?? [], own = steps.findIndex((s, i) => s.many && !startsWith(rows, path.slice(0, i + 1)))
  return path.slice(0, own < 0 ? Math.max(0, steps.findLastIndex((s) => s.many)) : own)
}

/** 這一欄在哪張表、是哪個欄位；看不到或已經不在時是 null。 */
export function columnSource(tables: Known[], base: string, column: AcrossColumn): { table: Known; field: Field | null } | null {
  const steps = walk(tables, base, column.path), table = steps && (steps.at(-1)?.table ?? tables.find((t) => t.name === base))
  if (!steps || !table?.primaryKey) return null
  const field = table.fields.find((f) => f.name === column.field) ?? null
  if (column.op === 'count' ? column.field !== undefined : !field) return null
  if (column.op && !steps.some((s) => s.many)) return null
  if (column.op && column.op !== 'count' && !canStat(field!, column.op)) return null
  if (column.only?.filters.some((f) => [f.field, f.than?.field].some((n) => n !== undefined && !table.fields.some((x) => x.name === n)))) return null
  return { table, field }
}
/** 可以怎麼合起來算。編號沒有意義；一筆一筆累加的欄位，最後一筆才是答案，不能再加起來。 */
export const statOps = (f: Field): RollupOp[] => (f.primaryKey || f.formula?.running ? [] : totalsFor(f.kind).filter((t) => t === 'sum' || t === 'avg' || t === 'min' || t === 'max'))
const canStat = (f: Field, op: RollupOp) => statOps(f).includes(op)
/** 條件寫在名稱後面，看得出只算了哪些。 */
const said = (f: Filter) => {
  const than = f.than ? f.than.field : f.value ?? ''
  const sign = { isNot: '不是', notContains: '不含', gt: '＞', gte: '≥', lt: '＜', lte: '≤', notDuring: '不在' }[f.op as string]
  return f.op === 'isTrue' ? f.field : f.op === 'isFalse' ? `沒有${f.field}` : f.op === 'empty' ? `沒有填${f.field}` : f.op === 'notEmpty' ? `有填${f.field}` : f.op === 'past' ? `${f.field}已過` : f.op === 'isMe' ? `${f.field}是我` : f.op === 'within' ? `${f.field}${than} 天內` : sign ? `${f.field}${sign}${than}` : f.than ? `${f.field}＝${than}` : than
}
/** 沒有取名字時怎麼稱呼這一欄。 */
export function columnTitle(tables: Known[], base: string, columns: AcrossColumn[], column: AcrossColumn): string {
  if (column.title) return column.title
  const place = (s: Step) => (s.back ? s.table : s.link)
  const plain = (c: AcrossColumn, depth: number) => {
    const { path, field, op, title, only } = c
    if (title) return title
    const kind = op === 'min' || op === 'max' ? columnSource(tables, base, c)?.field?.kind : undefined, dated = kind === 'date' || kind === 'datetime'
    const from = path.slice(-depth).map(place).join('的')
    const what = !op ? field! : op === 'count' ? '有幾筆' : `${field}${{ sum: '加總', avg: '平均', min: dated ? '最早' : '最小', max: dated ? '最晚' : '最大' }[op]}`
    const which = only?.filters.map(said).join('、')
    return `${from}${from && op !== 'count' ? '的' : ''}${what}${which ? `（${which}）` : ''}`
  }
  // 兩欄的名稱一樣時多寫一層，才分得出是誰的。
  for (let depth = 1; depth <= MAX_STEPS; depth++) {
    const mine = plain(column, depth)
    if (!columns.some((c) => c.id !== column.id && plain(c, depth) === mine)) return mine
  }
  return `${plain(column, 1)} ${columns.filter((c) => plain(c, 1) === plain(column, 1)).indexOf(column) + 1}`
}

/** 這一欄在畫面上像哪一種欄位；名稱是它的 id。 */
export function columnField(tables: Known[], base: string, column: AcrossColumn): Field | null {
  const source = columnSource(tables, base, column)
  if (!source) return null
  const { field } = source
  if (column.op === 'count') return { name: column.id, kind: 'number', pgType: 'numeric', primaryKey: false, readonly: true, required: false }
  const { kind, pgType, options, fixedOptions, linkTable, look } = field!
  return { name: column.id, kind, pgType, primaryKey: false, readonly: true, required: false, ...(options && { options, fixedOptions }), ...(linkTable !== undefined && { linkTable }), ...(look && { look }) }
}
export const canGroupBy = (column: AcrossColumn, field: Field) => !column.op && canGroup(field.kind)

/** 條件的 field 與拿來比的那一欄。 */
const usesColumn = (f: Filter, test: (id: string) => boolean) => test(f.field) || (f.than !== undefined && test(f.than.field))

/** 拿掉幾欄，用到它們的條件、排序與分組也一起。 */
export function dropColumns(config: AcrossConfig, gone: (c: AcrossColumn) => boolean): AcrossConfig {
  const columns = config.columns.filter((c) => !gone(c)), lost = (id: string) => !columns.some((c) => c.id === id)
  const { group, totals, ...rest } = config
  return {
    ...rest, columns, filters: config.filters.filter((f) => !usesColumn(f, lost)), sorts: config.sorts.filter((s) => !lost(s.field)),
    ...(group !== undefined && !lost(group) && { group }), ...(totals && { totals: Object.fromEntries(Object.entries(totals).filter(([id]) => !lost(id))) }),
  }
}
/** 一列一列照某條路展開時，沒有合計的欄位才放得下。 */
export const fits = (tables: Known[], base: string, rows: Step[], c: AcrossColumn) => !!c.op || startsWith(rows, manyPart(tables, base, c.path))

/** 只留下看得到、走得通的部分。unnamed 是代表名稱的欄位看不到的表格，不能說出條件裡寫的名稱。 */
export function seenAcross(tables: (Known & { unnamed?: true })[], base: string, config: AcrossConfig): AcrossConfig {
  let rows = config.rows
  while (rows.length && !walk(tables, base, rows)) rows = rows.slice(0, -1)
  rows = manyPart(tables, base, rows)
  const blind = (field: Field | undefined | null) => !!field?.linkTable && !!tables.find((t) => t.name === field.linkTable)?.unnamed
  const kept = dropColumns({ ...config, rows }, (c) => {
    const source = columnSource(tables, base, c)
    return !source || !fits(tables, base, rows, c) || !!c.only?.filters.some((f) => f.value !== undefined && blind(source.table.fields.find((x) => x.name === f.field)))
  })
  const fieldOf = (id: string) => { const c = kept.columns.find((x) => x.id === id); return c && columnSource(tables, base, c)?.field }
  return { ...kept, filters: kept.filters.filter((f) => f.value === undefined || !blind(fieldOf(f.field))) }
}

/** 是不是同一欄；名稱與位置不算。 */
const sameSource = (a: AcrossColumn, b: AcrossColumn) => a.field === b.field && a.op === b.op && samePath(a.path, b.path) && a.only?.match === b.only?.match
  && (a.only?.filters.length ?? 0) === (b.only?.filters.length ?? 0) && (a.only?.filters ?? []).every((f, i) => { const g = b.only!.filters[i]!; return f.field === g.field && f.op === g.op && f.value === g.value && f.than?.field === g.than?.field })

/** 幾欄換一個代號，用到它們的地方跟著換。 */
function renumber(config: AcrossConfig, clash: (id: string) => boolean): AcrossConfig {
  if (!config.columns.some((c) => clash(c.id))) return config
  const ids = new Map<string, string>(), taken = (id: string) => clash(id) || config.columns.some((c) => c.id === id) || [...ids.values()].includes(id)
  for (const { id } of config.columns) { let n = 1; while (clash(id) && !ids.has(id)) { if (!taken(`n${n}`)) ids.set(id, `n${n}`); n++ } }
  const to = (id: string) => ids.get(id) ?? id
  return {
    ...config, columns: config.columns.map((c) => ({ ...c, id: to(c.id) })), sorts: config.sorts.map((s) => ({ ...s, field: to(s.field) })),
    filters: config.filters.map((f) => ({ ...f, field: to(f.field), ...(f.than && { than: { field: to(f.than.field) } }) })),
    ...(config.group !== undefined && { group: to(config.group) }), ...(config.totals && { totals: Object.fromEntries(Object.entries(config.totals).map(([id, op]) => [to(id), op])) }),
  }
}

/** 存的人看不到的部分照舊放回去，不能因此影響別人的畫面；他自己也不能寫進看不到的名稱。 */
export function keepUnseenAcross(tables: (Known & { unnamed?: true })[], base: string, saved: AcrossConfig, next: AcrossConfig): AcrossConfig {
  const was = seenAcross(tables, base, saved), hidden = saved.columns.filter((c) => !was.columns.some((x) => x.id === c.id))
  // 他新加的欄位剛好和看不到的用同一個代號時換一個，不能蓋掉原本的，也不能接到原本的條件。
  const mine = renumber(seenAcross(tables, base, next), (id) => hidden.some((c) => c.id === id))
  /** 看不到的條件只接回原本那一欄；同一個代號換成別的內容，就不是那一欄了，接回去會讓他看到條件寫了什麼。 */
  const still = (id: string) => { const c = saved.columns.find((x) => x.id === id); return !!c && (left.includes(c) || mine.columns.some((x) => x.id === id && sameSource(x, c))) }
  // 他改了一列是什麼的話，原本更後面那幾層就接不回去了。
  const rows = samePath(mine.rows, was.rows) ? saved.rows : mine.rows
  const left = hidden.filter((c) => c.op || samePath(rows, saved.rows))
  if (!left.length && !hidden.length && saved.filters.length === was.filters.length) return { ...mine, rows }
  const columns = [...mine.columns]
  for (const c of left) {
    const before = saved.columns.slice(0, saved.columns.indexOf(c)).findLast((x) => columns.some((y) => y.id === x.id))
    columns.splice(columns.findIndex((y) => y.id === before?.id) + 1, 0, c)
  }
  const lost = (id: string) => left.some((c) => c.id === id)
  return {
    ...mine, rows, columns,
    filters: [...mine.filters, ...saved.filters.filter((f) => !was.filters.includes(f) && !usesColumn(f, (id) => !still(id)))],
    sorts: [...mine.sorts, ...saved.sorts.filter((s) => lost(s.field))],
    ...(mine.group === undefined && saved.group !== undefined && lost(saved.group) && { group: saved.group }),
    totals: { ...mine.totals, ...Object.fromEntries(Object.entries(saved.totals ?? {}).filter(([id]) => lost(id))) },
  }
}

/** 表格改名（to 有值）或刪除（null）之後跟著改；回傳同一個物件表示沒有用到。 */
export function renameTableIn(config: AcrossConfig, from: string, to: string | null): AcrossConfig {
  const used = (path: Step[]) => path.some((s) => s.table === from)
  if (!used(config.rows) && !config.columns.some((c) => used(c.path))) return config
  if (to === null) return dropColumns({ ...config, rows: config.rows.slice(0, config.rows.findIndex((s) => s.table === from) >>> 0) }, (c) => used(c.path))
  const move = (path: Step[]) => path.map((s) => (s.table === from ? { ...s, table: to } : s))
  return { ...config, rows: move(config.rows), columns: config.columns.map((c) => ({ ...c, path: move(c.path) })) }
}

/** 欄位改名或刪除之後跟著改。base 是最前面的那張表。 */
export function renameFieldIn(config: AcrossConfig, base: string, table: string, from: string, to: string | null): AcrossConfig {
  const owner = (path: Step[], i: number) => (path[i]!.back ? path[i]!.table : path[i - 1]?.table ?? base)
  const hit = (path: Step[]) => path.findIndex((s, i) => s.link === from && owner(path, i) === table)
  const at = (c: AcrossColumn) => c.path.at(-1)?.table ?? base
  const only = (c: AcrossColumn) => at(c) === table && !!c.only?.filters.some((f) => usesColumn(f, (n) => n === from))
  const uses = (c: AcrossColumn) => hit(c.path) >= 0 || (at(c) === table && c.field === from) || only(c)
  if (hit(config.rows) < 0 && !config.columns.some(uses)) return config
  if (to === null) return dropColumns({ ...config, rows: config.rows.slice(0, hit(config.rows) >>> 0) }, uses)
  const move = (path: Step[]) => path.map((s, i) => (s.link === from && owner(path, i) === table ? { ...s, link: to } : s))
  const swap = (f: Filter): Filter => ({ ...f, ...(f.field === from && { field: to }), ...(f.than?.field === from && { than: { field: to } }) })
  return {
    ...config, rows: move(config.rows),
    columns: config.columns.map((c) => ({ ...c, path: move(c.path), ...(at(c) === table && c.field === from && { field: to }), ...(only(c) && { only: { ...c.only!, filters: c.only!.filters.map(swap) } }) })),
  }
}

/** 填到一半的條件先不算。 */
export const complete = (config: AcrossConfig): AcrossConfig => ({ ...config, filters: config.filters.filter(isComplete), columns: config.columns.map((c) => (c.only ? { ...c, only: { ...c.only, filters: c.only.filters.filter(isComplete) } } : c)) })
