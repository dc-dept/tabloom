import type pg from 'pg'
import type { IdleAction, IdleWhy, Table } from '../../shared/types.ts'
import type { Policy } from '../../shared/database/registry.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Message } from '../notify/deliver.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

// 沒有人用的表：先問負責它的人，過一段時間沒有回答就收進封存區。
// 封存只是 tabloom 的設定（只能看、不列在平常的清單），不動使用者的資料庫，所以連到它的表、直接連線的程式都照常，也隨時拿得回來。
// 系統不會自己刪除。看不出有沒有人用的只問，不自動封存。

/** 負責這張表的人：建立它的同事；他不在了，就是資料庫的負責人。t 是有 database_id 與 table_name 的那一列。 */
const KEEPER = `coalesce((select g.user_id from tabloom.managers g join tabloom.members m on m.database_id = g.database_id and m.user_id = g.user_id join tabloom.users u on u.id = g.user_id
  where g.database_id = t.database_id and g.table_name = t.table_name and u.active), d.owner_id)`
const iso = (column: string) => `to_json(${column}) #>> '{}'`

export interface TableUse {
  name: string; oid: string; usedAt: string; writes: number; keep: boolean; keptAt: string | null
  askedAt: string | null; dueAt: string | null; unsure: IdleWhy[]; archivedAt: string | null; by: string | null
  /** 負責的人。 */ keeper: string
}
export const USES = `
  select t.table_name as name, t.table_oid::text as oid, ${iso('t.used_at')} as "usedAt", t.writes, t.keep, ${iso('t.kept_at')} as "keptAt", ${iso('t.asked_at')} as "askedAt", ${iso('t.due_at')} as "dueAt",
         t.unsure, ${iso('t.archived_at')} as "archivedAt", a.email as by, (${KEEPER})::text as keeper
    from tabloom.table_use t join tabloom.databases d on d.id = t.database_id left join tabloom.users a on a.id = t.archived_by`

const DAY = 86_400_000

/** 一打開畫面就會自己問的、只是在整理的，以及決定要不要留的，都不算有人用這張表。其他的一律算，新增的功能才不會漏掉。 */
const QUIET = /\/tables\/:table\/(pin|idle|gate|ask|check\/people|samples|suspects|advice|spread\/suggest|automations)$|\/keys\/preview\/|\/limits\//

/** 每張表在 PostgreSQL 裡的狀況。$2 是 tabloom 自己用的帳號；direct 是還有別的帳號讀得到，read 是最近一次被讀，分不出是誰。 */
const FACTS = `
  select c.relname as name, c.oid::text as oid, coalesce(sum(s.n_tup_ins + s.n_tup_upd + s.n_tup_del), 0)::float8 as writes,
         ${iso('greatest(max(s.last_seq_scan), max(s.last_idx_scan), (select stats_reset from pg_stat_database where datname = current_database()))')} as read,
         exists (select from pg_roles r where r.rolcanlogin and not r.rolsuper and r.rolname <> current_user and r.rolname <> all($2::text[])
                  and has_schema_privilege(r.oid, n.oid, 'usage') and (has_table_privilege(r.oid, c.oid, 'select') or has_any_column_privilege(r.oid, c.oid, 'select'))) as direct
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    left join lateral (select c.oid as relid union select relid::oid from pg_partition_tree(c.oid)) p on true
    left join pg_stat_all_tables s on s.relid = p.relid
   where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition group by c.oid, c.relname, n.oid`
interface Fact { name: string; oid: string; writes: number; read: string | null; direct: boolean }

/** 用到 from 這張表的時候，也會讀到哪些表：連過去的、統計的、攤開來填的。 */
const reads = (from: Table) => new Set(from.fields.flatMap((f) => [f.linkTable, f.rollup?.table, f.cell?.table].filter((n) => n !== undefined)))
const detailsOf = (table: Table) => [...new Set(table.fields.flatMap((f) => f.cell?.table ?? []))]

/** 每張表最近一次有人用，連同用到它的表。 */
export function lastUses(tables: Table[], own: ReadonlyMap<string, number>) {
  const last = new Map(own)
  const raise = (name: string, at: number) => { if (at <= (last.get(name) ?? Infinity)) return false; last.set(name, at); return true }
  for (let again = true; again;) {
    again = false
    for (const t of tables) for (const name of reads(t)) if (raise(name, last.get(t.name) ?? 0)) again = true
    // 明細表就是寬表的內容。
    for (const t of tables) for (const name of detailsOf(t)) if (raise(t.name, last.get(name) ?? 0)) again = true
  }
  return last
}

interface Opened { pool: pg.Pool; schema: string; cat: Catalog }
interface Asked { keeper: string; name: string; due: boolean }

type Open = (database: string) => Promise<Opened>
type Tell = (user: string, database: string, message: (link: string) => Message) => Promise<void>

export class Idle {
  readonly #db: Db
  readonly #open: Open
  readonly #policy: () => Promise<Policy>
  readonly #tell: Tell | null
  /** 上次寫入以後，誰用過哪一張表；null 是共用的金鑰。 */
  #used = new Map<string, { database: string; table: string; users: Set<string | null>; changed: boolean }>()

  /** tell 寄信給一個人；沒有郵件伺服器時是 null，只在畫面上問。 */
  constructor(db: Db, open: Open, policy: () => Promise<Policy>, tell: Tell | null) {
    this.#db = db
    this.#open = open
    this.#policy = policy
    this.#tell = tell
  }

  opened(database: string, table: string, user: string | null, changed = false) {
    const key = `${database} ${table}`, now = this.#used.get(key) ?? { database, table, users: new Set(), changed: false }
    now.users.add(user)
    now.changed ||= changed
    this.#used.set(key, now)
  }
  /** 一個請求做完了。 */
  finished(database: string, table: string, user: string, method: string, route: string) {
    if (!QUIET.test(route)) this.opened(database, table, user, method !== 'GET' && /\/(rows|changes|paste|import|merge|cells)$/.test(route))
  }

  async flush() {
    const used = [...this.#used.values()]
    this.#used = new Map()
    for (const { database, table, users, changed } of used) {
      const ids = [...users].filter((u) => u !== null)
      // 正在問的時候，負責的人自己打開來看，多半是在決定，不算有人用。
      await this.#db.query(`update tabloom.table_use t set used_at = now(), asked_at = null, due_at = null from tabloom.databases d
        where d.id = t.database_id and t.database_id = $1 and t.table_name = $2 and (t.asked_at is null or $3 or exists (select from unnest($4::bigint[]) x where x <> ${KEEPER}))`,
        [database, table, changed || users.has(null), ids])
    }
  }

  /** 每小時一次。 */
  async check() {
    await this.flush()
    const policy = await this.#policy()
    // 整個資料庫都沒人用時，問的是整個資料庫，不一張一張問。
    const { rows } = await this.#db.query<{ id: string }>(`select id::text from tabloom.databases where state = 'active' and coalesce(used_at, now()) > now() - make_interval(days => $1) order by tabloom.databases.id`, [policy.idle])
    for (const { id } of rows) await this.#checkOne(id, policy).catch((e: Error) => console.error(`沒有檢查到哪些表沒人用：${e.message}`))
  }

  async #checkOne(id: string, policy: Policy) {
    const { pool, schema, cat } = await this.#open(id), now = Date.now()
    const { rows: known } = await this.#db.query<{ name: string }>(`select username as name from tabloom.members where database_id = $1 and access is not null and username is not null
      union select username from tabloom.shares where database_id = $1 union select username from tabloom.keys where database_id = $1`, [id])
    const facts = new Map((await pool.query<Fact>(FACTS, [schema, known.map((r) => r.name)])).rows.map((f) => [f.name, f]))
    // 檢查的同時剛好有人在用。
    await this.flush()
    for (const { name } of cat.tables) {
      const f = facts.get(name)
      // 第一次看到的從現在開始算；同名的另一張表也重新算。數字變小是資料庫的統計重來過，之前的不知道，也重新算。
      if (f) await this.#db.query(`insert into tabloom.table_use as t (database_id, table_name, table_oid, writes) select id, $2, $3, $4 from tabloom.databases where id = $1
        on conflict (database_id, table_name) do update set table_oid = excluded.table_oid, writes = excluded.writes, used_at = now(), asked_at = null, due_at = null,
          archived_at = case when t.table_oid = excluded.table_oid then t.archived_at end, archived_by = case when t.table_oid = excluded.table_oid then t.archived_by end, keep = t.keep and t.table_oid = excluded.table_oid
        where t.table_oid <> excluded.table_oid or t.writes <> excluded.writes`, [id, name, f.oid, f.writes])
    }
    const { rows } = await this.#db.query<TableUse>(`${USES} where t.database_id = $1`, [id]), uses = new Map(rows.map((r) => [r.name, r]))
    const at = (t: string | null) => (t === null ? 0 : Date.parse(t))
    const tables = cat.tables.filter((t) => uses.has(t.name) && !t.practice)
    const last = lastUses(tables.filter((t) => !t.archived), new Map(tables.map((t) => { const u = uses.get(t.name)!; return [t.name, Math.max(at(u.usedAt), at(u.keptAt))] })))
    const running = await this.#running(id, tables.map((t) => t.name))
    const details = new Set(tables.flatMap(detailsOf)), kept = await this.#kept(id), asked: Asked[] = []

    for (const table of tables) {
      const u = uses.get(table.name)!, f = facts.get(table.name)!, since = last.get(table.name)!
      // 明細表跟著寬表。
      if (details.has(table.name)) continue
      const quiet = now - (table.archived ? policy.archived : policy.table) * DAY
      const old = Math.max(since, at(u.archivedAt)) <= quiet
      // 草稿放太久另外提醒，不在這裡再問一次。
      if (u.keep || table.draft || !old || (table.archived && kept)) {
        if (u.askedAt) await this.#db.query('update tabloom.table_use set asked_at = null, due_at = null where database_id = $1 and table_name = $2', [id, table.name])
        continue
      }
      const why: IdleWhy[] = [...running.get(table.name) ?? []]
      if (f.direct && at(f.read) > quiet) why.unshift('direct')
      if (table.archived) { await this.#db.query('update tabloom.table_use set asked_at = coalesce(asked_at, now()), unsure = $3 where database_id = $1 and table_name = $2', [id, table.name, why]); continue }
      if (u.askedAt && !why.length && u.dueAt && at(u.dueAt) <= now) { await this.#archive(id, table, null, true); continue }
      // 本來看不出來、後來確定沒人用的，也要先說哪一天會收，再等滿。
      await this.#db.query(`update tabloom.table_use set asked_at = coalesce(asked_at, now()), unsure = $3, due_at = case when cardinality($3::text[]) = 0 then coalesce(due_at, now() + make_interval(days => $4)) end
        where database_id = $1 and table_name = $2`, [id, table.name, why, policy.notice])
      if (!u.askedAt) asked.push({ keeper: u.keeper, name: table.name, due: !why.length })
    }
    if (this.#tell) for (const keeper of new Set(asked.map((a) => a.keeper))) {
      const list = asked.filter((a) => a.keeper === keeper)
      await this.#tell(keeper, id, (link) => letter(list, policy, link)).catch((e: Error) => console.error(`沒有寄出哪些表沒人用：${e.message}`))
    }
  }

  /** 不必有人打開也會用到的表，以及用的是什麼。 */
  async #running(id: string, tables: string[]) {
    const found = new Map<string, Set<IdleWhy>>()
    const add = (name: string, why: IdleWhy) => found.set(name, (found.get(name) ?? new Set()).add(why))
    const { rows: views } = await this.#db.query<{ table: string; config: string; sent: boolean; form: boolean; remind: boolean }>(
      `select v.table_name as table, (v.config - 'goneViews')::text as config, v.config ? 'anyone' as form, coalesce(v.config ->> 'remind' = 'true', false) as remind,
              exists (select from tabloom.teams x where x.view_id = v.id) or exists (select from tabloom.deliveries x where x.view_id = v.id) as sent
         from tabloom.views v where v.database_id = $1`, [id])
    for (const v of views) {
      if (v.form) add(v.table, 'form')
      if (v.remind) add(v.table, 'remind')
      // 報告裡用到哪些表，直接在設定裡找名稱；找多了只是多問，不會少問。
      if (v.sent) for (const name of tables) if (name === v.table || mentions(JSON.parse(v.config), name)) add(name, 'report')
    }
    const { rows: rules } = await this.#db.query<{ table: string; to: string | null }>(`select table_name as table, config -> 'create' ->> 'table' as to from tabloom.automations where database_id = $1 and active`, [id])
    for (const r of rules) for (const name of [r.table, r.to]) if (name !== null) add(name, 'automation')
    return found
  }

  /** 這個資料庫還在保存期限內，就不問要不要刪除。 */
  async #kept(id: string) {
    return !!(await this.#db.query(`select from tabloom.databases where id = $1 and (keep = 'forever' or keep = 'until' and keep_until >= current_date)`, [id])).rowCount
  }

  /** 自動封存的，寫入前再確認一次期限到了、沒有人剛好打開。 */
  async #archive(id: string, table: Table, by: string | null, due = false) {
    const { rowCount } = await this.#db.query(`update tabloom.table_use set archived_at = now(), archived_by = $3, asked_at = null, due_at = null where database_id = $1 and table_name = $2 and archived_at is null
      and (not $4 or due_at <= now() and not keep)`, [id, table.name, by, due])
    if (rowCount) await this.#db.query('update tabloom.table_use set archived_at = now(), archived_by = $3, asked_at = null, due_at = null where database_id = $1 and table_name = any($2)', [id, detailsOf(table), by])
  }

  /** 能不能決定由呼叫的人先確認。cat 是看得到全部的。 */
  async decide(id: string, cat: Catalog, table: Table, oids: ReadonlyMap<string, string | number>, by: string, to: IdleAction) {
    // 他可能看不到寬表，所以不說是哪一張。
    if (cat.cellsIn(table.name).length) throw new UserError(`「${table.name}」存的是另一張表每一格的內容，會跟著那張表一起封存。`, 409)
    const names = [table.name, ...detailsOf(table)]
    // 還沒檢查過的表先記下來。
    for (const name of names) await this.#db.query(`insert into tabloom.table_use (database_id, table_name, table_oid) values ($1, $2, $3)
      on conflict (database_id, table_name) do update set table_oid = excluded.table_oid, archived_at = null, keep = false where tabloom.table_use.table_oid <> excluded.table_oid`, [id, name, oids.get(name)])
    if (to === 'archive') return this.#archive(id, table, by)
    // 封存中的說「先留著」，仍然是封存的。
    await this.#db.query(`update tabloom.table_use set kept_at = now(), asked_at = null, due_at = null${to === 'use' ? '' : to === 'restore' ? ', archived_at = null, archived_by = null' : `, keep = ${to === 'keep'}`}
      where database_id = $1 and table_name = any($2)`, [id, names])
  }
}

/** 設定裡任何一個地方寫著這個名稱。 */
const mentions = (value: unknown, name: string): boolean => value === name || (typeof value === 'object' && value !== null && Object.values(value).some((v) => mentions(v, name)))

const letter = (list: Asked[], { table, notice }: Policy, link: string): Message => ({
  title: `有 ${list.length} 張表很久沒有人用了`,
  lines: [
    { note: `下面這些表由你負責，已經超過 ${table} 天沒有人看，也沒有人改。` },
    ...list.slice(0, 20).map((a) => ({ text: a.name, note: a.due ? `${notice} 天後會收進封存區` : '不確定有沒有別的地方在用，所以不會自動封存' })),
  ],
  more: `${list.length > 20 ? `另外還有 ${list.length - 20} 張。` : ''}收進封存區以後只能看，隨時可以拿回來，不會刪除。還要用的，打開 tabloom 按「還要用」。`,
  link: { text: '打開 tabloom 決定', url: link },
})
