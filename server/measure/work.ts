import type { Condition, Piece, Recipe, Result, Scope, Why, Worked } from '../../shared/measure/recipe.ts'
import { fieldsIn, piecesIn } from '../../shared/measure/recipe.ts'
import { isPart } from '../../shared/access/seen.ts'
import { canChart, canChartTotal, canDistinct, type Clock, type Field, type Table } from '../../shared/types.ts'
import { conditionText, filterOf, isDate, withLinked } from '../ai/data.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { canSpread, groupTotals, valueExpr, type Params } from '../row/rows.ts'
import type { Catalog } from '../table/catalog.ts'

// 照一份算法算出數字。每個人都用自己的資料庫帳號查，所以算得到的不會超過他看得到的。

/** 沒有這個算法和用到他看不到的資料，說法要一樣，才不會讓人知道有什麼。 */
export const UNKNOWN = '沒有這個算法，或它用到沒有開放給你看的資料。'
const TOTAL = { count: '筆數', sum: '合計', avg: '平均', min: '最小', max: '最大', distinct: '有幾種' }
/** 一次最多分成幾組來算，以及最多回傳幾組。 */
const MAX_GROUPS = 2000, SHOWN = 200

/** 這張表的欄位，加上條件用到的「連結欄位.對方的欄位」。 */
const opened = (cat: Catalog, piece: Piece, more: string[] = []) => withLinked({ cat }, cat.table(piece.table), [...fieldsIn(piece), ...piece.filters.map((f) => f.field), ...more])

function checkPiece(cat: Catalog, piece: Piece) {
  const table = opened(cat, piece)
  if (piece.total === 'count' ? piece.field !== undefined : piece.field === undefined) throw new UserError(piece.field === undefined ? `請選「${table.name}」要算哪一欄。` : '算筆數時不必選欄位。')
  if (piece.with && (piece.total === 'distinct' || piece.field === undefined)) throw new UserError('先相乘或先算幾天的，只能算合計、平均、最小與最大。')
  if (piece.with?.op === 'since') {
    for (const name of [piece.field!, piece.with.field]) if (!dated(cat.field(table, name))) throw new UserError(`「${name}」不是日期，不能算相差幾天。`)
    if (cat.field(table, piece.field!).kind !== cat.field(table, piece.with.field).kind) throw new UserError(`「${piece.field}」和「${piece.with.field}」一個只有日期、一個有時間，不能直接相減。`)
  } else if (piece.total === 'distinct') {
    if (!canDistinct(cat.field(table, piece.field!))) throw new UserError(`「${piece.field}」不能拿來數有幾種。`)
  } else for (const name of piece.with ? [piece.field!, piece.with.field] : []) if (!canChartTotal(cat.field(table, name))) throw new UserError(`「${name}」不是數字的欄位，不能相乘。`)
  if (piece.field !== undefined && piece.total !== 'distinct' && piece.with === undefined && !canChartTotal(cat.field(table, piece.field))) throw new UserError(`「${piece.field}」不能拿來算${TOTAL[piece.total]}，要選數字的欄位。`)
  if (piece.date !== undefined && !dated(cat.field(table, piece.date))) throw new UserError(`「${piece.date}」不是日期。`)
  for (const f of piece.filters) filterOf(table, f)
}
const dated = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

/** 算法寫得對不對：表、欄位與選項都要在。 */
export function checkRecipe(cat: Catalog, recipe: Recipe) {
  if (recipe.percent && recipe.then?.op !== 'over') throw new UserError('兩個數字相除時，才能寫成百分比。')
  for (const p of piecesIn(recipe)) checkPiece(cat, p)
}

/** 他看得到算法用到的每一張表、每一欄嗎？看不到就不能給他看算法，也不能算。 */
export function canSee(cat: Catalog, recipe: Recipe) {
  return piecesIn(recipe).every((p) => {
    const table = cat.tables.find((t) => t.name === p.table)
    // 條件寫著連到那張表的名稱，所以看不到那些名稱的人也不能看。
    const unnamed = (name: string) => { const to = table?.fields.find((f) => f.name === name)?.linkTable; return to !== undefined && !!cat.tables.find((t) => t.name === to)?.unnamed }
    return !!table && !p.filters.some((f) => f.value !== undefined && unnamed(f.field)) && [...fieldsIn(p), ...p.filters.map((f) => f.field)].every((name) => table.fields.some((f) => f.name === name) || canReach(cat, table, name))
  })
}
const canReach = (cat: Catalog, table: Table, name: string) => table.fields.some((f) => f.kind === 'link' && !f.lookup && name.startsWith(`${f.name}.`) && cat.tables.find((t) => t.name === f.linkTable)?.fields.some((x) => x.name === name.slice(f.name.length + 1)))

/** 用一句話說怎麼算，讓不懂公式的人也核對得了。 */
export function recipeText(cat: Catalog, recipe: Recipe) {
  const [a, b] = piecesIn(recipe).map((p) => `「${p.table}」${p.field === undefined ? '的筆數' : p.total === 'distinct' ? `有幾種不同的「${p.field}」` : `${p.with?.op === 'times' ? `每一筆「${p.field}」乘「${p.with.field}」` : p.with ? `每一筆從「${p.with.field}」到「${p.field}」的天數` : `「${p.field}」`}的${TOTAL[p.total]}`}${p.filters.length ? `（只算${conditionText(opened(cat, p), { match: p.match, filters: p.filters })}的）` : ''}`)
  return b === undefined ? a! : recipe.then!.op === 'minus' ? `${a}，減掉${b}` : `${a}，除以${b}`
}

/** 這次另外只算哪些。 */
export const onlyText = (cat: Catalog, recipe: Recipe, filters: Condition[]) => conditionText(opened(cat, recipe.first, filters.map((f) => f.field)), { match: 'all', filters })

/** 看得到的不是全部，或用到的內容是從看不到全部的表帶來的。 */
function isPartly(cat: Catalog, table: Table, names: (string | undefined)[]) {
  return !!table.limit || names.some((name) => {
    const f = name === undefined ? undefined : table.fields.find((x) => x.name === name)
    if (!f) return false
    const from = f.lookup && table.fields.find((x) => x.name === f.lookup!.link)?.linkTable
    return isPart(table, f, cat.tables) || !!cat.tables.find((t) => t.name === (from ?? f.linkTable))?.limit
  })
}

/** 每一筆先相乘或先算幾天，當成只有這次才有的一欄；有一格沒填就不算。 */
const EACH = '（每一筆先算）'
function eachFirst(table: Table, piece: Piece): Table {
  const w = piece.with
  if (!w) return table
  const each = { name: EACH, kind: 'number' as const, temporary: true as const, ...(w.op === 'times' ? { live: true as const, formula: { first: piece.field!, steps: [{ op: '*' as const, field: w.field }], needAll: true } } : { days: { from: { field: w.field }, to: { field: piece.field! } } }) }
  return { ...table, fields: [...table.fields, each as Field] }
}

interface Part { groups: Map<string | null, { label: string | null; count: number; value: string | null }>; all: { count: number; value: string | null }; partial: boolean; left: Result['left'] }

async function workPiece(db: Db, cat: Catalog, piece: Piece, scope: Scope, clock: Clock): Promise<Part> {
  const byField = scope.by && 'field' in scope.by ? scope.by.field : undefined, every = scope.by && 'every' in scope.by ? scope.by.every : undefined
  const asked = scope.filters ?? [], plain = opened(cat, piece, [...asked.map((f) => f.field), ...(byField === undefined ? [] : [byField])]), table = eachFirst(plain, piece), field = piece.with ? EACH : piece.field
  const needsDay = scope.from !== undefined || scope.until !== undefined || every !== undefined
  if (needsDay && piece.date === undefined) throw new UserError(`「${piece.table}」沒有說要看哪個日期，所以不能只算某一段時間。`)
  for (const name of [...asked.map((f) => f.field), ...(byField === undefined ? [] : [byField])]) {
    if (!table.fields.some((f) => f.name === name)) throw new UserError(`「${piece.table}」沒有「${name}」這個欄位，所以這個數字不能依它${name === byField ? '分組' : '篩選'}。`)
  }
  const day = needsDay ? cat.field(table, piece.date!) : null
  const mine = piece.filters.map((f) => filterOf(table, f)), within = asked.map((f) => filterOf(table, f))
  const base = { match: piece.match, filters: mine, within, sorts: [], search: '' }
  const inTime = (params: Params) => {
    if (!day) return []
    const col = valueExpr(cat, table, day)
    const at = (d: string) => `${params.add(d)}::date${day.kind === 'date' ? '' : `::timestamp at time zone ${params.add(clock.timeZone)}`}`
    return [`${col} is not null`, ...(scope.from === undefined ? [] : [`${col} >= ${at(scope.from)}`]), ...(scope.until === undefined ? [] : [`${col} < ${at(scope.until)}`])]
  }
  const viewer = { email: '', clock }
  const totals = field === undefined ? [] : [{ field, op: piece.total as 'sum' }, { field, op: 'empty' as const }]
  const ask = (by: string | null) => groupTotals(db, cat, table, { ...base, also: inTime, by, ...(every && { every }), totals, limit: MAX_GROUPS, offset: 0 }, viewer)
  const read = (g: { count: number; cells: (string | null)[] }) => ({ count: g.count, value: piece.field === undefined ? String(g.count) : g.cells[0] ?? null })
  const whole = (await ask(null)).groups[0]!, by = every ? day!.name : byField
  const split = by === undefined ? null : await ask(by)
  if (split && split.count > MAX_GROUPS) throw new UserError(`依「${by}」會分成 ${split.count} 組，太多了。請先縮小範圍，或換一個欄位。`)
  const undated = day ? (await groupTotals(db, cat, table, { ...base, also: () => [`${valueExpr(cat, table, day)} is null`], by: null, totals: [], limit: 1, offset: 0 }, viewer)).total : 0
  const blank = piece.field === undefined ? 0 : Number(whole.cells[1] ?? 0)
  return {
    groups: new Map(split?.groups.map((g) => [g.id, { label: g.key, ...read(g) }])), all: read(whole),
    partial: isPartly(cat, table, [...fieldsIn(piece), byField, ...piece.filters.map((f) => f.field), ...asked.map((f) => f.field)]),
    left: [...(undated ? [{ table: table.name, field: day!.name, count: undated }] : []), ...(blank ? [{ table: table.name, field: [piece.field!, ...(piece.with ? [piece.with.field] : [])].join('」或「'), count: blank }] : [])],
  }
}

/** 兩張表要依同一種東西分組，名稱相同但意思不同時不能湊在一起。 */
function checkSame(cat: Catalog, recipe: Recipe, name: string) {
  const fields = piecesIn(recipe).map((p) => { const t = opened(cat, p, [name]); return { table: t.name, f: t.fields.find((x) => x.name === name) } })
  for (const { f } of fields) if (f && !canChart(f.kind) && !canSpread(f)) throw new UserError(`「${name}」不能用來分組。`)
  const [a, b] = fields
  if (a?.f && b?.f && (a.f.kind !== b.f.kind || a.f.linkTable !== b.f.linkTable)) throw new UserError(`「${a.table}」和「${b.table}」的「${name}」不是同一種內容，不能一起分組。`)
}

/** 算法加上範圍，算出數字。 */
export async function work(db: Db, cat: Catalog, recipe: Recipe, scope: Scope, clock: Clock): Promise<Result> {
  if (!canSee(cat, recipe)) throw new UserError(UNKNOWN, 404)
  checkRecipe(cat, recipe)
  for (const d of [scope.from, scope.until]) if (d !== undefined && !isDate(d)) throw new UserError(`「${d}」不是正確的日期，請寫成 YYYY-MM-DD。`)
  if (scope.from !== undefined && scope.until !== undefined && scope.from >= scope.until) throw new UserError('開始的日期要在結束以前。')
  const byField = scope.by && 'field' in scope.by ? scope.by.field : undefined
  if (byField !== undefined) checkSame(cat, recipe, byField)
  const pieces = piecesIn(recipe), parts: Part[] = []
  for (const p of pieces) parts.push(await workPiece(db, cat, p, scope, clock))

  const keys = [...new Set(parts.flatMap((p) => [...p.groups.keys()]))]
  const lines = [parts.map((p) => p.all), ...keys.map((k) => parts.map((p) => p.groups.get(k) ?? { count: 0, value: null }))]
  const worked = await combine(db, recipe, lines)
  const found = (key: string | null) => parts.find((p) => p.groups.has(key))!.groups.get(key)!.label
  const groups = keys.map((k, i) => ({ id: k, label: found(k), ...worked[i + 1]! }))
  const inOrder = byField === undefined || dated(opened(cat, recipe.first, [byField]).fields.find((f) => f.name === byField)!)
  const sizes = new Map(groups.map((g) => [g, g.value === null ? -Infinity : Number(g.value)]))
  groups.sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : inOrder ? (a.id < b.id ? -1 : 1) : sizes.get(b)! - sizes.get(a)! || (a.id < b.id ? -1 : 1)))
  return {
    ...worked[0]!, left: parts.flatMap((p) => p.left), ...(parts.some((p) => p.partial) && { partial: true as const }),
    // 依時間分的太多時，留下最近的。
    ...(scope.by && { groups: (inOrder ? groups.slice(-SHOWN) : groups.slice(0, SHOWN)).map(({ id: _, ...g }) => g), groupCount: groups.length }),
  }
}

/** 沒有資料時就是 0 的算法；平均、最小與最大則是沒有答案。 */
const ZERO: Piece['total'][] = ['count', 'sum', 'distinct']

/** 相減與相除交給 PostgreSQL 算，很長的數字才不會失真。 */
async function combine(db: Db, { then, percent, first }: Recipe, lines: { count: number; value: string | null }[][]): Promise<Worked[]> {
  const totals = [first.total, ...(then ? [then.piece.total] : [])]
  // 一邊沒有資料時，合計就是 0（這個月沒有重做）；有資料卻都沒填，就不知道是多少。
  const ready = lines.map((line) => line.map((p, i) => (p.value === null && !p.count && ZERO.includes(totals[i]!) ? '0' : p.value)))
  const values = !then ? ready.map((r) => r[0]!) : (await db.query<{ v: string | null }>(
    `select trim_scale(${then.op === 'minus' ? 'a - b' : `round(a${percent ? ' * 100' : ''} / nullif(b, 0), 4)`})::text as v from unnest($1::numeric[], $2::numeric[]) with ordinality as x(a, b, n) order by n`,
    [ready.map((r) => r[0]), ready.map((r) => r[1])])).rows.map((r) => r.v)
  return lines.map((line, i) => {
    const pieces = ready[i]!, nothing = line.every((p) => !p.count) && totals.some((t) => t !== 'count' && t !== 'distinct')
    const value = nothing ? null : values[i] ?? null
    const why: Why | undefined = value !== null ? undefined : nothing ? 'none' : pieces.every((p) => p !== null) ? 'zero' : line.some((p, n) => p.value === null && !p.count && !ZERO.includes(totals[n]!)) ? 'none' : 'blank'
    return { value, ...(why && { why }), pieces }
  })
}
