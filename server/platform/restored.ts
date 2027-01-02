// 還原備份之後，備份那時還有、還原前已經收回的權限、帳號與金鑰先不恢復，由管理者勾選才恢復。
// 說明見 docs/notes/platform.md 的「還原後的權限」。
import { isDeepStrictEqual as same } from 'node:util'
import type pg from 'pg'
import type { Held, HeldKind, RestoredPage } from '../../shared/platform/restored.ts'
import type { DbState } from '../../shared/database/registry.ts'
import type { Access, Filter, RowLimit } from '../../shared/types.ts'
import { transaction, restructure, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Auth } from '../account/auth.ts'
import type { Databases } from '../database/databases.ts'
import { settle } from '../access/drafts.ts'
import { sealAccounts } from '../access/sealing.ts'
import { syncGates } from '../access/gates.ts'
import { cover, coveredIn, coverNew, know } from '../access/grades.ts'
import { tableOids } from '../row/trash.ts'
import { applyLimit } from '../access/limits.ts'
import { attempt } from '../access/past.ts'
import { because } from '../access/trail.ts'
import { Catalog } from '../table/catalog.ts'
import { GROUP, type Meta } from '../table/meta.ts'

/** 還原前後要比對的設定。新的設定表要不要加進來，test/restored.test.ts 會問。 */
export const COMPARED = ['users', 'invites', 'groups', 'group_members', 'members', 'blocked', 'shares', 'limits', 'managers', 'databases', 'drafts', 'gates', 'keys', 'accounts', 'programs',
  'program_tables', 'member_keys', 'feedback_keys', 'feedback_sorter', 'hooks', 'automations', 'teams', 'deliveries', 'skill_readers', 'graded', 'grade_policy', 'checks', 'renames'] as const

// access_now 另外帶著 closed（哪幾張表不給哪些帳號）與 sealed（哪幾欄是機密），兩樣都記在表格的設定裡；skills 只有 AI 步驟還有沒有在用，不帶內容。每個資料庫帳號都讀得到函式的內容，所以說明寫在這裡。
/** 用 applyOnce 執行，要在建立設定表之後。restored_now 由還原的程式寫進剛換上的備份，now 是空的表示沒有還原前的可以比。 */
export const RESTORED = `
    create table if not exists tabloom.renames (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null, field_name text, name text not null,
      at timestamptz not null default now()
    );
    create table if not exists tabloom.restored_now (at timestamptz not null default now(), now jsonb);
    create table if not exists tabloom.restores (
      id bigint generated always as identity primary key,
      at timestamptz not null, compared boolean not null,
      -- 全部整理好之後清掉。
      now jsonb,
      seen_at timestamptz
    );
    create table if not exists tabloom.withheld (
      id bigint generated always as identity primary key,
      restore_id bigint not null references tabloom.restores on delete cascade,
      kind text not null, item text not null,
      database_id bigint references tabloom.databases on delete cascade,
      who text not null, about text not null default '', saved jsonb not null default '{}',
      done_at timestamptz, given boolean, by_id bigint references tabloom.users on delete set null
    );
    create unique index if not exists withheld_once on tabloom.withheld (restore_id, kind, item, coalesce(database_id, 0));
    create or replace function tabloom.access_now() returns jsonb language plpgsql stable set search_path = pg_catalog, pg_temp as $f$
    declare found jsonb := jsonb_build_object('system', (select system_identifier::text from pg_control_system())); t text; list jsonb;
    begin
      foreach t in array array[${COMPARED.map((t) => `'${t}'`).join(', ')}] loop
        execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''password_encrypted''), ''[]'') from tabloom.%I x', t) into list;
        found := found || jsonb_build_object(t, list);
      end loop;
      return found || jsonb_build_object('closed', (select coalesce(jsonb_agg(jsonb_build_object('database_id', v.database_id, 'table_name', v.table_name, 'who', v.config -> 'closed')), '[]')
        from tabloom.views v where v.kind = 'base' and jsonb_array_length(coalesce(v.config -> 'closed', '[]')) > 0),
        'sealed', (select coalesce(jsonb_agg(jsonb_build_object('database_id', v.database_id, 'table_name', v.table_name, 'fields', v.config -> 'sealed')), '[]')
        from tabloom.views v where v.kind = 'base' and jsonb_array_length(coalesce(v.config -> 'sealed', '[]')) > 0),
        'skills', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'state', s.state, 'gone', s.gone_at is not null)), '[]') from tabloom.skills s));
    end $f$;
`

type Row = Record<string, any>
/** done 是已經整理好的資料庫與「people」；再試時不重做，管理者在這之間恢復的才不會又被收回。 */
type Saved = Record<(typeof COMPARED)[number], Row[]> & { system: string; closed: Row[]; sealed: Row[]; skills: Row[]; done?: string[] }
const rank = (access: Access) => ({ view: 1, edit: 2 })[access], STATES: Record<DbState, number> = { active: 0, readonly: 1, archived: 2 }
const HIDDEN: RowLimit = { match: 'all', filters: [], hidden: true }
const NONE: RowLimit = { match: 'all', filters: [] }
const moment = (at: string | null) => (at === null ? null : Date.parse(at))
const byId = (rows: Row[]) => new Map(rows.map((r) => [String(r.id), r]))
const sooner = (a: string | null, b: string | null) => a !== null && (b === null || Date.parse(a) < Date.parse(b))

/** 備份之後改過名的表格與欄位，換回備份那時的名稱。 */
export function asBefore(renames: Row[], database: string, table: string, limit: RowLimit): [string, RowLimit] {
  const swap = (from: string, to: string) => {
    const field = (f: string) => (f === from ? to : f)
    const filters = limit.filters.map((f): Filter => ({ ...f, field: field(f.field), ...(f.than && { than: { ...f.than, field: field(f.than.field) } }) }))
    limit = { ...limit, filters, ...(limit.columns && { columns: Object.fromEntries(Object.entries(limit.columns).map(([k, v]) => [field(k), v])) }) }
  }
  for (const r of renames.filter((x) => String(x.database_id) === database).toSorted((a, b) => b.id - a.id)) {
    if (r.field_name === null) { if (r.name === table) table = r.table_name } else if (r.table_name === table) swap(r.name, r.field_name)
  }
  return [table, limit]
}

interface Item { kind: HeldKind; item: string; database?: string; who: string; about?: string; saved?: object }
const LINKS = ['keys', 'accounts', 'programs'] as const
const KIND = { keys: 'key', accounts: 'account', programs: 'program' } as const
const TABLE: Partial<Record<HeldKind, (typeof LINKS)[number]>> = { key: 'keys', account: 'accounts', program: 'programs' }

export class Restored {
  readonly #db: pg.Pool
  readonly #auth: Auth
  readonly #databases: Databases
  readonly #metaOf: (settings: Db, db: string, user: string) => Meta
  constructor(db: pg.Pool, auth: Auth, databases: Databases, metaOf: (settings: Db, db: string, user: string) => Meta) {
    this.#db = db; this.#auth = auth; this.#databases = databases; this.#metaOf = metaOf
  }

  // ---- 剛還原：先收好，才讓人進來 ----

  /** 啟動時、開始接受要求之前執行；連不上而沒有整理好的資料庫先關著，之後每分鐘再試。 */
  async settle() {
    await transaction(this.#db, async (tx) => {
      // 還沒整理好又還原一次時，只看最後一次。
      const { rows: [r] } = await tx.query(`with taken as (delete from tabloom.restored_now returning *)
        insert into tabloom.restores (at, compared, now) select at, coalesce(now ->> 'system' = (select system_identifier::text from pg_control_system()), false), coalesce(now, '{}') from taken order by at desc limit 1 returning id`)
      if (r) await tx.query('delete from tabloom.restores where id <> $1', [r.id])
    })
    const { rows: [r] } = await this.#db.query<{ id: string; compared: boolean; now: Saved }>('select id::text, compared, now from tabloom.restores where now is not null order by id desc limit 1')
    if (!r) return
    // 整理到一半時更新了版本，舊的裡面沒有後來才比的。
    for (const t of [...COMPARED, 'skills'] as const) r.now[t] ??= []
    const done = async (what: string) => { await this.#db.query(`update tabloom.restores set now = jsonb_set(now, '{done}', coalesce(now -> 'done', '[]') || to_jsonb($2::text)) where id = $1`, [r.id, what]) }
    const before = new Set(r.now.done), { rows } = await this.#db.query<{ id: string }>('select id::text from tabloom.databases')
    const left = rows.map((d) => d.id).filter((id) => !before.has(id))
    for (const id of left) this.#databases.unsettled.add(id)
    await this.#databases.settling(() => because('restore', async () => {
      if (!before.has('people')) {
        await (r.compared ? this.#people(r.id, r.now) : this.#afresh())
        await done('people')
      }
      await this.#databases.sync({})
      await Promise.all(left.map(async (id) => {
        try {
          await (r.compared ? this.#database(r.id, r.now, id) : this.#stop(r.id, id))
          await done(id)
          this.#databases.unsettled.delete(id)
        } catch (e) { console.error(`還原後有一個資料庫的權限還沒有整理好，先不開放，稍後再試：${(e as Error).message}`) }
      }))
    }, null))
    if (!this.#databases.unsettled.size) await this.#db.query('update tabloom.restores set now = null where id = $1', [r.id])
  }

  /** 先記下再收，中途停下來時才不會收了卻沒有人知道。 */
  async #hold(restore: string, { kind, item, database, who, about = '', saved = {} }: Item) {
    await this.#db.query('insert into tabloom.withheld (restore_id, kind, item, database_id, who, about, saved) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing', [restore, kind, item, database ?? null, who, about, JSON.stringify(saved)])
  }

  /** 和某一個資料庫無關的：帳號、群組、邀請。 */
  async #people(restore: string, now: Saved) {
    const all = async (table: string) => (await this.#db.query<{ r: Row }>(`select to_jsonb(t) as r from tabloom.${table} t`)).rows.map((x) => x.r)
    const then = byId(now.users), users = await all('users'), emails = new Map(users.map((u) => [u.id, u.email as string]))
    // 密碼、公司帳號與部門照還原前的，不然換掉的密碼又能用。
    await this.#db.query(`update tabloom.users u set password_hash = n.password_hash, oidc_issuer = n.oidc_issuer, oidc_subject = n.oidc_subject, company_groups = n.company_groups, company_at = n.company_at,
        company_held = n.company_held, held_at = n.held_at, display = u.display - '{ai,aiAuto}'::text[] || jsonb_strip_nulls(jsonb_build_object('ai', n.display -> 'ai', 'aiAuto', n.display -> 'aiAuto'))
      from jsonb_populate_recordset(null::tabloom.users, $1) n where n.id = u.id`, [JSON.stringify(now.users)])
    const lose = (u: Row, what: 'admin' | 'active') => u[what] && !then.get(String(u.id))?.[what]
    // 每一位系統管理員都會被停用時，沒有人能決定，所以照備份。
    const stays = users.some((u) => u.admin && u.active && !lose(u, 'admin') && !lose(u, 'active'))
    for (const u of users) {
      const sole = u.admin && u.active && !stays
      if (lose(u, 'active') && !sole) { await this.#hold(restore, { kind: 'user', item: String(u.id), who: u.email }); await this.#auth.setActive(String(u.id), false) }
      if (lose(u, 'admin') && !sole) { await this.#hold(restore, { kind: 'admin', item: String(u.id), who: u.email }); await this.#auth.setAdmin(String(u.id), false) }
    }
    const groups = byId(await all('groups'))
    for (const g of groups.values()) { const n = byId(now.groups).get(String(g.id)); if (n && n.claim !== g.claim) await this.#db.query('update tabloom.groups set claim = $2 where id = $1', [g.id, n.claim]) }
    const inside = new Map(now.group_members.map((m) => [`${m.group_id}/${m.user_id}`, m]))
    for (const m of await all('group_members')) {
      const item = `${m.group_id}/${m.user_id}`, n = inside.get(item)
      if (!n) {
        await this.#hold(restore, { kind: 'group', item, who: emails.get(m.user_id) ?? '', about: groups.get(String(m.group_id))?.name, saved: m })
        await this.#db.query('delete from tabloom.group_members where group_id = $1 and user_id = $2', [m.group_id, m.user_id])
      } else if (sooner(n.until, m.until)) await this.#db.query('update tabloom.group_members set until = $3 where group_id = $1 and user_id = $2', [m.group_id, m.user_id, n.until])
    }
    // 邀請、個人的 AI 金鑰與送意見的金鑰照還原前的；刪掉的不列出來，要用時本人再開一把。
    const kept = (table: string, on = 'id') => this.#db.query(`delete from tabloom.${table} t where not exists (select from jsonb_populate_recordset(null::tabloom.${table}, $1) n where n.${on} = t.${on})`, [JSON.stringify(now[table as 'invites'])])
    await kept('invites', 'token_hash'); await kept('member_keys'); await kept('feedback_keys'); await kept('feedback_sorter', 'user_id')
    await this.#db.query(`update tabloom.member_keys k set token_hash = n.token_hash, tables = n.tables, can_write = k.can_write and n.can_write, can_create = k.can_create and n.can_create, confirm_writes = k.confirm_writes or n.confirm_writes, expires_at = least(k.expires_at, n.expires_at)
      from jsonb_populate_recordset(null::tabloom.member_keys, $1) n where n.id = k.id`, [JSON.stringify(now.member_keys)])
    await this.#db.query(`delete from tabloom.skill_readers r where not exists (select from jsonb_populate_recordset(null::tabloom.skill_readers, $1) n where n.skill_id = r.skill_id and n.user_id = r.user_id)`, [JSON.stringify(now.skill_readers)])
    // 備份之後刪掉的步驟，內容回得來，但先停用、也不再分享；停用或改回試用的照還原前的。
    const gone = now.skills.filter((s) => s.gone).map((s) => s.id), kind = (state: string) => now.skills.filter((s) => !s.gone && s.state === state).map((s) => s.id)
    await this.#db.query(`update tabloom.skills set state = 'off' where gone_at is null and (id = any($1) or not id = any($2))`, [[...gone, ...kind('off')], now.skills.map((s) => s.id)])
    await this.#db.query(`update tabloom.skills set state = 'trial' where gone_at is null and state = 'on' and id = any($1)`, [kind('trial')])
    await this.#db.query('delete from tabloom.skill_readers where skill_id = any($1)', [gone])
    await this.#db.query(`update tabloom.skill_readers r set state = 'off' from jsonb_populate_recordset(null::tabloom.skill_readers, $1) n where n.skill_id = r.skill_id and n.user_id = r.user_id and n.state = 'off'`, [JSON.stringify(now.skill_readers)])
    // 全公司怎麼判斷敏感欄位，照還原前的；要在整理各個資料庫之前，恢復時才會照它收。
    await this.#db.query('delete from tabloom.grade_policy')
    await this.#db.query(`insert into tabloom.grade_policy (policy, by_id, at) select n.policy, (select id from tabloom.users where id = n.by_id), n.at from jsonb_populate_recordset(null::tabloom.grade_policy, $1) n`, [JSON.stringify(now.grade_policy)])
    await this.#db.query(`insert into tabloom.blocked select n.database_id, n.user_id from jsonb_populate_recordset(null::tabloom.blocked, $1) n join tabloom.databases d on d.id = n.database_id join tabloom.users u on u.id = n.user_id on conflict do nothing`, [JSON.stringify(now.blocked)])
  }

  /** 還原到別的地方，沒有還原前的可以比：人的權限照備份並提醒，金鑰與往外送的先停。 */
  async #afresh() { await this.#db.query('delete from tabloom.member_keys; delete from tabloom.feedback_keys; delete from tabloom.invites; delete from tabloom.feedback_sorter') }

  async #stop(restore: string, id: string) {
    await this.#pause(restore, id, () => 'new')
    await this.#sending(restore, id, null)
    await this.#databases.accountsAgain(id)
  }

  async #rows(table: string, id: string) { return (await this.#db.query<{ r: Row }>(`select to_jsonb(t) as r from tabloom.${table} t where database_id = $1`, [id])).rows.map((x) => x.r) }

  /** 用管理者的連線同時改設定與資料庫；封存的也一樣。 */
  async #change<T>(id: string, run: (tx: pg.PoolClient, cat: Catalog, settings: pg.PoolClient) => Promise<T>) {
    const { pool, schema, user } = await this.#databases.keeper(id)
    return transaction(this.#db, (settings) => restructure(pool, async (tx) => {
      const done = await run(tx, await Catalog.load(tx, schema, this.#metaOf(settings, id, user), null, true), settings)
      await syncGates(tx, settings, id, schema)
      return done
    }))
  }

  async #database(restore: string, now: Saved, id: string) {
    const db = this.#db, databases = this.#databases, mine = (rows: Row[]) => rows.filter((r) => String(r.database_id) === id)
    const { rows: [d] } = await db.query<{ name: string; owner: string; state: DbState }>('select name, owner_id::text as owner, state from tabloom.databases where id = $1', [id])
    if (!d) return
    const then = now.databases.find((x) => String(x.id) === id), users = byId((await db.query('select id::text, email, active from tabloom.users')).rows)
    const hold = (x: Omit<Item, 'database'>) => this.#hold(restore, { ...x, database: id })

    // 不必連到使用者的資料庫的先做，連不上時也已經停了。
    const scope = (rows: Row[], program: unknown) => rows.filter((x) => x.program_id === program).map(({ table_name, match, fields }) => ({ table_name, match, fields })).toSorted((a, b) => (a.table_name < b.table_name ? -1 : 1))
    const allowed = await this.#rows('program_tables', id), moved = await this.#moved(id, now)
    const shut = (await db.query<Row>(`select table_name, config -> 'closed' as who from tabloom.views where database_id = $1 and kind = 'base' and jsonb_array_length(coalesce(config -> 'closed', '[]')) > 0`, [id])).rows
    const closed = (rows: Row[], account: unknown) => rows.filter((v) => v.who.includes(`account:${account}`)).map((v) => v.table_name)
    await this.#pause(restore, id, (table, r) => {
      const n = now[table].find((x) => x.id === r.id)
      if (!n) return 'gone'
      // 換過範圍或密碼的，備份裡是舊的範圍與舊的密碼。
      const less = table === 'accounts' && (n.access !== r.access || closed(mine(now.closed), r.id).some((t) => !closed(shut, r.id).includes(moved(t)[0])))
      const changed = less || moment(n.changed_at) !== moment(r.changed_at) || (table === 'keys' && !same(n.limits, r.limits)) || (table === 'programs' && !same(scope(now.program_tables, r.id), scope(allowed, r.id)))
      return changed ? 'changed' : null
    })
    await this.#links(now)
    await this.#sending(restore, id, now)
    if (!then) {
      await hold({ kind: 'database', item: id, who: d.name, saved: { state: d.state } })
      if (d.state !== 'archived') await this.#archive(id, d.owner, d.state, 'archived')
      return
    }
    if (STATES[then.state as DbState] > STATES[d.state]) await this.#archive(id, d.owner, d.state, then.state)
    else await databases.accountsAgain(id)
    await db.query('update tabloom.databases d set deputy_id = (select id from tabloom.users where id = $2) where id = $1 and deputy_id is distinct from $2', [id, then.deputy_id])

    // 換過管理者：先換回還原前的那一位，原本的再照一般成員比。
    let owner = d.owner
    if (String(then.owner_id) !== owner) {
      const to = users.get(String(then.owner_id))
      try {
        if (!to) throw new UserError('備份裡還沒有這個人。')
        if (!(await this.#rows('members', id)).some((m) => String(m.user_id) === to.id)) await databases.share(id, owner, { id: to.id, email: to.email }, 'edit')
        await databases.handOver(id, owner, to.id)
        owner = to.id
      } catch (e) {
        console.error(`還原後換不回原本的管理者：${(e as Error).message}`)
        await hold({ kind: 'owner', item: id, who: to?.email ?? String((now.users.find((u) => u.id === then.owner_id))?.email ?? '') })
      }
    }

    const shares = byId(now.shares), groups = byId((await db.query('select id::text, name from tabloom.groups')).rows)
    for (const s of await this.#rows('shares', id)) {
      const n = shares.get(String(s.id)), who = groups.get(String(s.group_id))?.name ?? '', saved = { group: String(s.group_id), access: s.access }
      if (!n) { await hold({ kind: 'share', item: String(s.id), who, about: 'gone', saved }); await databases.dropShare(id, String(s.id)) }
      else if (rank(n.access) < rank(s.access)) { await hold({ kind: 'share', item: String(s.id), who, about: s.access, saved: { ...saved, share: String(s.id) } }); await databases.setShare(id, owner, String(s.id), n.access) }
    }
    await this.#db.query(`update tabloom.shares s set asked_at = n.asked_at, asked_mail = n.asked_mail from jsonb_populate_recordset(null::tabloom.shares, $2) n where n.id = s.id and s.database_id = $1`, [id, JSON.stringify(mine(now.shares))])
    await databases.sync({ database: id })
    const members = new Map(mine(now.members).map((m) => [String(m.user_id), m]))
    for (const m of await this.#rows('members', id)) {
      const user = String(m.user_id), email = String(users.get(user)?.email ?? ''), n = members.get(user)
      if (user === owner) continue
      if (m.share_id !== null) {
        // 還原前已經從群組改成個別設定，照那時的。
        if (n && n.share_id === null && n.access) await databases.share(id, owner, { id: user, email }, n.access as Access, { until: n.until })
        continue
      }
      const saved = { access: m.access, until: m.until }
      if (!n) { await hold({ kind: 'member', item: user, who: email, about: 'gone', saved }); await databases.removeMember(id, owner, user) }
      else if (n.share_id !== null) await databases.followGroup(id, owner, user).catch(() => databases.removeMember(id, owner, user))
      else {
        if (m.access && n.access && rank(n.access) < rank(m.access)) { await hold({ kind: 'member', item: user, who: email, about: m.access, saved }); await databases.setAccess(id, owner, user, n.access as Access) }
        if (sooner(n.until, m.until)) await db.query('update tabloom.members set until = $3 where database_id = $1 and user_id = $2', [id, user, n.until])
      }
    }
    // 調部門後等負責人確認的，期限照還原前的；要在上面改完權限之後，因為改權限就算確認過。
    await db.query(`update tabloom.members m set kept_at = n.kept_at, asked_at = n.asked_at, asked_why = n.asked_why, asked_mail = n.asked_mail
      from jsonb_populate_recordset(null::tabloom.members, $2) n where n.user_id = m.user_id and m.database_id = $1 and m.share_id is null and n.share_id is null`, [id, JSON.stringify(mine(now.members))])
    await this.#grades(id, now)
    await this.#tables(restore, id, now)
    // 群組的限制改過之後，同時在好幾組的人要重新照比較嚴的那一組。
    await databases.sync({ database: id })
  }

  /** 還原前的表格與條件，換成備份那時的名稱。 */
  async #moved(id: string, now: Saved) {
    const had = new Set((await this.#rows('renames', id)).map((r) => r.id)), renames = now.renames.filter((r) => String(r.database_id) === id && !had.has(r.id))
    return (table: string, limit: RowLimit = NONE) => asBefore(renames, id, table, limit)
  }

  /** 負責的人決定過要收起來的敏感欄位，只會更嚴，所以不用問。 */
  async #grades(id: string, now: Saved) {
    const fields = now.renames.filter((r) => String(r.database_id) === id && r.field_name !== null), had = new Set((await this.#rows('renames', id)).map((r) => r.id)), strict = ['open', 'mask', 'hide']
    const was = new Map((await this.#rows('graded', id)).map((g) => [`${g.table_oid}/${g.field_name}`, g.level as string]))
    for (const g of now.graded.filter((x) => String(x.database_id) === id)) {
      // 表名可能也改過，只知道編號，所以同名的欄位改過名時都往回找；多收一欄沒有關係，少收才有。
      const names = new Set<string>([g.field_name])
      for (const r of fields.filter((x) => !had.has(x.id)).toSorted((a, b) => b.id - a.id)) if (names.has(r.name)) names.add(r.field_name)
      for (const name of names) {
        if (strict.indexOf(g.level) <= strict.indexOf(was.get(`${g.table_oid}/${name}`) ?? 'open')) continue
        await this.#db.query(`insert into tabloom.graded (database_id, table_oid, field_name, level, by_id) values ($1, $2, $3, $4, (select id from tabloom.users where id = $5))
          on conflict (database_id, table_oid, field_name) do update set level = excluded.level, by_id = excluded.by_id, at = now()`, [id, g.table_oid, name, g.level, g.by_id])
      }
    }
  }

  /** 每張表的限制、草稿、負責的人與改之前要先問誰。 */
  async #tables(restore: string, id: string, now: Saved) {
    const mine = (rows: Row[]) => rows.filter((r) => String(r.database_id) === id)
    const before = await this.#moved(id, now)
    const wanted = [...mine(now.limits).map((l) => [String(l.user_id), l.table_name, l.config]), ...mine(now.shares).flatMap((s) => Object.entries(s.limits).map(([t, l]) => [`group:${s.id}`, t, l]))] as [string, string, RowLimit][]
    const keepers = new Set(mine(now.managers).map((m) => `${m.user_id}/${m.table_oid}`))
    const { rows: gone } = await this.#db.query<{ table_name: string }>(`delete from tabloom.managers where database_id = $1 and not user_id || '/' || table_oid = any($2) returning table_name`, [id, [...keepers]])
    // 表的負責人也能決定給誰看、同意修改，所以照還原前的；約定多久確認一次的留著。
    const duty = new Map(mine(now.checks).map((c) => [before(c.table_name)[0], c])), lead = new Map(mine(now.managers).map((m) => [before(m.table_name)[0], m.user_id]))
    const put = (table: string, user: unknown) => this.#db.query('update tabloom.checks set user_id = (select id from tabloom.users where id = $3) where database_id = $1 and table_name = $2', [id, table, user ?? null])
    const checks = new Set((await this.#rows('checks', id)).map((c) => c.table_name as string)), fresh = [...duty].filter(([t]) => !checks.has(t))
    for (const t of checks) await put(t, duty.has(t) ? duty.get(t)!.user_id : lead.get(t))
    if (!wanted.length && !gone.length && !fresh.length && !mine(now.drafts).length && !mine(now.gates).length && !mine(now.sealed).length) return
    const held: Omit<Item, 'database'>[] = []
    await this.#change(id, async (tx, cat, settings) => {
      const roles = new Map((await cat.meta.roles()).map((r) => [r.user, r])), known = (name: string) => cat.tables.find((t) => t.name === name)
      for (const [t, c] of fresh) if (known(t)) await settings.query('insert into tabloom.checks (database_id, table_name, every, user_id) values ($1, $2, $3, (select id from tabloom.users where id = $4))', [id, t, c.every, c.user_id])
      for (const g of mine(now.gates)) {
        const [table] = before(g.table_name)
        if (!known(table)) continue
        // 改之前要先問的照還原前的；這個資料庫有欄位改過名時對不起來，所以整張都先問。
        const moved = mine(now.renames).some((r) => r.field_name !== null)
        await settings.query('insert into tabloom.gates (database_id, table_name, config) values ($1, $2, $3) on conflict (database_id, table_name) do update set config = excluded.config', [id, table, JSON.stringify(moved ? { ...g.config, fields: 'all' } : g.config)])
      }
      // 機密的標記只補回、不取消；要取消的，負責的人自己決定。
      for (const s of mine(now.sealed)) {
        const [table, { columns = {} }] = before(s.table_name, { ...NONE, columns: Object.fromEntries(s.fields.map((f: string) => [f, 'hide'])) }), t = known(table)
        const missing = t?.fields.filter((f) => f.name in columns && f.sealed !== 'own') ?? []
        for (const f of missing) await cat.meta.saveSealed(table, f.name, true)
        if (missing.length) await sealAccounts(tx, cat, t!)
      }
      const drafts = await cat.meta.drafts()
      for (const n of mine(now.drafts)) {
        const [table] = before(n.table_name), was = drafts.find((x) => x.name === table)
        if (!known(table)) continue
        if (was) {
          const guests = was.guests.filter((g) => n.guests.includes(g))
          if (guests.length < was.guests.length) { await cat.meta.setGuests(table, guests); await settle(tx, cat, [table]) }
          continue
        }
        held.push({ kind: 'draft', item: table, who: table })
        const maker = (await settings.query<{ id: string }>('select id::text from tabloom.users where id = $1', [n.user_id])).rows[0]?.id ?? await this.#databases.owner(id)
        await this.#databases.setStage(tx, cat, [table], { user: maker, guests: n.guests })
      }
      for (const [to, name, limit] of wanted) {
        const member = roles.get(to), [table, next] = before(name, limit), t = known(table)
        if (!member || !t) continue
        const was = (await cat.meta.savedLimits(table)).find((l) => l.user === to)?.limit
        if (was?.hidden || same(was, next)) continue
        // 對群組收起來的欄位（敏感的多半是這樣收的）只補回、不問，要打開到「誰看得到」；其他的範圍才問，恢復時這些欄位照樣收著。
        const kept = (to.startsWith(GROUP) && cover(was, next.columns ?? {})) || was
        if (!same(kept, next)) held.push({ kind: 'limit', item: `${to}/${table}`, who: member.email, about: table, saved: { to, table, limit: kept ?? NONE } })
        await cat.meta.saveLimit(table, to, next)
        if (await attempt(tx, () => applyLimit(tx, cat, t, next, member))) continue
        // 對不起來的條件，整張先藏起來。
        await cat.meta.saveLimit(table, to, HIDDEN)
        await applyLimit(tx, cat, t, HIDDEN, member)
      }
      // 和收回在同一個交易裡記下，兩件事才會一起成功。
      for (const x of held) await settings.query('insert into tabloom.withheld (restore_id, kind, item, database_id, who, about, saved) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing', [restore, x.kind, x.item, id, x.who, x.about ?? '', JSON.stringify(x.saved ?? {})])
    })
  }

  async #archive(id: string, owner: string, from: DbState, to: DbState) {
    const left = await this.#databases.setState(id, owner, from, to, async () => {})
    if (left.length) throw new Error('給其他程式的帳號還沒有停')
  }

  /** 金鑰、程式金鑰與資料庫帳號；how 說明為什麼要先停。 */
  async #pause(restore: string, id: string, how: (table: (typeof LINKS)[number], row: Row) => string | null) {
    for (const table of LINKS) for (const r of await this.#rows(table, id)) {
      const about = r.paused_at === null && how(table, r)
      if (!about) continue
      await this.#hold(restore, { kind: KIND[table], item: String(r.id), database: id, who: r.name, about })
      await this.#db.query(`update tabloom.${table} set paused_at = now(), paused_by = null, old_hash = null, old_until = null where id = $1`, [r.id])
    }
  }
  /** 沒有刪的照還原前的：換過的金鑰、期限，以及已經停用的。 */
  async #links(now: Saved) {
    for (const table of LINKS) await this.#db.query(`update tabloom.${table} t set ${table === 'accounts' ? '' : 'token_hash = n.token_hash, '}old_hash = n.old_hash, old_until = n.old_until, handed = n.handed, term = n.term, expires_at = n.expires_at,
      paused_at = coalesce(t.paused_at, n.paused_at), paused_by = coalesce(t.paused_by, (select id from tabloom.users where id = n.paused_by))
      from jsonb_populate_recordset(null::tabloom.${table}, $1) n where n.id = t.id`, [JSON.stringify(now[table])])
  }

  /** 會送到外面的：通知其他系統的自動化，與定時送出的報告、圖表。now 是 null 時全部先停。 */
  async #sending(restore: string, id: string, now: Saved | null) {
    const { rows } = await this.#db.query<{ id: string; name: string; active: boolean; host: string }>('select a.id::text, a.name, a.active, h.host from tabloom.automations a join tabloom.hooks h on h.automation_id = a.id where a.database_id = $1', [id])
    const about = now ? 'gone' : 'new', find = (list: Row[], on: string, key: unknown) => list.find((x) => String(x[on]) === String(key))
    for (const a of rows) {
      const n = now && find(now.automations, 'id', a.id), hook = now && find(now.hooks, 'automation_id', a.id)
      if (a.active && !(n && hook)) await this.#hold(restore, { kind: 'hook', item: a.id, database: id, who: a.name, about })
      if (a.active && !(n?.active && hook)) {
        await this.#db.query('update tabloom.automations set active = false where id = $1', [a.id])
        // 備份那時排著還沒送的也不送。
        await this.#db.query('delete from tabloom.hook_sends where automation_id = $1', [a.id])
      }
      if (hook) await this.#db.query('update tabloom.hooks h set url = n.url, host = n.host, secret = n.secret from jsonb_populate_record(null::tabloom.hooks, $1) n where h.automation_id = n.automation_id', [JSON.stringify(hook)])
    }
    const mails = `select to_jsonb(d) as r, v.name, 'deliveries' as table from tabloom.deliveries d left join tabloom.views v on v.id = d.view_id where d.database_id = $1
      union all select to_jsonb(t), v.name, 'teams' from tabloom.teams t join tabloom.views v on v.id = t.view_id where v.database_id = $1`
    for (const { r, name, table } of (await this.#db.query<{ r: Row; name: string | null; table: 'deliveries' | 'teams' }>(mails, [id])).rows) {
      const key = table === 'teams' ? 'view_id' : 'id', n = now && find(now[table], key, r[key])
      // 換過要送到哪裡的，照還原前的對象，只送給兩邊都有的人。
      if (n && n.url === r.url && n.channel_id === r.channel_id) {
        // 之後才取消「照管理者看得到的送」的，照樣取消。
        await this.#db.query(`update tabloom.${table} set whole = whole and $2 where ${key} = $1`, [r[key], n.whole])
        if (table === 'deliveries') await this.#db.query('update tabloom.deliveries set people = array(select unnest(people) intersect select unnest($2::bigint[])) where id = $1', [r.id, n.people])
        continue
      }
      await this.#hold(restore, { kind: 'mail', item: `${table}/${r[key]}`, database: id, who: name ?? '跨表報告', about: now ? (n ? 'changed' : 'gone') : 'new', saved: { table, row: r } })
      await this.#db.query(`delete from tabloom.${table} where ${key} = $1`, [r[key]])
    }
  }

  // ---- 之後：由管理者決定 ----

  /** 帳號、群組由系統管理員決定；資料庫裡的由那個資料庫的管理者決定，系統管理員也不能替自己開。 */
  async #mine(me: { id: string; admin: boolean }) {
    return (await this.#db.query<Held & { item: string; saved: Row }>(`select w.id::text, w.kind, w.item, w.who, w.about, w.saved, case when d.id is not null then json_build_object('id', d.id::text, 'name', d.name) end as database
      from tabloom.withheld w left join tabloom.databases d on d.id = w.database_id where w.done_at is null and case when w.database_id is null then $2 else d.owner_id = $1 end order by d.name nulls first, w.id`, [me.id, me.admin])).rows
  }
  async page(me: { id: string; admin: boolean }): Promise<RestoredPage> {
    const items = (await this.#mine(me)).map(({ id, kind, who, about, database }) => ({ id, kind, who, about, database }))
    const { rows: [r] } = await this.#db.query<{ at: string; compared: boolean; seen: boolean }>(`select to_json(at) #>> '{}' as at, compared, seen_at is not null as seen from tabloom.restores order by id desc limit 1`)
    const { rows: closed } = await this.#db.query<{ name: string }>('select name from tabloom.databases where id::text = any($1) and ($3 or owner_id = $2) order by name', [[...this.#databases.unsettled], me.id, me.admin])
    const tell = !!r && !r.compared && !r.seen && me.admin
    return { at: r && (items.length || closed.length || tell) ? r.at : null, compared: !tell, items, closed: closed.map((c) => c.name) }
  }

  /** give 是要恢復的，leave 是看過、不恢復的。一項做不到不影響其他項，原因一起回覆。 */
  async decide(me: { id: string; admin: boolean }, { give, leave, seen }: { give: string[]; leave: string[]; seen?: boolean }) {
    const mine = new Map((await this.#mine(me)).map((w) => [w.id, w]))
    if ([...give, ...leave].some((id) => !mine.has(id))) throw new UserError('有幾項剛才已經決定過了，請重新打開看看。', 409)
    const failed: { id: string; why: string }[] = []
    for (const id of new Set(give)) {
      const w = mine.get(id)!
      try {
        await because('restore', () => this.#give(w))
        await this.#done([id], true, me.id)
      } catch (e) {
        if (!(e instanceof UserError)) console.error(`還原後沒有恢復成功：${(e as Error).message}`)
        failed.push({ id, why: e instanceof UserError ? e.message : '現在做不到，請稍後再試。' })
      }
    }
    await this.#done(leave.filter((id) => !give.includes(id)), false, me.id)
    if (seen && me.admin) await this.#db.query('update tabloom.restores set seen_at = coalesce(seen_at, now())')
    return { failed }
  }
  async #done(ids: string[], given: boolean, by: string) { await this.#db.query('update tabloom.withheld set done_at = now(), given = $2, by_id = $3 where id = any($1) and done_at is null', [ids, given, by]) }

  async #give({ kind, item, saved, database }: Held & { item: string; saved: Row }) {
    const databases = this.#databases, db = this.#db, id = database?.id ?? '', table = TABLE[kind]
    if (kind === 'user') return void await this.#auth.setActive(item, true)
    if (kind === 'admin') return void await this.#auth.setAdmin(item, true)
    if (kind === 'group') {
      await db.query('insert into tabloom.group_members select (jsonb_populate_record(null::tabloom.group_members, $1)).* on conflict do nothing', [JSON.stringify(saved)])
      return void await databases.sync({ user: String(saved.user_id) })
    }
    if (kind === 'owner') return
    const owner = await databases.owner(id)
    if (kind === 'database') return void await databases.setState(id, owner, 'archived', saved.state, async () => {})
    if (kind === 'member') {
      const { rows: [u] } = await db.query<{ id: string; email: string }>('select id::text, email from tabloom.users where id = $1 and active', [item])
      if (!u) throw new UserError('這位同事的帳號已經停用，要先由系統管理員恢復。', 409)
      if (saved.until && Date.parse(saved.until) <= Date.now()) throw new UserError('備份那時的期限已經過了，請到「邀請同事、設定權限」重新加入。', 409)
      return void await databases.share(id, owner, u, saved.access, { until: saved.until })
    }
    if (kind === 'share') return void await (saved.share ? databases.setShare(id, owner, saved.share, saved.access) : databases.addShare(id, owner, saved.group, saved.access, []))
    if (kind === 'limit') {
      await this.#change(id, async (tx, cat, settings) => {
        const member = (await cat.meta.roles()).find((r) => r.user === saved.to)
        if (!member) throw new UserError('他現在不在這個資料庫，請先恢復他的權限。', 409)
        // 敏感的欄位和重新分享給群組時一樣，再收一次。
        const columns = saved.to.startsWith(GROUP) ? (await coveredIn(settings, tx, cat, id, member.access === 'view')).found.get(saved.table) : undefined
        const limit = cover(saved.limit, columns ?? {}) ?? saved.limit
        await cat.meta.saveLimit(saved.table, saved.to, limit)
        await applyLimit(tx, cat, cat.table(saved.table), limit, member)
      })
      return void await databases.sync({ database: id })
    }
    if (kind === 'draft') {
      // 這裡也不經過「變成正式」的畫面：看起來敏感、沒有人決定過的欄位，先對只能看的群組收起來。
      await this.#change(id, async (tx, cat) => {
        const table = cat.table(item)
        await databases.setStage(tx, cat, [item], null)
        const now = await Catalog.load(tx, cat.schema, cat.meta)
        await coverNew(tx, now, (to) => databases.memberOf(id, to), item, table.fields.map((f) => f.name))
        await know(cat.meta.db, tx, id, [...(await tableOids(tx, now, [now.table(item)])).values()])
      })
      return void await databases.sync({ database: id })
    }
    if (kind === 'hook') return void await db.query('update tabloom.automations set active = true where id = $1', [item])
    if (kind === 'mail') return void await db.query(`insert into tabloom.${saved.table === 'teams' ? 'teams' : 'deliveries'} overriding system value select (jsonb_populate_record(null::tabloom.${saved.table === 'teams' ? 'teams' : 'deliveries'}, $1)).* on conflict do nothing`, [JSON.stringify(saved.row)])
    if (table) {
      await db.query(`update tabloom.${table} set paused_at = null, paused_by = null where id = $1`, [item])
      if (table === 'accounts') await databases.accountsAgain(id)
    }
  }
}
