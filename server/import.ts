import type pg from 'pg'
import { normalizeCell } from '../shared/csv.ts'
import { splitMulti, type EditableKind, type Field, type ImportResult, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote } from './db.ts'
import { UserError } from './errors.ts'
import { labelOf } from './rows.ts'
import { addField, createTable } from './schema.ts'

export interface ImportRequest {
  /** 每一欄要寫入的欄位名稱，和 rows 的每一列對應。 */
  fields: string[]
  rows: string[][]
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
  if (f.kind === 'link') {
    const target = cat.table(f.linkTable!)
    const label = labelOf(target, 'l')
    const { rows } = await tx.query<{ label: string; id: string }>(
      `select ${label} as label, min(l.${quote(target.primaryKey!)}::text) as id from ${cat.ref(target)} l
        where ${label} = any($1::text[]) group by 1 having count(*) = 1`, [[...new Set(values.filter((v) => v !== null))]])
    const ids = new Map(rows.map((r) => [r.label, r.id]))
    return values.map((v) => (v === null ? null : ids.get(v)))
  }
  if (f.kind === 'person' || f.kind === 'select' && !f.fixedOptions) return values.map((v) => (v === null || f.options!.includes(v) ? v : undefined))
  if (f.kind === 'multi') return values.map((v) => (splitMulti(v).every((o) => f.options!.includes(o)) ? v : undefined))
  const { rows } = await tx.query<{ i: string }>(
    `select i from unnest($1::text[]) with ordinality as u(v, i) where v is not null and not pg_input_is_valid(v, $2)`, [values, f.pgType])
  const bad = new Set(rows.map((r) => Number(r.i) - 1))
  return values.map((v, i) => (bad.has(i) ? undefined : v))
}

export async function importRows(tx: pg.PoolClient, cat: Catalog, table: Table, { fields: names, rows }: ImportRequest): Promise<ImportResult> {
  if (!names.length || !rows.length) throw new UserError('沒有可以匯入的資料。')
  if (new Set(names).size !== names.length) throw new UserError('同一個欄位只能對應一次。')
  if (rows.some((r) => r.length !== names.length)) throw new UserError('每一列的欄數必須相同。')
  const fields = names.map((name) => {
    const f = cat.field(table, name)
    if (f.readonly) throw new UserError(`「${name}」不能修改，請不要匯入這一欄。`)
    return f
  })

  const columns: (string | null)[][] = []
  const result: ImportResult = { table: table.name, rows: rows.length, blanked: 0, samples: [] }
  for (const [c, f] of fields.entries()) {
    const cells = rows.map((r) => r[c]!)
    const values = await convert(tx, cat, f, cells)
    values.forEach((v, i) => {
      if (v !== undefined) return
      result.blanked++
      if (result.samples.length < 5) result.samples.push({ row: i + 1, field: f.name, value: cells[i]!.slice(0, 40) })
    })
    columns.push(values.map((v) => v ?? null))
  }

  // 一句寫入全部，任何一筆不符合限制就全部不寫。
  await tx.query(
    `insert into ${cat.ref(table)} (${fields.map((f) => quote(f.name)).join(', ')})
     select ${fields.map((f, i) => (f.kind === 'multi' ? `string_to_array(u.c${i}, E'\\n')` : `u.c${i}::${f.pgType}`)).join(', ')}
       from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}) with ordinality as u(${fields.map((_, i) => `c${i}`).join(', ')}, n)
      order by u.n`, columns)
  return result
}

/** reload 重新讀取交易裡剛建立的表格。 */
export async function importTable(tx: pg.PoolClient, cat: Catalog, spec: NewTableImport, reload: () => Promise<Catalog>): Promise<ImportResult> {
  if (spec.kinds.length !== spec.fields.length) throw new UserError('每個欄位都要指定類型。')
  const name = await createTable(tx, cat, spec.name, false)
  let current = await reload()
  for (const [i, field] of spec.fields.entries()) {
    const kind = spec.kinds[i]!
    if (kind === 'link') throw new UserError('連結欄位請在匯入後另外建立。')
    // 選項取自檔案裡的值。
    const options = kind === 'select' || kind === 'multi'
      ? [...new Set(spec.rows.flatMap((r) => { const v = normalizeCell(r[i] ?? '', kind); return kind === 'multi' ? splitMulti(v) : v ?? [] }))] : undefined
    await addField(tx, current, current.table(name), { name: field, kind, options })
  }
  current = await reload()
  return importRows(tx, current, current.table(name), { fields: spec.fields.map((f) => f.trim()), rows: spec.rows })
}
