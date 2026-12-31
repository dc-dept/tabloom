import type pg from 'pg'
import { anchorOf, canGroupBy, columnField, columnSource, columnTitle, MAX_COLUMNS, MAX_STEPS, samePath, seenAcross, statOps, walk, type AcrossColumn, type AcrossConfig, type AcrossGroups, type AcrossPage, type AcrossRow, type Step } from '../../shared/view/across.ts'
import { comparable, comparesText, isBorrowed, OPS, searchTerms, type Field, type Filter, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { compareSql, direction, filterSql, groupKey, isCsvText, Params, searchSql, sortExpr, streamCsv, textExpr, textMatches, thanSql, valueExpr, type Viewer } from '../row/rows.ts'

// 跨表畫面的查詢。每張表都用讀的人自己的權限讀，所以中間哪一筆看不到，後面接的也就接不上。
// 合計一律先找出「不同的是哪幾筆」再算：一張訂單有三筆明細時，訂單的運費只算一次。

export interface AcrossQuery {
  across: AcrossConfig
  search: string
  /** 只看某一組；值是 null 表示空白的那一組。 */
  inside?: { key: string | null }
}

/** 一張接進來的表。 */
interface Node { alias: string; table: Table; path: Step[]; join: string }
type Source =
  | { column: AcrossColumn; table: Table; field: Field; node: Node }
  /** anchor 是從哪一筆開始算，tail 是接下來要走的。 */
  | { column: AcrossColumn; table: Table; field: Field | null; op: NonNullable<AcrossColumn['op']>; anchor: Node; tail: Step[] }

/** 一頁最多幾組。 */
const GROUPS = 200

class Plan {
  readonly params: Params
  readonly #nodes: Node[] = []
  readonly #stats = new Map<string, { alias: string; join: string }>()
  readonly cat: Catalog
  readonly base: Table
  readonly config: AcrossConfig
  readonly viewer: Viewer
  /** 一列由這幾筆組成。 */
  readonly grain: Node[]

  constructor(cat: Catalog, base: Table, config: AcrossConfig, viewer: Viewer, params = new Params()) {
    this.params = params
    if (!base.primaryKey) throw new UserError(`「${base.name}」沒有單一欄位的主鍵，不能和別張表合成一個畫面。`)
    if (!config.columns.length) throw new UserError('請至少選一個欄位。')
    const paths = [config.rows, ...config.columns.map((c) => c.path)]
    if (paths.some((p) => p.length > MAX_STEPS) || config.columns.length > MAX_COLUMNS) throw new UserError(`最多接 ${MAX_STEPS} 層、${MAX_COLUMNS} 欄。`)
    if (new Set(config.columns.map((c) => c.id)).size < config.columns.length) throw new UserError('這個畫面的設定不正確，請重新挑欄位。')
    // 少了條件的數字會誤導，所以有一項用不了就不查；不說是哪一項，因為可能是他看不到的。
    const seen = seenAcross(cat.tables, base.name, config)
    if (seen.columns.length < config.columns.length || seen.filters.length < config.filters.length || seen.sorts.length < config.sorts.length || seen.group !== config.group || !samePath(seen.rows, config.rows)) {
      throw new UserError('這個畫面用到的欄位或連結已經不在了，請重新整理後再看一次。', 409)
    }
    this.cat = cat
    this.base = base
    this.config = config
    this.viewer = viewer
    this.grain = [base, ...config.rows].map((_, i) => this.node(config.rows.slice(0, i)))
  }

  /** 走一步要怎麼接；多對多的配對和對方要一起接，才不會因為看不到對方而多出一列空白。 */
  #step(how: 'join' | 'left join', from: Table, step: Step, before: string, alias: string) {
    const [reached] = walk(this.cat.tables, from.name, [step])!, table = this.cat.table(step.table), { link } = reached!
    const ref = `${this.cat.ref(table)} ${alias}`, id = `${alias}.${quote(table.primaryKey!)}`, was = `${before}.${quote(from.primaryKey!)}`
    if (link.via) {
      const [mine, theirs] = step.back ? [link.via.to, link.via.from] : [link.via.from, link.via.to], pair = `${alias}j`
      return `${how} (${this.cat.ref(link.via.table)} ${pair} join ${ref} on ${id} = ${pair}.${quote(theirs)}) on ${pair}.${quote(mine)} = ${was}`
    }
    return `${how} ${ref} on ${step.back ? `${alias}.${quote(link.name)} = ${was}` : `${id} = ${before}.${quote(link.name)}`}`
  }

  /** 接到這條路的最後一張表；走過同一條路的共用。 */
  node(path: Step[]): Node {
    const found = this.#nodes.find((n) => samePath(n.path, path))
    if (found) return found
    const step = path.at(-1), before = step && this.node(path.slice(0, -1)), alias = `t${this.#nodes.length}`
    const node: Node = { alias, path, table: step ? this.cat.table(step.table) : this.base, join: before ? this.#step('left join', before.table, step!, before.alias, alias) : '' }
    this.#nodes.push(node)
    return node
  }

  id = (node: Node) => `${node.alias}.${quote(node.table.primaryKey!)}`

  source(id: string): Source {
    const column = this.config.columns.find((c) => c.id === id)!
    const { table: { name }, field } = columnSource(this.cat.tables, this.base.name, column)!, table = this.cat.table(name)
    if (!column.op) return { column, table, field: field!, node: this.node(column.path) }
    const start = anchorOf(this.cat.tables, this.base.name, this.config.rows, column.path)
    return { column, table, field, op: column.op, anchor: this.node(start), tail: column.path.slice(start.length) }
  }

  /** 從 anchor 走完 tail；p0 是開始的那一筆，last 是最後那一筆。 */
  #tail(s: Extract<Source, { op: unknown }>) {
    let from = s.anchor.table
    const joins = s.tail.map((step, i) => { const sql = this.#step('join', from, step, `p${i}`, `p${i + 1}`); from = this.cat.table(step.table); return sql })
    const last = `p${s.tail.length}`, { only } = s.column
    const conditions = (only?.filters ?? []).map((f) => filterSql(this.cat, s.table, f, this.params, this.viewer, last)).filter((c) => c !== null)
    return { sql: `${this.cat.ref(s.anchor.table)} p0 ${joins.join(' ')}`, last: `${last}.${quote(s.table.primaryKey!)}`, first: `p0.${quote(s.anchor.table.primaryKey!)}`, where: conditions.length ? `(${conditions.join(only!.match === 'any' ? ' or ' : ' and ')})` : 'true' }
  }

  /** 最後那幾筆合起來的數字；那幾筆在 SQL 裡叫 x。 */
  #sum(op: NonNullable<AcrossColumn['op']>, table: Table, field: Field | null) {
    if (op === 'count') return 'count(*)::numeric'
    const v = valueExpr(this.cat, table, field!, 'x')
    return op === 'sum' ? `trim_scale(sum(${v})::numeric)` : op === 'avg' ? `trim_scale(round(avg(${v})::numeric, 2))` : `${op}(${v})`
  }
  /** 一筆都沒有時，筆數與合計是 0，不是不知道。 */
  static orZero = (op: string, sql: string) => (op === 'count' || op === 'sum' ? `coalesce(${sql}, 0)` : sql)

  /** 統計的內容：全部只算一次，再接到每一列。within 是只算這幾筆的。 */
  #stat(s: Extract<Source, { op: unknown }>, within?: string) {
    let made = this.#stats.get(s.column.id)
    if (!made) {
      const alias = `s${this.#stats.size}`, tail = this.#tail(s)
      made = { alias, join: `left join (select d.a as id, ${this.#sum(s.op, s.table, s.field)} as v
        from (select distinct ${tail.first} as a, ${tail.last} as b from ${tail.sql} where ${tail.where}${within ? ` and ${tail.first} in (${within})` : ''}) d
        join ${this.cat.ref(s.table)} x on x.${quote(s.table.primaryKey!)} = d.b group by 1) ${alias} on ${alias}.id = ${this.id(s.anchor)}` }
      this.#stats.set(s.column.id, made)
    }
    return `case when ${this.id(s.anchor)} is not null then ${Plan.orZero(s.op, `${made.alias}.v`)} end`
  }

  /** 沒有接到任何一筆時一定是空白；從別處算來的欄位自己會算出 0。 */
  static here = (s: { field: Field; node: Node; table: Table }, sql: string) => (s.node.path.length && isBorrowed(s.field) ? `case when ${s.node.alias}.${quote(s.table.primaryKey!)} is not null then ${sql} end` : sql)

  /** 這一欄在每一列的內容。 */
  value(id: string, within?: (anchor: Node) => string | undefined): string {
    const s = this.source(id)
    return 'op' in s ? this.#stat(s, within?.(s.anchor)) : Plan.here(s, valueExpr(this.cat, s.table, s.field, s.node.alias))
  }

  #filter(f: Filter): string | null {
    const s = this.source(f.field), { tables } = this.cat
    const fields = this.config.columns.map((c) => columnField(tables, this.base.name, c)!), field = fields.find((x) => x.name === f.field)!
    if (!OPS[field.kind].includes(f.op)) throw new UserError(`「${columnTitle(this.cat.tables, this.base.name, this.config.columns, s.column)}」不支援這種篩選方式。`)
    const col = this.value(f.field)
    if (f.than) {
      if (!comparable(fields, f).some((x) => x.name === f.than!.field)) throw new UserError('這兩個欄位不能互相比。')
      return thanSql(f.op, col, this.value(f.than.field), comparesText(fields.find((x) => x.name === f.field)!.kind))
    }
    return compareSql(field, col, f, this.params, this.viewer, (test) => ('op' in s ? test(`(${col})::text`) : textMatches(this.cat, s.table, s.field, s.node.alias, test)))
  }

  /** 哪些列符合；先算好它，要接哪些表才知道。 */
  where({ search, inside }: Pick<AcrossQuery, 'search' | 'inside'>): string {
    const { filters, match, columns } = this.config
    const picked = filters.map((f) => this.#filter(f)).filter((c) => c !== null), all = picked.length ? [`(${picked.join(match === 'any' ? ' or ' : ' and ')})`] : []
    if (inside) all.push(`${this.group().key} = ${this.params.add(inside.key ?? '')}`)
    for (const term of searchTerms(search)) {
      const found = columns.flatMap((c) => {
        const s = this.source(c.id)
        const has = 'op' in s || s.field.kind === 'checkbox' ? null : searchSql(this.cat, s.table, s.field, term, this.params, s.node.alias)
        return has === null || 'op' in s ? [] : `(${Plan.here(s, has)})`
      })
      all.push(`(${found.join(' or ') || 'false'})`)
    }
    return all.join(' and ') || 'true'
  }

  /** 分組的那一欄；空白的那一組是空字串。 */
  group() {
    const s = this.source(this.config.group!), { cat } = this
    if ('op' in s || !canGroupBy(s.column, s.field)) throw new UserError(`不能依「${columnTitle(this.cat.tables, this.base.name, this.config.columns, s.column)}」分組。`)
    return { key: `coalesce(${Plan.here(s, groupKey(cat, s.table, s.field, s.node.alias))}, '')`, label: s.field.kind === 'link' ? textExpr(cat, s.table, s.field, s.node.alias) : 'null::text', order: () => sortExpr(cat, s.table, s.field, this.params, s.node.alias),
      desc: this.config.sorts.find((x) => x.field === s.column.id)?.desc }
  }

  sort(id: string) {
    const s = this.source(id)
    return 'op' in s ? this.value(id) : Plan.here(s, sortExpr(this.cat, s.table, s.field, this.params, s.node.alias))
  }

  /** 到目前為止用到的表都接起來。 */
  from() {
    return `from ${this.cat.ref(this.base)} t0 ${this.#nodes.map((n) => n.join).join(' ')} ${[...this.#stats.values()].map((s) => s.join).join(' ')}`
  }

  /** 已經知道是哪幾筆（page）之後，再接上要顯示的內容。 */
  fromPage() {
    const known = (n: Node) => { const i = this.grain.indexOf(n); return i < 0 ? n.join : `left join ${this.cat.ref(n.table)} ${n.alias} on ${this.id(n)} = page.i${i}` }
    return `from page ${this.#nodes.map(known).join(' ')} ${[...this.#stats.values()].map((s) => s.join).join(' ')}`
  }

  /** 每一欄的合計，同一筆只算一次；g 是哪一組。 */
  totals() {
    return Object.entries(this.config.totals ?? {}).flatMap(([id, chosen], i) => {
      if (!this.config.columns.some((c) => c.id === id)) return []
      const s = this.source(id), op = 'op' in s ? s.op : chosen
      if (!('op' in s) && !statOps(s.field).includes(chosen)) return []
      const node = 'op' in s ? s.anchor : s.node, tail = 'op' in s ? this.#tail(s) : null
      const some = `select distinct g, n${i} as b from matched where n${i} is not null`
      return [{
        id, op, dated: s.field?.kind === 'datetime' && ['min', 'max'].includes(op), need: `${this.id(node)} as n${i}`, name: `x${i}`, repeated: op === 'sum' || op === 'count' ? `(select count(*) > count(distinct b) from d${i})` : 'false',
        ctes: `d${i} as materialized (${tail ? `select distinct m.g, ${tail.last} as b from (${some}) m join (${tail.sql}) on ${tail.first} = m.b where ${tail.where}` : some}),
          x${i} as (select d.g, ${this.#sum(op, s.table, s.field)} as v from d${i} d join ${this.cat.ref(s.table)} x on x.${quote(s.table.primaryKey!)} = d.b group by 1)`,
      }]
    })
  }
}

/** 依排序找出是哪幾筆，再接上每一欄的內容。cell 決定每一種欄位怎麼寫出來。 */
function pageSql(cat: Catalog, base: Table, q: AcrossQuery, viewer: Viewer, slice: { limit: number; offset: number } | null, cell: (field: Field, value: string, text: () => string) => string, ids: boolean) {
  const inner = new Plan(cat, base, q.across, viewer), { params } = inner
  const where = inner.where(q)
  const order = [...q.across.sorts.map((s) => ({ sql: inner.sort(s.field), desc: s.desc })), ...inner.grain.map((n) => ({ sql: inner.id(n), desc: false }))]
  const keys = `select ${[...inner.grain.map((n, i) => `${inner.id(n)} as i${i}`), ...order.map((o, i) => `${o.sql} as o${i}`)].join(', ')} ${inner.from()} where ${where}
    order by ${order.map((o, i) => `o${i} ${direction(o.desc)}`).join(', ')}${slice ? ` limit ${params.add(slice.limit)} offset ${params.add(slice.offset)}` : ''}`
  // 兩層寫在同一句裡，所以共用參數。
  const outer = new Plan(cat, base, q.across, viewer, params)
  const within = (anchor: Node) => { const i = outer.grain.indexOf(anchor); return slice && i >= 0 ? `select page.i${i} from page` : undefined }
  const cells = q.across.columns.map((c) => {
    const s = outer.source(c.id), value = outer.value(c.id, within)
    return cell('op' in s && s.op === 'count' ? { kind: 'number' } as Field : s.field!, value, () => ('op' in s ? `(${value})::text` : Plan.here(s, textExpr(cat, s.table, s.field, s.node.alias))))
  })
  const from = ids ? q.across.columns.map((c) => { const s = outer.source(c.id); return `${outer.id('op' in s ? s.anchor : s.node)}::text` }) : []
  return { params, sql: `with page as materialized (select *, row_number() over () as n from (${keys}) p) select ${[...cells, ...from].join(', ')} ${outer.fromPage()} order by page.n` }
}

export async function listAcross(db: Db, cat: Catalog, base: Table, q: AcrossQuery & { limit: number; offset: number }, viewer: Viewer): Promise<AcrossPage> {
  const { columns } = q.across, texts = columns.map((c) => { const f = columnField(cat.tables, base.name, c); return f?.kind === 'link' || f?.kind === 'links' })
  const { params, sql } = pageSql(cat, base, q, viewer, q, (f, value, text) => (f.kind === 'multi' ? `nullif(array_to_string(${value}, E'\\n'), '')` : f.kind === 'datetime' ? `to_json(${value}) #>> '{}'` : ['link', 'links'].includes(f.kind) ? text() : f.kind === 'other' ? `(${value})::text` : value), true)
  const { rows: found } = await db.query<any[]>({ text: sql, values: params.values, rowMode: 'array' })
  const rows = found.map((cells): AcrossRow => {
    const values: AcrossRow['values'] = Object.create(null), labels: AcrossRow['labels'] = Object.create(null), ids: AcrossRow['ids'] = Object.create(null)
    columns.forEach((c, i) => { values[c.id] = cells[i]; if (texts[i]) labels[c.id] = cells[i]; ids[c.id] = cells[columns.length + i] })
    return { id: null, values, labels, ids }
  })
  const short = rows.length < q.limit && (rows.length > 0 || !q.offset)
  if (short && !Object.keys(q.across.totals ?? {}).length) return { rows, total: q.offset + rows.length, totals: {} }
  const { all } = await sums(db, cat, base, q, viewer, null)
  return { rows, total: all[0]?.count ?? 0, totals: all[0]?.totals ?? {} }
}

/** 每一組有幾列與各欄的合計；page 是 null 時全部算成一組。 */
async function sums(db: Db, cat: Catalog, base: Table, q: AcrossQuery, viewer: Viewer, page: { offset: number } | null) {
  const plan = new Plan(cat, base, q.across, viewer), { params } = plan
  const where = plan.where(q), group = page && plan.group(), order = group?.order(), totals = plan.totals()
  const v = (t: typeof totals[number]) => { const sql = Plan.orZero(t.op, `${t.name}.v`); return t.dated ? `to_json(${sql}) #>> '{}'` : `(${sql})::text` }
  const { rows } = await db.query<(string | null)[]>({
    text: `with matched as materialized (select ${[`${group?.key ?? `''`} as g`, `${group?.label ?? 'null::text'} as label`, `${order ?? 'null::text'} as o`, ...totals.map((t) => t.need)].join(', ')} ${plan.from()} where ${where}),
      counted as (select g, any_value(label) as label, any_value(o) as o, count(*) as n from matched group by g)${totals.map((t) => `, ${t.ctes}`).join('')}
      select c.g, c.label, c.n::text, (count(*) over ())::text, array[${totals.map((t) => t.repeated).join(', ')}]::boolean[]::text${totals.map((t) => `, ${v(t)}`).join('')}
        from counted c ${totals.map((t) => `left join ${t.name} on ${t.name}.g = c.g`).join(' ')}
       ${group ? `order by c.g = '', c.o ${direction(group.desc)}, c.g limit ${GROUPS} offset ${params.add(page!.offset)}` : ''}`,
    values: params.values, rowMode: 'array',
  })
  const flags = rows[0]?.[4]?.slice(1, -1).split(',') ?? []
  return {
    all: rows.map((r) => ({ key: r[0] || null, label: r[1]!, count: Number(r[2]), totals: Object.fromEntries(totals.map((t, i) => [t.id, r[5 + i]!])) })),
    count: Number(rows[0]?.[3] ?? 0), repeated: totals.filter((_, i) => flags[i] === 't').map((t) => t.id),
  }
}

export async function groupAcross(db: Db, cat: Catalog, base: Table, q: AcrossQuery & { offset: number }, viewer: Viewer): Promise<AcrossGroups> {
  if (q.across.group === undefined) throw new UserError('請先選要依哪一欄分組。')
  const { all, count, repeated } = await sums(db, cat, base, q, viewer, q)
  return { groups: all, count, repeated }
}

/** 下載全部符合的列。 */
export async function* exportAcross(tx: pg.PoolClient, cat: Catalog, base: Table, q: AcrossQuery, viewer: Viewer) {
  const { columns } = q.across
  const { params, sql } = pageSql(cat, base, q, viewer, null, (f, value, text) => (f.kind === 'datetime' ? `to_char(${value}, 'YYYY-MM-DD HH24:MI:SS')` : f.kind === 'checkbox' ? `upper((${value})::text)` : text()), false)
  return yield* streamCsv(tx, { sql, values: params.values, head: columns.map((c) => columnTitle(cat.tables, base.name, columns, c)), isText: columns.map((c) => isCsvText(columnField(cat.tables, base.name, c)!)) })
}
