import type { AskCalc, AskFilter, AskPlan, Answer, Filter, Table } from '../../shared/types.ts'
import { unitRate } from './askWords.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { chartKey, filterSql, groupKey, linksTo, listRows, Params, textExpr, valueExpr, type Viewer } from '../row/rows.ts'

// 執行「問問看」的查詢。欄位都從系統目錄查，值一律走參數，並用提問的人自己的權限連線。

const NEGATIVE = new Set(['isNot', 'notContains', 'isFalse', 'empty'])
const COMPARE: Record<string, string> = { is: '=', isNot: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }
/** 最多幾組；再多就不是用看的了。 */
const MAX_GROUPS = 200

function days(cat: Catalog, table: Table, from: string, to: string) {
  const [a, b] = [cat.field(table, from), cat.field(table, to)]
  if (a.kind !== 'date' || b.kind !== 'date') throw new UserError(`「${from}」和「${to}」不能算相差幾天。`)
  return `(${valueExpr(cat, table, b)} - ${valueExpr(cat, table, a)})`
}

/** 連過來的資料有幾筆，或某個欄位的合計；exists 用的是同一段 from。 */
function incoming(cat: Catalog, table: Table, f: Pick<AskFilter, 'field' | 'from' | 'where' | 'sum'>, params: Params, viewer: Viewer) {
  const source = cat.table(f.field)
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有可以連結的編號。`)
  const also = (f.where ?? []).map((w) => (w.link === undefined ? filterSql(cat, source, w, params, viewer, 'k') : linked(cat, source, { ...w, link: w.link }, params, viewer, 'k'))).filter((c) => c !== null)
  const from = `from ${cat.ref(source)} k where ${[linksTo(cat, source, cat.field(source, f.from!), 'k', `r.${quote(table.primaryKey)}`), ...also].join(' and ')}`
  const added = f.sum === undefined ? null : cat.field(source, f.sum)
  if (added && (added.kind !== 'number' || added.lookup || added.rollup)) throw new UserError(`「${f.sum}」不能加起來。`)
  return { from, size: `(select ${added ? `coalesce(sum(${valueExpr(cat, source, added, 'k')}), 0)` : 'count(*)'} ${from})` }
}

function condition(cat: Catalog, table: Table, f: AskFilter, params: Params, viewer: Viewer): string | null {
  if (f.from !== undefined) {
    const { from, size } = incoming(cat, table, f, params, viewer)
    if (f.op === 'isTrue' || f.op === 'isFalse') return `${f.op === 'isFalse' ? 'not ' : ''}exists (select ${from})`
    if (!Object.hasOwn(COMPARE, f.op)) throw new UserError(`「${f.field}」不能這樣比。`)
    if (!f.than && !/^-?\d{1,15}(\.\d{1,6})?$/.test(f.value ?? '')) throw new UserError('要比的數字不完整。')
    return `${size} ${COMPARE[f.op]} ${f.than ? expected(cat, table, f.than) : `${params.add(f.value)}::numeric`}`
  }
  if (f.to !== undefined) {
    if (!Object.hasOwn(COMPARE, f.op) || !/^\d{1,5}$/.test(f.value ?? '')) throw new UserError('天數的條件不完整。')
    return `${days(cat, table, f.field, f.to)} ${COMPARE[f.op]} ${params.add(f.value)}::int`
  }
  if (f.than !== undefined) {
    const a = cat.field(table, f.field)
    if ((f.op === 'is' || f.op === 'isNot') && f.than.times === undefined && f.than.rate === undefined) {
      const via = f.than.link === undefined ? null : cat.field(table, f.than.link)
      if (via && (via.kind !== 'link' || via.lookup)) throw new UserError(`「${f.than.link}」不是連結欄位。`)
      const owner = via ? cat.table(via.linkTable!) : table
      const b = cat.field(owner, f.than.field)
      if ([a, b].some((x) => !['text', 'select', 'number', 'date', 'person', 'link'].includes(x.kind)) || (via && (b.lookup || b.rollup))) throw new UserError(`「${f.field}」和「${f.than.field}」不能這樣比。`)
      const other = via ? `(select ${textExpr(cat, owner, b, 'l')} from ${cat.ref(owner)} l where l.${quote(owner.primaryKey!)} = r.${quote(via.name)})` : textExpr(cat, table, b)
      // 有一邊沒有填時，看不出一不一樣。
      return `coalesce(${textExpr(cat, table, a)} ${f.op === 'is' ? '=' : '<>'} ${other}, false)`
    }
    if (a.kind === 'date' && Object.hasOwn(COMPARE, f.op) && f.than.times === undefined && f.than.rate === undefined) return `coalesce(${valueExpr(cat, table, a)} ${COMPARE[f.op]} ${factor(cat, table, f.than, 'date')}, false)`
    if (!Object.hasOwn(COMPARE, f.op) || a.kind !== 'number') throw new UserError(`「${f.field}」不能這樣比。`)
    return `${valueExpr(cat, table, a)} ${COMPARE[f.op]} ${expected(cat, table, f.than)}`
  }
  if (f.link === undefined) return filterSql(cat, table, f, params, viewer)
  return linked(cat, table, { ...f, link: f.link }, params, viewer, 'r')
}

/** 連結對象符合條件。 */
function linked(cat: Catalog, table: Table, f: Filter & { link: string }, params: Params, viewer: Viewer, row: 'r' | 'k') {
  const link = cat.field(table, f.link)
  if (link.kind !== 'link' || link.lookup) throw new UserError(`「${f.link}」不是連結欄位。`)
  const target = cat.table(link.linkTable!)
  const inner = filterSql(cat, target, f, params, viewer, 'l')
  return inner && `coalesce((select ${inner} from ${cat.ref(target)} l where l.${quote(target.primaryKey!)} = ${row}.${quote(link.name)}), ${NEGATIVE.has(f.op)})`
}

/** 全部的條件，再加上只取前幾筆。 */
const whereOf = (cat: Catalog, table: Table, { match, filters, sorts, take }: Omit<AskPlan, 'calc' | 'versus'>, viewer: Viewer) => (params: Params) => {
  const all = () => {
    const parts = filters.map((f) => condition(cat, table, f, params, viewer)).filter((c) => c !== null)
    return parts.length ? `(${parts.join(match === 'any' ? ' or ' : ' and ')})` : 'true'
  }
  if (take === null || !sorts[0] || !table.primaryKey) return [all()]
  const by = sorts[0].times !== undefined ? `(${valueExpr(cat, table, cat.field(table, sorts[0].field))} * ${factor(cat, table, { field: sorts[0].times })})` : sorts[0].to !== undefined ? days(cat, table, sorts[0].field, sorts[0].to) : valueExpr(cat, table, cat.field(table, sorts[0].field))
  const pk = quote(table.primaryKey)
  return [`r.${pk} in (select t.id from (select r.${pk} as id, rank() over (order by ${by} ${sorts[0].desc ? 'desc' : 'asc'}) as place from ${cat.ref(table)} r where ${all()} and ${by} is not null) t where t.place <= ${params.add(take)}::int)`]
}

/** 要比的數字：另一個欄位，可以先乘上數量與折數。 */
function expected(cat: Catalog, table: Table, { field, link, times, rate }: NonNullable<AskFilter['than']>) {
  return `(${factor(cat, table, { field, link })}${times === undefined ? '' : ` * ${factor(cat, table, { field: times })}`}${rate === undefined ? '' : ` * ${Number(rate)}`})`
}

/** 相乘的另一個欄位。 */
function factor(cat: Catalog, table: Table, { field, link }: NonNullable<AskCalc['times']>, kind: 'number' | 'date' = 'number') {
  const via = link === undefined ? null : cat.field(table, link)
  if (via && (via.kind !== 'link' || via.lookup)) throw new UserError(`「${link}」不是連結欄位。`)
  const owner = via ? cat.table(via.linkTable!) : table
  const f = cat.field(owner, field)
  if (f.kind !== kind || (via && (f.lookup || f.rollup))) throw new UserError(`「${field}」不能這樣用。`)
  return via ? `(select ${valueExpr(cat, owner, f, 'l')} from ${cat.ref(owner)} l where l.${quote(owner.primaryKey!)} = r.${quote(via.name)})` : valueExpr(cat, table, f)
}

function amount(cat: Catalog, table: Table, { op, field, to, times, per, copies, minus, days: from, unit }: AskCalc, today: string, share: string | null) {
  // 「預算用了幾趴」：兩個欄位的合計相除，只算兩個都有填的。
  if (unit === '%') {
    const [a, b] = [field, per].map((name) => (name === undefined ? undefined : cat.field(table, name)))
    if (a?.kind !== 'number' || b?.kind !== 'number' || op !== 'sum' || share || from || to !== undefined || times || copies !== undefined || minus !== undefined) throw new UserError('百分比的算法不完整。')
    return `trim_scale(round(100 * sum(${valueExpr(cat, table, a)})::numeric / nullif(sum(${valueExpr(cat, table, b)}), 0), 2))::text`
  }
  if (unit !== undefined && (share || from || to !== undefined || per !== undefined || copies !== undefined || minus !== undefined || !['sum', 'avg', 'min', 'max', 'spread'].includes(op))) throw new UserError('換算單位的算法不完整。')
  if (share) {
    const f = op === 'sum' ? cat.field(table, field!) : null
    if (f ? f.kind !== 'number' : op !== 'count') throw new UserError('比例的算法不完整。')
    const part = f ? `sum(${valueExpr(cat, table, f)})` : 'count(*)'
    return `trim_scale(round(100 * coalesce(${part} filter (where ${share}), 0)::numeric / nullif(${part}, 0), 2))::text`
  }
  if (op === 'count') return 'count(*)::text'
  const f = cat.field(table, field!)
  if (op === 'distinct') return `count(distinct ${f.kind === 'link' ? textExpr(cat, table, f) : `nullif(${valueExpr(cat, table, f)}::text, '')`})::text`
  const dated = f.kind === 'date' || f.kind === 'datetime'
  if (from) {
    if (!dated) throw new UserError(`「${f.name}」不是日期。`)
    return `${op}((${today} - ${valueExpr(cat, table, f)}::date)${from === 'since' ? '' : ' * -1'})::text`
  }
  if (to === undefined && f.kind !== 'number' && !(dated && (op === 'min' || op === 'max'))) throw new UserError(`「${f.name}」不能這樣計算。`)
  if (per !== undefined) {
    const by = cat.field(table, per)
    if (f.kind !== 'number' || by.kind !== 'number') throw new UserError('平均的算法不完整。')
    return `trim_scale(round(sum(${valueExpr(cat, table, f)})::numeric / nullif(sum(${valueExpr(cat, table, by)}), 0), 2))::text`
  }
  if (unit !== undefined) {
    const rate = f.kind === 'number' ? unitRate(f.name, unit) : null
    if (rate === null) throw new UserError(`「${f.name}」不能換成${unit}。`)
    const one = `(${valueExpr(cat, table, f)}${times ? ` * ${factor(cat, table, times)}` : ''})`
    return `trim_scale(round((${op === 'spread' ? `max(${one}) - min(${one})` : `${op}(${one})`})::numeric * ${rate.toFixed(12)}, 2))::text`
  }
  if (times && f.kind !== 'number') throw new UserError(`「${f.name}」不能用來相乘。`)
  if (copies !== undefined) return `trim_scale(round((${op}(${valueExpr(cat, table, f)}) * ${Number(copies)})::numeric, 2))::text`
  if (minus !== undefined && (f.kind !== 'number' || to !== undefined)) throw new UserError(`「${f.name}」不能用來相減。`)
  const plain = to !== undefined ? days(cat, table, f.name, to) : times ? `(${valueExpr(cat, table, f)} * ${factor(cat, table, times)})` : valueExpr(cat, table, f)
  const value = minus === undefined ? plain : `(${plain} - ${factor(cat, table, { field: minus })})`
  if (op === 'spread') return `trim_scale((max(${value}) - min(${value}))::numeric)::text`
  return op === 'avg' ? `trim_scale(round(avg(${value})::numeric, 2))::text` : dated && to === undefined ? `${op}(${value})::text` : `trim_scale(${op}(${value})::numeric)::text`
}

/** 兩個欄位並排比時，只看兩個都有填的，不然還沒有實際數字的月份也會被拿來比。 */
function bothFilled(cat: Catalog, table: Table, a: string, b: string) {
  return [a, b].map((name) => {
    const f = cat.field(table, name)
    if (f.kind !== 'number') throw new UserError(`「${name}」不能放在一起比。`)
    return `${valueExpr(cat, table, f)} is not null`
  }).join(' and ')
}

/** 這個欄位和連過來的合計比。 */
function compared(cat: Catalog, table: Table, { op, field, against, ...others }: AskCalc, params: Params, viewer: Viewer) {
  const f = cat.field(table, field!), { as, ...f2 } = against!
  if (op !== 'sum' || f.kind !== 'number' || others.also !== undefined || others.unit !== undefined || others.minus !== undefined || others.per !== undefined || others.times || others.copies !== undefined || others.to !== undefined || others.days || others.share) throw new UserError('和別張表比的算法不完整。')
  const [mine, theirs] = [valueExpr(cat, table, f), incoming(cat, table, f2, params, viewer).size]
  if (as === 'cover') return `trim_scale(round(sum(${mine})::numeric / nullif(sum(${theirs}), 0), 2))::text`
  return as === 'times' ? `trim_scale(round(sum(${theirs})::numeric / nullif(sum(${mine}), 0), 2))::text` : `trim_scale(sum(${as === 'left' ? `${mine} - ${theirs}` : `${theirs} - ${mine}`})::numeric)::text`
}

/** 「平均一個月多少」：合計除以有資料的月數；沒有資料的月份不算，因為可能只是還沒登記。 */
function paced(cat: Catalog, table: Table, { op, field, each, ...others }: AskCalc, params: Params, viewer: Viewer) {
  const f = op === 'count' ? null : cat.field(table, field!), on = cat.field(table, each!.field)
  if ((f ? op !== 'sum' || f.kind !== 'number' : false) || !['date', 'datetime'].includes(on.kind) || Object.entries(others).some(([k, v]) => v !== undefined && !['by', 'top', 'having'].includes(k))) throw new UserError('每段時間平均的算法不完整。')
  // 還沒填實際支出的月份不算，不然平均會變小。
  const filled = f ? `${valueExpr(cat, table, f)} is not null` : 'true', day = `${valueExpr(cat, table, on)} is not null`
  return `trim_scale(round((${f ? `sum(${valueExpr(cat, table, f)})` : 'count(*)'} filter (where ${day}))::numeric / nullif(count(distinct ${chartKey(cat, table, on, each!.every, params, viewer)}) filter (where ${filled}), 0), 2))::text`
}

async function calculate(db: Db, cat: Catalog, table: Table, plan: AskPlan, calc: AskCalc, viewer: Viewer) {
  const params = new Params()
  const [where] = whereOf(cat, table, plan, viewer)(params)
  const value = calc.each ? paced(cat, table, calc, params, viewer) : calc.against ? compared(cat, table, calc, params, viewer) : amount(cat, table, calc, calc.days ? `${params.add(viewer.clock?.today ?? new Date().toISOString().slice(0, 10))}::date` : '',
    calc.share ? whereOf(cat, table, { match: 'all', filters: calc.share, sorts: [], take: null }, viewer)(params)[0]! : null)
  const { by, top, having } = calc
  if (calc.also !== undefined && (!['sum', 'avg', 'min', 'max'].includes(calc.op) || calc.minus !== undefined || calc.unit !== undefined || calc.per !== undefined || calc.times || calc.copies !== undefined || calc.to !== undefined || calc.days || calc.share)) throw new UserError('放在一起比的算法不完整。')
  const other = calc.also ?? (calc.times ? undefined : calc.unit === '%' ? calc.per : calc.minus)
  const both = other === undefined ? '' : bothFilled(cat, table, calc.field!, other)
  const beside = calc.also === undefined ? '' : `, ${amount(cat, table, { op: calc.op, field: calc.also! }, '', null)} as also`
  const base = both ? `${where} and ${both}` : where
  if (!by) {
    const { rows: [r] } = await db.query<{ value: string | null; count: number; also?: string | null }>(`select ${value} as value, count(*)::int as count${beside} from ${cat.ref(table)} r where ${base}`, params.values)
    return [{ label: null as string | null, ...r! }]
  }
  const link = by.link === undefined ? null : cat.field(table, by.link)
  if (link && link.kind !== 'link') throw new UserError(`「${by.link}」不是連結欄位。`)
  const owner = link ? cat.table(link.linkTable!) : table
  const f = cat.field(owner, by.field)
  const dated = f.kind === 'date' || f.kind === 'datetime'
  if (f.kind === 'longtext' || f.kind === 'image' || f.kind === 'file' || f.kind === 'links' || f.kind === 'other' || (link && (f.kind === 'multi' || dated))) throw new UserError(`「${f.name}」不能用來分組。`)
  const key = f.kind === 'multi' ? 'u.v' : dated ? chartKey(cat, table, f, by.every ?? 'month', params, viewer)
    : link ? `(select ${f.kind === 'link' ? textExpr(cat, owner, f, 'l') : `nullif(${valueExpr(cat, owner, f, 'l')}::text, '')`} from ${cat.ref(owner)} l where l.${quote(owner.primaryKey!)} = r.${quote(link.name)})`
    : f.kind === 'link' ? textExpr(cat, table, f) : groupKey(cat, table, f)
  const { rows: groups } = await db.query<{ label: string | null; value: string | null; count: number; also?: string | null }>(
    `select ${key} as label, ${value} as value, count(*)::int as count${beside} from ${cat.ref(table)} r ${f.kind === 'multi' ? `cross join lateral unnest(${valueExpr(cat, table, f)}::text[]) u(v)` : ''} where ${base} group by 1 limit 5000`, params.values)
  const named = (label: string | null) => (f.kind === 'checkbox' ? (label === 'true' ? '是' : '否') : !label || !dated ? label : by.every === 'quarter' ? `${label.slice(0, 4)} 第 ${Math.ceil(Number(label.slice(5, 7)) / 3)} 季` : label.slice(0, by.every === 'year' ? 4 : by.every === 'day' || by.every === 'week' ? 10 : 7))
  const size = (r: { value: string | null }) => (r.value === null ? -Infinity : Number(r.value))
  const enough = (n: number, limit: number) => ({ is: n === limit, gt: n > limit, gte: n >= limit, lt: n < limit, lte: n <= limit })[having!.op]
  const rows = having ? groups.filter((r) => r.label !== null && r.value !== null && enough(Number(r.value), Number(having.value))) : groups
  if (top) {
    const sorted = rows.filter((r) => r.label !== null && r.value !== null).sort((a, b) => (top.desc ? size(b) - size(a) : size(a) - size(b)))
    const last = sorted[Math.min(top.n, sorted.length) - 1]
    return last ? sorted.filter((r) => (top.desc ? size(r) >= size(last) : size(r) <= size(last))).map((r) => ({ ...r, label: named(r.label) })) : []
  }
  const place = (r: { label: string | null }) => (r.label === null ? Infinity : f.options ? f.options.indexOf(r.label) : 0)
  rows.sort((a, b) => place(a) - place(b) || (dated ? (a.label! < b.label! ? -1 : 1) : size(b) - size(a)))
  return rows.slice(0, MAX_GROUPS).map((r) => ({ ...r, label: named(r.label) }))
}

export type Result = Pick<Answer, 'rows' | 'total' | 'value' | 'groups' | 'sides' | 'near' | 'also' | 'skipped'>

export async function runPlan(db: Db, cat: Catalog, table: Table, plan: AskPlan, limit: number, viewer: Viewer): Promise<Result> {
  // 只看月份的條件也交給 listRows，生日才會照幾號排，不是照哪一年生的。
  const yearly = (p: AskPlan) => (p.match === 'all' ? p.filters.filter((f) => f.op === 'during' && f.value?.endsWith('（每年）') && f.link === undefined && f.from === undefined) : [])
  const page = (p: AskPlan, n: number) => listRows(db, cat, table, { match: 'all', filters: yearly(p), search: '', offset: 0, sorts: p.sorts, limit: n, also: whereOf(cat, table, p, viewer) }, viewer)
  const { calc, versus, filters } = plan
  const { rows, total } = await page(versus ? { ...plan, match: 'all', filters } : plan, limit)
  const result: Result = { rows, total, value: null, groups: null, sides: null, near: [] }
  if (!total && plan.match === 'all' && filters.length > 1) {
    for (const [i] of filters.entries()) {
      const { total: count } = await page({ ...plan, filters: filters.toSpliced(i, 1) }, 1)
      if (count) result.near.push({ without: i, count })
    }
  }
  if (versus && calc) {
    const items = []
    for (const s of versus.sides) {
      const [r] = await calculate(db, cat, table, { ...plan, filters: [...filters, ...s.filters] }, { ...calc, by: undefined, top: undefined }, viewer)
      items.push({ label: s.label, value: r!.value, count: r!.count })
    }
    const sizes = items.map((x) => Number(x.value ?? NaN))
    const known = sizes.every((n) => Number.isFinite(n))
    const best = versus.desc ? Math.max(...sizes) : Math.min(...sizes)
    result.sides = {
      items,
      diff: known && items.length === 2 ? String(Number(Math.abs(sizes[0]! - sizes[1]!).toPrecision(12))) : null,
      winner: known && sizes.filter((n) => n === best).length === 1 ? items[sizes.indexOf(best)]!.label : null,
    }
  } else if (calc) {
    const groups = await calculate(db, cat, table, plan, calc, viewer)
    if (calc.by) result.groups = groups
    else { result.value = groups[0]!.value; if (calc.also !== undefined) result.also = groups[0]!.also ?? null }
    const other = calc.also ?? (calc.unit === '%' ? calc.per : calc.minus)
    if (other !== undefined && !calc.times && calc.field) {
      const params = new Params()
      const [where] = whereOf(cat, table, plan, viewer)(params)
      const { rows: [r] } = await db.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(table)} r where ${where} and not (${bothFilled(cat, table, calc.field, other)})`, params.values)
      if (r!.n) result.skipped = r!.n
    }
  }
  return result
}
