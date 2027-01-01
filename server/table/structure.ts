import { createHash } from 'node:crypto'
import type { Db } from '../db.ts'

// 每個動作都要知道有哪些表格與欄位。資料庫有好幾百張表時，每次重算要 0.1 秒，人一多就塞住。
// 先問「系統目錄有沒有變」，沒變就用上次算好的；每次都問，所以改了結構或權限馬上看得到。

/**
 * 系統目錄裡會影響結果的每一列，加起來的代號。任何一列新增、修改或刪除，它的 xmin 或 ctid 都會不同。
 * 交易裡還沒提交的修改也算在內；取消之後，代號會變回原來的。
 * 其他程式常建立暫存表格，所以能只看這個 schema 的就只看這個 schema。
 */
const MARK = `
  with ns as (select oid from pg_namespace where nspname = $1),
  rels as materialized (select oid, hashtidextended(ctid, xmin::text::bigint) as h from pg_class where relnamespace = (select oid from ns)),
  marks(kind, h) as (
    select 1, h from rels
    union all select 2, hashtidextended(ctid, xmin::text::bigint) from pg_attribute where attnum > 0 and attrelid in (select oid from rels)
    union all select 3, hashtidextended(ctid, xmin::text::bigint) from pg_constraint where contype = 'f' or connamespace = (select oid from ns)
    union all select 4, hashtidextended(ctid, xmin::text::bigint) from pg_description where classoid = 'pg_class'::regclass and objoid in (select oid from rels)
    union all select 5, hashtidextended(ctid, xmin::text::bigint) from pg_policy
    union all select 6, hashtidextended(ctid, xmin::text::bigint) from pg_index where indrelid in (select oid from rels)
    union all select 7, hashtidextended(ctid, xmin::text::bigint) from pg_type where oid >= 16384 and typtype <> 'c' and typcategory <> 'A'
    union all select 8, hashtidextended(ctid, xmin::text::bigint) from pg_enum
    union all select 9, hashtidextended(ctid, xmin::text::bigint) from pg_auth_members
    union all select 10, hashtextextended(r::text, 0) from pg_roles r where rolname = current_user
    union all select 11, oid::bigint from ns
    union all select 12, hashtidextended(ctid, xmin::text::bigint) from pg_trigger where not tgisinternal and tgrelid in (select oid from rels)
    union all select 13, hashtidextended(ctid, xmin::text::bigint) from pg_attrdef where adrelid in (select oid from rels)
  )
  select current_user::text as who, string_agg(s, ' ' order by kind) as mark from (select kind, kind || ':' || count(*) || ':' || sum(h) as s from marks group by kind) k`

interface Known { mark: string; digest: string; rows: unknown }

/** 最多記住幾個人的。 */
const MOST = 500
const known = new Map<string, Known>()

/**
 * place 要能分辨是哪一個資料庫、問的是什麼。read 的結果由大家共用，不能修改。
 * 先看代號再讀內容：讀的時候剛好有人改，下次代號就不同，會重新讀。
 */
export async function unlessChanged<T>(db: Db, place: string, schema: string, read: () => Promise<T>): Promise<T> {
  const { rows: [now] } = await db.query<{ who: string; mark: string }>(MARK, [schema])
  const key = JSON.stringify([place, schema, now!.who])
  const last = known.get(key)
  known.delete(key)
  if (last?.mark === now!.mark) {
    known.set(key, last)
    return last.rows as T
  }
  let rows: unknown = await read()
  const digest = createHash('sha256').update(JSON.stringify(rows)).digest('base64')
  // 權限相同的人看到的一樣，共用同一份，人多時才不佔記憶體。
  for (const k of known.values()) if (k.digest === digest) { rows = k.rows; break }
  known.set(key, { mark: now!.mark, digest, rows })
  if (known.size > MOST) known.delete(known.keys().next().value!)
  return rows as T
}
