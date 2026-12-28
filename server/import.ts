import type pg from 'pg'
import { normalizeCell, splitCell } from '../shared/csv.ts'
import { canMatch, MAX_CHANGES, sortIds, splitMulti, type EditableKind, type Field, type ImportResult, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { updateRows } from './changes.ts'
import { quote } from './db.ts'
import type { Entry } from './history.ts'
import { UserError } from './errors.ts'
import { labelOf, valueExpr } from './rows.ts'
import { addField, createTable } from './schema.ts'

export interface ImportRequest {
  /** 每一欄要寫入的欄位名稱，和 rows 的每一列對應。 */
  fields: string[]
  rows: string[][]
  /** 依這個欄位找出同一筆並更新；沒有的話全部新增。 */
  match?: string
  check?: boolean
}

export interface NewTableImport extends ImportRequest { name: string; kinds: EditableKind[] }

/** 回傳每一格的值；不符合欄位類型的是 undefined。 */
export async function convert(tx: pg.PoolClient, cat: Catalog, f: Field, cells: string[]): Promise<(string | null | undefined)[]> {
  const values = cells.map((c) => normalizeCell(c, f.kind))
  // 畫面上的人員只顯示 @ 前面，所以沒有同名的人時，只寫前面也認得。
  if (f.kind === 'person') {
    const short = (e: string) => e.split('@')[0]!.toLowerCase()
    values.forEach((v, i) => {
      const same = v === null || f.options!.includes(v) ? [] : f.options!.filter((o) => short(o) === v)
      if (same.length === 1) values[i] = same[0]!
    })
  }
  if (f.kind === 'link' || f.via) {
    const target = cat.table(f.linkTable!)
    const label = labelOf(target, 'l')
    const { rows } = await tx.query<{ label: string; id: string }>(
      `select ${label} as label, min(l.${quote(target.primaryKey!)}::text) as id from ${cat.ref(target)} l
        where ${label} = any($1::text[]) group by 1 having count(*) = 1`, [[...new Set(values.flatMap((v) => (v === null ? [] : f.via ? [v, ...splitCell(v)] : [v])))]])
    const ids = new Map(rows.map((r) => [r.label, r.id]))
    return values.map((v) => {
      if (v === null) return null
      // 名稱裡本來就有頓號或逗號時，整格就是一筆。
      if (!f.via || ids.has(v)) return ids.get(v)
      const each = splitCell(v).map((name) => ids.get(name))
      return each.every((id) => id !== undefined) ? sortIds(each).join('\n') : undefined
    })
  }
  if (f.kind === 'person' || f.kind === 'select' && !f.fixedOptions) return values.map((v) => (v === null || f.options!.includes(v) ? v : undefined))
  if (f.kind === 'multi') return values.map((v) => (splitMulti(v).every((o) => f.options!.includes(o)) ? v : undefined))
  const { rows } = await tx.query<{ i: string }>(
    `select i from unnest($1::text[]) with ordinality as u(v, i) where v is not null and not pg_input_is_valid(v, $2)`, [values, f.pgType])
  const bad = new Set(rows.map((r) => Number(r.i) - 1))
  return values.map((v, i) => (bad.has(i) ? undefined : v))
}

export const isText = (f: Field) => ['text', 'longtext', 'select', 'person'].includes(f.kind)
/** 把檔案裡的文字轉成欄位的型別。 */
const cast = (f: Field, sql: string) => (f.kind === 'multi' ? `string_to_array(${sql}, E'\\n')` : `${sql}::${f.pgType}`)
/** 只差大小寫或前後空白，算是同一筆。 */
export const sameKey = (f: Field, column: string, cell: string) =>
  (isText(f) ? `lower(btrim(${column}::text)) = lower(btrim(${cell}))` : `${column} = ${cast(f, cell)}`)

type Cells = (string | null | undefined)[][]

export async function importRows(tx: pg.PoolClient, cat: Catalog, table: Table, { fields: names, rows, match, check }: ImportRequest, log: Entry[] = []): Promise<ImportResult> {
  if (!names.length || !rows.length) throw new UserError('沒有可以匯入的資料。')
  if (new Set(names).size !== names.length) throw new UserError('同一個欄位只能對應一次。')
  if (rows.some((r) => r.length !== names.length)) throw new UserError('每一列的欄數必須相同。')
  const fields = names.map((name) => {
    const f = cat.field(table, name)
    if (f.readonly) throw new UserError(`「${name}」不能修改，請不要匯入這一欄。`)
    return f
  })

  const columns: Cells = []
  const samples: ImportResult['samples'] = []
  for (const [c, f] of fields.entries()) {
    const cells = rows.map((r) => r[c]!)
    const values = await convert(tx, cat, f, cells)
    values.forEach((v, i) => { if (v === undefined && samples.length < 5) samples.push({ row: i + 1, field: f.name, value: cells[i]!.slice(0, 40) }) })
    columns.push(values)
  }
  const result = { table: table.name, rows: rows.length, samples }
  const bad = (at: number[]) => columns.reduce((n, col) => n + at.filter((i) => col[i] === undefined).length, 0)

  if (match === undefined) {
    const all = rows.map((_, i) => i)
    const existing = await findExisting(tx, cat, table, fields, columns)
    // 只是檢查時先提醒可以更新；已經設定不能重複的話，真的新增只會失敗。
    if (check && existing) return { ...result, blanked: bad(all), existing }
    const added = await insertAll(tx, cat, table, fields, columns, all)
    return { ...result, blanked: bad(all), ...(existing && { existing }), undo: added && { remove: added } }
  }

  const { found, ...others } = await findSame(tx, cat, table, fields, columns, names.indexOf(match))
  const fresh = rows.flatMap((_, i) => (found.has(i) ? [] : [i]))
  const changed = [...found].filter(([, m]) => m.changed.some(Boolean))
  if (changed.length > MAX_CHANGES) throw new UserError(`有 ${changed.length.toLocaleString()} 筆要更新，一次最多 ${MAX_CHANGES.toLocaleString()} 筆，請把檔案分成幾份。`)
  const updated = await updateRows(tx, cat, table, changed.map(([i, m]) => ({
    id: m.id,
    values: Object.fromEntries(fields.flatMap((f, c) => {
      const v = columns[c]![i] ?? null
      return m.changed[c] ? [[f.name, f.kind === 'checkbox' ? v === 'true' : v]] : []
    })),
  })), log)
  const added = await insertAll(tx, cat, table, fields, columns, fresh)
  return {
    ...result, blanked: bad(fresh),
    merge: { added: fresh.length, updated: changed.length, same: found.size - changed.length, kept: bad([...found.keys()]), ...others },
    undo: added && { update: updated.undo, remove: added },
  }
}

/** 一句寫入全部，任何一筆不符合限制就全部不寫。回傳新增的編號；太多而不能一次復原時是 null。 */
async function insertAll(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells, at: number[]): Promise<string[] | null> {
  if (!at.length) return []
  // 連到好幾筆的內容要等資料有編號之後才能寫入。
  const linked = fields.flatMap((f, i) => (f.via ? [{ via: f.via, column: columns[i]!, type: cat.field(cat.table(f.linkTable!), cat.table(f.linkTable!).primaryKey!).pgType }] : []))
  if (linked.length) {
    columns = columns.filter((_, i) => !fields[i]!.via)
    fields = fields.filter((f) => !f.via)
    if (!fields.length) throw new UserError('請至少再放進一個其他的欄位。')
  }
  const { rows } = await tx.query<{ id: string }>(
    `insert into ${cat.ref(table)} (${fields.map((f) => quote(f.name)).join(', ')})
     select ${fields.map((f, i) => cast(f, `u.c${i}`)).join(', ')}
       from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}) with ordinality as u(${fields.map((_, i) => `c${i}`).join(', ')}, n)
      order by u.n ${table.primaryKey && (linked.length || at.length <= MAX_CHANGES) ? `returning ${quote(table.primaryKey)}::text as id` : ''}`,
    columns.map((col) => at.map((i) => col[i] ?? null)))
  for (const { via, column, type } of linked) {
    const pairs = at.flatMap((i, n) => splitMulti(column[i] ?? null).map((to) => [rows[n]!.id, to] as const))
    await tx.query(`insert into ${cat.ref(via.table)} (${quote(via.from)}, ${quote(via.to)}) select * from unnest($1::text[]::${cat.field(table, table.primaryKey!).pgType}[], $2::text[]::${type}[])`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
  }
  return rows.length && rows.length <= MAX_CHANGES ? rows.map((r) => r.id) : null
}

/** 依 key 欄位找出檔案的每一列對應到哪一筆，以及哪幾格不一樣。空白或格式不符的格子保留原本的內容，不算不一樣。 */
async function findSame(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells, key: number) {
  const keyField = fields[key]
  if (!table.primaryKey || !keyField || !canMatch(keyField)) throw new UserError('不能依這個欄位找出同一筆資料，請換一個。')
  const seen = new Set<string>()
  for (const v of columns[key]!) {
    const k = v?.trim().toLowerCase()
    if (k && seen.has(k)) throw new UserError(`檔案裡有好幾筆的「${keyField.name}」都是「${k.slice(0, 40)}」，分不出哪一筆才對。請修改檔案，或改用不會重複的欄位。`)
    if (k) seen.add(k)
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
  for (const r of rows) {
    const i = Number(r.n) - 1
    if (found.has(i)) throw new UserError(`表格裡有好幾筆的「${keyField.name}」都是「${columns[key]![i]!.slice(0, 40)}」，分不出要更新哪一筆。請先整理表格，或改用不會重複的欄位。`)
    found.set(i, r)
  }
  const { rows: rest } = await tx.query<{ label: string | null; n: string }>(
    `select left(${labelOf(table, 'r')}, 40) as label, count(*) over () as n from ${cat.ref(table)} r
      where r.${quote(table.primaryKey)}::text <> all($1) order by r.${quote(table.primaryKey)} limit 5`, [rows.map((r) => r.id)])
  return { found, untouched: Number(rest[0]?.n ?? 0), untouchedNames: rest.map((r) => r.label || '未命名') }
}

/** 通常不會重複、可以代表一筆資料的欄位名稱。 */
export const KEY_NAME = /編號|代號|工號|料號|統編|帳號|email|信箱/i

/** 半數以上已經在表格裡時，多半是同一份檔案的新版本。 */
async function findExisting(tx: pg.PoolClient, cat: Catalog, table: Table, fields: Field[], columns: Cells) {
  const usable = fields.filter(canMatch)
  const unique = table.rules.flatMap((r) => (r.kind === 'unique' && r.fields.length === 1 ? r.fields : []))
  const f = usable.find((x) => unique.includes(x.name)) ?? usable.find((x) => KEY_NAME.test(x.name)) ?? usable.find((x) => x.name === table.labelField)
  if (!f || !table.primaryKey || !table.can.update) return null
  const cells = columns[fields.indexOf(f)]!.map((v) => v ?? '')
  const { rows: [r] } = await tx.query<{ n: string }>(
    `select count(*) as n from unnest($1::text[]) as u(k) where k <> '' and exists (select from ${cat.ref(table)} r where ${sameKey(f, `r.${quote(f.name)}`, 'u.k')})`, [cells])
  const count = Number(r!.n)
  return count * 2 >= cells.length ? { field: f.name, count } : null
}

/** reload 重新讀取交易裡剛建立的表格。 */
export async function importTable(tx: pg.PoolClient, cat: Catalog, spec: NewTableImport, reload: () => Promise<Catalog>): Promise<ImportResult> {
  if (spec.kinds.length !== spec.fields.length) throw new UserError('每個欄位都要指定類型。')
  const name = await createTable(tx, cat, spec.name, false)
  let current = await reload()
  for (const [i, field] of spec.fields.entries()) {
    const kind = spec.kinds[i]!
    if (kind === 'link' || kind === 'links') throw new UserError('連結欄位請在匯入後另外建立。')
    // 選項取自檔案裡的值。
    const options = kind === 'select' || kind === 'multi'
      ? [...new Set(spec.rows.flatMap((r) => { const v = normalizeCell(r[i] ?? '', kind); return kind === 'multi' ? splitMulti(v) : v ?? [] }))] : undefined
    await addField(tx, current, current.table(name), { name: field, kind, options })
  }
  current = await reload()
  return importRows(tx, current, current.table(name), { fields: spec.fields.map((f) => f.trim()), rows: spec.rows })
}
