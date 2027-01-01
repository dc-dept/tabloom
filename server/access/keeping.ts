import type pg from 'pg'
import type { StillAsk } from '../../shared/access/sharing.ts'
import type { Access, RowLimit } from '../../shared/types.ts'
import { GRACE, OVERDUE, type Databases } from '../database/databases.ts'
import { restructure, transaction, type Db } from '../db.ts'
import { tableOids } from '../row/trash.ts'
import { Catalog } from '../table/catalog.ts'
import { Meta } from '../table/meta.ts'
import { syncGates, tableKeepers } from './gates.ts'
import { applyLimit } from './limits.ts'

// 調了部門的人，以前個別開的權限還要不要留：每張表問它的負責人，管理者只要看沒有負責人的表。
// 負責人說「還要給他看」記在權限的變動紀錄（access_events 的 still），說「不用了」就整張藏起來；
// 期限到了，有說過要留的表就只留那幾張，一張都沒有才像以前一樣移除。

const HIDDEN: RowLimit = { match: 'all', filters: [], hidden: true }
/** 由 tabloom 建立帳號、個別邀請、自己沒有負責表的人；其他的仍然由管理者確認。用在有 m（tabloom.members）的查詢裡。 */
const ASKABLE = `m.share_id is null and m.access is not null and m.username is not null and m.asked_at is not null
  and not exists (select from tabloom.managers x where x.database_id = m.database_id and x.user_id = m.user_id)
  and not exists (select from tabloom.checks c where c.database_id = m.database_id and c.user_id = m.user_id)`
/** 這次問了之後，負責人說還要給他看的表，用編號記，改名也還認得。 */
const STILL = `array(select distinct e.about ->> 'oid' from tabloom.access_events e where e.database_id = m.database_id and e.user_id = m.user_id and e.what = 'still' and e.at >= m.asked_at)`

/** 一個要確認的人，和他看得到的每一張表。keeper 是 null 的由管理者決定。 */
export interface Moved extends Omit<StillAsk, 'table' | 'part'> { tables: { name: string; oid: string; keeper: string | null; still: boolean; part: boolean }[] }

export async function anyMoved(db: Db, database: string) {
  return !!(await db.query(`select from tabloom.members m where m.database_id = $1 and ${ASKABLE} and m.asked_at > ${OVERDUE} limit 1`, [database])).rowCount
}

export async function movedIn(db: Db, databases: Databases, database: string): Promise<Moved[]> {
  const { rows } = await db.query<Omit<Moved, 'tables'> & { still: string[] }>(
    `select u.id::text as user, u.email, m.access, m.asked_why as why, to_json(m.asked_at + interval '${GRACE} days') #>> '{}' as until, ${STILL} as still,
            case when m.asked_why = 'moved' then array(select distinct e.team from tabloom.access_events e where e.user_id = u.id and e.what = 'leave' and e.at >= m.asked_at and e.team is not null
              and not exists (select from tabloom.group_people p where p.group_id = e.group_id and p.user_id = u.id) order by 1) else '{}' end as left,
            array(select g.name from tabloom.group_people p join tabloom.groups g on g.id = p.group_id where p.user_id = u.id order by 1) as now
       from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
      where d.id = $1 and u.active and d.owner_id <> u.id and ${ASKABLE} and m.asked_at > ${OVERDUE} order by u.email`, [database])
  if (!rows.length) return []
  const manager = await databases.manager(database), meta = new Meta(db, database, manager.user), cat = await Catalog.load(manager.pool, manager.schema, meta)
  const tables = cat.tables.filter((t) => !t.practice && !cat.cellsIn(t.name).length), oids = await tableOids(manager.pool, cat, tables), keepers = await tableKeepers(db, database)
  return Promise.all(rows.map(async ({ still, ...r }) => {
    const limits = new Map((await meta.limitsOf(r.user)).map((l) => [l.name, l]))
    return { ...r, tables: tables.flatMap((t) => {
      const limit = limits.get(t.name), oid = String(oids.get(t.name)), k = keepers.get(t.name)
      if (limit?.hidden) return []
      return [{ name: t.name, oid, keeper: k && k.oid === oid ? k.user : null, still: still.includes(oid), part: !!limit && (limit.filters.length > 0 || Object.keys(limit.columns).length > 0) }]
    }) }
  }))
}

/** 每一張都有人說過要留著，就不必再問。 */
export const isSettled = (m: Moved) => m.tables.length > 0 && m.tables.every((t) => t.still)
/** 還要管理者看的：沒有負責人、也還沒確認的表；什麼都看不到的人也由管理者決定要不要移除。 */
export const forManager = (m: Moved) => !m.tables.length || m.tables.some((t) => !t.still && t.keeper === null)

export const settleMember = (db: Db, database: string, user: string) =>
  db.query('update tabloom.members set kept_at = now(), asked_at = null, asked_why = null, asked_mail = null where database_id = $1 and user_id = $2 and share_id is null', [database, user])

/** 期限到了，但有負責人說過還要給他看。另外設定的期限到了的不算。 */
export async function staysFor(db: Db, database: string, user: string) {
  const { rows: [r] } = await db.query<{ still: string[] }>(
    `select ${STILL} as still from tabloom.members m where m.database_id = $1 and m.user_id = $2 and ${ASKABLE} and m.asked_at <= ${OVERDUE} and (m.until is null or m.until > now())`, [database, user])
  return !!r?.still.length
}

/** 只留負責人說過要給他看的表，其他的都藏起來；要留的表已經不在了就回傳 false。 */
export async function closeRest(db: pg.Pool, database: string, user: string, manager: { pool: pg.Pool; schema: string; user: string }): Promise<boolean> {
  return transaction(db, (settings) => restructure(manager.pool, async (tx) => {
    const { rows: [r] } = await settings.query<{ still: string[]; username: string; email: string; access: Access }>(
      `select ${STILL} as still, m.username, u.email, m.access from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.user_id = $2 and ${ASKABLE} and m.asked_at <= ${OVERDUE} for update of m`, [database, user])
    if (!r) return true
    // 刪除、還沒過 7 天的也要藏，救回來才不會又看得到。
    const meta = new Meta(settings, database, manager.user), cat = await Catalog.load(tx, manager.schema, meta, null, true), oids = await tableOids(tx, cat, cat.tables)
    const hidden = new Set((await meta.savedLimitsOf(user)).filter((l) => l.hidden).map((l) => l.name)), seen = cat.tables.filter((t) => !hidden.has(t.name) && !cat.cellsIn(t.name).length)
    const rest = seen.filter((t) => !r.still.includes(String(oids.get(t.name))))
    if (rest.length === seen.length) return false
    // 先全部存好再一張一張收回，條件互相用到的才不會擋住。
    for (const t of rest) await meta.saveLimit(t.name, user, HIDDEN)
    for (const t of rest) await applyLimit(tx, cat, t, HIDDEN, { user, username: r.username, email: r.email, access: r.access })
    await syncGates(tx, settings, database, manager.schema)
    await settleMember(settings, database, user)
    return true
  }))
}
