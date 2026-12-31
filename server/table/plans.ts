import { about, type NewPlan, type Plan, type PlanAction, type PlanNotice } from '../../shared/table/impact.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from '../db.ts'

// 改或刪欄位之前，先告訴用到的同事（impact.ts 找出是誰）。和自動化的通知列在同一個地方，看過就不再列。

const KEPT_DAYS = 180

interface Saved { id: string; table: string; field: string; action: PlanAction; to: string | null; on: string | null; note: string; by: string | null; at: string; done: boolean; sent: number }
const COLUMNS = `p.id::text, p.table_name as "table", p.field_name as field, p.action, p.to_name as "to", p.on_day::text as "on", p.note, u.email as by, to_json(p.at) #>> '{}' as at, p.done, p.sent
  from tabloom.plans p left join tabloom.users u on u.id = p.user_id`
const said = ({ action, to, on, note, by, at }: Saved) => ({ action, by, at, ...(to !== null && { to }), ...(on !== null && { on }), ...(note && { note }) })

export class Plans {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async purge() { await this.#db.query('delete from tabloom.plans where at < now() - make_interval(days => $1)', [KEPT_DAYS]) }

  /** 再送一次時，換掉原本那一則。 */
  async send(database: string, user: string, table: string, field: string, { action, to, on, note = '' }: NewPlan, people: string[]) {
    await this.#db.query(
      `insert into tabloom.plans (database_id, table_name, field_name, action, to_name, on_day, note, user_id, people, sent) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (database_id, table_name, field_name) where not done do update
         set action = excluded.action, to_name = excluded.to_name, on_day = excluded.on_day, note = excluded.note, user_id = excluded.user_id, people = excluded.people, sent = excluded.sent, at = now()`,
      [database, table, field, action, action === 'rename' ? to!.trim() : null, on ?? null, note.trim(), user, people, people.length])
  }

  async of(database: string, table: string, field: string): Promise<Plan | null> {
    const { rows: [p] } = await this.#db.query<Saved>(`select ${COLUMNS} where p.database_id = $1 and p.table_name = $2 and p.field_name = $3 and not p.done`, [database, table, field])
    return p ? { ...said(p), people: about(p.sent) } : null
  }

  async withdraw(database: string, table: string, field: string) {
    await this.#db.query('delete from tabloom.plans where database_id = $1 and table_name = $2 and field_name = $3 and not done', [database, table, field])
  }

  /** 給我的。送出之後才被藏起來的表格或欄位，不能從這裡看到名稱。 */
  async list(cat: Catalog, database: string, user: string): Promise<PlanNotice[]> {
    const { rows } = await this.#db.query<Saved>(`select ${COLUMNS} where p.database_id = $1 and $2::bigint = any(p.people) order by p.at desc, p.id desc`, [database, user])
    return rows.flatMap((p) => {
      const table = cat.tables.find((t) => t.name === p.table)
      // 已經刪除的欄位不在了；這時分不出是刪除還是藏起來，所以有欄位看不到的人就不列。
      const name = !p.done ? p.field : p.action === 'rename' ? p.to : null
      const sees = !!table && (name === null ? !table.partial : [...table.fields, ...table.masked ?? []].some((f) => f.name === name))
      return sees ? [{ id: p.id, table: p.table, field: p.field, done: p.done, ...said(p) }] : []
    })
  }

  async seen(database: string, user: string, ids: string[]) {
    await this.#db.query('update tabloom.plans set people = array_remove(people, $2::bigint) where database_id = $1 and id = any($3)', [database, user, ids])
  }
}

/** 欄位改名或刪除之後：說好要做的就是做完了，不然跟著新的名稱。刪除之後，還沒看到的人更需要知道。 */
export async function followPlans(db: Db, database: string, table: string, from: string, to: string | null) {
  const at = [database, table, from]
  if (to === null) await db.query(`update tabloom.plans set action = 'delete', to_name = null, done = true where database_id = $1 and table_name = $2 and field_name = $3 and not done`, at)
  else {
    // 新的名稱以前在 tabloom 之外被刪除過的話，留下的那一則不算。
    await db.query('delete from tabloom.plans where database_id = $1 and table_name = $2 and field_name = $3 and not done', [database, table, to])
    await db.query(`update tabloom.plans set field_name = case when action = 'rename' then field_name else $4 end, to_name = case when action = 'rename' then $4 end, done = action = 'rename'
    where database_id = $1 and table_name = $2 and field_name = $3 and not done`, [...at, to])
  }
}

/** 說好要換類型的，換好了。 */
export const planKept = (db: Db, database: string, table: string, field: string) =>
  db.query(`update tabloom.plans set done = true where database_id = $1 and table_name = $2 and field_name = $3 and action = 'kind' and not done`, [database, table, field])
