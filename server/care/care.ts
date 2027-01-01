import { canKeep, isQuiet, seesAll, sureEvery, type Care, type Quiet, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { tableOid, tableOids } from '../row/trash.ts'

/** 一次最多問這麼多張，先問停最久的；其他的等這幾張處理完。 */
const AT_ONCE = 3

export interface Keeper { id: string; email: string }
/** 指定過的人。here 是他還在用；idle 是幾天沒進來。 */
export interface Assigned extends Keeper { table: string; oid: string | null; here: boolean; idle: number | null }

/** 約定過的照約定，沒有的話是建立這張表的同事。人離開之後紀錄還在，才知道要問誰接手。已經刪除、封存的表不算。 */
export const ASSIGNED = `select x.database_id, x.table_name, x.oid, x.user_id, u.email, u.active and m.user_id is not null and coalesce(s.access, m.access) is distinct from 'view' as here, current_date - m.used_on as idle
  from (select coalesce(c.database_id, g.database_id) as database_id, coalesce(c.table_name, g.table_name) as table_name, case when c.user_id is null then g.table_oid end as oid, coalesce(c.user_id, g.user_id) as user_id
          from tabloom.checks c full join tabloom.managers g on g.database_id = c.database_id and g.table_name = c.table_name) x
  join tabloom.users u on u.id = x.user_id left join tabloom.members m on m.database_id = x.database_id and m.user_id = x.user_id left join tabloom.shares s on s.id = m.share_id
  where not exists (select from tabloom.views v where v.database_id = x.database_id and v.table_name = x.table_name and v.kind = 'base' and v.config ? 'deleted')
    and not exists (select from tabloom.table_use t where t.database_id = x.database_id and t.table_name = x.table_name and t.archived_at is not null)`

/** 每張表由誰負責。指定的人不在了就先由管理者顧著，不會自動換給別人。 */
export async function keepers(db: Db, database: string) {
  const { rows: [owner] } = await db.query<Keeper & { active: boolean; alone: boolean }>(
    `select u.id::text, u.email, u.active, not exists (select from tabloom.members m join tabloom.users x on x.id = m.user_id where m.database_id = d.id and m.user_id <> d.owner_id and x.active) as alone
       from tabloom.databases d join tabloom.users u on u.id = d.owner_id where d.id = $1`, [database])
  const { rows } = await db.query<Assigned>(`select table_name as "table", oid::text, user_id::text as id, email, here, idle from (${ASSIGNED}) a where database_id = $1`, [database])
  const all = new Map(rows.map((r) => [r.table, r]))
  // 刪除後再建立同名的表格，不算是原本那位的。
  const assigned = (table: string, oid: number) => { const a = all.get(table); return a && (a.oid === null || Number(a.oid) === oid) ? a : null }
  return { owner: owner!, assigned, of: (table: string, oid: number): Keeper => { const a = assigned(table, oid); return a?.here ? a : owner! } }
}

/** 負責人關掉某張表的通知，記在 prefs；沒有記的就是要通知。 */
export const quietKey = (oid: string | number) => `unwatch:${oid}`
const ZONE = process.env.TZ || 'Asia/Taipei'

/**
 * 別人要改這張表時，替負責人訂閱整張表；換人負責之後，原本那位自動訂的就拿掉，自己訂的留著。要在寫下修改紀錄之前呼叫。
 * 從他上次看過「別人改了什麼」的時候算起：訂閱的表不再列在那裡，還沒看過的才不會漏掉。
 */
export async function tellKeeper(db: Db, database: string, table: string, oid: number, by: string) {
  await db.query(
    `with keeper as (select coalesce((select a.user_id from (${ASSIGNED}) a where a.database_id = d.id and a.table_name = $2 and (a.oid is null or a.oid = $3) and a.here limit 1), d.owner_id) as id from tabloom.databases d where d.id = $1),
       gone as (delete from tabloom.watches w using keeper k where w.auto and w.database_id = $1 and w.table_oid = $3 and w.user_id <> k.id)
     insert into tabloom.watches (database_id, user_id, table_oid, zone, auto, seen_at)
       select $1, k.id, $3, $4, true, coalesce((select s.at from tabloom.seen s where s.database_id = $1 and s.user_id = k.id), now() - interval '7 days') from keeper k
        where k.id <> $5 and not exists (select from tabloom.watches w where w.database_id = $1 and w.user_id = k.id and w.table_oid = $3 and w.row_id is null)
          and not exists (select from tabloom.prefs p where p.database_id = $1 and p.user_id = k.id and p.key = $6)
     on conflict do nothing`, [database, table, oid, ZONE, by, quietKey(oid)])
}

/** 誰負責、最後一次修改是什麼時候。只看得到一部分的人不知道別的部分有沒有人改，所以不告訴他時間。 */
export async function careOf(db: Db, target: Db, cat: Catalog, table: Table, { database, user }: { database: string; user: string }): Promise<Care> {
  const oid = await tableOid(target, cat, table)
  const keeper = await keepers(db, database), now = keeper.of(table.name, oid), gone = keeper.assigned(table.name, oid)?.here === false
  const who = { who: now.email, mine: now.id === user, ...(now.id === keeper.owner.id && !keeper.owner.active ? { left: 'nobody' as const } : gone && { left: 'keeper' as const }) }
  const { rows: [made] } = await db.query<{ program: string; by: string }>('select m.program, u.email as by from tabloom.made_tables m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.table_name = $2', [database, table.name])
  if (made) Object.assign(who, { made })
  if (!seesAll(table)) return { ...who, at: null, outside: false }
  // 連結跟著變空白不算有人改過。
  const { rows: [last] } = await db.query<{ at: string | null }>(`select to_json(max(at)) #>> '{}' as at from tabloom.history where database_id = $1 and table_oid = $2 and action <> 'link'`, [database, oid])
  return { ...who, at: last!.at, outside: await cat.meta.hasWriters() }
}

/**
 * 由我負責、以前常常在改，現在停下來的表格。本來就很少改的看不出多久算太久，不問；
 * 已經約定多久確認一次（或說不用問）的，照約定；沒有別人在看，或有其他程式直接寫入的，也不問。
 */
export async function quietOf(db: Db, target: Db, cat: Catalog, { database, user }: { database: string; user: string }): Promise<Quiet[]> {
  const mine = cat.tables.filter((t) => !t.check && !t.sampled && !t.practice && t.primaryKey && canKeep(t))
  if (!mine.length) return []
  const keeper = await keepers(db, database)
  if (keeper.owner.alone || await cat.meta.hasWriters()) return []
  const oids = new Map<number, string>()
  for (const [name, oid] of await tableOids(target, cat, mine)) { if (keeper.of(name, oid).id === user) oids.set(oid, name) }
  if (!oids.size) return []
  const { rows } = await db.query<{ oid: string; weeks: number; span: number; days: number }>(
    `select table_oid::text as oid, count(distinct date_trunc('week', at))::int as weeks,
            (extract(epoch from max(at) - min(at)) / 86400)::float8 as span, floor(extract(epoch from now() - max(at)) / 86400)::int as days
       from tabloom.history where database_id = $1 and table_oid = any($2::bigint[]) and action <> 'link' group by table_oid`, [database, [...oids.keys()]])
  return rows.filter(isQuiet).sort((a, b) => b.days - a.days).slice(0, AT_ONCE).map((r) => ({ table: oids.get(Number(r.oid))!, days: r.days, every: sureEvery(r) }))
}
