import type pg from 'pg'
import type { PeopleGroups } from '../shared/types.ts'
import { isPgError, UserError } from './errors.ts'
import { transaction } from './db.ts'
import { flagMoved, unflag } from './org.ts'

// 有哪些群組、各有誰，由系統管理員維護。分享給群組的資料庫在 databases.ts；這裡改了成員之後要呼叫它的 sync。

const taken = (e: unknown) => (isPgError(e) && e.code === '23505' ? new UserError(e.constraint === 'groups_claim_key' ? '這個部門已經有群組在用了。' : '已經有同名的群組，請換一個名稱。', 409) : e)

export class Groups {
  readonly #db: pg.Pool
  constructor(db: pg.Pool) { this.#db = db }

  /** 公司帳號帶來哪些部門只有系統管理員看得到。 */
  async list(admin: boolean): Promise<PeopleGroups> {
    const { rows: groups } = await this.#db.query<PeopleGroups['groups'][number]>(
      `select g.id::text, g.name, g.claim, g.leftover_at is not null as leftover, (select count(*)::int from tabloom.group_people p join tabloom.users u on u.id = p.user_id where p.group_id = g.id and u.active) as size,
              (select count(*)::int from tabloom.shares s where s.group_id = g.id) as used,
              case when $1 then array(select d.name from tabloom.shares s join tabloom.databases d on d.id = s.database_id where s.group_id = g.id order by d.name) else '{}' end as databases
         from tabloom.groups g order by g.name`, [admin])
    if (!admin) return { groups, company: [] }
    const { rows: company } = await this.#db.query<PeopleGroups['company'][number]>(
      'select c as value, count(*)::int as size from tabloom.users u, unnest(u.company_groups) c where u.active group by c order by c')
    return { groups, company }
  }

  async create(rawName: string, claim: string | null): Promise<{ id: string }> {
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入群組的名稱，例如「業務部」。')
    try {
      return (await this.#db.query<{ id: string }>('insert into tabloom.groups (name, claim) values ($1, $2) returning id::text', [name, claim])).rows[0]!
    } catch (e) { throw taken(e) }
  }

  async rename(id: string, rawName: string) {
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入群組的名稱，例如「業務部」。')
    // 分享、限制與同意的規則都記編號，改名不影響任何人看得到什麼。
    const { rowCount } = await this.#db.query('update tabloom.groups set name = $2 where id = $1', [id, name]).catch((e) => { throw taken(e) })
    if (!rowCount) throw new UserError('找不到這個群組，可能已經刪除。', 404)
  }

  async remove(id: string) {
    await this.#db.query('delete from tabloom.groups where id = $1', [id]).catch((e) => {
      throw isPgError(e) && e.code === '23503' ? new UserError('剛才又有人分享給這個群組，請再試一次。', 409) : e
    })
  }

  async people(id: string): Promise<{ id: string; email: string }[]> {
    return (await this.#db.query<{ id: string; email: string }>(
      'select u.id::text, u.email from tabloom.group_people p join tabloom.users u on u.id = p.user_id where p.group_id = $1 and u.active order by u.email', [id])).rows
  }

  async manual(id: string) {
    const { rows: [g] } = await this.#db.query<{ claim: string | null }>('select claim from tabloom.groups where id = $1', [id])
    if (!g) throw new UserError('找不到這個群組，可能已經刪除。', 404)
    if (g.claim !== null) throw new UserError('這個群組的成員跟著公司帳號，不能在這裡改。', 409)
  }

  /** 部門調整前的人只會越來越少；加進來的人會看到新的部門還沒決定要給的資料。 */
  async open(id: string) {
    await this.manual(id)
    if ((await this.#db.query('select from tabloom.groups where id = $1 and leftover_at is not null', [id])).rowCount) throw new UserError('這是部門調整前就在用的人，不能再加人。請加到新的部門。', 409)
  }

  async add(id: string, users: string[]) {
    await transaction(this.#db, async (tx) => {
      await tx.query('insert into tabloom.group_members select $1, unnest($2::bigint[]) on conflict do nothing', [id, users])
      await unflag(tx, users)
    })
  }

  async drop(id: string, user: string) {
    await transaction(this.#db, async (tx) => {
      const { rowCount } = await tx.query('delete from tabloom.group_members where group_id = $1 and user_id = $2', [id, user])
      if (rowCount) await flagMoved(tx, [user])
    })
  }
}
