import { unfinished } from '../../shared/row/done.ts'
import type { RowQuery as Sent } from '../../shared/row/api.ts'
import type { ChartQuery } from '../../shared/view/api.ts'
import pg from 'pg'
import { CODE_NAME, csvLine } from '../../shared/import/csv.ts'
import { FILE_REF, FILES_VALUE } from '../../shared/row/files.ts'
import { PICTURE_VALUE } from '../../shared/row/pictures.ts'
import { comparable, comparesText, canChart, canChartTotal, canGroup, isBorrowed, OPS, opNeedsValue, annualMonth, periodRange, searchTerms, sortIds, splitMulti, totalsFor, type Attached, type Backlink, type CellValue, type ChartData, type ChartKey, type Clock, type Every, type Field, type Formula, type Filter, type Group, type Numbering, type Reminder, type Rollup, type Row, type RowPage, type Table, type Total, type Totals, type LinkCounts } from '../../shared/types.ts'
import { groupBy } from '../../shared/table/spread.ts'
import { formulaSql } from '../table/formulaSql.ts'
import type { Catalog } from '../table/catalog.ts'
import { isPooled, quote, type Db } from '../db.ts'
import { decidingColumns } from '../access/deciding.ts'
import { isPgError, NEEDS_YES, SHELVED, UserError } from '../errors.ts'
import { covered } from '../access/masks.ts'
import { Params } from './params.ts'
import { amountSql } from './amounts.ts'
import { textDateSql } from './textDates.ts'
import { full, half } from '../../shared/row/width.ts'
import { checkCircle } from './circle.ts'

export { Params }

// SQL 只由系統目錄查到的名稱（加引號）和固定片段組成，使用者的值一律走參數。
export const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`

/** 把內容裡的全形換成半形，只換這次要找的字。字少時一個一個換比較快（百萬筆實測，四個字以內）。 */
function halfSql(sql: string, chars: string[], params: Params) {
  const pairs = [...new Set(chars.flatMap((c) => [c.toLowerCase(), c.toUpperCase()]))].flatMap((c) => full(c) === null ? [] : [[full(c)!, c]] as const)
  if (!pairs.length) return sql
  if (pairs.length <= 4) return pairs.reduce((s, [from, to]) => `replace(${s}, ${params.add(from)}, ${params.add(to)})`, `(${sql}) collate "C"`)
  return `translate(${sql}, ${params.add(pairs.map(([from]) => from).join(''))}, ${params.add(pairs.map(([, to]) => to).join(''))})`
}

/**
 * 文字裡有沒有這段字，不分大小寫、全形半形。資料多時 ilike 很慢；中文與數字沒有大小寫，英文字母用 C 的規則轉成小寫就好。
 * exact 時分全形半形：限制誰看得到的條件用這種，存好的權限才不會因為比對變寬而多看到資料。
 */
export function hasText(sql: string, value: string, params: Params, exact = false) {
  if (!exact) { value = half(value); sql = halfSql(sql, [...value], params) }
  const cased = [...value].filter((c) => c.toLowerCase() !== c.toUpperCase())
  if (!cased.length) return `(${sql}) collate "C" like ${params.add(likePattern(value))}`
  if (cased.every((c) => /[a-z]/i.test(c))) return `lower((${sql}) collate "C") like ${params.add(likePattern(value.toLowerCase()))}`
  // 上面換全形時用了 C 的規則，它不認得 é 這類字的大小寫。
  return `(${sql}) collate "default" ilike ${params.add(likePattern(value))}`
}

/** 代表名稱以外的代號，例如料號、工號。 */
export const codeField = (table: Table) => table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && !isBorrowed(f) && CODE_NAME.test(f.name))

export function labelOf(target: Table, alias: string) {
  return `${alias}.${quote(target.labelField ?? target.primaryKey!)}::text`
}

/** 連到的每一筆，依編號排列；只包含看得到的。pick 是要取出的內容，對方是 l。 */
function linksExpr(cat: Catalog, f: Field, row: string, pick: (id: string) => string, separator: string) {
  const { table, from, to } = f.via!
  const target = cat.table(f.linkTable!)
  const id = `l.${quote(target.primaryKey!)}`
  const order = ['text', 'longtext'].includes(cat.field(target, target.primaryKey!).kind) ? `${id} collate "C"` : id
  return `(select string_agg(${pick(`${id}::text`)}, ${separator} order by ${order}) from ${cat.ref(table)} j join ${cat.ref(target)} l on ${id} = j.${quote(to)} where j.${quote(from)} = ${row})`
}
const linkNames = (cat: Catalog, table: Table, f: Field, row: string, separator: string) =>
  linksExpr(cat, f, `${row}.${quote(table.primaryKey!)}`, (id) => `coalesce(nullif(replace(${labelOf(cat.table(f.linkTable!), 'l')}, E'\\n', ' '), ''), '#' || ${id})`, separator)

/** source 的資料（在 SQL 裡叫 alias）有沒有用這個欄位連到 id。 */
export const linksTo = (cat: Catalog, source: Table, link: Field, alias: string, id: string) => (link.via
  ? `${alias}.${quote(source.primaryKey!)} in (select j.${quote(link.via.from)} from ${cat.ref(link.via.table)} j where j.${quote(link.via.to)} = ${id})`
  : `${alias}.${quote(link.name)} = ${id}`)

/** 和 linksTo 一樣，但 ids 是好幾筆的編號（文字的陣列）。 */
export const linkedToAny = (cat: Catalog, source: Table, link: Field, alias: string, ids: string) => {
  const target = cat.table(link.linkTable!), list = `any(${ids}::text[]::${cat.field(target, target.primaryKey!).pgType}[])`
  return link.via
    ? `${alias}.${quote(source.primaryKey!)} in (select j.${quote(link.via.from)} from ${cat.ref(link.via.table)} j where j.${quote(link.via.to)} = ${list})`
    : `${alias}.${quote(link.name)} = ${list}`
}

/** 這幾筆裡，還有別的資料連著的是哪幾筆。 */
export async function linkedRows(db: Db, cat: Catalog, table: Table, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>(), links = cat.incomingLinks(table.name).filter((l) => !l.field.lookup && l.table.primaryKey)
  for (const id of ids) for (const l of links) {
    const { rowCount } = await db.query(`select from ${cat.ref(l.table)} l where ${linkedToAny(cat, l.table, l.field, 'l', '$1')} limit 1`, [[id]])
    if (rowCount) { found.add(id); break }
  }
  return found
}

/** 只算某一種、某一段時間時的條件；每次查詢都照那個時區的今天重算。 */
function rollupWhere(cat: Catalog, source: Table, { during, only }: Rollup, as = 'k'): string[] {
  const one = only ? [`${valueExpr(cat, source, cat.field(source, only.field), as)}::text = ${pg.escapeLiteral(only.value)}`] : []
  if (!during) return one
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: during.timeZone, dateStyle: 'short' }).format(new Date())
  const range = periodRange(during.value, today)!
  const at = (day: string) => `'${day}'::date${source.fields.find((f) => f.name === during.field)!.kind === 'date' ? '' : `::timestamp at time zone ${pg.escapeLiteral(during.timeZone)}`}`
  return [...one, `${as}.${quote(during.field)} >= ${at(range.from)} and ${as}.${quote(during.field)} < ${at(range.to)}`]
}

const blankTotal = (table: Table, from: string) => table.fields.some((f) => f.cell?.table === from)

/** 統計的那個數字；as 是連過來的資料在 SQL 裡的名稱。 */
function rollupTotal(cat: Catalog, table: Table, { total, table: from }: Rollup, as = 'k') {
  if (!total) return 'count(*)::numeric'
  const source = cat.table(from), inner = valueExpr(cat, source, cat.field(source, total.field), as)
  // 一筆都沒有時，合計是 0，不是不知道；照寬表填的那幾格都空白時，合計也空白。
  if (total.op === 'sum') return blankTotal(table, from) ? `sum(${inner})` : `trim_scale(coalesce(sum(${inner}), 0)::numeric)`
  return total.op === 'avg' ? `trim_scale(round(avg(${inner})::numeric, 2))` : `${total.op}(${inner})`
}

/** 相差幾天。兩邊都是日期時是整數；都有時間時算到小數兩位，才不必猜是哪個時區的哪一天。 */
function daysBetween(cat: Catalog, table: Table, { from, to }: NonNullable<Field['days']>, row: string) {
  const timed = [from, to].some((p) => 'field' in p && cat.field(table, p.field).kind === 'datetime')
  const [a, b] = [from, to].map((p) => ('field' in p ? valueExpr(cat, table, cat.field(table, p.field), row) : `${pg.escapeLiteral(p.at)}::${timed ? 'timestamptz' : 'date'}`))
  return timed ? `trim_scale(round((extract(epoch from (${b}) - (${a})) / 86400)::numeric, 2))` : `((${b}) - (${a}))::numeric`
}

/** 欄位的內容；帶出來的欄位現查對方的資料，所以看不看得到由對方表格的權限決定。 */
export function valueExpr(cat: Catalog, table: Table, f: Field, row = 'r'): string {
  if (f.days) return daysBetween(cat, table, f.days, row)
  if (f.dated) return textDateSql(valueExpr(cat, table, cat.field(table, f.dated), row))
  if (f.amount) return amountSql(valueExpr(cat, table, cat.field(table, f.amount.of), row), f.amount)
  if (f.rollup) {
    const source = cat.table(f.rollup.table), as = row === 'k' ? 'm' : 'k'
    return `(select ${rollupTotal(cat, table, f.rollup, as)} from ${cat.ref(source)} ${as} where ${linksTo(cat, source, cat.field(source, f.rollup.link), as, `${row}.${quote(table.primaryKey!)}`)}${rollupWhere(cat, source, f.rollup, as).map((w) => ` and ${w}`).join('')})`
  }
  if (f.cell) {
    const { table: detail, link, by, at, value } = f.cell
    return `(select c.${quote(value)} from ${cat.ref(detail)} c where c.${quote(link)} = ${row}.${quote(table.primaryKey!)} and c.${quote(by)} = ${pg.escapeLiteral(at)}::${cat.field(cat.table(detail), by).pgType})`
  }
  if (f.via) return linksExpr(cat, f, `${row}.${quote(table.primaryKey!)}`, (id) => id, `E'\\n'`)
  if (f.live) return `(${liveFormula(cat, table, f.formula!, row)})`
  if (!f.lookup) return `${row}.${quote(f.name)}`
  const target = cat.table(cat.field(table, f.lookup.link).linkTable!)
  const field = cat.field(target, f.lookup.field)
  // 一層一層往外接時，每一層只會用到緊鄰的外面那一層，所以兩個名稱輪流用就不會弄混。
  const as = row === 'k' ? 'm' : 'k'
  const value = field.kind === 'link' || field.via ? textExpr(cat, target, field, as) : valueExpr(cat, target, field, as)
  return `(select ${value} from ${cat.ref(target)} ${as} where ${as}.${quote(target.primaryKey!)} = ${row}.${quote(f.lookup.link)})`
}

/** 讀取時才算的算式。累加時把這一筆以前的都加起來；同一天照編號，也就是登記的先後。 */
export function liveFormula(cat: Catalog, table: Table, formula: Formula, row = 'r'): string {
  const kindOf = (name: string) => cat.field(table, name).kind
  const { running, share, text, ...each } = formula
  if (text) {
    // 日期和數字照畫面上的寫法；有一格空白就照設定不寫，免得送出少了名字的通知。
    const said = (name: string) => {
      const f = cat.field(table, name), v = valueExpr(cat, table, f, row)
      if (f.kind === 'number' && !CODE_NAME.test(f.name)) return `rtrim(to_char(${v}, 'FM999,999,999,999,999,990.999999'), '.')`
      if (f.kind === 'date') return `to_char(${v}, 'YYYY/MM/DD')`
      if (f.kind === 'datetime') return `to_char(${v} at time zone ${pg.escapeLiteral(text.timeZone)}, 'YYYY/MM/DD HH24:MI')`
      if (f.kind === 'checkbox') return `case when ${v} then '是' else '否' end`
      return textExpr(cat, table, f, row)
    }
    const used = text.parts.flatMap((p) => p.field ?? []), blank = [...new Set(used)].map((n) => `nullif(${textExpr(cat, table, cat.field(table, n), row)}, '')`).join(', ')
    return `(case when ${formula.needAll ? `num_nulls(${blank}) = 0` : `num_nonnulls(${blank}) > 0`}${text.over ? ` and ${valueExpr(cat, table, cat.field(table, text.over), row)} > 0` : ''} then concat(${text.parts.map((p) => (p.field === undefined ? `${pg.escapeLiteral(p.text ?? '')}::text` : said(p.field))).join(', ')}) end)`
  }
  if (share !== undefined) {
    // 只看得到一部分的人，分母不完整，算出來會是錯的。
    if (table.limit) return 'null::numeric'
    // 四捨五入的差額算在占最多的那一筆，加起來才會剛好。
    const u = `${row}u`, pk = quote(table.primaryKey!), part = valueExpr(cat, table, cat.field(table, each.first), u), all = `(${share})::numeric`, places = /\.(\d+)/.exec(share)?.[1]?.length ?? 0
    return `((select jsonb_object_agg(id, trim_scale(v + case when n = 1 then ${all} - s else 0 end)) from (select id, v, sum(v) over () as s, row_number() over (order by w desc, pk) as n from (select ${u}.${pk}::text as id, ${u}.${pk} as pk, ${part} as w, round(${all} * ${part} / nullif(sum(${part}) over (), 0), ${places}) as v from ${cat.ref(table)} ${u} where ${part} is not null) a) b) ->> ${row}.${pk}::text)::numeric`
  }
  if (!running) return formulaSql(formula, kindOf, (name) => valueExpr(cat, table, cat.field(table, name), row))
  // 全部只算一次，再用編號查每一筆；一筆一筆各自加總的話，幾千筆就要等好幾秒。
  const u = `${row}u`, value = (name: string) => valueExpr(cat, table, cat.field(table, name), u), pk = quote(table.primaryKey!), by = value(running.by)
  const over = `${running.each ? `partition by ${value(running.each)} ` : ''}order by ${by}, ${u}.${pk}`
  return `((select jsonb_object_agg(id, v) from (select ${u}.${pk}::text as id, (${running.start ? `(${running.start})::numeric + ` : ''}trim_scale(sum(${formulaSql(each, kindOf, value)}) over (${over})))::text as v from ${cat.ref(table)} ${u} where ${by} is not null) t) ->> ${row}.${pk}::text)::numeric`
}

/** 欄位顯示出來的文字；連結欄位是對方資料的名稱。 */
export function textExpr(cat: Catalog, table: Table, f: Field, row = 'r'): string {
  if (f.via) return linkNames(cat, table, f, row, `'、'`)
  const col = valueExpr(cat, table, f, row)
  if (f.kind === 'multi') return `array_to_string(${col}, '、')`
  // 找的、排的與下載的都是檔名。
  if (f.kind === 'file') return `replace(regexp_replace(${col}, '${FILE_REF}', '', 'g'), E'\\n', '、')`
  return f.kind === 'link' ? linkedName(cat, f, col) : `${col}::text`
}

/** 這個欄位出現過、符合 test 的每一種文字，沒有重複。先篩再去掉重複，資料多時才快。 */
export function distinctText(cat: Catalog, table: Table, f: Field, test: (sql: string) => string) {
  const link = f.lookup ? cat.field(table, f.lookup.link) : f.kind === 'link' ? f : null
  if (!link) return `select distinct ${textExpr(cat, table, f)} as v from ${cat.ref(table)} r where ${test(textExpr(cat, table, f))}`
  // 從對方那邊找，不必替每一筆資料各查一次。
  const target = cat.table(link.linkTable!)
  const text = f.lookup ? textExpr(cat, target, cat.field(target, f.lookup.field), 'm') : labelOf(target, 'm')
  return `select distinct ${text} as v from ${cat.ref(target)} m where m.${quote(target.primaryKey!)} in (select r.${quote(link.name)} from ${cat.ref(table)} r) and ${test(text)}`
}

/** 這一欄的每種內容各有幾筆。 */
export function countedText(cat: Catalog, table: Table, f: Field, test: (sql: string) => string) {
  const cell = textExpr(cat, table, f)
  if (f.kind !== 'link' || isBorrowed(f)) return `select ${cell} as v, count(*) as n from ${cat.ref(table)} r where ${test(cell)} group by 1`
  // 先算連到同一筆的有幾筆，每個名稱就只要查一次。
  const target = cat.table(f.linkTable!), name = labelOf(target, 'm')
  return `select ${name} as v, sum(g.n) as n from (select r.${quote(f.name)} as id, count(*) as n from ${cat.ref(table)} r group by 1) g join ${cat.ref(target)} m on m.${quote(target.primaryKey!)} = g.id where ${test(name)} group by 1`
}

/** 連到的那一筆叫什麼；id 是它的編號。 */
export function linkedName(cat: Catalog, f: Field, id: string) {
  const target = cat.table(f.linkTable!)
  return `(select ${labelOf(target, 'l')} from ${cat.ref(target)} l where l.${quote(target.primaryKey!)} = ${id})`
}

/** 數字與日期顯示出來只會有這些字，搜尋其他的字時不必看。 */
const NUMERIC = /^[\d.,:/+\-eE]+$/

/**
 * 欄位顯示出來的文字符不符合 test。內容在別張表的，先找出對方符合的是哪幾筆，不必替每一筆資料各查一次。
 * 結果可能是 null，要當成不符合。
 */
export function textMatches(cat: Catalog, table: Table, f: Field, row: string, test: (sql: string) => string) {
  const link = f.lookup ? cat.field(table, f.lookup.link) : f.kind === 'link' ? f : null
  if (!link) return test(textExpr(cat, table, f, row))
  const target = cat.table(link.linkTable!)
  const text = f.lookup ? textExpr(cat, target, cat.field(target, f.lookup.field), 'm') : labelOf(target, 'm')
  return `${row}.${quote(link.name)} in (select m.${quote(target.primaryKey!)} from ${cat.ref(target)} m where ${test(text)})`
}

/** 搜尋的一段字在不在這個欄位；null 表示不可能在。 */
export function searchSql(cat: Catalog, table: Table, f: Field, said: string, params: Params, row = 'r') {
  const typed = half(said)
  // 畫面上的日期寫成 2026/11/04，資料庫裡是 2026-11-04；2026/1 也要找得到一月。
  const term = f.kind === 'date' || f.kind === 'datetime' ? typed.replace(/^(\d{4})[/-](\d{1,2})([/-]\d{1,2})?$/, (_, y: string, m: string, d?: string) => `${y}-${m.padStart(2, '0')}${d ? `-${d.slice(1).padStart(2, '0')}` : ''}`).replaceAll('/', '-') : typed
  if (f.kind === 'image') return null
  if (['number', 'date', 'datetime'].includes(f.kind) && !NUMERIC.test(term)) return null
  // 數字與日期欄位裡不會有全形。
  return textMatches(cat, table, f, row, (sql) => hasText(sql, term, params, ['number', 'date', 'datetime'].includes(f.kind)))
}

/** 誰在看、他的今天是哪一天。 */
export interface Viewer { email: string; clock?: Clock; /** 「包含」分全形半形，見 hasText。 */ exact?: true }

/** row 是這筆資料在 SQL 裡的名稱。 */
export function filterSql(cat: Catalog, table: Table, filter: Filter, params: Params, viewer: Viewer, row = 'r'): string | null {
  const f = cat.field(table, filter.field)
  // 編號可以一次指定好幾筆，例如「剛改的這幾筆」。
  if (!OPS[f.kind].includes(filter.op) && !(f.primaryKey && filter.op === 'oneOf')) throw new UserError(`「${f.name}」不支援這種篩選方式。`)
  if (filter.than !== undefined) {
    const other = cat.field(table, filter.than.field)
    if (!comparable(table.fields, filter).includes(other)) throw new UserError(`「${f.name}」不能和「${other.name}」比。`)
    return thanSql(filter.op, valueExpr(cat, table, f, row), valueExpr(cat, table, other, row), comparesText(f.kind))
  }
  return compareSql(f, valueExpr(cat, table, f, row), filter, params, viewer, (test) => textMatches(cat, table, f, row, test))
}

/** 和另一個欄位比；兩邊的類型先由 comparable 檢查過。 */
export const thanSql = (op: Filter['op'], col: string, other: string, /** 選項可能是資料庫自己的類型，和文字比之前先轉。 */ words = false) => words ? `(${col})::text ${op === 'is' ? '=' : 'is distinct from'} (${other})::text` : `${col} ${{ is: '=', isNot: 'is distinct from', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op as 'is']} ${other}`

/** col 是這個欄位在 SQL 裡的內容，matches 是用顯示出來的文字比對。 */
export function compareSql(f: Pick<Field, 'kind'>, col: string, filter: Filter, params: Params, viewer: Viewer, matches: (test: (sql: string) => string) => string): string | null {
  const value = filter.value ?? ''
  // 還沒填完的條件不影響結果。
  if (opNeedsValue(filter.op) && value === '') return null

  const cast = { number: 'numeric', date: 'date', datetime: 'timestamptz' }[f.kind as string]
  const typedCol = cast ? col : `${col}::text`
  if (filter.op === 'isMe') return `lower(${col}) = ${params.add(viewer.email)}`
  if (filter.op === 'within') {
    if (!/^\d{1,4}$/.test(value)) throw new UserError('天數請填 0 到 9999 的整數。')
    const { today, timeZone } = viewer.clock ?? { today: new Date().toISOString().slice(0, 10), timeZone: 'UTC' }
    const after = `(${params.add(today)}::date + ${params.add(value)}::int + 1)`
    return f.kind === 'date' ? `${col} < ${after}` : `${col} < ${after}::timestamp at time zone ${params.add(timeZone)}`
  }
  if (filter.op === 'during' || filter.op === 'notDuring') {
    const { today, timeZone } = viewer.clock ?? { today: new Date().toISOString().slice(0, 10), timeZone: 'UTC' }
    const month = annualMonth(value, today)
    if (month) {
      const inside = `extract(month from ${col}${f.kind === 'date' ? '' : ` at time zone ${params.add(timeZone)}`}) = ${params.add(String(month))}::int`
      return filter.op === 'during' ? `(${inside})` : `(${inside}) is not true`
    }
    const range = periodRange(value, today)
    if (!range) throw new UserError(`看不懂「${value}」這段時間。`)
    const at = (day: string) => `${params.add(day)}::date${f.kind === 'date' ? '' : `::timestamp at time zone ${params.add(timeZone)}`}`
    const inside = `(${col} >= ${at(range.from)} and ${col} < ${at(range.to)})`
    return filter.op === 'during' ? inside : `${inside} is not true`
  }
  if (filter.op === 'past') {
    const { today, timeZone } = viewer.clock ?? { today: new Date().toISOString().slice(0, 10), timeZone: 'UTC' }
    const start = `${params.add(today)}::date`
    return f.kind === 'date' ? `${col} < ${start}` : `${col} < ${start}::timestamp at time zone ${params.add(timeZone)}`
  }
  const param = () => params.add(value) + (cast ? `::${cast}` : '')

  if (f.kind === 'multi') {
    const has = () => `coalesce(${params.add(value)} = any(${col}::text[]), false)`
    switch (filter.op) {
      case 'contains': return has()
      case 'notContains': return `not ${has()}`
      case 'empty': return `coalesce(cardinality(${col}), 0) = 0`
      default: return `cardinality(${col}) > 0`
    }
  }

  switch (filter.op) {
    case 'contains': return matches((sql) => hasText(sql, value, params, viewer.exact))
    case 'notContains': return `not coalesce(${matches((sql) => hasText(sql, value, params, viewer.exact))}, false)`
    case 'is': return f.kind === 'link' ? matches((sql) => `${sql} = ${param()}`) : `${typedCol} = ${param()}`
    case 'oneOf': {
      const listed = () => `any(regexp_split_to_array(${params.add(value.trim())}::text, '\\s*、\\s*'))`
      return f.kind === 'link' ? matches((sql) => `${sql} = ${listed()}`) : `${col}::text = ${listed()}`
    }
    case 'isNot': return f.kind === 'link' ? `not coalesce(${matches((sql) => `${sql} = ${param()}`)}, false)` : `${typedCol} is distinct from ${param()}`
    case 'gt': return `${col} > ${param()}`
    case 'gte': return `${col} >= ${param()}`
    case 'lt': return `${col} < ${param()}`
    case 'lte': return `${col} <= ${param()}`
    case 'isTrue': return `${col} is true`
    case 'isFalse': return `${col} is not true`
    case 'empty': return `coalesce(${col}::text, '') = ''`
    case 'notEmpty': return `coalesce(${col}::text, '') <> ''`
  }
}

export function sortExpr(cat: Catalog, table: Table, f: Field, params: Params, row = 'r') {
  return ['link', 'links', 'multi', 'other'].includes(f.kind) ? textExpr(cat, table, f, row)
    : f.kind === 'select' && (!f.fixedOptions || f.formula) ? `array_position(${params.add(f.options)}::text[], ${valueExpr(cat, table, f, row)}::text)`
    : valueExpr(cat, table, f, row)
}

export const direction = (desc = false) => `${desc ? 'desc' : 'asc'} nulls last`

/** 分組的依據。沒勾選和沒填、空字串和沒填，看起來一樣就算同一組。 */
export function groupKey(cat: Catalog, table: Table, f: Field, row = 'r') {
  const col = valueExpr(cat, table, f, row)
  return f.kind === 'checkbox' ? `coalesce(${col}, false)::text` : `nullif(${col}::text, '')`
}

/** 組的先後：先依欄位自己的順序；名稱相同的連結、已經不在選項裡的值，再依內容各自排在一起。 */
const ownOrder = (cat: Catalog, table: Table, f: Field, params: Params) => (['text', 'longtext', 'checkbox'].includes(f.kind) ? 'null::text' : sortExpr(cat, table, f, params))

/** 整組的順序；連結的名稱每一組只查一次，不必每一筆都查。 */
export const groupOrder = (cat: Catalog, table: Table, f: Field, params: Params) =>
  (f.kind === 'link' ? linkedName(cat, f, `any_value(${valueExpr(cat, table, f)})`) : `any_value(${ownOrder(cat, table, f, params)})`)

/** 由外到內的分組欄位。 */
const levelsOf = (cat: Catalog, table: Table, q: Pick<RowQuery, 'group' | 'subgroup' | 'sorts'>) =>
  (q.group === undefined ? [] : [q.group, ...(q.subgroup === undefined || q.subgroup === q.group ? [] : [q.subgroup])]).map((name) => {
    const field = cat.field(table, name)
    return { field, key: groupKey(cat, table, field), desc: q.sorts.find((s) => s.field === name)?.desc }
  })

function totalSql(cat: Catalog, table: Table, f: Field, total: Total | 'distinct') {
  const col = f.kind === 'multi' ? `array_to_string(${valueExpr(cat, table, f)}, ',')` : valueExpr(cat, table, f)
  switch (total) {
    case 'sum':
      if (f.formula?.running) return `(array_agg(${col} order by ${valueExpr(cat, table, cat.field(table, f.formula.running.by))} desc, r.${quote(table.primaryKey!)} desc) filter (where ${col} is not null))[1]::text`
      return `sum(${col})::text`
    case 'avg': return `trim_scale(round(avg(${col})::numeric, 2))::text`
    case 'min': case 'max': return f.kind === 'datetime' ? `to_json(${total}(${col})) #>> '{}'` : `${total}(${col})::text`
    case 'distinct': return `count(distinct ${col})::text`
    case 'checked': return `(count(*) filter (where ${col}))::text`
    case 'filled': return `(count(*) filter (where ${col}::text <> ''))::text`
    case 'empty': return `(count(*) filter (where coalesce(${col}::text, '') = ''))::text`
  }
}

function selectList(cat: Catalog, table: Table) {
  const links = table.fields.filter((f) => f.kind === 'link' || f.via)
  const columns = [
    table.primaryKey ? `r.${quote(table.primaryKey)}::text` : 'null',
    ...table.fields.map((f) => {
      const col = valueExpr(cat, table, f)
      if (f.kind === 'multi') return `nullif(array_to_string(${col}, E'\\n'), '')`
      if (f.kind === 'datetime') return `to_json(${col}) #>> '{}'`
      return f.kind === 'other' || f.kind === 'link' ? `${col}::text` : col
    }),
    ...links.map((f) => (f.via ? linkNames(cat, table, f, 'r', `E'\\n'`) : textExpr(cat, table, f))),
  ]
  // 對方那張表只看得到一部分時，連到看不到的那一筆會沒有名稱；直接說看不到，不要只寫編號。
  const dim = links.map((f) => !f.via && !!cat.tables.find((t) => t.name === f.linkTable)?.limit)
  const toRow = (cells: any[]): Row => {
    const values: Row['values'] = Object.create(null)
    const labels: Row['labels'] = Object.create(null)
    table.fields.forEach((f, i) => { values[f.name] = cells[i + 1] })
    links.forEach((f, i) => { labels[f.name] = cells[1 + table.fields.length + i] ?? (dim[i] && values[f.name] != null ? '你看不到的一筆' : null) })
    return { id: cells[0], values, labels }
  }
  return { sql: columns.join(', '), toRow }
}

/** 補上遮住的欄位。這幾筆是用對方的權限讀到的，所以不會多出他看不到的。 */
async function cover<T extends Row>(cat: Catalog, table: Table, rows: T[]): Promise<T[]> {
  if (!table.masked || !rows.length) return rows
  const found = await covered(cat.meta.masks, table, rows.map((r) => r.id!))
  for (const r of rows) for (const { name } of table.masked) r.values[name] = found.get(r.id!)?.[name] ?? null
  return rows
}

/** 畫面送來的，加上其他模組自己組的條件。 */
export interface RowQuery extends Sent {
  /** 其他模組組好的條件，例如「問問看」跨表的條件；資料在 SQL 裡叫 r。 */
  also?: (params: Params) => string[]
  /** 一筆要算在好幾組時，把它展開成好幾列。 */
  spread?: string
}

export type Selection = Omit<RowQuery, 'limit' | 'offset' | 'totals' | 'folded' | 'toggled'>

export function selection(cat: Catalog, table: Table, q: Selection, viewer: Viewer) {
  // 一筆一筆累加的表照那個日期排，補登的才會在對的位置，看起來才不會像算錯。
  const running = q.sorts.length || q.search.trim() ? undefined : table.fields.find((f) => f.formula?.running)?.formula?.running
  if (running) q = { ...q, sorts: [{ field: running.by, desc: false }] }
  const params = new Params()
  const conditions = q.filters.map((f) => filterSql(cat, table, f, params, viewer)).filter((c) => c !== null)
  const where = (q.within ?? []).map((f) => filterSql(cat, table, f, params, viewer)).filter((c) => c !== null)
  for (const p of q.picks ?? []) where.push(`${chartKey(cat, table, cat.field(table, p.field), p.every, params, viewer)} is not distinct from ${params.add(p.key)}`)
  where.push(...(q.also?.(params) ?? []))
  if (conditions.length) where.push(`(${conditions.join(q.match === 'any' ? ' or ' : ' and ')})`)
  const searchable = table.fields.filter((f) => f.kind !== 'checkbox' && !f.temporary)
  for (const term of searchTerms(q.search)) {
    where.push(`(${searchable.map((f) => searchSql(cat, table, f, term, params)).filter((c) => c !== null).join(' or ') || 'false'})`)
  }
  const filter = where.join(' and ') || 'true'
  const from = `from ${cat.ref(table)} r ${q.spread ?? ''} where ${filter}`
  /** 搜尋時，名稱完全相同的排在最前面，才不會抄到名稱很像的那一筆；自己挑過排序或分組就照那個。 */
  const exact = () => {
    const label = !q.sorts.length && !q.group && q.search.trim() && table.fields.find((f) => f.name === table.labelField && f.kind === 'text' && !isBorrowed(f))
    return label ? [`(r.${quote(label.name)} is not distinct from ${params.add(q.search.trim())}::text)`] : []
  }
  /** 只看某個月的生日時，照幾號排才有用，不是照哪一年生的。 */
  const sorted = (f: Field, sql: string) => ((q.filters ?? []).some((x) => x.field === f.name && x.op === 'during' && annualMonth(x.value ?? '', '2000-01-01')) ? `to_char(${sql}${f.kind === 'date' ? '' : ` at time zone ${params.add(viewer.clock?.timeZone ?? 'UTC')}`}, 'MMDD')` : sql)
  const orderBy = () => {
    const group = levelsOf(cat, table, q).flatMap(({ field, key, desc }) => [`${ownOrder(cat, table, field, params)} ${direction(desc)}`, `${key} ${direction(desc)}`])
    const order = [...group, ...q.sorts.map((s) => `${sorted(cat.field(table, s.field), sortExpr(cat, table, cat.field(table, s.field), params))} ${direction(s.desc)}`)]
    order.push(...exact().map((sql) => `${sql} desc`))
    if (table.primaryKey) order.push(`r.${quote(table.primaryKey)}`)
    return order.length ? `order by ${order.join(', ')}` : ''
  }
  /** 先排序並切出這一頁，外層再組出每一欄的內容，前面幾頁的內容才不必白算。 */
  const page = (more: string, limit: number, offset: number) => {
    const joins: string[] = []
    const byName = (f: Field) => {
      const target = cat.table(f.linkTable!), as = `s${joins.length}`
      joins.push(`left join ${cat.ref(target)} ${as} on ${as}.${quote(target.primaryKey!)} = r.${quote(f.name)}`)
      return labelOf(target, as)
    }
    /** 統計的內容一次算好每一筆的，不必逐筆查。 */
    const byRollup = (f: Field) => {
      const source = cat.table(f.rollup!.table), link = cat.field(source, f.rollup!.link), as = `s${joins.length}`
      const where = rollupWhere(cat, source, f.rollup!)
      joins.push(`left join (select k.${quote(link.name)} as id, ${rollupTotal(cat, table, f.rollup!)} as v from ${cat.ref(source)} k${where.length ? ` where ${where.join(' and ')}` : ''} group by 1) ${as} on ${as}.id = r.${quote(table.primaryKey!)}`)
      return f.rollup!.total && (f.rollup!.total.op !== 'sum' || blankTotal(table, source.name)) ? `${as}.v` : `coalesce(${as}.v, 0)`
    }
    const sortBy = (f: Field) => (f.kind === 'link' ? byName(f) : f.rollup && !cat.field(cat.table(f.rollup.table), f.rollup.link).via ? byRollup(f) : sortExpr(cat, table, f, params))
    const order = [
      ...levelsOf(cat, table, q).flatMap(({ field, key, desc }) => [{ sql: field.kind === 'link' ? byName(field) : ownOrder(cat, table, field, params), desc }, { sql: key, desc }]),
      ...q.sorts.map((s) => { const f = cat.field(table, s.field); return { sql: sorted(f, sortBy(f)), desc: s.desc } }),
      ...exact().map((sql) => ({ sql, desc: true })),
      ...(table.primaryKey ? [{ sql: `r.${quote(table.primaryKey)}`, desc: false }] : []),
    ].map((o, i) => ({ ...o, as: `"tabloom ${i}"`, way: direction(o.desc) }))
    const columns = table.fields.filter((f) => !isBorrowed(f) && !f.via).map((f) => `r.${quote(f.name)}`)
    const by = (sql: (o: typeof order[number]) => string) => (order.length ? `order by ${order.map((o) => `${sql(o)} ${o.way}`).join(', ')}` : '')
    return `(select ${[...columns, ...order.map((o) => `${o.sql} as ${o.as}`)].join(', ')} from ${cat.ref(table)} r ${joins.join(' ')}
      where ${filter} ${more} ${by((o) => o.as)} limit ${params.add(limit)} offset ${params.add(offset)}) r ${by((o) => `r.${o.as}`)}`
  }
  return { params, from, orderBy, page }
}

/** 照目前的條件與排序，那一筆在哪一頁。 */
async function pageOf(db: Db, cat: Catalog, table: Table, q: RowQuery, viewer: Viewer) {
  if (q.at === undefined || !table.primaryKey || q.group) return q.offset
  const { params, from, orderBy } = selection(cat, table, q, viewer)
  const { rows: [found] } = await db.query<{ n: number }>(
    `select n::int from (select r.${quote(table.primaryKey)}::text as id, row_number() over (${orderBy()}) - 1 as n ${from}) x where id = ${params.add(q.at)}`, params.values)
  return found ? Math.floor(found.n / q.limit) * q.limit : q.offset
}

export async function listRows(db: Db, cat: Catalog, table: Table, asked: RowQuery, viewer: Viewer): Promise<RowPage> {
  const q = { ...asked, offset: await pageOf(db, cat, table, asked, viewer) }
  const { params, from, page } = selection(cat, table, q, viewer)
  // 換過類型的欄位可能留著不適用的合計，略過就好。
  const wanted = Object.entries(q.totals ?? {}).flatMap(([name, total]) => {
    const f = table.fields.find((x) => x.name === name)
    return f && totalsFor(f.kind).includes(total) ? [{ name, sql: totalSql(cat, table, f, total) }] : []
  })
  const aggregates = ['count(*)', ...wanted.map((w) => w.sql)].join(', ')
  const read = (cells: (string | null)[]) => ({
    count: Number(cells[0]), totals: Object.fromEntries(wanted.map((w, i) => [w.name, cells[i + 1]!])) as Totals,
  })
  const list = selectList(cat, table)
  const levels = levelsOf(cat, table, q)
  const readPage = async (shown: string, size: number, first: number) => (await db.query({
    text: `select ${[list.sql, ...levels.map((l) => l.key)].join(', ')} from ${page(shown, size, first)}`, values: params.values, rowMode: 'array',
  })).rows
  // 讀一頁時會再加入別的參數，所以先把目前的留一份。
  const counting = { text: `select ${aggregates} ${from}`, values: [...params.values], rowMode: 'array' as const }
  const count = async () => read((await db.query<(string | null)[]>(counting)).rows[0]!)

  if (!levels.length && !wanted.length) {
    const rows = await readPage('', q.limit, q.offset)
    // 沒有滿一頁就是最後一頁，不必為了筆數把整張表再讀一次；搜尋與篩選多半是這樣。
    const total = rows.length < q.limit && (rows.length || !q.offset) ? q.offset + rows.length : (await count()).count
    return { rows: await cover(cat, table, rows.map((r) => list.toRow(r))), total, totals: {}, groups: [], items: total, first: q.offset }
  }

  const { count: total, totals } = await count()
  const { groups, items, first, count: size, isOpen } = levels.length
    ? await listGroups(db, cat, table, q, viewer, levels, aggregates, read)
    : { groups: [], items: total, first: q.offset, count: q.limit, isOpen: null }
  if (!size) return { rows: [], total, totals, groups, items, first }

  const shown = isOpen ? `and ${isOpen(params)}` : ''
  const rows = await readPage(shown, size, first)
  return {
    rows: await cover(cat, table, rows.map((r) => ({ ...list.toRow(r), ...(levels.length && { group: r.slice(-levels.length) }) }))),
    total, totals, groups, items, first,
  }
}

/**
 * 找出這一頁看得到的組，以及要讀哪一段資料。
 * 把畫面想成一長串：展開的組占它的筆數，收合的組占一列，依順序排好再切頁。
 */
async function listGroups(db: Db, cat: Catalog, table: Table, q: RowQuery, viewer: Viewer, levels: ReturnType<typeof levelsOf>, aggregates: string,
  read: (cells: (string | null)[]) => { count: number; totals: Totals }) {
  const { params, from } = selection(cat, table, q, viewer)
  const two = levels.length === 2
  const keys = levels.map((l) => l.key)
  const isShut = (path: string[], leaf: boolean, p: Params) =>
    `(jsonb_build_array(${path.join(', ')}) = any(${p.add((q.toggled ?? []).map((t) => JSON.stringify(t)))}::jsonb[]))${leaf && q.folded ? ' is false' : ''}`
  /** 這一筆資料所屬的每一層是不是都展開。 */
  const isOpen = (p: Params) => `not (${[...(two ? [isShut(keys.slice(0, 1), false, p)] : []), isShut(keys, true, p)].join(' or ')})`

  const names = levels.map((_, i) => `k${i}`)
  const order = levels.flatMap((l, i) => [...(i ? ['outer_level desc'] : []), `o${i} ${direction(l.desc)}`, `k${i} ${direction(l.desc)}`]).join(', ')
  const page = [params.add(q.offset), params.add(q.offset + q.limit)] as const
  const { rows } = await db.query<any[]>({
    text: `
      with found as (
        select ${levels.map((l, i) => `${l.key} as k${i}, ${groupOrder(cat, table, l.field, params)} as o${i},
               ${l.field.kind === 'link' ? groupOrder(cat, table, l.field, params) : 'null'} as l${i}`).join(', ')},
               ${two ? `grouping(${keys[1]}) = 1` : 'false'} as outer_level, count(*) as n, array[${aggregates.replace('count(*)', 'count(*)::text')}] as cells
          ${from} group by ${two ? `grouping sets ((${keys.join(', ')}), (${keys[0]}))` : keys[0]}
      ), marked as (
        select *, ${two ? isShut(['k0'], false, params) : 'false'} as outer_shut, ${isShut(names, true, params)} as shut from found
      ), sized as (
        select *, case when outer_level or outer_shut then (outer_level and outer_shut)::int when shut then 1 else n end as size from marked
      ), placed as (
        select *, sum(size) over (order by ${order} rows unbounded preceding) - size as start,
               case when outer_level then sum(size) over (partition by k0) else size end as span, sum(size) over () as items,
               case when outer_level then not outer_shut else not shut end as open
          from sized
      ), counted as (
        select *, count(*) filter (where not open and size = 1 and start < ${page[0]}::int) over () as shut_before,
               count(*) filter (where not open and size = 1 and start < ${page[1]}::int) over () as shut_until
          from placed
      )
      select ${names.join(', ')}, ${levels.map((_, i) => `l${i}`).join(', ')}, outer_level, open, cells, items, shut_before, shut_until from counted
       where span > 0 and start < ${page[1]}::int and start + span > ${page[0]}::int order by ${order}`,
    values: params.values,
    rowMode: 'array',
  })
  const n = levels.length
  const groups: Group[] = rows.map((r) => {
    const depth = r[2 * n] ? 1 : n
    return { path: r.slice(0, depth), label: r[n + depth - 1], open: r[2 * n + 1], ...read(r[2 * n + 2]) }
  })
  const [items, before, until] = rows.length ? rows[0]!.slice(2 * n + 3).map(Number) as [number, number, number] : [0, 0, 0]
  return { groups, items, first: q.offset - before, count: rows.length ? q.limit - (until - before) : 0, isOpen }
}

/** 圖表分組的依據；日期換成那一段時間的第一天。 */
export function chartKey(cat: Catalog, table: Table, f: Field, every: Every | 'quarter' | undefined, params: Params, viewer: Viewer) {
  if (!canChart(f.kind)) throw new UserError(`「${f.name}」不能用來分組。`)
  if (f.kind !== 'date' && f.kind !== 'datetime') return groupKey(cat, table, f)
  const col = valueExpr(cat, table, f)
  const day = f.kind === 'date' ? `${col}::timestamp` : `${col} at time zone ${params.add(viewer.clock?.timeZone ?? 'UTC')}`
  return `date_trunc('${every && EVERY.has(every) ? every : 'day'}', ${day})::date::text`
}
const EVERY = new Set<Every | 'quarter'>(['day', 'week', 'month', 'quarter', 'year'])
/** 一張圖最多幾組；再多也看不清楚。 */
const MAX_KEYS = 200

/** 每一組有幾筆，或某個欄位的加總、平均。 */
export async function chart(db: Db, cat: Catalog, table: Table, q: ChartQuery, viewer: Viewer): Promise<ChartData> {
  const by = cat.field(table, q.by)
  const { total, every } = q.chart
  const split = q.chart.split !== undefined && q.chart.split !== q.by ? cat.field(table, q.chart.split) : null
  if (split && !canGroup(split.kind)) throw new UserError(`「${split.name}」不能用來分組。`)
  const measured = total && cat.field(table, total.field)
  if (measured && !canChartTotal(measured)) throw new UserError(`「${measured.name}」不是數字，不能${total.op === 'sum' ? '加總' : '計算'}。`)
  const { params, from } = selection(cat, table, { match: q.match, filters: q.filters, within: q.within, sorts: [], search: q.search }, viewer)
  const dated = by.kind === 'date' || by.kind === 'datetime'
  const key = chartKey(cat, table, by, every, params, viewer)
  const part = (name: string, f: Field, sql: string) =>
    `${sql} as ${name}, any_value(${f.kind === 'link' ? valueExpr(cat, table, f) : 'null::text'}) as ${name}_id, any_value(${dated && f === by || f.kind === 'link' ? 'null::text' : ownOrder(cat, table, f, params)}) as ${name}_order`
  const named = (name: string, f: Field | null) => (f?.kind === 'link' ? linkedName(cat, f, `any_value(${name}_id)`) : 'null::text')
  const placed = (name: string, f: Field | null) => (f?.kind === 'link' ? named(name, f) : `any_value(${name}_order)`)
  const op = total?.op === 'avg' ? 'sum' : total?.op
  /** 把幾格合起來的數字；平均要用總和除以筆數，不能再平均一次。 */
  const merged = total?.op === 'avg' ? 'sum(v) / nullif(sum(filled), 0)' : `${op}(v)`
  const amount = measured ? `trim_scale(${total.op === 'avg' ? 'round(v / nullif(filled, 0), 2)' : 'v'})::text` : 'null'
  const number = measured && `(${valueExpr(cat, table, measured)})::numeric`
  // 有自己順序的欄位照順序排，其他的由大到小；空白的放最後。
  const ordered = dated || ['select', 'number', 'checkbox'].includes(by.kind)
  const { rows } = await db.query<any[]>({
    text: `
      with found as materialized (
        -- 讀的時候就合計成一格一格，後面只需要處理幾十列。
        select ${part('k', by, key)}, ${split ? part('s', split, groupKey(cat, table, split)) : 'null::text as s, null::text as s_id, null::text as s_order'},
               count(*) as n, ${measured ? `${op}(${number}) as v, count(${number}) as filled` : 'null::numeric as v, 0 as filled'} ${from} group by 1, 4
      ), keys as (
        select k, ${named('k', by)} as label, ${placed('k', by)} as o, sum(n) as n, ${measured ? merged : 'sum(n)'} as size from found group by k
      ), top as (
        select *, row_number() over (order by k is null, ${ordered ? 'o nulls last, ' : 'size desc nulls last, '}k ${dated ? 'desc' : ''}) as i, count(*) over () as groups, sum(n) over () as total from keys
      ), splits as (
        select s, ${named('s', split)} as label, row_number() over (order by s is null, ${placed('s', split)} nulls last, s) as i from found group by s
      ), cells as (
        select k, s, n::int, ${amount} as amount from found
      )
      select t.i::int, t.k, t.label, t.groups::int, t.total::int, s.i::int, s.s, s.label, c.n, c.amount
        -- 分組的依據不會是空字串，所以用它代表沒填；is not distinct from 不能用雜湊比對，種類多時很慢。
        from cells c join top t on coalesce(t.k, '') = coalesce(c.k, '') join splits s on coalesce(s.s, '') = coalesce(c.s, '')
       where t.i <= ${MAX_KEYS} order by t.i, s.i`,
    values: params.values, rowMode: 'array',
  })
  const keys: (ChartKey & { i: number })[] = [], splits: (ChartKey & { i: number })[] = []
  const place = (list: typeof keys, i: number, key: string | null, label: string | null) => {
    const at = list.findIndex((x) => x.i === i)
    return at < 0 ? list.push({ i, key, label }) - 1 : at
  }
  // 日期太多時留下最近的，再由早到晚排。
  if (dated) rows.sort((a, b) => (a[1] === null ? 1 : b[1] === null ? -1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[5] - b[5]))
  for (const r of rows.toSorted((a, b) => a[5] - b[5])) place(splits, r[5], r[6], r[7])
  const cells = rows.map((r) => ({ key: place(keys, r[0], r[1], r[2]), split: place(splits, r[5], r[6], r[7]), count: r[8], value: r[9] }))
  const plain = ({ key, label }: ChartKey) => ({ key, label })
  return { keys: keys.map(plain), splits: splits.map(plain), cells, groups: rows[0]?.[3] ?? 0, total: rows[0]?.[4] ?? 0 }
}

/** 不看大小寫、空白與標點時，這一欄有哪些內容含有這段字。 */
export async function similarValues(db: Db, cat: Catalog, table: Table, name: string, value: string): Promise<string[]> {
  const plain = (sql: string) => `regexp_replace(lower(normalize(${sql}, NFKC)), '[[:space:][:punct:]]+', '', 'g')`
  const { rows } = await db.query<{ v: string }>(
    `select distinct v from (select ${textExpr(cat, table, cat.field(table, name))} as v from ${cat.ref(table)} r) x where ${plain('$1::text')} <> '' and strpos(${plain('v')}, ${plain('$1::text')}) > 0 order by v limit 5`, [value])
  return rows.map((r) => r.v)
}

/** 一筆可以算在好幾組的欄位。 */
export const canSpread = (f: Field) => f.kind === 'multi' || !!f.via
/** 這一筆的每一項：id 用來分組，name 是顯示的名稱。連到的只算看得到的。 */
function eachOf(cat: Catalog, table: Table, f: Field) {
  if (!f.via) return `select distinct u as id, u as name from unnest(${valueExpr(cat, table, f)}::text[]) u where u <> ''`
  const target = cat.table(f.linkTable!), id = `l.${quote(target.primaryKey!)}`
  return `select ${id}::text as id, ${labelOf(target, 'l')} as name from ${cat.ref(f.via.table)} j join ${cat.ref(target)} l on ${id} = j.${quote(f.via.to)} where j.${quote(f.via.from)} = r.${quote(table.primaryKey!)}`
}

/**
 * 每一組有幾筆與各種合計，給 AI 助理與其他系統用；by 是 null 時全部算成一組。
 * 日期由早到晚，其他依第一個合計（沒有就是筆數）由大到小；空白的放最後。
 */
export async function groupTotals(db: Db, cat: Catalog, table: Table, q: Selection & { by: string | null; every?: Every; asc?: boolean; totals: { field: string; op: Total | 'distinct' }[]; limit: number; offset: number }, viewer: Viewer = { email: '' }): Promise<{ total: number; count: number; groups: { key: string | null; /** 名稱相同的兩筆要分得開時用這個認。 */ id: string | null; count: number; cells: (string | null)[] }[] }> {
  const by = q.by === null ? null : cat.field(table, q.by)
  // 複選與連到好幾筆的，每一項各算一次；g 是其中一項。
  const several = !!by && canSpread(by)
  const { params, from } = selection(cat, table, several ? { ...q, spread: `left join lateral (${eachOf(cat, table, by)}) g on true` } : q, viewer)
  const measures = q.totals.map((t) => totalSql(cat, table, cat.field(table, t.field), t.op))
  const cells = measures.map((m) => `, ${m}`).join('')
  if (!by) {
    const { rows: [all] } = await db.query<(string | null)[]>({ text: `select count(*)::text${cells} ${from}`, values: params.values, rowMode: 'array' })
    return { total: Number(all![0]), count: 1, groups: [{ key: null, id: null, count: Number(all![0]), cells: all!.slice(1) }] }
  }
  const key = several ? 'g.id' : chartKey(cat, table, by, q.every, params, viewer)
  const named = by.kind === 'link' || several
  const [first] = q.totals
  // 合計轉成文字才不會失真，排序則要用原本的大小。
  const type = first && (['min', 'max'].includes(first.op) && cat.field(table, first.field).kind !== 'number' ? 'timestamptz' : 'numeric')
  const dated = by.kind === 'date' || by.kind === 'datetime'
  const { rows } = await db.query<(string | null)[]>({
    text: `with found as (
        select ${several ? 'any_value(g.name)' : by.kind === 'link' ? `any_value(${textExpr(cat, table, by)})` : 'null'} as label, ${key} as k, count(*) as n, ${first ? `(${measures[0]})::${type}` : 'count(*)'} as size, array[${measures.join(', ')}]::text[] as cells ${from} group by 2
      )
      select ${named ? 'label' : 'k'}, n::text, (sum(n) over ())::text, (count(*) over ())::text, to_json(cells)::text, k::text from found
       order by k is null, ${dated ? '' : `size ${direction(!q.asc)}, `}k ${direction(dated && q.asc === false)} limit ${params.add(q.limit)} offset ${params.add(q.offset)}`,
    values: params.values, rowMode: 'array',
  })
  const total = several ? (await groupTotals(db, cat, table, { ...q, by: null, totals: [] }, viewer)).total : Number(rows[0]?.[2] ?? 0)
  return { total, count: Number(rows[0]?.[3] ?? 0), groups: rows.map((r) => ({ key: r[0]!, id: r[5]!, count: Number(r[1]), cells: JSON.parse(r[4]!) as (string | null)[] })) }
}

/** 各個提醒目前有幾筆；讀不到的欄位或已經不適用的條件就略過那個提醒。 */
export async function countReminders(db: Db, cat: Catalog, viewer: Viewer, only?: string): Promise<Reminder[]> {
  const result: Reminder[] = []
  for (const table of cat.tables) {
    if (table.archived) continue
    if (only !== undefined && table.name !== only) continue
    for (const view of table.views.filter((v) => v.config.remind)) {
      try {
        const { params, from } = selection(cat, table, { ...view.config, filters: unfinished(table.fields, view.config), search: '' }, viewer)
        const { rows: [r] } = await db.query<{ n: string }>(`select count(*) as n ${from}`, params.values)
        result.push({ view: view.id, table: table.name, name: view.name, count: Number(r!.n) })
      } catch (e) {
        if (!(e instanceof UserError)) throw e
      }
    }
  }
  return result
}

/**
 * 逐批輸出 CSV，再大的表也不會整份放進記憶體。要在交易裡執行；內容由資料庫存好後就提交，不會一直占著表格。
 * 經過連線池時，提交之後會換一條連線，接不下去，所以留在交易裡讀完；這段時間不能調整這張表格的結構。
 */
export async function* exportCsv(tx: pg.PoolClient, cat: Catalog, table: Table, q: Selection & { fields: string[] }, viewer: Viewer): AsyncGenerator<string, number> {
  const masked = (table.masked ?? []).filter((m) => q.fields.includes(m.name))
  const shown = q.fields.map((name) => masked.find((m) => m.name === name) ?? cat.field(table, name)), fields = shown.filter((f): f is Field => !masked.includes(f as typeof masked[number]))
  if (!shown.length) throw new UserError('請至少顯示一個欄位再匯出。')
  const { params, from, orderBy } = selection(cat, table, q, viewer)
  const columns = fields.map((f) => {
    if (f.kind === 'datetime') return `to_char(${valueExpr(cat, table, f)}, 'YYYY-MM-DD HH24:MI:SS')`
    return f.kind === 'checkbox' ? `upper(${valueExpr(cat, table, f)}::text)` : textExpr(cat, table, f)
  })
  return yield* streamCsv(tx, {
    sql: `select ${[...columns, ...(masked.length ? [`r.${quote(table.primaryKey!)}::text`] : [])].join(', ')} ${from} ${orderBy()}`, values: params.values,
    head: shown.map((f) => f.name), isText: shown.map((f) => masked.includes(f as typeof masked[number]) || isCsvText(f)),
    ...(masked.length && { finish: async (rows) => {
      const masks = await covered(cat.meta.masks, table, rows.map((r) => r.at(-1)!))
      return rows.map((row) => { let at = 0; return shown.map((f) => (masked.includes(f as typeof masked[number]) ? masks.get(row.at(-1)!)?.[f.name] ?? null : row[at++]!)) })
    } }),
  })
}

export const isCsvText = (f: Pick<Field, 'kind'>) => !['number', 'checkbox', 'date', 'datetime'].includes(f.kind)

/** 把一句查詢的結果逐批寫成 CSV。finish 是寫出去之前再整理每一批。 */
export async function* streamCsv(tx: pg.PoolClient, { sql, values, head, isText, finish }: { sql: string; values: unknown[]; head: string[]; isText: boolean[]; finish?: (rows: (string | null)[][]) => Promise<(string | null)[][]> }): AsyncGenerator<string, number> {
  const hold = !isPooled(tx)
  await tx.query(`declare export no scroll cursor ${hold ? 'with' : 'without'} hold for ${sql}`, values)
  if (hold) await tx.query('commit')
  // BOM 讓 Excel 正確辨認中文。
  let chunk = '\uFEFF' + csvLine(head, head.map(() => true)), count = 0
  for (;;) {
    const { rows } = await tx.query<(string | null)[]>({ text: 'fetch 1000 from export', rowMode: 'array' })
    for (const row of finish && rows.length ? await finish(rows) : rows) chunk += csvLine(row, isText)
    count += rows.length
    yield chunk
    if (rows.length < 1000) break
    chunk = ''
  }
  await tx.query(hold ? 'close export' : 'commit')
  return count
}

function writable(table: Table): string {
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  return table.primaryKey
}

export async function getRow(db: Db, cat: Catalog, table: Table, id: string, lock = false): Promise<Row> {
  const pk = writable(table)
  const list = selectList(cat, table)
  const { rows } = await db.query({
    text: `select ${list.sql} from ${cat.ref(table)} r where r.${quote(pk)} = $1 ${lock ? 'for update of r' : ''}`, values: [id], rowMode: 'array',
  })
  if (!rows[0]) throw new UserError('這筆資料已經不存在。', 404)
  return (await cover(cat, table, [list.toRow(rows[0])]))[0]!
}

/** 依編號讀取多筆，順序和 ids 相同。 */
export async function getRows(db: Db, cat: Catalog, table: Table, ids: string[], lock = false): Promise<Row[]> {
  const pk = writable(table)
  const list = selectList(cat, table)
  const { rows } = await db.query({
    text: `select ${list.sql} from ${cat.ref(table)} r where r.${quote(pk)} = any($1::text[]::${cat.field(table, pk).pgType}[]) ${lock ? `order by r.${quote(pk)} for update of r` : ''}`, values: [ids], rowMode: 'array',
  })
  const found = new Map((await cover(cat, table, rows.map(list.toRow))).map((r) => [r.id, r]))
  return ids.flatMap((id) => found.get(id) ?? [])
}

/** 換成連到這幾筆。看不到的連結保持原樣，因為修改的人不知道它們存在。 */
async function saveLinks(db: Db, cat: Catalog, table: Table, id: string, values: Record<string, CellValue>) {
  for (const [name, value] of Object.entries(values)) {
    const f = cat.field(table, name)
    if (!f.via) continue
    const target = cat.table(f.linkTable!)
    const pk = quote(target.primaryKey!)
    const [via, from, to] = [cat.ref(f.via.table), quote(f.via.from), quote(f.via.to)]
    const params = [id, sortIds(splitMulti(value))]
    const wanted = `any($2::text[]::${cat.field(target, target.primaryKey!).pgType}[])`
    const { rows: [r] } = await db.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(target)} l where l.${pk} = ${wanted.replace('$2', '$1')}`, [params[1]])
    if (r!.n !== params[1]!.length) throw new UserError(`「${name}」要連結的資料有些已經不存在，請重新挑選。`, 409)
    await db.query(`delete from ${via} j using ${cat.ref(target)} l where j.${from} = $1 and l.${pk} = j.${to} and not l.${pk} = ${wanted}`, params)
    await db.query(`insert into ${via} (${from}, ${to}) select r.${quote(table.primaryKey!)}, l.${pk} from ${cat.ref(table)} r, ${cat.ref(target)} l
      where r.${quote(table.primaryKey!)} = $1 and l.${pk} = ${wanted} on conflict do nothing`, params)
  }
}

/** 攤開的欄位：每一格是明細表裡的一筆。清空就刪掉那一筆，但明細裡另外寫了別的內容時只清這一格。 */
export async function saveCells(db: Db, cat: Catalog, table: Table, rows: { id: string; values: Record<string, CellValue | undefined> }[]) {
  const cells = table.fields.flatMap((f) => (f.cell ? [{ ...f.cell, name: f.name }] : []))
  for (const same of groupBy(cells, (c) => JSON.stringify([c.table, c.value])).values()) {
    const { table: name, link, by, value } = same[0]!
    const items = rows.flatMap(({ id, values }) => same.flatMap((c) => {
      const v = values[c.name]
      return v === undefined ? [] : [{ id, at: c.at, v: v === '' || v === false ? null : v }]
    }))
    if (!items.length) continue
    const detail = cat.table(name)
    const [ref, l, b, v] = [cat.ref(detail), quote(link), quote(by), quote(value)]
    const type = (field: string) => cat.field(detail, field).pgType
    const [filled, blank] = [items.filter((i) => i.v !== null), items.filter((i) => i.v === null)]
    if (filled.length) {
      await db.query(`insert into ${ref} (${l}, ${b}, ${v}) select u.l::${type(link)}, u.b::${type(by)}, u.v::${type(value)} from unnest($1::text[], $2::text[], $3::text[]) with ordinality as u(l, b, v, n) order by n
        on conflict (${l}, ${b}) do update set ${v} = excluded.${v} where ${ref}.${v} is distinct from excluded.${v}`, [filled.map((i) => i.id), filled.map((i) => i.at), filled.map((i) => String(i.v))])
    }
    if (blank.length) {
      const at = [blank.map((i) => i.id), blank.map((i) => i.at)]
      const match = `from unnest($1::text[], $2::text[]) as u(l, b) where d.${l} = u.l::${type(link)} and d.${b} = u.b::${type(by)}`
      const others = detail.fields.filter((f) => !f.primaryKey && ![link, by, value].includes(f.name) && !f.formula && !f.lookup && !f.rollup && !f.via && !f.cell).map((f) => `d.${quote(f.name)}`)
      // 有別張表連過來時不刪，免得連結跟著斷掉；那張表可能是對方看不到的，所以直接問資料庫。
      const { rows: [r] } = await db.query<{ linked: boolean }>(`select exists (select from pg_constraint where contype = 'f' and confrelid = $1::regclass) as linked`, [ref])
      const keep = r!.linked ? 'true' : others.length ? `num_nonnulls(${others.join(', ')}) > 0` : 'false'
      await db.query(`update ${ref} d set ${v} = null ${match} and ${keep} and d.${v} is not null`, at)
      await db.query(`delete from ${ref} d using ${match.slice(5)} and not (${keep})`, at)
    }
  }
}

/** 檢查並整理要寫入的值；型別本身交給 PostgreSQL 檢查。 */
/** PostgreSQL 收得下、但會讓合計與排序出錯的內容，多半是打錯或別的程式匯出的。 */
export const oddValue = (f: Field, value: string) =>
  (f.kind === 'number' ? /^\s*[-+]?(nan|inf(inity)?)\s*$/i : /^date/.test(f.kind) ? /^\s*(\d{5,}|[-+]?infinity)/i : /(?!)/).test(value)
const EXAMPLE: Partial<Record<Field['kind'], [RegExp, string]>> = {
  image: [new RegExp(PICTURE_VALUE), '圖片，或圖片的網址'], file: [new RegExp(FILES_VALUE), '上傳的檔案'],
  number: [/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i, '數字，例如 1200'], date: [/^\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}([T ].*)?$/, '日期，例如 2025/3/1'], datetime: [/^\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}([T ].*)?$/, '日期和時間，例如 2025/3/1 14:30'],
}

function prepare(cat: Catalog, table: Table, values: Record<string, CellValue>) {
  return Object.entries(values).flatMap(([name, raw]) => {
    const f = cat.field(table, name)
    if (f.readonly) throw new UserError(`「${name}」由資料庫自動產生，不能修改。`)
    if (f.via) return []
    const isText = f.kind === 'text' || f.kind === 'longtext'
    const value = raw === '' && !isText ? null : raw
    if ((f.kind === 'select' || f.kind === 'person') && value !== null && !f.options!.includes(String(value))) {
      throw new UserError(`「${value}」不在「${name}」的選項裡。`)
    }
    const [fits, example] = EXAMPLE[f.kind] ?? []
    if (fits && value !== null && !fits.test(String(value))) throw new UserError(`「${name}」要填${example}。「${String(value).slice(0, 40)}」看不懂。`)
    if (f.kind === 'date' || f.kind === 'datetime') {
      // 2027/2/30 的寫法沒錯，但沒有這一天；在這裡擋，才說得出是哪一欄。
      const [, y, m, d] = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(String(value ?? '')) ?? []
      if (y && (+m! < 1 || +m! > 12 || +d! < 1 || +d! > new Date(Date.UTC(+y, +m!, 0)).getUTCDate())) throw new UserError(`「${name}」填的「${y}/${m}/${d}」沒有這一天，請再看一次。`)
    }
    if (f.kind === 'multi') {
      const unknown = splitMulti(value).find((o) => !f.options!.includes(o))
      if (unknown !== undefined) throw new UserError(`「${unknown}」不在「${name}」的選項裡。`)
    }
    if (f.cell) return []
    return { column: quote(name), value, param: (n: number) => (f.kind === 'multi' ? `string_to_array($${n}, E'\\n')` : `$${n}`) }
  })
}

/** 只看得到「部門是業務」的人新增資料時，沒填的部門就是業務，否則存不進去。 */
function withinLimit(table: Table, values: Record<string, CellValue>) {
  if (!table.limit || (table.limit.match === 'any' && table.limit.filters.length > 1)) return {}
  return Object.fromEntries(table.limit.filters.flatMap((f) => ((f.op === 'is' || (f.op === 'isMe' && f.value)) && (values[f.field] ?? null) === null ? [[f.field, f.value!]] : [])))
}

/** 只能填自己的，卻要填成別人的；存的時候一定會被擋，送出之前就說。沒有就回傳 null。 */
export function notMine(table: Table, values: Record<string, CellValue>): string | null {
  if (!table.limit || (table.limit.match === 'any' && table.limit.filters.length > 1)) return null
  const f = table.limit.filters.find((x) => x.op === 'isMe' && x.value && (values[x.field] ?? null) !== null && String(values[x.field]).toLowerCase() !== x.value)
  return f ? `在「${table.name}」只能填自己的，「${f.field}」要是 ${f.value}，不能幫 ${String(values[f.field])} 填。請對方自己填，或請負責這張表的人填。` : null
}

/**
 * 外鍵由 PostgreSQL 用擁有者的權限檢查，連到看不到的資料也會成功，所以從結果猜得出有沒有那一筆。
 * 只看得到部分資料的人，要連的對象自己也要看得到。
 */
async function checkLinks(db: Db, cat: Catalog, table: Table, values: Record<string, CellValue>, id?: string) {
  for (const [name, value] of Object.entries(values)) {
    const f = cat.field(table, name)
    if (f.kind !== 'link' || value === null || value === '') continue
    const target = cat.table(f.linkTable!)
    if (!target.limit) continue
    const same = id === undefined ? 'false' : `exists (select from ${cat.ref(table)} r where r.${quote(table.primaryKey!)}::text = $2 and r.${quote(name)}::text = $1)`
    const { rows: [r] } = await db.query<{ ok: boolean }>(
      `select exists (select from ${cat.ref(target)} l where l.${quote(target.primaryKey!)}::text = $1) or ${same} as ok`, [String(value), ...(id === undefined ? [] : [id])])
    if (!r!.ok) throw new UserError('這筆資料和其他表格的連結有衝突：連結的對象不存在，或還有資料連到它。', 409)
  }
}

/**
 * 「客戶是甲」這種限制用名稱判斷。能改客戶名稱的人，把乙改成甲就看得到乙的訂單，
 * 所以決定自己看得到什麼的名稱，自己不能改。
 */
async function checkDeciding(db: Db, cat: Catalog, table: Table, values: Record<string, CellValue>) {
  const by = cat.tables.find((t) => t.limit?.filters.some((f) => t.fields.some((x) => x.name === f.field && x.linkTable === table.name)))
  if (!by) return
  // 代表名稱的欄位可能在 tabloom 之外換過，規則看的仍是原本那一欄。
  const { rows: [me] } = await db.query<{ role: string }>('select current_user as role')
  const used = (await decidingColumns(db, cat.schema, me!.role)).filter((d) => d.table === table.name && !d.own).flatMap((d) => d.fields)
  const field = Object.keys(values).find((n) => n === table.labelField || (n !== table.primaryKey && used.includes(n)))
  if (field) throw new UserError(`「${field}」決定你看得到「${by.name}」的哪些資料，所以你不能修改。請管理者處理。`, 403)
}

/** 收進封存區的只能看；每一個會寫入的地方都先檢查。other 是順帶改到的別張表，要說出是哪一張。 */
export function checkOpen(table: Table, other = false) { if (table.archived) throw new UserError(other ? SHELVED.replace('這張表', `「${table.name}」`) : SHELVED, 409) }

/** 要同意的修改先收下來，格式不對的馬上說。有限制的人連不到看不到的資料，這裡也要檢查。 */
export async function holdEdit(db: Db, cat: Catalog, table: Table, row: string, values: Values, expect: Values, same: string[]) {
  checkOpen(table)
  if (!cat.held) throw new UserError(NEEDS_YES, 409)
  if (!table.can.update) throw new UserError(`你只能查看「${table.name}」。`, 403)
  prepare(cat, table, values)
  await checkDeciding(db, cat, table, values)
  await checkLinks(db, cat, table, values, row)
  cat.held.push({ table, action: 'edit', row, values, expect, same })
}

export async function holdAdd(db: Db, cat: Catalog, table: Table, values: Values, number?: Numbering) {
  checkOpen(table)
  if (!cat.held) throw new UserError(NEEDS_YES, 409)
  if (!table.can.insert) throw new UserError(`你不能在「${table.name}」新增資料。`, 403)
  const all = { ...values, ...withinLimit(table, values) }
  prepare(cat, table, all)
  await checkLinks(db, cat, table, all)
  cat.held.push({ table, action: 'add', values: all, expect: {}, ...(number && { number }) })
}

/** 新增的要不要先經過同意。 */
export const holdsAdd = (table: Table) => !!table.gate?.holds && table.gate.add

/** 新增一筆，回傳編號。 */
async function addRow(db: Db, cat: Catalog, table: Table, values: Record<string, CellValue>): Promise<string> {
  checkOpen(table)
  if (holdsAdd(table)) throw new UserError(NEEDS_YES, 409)
  const pk = writable(table)
  // 沒有權限時每一欄都不能改，要先說明原因，不能說成是自動產生的。
  if (!table.can.insert) throw new UserError(`你不能在「${table.name}」新增資料。`, 403)
  const cells = prepare(cat, table, { ...values, ...withinLimit(table, values) })
  await checkLinks(db, cat, table, values)
  const body = cells.length
    ? `(${cells.map((c) => c.column).join(', ')}) values (${cells.map((c, i) => c.param(i + 1)).join(', ')})`
    : 'default values'
  const { rows } = await db.query<{ id: string }>(
    `insert into ${cat.ref(table)} ${body} returning ${quote(pk)}::text as id`, cells.map((c) => c.value))
  await saveLinks(db, cat, table, rows[0]!.id, values)
  await saveCells(db, cat, table, [{ id: rows[0]!.id, values }])
  await checkCircle(db, cat, table, [rows[0]!.id], Object.keys(values))
  return rows[0]!.id
}

export async function insertRow(db: Db, cat: Catalog, table: Table, values: Record<string, CellValue>): Promise<Row> {
  return getRow(db, cat, table, await addRow(db, cat, table, values))
}

/** 寫入一筆，回傳寫入後的編號。 */
async function writeRow(db: Db, cat: Catalog, table: Table, id: string, values: Record<string, CellValue>): Promise<string> {
  checkOpen(table)
  const pk = writable(table)
  const cells = prepare(cat, table, values)
  await checkDeciding(db, cat, table, values)
  await checkLinks(db, cat, table, values, id)
  if (!cells.length) {
    if (!table.can.update) throw new UserError(`你只能查看「${table.name}」。`, 403)
    await saveLinks(db, cat, table, id, values)
    await saveCells(db, cat, table, [{ id, values }])
    return id
  }
  const { rows } = await db.query<{ id: string }>(
    `update ${cat.ref(table)} set ${cells.map((c, i) => `${c.column} = ${c.param(i + 2)}`).join(', ')}
      where ${quote(pk)} = $1 returning ${quote(pk)}::text as id`,
    [id, ...cells.map((c) => c.value)])
  if (!rows[0]) throw new UserError('這筆資料已經被刪除。', 404)
  await saveLinks(db, cat, table, rows[0].id, values)
  await saveCells(db, cat, table, [{ id: rows[0].id, values }])
  await checkCircle(db, cat, table, [rows[0].id], Object.keys(values))
  return rows[0].id
}

export async function updateRow(db: Db, cat: Catalog, table: Table, id: string, values: Record<string, CellValue>): Promise<Row> {
  return getRow(db, cat, table, await writeRow(db, cat, table, id, values))
}

// ---- 很多筆一起寫 ----
// 資料庫在另一台機器時，每問一次都要等網路來回，幾千筆逐筆寫要十幾秒，這段時間別人也不能改。

type Values = Record<string, CellValue>

/** 要另外查對方，或會換掉編號的欄位，不能和別筆一起寫。 */
const needsOwnTurn = (cat: Catalog, table: Table, names: string[]) => names.some((n) => {
  const f = cat.field(table, n)
  return f.primaryKey || f.via || f.cell || (f.kind === 'link' && cat.table(f.linkTable!).limit)
})

/** 不含長度的型別：轉成有長度的型別會默默截短，寫進欄位時才會說太長。 */
function wideType(f: Field) {
  const type = f.pgType.replace(/\(\d+(,-?\d+)?\)/, '')
  return type === 'character' ? 'bpchar' : type
}

/** 內容就在這張表裡的欄位；攤開的欄位存在明細表，由 saveCells 寫。 */
const ownNames = (cat: Catalog, table: Table, values: Values) => Object.keys(values).filter((n) => !cat.field(table, n).cell)

/** 把很多筆排成 u 這張表，欄位都相同；id 是每一筆的編號。 */
function asTable(cat: Catalog, table: Table, items: Values[], ids: string[]) {
  const names = ownNames(cat, table, items[0]!)
  const cells = items.map((v) => prepare(cat, table, v))
  return {
    columns: names.map(quote),
    from: `unnest(${['$1::text[]', ...names.map((_, i) => `$${i + 2}::text[]`)].join(', ')}) with ordinality as u(${['id', ...names.map((_, i) => `c${i}`), 'n'].join(', ')})`,
    values: names.map((name, i) => {
      const f = cat.field(table, name)
      return f.kind === 'multi' ? `string_to_array(u.c${i}, E'\\n')` : `u.c${i}::${wideType(f)}`
    }),
    params: [ids, ...names.map((_, i) => cells.map((row) => { const v = row[i]!.value; return v === null ? null : String(v) }))],
  }
}

/** 寫入很多筆，每筆只能出現一次。回傳寫入後的編號，順序相同。 */
export async function writeRows(tx: pg.PoolClient, cat: Catalog, table: Table, items: { id: string; values: Values }[]): Promise<string[]> {
  if (items.length) checkOpen(table)
  const pk = writable(table)
  const saved = new Map<string, string>()
  const groups = new Map<string, typeof items>()
  for (const item of items) {
    const key = JSON.stringify(Object.keys(item.values))
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  for (const group of groups.values()) {
    const oneByOne = async () => { for (const { id, values } of group) saved.set(id, await writeRow(tx, cat, table, id, values)) }
    const names = Object.keys(group[0]!.values)
    if (group.length === 1 || !names.length || needsOwnTurn(cat, table, names)) {
      await oneByOne()
      continue
    }
    await checkDeciding(tx, cat, table, group[0]!.values)
    if (!ownNames(cat, table, group[0]!.values).length) {
      if (!table.can.update) throw new UserError(`你只能查看「${table.name}」。`, 403)
      for (const { values } of group) prepare(cat, table, values)
      await saveCells(tx, cat, table, group)
      for (const { id } of group) saved.set(id, id)
      continue
    }
    const u = asTable(cat, table, group.map((g) => g.values), group.map((g) => g.id))
    await tx.query('savepoint many')
    try {
      const { rowCount } = await tx.query(
        `update ${cat.ref(table)} r set ${u.columns.map((c, i) => `${c} = ${u.values[i]}`).join(', ')} from ${u.from}
          where r.${quote(pk)} = u.id::${cat.field(table, pk).pgType}`, u.params)
      if (rowCount !== group.length) throw new UserError('這筆資料已經被刪除。', 404)
      await saveCells(tx, cat, table, group)
      await tx.query('release savepoint many')
      for (const { id } of group) saved.set(id, id)
      await checkCircle(tx, cat, table, group.map((g) => g.id), names)
    } catch (e) {
      // 例如編號依序往後移：一起寫會暫時重複，照順序一筆一筆寫就可能可以。
      if (!isPgError(e) || !['23505', '23P01'].includes(e.code)) throw e
      await tx.query('rollback to savepoint many')
      await oneByOne()
    }
  }
  return items.map((i) => saved.get(i.id)!)
}

/** 依序新增很多筆，回傳編號。 */
export async function insertRows(tx: pg.PoolClient, cat: Catalog, table: Table, list: Values[]): Promise<string[]> {
  if (list.length) checkOpen(table)
  const pk = writable(table)
  if (list.length && holdsAdd(table)) throw new UserError(NEEDS_YES, 409)
  const runs: { key: string; items: Values[] }[] = []
  for (const values of list) {
    const all = { ...values, ...withinLimit(table, values) }
    const key = JSON.stringify(Object.keys(all))
    const last = runs.at(-1)
    if (last?.key === key) last.items.push(all)
    else runs.push({ key, items: [all] })
  }
  const ids: string[] = []
  for (const { items } of runs) {
    const names = Object.keys(items[0]!)
    if (items.length === 1 || !ownNames(cat, table, items[0]!).length || !table.can.insert || needsOwnTurn(cat, table, names)) {
      for (const values of items) ids.push(await addRow(tx, cat, table, values))
      continue
    }
    const u = asTable(cat, table, items, items.map(() => ''))
    const { rows } = await tx.query<{ id: string }>(
      `insert into ${cat.ref(table)} (${u.columns.join(', ')}) select ${u.values.join(', ')} from ${u.from} order by u.n returning ${quote(pk)}::text as id`, u.params)
    await saveCells(tx, cat, table, items.map((values, i) => ({ id: rows[i]!.id, values })))
    await checkCircle(tx, cat, table, rows.map((r) => r.id), names)
    ids.push(...rows.map((r) => r.id))
  }
  return ids
}

/** 連結欄位的候選資料。 */
/** 登記時常打編號而不是名稱，所以對方的編號也拿來對。 */
const CODE = /(編號|代號|代碼|序號|單號|工號|料號|卡號|型號|財編|員編|統編)$/
export const isCode = (name: string) => CODE.test(name)
export const codesOf = (target: Table) => target.fields.filter((f) => f.kind === 'text' && f.name !== target.labelField && !isBorrowed(f) && !f.formula && !f.primaryKey && CODE.test(f.name)).map((f) => f.name)

/** 打名稱或編號都找得到；因為編號找到的，code 是那個編號。 */
export async function linkChoices(db: Db, cat: Catalog, table: Table, search: string) {
  const pk = writable(table)
  const label = labelOf(table, 'l'), codes = search.trim() ? codesOf(table).map((c) => `l.${quote(c)}::text`) : []
  const code = codes.length ? `case ${codes.map((c) => `when ${c} ilike $2 then ${c}`).join(' ')} end` : 'null'
  const { rows } = await db.query<{ id: string; label: string | null; code: string | null }>(
    `select l.${quote(pk)}::text as id, ${label} as label, ${code} as code from ${cat.ref(table)} l
      where $1 = '' or ${label} ilike $2${codes.map((c) => ` or ${c} ilike $2`).join('')} order by lower(btrim(${label})) = lower($1) desc nulls last, ${codes.length ? `lower(btrim(${code})) = lower($1) desc nulls last,` : ''} ${label} nulls last, l.${quote(pk)} limit 50`,
    [search.trim(), likePattern(search.trim())])
  return rows.map(({ code, ...r }) => (code ? { ...r, code } : r))
}

/** 有幾筆連到這幾筆；同一筆用兩個欄位連過來，或同時連到其中兩筆，都只算一次。 */
export async function linkCounts(db: Db, cat: Catalog, table: Table, ids: string[]): Promise<LinkCounts> {
  const each = ids.map(() => 0), tables: LinkCounts['tables'] = []
  const links = cat.incomingLinks(table.name).filter(({ table: source, field }) => source.primaryKey && !cat.cellsIn(source.name).some((c) => c.table === table && c.cell.link === field.name))
  for (const source of new Set(links.map((l) => l.table))) {
    const hits = ids.map((_, i) => links.filter((l) => l.table === source).map((l) => linksTo(cat, source, l.field, 'l', `$${i + 1}`)).join(' or '))
    const { rows: [n] } = await db.query<Record<string, string>>(
      `select ${hits.map((h, i) => `count(*) filter (where ${h}) as n${i}`).join(', ')}, count(*) filter (where ${hits.join(' or ')}) as total from ${cat.ref(source)} l`, ids)
    ids.forEach((_, i) => { each[i]! += Number(n![`n${i}`]) })
    if (Number(n!['total'])) tables.push({ table: source.name, total: Number(n!['total']) })
  }
  return { each, tables }
}

/** 其中哪些有別的表格的資料連到；攤開的欄位是這一筆自己的內容，不算。 */
export async function linkedFrom(db: Db, cat: Catalog, table: Table, ids: string[], /** 這張表的不算。 */ except?: Table): Promise<Set<string>> {
  const linked = new Set<string>()
  if (ids.length) for (const { table: source, field } of cat.incomingLinks(table.name)) {
    if (source === table || source === except || cat.cellsIn(source.name).some((c) => c.table === table && c.cell.link === field.name)) continue
    const [from, column] = field.via ? [cat.ref(field.via.table), quote(field.via.to)] : [cat.ref(source), quote(field.name)]
    const { rows } = await db.query<{ id: string }>(`select distinct l.${column}::text as id from ${from} l where l.${column} = any($1::text[]::${cat.field(table, table.primaryKey!).pgType}[])`, [ids])
    for (const r of rows) linked.add(r.id)
  }
  return linked
}

/** 刪除之前最多列出幾筆的內容；其餘的只給編號。 */
const LISTED = 50

/** 要刪的這幾筆，有哪些別的資料連著。只列得出讀的人看得到的；攤開的欄位是這一筆自己的內容，不算。 */
export async function attachedTo(db: Db, cat: Catalog, table: Table, ids: string[], most: number): Promise<Attached[]> {
  const links = cat.incomingLinks(table.name).filter(({ table: source, field }) => source.primaryKey && !field.lookup && !cat.cellsIn(source.name).some((c) => c.table === table && c.cell.link === field.name))
  const found: Attached[] = []
  for (const source of new Set(links.map((l) => l.table))) {
    const mine = links.filter((l) => l.table === source).map((l) => l.field), pk = `l.${quote(source.primaryKey!)}`
    const where = `(${mine.map((f) => linkedToAny(cat, source, f, 'l', '$1')).join(' or ')})${source === table ? ` and not ${pk}::text = any($1)` : ''}`
    // 名稱就是連到這裡的那一欄，或沒有名稱時，靠其他內容才認得出是哪一筆。
    const labeled = source.labelField && source.labelField !== source.primaryKey && !mine.some((f) => f.name === source.labelField)
    const about = source.fields.filter((f) => !mine.includes(f) && !f.primaryKey && f.name !== source.labelField && !isBorrowed(f) && ['text', 'select', 'date', 'number', 'person'].includes(f.kind)).slice(0, labeled ? 2 : 3)
    const { rows } = await db.query<{ id: string; label: string | null; total: string } & Record<string, string | null>>(
      `select ${pk}::text as id, ${labeled ? labelOf(source, 'l') : 'null'} as label, count(*) over () as total${about.map((f, i) => `, ${valueExpr(cat, source, f, 'l')}::text as v${i}`).join('')}
         from ${cat.ref(source)} l where ${where} order by ${pk} desc limit ${LISTED}`, [ids])
    if (!rows.length) continue
    const total = Number(rows[0]!.total)
    const all = total > rows.length ? (await db.query<{ id: string }>(`select ${pk}::text as id from ${cat.ref(source)} l where ${where} order by ${pk} desc offset ${LISTED} limit ${most}`, [ids])).rows.map((r) => r.id) : []
    const deeper = await linkedFrom(db, cat, source, rows.map((r) => r.id), table)
    const falls = mine.some((f) => cat.fallsWith(source, f))
    const required = falls ? undefined : mine.find((f) => f.required && !f.via)
    const blocked = falls ? undefined : !source.can.delete ? 'can' : source.gate?.holds && source.gate.del || table.gate?.holds && table.gate.del ? 'gate' : !source.restorable || !table.restorable || all.length + rows.length < total ? 'lost' : undefined
    found.push({
      table: source.name, fields: mine.map((f) => f.name), total, ...(required && { required: required.name }), ...(blocked && { blocked }), ...(falls && { falls: true as const }),
      rows: rows.map((r) => ({ id: r.id, label: r.label, about: Object.fromEntries(about.flatMap((f, i) => (r[`v${i}`] ? [[f.name, r[`v${i}`]!]] : []))), ...(deeper.has(r.id) && { deeper: true as const }) })),
      rest: blocked || falls ? [] : all,
    })
  }
  return found
}

/** 哪些資料連到這一筆。 */
export async function backlinks(db: Db, cat: Catalog, table: Table, id: string): Promise<Backlink[]> {
  const result: Backlink[] = []
  for (const { table: source, field } of cat.incomingLinks(table.name)) {
    // 攤開的欄位已經顯示在這一筆裡面。
    if (!source.primaryKey || cat.cellsIn(source.name).some((c) => c.table === table && c.cell.link === field.name)) continue
    const added = table.fields.find((f) => f.rollup?.table === source.name && f.rollup.link === field.name && f.rollup.total?.op === 'sum')?.rollup?.total?.field
    const amount = source.fields.find((f) => f.name === added), day = source.fields.find((f) => f.kind === 'date')
    // 沒有名稱可以叫的（例如名稱就是連到這裡的那一欄），改列出內容，只有編號認不出是哪一筆。
    const about = amount || (source.labelField && source.labelField !== field.name) ? [] : source.fields.filter((f) => f !== field && !f.primaryKey && !isBorrowed(f) && ['text', 'select', 'date', 'number', 'datetime'].includes(f.kind)).slice(0, 3)
    const cells = amount ? [amount, ...(day ? [day] : [])] : about
    const { rows } = await db.query<{ id: string; label: string | null; total: string } & Record<string, CellValue>>(
      `select l.${quote(source.primaryKey)}::text as id, ${labelOf(source, 'l')} as label, count(*) over () as total${cells.map((f, i) => `, ${valueExpr(cat, source, f, 'l')}::text as v${i}`).join('')}
         from ${cat.ref(source)} l where ${linksTo(cat, source, field, 'l', '$1')} order by l.${quote(source.primaryKey)} desc limit 20`, [id])
    result.push({
      table: source.name, field: field.name, total: Number(rows[0]?.total ?? 0),
      ...(amount && { sums: { amount: amount.name, ...(day && { day: day.name }) } }), ...(about.length && { about: about.map((f) => f.name) }),
      rows: rows.map((r) => ({ id: r.id, label: r.label, ...(cells.length && { values: Object.fromEntries(cells.map((f, i) => [f.name, r[`v${i}`] ?? null])) }) })),
    })
  }
  return result
}
