import { FEW, FIX_DAYS, type Cared, type Success } from '../../shared/database/registry.ts'
import { NEVER } from '../../shared/types.ts'
import type { Db } from '../db.ts'

// 系統有沒有發揮作用，只看整體：存的、送出的都只有數量，沒有表格名稱，也沒有是誰。

/** 圖上最多往回看幾週。 */
const WEEKS = 8

/** 一個資料庫的表有沒有人管。負責人的算法和 care.ts、meta.checks 一樣；範例、草稿、收進封存區和約定不用確認的不算。 */
export async function caredFor(db: Db, database: string, tables: { name: string; oid: number }[]): Promise<Cared> {
  const { rows: [r] } = await db.query<Cared>(
    `select count(*)::int as all, (count(*) filter (where owned and sure))::int as sure, (count(*) filter (where not owned))::int as alone
       from (select o.active
                    or exists (select from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = d.id and m.user_id = c.user_id and u.active)
                    or c.table_name is null and exists (select from tabloom.managers g join tabloom.users u on u.id = g.user_id where g.database_id = d.id and g.table_name = t.name and g.table_oid = t.oid and u.active) as owned,
                    coalesce(c.at > now() - make_interval(days => c.every), false) as sure
               from unnest($2::text[], $3::bigint[]) t (name, oid)
               join tabloom.databases d on d.id = $1 join tabloom.users o on o.id = d.owner_id
               left join tabloom.checks c on c.database_id = d.id and c.table_name = t.name
              where c.every is distinct from ${NEVER}
                and not exists (select from tabloom.drafts f where f.database_id = d.id and f.table_name = t.name)
                and not exists (select from tabloom.table_use a where a.database_id = d.id and a.table_name = t.name and a.table_oid = t.oid and a.archived_at is not null)
                and not exists (select from tabloom.views v where v.database_id = d.id and v.table_name = t.name and v.kind = 'base' and v.config ?| '{sample,deleted}')) x`,
    [database, tables.map((t) => t.name), tables.map((t) => t.oid)])
  return r!
}

/**
 * 這週有幾個人回來用。members.used_on 只記得每個人最後一次是哪一天，所以趁這週還沒過完時算好，只留下人數。
 * 這週才加入的不算「回來」；這週中途離開的人已經算過，所以只會變多。
 */
export async function countWeek(db: Db) {
  await db.query(
    `insert into tabloom.weekly as w (week, people)
     select date_trunc('week', current_date)::date, count(distinct m.user_id) from tabloom.members m join tabloom.users u on u.id = m.user_id
      where m.used_on >= date_trunc('week', current_date) and u.created_at < date_trunc('week', current_date)
     on conflict (week) do update set people = greatest(w.people, excluded.people)`)
}

export async function readSuccess(db: Db): Promise<Success> {
  const { rows: [care] } = await db.query<{ [K in keyof Cared]: number | null }>(
    `select sum((s.care ->> 'all')::int)::int as all, sum((s.care ->> 'sure')::int)::int as sure, sum((s.care ->> 'alone')::int)::int as alone
       from tabloom.databases d cross join lateral (select facts -> 'care' as care from tabloom.sizes where database_id = d.id and facts ? 'care' order by day desc limit 1) s
      where d.state = 'active'`)
  // 沒有人用的那一週不會有紀錄，要補上，才不會看起來像沒有這一週。
  const { rows: weeks } = await db.query<{ week: string; people: number }>(
    `select g::date::text as week, coalesce(w.people, 0) as people
       from generate_series(greatest((select min(week) from tabloom.weekly), date_trunc('week', current_date)::date - ${7 * (WEEKS - 1)}), date_trunc('week', current_date), interval '7 days') g
       left join tabloom.weekly w on w.week = g::date where exists (select from tabloom.weekly) order by g`)
  // 範本裡編造的（沒有是誰說的）與範例表上試著說的不算。看過覺得不用改的不算改好；那一筆或整張表已經刪掉、整張表封存的，也沒有什麼好等的。
  const { rows: [fix] } = await db.query<Success['fixes']>(
    `with r as (select r.at, r.done_at, r.gone, d.state, extract(epoch from r.done_at - r.at) / 86400 as days,
                        exists (select from tabloom.views v where v.database_id = r.database_id and v.table_name = r.table_name and v.kind = 'base' and v.config ? 'deleted')
                       or exists (select from tabloom.table_use a where a.database_id = r.database_id and a.table_name = r.table_name and a.archived_at is not null) as dropped
                  from tabloom.reports r join tabloom.databases d on d.id = r.database_id
                 where r.user_id is not null and r.how is distinct from 'kept'
                   and not exists (select from tabloom.views v where v.database_id = r.database_id and v.table_name = r.table_name and v.kind = 'base' and v.config ? 'sample')),
          done as (select days from r where done_at > now() - make_interval(days => ${FIX_DAYS})),
          open as (select at from r where done_at is null and gone is null and not dropped and state = 'active')
     select (select array[count(*) filter (where days <= 1), count(*) filter (where days > 1 and days <= 3), count(*) filter (where days > 3 and days <= 7), count(*) filter (where days > 7)]::int[] from done) as took,
            (select percentile_cont(0.5) within group (order by days)::float8 from done) as half,
            (select count(*)::int from open) as waiting, (select floor(extract(epoch from now() - min(at)) / 86400)::int from open) as oldest`)
  return {
    care: care!.all === null ? null : care as Cared,
    weeks: weeks.map((w) => ({ week: w.week, people: w.people < FEW ? null : w.people })),
    fixes: fix!,
  }
}
