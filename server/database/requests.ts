import type { Access, AccessRequest, MyRequest } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

// 沒有權限的人自己申請。這裡只記下誰要什麼；同意時由 databases.ts 的 share 加入，所以能給什麼和邀請一樣。

/** 還要決定的申請：已經透過群組能看的、停用的人不算。 */
export const WAITING = `select r.* from tabloom.requests r join tabloom.users u on u.id = r.user_id and u.active
  where r.state = 'waiting' and not (r.access = 'view' and exists (select from tabloom.members m where m.database_id = r.database_id and m.user_id = r.user_id))`

/** 一個人同時最多等幾個；再多就不像是真的要用。 */
const MAX = 20

export class Requests {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  /** has 是他現在的權限；undefined 表示還不是成員。知道編號的人都能問，所以不說是哪個資料庫、由誰管理。 */
  async mine(database: string, user: string, has: Access | null | undefined): Promise<MyRequest> {
    const { rows: [r] } = await this.#db.query<{ state: 'waiting' | 'approved' | 'refused' | null; reply: string | null; access: 'view' | 'edit' | null }>(
      `select r.state, r.reply, r.access from tabloom.databases d
         left join lateral (select state, reply, access from tabloom.requests where database_id = d.id and user_id = $2 order by id desc limit 1) r on true where d.id::text = $1`, [database, user])
    if (!r) throw new UserError('找不到這個資料庫，可能已經移除，或連結不完整。', 404)
    const covered = has !== undefined && (r.access === 'view' || has !== 'view')
    if (!covered && (r.state === 'waiting' || r.state === 'refused')) return { state: r.state, reply: r.reply ?? '' }
    return { state: has === undefined ? 'none' : 'member', reply: '' }
  }

  /** 還在等的時候再送一次，就換成新的內容。 */
  async ask(database: string, user: string, access: 'view' | 'edit', note: string, has: Access | null | undefined) {
    if (has === null) throw new UserError('你用的是自己的資料庫帳號，能做什麼由資料庫管理者決定，請直接找他。', 409)
    if (has !== undefined && (access === 'view' || has !== 'view')) throw new UserError('你已經有這個權限了，請重新整理。', 409)
    const { rowCount } = await this.#db.query(`insert into tabloom.requests (database_id, user_id, access, note)
        select id, $2, $3, $4 from tabloom.databases where id::text = $1 and (select count(*) from tabloom.requests where user_id = $2 and state = 'waiting' and database_id::text <> $1) < ${MAX}
        on conflict (database_id, user_id) where state = 'waiting' do update set access = excluded.access, note = excluded.note, at = now()`, [database, user, access, note])
    if (rowCount) return
    if (!(await this.#db.query('select from tabloom.databases where id::text = $1', [database])).rowCount) throw new UserError('找不到這個資料庫，可能已經移除，或連結不完整。', 404)
    throw new UserError(`你還有 ${MAX} 件申請在等，等有人回覆再送。`, 429)
  }

  /** 不需要了，自己收回還在等的那一件。 */
  async withdraw(database: string, user: string) {
    const { rowCount } = await this.#db.query(`delete from tabloom.requests where database_id::text = $1 and user_id = $2 and state = 'waiting'`, [database, user])
    if (!rowCount) throw new UserError('這件申請已經處理過了，請重新整理。', 404)
  }

  async list(database: string): Promise<AccessRequest[]> {
    const { rows } = await this.#db.query<AccessRequest>(
      `select r.id::text, u.email, r.access, r.note, to_json(r.at) #>> '{}' as at, coalesce(s.access, m.access) as has,
              case when m.user_id is null and (e.what = 'lose' or exists (select from tabloom.past_limits p where p.database_id = r.database_id and p.who = r.user_id::text)) then json_build_object(
                'hidden', array(select p.table_name from tabloom.past_limits p where p.database_id = r.database_id and p.who = r.user_id::text and p.config ->> 'hidden' = 'true' order by 1),
                'part', array(select p.table_name from tabloom.past_limits p where p.database_id = r.database_id and p.who = r.user_id::text and p.config ->> 'hidden' is distinct from 'true' order by 1),
                'ended', case when e.what = 'lose' and e.why = 'overdue' then to_json(e.at) #>> '{}' end) end as before
         from (${WAITING}) r join tabloom.users u on u.id = r.user_id
         left join tabloom.members m on m.database_id = r.database_id and m.user_id = r.user_id left join tabloom.shares s on s.id = m.share_id
         left join lateral (select e.what, e.why, e.at from tabloom.access_events e where e.database_id = r.database_id and e.user_id = r.user_id and e.what in ('get', 'lose', 'change') order by e.id desc limit 1) e on true
        where r.database_id = $1 order by r.id`, [database])
    return rows
  }

  /** 還在等的那一件是誰送的。 */
  async waiting(database: string, id: string): Promise<{ id: string; email: string }> {
    const { rows: [r] } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from (${WAITING}) r join tabloom.users u on u.id = r.user_id where r.database_id = $1 and r.id = $2`, [database, id])
    if (!r) throw new UserError('這件申請已經處理過了。', 404)
    return r
  }

  /** 同意的可能比申請的少，一樣算回覆了。 */
  async approve(id: string, by: string) {
    await this.#db.query(`update tabloom.requests set state = 'approved', done_at = now(), by_id = $2 where id = $1 and state = 'waiting'`, [id, by])
  }

  async refuse(database: string, id: string, by: string, reply: string) {
    const { rowCount } = await this.#db.query(`update tabloom.requests set state = 'refused', reply = $4, done_at = now(), by_id = $3 where database_id = $1 and id = $2 and state = 'waiting'`, [database, id, by, reply])
    if (!rowCount) throw new UserError('這件申請已經處理過了。', 404)
  }
}
