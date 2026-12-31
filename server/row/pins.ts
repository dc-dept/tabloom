import type { Pin, ShelfItem } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { getRows } from './rows.ts'
import { tableOid, type Owner } from './trash.ts'

/** 每個人最多釘選幾筆；更多就不好找了。 */
const MAX = 50

/** 每個人自己釘選的資料。只存是哪一筆，內容每次用本人的權限現讀，所以收回權限之後就看不到。 */
export class Pins {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async list(target: Db, cat: Catalog, owner: Owner): Promise<Pin[]> {
    const { rows } = await this.#db.query<{ oid: string; row: string }>('select table_oid::text as oid, row_id as row from tabloom.pins where database_id = $1 and user_id = $2 order by at', [owner.database, owner.user])
    if (!rows.length) return []
    const names = await tableNames(target, cat)
    return rows.flatMap((r) => (names.has(r.oid) ? { table: names.get(r.oid)!, row: r.row } : []))
  }

  async set(target: Db, cat: Catalog, owner: Owner, { table: name, row }: Pin, on: boolean) {
    const table = cat.table(name), oid = await tableOid(target, cat, table)
    if (!on) {
      await this.#db.query('delete from tabloom.pins where database_id = $1 and user_id = $2 and table_oid = $3 and row_id = $4', [owner.database, owner.user, oid, row])
      return
    }
    if (!(await read(target, cat, [{ table: name, row }])).length) throw new UserError('找不到這一筆，可能已經刪除。', 404)
    const { rowCount } = await this.#db.query(`insert into tabloom.pins (database_id, user_id, table_oid, row_id)
      select $1, $2, $3, $4 where (select count(*) from tabloom.pins where database_id = $1 and user_id = $2) < ${MAX} on conflict (database_id, user_id, table_oid, row_id) do update set at = tabloom.pins.at`, [owner.database, owner.user, oid, row])
    if (!rowCount) throw new UserError(`最多釘選 ${MAX} 筆，請先取消幾筆不常用的。`)
  }
}

/** 他看得到的表格，由編號找到現在的名稱。 */
export async function tableNames(target: Db, cat: Catalog) {
  const { rows } = await target.query<{ oid: string; n: number }>('select r::regclass::oid::text as oid, n::int as n from unnest($1::text[]) with ordinality u(r, n)', [cat.tables.map((t) => cat.ref(t))])
  return new Map(rows.map((t) => [t.oid, cat.tables[t.n - 1]!.name]))
}

/** 讀出這幾筆，順序不變；已經刪除或看不到的就略過。 */
export async function read(target: Db, cat: Catalog, wanted: Pin[]): Promise<ShelfItem[]> {
  const found = new Map<string, ShelfItem>()
  await Promise.all([...new Set(wanted.map((w) => w.table))].map(async (name) => {
    const table = cat.tables.find((t) => t.name === name)
    if (!table?.primaryKey) return
    const type = table.fields.find((f) => f.name === table.primaryKey)!.pgType
    // 編號是瀏覽器記下來的，欄位類型改過之後可能不再合用。
    const { rows: ids } = await target.query<{ id: string }>('select id from unnest($1::text[]) id where pg_input_is_valid(id, $2)', [wanted.filter((w) => w.table === name).map((w) => w.row), type])
    for (const row of ids.length ? await getRows(target, cat, table, ids.map((r) => r.id)) : []) found.set(JSON.stringify([name, row.id]), { table: name, row })
  }))
  return wanted.flatMap((w) => found.get(JSON.stringify([w.table, w.row])) ?? [])
}
