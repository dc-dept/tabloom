import { KINDS } from '../../shared/table/kinds.ts'
import type pg from 'pg'
import { canSpread, findSpread, periodOf, UNIT_NAME, withYear, yearIn, type SpreadColumn, type SpreadGroup } from '../../shared/table/spread.ts'
import { formulaFields, ruleFields, ruleText, type Field, type Spread, type SpreadPreview, type SpreadSuggestion, type Table } from '../../shared/types.ts'
import { Catalog } from './catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { saveFormula } from './formulas.ts'
import { limitDetails } from '../access/limits.ts'
import { checkUnsealed } from '../access/sealing.ts'
import { shareCells } from '../access/roles.ts'
import { valueExpr } from '../row/rows.ts'
import { checkFree, checkName, createTable, lookupsOf, rollupsOf } from './schema.ts'
import { checkOpenTo, sameAccess } from './split.ts'
import { columnNames } from '../row/trash.ts'

// 維護的人填的是寬表：一列一個部門，1月、2月、3月各一欄。
// 這裡把每一格改存成明細表的一筆，畫面上仍然是原本的欄位，所以填寫的方式完全不變；
// 之後要多一個月、依月份篩選或畫圖，就不必再改表格。

const SAMPLES = 4
/** 自動計算的算式最多幾步。 */
const MAX_STEPS = 50

/** 空字串與沒勾選都算沒填，不必留一筆空的明細。 */
const filledOf = (f: Field, row = 'r') => {
  const col = `${row}.${quote(f.name)}`
  return f.kind === 'checkbox' ? `nullif(${col}, false)` : f.kind === 'number' ? col : `nullif(${col}, '')`
}

/** 完全沒有內容的欄位；匯入時還沒到的月份會被當成文字。 */
async function emptyFields(db: Db, cat: Catalog, table: Table, fields: Field[]) {
  if (!fields.length) return new Set<string>()
  const { rows: [r] } = await db.query<boolean[]>({ text: `select ${fields.map((f) => `count(${filledOf(f)}) = 0`).join(', ')} from ${cat.ref(table)} r`, rowMode: 'array' })
  return new Set(fields.filter((_, i) => r![i]).map((f) => f.name))
}

/** 欄位名稱大多是另一張表裡的名稱，例如「台北店、台中店、高雄店」。 */
async function namedAfter(db: Db, cat: Catalog, table: Table): Promise<(SpreadGroup & { by: string }) | null> {
  const fields = table.fields.filter((f) => canSpread(f) && f.kind === 'number')
  if (fields.length < 3) return null
  for (const other of cat.tables) {
    if (other === table || !other.labelField || !other.primaryKey) continue
    const { rows } = await db.query<{ name: string }>(
      `select distinct btrim(${quote(other.labelField)}) as name from ${cat.ref(other)} where btrim(${quote(other.labelField)}) = any($1)`, [fields.map((f) => f.name.trim())])
    const named = fields.filter((f) => rows.some((r) => r.name === f.name.trim()))
    if (named.length >= 3) return { unit: 'other', dated: false, by: other.name, columns: named.map((f) => ({ field: f.name, at: f.name.trim(), measure: '' })) }
  }
  return null
}

const free = (name: string, used: string[]) => {
  let now = name
  for (let i = 2; used.includes(now); i++) now = `${name} ${i}`
  return now
}

/** 每一格是什麼。只是先填好的建議，使用者可以改。 */
function valueName(table: Table, kind: Field['kind']) {
  if (kind === 'checkbox') return '完成'
  if (kind !== 'number') return '內容'
  return /費用|金額|預算|業績|營收|收入|支出|成本|薪|租金|價/.test(`${table.name}${table.note ?? ''}`) ? '金額' : /工時|時數/.test(table.name) ? '時數' : '數量'
}

/** 建議怎麼改；group 沒給就自己找。 */
function propose(cat: Catalog, table: Table, group: SpreadGroup & { by?: string }): SpreadSuggestion {
  const year = group.unit === 'month' && !group.dated ? yearIn(table.name) : null
  const { columns, dated } = year === null ? group : withYear(group, year)
  const link = table.labelField ?? table.name
  const by = free(group.by ?? UNIT_NAME[group.unit], [link, 'id'])
  const measures = [...new Set(columns.map((c) => c.measure))]
  const used = ['id', link, by]
  const values = measures.map((measure) => {
    const value = free(measure || valueName(table, table.fields.find((f) => f.name === columns.find((c) => c.measure === measure)!.field)!.kind), used)
    used.push(value)
    return { measure, value }
  })
  return { table: table.name, unit: group.unit, dated, columns, values, by, name: free(`${table.name}明細`, cat.tables.map((t) => t.name)) }
}

export async function suggestSpread(db: Db, cat: Catalog, table: Table): Promise<SpreadSuggestion | null> {
  if (!table.can.alter || !table.primaryKey || cat.cellsIn(table.name).length) return null
  const text = table.fields.filter((f) => canSpread(f) && f.kind !== 'number' && periodOf(f.name))
  const group = findSpread(table.fields, await emptyFields(db, cat, table, text)) ?? await namedAfter(db, cat, table)
  return group && propose(cat, table, group)
}

/** 系統自己檢查時用的：只認日期，不拿別張表的名稱來猜。 */
export async function proposeMonths(db: Db, cat: Catalog, table: Table): Promise<SpreadSuggestion | null> {
  const text = table.fields.filter((f) => canSpread(f) && f.kind !== 'number' && periodOf(f.name))
  const group = findSpread(table.fields, await emptyFields(db, cat, table, text))
  return group && group.unit !== 'week' && group.unit !== 'weekday' ? propose(cat, table, group) : null
}

/** 使用者自己挑了哪幾欄。 */
export async function proposeSpread(db: Db, cat: Catalog, table: Table, names: string[]): Promise<SpreadSuggestion> {
  const fields = names.map((n) => cat.field(table, n))
  const text = fields.filter((f) => canSpread(f))
  const found = findSpread(fields, await emptyFields(db, cat, table, text))
  if (found && found.columns.length === fields.length) return propose(cat, table, found)
  return propose(cat, table, { unit: 'other', dated: false, columns: fields.map((f) => ({ field: f.name, at: f.name.trim(), measure: '' })) })
}

interface Plan { link: string; by: string; keys: string[]; dated: boolean; measures: { value: string; kind: Field['kind']; pgType: string; options: string[]; columns: (SpreadColumn & { f: Field })[] }[] }

async function resolve(db: Db, cat: Catalog, table: Table, spread: Spread): Promise<Plan> {
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  const [cell] = cat.cellsIn(table.name)
  if (cell) throw new UserError(`「${table.name}」已經是「${cell.table.name}」一格存一筆的地方，不能再改一次。`, 409)
  if (spread.columns.length < 2) throw new UserError('請至少選兩個欄位。')
  if (new Set(spread.columns.map((c) => c.field)).size !== spread.columns.length) throw new UserError('同一個欄位只能選一次。')
  const columns = spread.columns.map((c) => ({ ...c, at: c.at.trim(), f: cat.field(table, c.field) }))
  checkUnsealed('改成一格存一筆', ...columns.map((c) => c.f))
  const wrong = columns.find((c) => !canSpread(c.f))
  if (wrong) throw new UserError(`「${wrong.field}」不能改成一格存一筆。`)
  if (columns.some((c) => !c.at || (spread.dated && !/^\d{4}-\d\d-\d\d$/.test(c.at)))) throw new UserError('有些欄位看不出是哪一個，請重新選擇。')
  const by = checkName(spread.by, '欄位')
  const link = table.labelField ?? table.name
  const empty = await emptyFields(db, cat, table, columns.map((c) => c.f))
  const measures = spread.values.map(({ measure, value }) => {
    const mine = columns.filter((c) => c.measure === measure)
    if (!mine.length) throw new UserError('有些內容沒有對應的欄位，請重新選擇。')
    if (new Set(mine.map((c) => c.at)).size !== mine.length) throw new UserError('有兩個欄位代表同一個，請拿掉其中一個。')
    const used = mine.filter((c) => !empty.has(c.field))
    const { f } = used[0] ?? mine[0]!
    const other = used.find((c) => c.f.kind !== f.kind)
    if (other) throw new UserError(`「${f.name}」和「${other.field}」的類型不同，不能放在一起。`)
    const types = new Set(used.map((c) => c.f.pgType))
    return { value: checkName(value, '欄位'), kind: f.kind, columns: mine, pgType: types.size === 1 ? f.pgType : KINDS[f.kind as 'text'].pg,
      options: f.kind === 'select' ? [...new Set(used.flatMap((c) => c.f.options ?? []))] : [] }
  })
  if (columns.some((c) => !spread.values.some((v) => v.measure === c.measure))) throw new UserError('有些欄位沒有寫是什麼內容，請重新選擇。')
  const names = ['id', link, by, ...measures.map((m) => m.value)]
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice) throw new UserError(`「${twice}」用了兩次，請換一個名稱。`)
  return { link, by, dated: spread.dated, measures, keys: [...new Set(columns.map((c) => c.at))] }
}

/** 內容剛好等於這幾欄加總的欄位（例如「合計」），之後改成自動加總。 */
async function findTotals(db: Db, cat: Catalog, table: Table, { measures }: Plan) {
  const moved = new Set(measures.flatMap((m) => m.columns.map((c) => c.field)))
  const candidates = table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.required && !f.lookup && !f.rollup && !f.cell && !moved.has(f.name) && !f.live && (f.formula || !f.readonly))
  const tests = measures.filter((m) => m.kind === 'number').flatMap((m) => candidates.map((f) => ({ field: f.name, value: m.value, sum: `coalesce(${m.columns.filter((c) => c.f.kind === 'number').map((c) => `r.${quote(c.field)}`).join(', 0) + coalesce(')}, 0)` })))
  if (!tests.length) return []
  const { rows: [r] } = await db.query<boolean[]>({
    // 有的檔案合計只留到整數，但差一點也可能是打錯，所以要完全相同才算。
    text: `select ${tests.map((t) => `count(*) filter (where r.${quote(t.field)} <> 0) > 0 and bool_and(coalesce(r.${quote(t.field)}, 0) = ${t.sum})`).join(', ')} from ${cat.ref(table)} r`, rowMode: 'array',
  })
  const found = tests.filter((_, i) => r![i])
  return found.filter((t, i) => found.findIndex((x) => x.field === t.field) === i).map(({ field, value }) => ({ field, value }))
}

export async function previewSpread(db: Db, cat: Catalog, table: Table, spread: Spread): Promise<SpreadPreview> {
  const plan = await resolve(db, cat, table, spread)
  const { measures, keys } = plan
  const all = measures.flatMap((m) => m.columns.map((c) => c.f))
  const { rows: [n] } = await db.query<{ rows: string; cells: string }>(
    `select count(*) as rows, coalesce(sum(${keys.map((k) => `(num_nonnulls(${measures.flatMap((m) => m.columns.filter((c) => c.at === k).map((c) => filledOf(c.f))).join(', ')}) > 0)::int`).join(' + ')}), 0) as cells from ${cat.ref(table)} r`)
  const label = `r.${quote(table.labelField ?? table.primaryKey!)}::text`
  // 填得最完整的幾列最看得懂。
  const { rows } = await db.query<(string | null)[]>({
    text: `select ${[label, ...all.map((f) => `${filledOf(f)}::text`)].join(', ')} from ${cat.ref(table)} r order by num_nonnulls(${all.map((f) => filledOf(f)).join(', ')}) > 0 desc, r.${quote(table.primaryKey!)} limit ${SAMPLES}`,
    rowMode: 'array',
  })
  return { rows: Number(n!.rows), cells: Number(n!.cells), link: plan.link, totals: await findTotals(db, cat, table, plan), samples: rows.map(([name, ...values]) => ({ name: name!, values: Object.fromEntries(all.map((f, i) => [f.name, values[i]!])) })) }
}

export async function spreadTable(tx: pg.PoolClient, cat: Catalog, table: Table, spread: Spread, rawName: string, /** 剛好等於加總的欄位照原本的，不換成自動加總；改回來時才和原本一模一樣。 */ { keepTotals = false } = {}) {
  const ref = cat.ref(table)
  // 先鎖表再檢查，確保看過的資料就是要搬的資料。
  await tx.query(`lock table ${ref} in access exclusive mode`)
  const plan = await resolve(tx, cat, table, spread)
  const { link, by, dated, measures, keys } = plan
  const columns = measures.flatMap((m) => m.columns)
  const names = columns.map((c) => c.field)
  const totals = keepTotals ? [] : await findTotals(tx, cat, table, plan)

  const counting = table.fields.find((f) => f.formula && !totals.some((t) => t.field === f.name) && formulaFields(f.formula).some((n) => names.includes(n) || totals.some((t) => t.field === n)))
  if (counting) throw new UserError(`「${counting.name}」是用這幾欄算出來的。請先刪除它，改好之後再加回來。`, 409)
  const gone = [...columns.map((c) => c.f), ...totals.map((t) => cat.field(table, t.field))]
  for (const f of gone) {
    const shown = [...lookupsOf(cat, table, f).map((l) => l.table.name), ...rollupsOf(cat, table, f).map((r) => r.table)]
    if (shown.length) throw new UserError(`「${shown[0]}」正在顯示或統計這張表的「${f.name}」，請先移除那個欄位。`, 409)
  }
  const rule = table.rules.find((r) => ruleFields(r).some((n) => gone.some((f) => f.name === n)))
  if (rule) throw new UserError(`這些欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除。`, 409)
  await checkOpenTo(tx, cat, table, gone.map((f) => f.name), '改')

  const name = await createTable(tx, cat, rawName, false)
  const to = cat.ref(name)
  const pk = cat.field(table, table.primaryKey!)
  // 同一格不會有兩筆；這條規則由資料庫保證，在畫面上不能移除。
  await tx.query(`alter table ${to} add column ${quote(link)} ${pk.pgType} not null references ${ref} (${quote(pk.name)}) on delete cascade on update cascade,
    add column ${quote(by)} ${dated ? 'date' : 'text'} not null, ${measures.map((m) => `add column ${quote(m.value)} ${m.pgType}`).join(', ')}, add unique (${quote(link)}, ${quote(by)})`)
  await tx.query(`create index on ${to} (${quote(by)})`)
  if (!dated) await cat.meta.saveField(name, by, 'select', keys)
  for (const m of measures) await cat.meta.saveField(name, m.value, m.kind, m.options)

  const cell = (m: Plan['measures'][number], at: string) => { const c = m.columns.find((x) => x.at === at); return c ? `${filledOf(c.f)}::${m.pgType}` : `null::${m.pgType}` }
  const values = measures.map((m) => quote(m.value))
  await tx.query({ text: `insert into ${to} (${[quote(link), quote(by), ...values].join(', ')})
    select r.${quote(pk.name)}, u.k, ${measures.map((_, i) => `u.v${i}`).join(', ')} from ${ref} r cross join lateral (values ${keys.map((k, n) => `(${n}, $${n + 1}::${dated ? 'date' : 'text'}, ${measures.map((m) => cell(m, k)).join(', ')})`).join(', ')}) u(n, k, ${measures.map((_, i) => `v${i}`).join(', ')})
     where num_nonnulls(${measures.map((_, i) => `u.v${i}`).join(', ')}) > 0 order by r.${quote(pk.name)}, u.n`, values: keys })

  const attnums = new Map([...await columnNames(tx, ref)].map(([n, field]) => [field, n]))
  await sameAccess(tx, cat, table, name, { follow: true })
  // 合計可能是用這幾欄算出來的，要先拿掉。
  await tx.query(`alter table ${ref} ${gone.toReversed().map((f) => `drop column ${quote(f.name)}`).join(', ')}`)
  for (const m of measures) for (const c of m.columns) await cat.meta.saveComputed(table.name, c.field, { kind: 'cell', options: { table: name, link, by, at: c.at, value: m.value, key: attnums.get(c.field)! } })
  for (const t of totals) await cat.meta.saveComputed(table.name, t.field, { kind: 'rollup', options: { table: name, link, total: { op: 'sum', field: t.value } } })
  // 金鑰只看得到寬表用到的欄位；明細表之後加的欄位要另外選才會開放。
  const [roles, hidden] = [await cat.meta.keyRoles(), await cat.meta.limits(table.name)]
  if (roles.length || hidden.length) {
    const now = await Catalog.load(tx, cat.schema, cat.meta)
    // 看不到寬表的人，也看不到明細表。
    for (const member of hidden) await limitDetails(tx, now, now.table(table.name), member)
    const { rows } = await tx.query<{ role: string }>(`select k as role from unnest($1::name[]) k where has_any_column_privilege(k, $2::regclass, 'select')`, [roles, to])
    for (const { role } of rows) await shareCells(tx, now, role, now.table(table.name), new Set())
  }
  // 人已經決定了，系統不用再提。
  await cat.meta.saveTidied(table.name, { state: 'left' })
  // 這幾欄現在排在最後，所以記下原本的順序。
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
  return name
}

/** 多一個月：只是多一欄可以填，不動表格的結構。 */
export async function addCell(cat: Catalog, table: Table, { detail: from, name: rawName, at: rawAt, value }: { detail: string; name: string; at: string; value: string }) {
  if (!table.can.alter) throw new UserError('只有建立這張表的人可以調整欄位。', 403)
  const like = table.fields.find((f) => f.cell?.table === from && f.cell.value === value)?.cell
  if (!like) throw new UserError('這張表已經改過，請重新整理後再試。', 409)
  const name = checkName(rawName, '欄位'), at = rawAt.trim()
  checkFree(table, name)
  const detail = cat.table(from), by = cat.field(detail, like.by)
  if (!at || (by.kind === 'date' && (!/^\d{4}-\d\d-\d\d$/.test(at) || Number.isNaN(Date.parse(at))))) throw new UserError(`看不出「${name}」是哪一個${like.by}，請寫成像「2027年1月」。`)
  const same = table.fields.find((f) => f.cell?.table === from && f.cell.value === value && f.cell.at === at)
  if (same) throw new UserError(`「${same.name}」已經是同一個${like.by}了。`, 409)
  if (by.kind === 'select' && !by.options!.includes(at)) await cat.meta.saveField(from, by.name, 'select', [...by.options!, at])
  await cat.meta.saveComputed(table.name, name, { kind: 'cell', options: { ...like, at, key: Date.now() } })
  // 排在同一種內容的最後一欄後面，而不是整張表的最後。
  const { order: saved, ...layout } = await cat.meta.layout(table.name)
  const order = [...saved ?? [], ...table.fields.map((f) => f.name).filter((n) => !saved?.includes(n))].filter((n) => n !== name)
  const last = order.findLastIndex((n) => table.fields.some((f) => f.name === n && f.cell?.table === from && f.cell.value === value))
  order.splice(last + 1, 0, name)
  await cat.meta.saveLayout(table.name, { ...layout, order })
  return name
}

/** 改回原本的樣子：每一格放回這張表自己的欄位，再刪掉明細表。有放不回來的內容就不改。 */
export async function unspread(tx: pg.PoolClient, cat: Catalog, table: Table, from: string) {
  if (!table.can.alter) throw new UserError('只有建立這張表的人可以調整欄位。', 403)
  const cells = table.fields.flatMap((f) => (f.cell?.table === from ? [{ f, cell: f.cell }] : []))
  if (!cells.length) throw new UserError('已經改回原本的樣子了。', 409)
  const detail = cat.table(from)
  const { link, by } = cells[0]!.cell
  const [ref, to] = [cat.ref(table), cat.ref(detail)]
  await tx.query(`lock table ${ref}, ${to} in access exclusive mode`)
  const values = new Set(cells.map((c) => c.cell.value))
  const extra = detail.fields.find((f) => !f.primaryKey && ![link, by].includes(f.name) && !values.has(f.name))
  if (extra) throw new UserError(`「${from}」另外有「${extra.name}」，放不回原本的表。請先刪除那個欄位。`, 409)
  const linked = cat.incomingLinks(from)[0]
  if (linked) throw new UserError(`「${linked.table.name}」連到「${from}」，所以不能改回去。請先刪除那個欄位。`, 409)
  const hidden = new Set((await cat.meta.limits(table.name)).filter((l) => l.limit.hidden).map((l) => l.user))
  if ((await cat.meta.limits(from)).some((l) => !l.limit.hidden || !hidden.has(l.user))) throw new UserError(`有人看不到「${from}」的內容，改回去之後會看到。請先到「邀請同事、設定權限」取消限制。`, 409)
  const sums = rollupsOf(cat, detail)
  const other = sums.find((r) => r.table !== table.name || r.options.total?.op !== 'sum')
  if (other) throw new UserError(`「${other.table}」的「${other.name}」正在統計「${from}」，請先移除那個欄位。`, 409)
  const { rows: left } = await tx.query<{ at: string; n: number }>(
    `select ${quote(by)}::text as at, count(*)::int as n from ${to} where ${[...values].map((v) => {
      const at = cells.filter((c) => c.cell.value === v).map((c) => c.cell.at)
      return `(${quote(v)} is not null and not ${quote(by)}::text = any(array[${at.map((a) => `'${a.replaceAll("'", "''")}'`).join(', ')}]))`
    }).join(' or ')} group by 1 order by 1 limit 3`)
  if (left.length) throw new UserError(`「${from}」裡還有${left.map((l) => `「${l.at}」`).join('、')}的內容，但「${table.name}」沒有這幾欄。請先把欄位加回來，或刪除那幾筆。`, 409)

  const columns = cells.map(({ f }) => `add column ${quote(f.name)} ${f.pgType}`)
  await tx.query(`alter table ${ref} ${columns.join(', ')}`)
  await tx.query(`update ${ref} set ${cells.map(({ f }) => `${quote(f.name)} = ${valueExpr(cat, table, f, 'r')}`).join(', ')} from ${ref} r where r.${quote(table.primaryKey!)} = ${ref}.${quote(table.primaryKey!)}`)
  for (const { f } of cells) await cat.meta.saveField(table.name, f.name, f.kind, f.kind === 'person' ? [] : f.options)
  const { order, ...layout } = await cat.meta.layout(table.name)
  await tx.query(`drop table ${to}`)
  await cat.meta.forgetTable(from)
  // 欄位重新建立，編號換了；記下來，以前的修改紀錄與刪除的資料才接得回來。之後系統也不再自己改這張表。
  const now = new Map([...await columnNames(tx, ref)].map(([n, field]) => [field, n]))
  await cat.meta.saveRelaid(table.name, cells.map(({ f, cell }) => [cell.key, now.get(f.name)!]))
  await cat.meta.saveTidied(table.name, { state: 'left' })
  // 合計仍然自動加總。
  for (const { name, options } of sums) {
    await cat.meta.saveField(table.name, name, 'text')
    const now = await Catalog.load(tx, cat.schema, cat.meta)
    const [first, ...rest] = cells.filter((c) => c.cell.value === options.total!.field).map((c) => c.f.name)
    if (rest.length && rest.length <= MAX_STEPS) await saveFormula(tx, now, now.table(table.name), null, name, { first: first!, steps: rest.map((field) => ({ op: '+', field })) })
  }
  await cat.meta.saveLayout(table.name, { ...layout, order: order ?? table.fields.map((f) => f.name) })
}
