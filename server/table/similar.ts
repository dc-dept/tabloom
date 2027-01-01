import { similarTables, tablesAbout, type Unseen } from '../../shared/table/similar.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from '../db.ts'

/** 他看不到、但可以說有這張的表；草稿、範例、練習與寬表的明細不說。 */
export function unheard(whole: Catalog, mine: Catalog) {
  const known = new Set(mine.tables.map((t) => t.name))
  return whole.tables.filter((t) => !known.has(t.name) && !t.draft && !t.sampled && !t.practice && !whole.cellsIn(t.name).length)
}

/** 使用者決定（2026-12-31）：沒有權限的人也該知道已經有這張表，才不會再建一份。草稿、範例與寬表的明細仍然不說。
 *  whole 是管理者看到的結構。只比名稱與欄位，不比內容，否則拿一份名單來試就猜得出裡面有誰。 */
export async function unseenTables(pool: Db, db: string, whole: Catalog, mine: Catalog, { name, fields, find }: { name: string; fields: string[]; find?: boolean }): Promise<Unseen[]> {
  const others = unheard(whole, mine)
  if (!others.length) return []
  const found = find ? tablesAbout(name, others) : similarTables({ name, fields }, others)
  if (!found.length) return []
  const { rows } = await pool.query<{ name: string; email: string }>(
    `select n.name, u.email from unnest($2::text[]) n(name) join tabloom.databases d on d.id = $1
       left join tabloom.managers g on g.database_id = d.id and g.table_name = n.name and exists (select from tabloom.users x where x.id = g.user_id and x.active)
       join tabloom.users u on u.id = coalesce(g.user_id, d.owner_id)`, [db, found.map((f) => f.table)])
  return found.map((f) => ({ table: f.table, fields: f.fields, ask: rows.find((r) => r.name === f.table)!.email }))
}
