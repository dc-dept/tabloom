import type { ImportRequest, NewTableImport } from '../../shared/import/api.ts'
export type { ImportRequest, NewTableImport }
import { createHash } from 'node:crypto'
import type pg from 'pg'
import { unlike } from '../../shared/row/identity.ts'
import { similarFinder } from '../../shared/import/match.ts'
import { isFilesValue } from '../../shared/row/files.ts'
import { isPictureValue } from '../../shared/row/pictures.ts'
import { KEY_NAME, normalizeCell, splitCell } from '../../shared/import/csv.ts'
import { canAddName, canBeUnique, canMatch, MAX_CHANGES, ruleText, sortIds, splitMulti, type AddedNames, type Field, type ImportResult, type NewNames, type Row, type Table } from '../../shared/types.ts'
import { wholePercent } from '../../shared/row/values.ts'
import type { Catalog } from '../table/catalog.ts'
import { updateRows } from '../row/changes.ts'
import { quote, type Db } from '../db.ts'
import type { Entry } from '../row/history.ts'
import { UserError } from '../errors.ts'
import { filled, keyOf } from '../table/rules.ts'
import { codesOf, getRows, holdAdd, holdsAdd, labelOf, oddValue, saveCells, valueExpr } from '../row/rows.ts'
import { checkCircle } from '../row/circle.ts'
import { addField, createTable } from '../table/schema.ts'

const fold = (s: string) => s.trim().toLowerCase()

/** 連結欄位的每一格提到了誰：找到的是編號，同名的有好幾筆是 null，沒有的是 undefined。 */
async function lookUp(tx: pg.PoolClient, cat: Catalog, f: Field, values: (string | null)[]) {
  const target = cat.table(f.linkTable!)
  const label = labelOf(target, 'l'), key = `lower(btrim(${label}))`
  const names = [...new Set(values.flatMap((v) => (v === null ? [] : f.via ? [v, ...splitCell(v)] : [v])).map(fold))]
  const { rows } = await tx.query<{ k: string; label: string; id: string; n: number }>(
    `select ${key} as k, ${label} as label, min(l.${quote(target.primaryKey!)}::text) as id, count(*)::int as n from ${cat.ref(target)} l
      where ${key} = any($1::text[]) group by 1, 2`, [names])
  const found = new Map<string, typeof rows>()
  for (const r of rows) found.set(r.k, [...found.get(r.k) ?? [], r])
  // 別的系統匯出的常常只有編號，不是名稱；對不到名稱的再用編號找。
  const codes = codesOf(target), rest = codes.length ? names.filter((n) => !found.has(n)) : []
  if (rest.length) {
    const pk = `l.${quote(target.primaryKey!)}::text`
    const { rows: coded } = await tx.query<{ k: string; id: string; n: number }>(
      `select k, min(id) as id, count(distinct id)::int as n from (${codes.map((c) => `select lower(btrim(l.${quote(c)}::text)) as k, ${pk} as id from ${cat.ref(target)} l`).join(' union all ')}) c where k = any($1::text[]) group by 1`, [rest])
    for (const r of coded) found.set(r.k, [{ ...r, label: '' }])
  }
  const find = (name: string) => {
    const all = found.get(fold(name))
    // 只差大小寫的有好幾筆時，寫法完全相同的優先。
    const same = all?.filter((r) => r.label === name)
    const list = same?.length ? same : all
    return list && (list.length === 1 && list[0]!.n === 1 ? list[0]!.id : null)
  }
  // 名稱裡本來就有頓號或逗號時，整格就是一筆。
  return values.map((v) => (v === null ? [] : (!f.via || found.has(fold(v)) ? [v] : splitCell(v)).map((name) => ({ name, id: find(name) }))))
}

const isLink = (f: Field) => f.kind === 'link' || !!f.via

/** 對方那張表還沒有的名稱。fresh 是每一欄裡，把名稱加進去就能用的格子。 */
export async function findNewNames(tx: pg.PoolClient, cat: Catalog, fields: Field[], columns: string[][]) {
  const list: (NewNames & { all: string[] })[] = []
  const fresh: Set<number>[] = fields.map(() => new Set())
  for (const [c, f] of fields.entries()) {
    if (!isLink(f)) continue
    const canAdd = canAddName(cat.table(f.linkTable!))
    const cells = await lookUp(tx, cat, f, columns[c]!.map((v) => normalizeCell(v, f.kind)))
    const names = new Map<string, string>()
    cells.forEach((mentioned, i) => {
      const missing = mentioned.filter((m) => m.id === undefined)
      // 同一格裡有分不出是哪一筆的，加了也還是不能用。
      if (!missing.length || mentioned.some((m) => m.id === null)) return
      if (canAdd) fresh[c]!.add(i)
      for (const m of missing) if (!names.has(fold(m.name))) names.set(fold(m.name), m.name.trim())
    })
    const all = [...names.values()]
    if (all.length) list.push({ field: f.name, table: f.linkTable!, names: all.slice(0, 8), count: all.length, canAdd, all })
  }
  return { list, fresh }
}

/** 把沒有的名稱加進對方那張表，回傳加了哪些。 */
export async function addNewNames(tx: pg.PoolClient, cat: Catalog, fields: Field[], columns: string[][]): Promise<AddedNames[]> {
  const added: AddedNames[] = []
  for (const [c, f] of fields.entries()) {
    // 兩欄連到同一張表時，前一欄加過的這裡就找得到。
    const { list: [found] } = await findNewNames(tx, cat, [f], [columns[c]!])
    if (!found?.canAdd) continue
    const target = cat.table(found.table)
    const { rows } = await tx.query<{ id: string }>(
      `insert into ${cat.ref(target)} (${quote(target.labelField!)}) select v from unnest($1::text[]) with ordinality u(v, n) order by n returning ${quote(target.primaryKey!)}::text as id`, [found.all])
    added.push({ table: target.name, ids: rows.map((r) => r.id) })
  }
  return added
}

/** 回傳每一格的值；不符合欄位類型的是 undefined。 */
export async function convert(tx: pg.PoolClient, cat: Catalog, f: Field, cells: string[]): Promise<(string | null | undefined)[]> {
  const values = cells.map((c) => (f.kind === 'number' && wholePercent(f, c)) || normalizeCell(c, f.kind))
  // 畫面上的人員只顯示 @ 前面，所以沒有同名的人時，只寫前面也認得。
  if (f.kind === 'person') {
    const short = (e: string) => e.split('@')[0]!.toLowerCase()
    values.forEach((v, i) => {
      const same = v === null || f.options!.includes(v) ? [] : f.options!.filter((o) => short(o) === v)
      if (same.length === 1) values[i] = same[0]!
    })
  }
  if (isLink(f)) {
    return (await lookUp(tx, cat, f, values)).map((mentioned, i) =>
      (values[i] === null ? null : mentioned.every((m) => m.id) ? sortIds([...new Set(mentioned.map((m) => m.id!))]).join('\n') : undefined))
  }
  if (f.kind === 'person' || f.kind === 'select' && !f.fixedOptions) return values.map((v) => (v === null || f.options!.includes(v) ? v : undefined))
  if (f.kind === 'file') return values.map((v) => (v === null || isFilesValue(v) ? v : undefined))
  if (f.kind === 'image') return values.map((v) => (v === null || isPictureValue(v) ? v : undefined))
  if (f.kind === 'multi') return values.map((v) => (splitMulti(v).every((o) => f.options!.includes(o)) ? v : undefined))
  const { rows } = await tx.query<{ i: string }>(
    `select i from unnest($1::text[]) with ordinality as u(v, i) where v is not null and not pg_input_is_valid(v, $2)`, [values, f.pgType])
  const bad = new Set(rows.map((r) => Number(r.i) - 1))
  values.forEach((v, i) => { if (v !== null && oddValue(f, v)) bad.add(i) })
  return values.map((v, i) => (bad.has(i) ? undefined : v))
}

/** A、B、C 或 1樓、2樓這種本來就有順序的選項，照順序排，不照檔案裡先出現的。 */
const inOrder = (options: string[]) => (options.every((o) => /^[A-Z]級?$/.test(o)) || options.every((o) => /^\d{1,3}\D{0,4}$/.test(o)) ? options.toSorted((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true })) : options)

export const isText = (f: Field) => ['text', 'longtext', 'select', 'person'].includes(f.kind)
/** 把檔案裡的文字轉成欄位的型別。 */
export const cast = (f: Field, sql: string) => (f.kind === 'multi' ? `string_to_array(${sql}, E'\\n')` : `${sql}::${f.pgType}`)
/** 只差大小寫或前後空白，算是同一筆。 */
export const sameKey = (f: Field, column: string, cell: string) =>
  (isText(f) ? `lower(btrim(${column}::text)) = lower(btrim(${cell}))` : `${column} = ${cast(f, cell)}`)

/** 更新前最多逐筆列出幾筆。 */
const MAX_SHOWN = 300

type Cells = (string | null | undefined)[][]

export async function importRows(tx: pg.PoolClient, cat: Catalog, table: Table, { fields: names, rows: all, match, check, addNames, skip = [], seen }: ImportRequest, log: Entry[] = [], /** 新增的編號會加在這裡。 */ fresh: string[] = []): Promise<ImportResult> {
  const without = new Set(skip)
  // 整列都一樣的貼了兩次，留一筆就好；內容不同的才要人決定。
  const repeated: number[] = []
  const by = match === undefined ? -1 : names.indexOf(match)
  if (by >= 0) {
    const met = new Set<string>()
    for (const [i, r] of all.entries()) {
      if (without.has(i) || !r[by]?.trim()) continue
      const whole = JSON.stringify(r.map((v) => v.trim()))
      if (met.has(whole)) { repeated.push(i); without.add(i) } else met.add(whole)
    }
  }
  const rows = without.size ? all.filter((_, i) => !without.has(i)) : all
  /** 檔案裡的第幾筆，從 1 開始；跳過的也算。 */
  const place = without.size ? all.flatMap((_, i) => (without.has(i) ? [] : [i + 1])) : undefined
  const origin = (at: number) => (place ? place[at]! - 1 : at)
  const told = <T extends { at: number }>(x: T) => ({ ...x, at: origin(x.at) })
  const add = async (at: number[]) => {
    // 看不到必填的欄位時也不能新增；先擋下，才不會由資料庫說出那個欄位的名稱。
    if (at.length && !table.can.insert) throw new UserError(`你不能在「${table.name}」新增資料。`, 403)
    await checkUnique(tx, cat, table, fields, columns, raw, at, true, place)
    if (holdsAdd(table)) {
      if (at.length > MAX_CHANGES) throw new UserError(`在「${table.name}」新增要先經過同意，一次最多送出 ${MAX_CHANGES.toLocaleString()} 筆，請把檔案分成幾份。`)
      for (const i of at) await holdAdd(tx, cat, table, Object.fromEntries(fields.map((f, c) => { const v = columns[c]![i] ?? null; return [f.name, f.kind === 'checkbox' ? v === 'true' : v] })))
      return []
    }
    const ids = await insertAll(tx, cat, table, fields, columns, at)
    for (const id of ids ?? []) fresh.push(id)
    return ids && ids.length <= MAX_CHANGES ? ids : null
  }
  if (!names.length || !rows.length) throw new UserError('沒有可以匯入的資料。')
  if (new Set(names).size !== names.length) throw new UserError('同一個欄位只能對應一次。')
  if (rows.some((r) => r.length !== names.length)) throw new UserError('每一列的欄數必須相同。')
  const fields = names.map((name) => {
    const f = cat.field(table, name)
    if (f.readonly) throw new UserError(`「${name}」不能修改，請不要匯入這一欄。`)
    return f
  })

  const raw = fields.map((_, c) => rows.map((r) => r[c]!))
  const newNames = (await findNewNames(tx, cat, fields, raw)).list.map(({ all: _, ...n }) => n)
  const linked = addNames ? await addNewNames(tx, cat, fields, raw) : []
  const columns: Cells = []
  const samples: ImportResult['samples'] = []
  for (const [c, f] of fields.entries()) {
    const cells = rows.map((r) => r[c]!)
    const values = await convert(tx, cat, f, cells)
    values.forEach((v, i) => { if (v === undefined && samples.length < 5) samples.push({ row: origin(i) + 1, field: f.name, value: cells[i]!.slice(0, 40) }) })
    columns.push(values)
  }
  const result = { table: table.name, rows: rows.length, samples, ...(newNames.length && { newNames }), ...(linked.length && { linked }) }
  const bad = (at: number[]) => columns.reduce((n, col) => n + at.filter((i) => col[i] === undefined).length, 0)

  if (match === undefined) {
    const all = rows.map((_, i) => i)
    await checkUnique(tx, cat, table, fields, columns, raw, all, false, place)
    const existing = await findExisting(tx, cat, table, fields, columns)
    // 只是檢查時先提醒可以更新；已經設定不能重複的話，真的新增只會失敗。
    if (check && existing) return { ...result, blanked: bad(all), existing }
    const added = await add(all)
    return { ...result, blanked: bad(all), ...(existing && { existing }), undo: added && { remove: added } }
  }

  const { found, ...others } = await findSame(tx, cat, table, fields, columns, names.indexOf(match), place)
  await checkUnique(tx, cat, table, fields, columns, raw, rows.map((_, i) => i), false, place)
  const unknown = rows.flatMap((_, i) => (found.has(i) ? [] : [i]))
  const changed = [...found].filter(([, m]) => m.changed.some(Boolean))
  if (changed.length > MAX_CHANGES) throw new UserError(`有 ${changed.length.toLocaleString()} 筆要更新，一次最多 ${MAX_CHANGES.toLocaleString()} 筆，請把檔案分成幾份。`)
  // 先讀原本的內容，讓人在更新前看到哪裡不一樣。
  const before = new Map(((check || seen) && changed.length ? await getRows(tx, cat, table, changed.map(([, m]) => m.id)) : []).map((r) => [r.id, r]))
  const looks = Object.fromEntries((check || seen ? changed : []).map(([at, m]) => [origin(at), looksLike(before.get(m.id), names.filter((_, c) => m.changed[c]))]))
  if (seen && !check) {
    const moved = [...changed.map(([at]) => origin(at)).filter((at) => seen[at] !== looks[at]), ...unknown.map(origin).filter((at) => at in seen)]
    if (moved.length) return { ...result, blanked: 0, moved: moved.sort((a, b) => a - b) }
  }
  const doubts = changed.flatMap(([at, m]) => {
    const row = before.get(m.id)
    const apart = row ? unlike(fields, [match], table.labelField, (f) => row.values[f], (c) => columns[c]![at]) : []
    return apart.length ? [{ at, fields: apart }] : []
  })
  const doubted = new Set(doubts.map((d) => d.at))
  const shown = check ? changed.toSorted(([a], [b]) => Number(doubted.has(b)) - Number(doubted.has(a))).slice(0, MAX_SHOWN) : []
  const changes = shown.flatMap(([at, m]) => (before.has(m.id) ? { at, row: before.get(m.id)!, fields: names.filter((_, c) => m.changed[c]) } : []))
  const touched = names.flatMap((field, c) => { const count = changed.filter(([, m]) => m.changed[c]).length; return count ? { field, count } : [] })
  const updated = await updateRows(tx, cat, table, changed.map(([i, m]) => ({
    id: m.id,
    values: Object.fromEntries(fields.flatMap((f, c) => {
      const v = columns[c]![i] ?? null
      return m.changed[c] ? [[f.name, f.kind === 'checkbox' ? v === 'true' : v]] : []
    })),
  })), log)
  const alike = check ? await findAlike(tx, cat, table, fields[names.indexOf(match)]!, unknown.map((at) => ({ at, text: columns[names.indexOf(match)]![at] ?? '' })), columns[names.indexOf(match)]!) : []
  const label = names.indexOf(table.labelField ?? '')
  if (check && label >= 0 && names[label] !== match) {
    const known = new Set(alike.map((a) => a.at))
    alike.push(...await findNamed(tx, cat, table, unknown.filter((at) => !known.has(at)).map((at) => ({ at, text: columns[label]![at] ?? '' })), [...found.values()].map((m) => m.id), 1))
  }
  const added = await add(unknown)
  return {
    ...result, blanked: bad(unknown),
    merge: { added: unknown.length, updated: changed.length, same: found.size - changed.length, kept: bad([...found.keys()]), ...others, touched, ...(repeated.length && { repeated: repeated.length }), ...(check && {
      changes: changes.map(told), fresh: [...new Set([...alike.map((a) => a.at), ...unknown])].slice(0, MAX_SHOWN).map(origin), ...(doubts.length && { doubts: doubts.map(told) }), ...(alike.length && { alike: alike.map(told) }), seen: looks }) },
    undo: added && { update: updated.undo, remove: added },
  }
}

/** 這幾格現在的內容，只用來比對有沒有變過。 */
const looksLike = (row: Row | undefined, names: string[]) => createHash('sha256').update(JSON.stringify(names.map((n) => [n, row?.values[n] ?? null]))).digest('base64url').slice(0, 12)

/** 找很像的名稱要讀出整欄，太大的表就不找。 */
export const SIMILAR_LIMIT = 20_000

/** 這一欄幾乎每筆都不同；訂單裡的客戶就不是。 */
export async function isDistinct(tx: Db, cat: Catalog, table: Table, f: Field, least = 0.9) {
  const { rows: [t] } = await tx.query<{ n: number; d: number }>(
    `select count(v)::int as n, count(distinct v)::int as d from (select nullif(lower(btrim(${quote(f.name)}::text)), '') as v from ${cat.ref(table)} limit ${SIMILAR_LIMIT}) x`)
  return t!.n > 0 && t!.d >= t!.n * least
}

/** 編號對不到，但表裡有同名的：多半是換了編號的同一筆，或同名的另一筆。 */
export async function findNamed(tx: Db, cat: Catalog, table: Table, given: { at: number; text: string }[], taken: string[], most: number, /** 名單的代表欄位是證號時，貼上的只有姓名。 */ by = table.labelField, least = 0.9): Promise<{ at: number; ids: string[]; name: string }[]> {
  const f = table.fields.find((x) => x.name === by)
  if (f?.kind !== 'text' || !table.primaryKey || !given.length || !await isDistinct(tx, cat, table, f, least)) return []
  const { rows } = await tx.query<{ at: number; ids: string[]; name: string }>(
    `select u.at, (array_agg(r.${quote(table.primaryKey)}::text order by r.${quote(table.primaryKey)}))[1:${most}] as ids, min(r.${quote(f.name)}) as name
       from unnest($1::int[], $2::text[]) as u(at, k) join ${cat.ref(table)} r on btrim(u.k) <> '' and ${sameKey(f, `r.${quote(f.name)}`, 'u.k')}
      where r.${quote(table.primaryKey)}::text <> all($3) group by u.at order by u.at`,
    [given.map((g) => g.at), given.map((g) => g.text), taken])
  return rows
}

/** 要新增的裡面，寫法和表裡的只差一點的：A-001 和 A001、多一個「公司」。 */
async function findAlike(tx: pg.PoolClient, cat: Catalog, table: Table, f: Field, given: { at: number; text: string }[], all: Cells[number]) {
  if (f.kind !== 'text' || !given.length) return []
  const { rows } = await tx.query<{ text: string }>(`select ${quote(f.name)} as text from ${cat.ref(table)} where ${quote(f.name)} <> '' limit ${SIMILAR_LIMIT + 1}`)
  if (rows.length > SIMILAR_LIMIT) return []
  // 檔案裡自己有寫的那幾筆，已經各自對到了。
  const own = new Set(all.flatMap((v) => (v ? [v.trim().toLowerCase()] : [])))
  const similar = similarFinder(rows.filter(({ text }) => !own.has(text.trim().toLowerCase())).map(({ text }) => ({ text, item: text })))
  return given.flatMap(({ at, text }) => similar(text).slice(0, 1).map((name) => ({ at, name })))
}

/** 一句寫入全部，任何一筆不符合限制就全部不寫。回傳新增的編號；沒有主鍵時是 null。 */
async function insertAll(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells, at: number[]): Promise<string[] | null> {
  if (!at.length) return []
  // 連到好幾筆的內容要等資料有編號之後才能寫入。
  const linked = fields.flatMap((f, i) => (f.via ? [{ via: f.via, column: columns[i]!, type: cat.field(cat.table(f.linkTable!), cat.table(f.linkTable!).primaryKey!).pgType }] : []))
  const cells = fields.flatMap((f, i) => (f.cell ? [{ name: f.name, column: columns[i]!, checkbox: f.kind === 'checkbox' }] : []))
  if (linked.length || cells.length) {
    columns = columns.filter((_, i) => !fields[i]!.via && !fields[i]!.cell)
    fields = fields.filter((f) => !f.via && !f.cell)
    if (!fields.length) throw new UserError('請至少再放進一個其他的欄位。')
  }
  const { rows } = await tx.query<{ id: string }>(
    `insert into ${cat.ref(table)} (${fields.map((f) => quote(f.name)).join(', ')})
     select ${fields.map((f, i) => cast(f, `u.c${i}`)).join(', ')}
       from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}) with ordinality as u(${fields.map((_, i) => `c${i}`).join(', ')}, n)
      order by u.n ${table.primaryKey ? `returning ${quote(table.primaryKey)}::text as id` : ''}`,
    columns.map((col) => at.map((i) => col[i] ?? null)))
  for (const { via, column, type } of linked) {
    const pairs = at.flatMap((i, n) => splitMulti(column[i] ?? null).map((to) => [rows[n]!.id, to] as const))
    await tx.query(`insert into ${cat.ref(via.table)} (${quote(via.from)}, ${quote(via.to)}) select * from unnest($1::text[]::${cat.field(table, table.primaryKey!).pgType}[], $2::text[]::${type}[])`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
  }
  if (cells.length) await saveCells(tx, cat, table, at.map((i, n) => ({ id: rows[n]!.id, values: Object.fromEntries(cells.map((c) => [c.name, c.checkbox ? c.column[i] === 'true' : c.column[i] ?? null])) })))
  if (table.primaryKey) await checkCircle(tx, cat, table, rows.map((r) => r.id), fields.map((f) => f.name))
  return table.primaryKey ? rows.map((r) => r.id) : null
}

/** 一次說完，不必改一筆、再試一次。真的太多時列出前面的。 */
const MAX_LISTED = 200
const listed = (lines: string[]) => [...lines.slice(0, MAX_LISTED), ...(lines.length > MAX_LISTED ? [`…另外還有 ${(lines.length - MAX_LISTED).toLocaleString()} 個`] : [])].join('\n')
const short = (s: string) => s.trim().slice(0, 40)
const placesOf = (at: number[], place?: number[]) => `第 ${at.slice(0, 20).map((i) => place?.[i] ?? i + 1).join('、')}${at.length > 20 ? '…' : ''} 筆`

/** 不能重複的欄位，先找出全部會重複的。資料庫也會擋，但一次只說得出一筆。 */
async function checkUnique(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells, raw: string[][], at: number[], /** 也和表格裡的比。 */ inTable: boolean, place?: number[]) {
  if (!at.length) return
  for (const rule of table.rules) {
    if (rule.kind !== 'unique') continue
    const cs = rule.fields.map((name) => fields.findIndex((f) => f.name === name))
    if (cs.some((c) => c < 0 || !canBeUnique(fields[c]!))) continue
    // 和規則的索引用同樣的寫法，才查得快，結果也才一樣。
    const key = (f: Field, column: string) => (rule.own ? keyOf(f, column) : column)
    const some = (f: Field, column: string) => (rule.own ? filled(f, column) : `${column} is not null`)
    const [mine, theirs] = [cs.map((_, n) => `u.v${n}`), cs.map((c) => `r.${quote(fields[c]!.name)}`)]
    const each = (join: string, run: (c: number, n: number) => string) => cs.map(run).join(join)
    const { rows } = await tx.query<{ at: string[]; taken: string | null }>(
      `with u as (select ${each(', ', (c, n) => `${cast(fields[c]!, `x.c${n}`)} as v${n}`)}, x.n from unnest(${each(', ', (_, n) => `$${n + 1}::text[]`)}) with ordinality as x(${each(', ', (_, n) => `c${n}`)}, n)),
         g as (select ${each(', ', (c, n) => `${key(fields[c]!, mine[n]!)} as k${n}`)}, array_agg(u.n order by u.n) as at from u where ${each(' and ', (c, n) => some(fields[c]!, mine[n]!))} group by ${each(', ', (_, n) => String(n + 1))})
       select at, taken from (select g.at, ${inTable ? `(select coalesce(left(${labelOf(table, 'r')}, 40), '未命名') from ${cat.ref(table)} r where ${each(' and ', (c, n) => `${key(fields[c]!, theirs[n]!)} = g.k${n} and ${some(fields[c]!, theirs[n]!)}`)} limit 1)` : 'null::text'} as taken from g) x
        where taken is not null or cardinality(at) > 1 order by at[1]`,
      cs.map((c) => at.map((i) => columns[c]![i] ?? null)))
    if (!rows.length) continue
    const line = (r: { at: string[] }) => { const all = r.at.map((n) => at[Number(n) - 1]!); return `「${cs.map((c) => short(raw[c]![all[0]!]!)).join('、')}」：${placesOf(all, place)}` }
    const [taken, twice] = [rows.filter((r) => r.taken), rows.filter((r) => !r.taken)]
    throw new UserError([
      `${ruleText(rule)}，請修改檔案${taken.length ? '，或改成更新原有的資料' : ''}。`,
      ...(twice.length ? [`檔案裡有 ${twice.length.toLocaleString()} 個出現好幾次：`, listed(twice.map(line))] : []),
      ...(taken.length ? [`有 ${taken.length.toLocaleString()} 個已經在表格裡：`, listed(taken.map((r) => `${line(r)}，表格裡是「${r.taken}」`))] : []),
    ].join('\n'), 409)
  }
}

/** 依 key 欄位找出檔案的每一列對應到哪一筆，以及哪幾格不一樣。空白或格式不符的格子保留原本的內容，不算不一樣。 */
async function findSame(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells, key: number, place?: number[]) {
  const keyField = fields[key]
  if (!table.primaryKey || !keyField || !canMatch(keyField)) throw new UserError('不能依這個欄位找出同一筆資料，請換一個。')
  const seen = new Map<string, number[]>()
  columns[key]!.forEach((v, i) => {
    const k = v?.trim().toLowerCase()
    if (k) seen.set(k, [...seen.get(k) ?? [], i])
  })
  const twice = [...seen.values()].filter((at) => at.length > 1)
  if (twice.length) {
    throw new UserError(`檔案裡有 ${twice.length.toLocaleString()} 個「${keyField.name}」各出現好幾次，分不出哪一筆才對。請修改檔案，或改用不會重複的欄位：\n${listed(twice.map((at) => `「${short(columns[key]![at[0]!]!)}」：${placesOf(at, place)}`))}`)
  }
  await tx.query(`lock table ${cat.ref(table)} in share row exclusive mode`)
  const differs = fields.map((f, i) => {
    // 只差大小寫或空白也算同一筆，不必為此更新。
    if (i === key) return 'false'
    const old = valueExpr(cat, table, f), now = cast(f, `u.c${i}`)
    const differ = isText(f) ? `coalesce(${old}::text, '') <> coalesce(u.c${i}, '')` : f.kind === 'checkbox' ? `coalesce(${old}, false) <> coalesce(${now}, false)` : `${old} is distinct from ${now}`
    return `not u.b${i} and ${differ}`
  })
  const n = fields.length
  const { rows } = await tx.query<{ id: string; n: string; changed: boolean[] }>(
    `select r.${quote(table.primaryKey)}::text as id, u.n, array[${differs.join(', ')}] as changed
       from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}, ${fields.map((_, i) => `$${n + i + 1}::boolean[]`).join(', ')})
            with ordinality as u(${fields.map((_, i) => `c${i}`).join(', ')}, ${fields.map((_, i) => `b${i}`).join(', ')}, n)
       join ${cat.ref(table)} r on u.c${key} <> '' and ${sameKey(keyField, `r.${quote(keyField.name)}`, `u.c${key}`)}`,
    [...columns.map((col) => col.map((v) => v ?? null)), ...columns.map((col) => col.map((v) => v === undefined || v === null || v === ''))])
  const found = new Map<number, { id: string; changed: boolean[] }>()
  const several = new Map<number, number>()
  for (const r of rows) {
    const i = Number(r.n) - 1
    if (found.has(i)) several.set(i, (several.get(i) ?? 1) + 1)
    found.set(i, r)
  }
  if (several.size) {
    throw new UserError(`表格裡有 ${several.size.toLocaleString()} 個「${keyField.name}」各有好幾筆，分不出要更新哪一筆。請先整理表格，或改用不會重複的欄位：\n${listed([...several].map(([i, n]) => `「${short(columns[key]![i]!)}」：表格裡有 ${n} 筆`))}`)
  }
  const { rows: rest } = await tx.query<{ label: string | null; n: string }>(
    `select left(${labelOf(table, 'r')}, 40) as label, count(*) over () as n from ${cat.ref(table)} r
      where r.${quote(table.primaryKey)}::text <> all($1) order by r.${quote(table.primaryKey)} limit 5`, [rows.map((r) => r.id)])
  return { found, untouched: Number(rest[0]?.n ?? 0), untouchedNames: rest.map((r) => r.label || '未命名') }
}

/**
 * 已經在表格裡的有幾筆。半數以上時，多半是同一份檔案的新版本。
 * 「分組」「類別」這種一再出現的欄位認不出是哪一筆，往下找別的欄位；都沒有時，只說整筆一樣的有幾筆。
 */
async function findExisting(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells): Promise<ImportResult['existing'] | null> {
  if (!table.primaryKey || !table.can.update) return null
  const unique = table.rules.flatMap((r) => (r.kind === 'unique' && r.fields.length === 1 ? r.fields : []))
  const rank = (f: Field) => (unique.includes(f.name) ? 0 : KEY_NAME.test(f.name) ? 1 : f.name === table.labelField ? 2 : 3)
  const candidates = fields.filter((f) => canMatch(f) && (rank(f) < 3 || f.kind === 'text')).sort((a, b) => rank(a) - rank(b)).slice(0, 6)
  /** 前面有欄位因為一再重複而不能用。 */
  let repeats = false
  for (const f of candidates) {
    if (rank(f) === 3 && !repeats) return null
    const cells = columns[fields.indexOf(f)]!.map((v) => v ?? '')
    const keys = cells.map((v) => v.trim().toLowerCase()).filter(Boolean), kinds = new Set(keys).size
    // 編號偶爾有幾筆重複，還是用它，比對時會列出是哪幾筆。
    const least = [0, 0.5, 0.7, 1][rank(f)]!
    if (kinds < keys.length * least || rank(f) === 3 && keys.length < cells.length) { repeats = true; continue }
    const { rows: [r] } = await tx.query<{ n: string }>(
      `select count(*) as n from unnest($1::text[]) as u(k) where k <> '' and exists (select from ${cat.ref(table)} r where ${sameKey(f, `r.${quote(f.name)}`, 'u.k')})`, [cells])
    const count = Number(r!.n), half = count * 2 >= cells.length
    // 只有幾筆重複時，要這一欄本來就幾乎不重複才算：訂單裡的客戶本來就會一再出現。
    if (!half && (!count || kinds < keys.length)) { if (rank(f) < 3) return null; continue }
    if (rank(f) === 0 || await isDistinct(tx, cat, table, f, half ? Math.min(least, 0.9) : 0.9)) return { field: f.name, count }
    if (!half) return null
    repeats = true
  }
  if (!repeats) return null
  const old = fields.map((f) => `coalesce(${valueExpr(cat, table, f)}::text, '')`)
  const now = fields.map((f, i) => `coalesce(${isText(f) ? `u.c${i}` : `(${cast(f, `u.c${i}`)})::text`}, '')`)
  const { rows: [r] } = await tx.query<{ n: string }>(
    `select count(*) as n from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}) as u(${fields.map((_, i) => `c${i}`).join(', ')})
      where array[${now.join(', ')}] in (select array[${old.join(', ')}] from ${cat.ref(table)} r)`, columns.map((c) => c.map((v) => v ?? null)))
  const count = Number(r!.n)
  return count ? { count } : null
}

/** reload 重新讀取交易裡剛建立的表格。 */
export async function importTable(tx: pg.PoolClient, cat: Catalog, spec: NewTableImport, reload: () => Promise<Catalog>, fresh: string[] = []): Promise<ImportResult> {
  if (spec.kinds.length !== spec.fields.length) throw new UserError('每個欄位都要指定類型。')
  const name = await createTable(tx, cat, spec.name, false)
  let current = await reload()
  for (const [i, field] of spec.fields.entries()) {
    const kind = spec.kinds[i]!
    if (kind === 'link' || kind === 'links') throw new UserError('連結欄位請在匯入後另外建立。')
    // 選項取自檔案裡的值。
    const options = kind === 'select' || kind === 'multi'
      ? inOrder([...new Set(spec.rows.flatMap((r) => { const v = normalizeCell(r[i] ?? '', kind); return kind === 'multi' ? splitMulti(v) : v ?? [] }))]) : undefined
    await addField(tx, current, current.table(name), { name: field, kind, options })
  }
  current = await reload()
  return importRows(tx, current, current.table(name), { fields: spec.fields.map((f) => f.trim()), rows: spec.rows }, [], fresh)
}
