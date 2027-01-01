import type pg from 'pg'
import type { MyOrder, Order, OrderInput, Secrecy } from '../../shared/database/registry.ts'
import { transaction } from '../db.ts'
import { UserError } from '../errors.ts'

// 依業務或部門申請一個新的資料庫。這裡只記下誰要什麼；由誰建立在 provision.ts，加入 tabloom 在 databases.ts。

/** 一個人同時最多等幾個。 */
const MAX = 5
const GONE = '這件申請已經處理過了，或正在處理。請重新整理。'

export class Orders {
  readonly #db: pg.Pool
  constructor(db: pg.Pool) { this.#db = db }

  /** 自己還在等的，與沒有核准的；核准的已經在他的資料庫清單裡。 */
  async mine(user: string): Promise<MyOrder[]> {
    return (await this.#db.query<MyOrder>(`select id::text, dept, name, purpose, secrecy, state, reply from tabloom.orders where user_id = $1 and state <> 'approved' order by tabloom.orders.id`, [user])).rows
  }

  /** 名稱一樣、還在等的，換成新的內容。 */
  async ask(user: string, { dept, name, purpose, secrecy }: OrderInput) {
    const team = dept.trim(), label = name.trim(), why = purpose.trim()
    if (!team) throw new UserError('請寫下是哪個部門。')
    if (!label) throw new UserError('請寫下是哪個業務。')
    if (!why) throw new UserError('請寫下要用來做什麼，管理員才能決定。')
    await transaction(this.#db, async (tx) => {
      // 同時送出好幾件時也照順序數。
      await tx.query('select from tabloom.users where id = $1 for update', [user])
      const { rowCount } = await tx.query(`update tabloom.orders set dept = $5, purpose = $3, secrecy = $4, at = now() where user_id = $1 and state = 'waiting' and lower(name) = lower($2)`, [user, label, why, secrecy, team])
      if (rowCount) return
      const { rows: [r] } = await tx.query<{ n: number }>(`select count(*)::int as n from tabloom.orders where user_id = $1 and state = 'waiting'`, [user])
      if (r!.n >= MAX) throw new UserError(`你還有 ${MAX} 件申請在等，等有人回覆再送。`, 429)
      await tx.query('insert into tabloom.orders (user_id, name, purpose, secrecy, dept) values ($1, $2, $3, $4, $5)', [user, label, why, secrecy, team])
    })
  }

  /** 收回還在等的，或把沒有核准的收起來。 */
  async drop(user: string, id: string) {
    const { rowCount } = await this.#db.query(`delete from tabloom.orders where id = $1 and user_id = $2 and state <> 'approved'`, [id, user])
    if (!rowCount) throw new UserError('這件申請已經處理過了，請重新整理。', 409)
  }

  /** 還在等的。alike 是名稱相近的資料庫，owns 是他已經負責的，避免同一個業務開兩個。 */
  async list(): Promise<Order[]> {
    return (await this.#db.query<Order>(
      `select o.id::text, o.dept, o.name, o.purpose, o.secrecy, to_json(o.at) #>> '{}' as at, u.email,
              array(select d.name from tabloom.databases d where d.owner_id = o.user_id order by 1) as owns,
              (select coalesce(json_agg(json_build_object('name', d.name, 'manager', m.email) order by d.name), '[]') from tabloom.databases d join tabloom.users m on m.id = d.owner_id
                where d.owner_id <> o.user_id and (strpos(lower(d.name), lower(o.name)) > 0 or strpos(lower(o.name), lower(d.name)) > 0)) as alike
         from tabloom.orders o join tabloom.users u on u.id = o.user_id and u.active where o.state = 'waiting' order by o.id`)).rows
  }

  /** 處理時鎖住這一件，兩位管理員同時按也只會建立一個；中途停掉的話，鎖會自己放開，還是等待中。 */
  async approve(id: string, by: string, make: (order: { id: string; name: string; user: string; email: string; secrecy: Secrecy | null }) => Promise<{ id: string }>) {
    await transaction(this.#db, async (tx) => {
      const { rows: [o] } = await tx.query<{ id: string; name: string; user: string; email: string; secrecy: Secrecy | null }>(
        `select o.id::text, o.name, o.user_id::text as user, u.email, o.secrecy from tabloom.orders o join tabloom.users u on u.id = o.user_id and u.active
          where o.id = $1 and o.state = 'waiting' for update of o skip locked`, [id])
      if (!o) throw new UserError(GONE, 409)
      // 建立資料庫可能超過平常交易的時限。
      await tx.query(`set local idle_in_transaction_session_timeout = '10min'`)
      const { id: made } = await make(o)
      await tx.query(`update tabloom.databases d set dept = o.dept, purpose = o.purpose, secrecy = o.secrecy from tabloom.orders o where d.id = $1 and o.id = $2`, [made, id])
      await tx.query(`update tabloom.orders set state = 'approved', done_at = now(), by_id = $2, database_id = $3 where id = $1`, [id, by, made])
    })
  }

  async refuse(id: string, by: string, reply: string) {
    const { rowCount } = await this.#db.query(
      `update tabloom.orders set state = 'refused', reply = $3, done_at = now(), by_id = $2
        where id = (select o.id from tabloom.orders o where o.id = $1 and o.state = 'waiting' for update skip locked)`, [id, by, reply])
    if (!rowCount) throw new UserError(GONE, 409)
  }
}
