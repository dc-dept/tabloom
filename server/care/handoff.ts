import { AWAY_DAYS, rhythmOf, STAY_DAYS, WEEKS, type Duties, type Guide, type Handed, type Job, type Leaving } from '../../shared/care/handoff.ts'
import type { AutomationConfig, Table } from '../../shared/types.ts'
import { canKeep, NEVER } from '../../shared/types.ts'
import { ASSIGNED, keepers, type Assigned, type Keeper } from './care.ts'
import type { Catalog } from '../table/catalog.ts'
import { transaction, type Db } from '../db.ts'
import type { Message } from '../notify/deliver.ts'
import { UserError } from '../errors.ts'
import type { Prefs } from '../account/prefs.ts'
import { countReminders, type Viewer } from '../row/rows.ts'
import { tableOid, tableOids, type Owner } from '../row/trash.ts'
import type pg from 'pg'

// 換人負責：接手的人一打開就看得懂，負責的人離開後不會沒有人管。不會自動換人，由管理者決定。

/** 最常改的列幾位；同時也是建議接手的人選。 */
const PEOPLE = 4
// 後面接表格編號，搬移資料庫時由 deploy/move.sh 換成新的。
const HANDED = 'handed:', STAY = 'stay:'
/** 整個資料庫都交給他了。 */
const TOOK = 'took'

/** 最近改過這張表的人。連結跟著變空白不算有人改過。 */
const EDITORS = `select h.user_id, count(*)::int as n from tabloom.history h where h.database_id = $1 and h.table_oid = $2 and h.action <> 'link' and h.at > now() - interval '180 days' group by h.user_id`

/** 這些人停用之後，哪些資料庫由誰接、有幾張表要換人。一個一個停用和照名單一次停用，說的是同一件事。 */
export async function dutiesOf(db: Db, users: string[], viewer: string): Promise<Duties> {
  const { rows: databases } = await db.query<Duties['databases'][number]>(
    `select d.name, (select u.email from tabloom.users u join tabloom.members m on m.user_id = u.id and m.database_id = d.id where u.id = d.deputy_id and u.active and u.id <> all($1)) as deputy from tabloom.databases d where d.owner_id = any($1) order by d.name`, [users])
  // 系統管理員不一定看得到每一張表：看不到的、別人的草稿、用自己帳號連線而不確定的，只說有幾張。
  const { rows: list } = await db.query<Duties['list'][number]>(
    `select x.name as database, coalesce(array_agg(x.table_name order by x.table_name) filter (where x.seen), '{}') as tables, (count(*) filter (where not x.seen))::int as more from (
       select d.id, d.name, a.table_name, d.owner_id = $2 or exists (select from tabloom.members m left join tabloom.shares s on s.id = m.share_id where m.database_id = d.id and m.user_id = $2 and coalesce(s.access, m.access) is not null
                and coalesce(s.limits -> a.table_name ->> 'hidden', '') <> 'true')
              and not exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = $2 and l.table_name = a.table_name and l.config ->> 'hidden' = 'true')
              and not exists (select from tabloom.drafts f where f.database_id = d.id and f.table_name = a.table_name) as seen
         from (${ASSIGNED}) a join tabloom.databases d on d.id = a.database_id where a.user_id = any($1) and d.owner_id <> a.user_id) x group by x.id, x.name order by x.name`, [users, viewer])
  return { databases, tables: list.reduce((n, d) => n + d.tables.length + d.more, 0), list }
}

export class Handoff {
  readonly #db: pg.Pool
  readonly #prefs: Prefs
  constructor(db: pg.Pool, prefs: Prefs) { this.#db = db; this.#prefs = prefs }

  /** 只給看得到整張表、也能改的人；呼叫的人先確認。named 是可以看到程式的名稱。 */
  async guide(target: Db, cat: Catalog, table: Table, owner: Owner, viewer: Viewer, named: boolean): Promise<Guide> {
    const oid = await tableOid(target, cat, table), at = [owner.database, oid], zone = viewer.clock?.timeZone ?? 'UTC'
    const views = table.views.map((v) => v.id)
    const { rows: [all] } = await target.query<{ n: string }>(`select count(*) as n from ${cat.ref(table)}`)
    const { rows: days } = await this.#db.query<{ day: string; n: number }>(
      `select to_char(at at time zone $3, 'YYYY-MM-DD') as day, count(*)::int as n from tabloom.history where database_id = $1 and table_oid = $2 and action <> 'link' and at > now() - make_interval(days => ${WEEKS * 7}) group by 1`, [...at, zone])
    const { rows: people } = await this.#db.query<Guide['people'][number]>(
      `select u.email, e.n, not (u.active and m.user_id is not null) as left from (${EDITORS}) e join tabloom.users u on u.id = e.user_id left join tabloom.members m on m.database_id = $1 and m.user_id = e.user_id order by e.n desc, u.email`, at)
    const { rows: programs } = await this.#db.query<{ name: string; username: string }>('select name, username from tabloom.keys where database_id = $1 union all select name, username from tabloom.accounts where database_id = $1 order by name', [owner.database])
    const { rows: able } = programs.length ? await target.query<{ name: string }>(`select r.rolname as name from pg_roles r where r.rolname = any($1) and (has_table_privilege(r.oid, $2::regclass, 'select') or has_any_column_privilege(r.oid, $2::regclass, 'select'))`, [programs.map((p) => p.username), cat.ref(table)]) : { rows: [] }
    const using = programs.filter((p) => able.some((a) => a.name === p.username))
    const { rows: autos } = await this.#db.query<{ name: string; active: boolean; failed: boolean; config: AutomationConfig }>('select name, active, error is not null as failed, config from tabloom.automations where database_id = $1 and table_name = $2 order by id', [owner.database, table.name])
    // 只列他看得到的畫面。
    const { rows: sends } = await this.#db.query<{ view: string; every: 'week' | 'month' | 'workday'; day: number; hour: number; failed: boolean }>(
      `select view_id::text as view, every, day::int, hour::int, error is not null as failed from tabloom.deliveries where view_id = any($1)
       union all select view_id::text, 'workday', 0, hour::int, error is not null from tabloom.teams where view_id = any($1)`, [views])
    const { rows: [todo] } = await this.#db.query<{ reports: number; approvals: number; fixes: number }>(
      `select (select count(*)::int from tabloom.reports where database_id = $1 and table_name = $2 and done_at is null) as reports,
              (select count(*)::int from tabloom.proposals where database_id = $1 and table_name = $2 and state = 'waiting') as approvals,
              (select count(*)::int from tabloom.answers a join tabloom.asks k on k.id = a.ask_id where k.database_id = $1 and k.table_name = $2 and not a.ok) as fixes`, [owner.database, table.name])
    const today = Date.parse(`${viewer.clock?.today ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`), weeks = Array<number>(WEEKS).fill(0)
    for (const d of days) { const ago = Math.floor((today - Date.parse(`${d.day}T00:00:00Z`)) / 604_800_000); if (ago < WEEKS) weeks[WEEKS - 1 - Math.max(0, ago)]! += d.n }
    const jobs: Job[] = [
      ...autos.map((a): Job => ({ kind: 'automation', name: a.name, on: a.active, failed: a.failed })),
      ...sends.map((s): Job => ({ kind: s.every === 'workday' ? 'teams' : 'report', name: table.views.find((v) => v.id === s.view)!.name, on: true, failed: s.failed, view: s.view, when: { every: s.every, day: s.day, hour: s.hour } })),
    ]
    return {
      total: Number(all!.n), weeks, rhythm: rhythmOf(days.map((d) => d.day)), people: people.slice(0, PEOPLE), others: Math.max(0, people.length - PEOPLE),
      readers: (await this.#prefs.readers(target, cat, owner)).tables.find((t) => t.table === table.name)!, programs: { names: named ? using.map((p) => p.name) : [], count: using.length }, jobs,
      todo: { ...todo!, dues: (await countReminders(target, cat, viewer, table.name)).filter((r) => r.count) },
    }
  }

  // ---- 交到我手上的 ----

  async #save(owner: Owner, key: string, value: unknown) {
    await this.#db.query(`insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, $4) on conflict (database_id, user_id, key) do update set value = excluded.value, at = now()`, [owner.database, owner.user, key, JSON.stringify(value)])
  }

  /** 換成 to 負責時記下來，他打開時才知道；自己接的不用說。 */
  async tell(database: string, oid: number, to: string, from: string | null) { await this.#save({ database, user: to }, HANDED + oid, from) }
  /** 整個資料庫交給他。 */
  async tellAll(database: string, to: string, from: string) { await this.#save({ database, user: to }, TOOK, from) }

  /** 有沒有還沒看過的。 */
  async told({ database, user }: Owner) {
    return !!(await this.#db.query(`select from tabloom.prefs where database_id = $1 and user_id = $2 and (starts_with(key, '${HANDED}') or key = '${TOOK}') limit 1`, [database, user])).rowCount
  }

  /** 交給我、還沒看過的；後來又換人的不列。 */
  async handed(target: Db, cat: Catalog, owner: Owner): Promise<Handed[]> {
    const { rows } = await this.#db.query<{ key: string; value: string | null }>(`select key, value from tabloom.prefs where database_id = $1 and user_id = $2 and (starts_with(key, '${HANDED}') or key = '${TOOK}')`, [owner.database, owner.user])
    if (!rows.length) return []
    const told = new Map(rows.map((r) => [r.key, r.value])), keeper = await keepers(this.#db, owner.database), found: Handed[] = []
    const mine = cat.tables.filter((t) => canKeep(t) && !t.sampled && !t.practice && !cat.cellsIn(t.name).length), oids = await tableOids(target, cat, mine)
    for (const t of mine) {
      const oid = oids.get(t.name)!, key = told.has(HANDED + oid) ? HANDED + oid : told.has(TOOK) ? TOOK : null
      if (key && keeper.of(t.name, oid).id === owner.user) found.push({ table: t.name, from: told.get(key)! })
    }
    return found
  }

  /** 看過這張表了。整個資料庫交給他的，換成一張一張記，才知道還剩哪些。 */
  async saw(target: Db, cat: Catalog, owner: Owner, table: Table) {
    const left = await this.handed(target, cat, owner)
    for (const h of left) if (h.table !== table.name) await this.#save(owner, HANDED + await tableOid(target, cat, h.table), h.from)
    await this.#db.query(`delete from tabloom.prefs where database_id = $1 and user_id = $2 and key in ('${TOOK}', $3)`, [owner.database, owner.user, HANDED + await tableOid(target, cat, table)])
  }

  // ---- 負責的人離開之後 ----

  /** 有沒有人離開或很久沒進來。 */
  async anyLeft(database: string) {
    return !!(await this.#db.query(`select from (${ASSIGNED}) a where database_id = $1 and (not here or idle >= ${AWAY_DAYS}) limit 1`, [database])).rowCount
  }
  /** 要換人負責的表。cat 是管理者看得到的，只給他看。 */
  async leaving(target: Db, cat: Catalog, owner: Owner): Promise<Leaving[]> {
    const keeper = await keepers(this.#db, owner.database), found: Leaving[] = []
    const { rows: stays } = await this.#db.query<{ key: string; value: string }>(`select key, value from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, '${STAY}') and at > now() - interval '${STAY_DAYS} days'`, [owner.database, owner.user])
    // 每一格的內容跟著攤開來填的那張表。
    const kept = cat.tables.filter((t) => canKeep(t) && !cat.cellsIn(t.name).length), oids = await tableOids(target, cat, kept)
    for (const table of kept) {
      const oid = oids.get(table.name)!, a = keeper.assigned(table.name, oid)
      if (!a || a.id === owner.user || (a.here && (a.idle === null || a.idle < AWAY_DAYS || stays.some((s) => s.key === STAY + oid && s.value === a.id)))) continue
      found.push(await this.#next(cat, owner, table, oid, a, keeper.owner))
    }
    return found
  }

  /** 這張表能交給誰，最近最常改的在前面。 */
  async #next(cat: Catalog, owner: Owner, table: Table, oid: number, a: Pick<Assigned, 'id' | 'email' | 'here' | 'idle'>, manager: Keeper): Promise<Leaving> {
    // 還是草稿的，只能交給看得到它的人。
    const draft = table.draft && (await cat.meta.drafts()).find((d) => d.name === table.name)
    const able = (await cat.meta.checkers(table.name)).filter((p) => !draft || draft.open.includes(p.id))
    const { rows: edits } = await this.#db.query<{ id: string; n: number }>(`select user_id::text as id, n from (${EDITORS}) e`, [owner.database, oid])
    const people = able.filter((p) => p.id !== a.id || a.here).map((p) => ({ ...p, n: edits.find((e) => e.id === p.id)?.n ?? 0 })).sort((x, y) => y.n - x.n)
    const next = people.find((p) => p.n > 0 && p.id !== a.id)
    return { table: table.name, who: a.email, days: a.here ? a.idle ?? 0 : null, to: next?.email ?? manager.email, people: people.map(({ email, n }) => ({ email, n })) }
  }

  /** 管理者要把一張表交給別人時，能交給誰。 */
  async heirs(target: Db, cat: Catalog, owner: Owner, table: Table): Promise<Leaving> {
    const keeper = await keepers(this.#db, owner.database), oid = await tableOid(target, cat, table)
    return this.#next(cat, owner, table, oid, keeper.assigned(table.name, oid) ?? { ...keeper.owner, here: true, idle: 0 }, keeper.owner)
  }

  /** 換人負責，由管理者按。選原本那位就是先不換。回傳換了幾張。 */
  async assign(target: Db, cat: Catalog, owner: Owner, items: { table: string; to: string }[]) {
    const keeper = await keepers(this.#db, owner.database), plan: { table: Table; oid: number; next: { id: string }; was: Assigned | null }[] = []
    for (const { table: name, to } of items) {
      const table = cat.table(name), oid = await tableOid(target, cat, table), next = (await cat.meta.checkers(table.name)).find((p) => p.email === to)
      if (!next || (table.draft && !(await cat.meta.drafts()).some((d) => d.name === table.name && d.open.includes(next.id)))) throw new UserError(`${to} 現在不能改「${table.name}」，或看不到全部的資料，請選別人。`, 409)
      plan.push({ table, oid, next, was: keeper.assigned(table.name, oid) })
    }
    let changed = 0
    await transaction(this.#db, async (tx) => {
      for (const { table, oid, next, was } of plan) {
        if (was?.id === next.id) { await tx.query(`insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, $4) on conflict (database_id, user_id, key) do update set value = excluded.value, at = now()`, [owner.database, owner.user, STAY + oid, JSON.stringify(next.id)])
          // 自己接下來照顧的，管理者選了他才算真的交給他，能決定給誰看（gates.ts 的 tableKeepers）。
          if (next.id !== keeper.owner.id) await tx.query('insert into tabloom.managers values ($1, $2, $3, $4) on conflict (database_id, table_name) do update set user_id = excluded.user_id, table_oid = excluded.table_oid', [owner.database, next.id, table.name, oid])
          continue
        }
        changed++
        // 只是離開時留下的紀錄就拿掉；約定過多久確認一次的，換人繼續。
        await tx.query(`delete from tabloom.checks where database_id = $1 and table_name = $2 and every = ${NEVER}`, [owner.database, table.name])
        await tx.query('update tabloom.checks set user_id = $3 where database_id = $1 and table_name = $2', [owner.database, table.name, next.id])
        await tx.query('delete from tabloom.managers where database_id = $1 and table_name = $2', [owner.database, table.name])
        if (next.id !== keeper.owner.id) await tx.query('insert into tabloom.managers values ($1, $2, $3, $4)', [owner.database, next.id, table.name, oid])
        // 接手的人也有時間準備。
        await tx.query('update tabloom.drafts set since = now(), mailed = 0 where database_id = $1 and table_name = $2', [owner.database, table.name])
      }
    })
    for (const { oid, next, was } of plan) if (was?.id !== next.id && next.id !== owner.user) await this.tell(owner.database, oid, next.id, was?.email ?? null)
    return changed
  }

  /** 停用一個人之前，先讓系統管理員知道他負責什麼；只說他自己看得到的表格名稱。 */
  duties(user: string, viewer: string) { return dutiesOf(this.#db, [user], viewer) }

  /**
   * 每小時一次：有人離開、還沒換人負責的，寄信給能決定的人，同一件只寄一次。
   * 表格由管理者決定；管理者自己不在了，由代理人接手，沒有代理人就請系統管理員處理，不寫表格的名稱。
   */
  async remind(send: (email: string, database: string, message: (link: string) => Message) => Promise<void>) {
    const { rows } = await this.#db.query<{ database: string; name: string; owner: string; manager: string; active: boolean; deputy: string | null; tables: string[] }>(
      `select d.id::text as database, d.name, d.owner_id::text as owner, o.email as manager, o.active,
              (select u.id::text from tabloom.users u join tabloom.members m on m.user_id = u.id and m.database_id = d.id where u.id = d.deputy_id and u.active) as deputy,
              array(select a.table_name from (${ASSIGNED}) a where a.database_id = d.id and not a.here and a.user_id <> d.owner_id order by 1) as tables
         from tabloom.databases d join tabloom.users o on o.id = d.owner_id where d.state = 'active'`)
    // 已經處理好的，之後又發生才會再寄。
    const over = rows.map((d) => ({ database: d.database, keys: [d.active && 'left:owner', !d.tables.length && 'left:tables'].filter((k) => k !== false) }))
    for (const o of over) await this.#db.query('delete from tabloom.prefs where database_id = $1 and key = any($2)', [o.database, o.keys])
    for (const d of rows) {
      if (!d.active) {
        const to = d.deputy ? [d.deputy] : (await this.#db.query<{ id: string }>('select id::text from tabloom.users where admin and active')).rows.map((u) => u.id)
        for (const user of to) await this.#once(d.database, user, 'left:owner', [d.owner], send, (link) => ({
          title: `「${d.name}」要有人接手`, lines: [{ note: `負責人 ${d.manager} 的帳號已經停用。` }],
          more: d.deputy ? '你是代理人。打開 tabloom，最上面會問你要不要接手。' : '他沒有指定代理人。請先到「使用者」恢復他的帳號，把資料庫交給別人，再停用。', link: { text: '打開 tabloom', url: link },
        }))
      } else if (d.tables.length) {
        await this.#once(d.database, d.owner, 'left:tables', d.tables, send, (link) => ({
          title: `「${d.name}」有 ${d.tables.length} 張表要換人負責`, lines: d.tables.slice(0, 20).map((text) => ({ text, note: '原本負責的人離開了' })),
          more: '打開 tabloom，在「要處理的」裡選由誰接手。換人之前，先由你負責。', link: { text: '打開 tabloom', url: link },
        }))
      }
    }
  }

  /** 有新的才寄。先記下來再寄，同時有兩個 tabloom 在執行時才不會寄兩次；寄不出去就下次再試。 */
  async #once(database: string, user: string, key: string, what: string[], send: Parameters<Handoff['remind']>[0], message: (link: string) => Message) {
    const { rows: [saved] } = await this.#db.query<{ value: string[] }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [database, user, key])
    if (what.every((w) => saved?.value.includes(w))) {
      // 處理好的拿掉，之後又發生才會再寄。
      if (saved && saved.value.length > what.length) await this.#save({ database, user }, key, what)
      return
    }
    const { rowCount } = await this.#db.query(`insert into tabloom.prefs as p (database_id, user_id, key, value) values ($1, $2, $3, $4) on conflict (database_id, user_id, key) do update set value = excluded.value, at = now() where p.value = $5::jsonb`,
      [database, user, key, JSON.stringify(what), JSON.stringify(saved?.value ?? null)])
    if (!rowCount) return
    const { rows: [u] } = await this.#db.query<{ email: string }>('select email from tabloom.users where id = $1', [user])
    await send(u!.email, database, message).catch(async (e: Error) => {
      console.error(`沒有寄出要換人負責的提醒：${e.message}`)
      if (saved) await this.#save({ database, user }, key, saved.value)
      else await this.#db.query('delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [database, user, key])
    })
  }
}
