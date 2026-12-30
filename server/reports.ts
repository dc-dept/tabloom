import type { Report } from '../shared/types.ts'
import { canKeep } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { read } from './pins.ts'
import type { Owner } from './trash.ts'

// 看得到的人發現哪一筆有錯，寫給維護的人。只存是哪一筆和他寫的話，資料每次用查詢的人的權限現讀。

/** 每個人最多有幾件還沒處理；再多就不像是一筆一筆看到的。 */
const MAX = 50
const GONE = '找不到這一筆，可能已經刪除。'

export class Reports {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async add(target: Db, cat: Catalog, owner: Owner, name: string, row: string, note: string) {
    const table = cat.table(name)
    if (!note) throw new UserError('請寫下哪裡不對。')
    if (!(await read(target, cat, [{ table: table.name, row }])).length) throw new UserError(GONE, 404)
    const { rowCount } = await this.#db.query(`insert into tabloom.reports (database_id, table_name, row_id, user_id, note)
      select $1, $2, $3, $4, $5 where (select count(*) from tabloom.reports where database_id = $1 and user_id = $4 and done_at is null) < ${MAX}`,
    [owner.database, table.name, row, owner.user, note])
    if (!rowCount) throw new UserError(`你說過的還有 ${MAX} 件沒處理，等維護的人改好再說。`, 409)
  }

  /** 維護的人看到還沒處理的；自己說的，兩週內都看得到處理好了沒有。 */
  async list(target: Db, cat: Catalog, owner: Owner): Promise<Report[]> {
    const kept = cat.tables.filter(canKeep).map((t) => t.name)
    const { rows } = await this.#db.query<Omit<Report, 'label' | 'keep'>>(
      `select r.id::text, r.table_name as table, r.row_id as row, r.note, u.email as by, r.at, r.done_at as done, r.user_id = $2 is true as mine
         from tabloom.reports r left join tabloom.users u on u.id = r.user_id
        where r.database_id = $1 and ((r.done_at is null and r.table_name = any($3)) or (r.user_id = $2 and (r.done_at is null or r.done_at > now() - interval '14 days')))
        order by r.id limit 500`, [owner.database, owner.user, kept])
    const seen = new Map((await read(target, cat, rows)).map((s) => [JSON.stringify([s.table, s.row.id]), s.row]))
    return rows.flatMap((r) => {
      const table = cat.tables.find((t) => t.name === r.table), row = seen.get(JSON.stringify([r.table, r.row])), keep = kept.includes(r.table)
      // 收回權限之後，自己以前寫的也不再列出來。
      if (!table || (!row && !keep)) return []
      return [{ ...r, keep, label: row ? (table.labelField && row.values[table.labelField] ? String(row.values[table.labelField]) : `第 ${r.row} 筆`) : null }]
    })
  }

  /** 改好了，或看過覺得不用改。說的人會看到已經處理。回傳是誰說的。 */
  async settle(cat: Catalog, owner: Owner, id: string): Promise<string | null> {
    const { rows: [done] } = await this.#db.query<{ by: string | null }>(`update tabloom.reports set done_at = now() where database_id = $1 and id::text = $2 and done_at is null and table_name = any($3) returning user_id::text as by`,
      [owner.database, id, cat.tables.filter(canKeep).map((t) => t.name)])
    if (!done) throw new UserError('這一件已經處理過了。', 404)
    return done.by
  }
}
