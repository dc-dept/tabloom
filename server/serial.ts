import type { CellValue, Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'

/** 接著編的號碼由哪一欄、哪種寫法來編。 */
export interface Numbering { field: string; prefix: string; width: number }

/**
 * 幾個人同時登記時，不能編到同一個號碼：先排隊，再看想用的號碼還有沒有人用，
 * 有就從最後一號接著編。要在寫入的同一個交易裡呼叫，提交後下一個人才輪到。
 */
export async function assignNumbers(tx: Db, cat: Catalog, table: Table, { field: name, prefix, width }: Numbering, list: Record<string, CellValue>[]) {
  const field = cat.field(table, name)
  if (field.kind !== 'text' || field.readonly || !list.length) return
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`tabloom:${cat.ref(table)}.${quote(name)}`])
  const { rows: [used] } = await tx.query<{ taken: boolean; last: string | null }>(
    `select coalesce(bool_or(v = any($1::text[])), false) as taken, max(substr(v, length($2) + 1)::numeric) filter (where substr(v, length($2) + 1) ~ '^[0-9]{1,15}$')::text as last
       from (select btrim(${quote(name)}) as v from ${cat.ref(table)}) x where starts_with(v, $2)`, [list.map((v) => String(v[name] ?? '')), prefix])
  if (!used!.taken) return
  for (const [i, values] of list.entries()) values[name] = prefix + String(Number(used!.last ?? 0) + 1 + i).padStart(width, '0')
}
