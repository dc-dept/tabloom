import { canKeep, isQuiet, seesAll, sureEvery, type Care, type Quiet, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { tableOid } from './trash.ts'

/** 一次最多問這麼多張，先問停最久的；其他的等這幾張處理完。 */
const AT_ONCE = 3

/** 沒有另外約定時，由建立這張表的同事負責；沒有的話是管理者。 */
async function keepers(db: Db, database: string) {
  const { rows: [owner] } = await db.query<{ id: string; email: string; alone: boolean }>(
    `select u.id::text, u.email, not exists (select from tabloom.members m join tabloom.users x on x.id = m.user_id where m.database_id = d.id and m.user_id <> d.owner_id and x.active) as alone
       from tabloom.databases d join tabloom.users u on u.id = d.owner_id where d.id = $1`, [database])
  const { rows } = await db.query<{ table: string; oid: string; id: string; email: string }>(
    `select g.table_name as table, g.table_oid::text as oid, u.id::text, u.email from tabloom.managers g join tabloom.users u on u.id = g.user_id where g.database_id = $1 and u.active`, [database])
  const made = new Map(rows.map((r) => [r.table, r]))
  return {
    alone: owner!.alone,
    // 刪除後再建立同名的表格，不算是原本那位的。
    of: (table: string, oid: number) => { const m = made.get(table); return m && Number(m.oid) === oid ? m : owner! },
  }
}

/** 誰負責、最後一次修改是什麼時候。只看得到一部分的人不知道別的部分有沒有人改，所以不告訴他時間。 */
export async function careOf(db: Db, target: Db, cat: Catalog, table: Table, { database, user }: { database: string; user: string }): Promise<Care> {
  const oid = await tableOid(target, cat, table)
  const who = table.check ? { email: table.check.who, mine: table.check.mine } : await keepers(db, database).then((k) => { const p = k.of(table.name, oid); return { email: p.email, mine: p.id === user } })
  if (!seesAll(table)) return { who: who.email, mine: who.mine, at: null, outside: false }
  // 連結跟著變空白不算有人改過。
  const { rows: [last] } = await db.query<{ at: string | null }>(`select to_json(max(at)) #>> '{}' as at from tabloom.history where database_id = $1 and table_oid = $2 and action <> 'link'`, [database, oid])
  return { who: who.email, mine: who.mine, at: last!.at, outside: await cat.meta.hasWriters() }
}

/**
 * 由我負責、以前常常在改，現在停下來的表格。本來就很少改的看不出多久算太久，不問；
 * 已經約定多久確認一次（或說不用問）的，照約定；沒有別人在看，或有其他程式直接寫入的，也不問。
 */
export async function quietOf(db: Db, target: Db, cat: Catalog, { database, user }: { database: string; user: string }): Promise<Quiet[]> {
  const mine = cat.tables.filter((t) => !t.check && !t.sampled && t.primaryKey && canKeep(t))
  if (!mine.length) return []
  const keeper = await keepers(db, database)
  if (keeper.alone || await cat.meta.hasWriters()) return []
  const oids = new Map<number, string>()
  for (const t of mine) { const oid = await tableOid(target, cat, t); if (keeper.of(t.name, oid).id === user) oids.set(oid, t.name) }
  if (!oids.size) return []
  const { rows } = await db.query<{ oid: string; weeks: number; span: number; days: number }>(
    `select table_oid::text as oid, count(distinct date_trunc('week', at))::int as weeks,
            (extract(epoch from max(at) - min(at)) / 86400)::float8 as span, floor(extract(epoch from now() - max(at)) / 86400)::int as days
       from tabloom.history where database_id = $1 and table_oid = any($2::bigint[]) and action <> 'link' group by table_oid`, [database, [...oids.keys()]])
  return rows.filter(isQuiet).sort((a, b) => b.days - a.days).slice(0, AT_ONCE).map((r) => ({ table: oids.get(Number(r.oid))!, days: r.days, every: sureEvery(r) }))
}
