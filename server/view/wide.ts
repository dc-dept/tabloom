import type pg from 'pg'
import { canBeAxis, canBeColumn, canBeInCell, type CellValue, type Change, type ChartKey, type ChartPick, type Condition, type Every, type Field, type Filter, isBorrowed, markFilters, type Table, type WideCell, type WideConfig, type WideEdit, type WidePage } from '../../shared/types.ts'
import { everyKey, follows, windowOf } from '../../shared/view/wide.ts'
import { unescapeFormula } from '../../shared/import/csv.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { convert } from '../import/import.ts'
import { chartKey, getRows, groupKey, groupOrder, labelOf, linkedFrom, linkedName, Params, selection, type Viewer } from '../row/rows.ts'

// 從長表排出寬表，並把改過的格子寫回去：有一筆就改那一筆，空白的格子就新增一筆，清空後什麼都不剩就刪掉。
// 讀寫都用這個人自己的連線，所以看不到的列與欄不會出現，也不能改。

/** 最多幾欄；再多也看不完。 */
const MAX_COLUMNS = 120
/** 選項或名單在這個數目以內，沒有資料的也列出來，才填得到。 */
const MAX_GAPS = 200
/** 好幾筆擠在一格時，先列出幾筆。 */
const SHOWN = 4
/** 排班格的每一筆都要看得到。 */
const BLOCKS = 30

export type WideQuery = Condition & { within?: Filter[]; search: string; wide: WideConfig; /** 看哪一頁；沒有給就是第一頁。 */ sheet?: string | null; /** 一次看一段時間時，看包含哪一天的那一段。 */ at?: string; limit: number; offset: number }

function layoutOf(cat: Catalog, table: Table, wide: WideConfig) {
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，不能排成寬表。`, 409)
  const rows = wide.rows.map((n) => cat.field(table, n)), column = cat.field(table, wide.column), cells = wide.cells.map((n) => cat.field(table, n))
  if (!rows.length || !cells.length) throw new UserError('請選好哪一欄當列，以及格子裡放什麼。')
  const axis = rows.find((f) => !canBeAxis(f)) ?? (canBeColumn(column) ? undefined : column)
  if (axis) throw new UserError(`「${axis.name}」不能當成列或欄。`)
  const cell = cells.find((f) => !canBeInCell(f))
  if (cell) throw new UserError(`「${cell.name}」不能放在格子裡。`)
  const sheet = wide.sheet === undefined ? null : cat.field(table, wide.sheet)
  if (sheet && !canBeAxis(sheet)) throw new UserError(`「${sheet.name}」不能用來分頁。`)
  const names = [...rows, column, ...cells, ...sheet ? [sheet] : []].map((f) => f.name), twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice) throw new UserError(`「${twice}」用了兩次，請換一欄。`)
  return { rows, column, cells, sheet }
}

/** 好幾欄合起來認出是哪一列；內容裡不會有這兩個控制字元。 */
const joined = (keys: string[]) => `concat_ws(chr(1), ${keys.map((k) => `coalesce(${k}, chr(2))`).join(', ')})`
const joinKeys = (keys: (string | null)[]) => keys.map((k) => k ?? '\x02').join('\x01')

/** 照先出現的順序：編號是數字時就是先登記的在前。 */
const firstOf = (cat: Catalog, table: Table) => { const pk = cat.field(table, table.primaryKey!); return pk.kind === 'number' ? `min(r.${quote(pk.name)})` : `min(r.${quote(pk.name)}::text)` }

const isDay = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

/** 名單或選項裡的每一個，照原本的順序；太多時是 null。帶出來的內容（followers）一起讀。 */
async function everyone(db: Db, cat: Catalog, table: Table, f: Field, followers: Field[]): Promise<ChartKey[][] | null> {
  if (f.kind === 'select') return followers.length || f.options!.length > MAX_GAPS ? null : f.options!.map((o) => [{ key: o, label: null }])
  if (f.kind !== 'link' || isBorrowed(f)) return null
  const target = cat.table(f.linkTable!), id = `l.${quote(target.primaryKey!)}`
  const extra = followers.flatMap((x) => [groupKey(cat, table, x), x.kind === 'link' ? linkedName(cat, x, groupId(cat, table, x)) : 'null::text'])
  const { rows } = await db.query<(string | null)[]>({
    text: `select ${[`${id}::text`, labelOf(target, 'l'), ...extra].join(', ')} from ${cat.ref(target)} l cross join lateral (select ${id} as ${quote(f.name)}) r order by 2 nulls last, ${id} limit ${MAX_GAPS + 1}`, rowMode: 'array',
  })
  return rows.length > MAX_GAPS ? null : rows.map((r) => Array.from({ length: r.length / 2 }, (_, i) => ({ key: r[i * 2]!, label: r[i * 2 + 1]! })))
}
/** 連結的編號，照欄位原本的型別。 */
const groupId = (cat: Catalog, table: Table, f: Field) => `nullif(${groupKey(cat, table, f)}, '')::${cat.field(cat.table(f.linkTable!), cat.table(f.linkTable!).primaryKey!).pgType}`

/** picks 是正在看的那一頁。 */
type Asked = WideQuery & { picks?: ChartPick[]; also?: (params: Params) => string[] }
const asked = (q: Asked) => ({ match: q.match, filters: q.filters, within: q.within, picks: q.picks, also: q.also, sorts: [], search: q.search })

/** 出現過的每一種組合，照欄位自己的順序；文字照先出現的排。 */
async function found(db: Db, cat: Catalog, table: Table, q: Asked, fields: Field[], every: Every | undefined, viewer: Viewer): Promise<ChartKey[][]> {
  const { params, from } = selection(cat, table, asked(q), viewer)
  const keys = fields.map((f) => chartKey(cat, table, f, every, params, viewer))
  const orders = fields.map((f, i) => (isDay(f) ? `any_value(${keys[i]})` : groupOrder(cat, table, f, params)))
  const labels = fields.map((f) => (f.kind === 'link' ? linkedName(cat, f, `any_value(${groupId(cat, table, f)})`) : 'null::text'))
  // 前一層相同的放在一起，裡面再照下一層的順序。
  const sorts = fields.flatMap((_, i) => [`k${i} is null`, `o${i} nulls last`, `min(n) over (partition by ${fields.slice(0, i + 1).map((_, j) => `k${j}`).join(', ')})`, `k${i}`])
  const { rows } = await db.query<(string | null)[]>({
    text: `select ${fields.flatMap((_, i) => [`k${i}`, `l${i}`]).join(', ')} from (
      select ${fields.flatMap((_, i) => [`${keys[i]} as k${i}`, `${orders[i]} as o${i}`, `${labels[i]} as l${i}`]).join(', ')}, ${firstOf(cat, table)} as n ${from} group by ${keys.join(', ')}) x order by ${sorts.join(', ')}`,
    values: params.values, rowMode: 'array',
  })
  return rows.map((r) => fields.map((_, i) => ({ key: r[i * 2]!, label: r[i * 2 + 1]! })))
}

/** 名單上的每一個排在前面的順序不變，不在名單上的（例如空白）接在後面。 */
function fill(have: ChartKey[][], all: ChartKey[][] | null) {
  if (!all) return have
  const known = new Set(all.map((k) => k[0]!.key))
  return [...all.map((k) => have.find((h) => h[0]!.key === k[0]!.key) ?? k), ...have.filter((h) => !known.has(h[0]!.key))]
}
/** 中間沒有資料的月份也列出來，才填得到。 */
function fillDays(have: ChartKey[][], every: Every) {
  const days = have.filter((h) => h[0]!.key !== null)
  if (days.length < 2) return have
  const all = everyKey(days[0]![0]!.key!, days.at(-1)![0]!.key!, every)
  return all.length ? [...all.map((key) => [{ key, label: null }]), ...have.filter((h) => h[0]!.key === null)] : have
}

export async function readWide(db: Db, cat: Catalog, table: Table, q: Asked, viewer: Viewer): Promise<WidePage> {
  const { rows, column, cells, sheet } = layoutOf(cat, table, q.wide)
  const { every = 'month', only } = q.wide
  // 正在找其中幾筆時，把名單上其他的也列出來反而找不到。只看某段時間不算。
  const whole = !only && !q.search.trim() && [...q.filters, ...q.within ?? []].every((f) => isDay(column) && f.field === column.name)
  let sheets: ChartKey[] | undefined, now: string | null = null
  if (sheet) {
    const all = await found(db, cat, table, q, [sheet], 'year', viewer)
    sheets = (whole ? fill(all, await everyone(db, cat, table, sheet, [])) : all).map((s) => s[0]!)
    // 日期一年一頁，先看最近的；其他的先看第一頁。
    now = q.sheet !== undefined && sheets.some((s) => s.key === q.sheet) ? q.sheet : (isDay(sheet) ? sheets.findLast((s) => s.key !== null) : sheets[0])?.key ?? null
    if (sheets.length) q = { ...q, picks: [{ field: sheet.name, key: now, ...(isDay(sheet) && { every: 'year' as const }) }] }
  }
  const shown = isDay(column) && q.wide.span ? windowOf(q.at ?? viewer.clock?.today ?? new Date().toISOString().slice(0, 10), q.wide.span, every) : null
  // 這一段沒有排到的人也要列出來，所以列看的是全部的時間。
  const part_: Asked = shown ? { ...q, also: (params) => { const col = chartKey(cat, table, column, every, params, viewer); return [`${col} between ${params.add(shown.from)} and ${params.add(shown.to)}`] } } : q
  let lines = await found(db, cat, table, only ? part_ : q, rows, every, viewer), columns = shown ? everyKey(shown.from, shown.to, every).map((key): ChartKey[] => [{ key, label: null }]) : await found(db, cat, table, q, [column], every, viewer)
  q = part_
  const [first, ...rest] = rows
  if (!only) {
    if (isDay(column) && !shown) columns = fillDays(columns, every)
    if (whole) columns = fill(columns, await everyone(db, cat, table, column, []))
    if (whole && rest.every((f) => f.lookup?.link === first!.name)) lines = isDay(first!) && !rest.length && every !== 'day' ? fillDays(lines, every) : fill(lines, await everyone(db, cat, table, first!, rest))
  }
  // 日期太多時留最近的。
  const left = Math.max(0, columns.length - MAX_COLUMNS)
  if (left) columns = isDay(column) ? columns.slice(left) : columns.slice(0, MAX_COLUMNS)
  const page = lines.slice(q.offset, q.offset + q.limit)
  const place = new Map(columns.map((c, i) => [c[0]!.key, i])), at = new Map(page.map((l, i) => [joinKeys(l.map((k) => k.key)), i]))
  const out = page.map((keys) => ({ keys, cells: columns.map((): WideCell | null => null), sums: {} as Record<string, string | null> }))
  const numbers = cells.filter((f) => f.kind === 'number'), sum = numbers.map((_, i) => `, sum(v${i})::text`).join(''), value = numbers.map((f, i) => `, ${textOf(cat, table, f)} as v${i}`).join('')
  const named = (sums: (string | null)[]) => Object.fromEntries(numbers.map((f, n) => [f.name, sums[n] ?? null]))
  if (page.length) {
    const { params, from } = selection(cat, table, asked(q), viewer)
    const key = joined(rows.map((f) => chartKey(cat, table, f, every, params, viewer))), col = chartKey(cat, table, column, every, params, viewer), pk = `r.${quote(table.primaryKey!)}`
    const { rows: got } = await db.query<any[]>({
      text: `select k, c, count(*)::int, (array_agg(id::text order by id))[1:${q.wide.blocks ? BLOCKS : SHOWN}]${sum}, grouping(c) from (
        select ${key} as k, ${col} as c, ${pk} as id${value} ${from} and ${key} = any(${params.add([...at.keys()])}::text[])) x group by grouping sets ((k, c), (k))`,
      values: params.values, rowMode: 'array',
    })
    const all = new Map((await getRows(db, cat, part(cat, table, [...cells, column, ...marked(table, cells)]), got.flatMap((r) => (r.at(-1) ? [] : r[3])))).map((r) => [r.id, r]))
    for (const [line, c, count, ids, ...sums] of got) {
      const i = place.get(c)
      if (sums.pop()) out[at.get(line)!]!.sums = named(sums)
      else if (i !== undefined) out[at.get(line)!]!.cells[i] = { count, rows: ids.flatMap((id: string) => all.get(id) ?? []), sums: named(sums) }
    }
  }
  const sums = columns.map((): Record<string, string | null> => ({}))
  let all: Record<string, string | null> = {}
  if (numbers.length && page.length) {
    const { params, from } = selection(cat, table, asked(q), viewer), col = chartKey(cat, table, column, every, params, viewer)
    const { rows: got } = await db.query<any[]>({ text: `select c${sum}, grouping(c) from (select ${col} as c${value} ${from}) x group by grouping sets ((c), ())`, values: params.values, rowMode: 'array' })
    for (const [c, ...rest] of got) {
      const i = place.get(c)
      if (rest.pop()) all = named(rest)
      else if (i !== undefined) sums[i] = named(rest)
    }
  }
  return { columns: columns.map((c) => c[0]!), left, lines: out, total: lines.length, sums, all, ...(sheets && { sheets, sheet: now }) }
}
const textOf = (cat: Catalog, table: Table, f: Field) => `(${groupKey(cat, table, f)})::numeric`
/** 只讀需要的幾欄。遮住的欄位不能放進格子，不必讀。 */
const part = (cat: Catalog, table: Table, fields: Field[]): Table => ({ ...table, masked: undefined, fields: [...new Set([cat.field(table, table.primaryKey!), ...fields])] })

/** 上色的條件看的那幾欄；格子裡沒有放，也要讀才知道要不要變色。 */
const marked = (table: Table, cells: Field[]) => { const names = new Set(table.marks.filter((m) => m.row || cells.some((f) => f.name === m.field)).flatMap(markFilters).flatMap((c) => [c.field, ...c.than ? [c.than.field] : []])); return table.fields.filter((f) => names.has(f.name)) }

const filled = (v: CellValue | undefined) => v !== null && v !== undefined && v !== '' && v !== false

export interface WideAsk {
  wide: WideConfig; edits: WideEdit[]
  /** 正在看的那一頁。 */
  sheet?: string | null
  /** 畫面篩選成固定的內容，例如「類別是差旅」；新增的那一筆也要是，不然填完就不見了。 */
  fixed?: { field: string; value: string }[]
}
export interface WideNote { skipped: number; taken: number; rejected: number; samples: { field: string; value: string }[] }

/**
 * 把改過的格子換成對長表的修改，放進 change。在寫入的那個交易裡呼叫，才看得到現在的內容。
 * canRemove 是這幾筆能不能刪除，例如還有這個人看不到的資料連著時不行。
 */
export async function planWide(tx: pg.PoolClient, cat: Catalog, table: Table, { wide, edits, sheet: on, fixed = [] }: WideAsk, change: Change, viewer: Viewer, canRemove: (ids: string[]) => Promise<boolean>): Promise<WideNote> {
  const { rows, column, cells, sheet } = layoutOf(cat, table, wide), { every = 'month' } = wide
  const used = new Set([...rows, column, ...cells, ...sheet ? [sheet] : []])
  /** 每一格都一樣的：這一頁，和篩選成固定的內容。 */
  const same: { f: Field; key: string | null }[] = [...(sheet && on !== undefined ? [{ f: sheet, key: on }] : []),
    ...fixed.flatMap(({ field, value }) => { const f = cat.field(table, field); return canBeAxis(f) && !f.readonly && !isBorrowed(f) && !used.has(f) && !isDay(f) ? [{ f, key: value }] : [] })]
  const note: WideNote = { skipped: 0, taken: 0, rejected: 0, samples: [] }
  if (column.kind === 'datetime' && edits.some((e) => !e.seen)) throw new UserError(`「${column.name}」還要填幾點，請用「新增」填。`)
  // 兩個人同時填同一格空白的，後到的要看得到前一個人填的。
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`tabloom:wide:${cat.ref(table)}`])

  const values = new Map<WideEdit, CellValue | undefined>()
  for (const f of cells) {
    const mine = edits.filter((e) => e.field === f.name), typed = mine.filter((e) => e.text !== undefined)
    if (mine.length && f.readonly) throw new UserError(`「${f.name}」由資料庫自動產生，不能修改。`)
    const texts = typed.map((e) => unescapeFormula(e.text!)), got = typed.length ? await convert(tx, cat, f, texts) : []
    mine.filter((e) => e.text === undefined).forEach((e) => values.set(e, e.value === '' ? null : e.value ?? null))
    typed.forEach((e, i) => {
      const v = got[i]
      values.set(e, f.kind === 'checkbox' && v !== undefined ? v === 'true' : v)
      if (v !== undefined) return
      note.rejected++
      if (note.samples.length < 3) note.samples.push({ field: f.name, value: texts[i]!.slice(0, 40) })
    })
  }
  if (edits.some((e) => !cells.some((f) => f.name === e.field) || e.row.length !== rows.length)) throw new UserError('這張寬表的排法剛改過，請重新整理後再試。', 409)

  const suffix = same.map((x) => x.key)
  const extra: WideEdit[] = []
  const spots = new Map<string, { row: (string | null)[]; column: string | null; edits: WideEdit[] }>()
  for (const e of edits) {
    if (values.get(e) === undefined) continue
    if (e.more) { extra.push(e); continue }
    const key = joinKeys([...e.row, e.column, ...suffix]), spot = spots.get(key)
    if (spot) spot.edits.push(e)
    else spots.set(key, { row: e.row, column: e.column, edits: [e] })
  }
  if (!spots.size && !extra.length) return note

  // 不看畫面的篩選：被篩選藏起來的也算，不然會多出一筆重複的。
  const params = new Params(), axes = [...rows, column, ...same.map((x) => x.f)]
  const key = joined(axes.map((f) => chartKey(cat, table, f, f === sheet ? 'year' : every, params, viewer))), pk = `r.${quote(table.primaryKey!)}`
  const { rows: got } = await tx.query<[string, string[]]>({ text: `select ${key}, array_agg(${pk}::text order by ${pk}) from ${cat.ref(table)} r where ${key} = any(${params.add([...spots.keys()])}::text[]) group by 1`, values: params.values, rowMode: 'array' })
  const here = new Map(got)
  // 只有一筆的那幾格，鎖住再讀，之後才知道清空後還剩什麼。
  const single = [...new Set(edits.flatMap((e) => (e.seen ? [e.seen.id] : [])).concat(got.flatMap(([, ids]) => (ids.length === 1 ? ids : []))))]
  const before = new Map((await getRows(tx, cat, { ...table, masked: undefined }, single, table.can.update)).map((r) => [r.id!, r]))

  /** 新增在這一格的那一筆，列與欄要填什麼。 */
  const placed = (keys: (string | null)[]) => Object.fromEntries(axes.flatMap((f, i) => (f.readonly || follows(rows, f) ? [] : [[f.name, keyValue(f, keys[i]!)] as const])))
  const update: NonNullable<Change['update']> = [], insert: NonNullable<Change['insert']> = [], blank: string[] = []
  const axisNames = new Set(axes.map((f) => f.name))
  // 有人看不到的欄位時，不知道那一筆還寫了什麼，所以只清空。
  const removable = table.can.delete && !table.gate?.holds && !table.partial && !table.masked?.length && table.restorable
  for (const [spot, { row, column: at, edits: mine }] of spots) {
    const ids = here.get(spot) ?? [], next: Record<string, CellValue> = {}
    const target = mine.find((e) => e.seen)?.seen?.id ?? (ids.length === 1 ? ids[0]! : null)
    if (target === null) {
      if (ids.length) { note.taken += mine.length; continue }
      for (const e of mine) if (filled(values.get(e))) next[e.field] = values.get(e)!
      if (!Object.keys(next).length) continue
      insert.push({ ...placed([...row, at, ...suffix]), ...next })
      continue
    }
    const now = before.get(target)
    // 那一筆剛被刪掉，或搬到別格了。
    if (!now || !ids.includes(target)) { note.skipped += mine.length; continue }
    for (const e of mine) {
      const v = values.get(e)!, old = now.values[e.field] ?? null
      // 空白的格子剛好有人填了同一筆的這一欄，不蓋掉。
      if (e.seen ? e.seen.id !== target || !alike(old, e.seen.value) : filled(old)) { if (e.seen) note.skipped++; else note.taken++; continue }
      if (!alike(old, v)) next[e.field] = v
    }
    if (!Object.keys(next).length && !mine.every((e) => !filled(values.get(e)))) continue
    const rest = table.fields.filter((f) => !f.primaryKey && !f.readonly && (!isBorrowed(f) || f.cell) && !axisNames.has(f.name))
    if (removable && mine.every((e) => !filled(values.get(e))) && rest.every((f) => !filled(f.name in next ? next[f.name] : now.values[f.name]))) blank.push(target)
    else if (Object.keys(next).length) update.push({ id: target, values: next })
  }
  for (const e of extra) if (filled(values.get(e))) insert.push({ ...placed([...e.row, e.column, ...suffix]), [e.field]: values.get(e)! })
  // 別的資料還連著的，留著那一筆，只清空這一格。
  const tied = await linkedFrom(tx, cat, table, blank), alone = blank.filter((id) => !tied.has(id)), gone = alone.length && await canRemove(alone) ? alone : []
  for (const id of blank) if (!gone.includes(id)) {
    const was = before.get(id)!.values, left = cells.filter((f) => !f.readonly && filled(was[f.name]))
    if (left.length) update.push({ id, values: Object.fromEntries(left.map((f) => [f.name, null])) })
  }
  Object.assign(change, { update, insert, remove: gone })
  return note
}
const alike = (a: CellValue | undefined, b: CellValue | undefined) => (filled(a) || filled(b) ? String(a ?? '') === String(b ?? '') : true)
const keyValue = (f: Field, key: string | null): CellValue => (f.kind === 'checkbox' ? key === 'true' : key)
