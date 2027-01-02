import { AsyncLocalStorage } from 'node:async_hooks'
import type { EveryoneShared } from '../../shared/database/registry.ts'
import type { Company, Readership } from '../access/audience.ts'
import { isDeepStrictEqual } from 'node:util'
import type { Credentials, Target } from '../../shared/database/api.ts'
export type { Credentials, Target }
import pg from 'pg'
import { createHash, randomBytes } from 'node:crypto'
import type { Access, AccessKey, AppAccount, AppConnection, Database, GroupShare, Member, MemberLimit, Members, RowLimit, Shared } from '../../shared/types.ts'
import { NEVER } from '../../shared/types.ts'
import { Budget } from '../budget.ts'
import { alwaysAsked, createPool, prepare, quote, restructure, transaction, type Db } from '../db.ts'
import { syncGates, TEAM } from '../access/gates.ts'
import { explainConnectError, UserError } from '../errors.ts'
import { settle } from '../access/drafts.ts'
import { cover, coveredIn, coverNew, know, SEEN_TO } from '../access/grades.ts'
import { tableOids } from '../row/trash.ts'
import { applyLimit, detached, dropLimits, hiddenTables, limitedTables, openColumns, type Managed } from '../access/limits.ts'
import { sealAccounts } from '../access/sealing.ts'
import { Catalog } from '../table/catalog.ts'
import { ACCOUNT, GROUP, KEY, Meta } from '../table/meta.ts'
import { changeAccess, changePassword, createReader, createRole, dropRole, grant, myRole, readableBy, setExpiry, setLogin, setReadable, takeOver, useSchema } from '../access/roles.ts'
import { attempt, forget, putAway, reviveKey, reviveMember, shapes, UNKNOWN } from '../access/past.ts'
import { closeRest, staysFor } from '../access/keeping.ts'
import { WAITING } from './requests.ts'
import { because } from '../access/trail.ts'
import { Secrets } from '../secrets.ts'
import { EVERYONE } from '../../shared/account/groups.ts'
import type { Cared, DbState } from '../../shared/database/registry.ts'
import { isEveryone } from '../../shared/account/groups.ts'

export interface Facts {
  size: number; tables: number; rows: number; /** 資料庫自己數的：總共改過幾筆。 */ writes: number
  largest: { name: string; size: number }[]
  /** 伺服器現在的連線數、上限與版本。 */
  used: number; max: number; version: number
  superuser: boolean
  /** 現在的交易編號與有哪些表。封存時記下來，刪除前才看得出之後有沒有人寫入、換過表。 */
  seal: Seal
  /** 有沒有人管，由 registry.ts 算好再放進來；只有張數，沒有名稱。 */
  care?: Cared
}
export interface Seal { xid: string; tables: number[] }
const FACTS = `
  with t as (select c.oid, c.relname, c.relkind, c.relispartition, c.reltuples, pg_total_relation_size(c.oid) as size
               from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p', 'm', 'f'))
  select coalesce(sum(size), 0)::float8 as size, (count(*) filter (where relkind in ('r', 'p') and not relispartition))::int as tables,
         coalesce(sum(greatest(reltuples, 0)) filter (where relkind = 'r'), 0)::float8 as rows,
         coalesce(sum(pg_stat_get_tuples_inserted(oid) + pg_stat_get_tuples_updated(oid) + pg_stat_get_tuples_deleted(oid)) filter (where relkind = 'r'), 0)::float8 as writes,
         (select coalesce(json_agg(x), '[]') from (select relname as name, size::float8 from t order by size desc, relname limit 5) x) as largest,
         (select coalesce(sum(numbackends), 0)::int from pg_stat_database) as used, current_setting('max_connections')::int as max,
         current_setting('server_version_num')::int / 10000 as version, (select rolsuper from pg_roles where rolname = current_user) as superuser,
         json_build_object('xid', pg_snapshot_xmin(pg_current_snapshot())::text, 'tables', coalesce(json_agg(oid::bigint) filter (where relkind in ('r', 'p', 'f')), '[]')) as seal
    from t`

/** 刪除時會一起刪掉的表；擴充套件的不算。 */
const TABLES = `
  select c.oid::bigint::float8 as oid, c.relname as name, pg_has_role(c.relowner, 'usage') as mine, c.relkind = 'f' as outside from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = $1 and c.relkind in ('r', 'p', 'f') and not c.relispartition
     and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') order by 2`
/** 上層或下層在別的 schema，或下層是別人的：刪除時會一起消失，或留在這裡沒刪到。 */
const TANGLED = `
  select format('%s.%s', x.ns, x.name) as name from pg_inherits i
    cross join lateral (select n.nspname as ns, c.relname as name, c.relkind, c.relowner from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = i.inhrelid) x
    join pg_class p on p.oid = i.inhparent join pg_namespace pn on pn.oid = p.relnamespace
   where x.relkind in ('r', 'p', 'f') and (x.ns = $1 or pn.nspname = $1) and (x.ns <> pn.nspname or x.relkind = 'f' or not pg_has_role(x.relowner, 'usage')) order by 1`
/** 同一份資料可以用不同的主機名稱加入，所以問伺服器自己是誰。 */
const PLACE = `select pg_postmaster_start_time()::text as started, concat_ws('/', (select oid from pg_database where datname = current_database()), (select oid from pg_namespace where nspname = $1)) as place`
/** 唯讀的複本啟動時間不同，但這個編號和主要的那台一樣。有些服務不開放。 */
const SYSTEM = 'select system_identifier::text as id from pg_control_system()'

/** 一台資料庫伺服器最多同時開幾條：連上後依它允許的總數取六成，其他留給 tabloom 的設定、其他程式與備份。PostgreSQL 預設總共 100 條。 */
const MAX_CONNECTIONS = 60
export const shareOf = (allowed: number) => Math.min(200, Math.max(5, Math.floor(allowed * 0.6)))

/** 全公司只能看（使用者決定，2026-12-31）：要修改的人另外邀請，或分享給他的部門。 */
const VIEW_ONLY = '「全公司」只能設成可以看。要修改的人請另外邀請，或分享給他的部門。'
/** 整理群組成員時的鎖，避免兩邊同時整理。 */
const SYNC = 7_140_231
/** 剛離開的人（或停止的分享）當時的限制。 */
interface Aside { database: string; who: string; /** 哪一次離開記下的。 */ mark: string; limits: { table: string; limit: RowLimit }[] }
/** 調部門之後，個別開的權限先留幾天等負責人確認；沒有人確認就停（使用者決定，2026-12-31）。 */
export const GRACE = 14
export const OVERDUE = `now() - interval '${GRACE} days'`
/** 這個群組有哪張表是每個人只看自己的：同一個帳號，每個人看到的不一樣。 */
export const EACH = (s: string) => `coalesce(jsonb_path_exists(${s}.limits, '$.*.filters[*] ? (@.op == "isMe")'), false)`

/**
 * 每個人照哪一個群組的分享；$3 是正要停止的那一個。同時在兩個群組時照比較嚴的：只能看的先於能改的，再來是有「每個人只看自己的」的（不然他會看到別人的那幾筆），整張看不到的表多的先，再來是有限制的表多的，
 * 所以擋住一個部門時，另外也在別的部門的人一樣擋得住（擋下優先，2027-01-01）。要讓某一位多看一點，個別邀請他。
 * 「全公司」排最後：它是大家的底線，另外在別的群組時照那個群組。
 */
export const BEST = `best as (select distinct on (s.database_id, p.user_id) s.database_id, p.user_id, s.id as share_id
    from tabloom.shares s join tabloom.group_people p on p.group_id = s.group_id join tabloom.databases d on d.id = s.database_id
   where ($1::bigint is null or s.database_id = $1) and ($2::bigint is null or p.user_id = $2) and ($3::bigint is null or s.id <> $3) and d.owner_id <> p.user_id
     and not exists (select from tabloom.blocked b where b.database_id = s.database_id and b.user_id = p.user_id)
   order by s.database_id, p.user_id, exists (select from tabloom.groups g where g.id = s.group_id and g.claim = '*'), s.access = 'edit', ${EACH('s')} desc, (select count(*) from jsonb_each(s.limits) t where t.value ->> 'hidden' = 'true') desc, (select count(*) from jsonb_object_keys(s.limits)) desc, s.id)`

/** 人離開或不能再改時，他負責的表會跟著從 managers 消失。先留在 checks，才知道要請管理者找誰接手；g 是 managers。 */
const keepDuties = (where: string) => `insert into tabloom.checks (database_id, table_name, every, user_id) select g.database_id, g.table_name, ${NEVER}, g.user_id from tabloom.managers g where ${where}
  on conflict (database_id, table_name) do update set user_id = excluded.user_id where checks.user_id is null returning 1`

interface MemberRow extends Omit<Database, 'owner'> { owner: boolean; password_encrypted: Buffer | null; /** 透過群組進來的，用群組的帳號。 */ grouped: boolean; /** 群組設了「每個人只看自己的」：這個人是誰。 */ me: string | null }

// 人員異動或期限到了，下一個請求就要擋下，所以每次都重新判斷，不靠事後的清理。
const FROM = `
    from tabloom.databases d join tabloom.members m on m.database_id = d.id left join tabloom.shares s on s.id = m.share_id
   where case when s.id is null then d.owner_id = m.user_id or ((m.until is null or m.until > now()) and (m.asked_at is null or m.asked_at > ${OVERDUE}))
              else exists (select from tabloom.group_people p where p.group_id = s.group_id and p.user_id = m.user_id)
                and not exists (select from tabloom.blocked b where b.database_id = d.id and b.user_id = m.user_id) end`
const SELECT = `
  select d.id::text, d.name, d.host, d.port, d.database, d.schema_name as schema, d.ssl,
         d.owner_id = m.user_id as owner, (select email from tabloom.users where id = d.owner_id) as manager, coalesce(s.username, m.username) as username, coalesce(s.access, m.access) as access,
         coalesce(s.password_encrypted, m.password_encrypted) as password_encrypted, s.id is not null as grouped, case when ${EACH('s')} then (select lower(email) from tabloom.users where id = m.user_id) end as me, to_json(least(m.until, m.asked_at + interval '${GRACE} days')) #>> '{}' as until,
         (select count(*)::int from (${WAITING}) w where w.database_id = d.id and d.owner_id = m.user_id) as asking, d.state,
         exists (select from tabloom.orders o where o.database_id = d.id) as given${FROM}`

/** 測試區重建時，新的先在 NEXT 開頭的 schema 準備好；換下來的放在 BEFORE 開頭的，只留最近一次。 */
const NEXT = 'tabloom_next_', BEFORE = 'tabloom_before_'
/** 資料庫伺服器上同一個資料庫裡、由重建留下的。 */
const BESIDE = `select b.id::text, b.owner_id::text as owner, b.schema_name as schema from tabloom.databases b join tabloom.databases d using (host, port, database) where d.id = $1 and starts_with(b.schema_name, $2)`
/** 重建時照舊的：誰能用、申請與紀錄。 */
const KEPT = ['databases', 'orders', 'members', 'shares', 'accounts', 'blocked', 'requests', 'events', 'objections', 'exports', 'handouts']
/** 重建時跟著表格走的：欄位的設定、畫面、圖片與分組。其他有 database_id 的都清掉。 */
const CARRIED = ['fields', 'views', 'images', 'files', 'uploads', 'table_groups']

/** 停用時另外開的唯讀連線。 */
const READ = '/read'
/** 群組裡某一位的連線。 */
const EACH_OF = '/each/'

export const newToken = () => `tabloom_${randomBytes(32).toString('base64url')}`
export const hashToken = (token: string) => createHash('sha256').update(token).digest()

/** 停用之後不再開新的入口。 */
/** 申請來的：誰保管，以及拿到之後能用幾天。沒有 user 的是管理者自己開的。 */
export interface Asked { user?: string; days: number | null }

const inUse = (row: MemberRow, what = '開放給其他程式') => { if (row.state !== 'active') throw new UserError(`這個資料庫已經停用，要先恢復使用才能再${what}。`, 409) }

const noDrafts = (cat: Catalog, tables: string[]) => { const draft = tables.find((t) => cat.tables.find((x) => x.name === t)?.draft); if (draft) throw new UserError(`「${draft}」還是草稿，變成正式之後才能開放給金鑰。`, 409) }

const publicFields = ({ password_encrypted: _, grouped: _g, me: _m, until, ...d }: MemberRow): Database => ({ ...d, ...(until && { until }) })

/** 使用者的資料庫連線：誰能用哪個資料庫、用什麼帳號連。 */
export class Databases {
  readonly #db: pg.Pool
  readonly #secrets: Secrets
  readonly #allowedHosts: string[] | null
  // 每位成員各自一組連線，權限才會是自己的。
  readonly #pools = new Map<string, { pool: pg.Pool; usedAt: number }>()
  /** 每台資料庫伺服器各算各的。 */
  readonly #budgets = new Map<string, Budget>()
  /** 每個資料庫在啟動後第一次使用時檢查一次。 */
  readonly #checked = new Map<string, Promise<void>>()
  readonly #states = new Map<string, DbState>()
  readonly #sweeper: NodeJS.Timeout
  /** 每個資料庫的帳號與狀態一次只改一件。 */
  readonly #lines = new Map<string, Promise<unknown>>()

  constructor(db: pg.Pool, secret: string, allowedHosts: string[] | null) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom database passwords')
    this.#allowedHosts = allowedHosts
    this.#sweeper = setInterval(() => {
      for (const [key, p] of this.#pools) if (p.usedAt < Date.now() - 10 * 60_000) this.#forget(key)
    }, 60_000).unref()
  }

  /** 停用和新增帳號同時進行時，會有帳號在停用之後還能寫，所以排隊。 */
  #inLine<T>(id: string, run: () => Promise<T>): Promise<T> {
    const mine = (this.#lines.get(id) ?? Promise.resolve()).then(run, run)
    const settled = mine.catch(() => {}).finally(() => { if (this.#lines.get(id) === settled) this.#lines.delete(id) })
    this.#lines.set(id, settled)
    return mine
  }

  #decrypt(data: Buffer, databaseId: string, userId: string) {
    try {
      return this.#secrets.decrypt(data, `${databaseId}/${userId}`)
    } catch {
      throw new UserError('無法讀取保存的資料庫密碼，請重新輸入。', 409)
    }
  }

  #open(target: Target, credentials: Credentials, budget?: Budget, readOnly = false, max = 4, me: string | null = null) {
    const { host, port, database, ssl } = target
    const pool = createPool({
      host, port, database, user: credentials.username, password: credentials.password, max,
      // 看一看再按下一步時不必重新連線；別人需要時會先關掉閒置的。
      idleTimeoutMillis: 120_000,
      ...(budget && { onConnect: async (c: pg.ClientBase) => {
        const { direct, allowed } = await prepare(c, readOnly, me)
        budget.max = direct ? shareOf(allowed) : Math.min(shareOf(allowed), MAX_CONNECTIONS)
      } }),
      ssl: ssl === 'disable' ? false : { rejectUnauthorized: ssl === 'verify' },
      application_name: 'tabloom',
    }, budget)
    return me === null ? pool : alwaysAsked(pool)
  }

  /** full 是配發給別人的：要能建立表格與同事的帳號，不然建表和權限都做不到。 */
  async #test(target: Target, credentials: Credentials, full = false) {
    if (this.#allowedHosts && !this.#allowedHosts.some((h) => (h.startsWith('.') ? target.host.endsWith(h) : target.host === h))) {
      throw new UserError(`管理員沒有開放連線到「${target.host}」。`, 403)
    }
    const pool = this.#open(target, credentials)
    try {
      const { rows: [r] } = await pool.query<{ version: number; found: boolean; usable: boolean | null; tables: boolean | null; accounts: boolean }>(
        `select current_setting('server_version_num')::int as version, n.oid is not null as found,
                has_schema_privilege(n.oid, 'usage') as usable, has_schema_privilege(n.oid, 'create') as tables,
                (select rolsuper or rolcreaterole from pg_roles where rolname = current_user) as accounts
           from (select 1) x left join pg_namespace n on n.nspname = $1`, [target.schema])
      if (r!.version < 160000) throw new UserError(`這個資料庫是 PostgreSQL ${Math.floor(r!.version / 10000)}，tabloom 需要 16 以上。`)
      if (!r!.found) throw new UserError(`資料庫裡沒有「${target.schema}」這個 schema。`)
      if (!r!.usable) throw new UserError(`帳號「${credentials.username}」沒有使用「${target.schema}」的權限。`, 403)
      if (full && !(r!.tables && r!.accounts)) throw new UserError(`帳號「${credentials.username}」${r!.tables ? '不能替同事建立帳號（CREATEROLE）' : `不能在「${target.schema}」建立表格`}，負責人會用不了。請資料庫管理者開放。`, 409)
    } catch (e) {
      throw explainConnectError(e) ?? e
    } finally {
      await pool.end()
    }
  }

  async list(userId: string): Promise<Database[]> {
    // 是整理到最新，不是他自己改的。
    await because('group', async () => { await this.expire(userId); await this.sync({ user: userId }) }, null)
    const { rows } = await this.#db.query<MemberRow>(`${SELECT} and m.user_id = $1 order by d.name, d.id`, [userId])
    return rows.map(publicFields)
  }

  async #get(id: string, userId: string): Promise<MemberRow> {
    const { rows: [row] } = await this.#db.query<MemberRow>(`${SELECT} and d.id::text = $1 and m.user_id = $2`, [id, userId])
    if (!row) throw new UserError('找不到這個資料庫，或你還不是它的成員。', 404)
    this.#states.set(id, row.state)
    return row
  }

  async #owned(id: string, userId: string) {
    const row = await this.#get(id, userId)
    if (!row.owner) throw new UserError('只有這個資料庫的負責人可以做這件事。', 403)
    return row
  }

  async isOwner(id: string, userId: string) { return !!(await this.#get(id, userId)).owner }

  /** 封存之後打不開，但仍然是成員。 */
  async requireMember(id: string, userId: string) {
    if ((await this.#get(id, userId)).username === null) throw new UserError('請先設定你在這個資料庫的帳號與密碼。', 409)
  }

  async requireOwner(id: string, userId: string) {
    await this.#owned(id, userId)
  }

  /** 停用之後不再讓新的人進來。 */
  async requireOpen(id: string, userId: string) { inUse(await this.#owned(id, userId), '同意別人使用') }

  async connect(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string; access: Access | null; frozen: boolean }> {
    const row = await this.#get(id, userId)
    if (row.state === 'archived') throw new UserError(`「${row.name}」已經封存，現在打不開；資料都還在。需要的話，請負責人（${row.manager}）取回。`, 409)
    const frozen = row.state !== 'active'
    await this.#check(id)
    // 管理者自己不用看；其他人連線前都看一次有沒有人在外面動過結構。
    if (!row.owner) await this.notice(id)
    return { pool: this.#pool(row, userId, frozen), schema: row.schema, access: row.access, frozen }
  }

  /** 全公司看到的樣子：用分享給全公司的那個帳號連線，收起來的表、遮住的欄位都照它的限制。沒有分享給全公司時是 null。 */
  async connectEveryone(id: string): Promise<{ pool: pg.Pool; schema: string } | null> {
    const { rows: [row] } = await this.#db.query<Target & { id: string; schema: string; state: DbState; username: string; password_encrypted: Buffer }>(
      `select d.id::text, d.host, d.port, d.database, d.schema_name as schema, d.ssl, d.state, s.username, s.password_encrypted
         from tabloom.databases d join tabloom.shares s on s.database_id = d.id join tabloom.groups g on g.id = s.group_id and g.claim = '${EVERYONE}' where d.id::text = $1`, [id])
    if (!row || row.state === 'archived') return null
    await this.notice(id)
    const readOnly = row.state !== 'active'
    return { pool: this.#connect(`${row.id}/${row.username}${readOnly ? READ : ''}`, row, () => ({ username: row.username, password: this.#decrypt(row.password_encrypted, row.id, row.username) }), readOnly, 10), schema: row.schema }
  }

  readonly #noticed = new Map<string, Set<string>>()
  readonly #noticing = new Map<string, Promise<void>>()
  /**
   * 有人不經 tabloom 動了結構（SQL、排程匯入）：成員連線之前先看一次，有沒看過的表或欄位就先處理好再讓他連，所以沒有先露出來的那一下。
   * - 沒看過的表：同名的表刪掉重建之後，資料庫裡的權限與列規則都不在了，所以先把存著的限制（看不到、只看幾筆、收起來的欄位、草稿）全部重新套用；
   *   再把看起來敏感、沒有人決定過的欄位對只能看的群組收起來，等負責人在「誰看得到」決定（使用者 2027-01-02 決定：照樣公開，只收敏感欄位）。
   * - 看過的表多了欄位：只看多出來的那幾欄。
   * 每次只多一個查詢；看過的記在 tabloom.graded_tables（表的編號與看到第幾個欄位）。
   */
  async notice(id: string): Promise<void> {
    const { pool, schema, user } = await this.manager(id)
    const { rows } = await pool.query<{ oid: string; fields: number }>(
      `select c.oid::text as oid, ${SEEN_TO} as fields from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition`, [schema])
    const key = (r: { oid: string; fields: number }) => `${r.oid}:${r.fields}`, seen = this.#noticed.get(id)
    if (seen && rows.every((r) => seen.has(key(r)))) return
    // 前一個人還在處理時等他，等完再看一次：他開始之後才建的表不在他那一次裡。
    const running = this.#noticing.get(id)
    if (running) { await running.catch(() => {}); return this.notice(id) }
    const going = (async () => {
      let covered = false
      await transaction(this.#db, (settings) => restructure(pool, async (tx) => {
        // 載入時會排隊；排到之後才讀看過哪些，管理者剛存好的限制也才讀得到。
        const meta = new Meta(settings, id, user), cat = await Catalog.load(tx, schema, meta, null, true), done: number[] = []
        const known = new Map((await settings.query<{ oid: string; fields: number }>('select table_oid::text as oid, fields from tabloom.graded_tables where database_id = $1', [id])).rows.map((r) => [r.oid, r.fields]))
        const fresh = new Map(rows.filter((r) => (known.get(r.oid) ?? -1) < r.fields).map((r) => [r.oid, r]))
        if (!fresh.size) return
        const oids = await tableOids(tx, cat, cat.tables)
        for (const t of cat.tables) {
          const oid = String(oids.get(t.name)), was = known.get(oid)
          if (!fresh.has(oid)) continue
          // 沒看過的表：存著的限制重新套用一次（還是草稿的，沒受邀的人照樣看不到）。
          if (was === undefined) for (const { limit, ...member } of await meta.limits(t.name)) {
            // 重建的表少了限制用到的欄位時套不上：整張先收起來，等負責的人重新設定。
            if (await attempt(tx, () => applyLimit(tx, cat, t, limit, member))) continue
            const closed: RowLimit = { match: 'all', filters: [], hidden: true }
            if (!t.draft) await meta.saveLimit(t.name, member.user, closed)
            await applyLimit(tx, cat, t, closed, member)
          }
          // 還是草稿的變成正式時會收；只先記在記憶裡。
          if (t.draft) continue
          const added = was === undefined ? t.fields.map((f) => f.name)
            : (await tx.query<{ name: string }>('select attname as name from pg_attribute where attrelid = $1 and attnum > $2 and not attisdropped', [oid, was])).rows.map((r) => r.name)
          if (Object.keys(await coverNew(tx, cat, (to) => this.memberOf(id, to), t.name, added)).length) covered = true
          done.push(Number(oid))
        }
        await know(settings, tx, id, done)
        await syncGates(tx, settings, id, schema)
      }))
      this.#noticed.set(id, new Set(rows.map(key)))
      // 群組多了限制，同時在別組的人要重新看照哪一組。
      if (covered) await this.sync({ database: id })
    })().finally(() => this.#noticing.delete(id))
    this.#noticing.set(id, going)
    await going
  }

  /** 管理帳號與權限用的連線：停用、封存之後仍然能收回權限與刪除帳號。不要拿來改資料。 */
  async #admin(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string }> {
    const row = await this.#get(id, userId)
    await this.#check(id)
    return { pool: this.#pool(row, userId), schema: row.schema }
  }

  /** 剛還原、權限還沒有整理好的資料庫；整理的人自己進得去（platform/restored.ts）。 */
  readonly unsettled = new Set<string>()
  readonly #settling = new AsyncLocalStorage<true>()
  settling<T>(run: () => Promise<T>) { return this.#settling.run(true, run) }
  #letIn(id: string) {
    if (this.unsettled.has(id) && !this.#settling.getStore()) throw new UserError('剛還原備份，這個資料庫的權限還在整理，所以先不開放。請過幾分鐘再試。', 503)
  }
  /** 整理權限用的連線，封存的也連得到。 */
  async keeper(id: string) { const user = await this.owner(id); return { ...await this.#admin(id, user), user } }
  /** 給其他程式的帳號照現在的設定重新開關；做不到的就說出來。 */
  async accountsAgain(id: string) {
    const { rows: [d] } = await this.#db.query<{ owner: string; state: DbState }>('select owner_id::text as owner, state from tabloom.databases where id = $1', [id])
    const left = await this.#inLine(id, () => this.#limitAccounts(id, d!.owner, d!.state))
    if (left.length) throw new UserError(`連不上資料庫，${left.map((n) => `「${n}」`).join('、')}還沒有改好，請稍後再試。`, 503)
  }

  async #check(id: string) {
    this.#letIn(id)
    if (!this.#checked.has(id)) {
      const check = this.#reclaim(id).catch((e: Error) => { this.#checked.delete(id); console.error(`無法檢查同事的資料庫帳號擁有哪些表格：${e.message}`) })
      this.#checked.set(id, check)
    }
    await this.#checked.get(id)
  }

  /** 剛讀過的狀態；每次連線都會重新讀。 */
  isFrozen = (id: string) => this.#states.get(id) === 'readonly'

  /** 能改的同事也能建立新表，但不擁有表格，由 tabloom 用管理者的帳號代為執行；其他人是 null。呼叫的人要自己檢查他能不能做。 */
  async asManager(id: string, userId: string) {
    return (await this.#get(id, userId)).access === 'edit' ? this.manager(id) : null
  }

  /** 現在能用這個資料庫的人，依資料庫帳號分組；沒有用公司帳號登入過的認不出來，不列，只在 open 說有這種人。 */
  async readers(id: string): Promise<{ readers: Readership[]; company: Company }> {
    const named = 'u.oidc_issuer is not null and u.oidc_subject is not null', person = `json_build_object('issuer', u.oidc_issuer, 'sub', u.oidc_subject)`
    const { rows: [r] } = await this.#db.query<{ readers: Readership[] | null; own: Readership[] | null; company: Company }>(
      // 每個人只看自己的時（each），同一個帳號看到的不一樣，所以一個人一份，整個群組另外一份。
      `with x as (select m.user_id, coalesce(s.username, m.username) as role, case when ${EACH('s')} then m.user_id end as each${FROM} and d.id = $1),
            given as (select s.username as role, g.claim is not distinct from '*' as everyone, g.claim <> '*' as open from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1),
            r as (select x.role, x.each, min(x.user_id) filter (where ${named})::text as "user", coalesce(json_agg(${person} order by u.oidc_issuer, u.oidc_subject) filter (where ${named}), '[]') as people, bool_or(not (${named})) as open
                    from x join tabloom.users u on u.id = x.user_id and u.active where x.role is not null group by x.role, x.each)
       select (select json_agg(json_build_object('role', role, 'user', coalesce(r."user", ''), 'people', coalesce(r.people, '[]'), 'everyone', coalesce(given.everyone, false), 'open', coalesce(given.open, false) or coalesce(r.open, false) or exists (select from r e where e.role = coalesce(r.role, given.role) and e.each is not null and e.open)))
                 from (select * from r where each is null) r full join given using (role)) as readers,
               (select json_agg(json_build_object('role', role, 'user', "user", 'people', people, 'everyone', false, 'open', false)) from r where each is not null and "user" is not null) as own,
              case when exists (select from given where everyone) then (select json_build_object('known', coalesce(json_agg(${person}) filter (where ${named}), '[]'),
                -- 換過登入服務時，同一個人的新編號還不知道。
                'vague', count(distinct u.oidc_issuer) > 1 or coalesce(bool_or(not (${named}) and (not u.active or (not exists (select from x where x.user_id = u.id and x.role is not null)
                  and (exists (select from tabloom.blocked b where b.database_id = $1 and b.user_id = u.id) or exists (select from tabloom.members m where m.database_id = $1 and m.user_id = u.id))))), false)) from tabloom.users u)
              else '{"known":[],"vague":false}'::json end as company`, [id])
    return { readers: [...r!.readers ?? [], ...r!.own ?? []], company: r!.company }
  }

  /** 管理者的連線。看得到全部，所以呼叫的人不能把內容交給別人。 */
  async manager(id: string) {
    const user = await this.owner(id)
    return { ...await this.connect(id, user), user }
  }

  /** 他在這個資料庫的帳號名稱。 */
  async username(id: string, user: string) {
    const { rows: [m] } = await this.#db.query<{ username: string | null }>('select coalesce(s.username, m.username) as username from tabloom.members m left join tabloom.shares s on s.id = m.share_id where m.database_id = $1 and m.user_id = $2', [id, user])
    return m?.username ?? null
  }

  async owner(id: string) {
    const { rows: [d] } = await this.#db.query<{ owner: string }>('select owner_id::text as owner from tabloom.databases where id = $1', [id])
    return d!.owner
  }

  /**
   * 同事的角色不該擁有任何東西，也不能在資料庫裡建立東西：擁有表格的人可以加上觸發程序，
   * 讓管理者寫入時執行他的程式。較早的版本曾經讓他們擁有，這裡收回來並重新授權。
   */
  async #reclaim(id: string) {
    const managed = await this.#managed(id)
    // 給其他程式的帳號可能由資料庫管理者另外開放建立東西，不動它。
    const members = managed.filter((m) => m.user)
    if (!members.length) return
    const { rows: [d] } = await this.#db.query<{ owner: string }>('select owner_id::text as owner from tabloom.databases where id = $1', [id])
    const row = await this.#get(id, d!.owner)
    if (!row.password_encrypted) return
    const pool = this.#pool(row, d!.owner)
    const { rows: found } = await pool.query<{ role: string }>(
      `select rolname as role from pg_roles r where rolname = any($1) and (
         exists (select from pg_class where relowner = r.oid) or exists (select from pg_proc where proowner = r.oid) or exists (select from pg_default_acl where defaclrole = r.oid)
         or exists (select from pg_namespace n, aclexplode(n.nspacl) a where a.grantee = r.oid and a.privilege_type = 'CREATE'))`, [members.map((m) => m.username)])
    if (!found.length) return
    await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
      const meta = new Meta(settings, id, d!.owner)
      const pairings = [...await meta.fields()].flatMap(([, fields]) => [...fields.values()].flatMap((f) => (f.kind === 'links' ? [f.options.via] : [])))
      for (const { role } of found) {
        const user = members.find((m) => m.username === role)!
        for (const t of await takeOver(tx, role)) {
          const { rows: others } = await tx.query<{ to: string }>(
            `select distinct case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as to
               from pg_class c, aclexplode(c.relacl) a where c.oid = $1 and a.grantee <> c.relowner`, [t.oid])
          for (const { to } of others) await tx.query(`revoke all on ${quote(t.schema)}.${quote(t.name)} from ${to} cascade`)
          if (t.schema === row.schema && user.access === 'edit' && !user.user!.startsWith(GROUP) && !pairings.includes(t.name)) await meta.addManager(t.name, t.oid, user.user!)
        }
      }
      for (const m of managed) await grant(tx, row.schema, m.username, m.access, await this.#hidden(id, m.username), pairings)
      const cat = await Catalog.load(tx, row.schema, meta, null, true)
      for (const table of cat.tables) for (const { limit, ...member } of await meta.limits(table.name)) await applyLimit(tx, cat, table, limit, member)
    }))
  }

  #pool(row: MemberRow, userId: string, readOnly = false) {
    if (row.username === null || !row.password_encrypted) throw new UserError('請先設定你在這個資料庫的帳號與密碼。', 409)
    // 整個群組共用一組連線，人多所以多開幾條；每個人只看自己的時，連線上寫著是誰，所以各用各的。
    const who = row.grouped ? row.username : userId
    return this.#connect(`${row.id}/${who}${row.me === null ? '' : `${EACH_OF}${userId}`}${readOnly ? READ : ''}`, row, () => ({ username: row.username!, password: this.#decrypt(row.password_encrypted!, row.id, who) }), readOnly, row.grouped && row.me === null ? 10 : undefined, row.me)
  }

  /** 沿用或建立一組連線；同一台伺服器的連線合計有上限。 */
  #connect(key: string, target: Target, credentials: () => Credentials, readOnly = false, max?: number, me: string | null = null) {
    let entry = this.#pools.get(key)
    if (!entry) {
      const server = `${target.host}:${target.port}`
      if (!this.#budgets.has(server)) this.#budgets.set(server, new Budget(MAX_CONNECTIONS))
      entry = { pool: this.#open(target, credentials(), this.#budgets.get(server), readOnly, max, me), usedAt: 0 }
      this.#pools.set(key, entry)
    }
    entry.usedAt = Date.now()
    return entry.pool
  }

  async add(userId: string, name: string, target: Target, credentials: Credentials, full = false): Promise<Database> {
    if (!name.trim()) throw new UserError('請輸入名稱。')
    await this.#test(target, credentials, full)
    const { rows: [d] } = await this.#db.query<{ id: string }>(
      `with d as (insert into tabloom.databases (name, host, port, database, schema_name, ssl, owner_id)
                  values ($1, $2, $3, $4, $5, $6, $7) returning id)
       insert into tabloom.members (database_id, user_id) select id, $7 from d returning database_id::text as id`,
      [name.trim(), target.host, target.port, target.database, target.schema, target.ssl, userId])
    await this.#save(d!.id, userId, credentials)
    return publicFields(await this.#get(d!.id, userId))
  }

  async setCredentials(id: string, userId: string, credentials: Credentials) {
    const row = await this.#get(id, userId)
    if (row.access) throw new UserError('你的資料庫帳號由管理者設定，不能自行更換。', 409)
    await this.#test(row, credentials)
    await this.#save(id, userId, credentials)
    await this.#syncGates(id)
    if (!row.owner) return
    // 之後的表格會由新帳號建立，要重新授權，成員才看得到。
    const { pool, schema } = await this.#admin(id, userId)
    const failed: string[] = []
    for (const m of await this.#managed(id)) {
      await this.#changeAccess(id, pool, schema, m, m.access).catch(() => failed.push(m.name))
    }
    if (failed.length) throw new UserError(`帳號已經更換，但新帳號無法更新這些帳號的權限：${failed.join('、')}。`, 409)
  }

  /** 還是草稿的表，新的帳號看不到；user 有值的是同事，他本來就受邀的除外。 */
  async #drafts(id: string, user: string | null = null) {
    return (await new Meta(this.#db, id, await this.owner(id)).drafts()).filter((d) => user === null || !d.open.includes(user)).map((d) => d.name)
  }

  /** 刪除、還沒過 7 天的表，刪除之後才來的都碰不到；user 是 null 時是剛要建立的帳號。 */
  async #gone(id: string, user: string | null = null) {
    return (await new Meta(this.#db, id, await this.owner(id)).deleted()).filter((g) => user === null || !g.who.includes(user)).map((g) => g.table)
  }

  /** 剛要建立的帳號看不到的。 */
  async #closed(id: string, user: string | null = null) {
    return [...await this.#drafts(id, user), ...await this.#gone(id, user)]
  }

  /** 刪除表格的那一刻，誰本來就在：同事、群組與程式帳號，也包括用自己的帳號加入的人。 */
  async present(id: string): Promise<string[]> {
    const { rows } = await this.#db.query<{ user: string }>('select user_id::text as user from tabloom.members where database_id = $1 and share_id is null', [id])
    return [...new Set([...rows.map((r) => r.user), ...(await new Meta(this.#db, id, await this.owner(id)).roles()).map((r) => r.user)])]
  }

  /** 刪除之後才來的，把那張表記成看不到，並收回資料庫裡已經有的權限；救回來之後也要管理者開放才看得到。 */
  async #syncGone(id: string) {
    const owner = await this.owner(id), now = new Meta(this.#db, id, owner), deleted = (await now.deleted()).filter((g) => !g.of)
    const late: { table: string; member: Managed }[] = []
    if (deleted.length) for (const member of await now.roles()) {
      const saved = await now.savedLimitsOf(member.user)
      for (const { table, who } of deleted) if (!who.includes(member.user) && !saved.some((l) => l.name === table && l.hidden)) late.push({ table, member })
    }
    if (!late.length) return
    const { pool, schema } = await this.#admin(id, owner), hidden: RowLimit = { match: 'all', filters: [], hidden: true }
    // 一個一個來，其中一個收不回來時不影響別的。
    for (const { table, member } of late) await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
      const meta = new Meta(settings, id, owner), cat = await Catalog.load(tx, schema, meta, null, true)
      if (!cat.aside.some((g) => g.table === table)) return
      await meta.saveLimit(table, member.user, hidden)
      await applyLimit(tx, cat, cat.table(table), hidden, member)
    })).catch((e: Error) => console.error(`無法收回刪除的表格的權限：${e.message}`))
  }

  /** 啟動後與每小時整理一次。 */
  async tidyGone() {
    const { rows } = await this.#db.query<{ id: string }>(`select distinct database_id::text as id from tabloom.views where kind = 'base' and config ? 'deleted'`)
    for (const { id } of rows) await this.#syncGone(id).catch((e: Error) => console.error(`無法收回刪除的表格的權限：${e.message}`))
  }

  async #pairings(id: string) {
    const { rows } = await this.#db.query<{ via: string }>(`select options ->> 'via' as via from tabloom.fields where database_id = $1 and kind = 'links'`, [id])
    return rows.map((r) => r.via)
  }

  /** 草稿給誰看跟著人員變：換了群組、換了負責人之後，資料庫裡的權限要跟上。 */
  async #syncDrafts(id: string) {
    const names = await this.#drafts(id)
    if (!names.length) return
    const owner = await this.owner(id), { pool, schema } = await this.#admin(id, owner)
    await transaction(this.#db, (settings) => transaction(pool, async (tx) => settle(tx, await Catalog.load(tx, schema, new Meta(settings, id, owner)), names)))
  }

  /** 重新授權；對這個人藏起來的表格維持看不到。 */
  async #changeAccess(id: string, pool: pg.Pool, schema: string, { username, user }: { username: string; user: string | null }, access: Access) {
    return changeAccess(pool, schema, username, access, await this.#hidden(id, username), await this.#pairings(id), async (tx) => {
      const meta = new Meta(this.#db, id, await this.owner(id))
      // 給其他程式的帳號，不給的是標成機密的欄位。
      user ??= (await meta.roles()).find((r) => r.username === username)?.user ?? null
      if (!user || !(await meta.limitsOf(user)).some((l) => Object.keys(l.columns).length)) return
      const cat = await Catalog.load(tx, schema, meta, null, true)
      for (const table of cat.tables) {
        for (const { limit, ...member } of await meta.limits(table.name)) if (member.user === user && limit.columns) await applyLimit(tx, cat, table, limit, { ...member, access })
      }
    })
  }

  /** 對這個人藏起來的表格，連同他看不到的草稿，以及在他來之前刪除的。 */
  async #hidden(id: string, username: string) {
    // 寬表藏起來時，存每一格的明細表也一起藏。
    const { rows } = await this.#db.query<{ name: string }>(
      `with hidden as (select l.table_name as name from tabloom.limits l join tabloom.members m using (database_id, user_id)
                        where database_id = $1 and m.username = $2 and l.config ->> 'hidden' = 'true'
                       union select t.key from tabloom.shares s, jsonb_each(s.limits) t where s.database_id = $1 and s.username = $2 and t.value ->> 'hidden' = 'true')
       select name from hidden union select f.options ->> 'table' from tabloom.fields f join hidden h on h.name = f.table_name where f.database_id = $1 and f.kind = 'cell'`, [id, username])
    const meta = new Meta(this.#db, id, await this.owner(id)), who = (await meta.roles()).find((r) => r.username === username)?.user
    const closed = who?.startsWith(ACCOUNT) ? (await meta.savedLimitsOf(who)).filter((l) => l.hidden).map((l) => l.name) : []
    const details = closed.length ? [...await meta.fields()].flatMap(([table, fields]) => (closed.includes(table) ? [...fields.values()].flatMap((f) => (f.kind === 'cell' ? [f.options.table] : [])) : [])) : []
    const drafts = (await meta.drafts()).filter((d) => who === undefined || !d.open.includes(who)).map((d) => d.name)
    return [...new Set([...rows.map((r) => r.name), ...closed, ...details, ...drafts, ...await this.#gone(id, who ?? null)])]
  }

  /** tabloom 建立的所有帳號：成員的、群組的與給其他程式的。直接連線的程式不經過 tabloom，所以停用時在資料庫裡就只給它讀。 */
  async #managed(id: string) {
    const { rows } = await this.#db.query<{ name: string; username: string; access: Access; user: string | null }>(
      `select u.email as name, m.username, m.access, m.user_id::text as user
         from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and m.access is not null and m.username is not null
       union all select '群組「' || g.name || '」', s.username, s.access, '${GROUP}' || s.id from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1
       union all select a.name, a.username, case when d.state = 'active' then a.access else 'view' end, null
         from tabloom.accounts a join tabloom.databases d on d.id = a.database_id where a.database_id = $1`, [id])
    return rows
  }

  /** 刪除 tabloom 建立的帳號；刪不掉的回傳名稱，不影響成員已經被移除。 */
  async #dropRoles(id: string, ownerId: string, roles: { username: string; user: string | null }[]): Promise<string[]> {
    const left: string[] = []
    if (!roles.length) return left
    const { pool } = await this.#admin(id, ownerId).catch(() => ({ pool: null }))
    for (const { username, user } of roles) {
      if (pool) await dropRole(pool, username, !user).catch(() => left.push(username))
      else left.push(username)
    }
    return left
  }

  async #save(id: string, userId: string, { username, password }: Credentials) {
    await this.#db.query('update tabloom.members set username = $3, password_encrypted = $4 where database_id = $1 and user_id = $2',
      [id, userId, username, this.#secrets.encrypt(password, `${id}/${userId}`)])
    this.#forget(`${id}/${userId}`)
  }

  // 主機位址不開放修改，否則其他成員保存的密碼會被送到新的主機。
  async rename(id: string, userId: string, name: string) {
    const row = await this.#owned(id, userId)
    if (!name.trim()) throw new UserError('請輸入名稱。')
    await this.#db.query('update tabloom.databases set name = $2 where id = $1', [id, name.trim()])
    // 配發的 schema 只有編號，用別的工具看時靠這個說明認得是哪一個；寫不進去不影響改名。
    if (row.given && row.schema === row.username) await this.#admin(id, userId).then(({ pool }) => pool.query(`comment on schema ${quote(row.schema)} is ${pg.escapeLiteral(name.trim())}`)).catch(() => {})
  }

  /** 移除連線與檢視，以及 tabloom 建立的帳號；不會動到資料。回傳刪不掉的帳號。 */
  remove(id: string, userId: string) { return this.#inLine(id, () => this.#remove(id, userId)) }
  async #remove(id: string, userId: string): Promise<string[]> {
    const { owner } = await this.#get(id, userId)
    if (!owner) return this.#removeMember(id, userId)
    // 移除連線之後沒有人能同意了，不能讓別的程式還被擋著。
    const { rowCount: gated } = await this.#db.query('delete from tabloom.gates where database_id = $1', [id])
    if (gated) await this.#admin(id, userId).then(({ pool, schema }) => restructure(pool, (tx) => syncGates(tx, this.#db, id, schema)))
    const { rows: keys } = await this.#db.query<{ username: string; user: null }>('select username, null as user from tabloom.keys where database_id = $1', [id])
    const left = await this.#dropRoles(id, userId, [...await this.#managed(id), ...keys])
    await this.#db.query('delete from tabloom.databases where id = $1', [id])
    this.#forgetAll(id)
    return left
  }

  async accounts(id: string, userId: string): Promise<{ accounts: AppAccount[]; canCreateAccounts: boolean }> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<AppAccount>(
      `select a.id::text, a.name, a.username, a.access, array(select v.table_name from tabloom.views v where v.database_id = a.database_id and v.kind = 'base' and v.config -> 'closed' ? ('${ACCOUNT}' || a.id) and not v.config ? 'deleted' order by 1) as closed
         from tabloom.accounts a where a.database_id = $1 order by a.id`, [id])
    const { pool } = await this.#admin(id, userId)
    try {
      return { accounts: rows, canCreateAccounts: (await myRole(pool)).canCreateAccounts }
    } catch (e) {
      throw explainConnectError(e) ?? e
    }
  }

  addAccount(id: string, userId: string, rawName: string, access: AppAccount['access'], asked?: Asked) { return this.#inLine(id, () => this.#addAccount(id, userId, rawName, access, asked)) }
  async #addAccount(id: string, userId: string, rawName: string, access: AppAccount['access'], asked?: Asked): Promise<{ id: string; connection: AppConnection; unshared: string[] }> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入用途，例如「報表」。')
    const { pool, schema } = await this.#admin(id, userId)
    const { unshared, ...credentials } = await createRole(pool, schema, 'app', access, await this.#closed(id), await this.#pairings(id))
    let made = ''
    try {
      await useSchema(pool, credentials.username, schema)
      await this.#test(target, credentials)
      const { rows: [a] } = await this.#db.query<{ id: string; until: string | null }>(`insert into tabloom.accounts (database_id, name, username, access, user_id, term, expires_at, handed) values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $6), $5::bigint is null) returning id::text, to_json(expires_at) #>> '{}' as until`,
        [id, name, credentials.username, access, asked?.user ?? null, asked?.days ?? null])
      made = a!.id
      if (a!.until) await setExpiry(pool, credentials.username, a!.until)
      const meta = new Meta(this.#db, id, await this.owner(id)), sealed = (await meta.savedLimitsOf(ACCOUNT + made)).filter((l) => !l.hidden).map((l) => l.name)
      if (sealed.length) await transaction(pool, async (tx) => {
        const cat = await Catalog.load(tx, schema, meta)
        for (const table of cat.tables) if (sealed.includes(table.name)) await sealAccounts(tx, cat, table, ACCOUNT + made)
      })
    } catch (e) {
      await this.#db.query('delete from tabloom.accounts where username = $1 and database_id = $2', [credentials.username, id])
      await dropRole(pool, credentials.username).catch(() => {})
      throw e
    }
    await this.#syncGone(id).catch(() => {})
    return { id: made, connection: this.#connection(target, name, credentials), unshared }
  }

  resetAccount(id: string, userId: string, accountId: string) { return this.#inLine(id, () => this.#resetAccount(id, userId, accountId)) }
  async #resetAccount(id: string, userId: string, accountId: string): Promise<AppConnection> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const account = await this.#account(id, accountId)
    await this.#mine('accounts', accountId, userId)
    const { pool } = await this.#admin(id, userId)
    const password = await changePassword(pool, account.username)
    await this.#db.query('update tabloom.accounts set changed_at = now() where id = $1', [accountId])
    return this.#connection(target, account.name, { username: account.username, password })
  }

  /** 改用途的名稱，或能不能修改；密碼不變，對方不用重新設定。 */
  changeAccount(id: string, userId: string, accountId: string, rawName: string, access: AppAccount['access'], /** 原本不給它看，現在開放的表。 */ open: string[] = []) { return this.#inLine(id, () => this.#changeAccount(id, userId, accountId, rawName, access, open)) }
  async #changeAccount(id: string, userId: string, accountId: string, rawName: string, access: AppAccount['access'], open: string[]): Promise<{ unshared: string[] }> {
    const row = await this.#owned(id, userId)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入用途，例如「報表」。')
    const account = await this.#account(id, accountId)
    let unshared: string[] = []
    if (account.access !== access) {
      inUse(row)
      const { pool, schema } = await this.#admin(id, userId)
      unshared = await this.#changeAccess(id, pool, schema, { username: account.username, user: null }, access)
    }
    await this.#db.query('update tabloom.accounts set name = $2, access = $3 where id = $1', [accountId, name, access])
    if (open.length) {
      inUse(row)
      const { pool, schema } = await this.#admin(id, userId), user = ACCOUNT + accountId, everything: RowLimit = { match: 'all', filters: [] }
      await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
        const meta = new Meta(settings, id, userId), cat = await Catalog.load(tx, schema, meta), closed = (await meta.savedLimitsOf(user)).filter((l) => l.hidden).map((l) => l.name)
        for (const table of new Set(open)) {
          const at = cat.table(table)
          if (!closed.includes(table)) continue
          await meta.saveLimit(table, user, everything)
          await applyLimit(tx, cat, at, { ...everything, columns: (await meta.savedLimitsOf(user)).find((l) => l.name === table)?.columns }, { user, username: account.username, email: `帳號「${name}」`, access })
        }
      }))
    }
    return { unshared }
  }

  /** 刪不掉時留在清單裡：這個帳號不經過 tabloom，仍然連得進來。 */
  removeAccount(id: string, userId: string, accountId: string) { return this.#inLine(id, () => this.#removeAccount(id, userId, accountId)) }
  async #removeAccount(id: string, userId: string, accountId: string) {
    await this.#owned(id, userId)
    const { username } = await this.#account(id, accountId)
    const { pool } = await this.#admin(id, userId)
    await dropRole(pool, username, true)
    await this.#db.query('delete from tabloom.accounts where id = $1', [accountId])
  }

  // ---- 給 AI 助理與其他系統的金鑰 ----

  async #catalog(id: string, userId: string) {
    const { pool, schema } = await this.#admin(id, userId)
    return { pool, cat: await Catalog.load(pool, schema, new Meta(this.#db, id, userId)) }
  }

  async keys(id: string, userId: string): Promise<AccessKey[]> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<{ id: string; name: string; username: string; usedAt: string | null; limits: Record<string, RowLimit> }>(
      `select id::text, name, username, limits, to_json(used_at) #>> '{}' as "usedAt" from tabloom.keys where database_id = $1 order by tabloom.keys.id`, [id])
    if (!rows.length) return []
    const { pool, cat } = await this.#catalog(id, userId)
    const keys: AccessKey[] = []
    for (const { username, limits, ...key } of rows) {
      // 有人在 tabloom 之外刪掉角色時，讀不到任何表格。
      const exists = (await pool.query('select from pg_roles where rolname = $1', [username])).rowCount
      const tables = exists ? await readableBy(pool, cat, username) : []
      keys.push({ ...key, tables, limits: exists ? await this.#limits(pool, cat.schema, username, Object.entries(limits).filter(([table]) => tables.includes(table)).map(([table, limit]) => ({ ...limit, table }))) : [],
        past: [...await reviveKey(this.#db, id, KEY + key.id, cat, () => shapes(pool, cat))].map(([table, limit]) => ({ ...limit, table, active: true })).filter((l) => !tables.includes(l.table)) })
    }
    return keys
  }

  /** 金鑰只在建立或更換時出現一次。 */
  async addKey(id: string, userId: string, rawName: string, tables: string[], limits: Record<string, RowLimit> = {}, asked?: Asked): Promise<{ id: string; token: string }> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入給誰用，例如「公司的 AI 助理」。')
    if (!tables.length) throw new UserError('請至少選一張表格。')
    const { pool, cat } = await this.#catalog(id, userId)
    noDrafts(cat, tables)
    const { username, password } = await createReader(pool, cat, tables)
    const token = newToken()
    let made = ''
    try {
      await this.#test(target, { username, password })
      const { rows: [key] } = await this.#db.query<{ id: string }>(`insert into tabloom.keys (database_id, name, token_hash, username, password_encrypted, user_id, term, expires_at, handed, kept) values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $7), $6::bigint is null, (select coalesce(array_agg(uid), '{}') from tabloom.gates where database_id = $1)) returning id::text`,
        [id, name, hashToken(token), username, this.#secrets.encrypt(password, `${id}/${username}`), asked?.user ?? null, asked?.days ?? null])
      made = key!.id
      // 金鑰還沒交給任何人，所以分兩步也不會有人先看到。
      if (Object.keys(limits).length) await this.setKeyTables(id, userId, key!.id, tables, limits)
    } catch (e) {
      await this.#db.query('delete from tabloom.keys where username = $1 and database_id = $2', [username, id])
      await dropRole(pool, username).catch(() => {})
      throw e
    }
    return { id: made, token }
  }

  /** limits 是每張表看得到哪幾筆、哪幾欄；沒有提到的表格照原本的，以前拿掉又選回來的也是。要全部開放就給空的條件。 */
  async setKeyTables(id: string, userId: string, keyId: string, tables: string[], limits?: Record<string, RowLimit>, rawName?: string) {
    await this.#owned(id, userId)
    if (rawName !== undefined && !rawName.trim()) throw new UserError('請輸入給誰用，例如「公司的 AI 助理」。')
    if (!tables.length) throw new UserError('請至少選一張表格；不再使用的話，請刪除這把金鑰。')
    await this.#key(id, keyId)
    const { pool, schema } = await this.#admin(id, userId)
    await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
      if (rawName !== undefined) await settings.query('update tabloom.keys set name = $2 where id = $1', [keyId, rawName.trim()])
      const cat = await Catalog.load(tx, schema, new Meta(settings, id, userId), null, true)
      noDrafts(cat, tables)
      await this.#setKey(settings, tx, cat, keyId, tables, limits)
      // 他重新選過了，草稿變成正式時只接回還選著的；看不到草稿，所以原本停掉的照舊。
    }))
  }

  async #setKey(settings: pg.PoolClient, tx: pg.PoolClient, cat: Catalog, keyId: string, tables: string[], limits?: Record<string, RowLimit>) {
      const id = cat.meta.database, meta = cat.meta
      const { rows: [saved] } = await settings.query<{ name: string; username: string; limits: Record<string, RowLimit> }>('select name, username, limits from tabloom.keys where id = $1 for update', [keyId])
      await settings.query('update tabloom.keys set changed_at = now() where id = $1', [keyId])
      const user = KEY + keyId, { username } = saved!
      const now = await shapes(tx, cat), before = await reviveKey(settings, id, user, cat, async () => now)
      await putAway(settings, id, user, Object.entries(saved!.limits).flatMap(([table, limit]) => (tables.includes(table) ? [] : [{ table, limit }])), now)
      for (const name of new Set([...Object.keys(saved!.limits), ...tables])) {
        const { hidden: _, ...limit } = (tables.includes(name) ? limits?.[name] ?? saved!.limits[name] ?? before.get(name) : null) ?? { match: 'all', filters: [] }
        await meta.saveLimit(name, user, limit)
      }
      await forget(settings, id, user, tables.flatMap((name) => now.get(name)?.oid ?? []))
      // 先全部拿掉再重新設定，換過好幾次也不會留下舊的條件。
      await dropLimits(tx, username)
      await setReadable(tx, cat, username, tables)
      for (const { name, match, filters, columns } of await meta.savedLimitsOf(user)) if (tables.includes(name)) await applyLimit(tx, cat, cat.table(name), { match, filters, columns }, { user, username, email: `金鑰「${saved!.name}」`, access: 'view' })
  }

  /** 現在讀得到這張表的共用金鑰。 */
  async #keysOf(settings: Db, tx: Db, cat: Catalog) {
    const { rows } = await settings.query<{ id: string; name: string; username: string }>('select id::text, name, username from tabloom.keys where database_id = $1 order by id', [cat.meta.database])
    const found: { id: string; name: string; tables: string[] }[] = []
    for (const { username, ...k } of rows) if ((await tx.query('select from pg_roles where rolname = $1', [username])).rowCount) found.push({ ...k, tables: await readableBy(tx, cat, username) })
    return found
  }

  /** 用得到這張表的帳號與金鑰的名稱，只給管理者看；還是草稿時，是變成正式之後會用得到的。 */
  async appsOf(db: Db, cat: Catalog, table: string) {
    const draft = (await cat.meta.drafts()).find((d) => d.name === table)
    const saved = await cat.meta.savedLimits(table)
    const accounts = (await cat.meta.roles()).filter((r) => r.user.startsWith(ACCOUNT) && !saved.some((l) => l.user === r.user && l.limit.hidden)).map((r) => r.email)
    return [...accounts, ...(await this.#keysOf(this.#db, db, cat)).filter((k) => (draft ? draft.keys.includes(k.id) : k.tables.includes(table))).map((k) => `金鑰「${k.name}」`)]
  }

  /**
   * 換成草稿或正式。settings 與 tx 是同一次調整的兩個交易，cat 是管理者看得到的結構；中途失敗就兩邊都不變。
   * 改回草稿時先停掉讀得到它的金鑰，變成正式時用原本的限制接回來。
   */
  async setStage(tx: pg.PoolClient, cat: Catalog, names: string[], draft: { user: string; guests: string[] } | null) {
    const settings = cat.meta.db as pg.PoolClient, drafts = await cat.meta.drafts(), keys = await this.#keysOf(settings, tx, cat)
    if (draft) {
      const used = keys.filter((k) => k.tables.some((t) => names.includes(t)))
      for (const name of names) await cat.meta.addDraft(name, draft.user, draft.guests, used.filter((k) => k.tables.includes(name)).map((k) => k.id))
      for (const k of used) await this.#setKey(settings, tx, cat, k.id, k.tables.filter((t) => !names.includes(t)))
    } else {
      for (const name of names) await cat.meta.publishDraft(name)
      const back = new Map(keys.map((k) => [k, names.filter((n) => drafts.some((d) => d.name === n && d.keys.includes(k.id)))]))
      for (const [k, more] of back) if (more.length) await this.#setKey(settings, tx, cat, k.id, [...k.tables, ...more])
    }
    await settle(tx, await Catalog.load(tx, cat.schema, cat.meta), names, !draft)
  }

  /** 每個限制現在是不是真的有效；可能有人在 tabloom 之外移除了。 */
  async #limits(pool: pg.Pool, schema: string, username: string, saved: Omit<MemberLimit, 'active'>[]): Promise<MemberLimit[]> {
    if (!saved.length) return []
    const rows = await limitedTables(pool, schema, username), tables = await hiddenTables(pool, schema, username)
    // 還是草稿的表整張收起來，原本的限制等變成正式才會套用，不是有人移除了。
    const drafts = new Set((await this.#db.query<{ name: string }>(`select d.table_name as name from tabloom.drafts d join tabloom.databases b on b.id = d.database_id and b.schema_name = $1`, [schema])).rows.map((d) => d.name))
    const found: MemberLimit[] = []
    for (const l of saved) {
      const columns = Object.keys(l.columns ?? {})
      found.push({ ...l, active: drafts.has(l.table) && tables.has(l.table) || l.hidden ? tables.has(l.table) : (!l.filters.length || rows.has(l.table)) && (!columns.length || !(await openColumns(pool, schema, username, l.table, columns)).length) })
    }
    return found
  }

  async renewKey(id: string, userId: string, keyId: string): Promise<{ token: string }> {
    await this.#owned(id, userId)
    await this.#key(id, keyId)
    await this.#mine('keys', keyId, userId)
    const token = newToken()
    await this.#db.query('update tabloom.keys set token_hash = $2, old_hash = null, old_until = null where id = $1', [keyId, hashToken(token)])
    return { token }
  }

  /** 申請來的由申請的人保管；他還在的時候，管理者能停用，但不能換成自己知道的。 */
  async #mine(table: 'keys' | 'accounts', id: string, userId: string) {
    const { rows: [k] } = await this.#db.query<{ email: string }>(
      `select u.email from tabloom.${table} k join tabloom.users u on u.id = k.user_id and u.active join tabloom.members m on m.user_id = u.id and m.database_id = k.database_id where k.id = $1 and k.user_id <> $2`, [id, userId])
    if (k) throw new UserError(`這是 ${k.email} 申請的，要由本人在「系統對接」更換。要先擋下來可以按「停用」。`, 409)
  }

  /** 先刪金鑰再刪角色：資料庫連不上時，金鑰也會馬上失效。 */
  async removeKey(id: string, userId: string, keyId: string) {
    await this.#owned(id, userId)
    const { username } = await this.#key(id, keyId)
    await this.#db.query('delete from tabloom.keys where id = $1', [keyId])
    await forget(this.#db, id, KEY + keyId)
    this.#forget(`${id}/${username}`)
    return { leftover: await this.#dropRoles(id, userId, [{ username, user: null }]) }
  }

  async #key(id: string, keyId: string) {
    const { rows: [row] } = await this.#db.query<{ username: string }>('select username from tabloom.keys where id = $1 and database_id = $2', [keyId, id])
    if (!row) throw new UserError('找不到這把金鑰，可能已經刪除。', 404)
    return row
  }

  /** 用金鑰連線；認不得時是 null。 */
  async useKey(token: string) {
    const { rows: [k] } = await this.#db.query<Target & Credentials & { key: string; id: string; name: string; state: DbState; password_encrypted: Buffer; stale: boolean; paused: boolean; expired: boolean; until: string | null; user: string | null; here: boolean; limits: Record<string, RowLimit> }>(
      `select k.id::text as key, k.user_id::text as user, k.limits,
              k.user_id is null or exists (select from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = k.database_id and m.user_id = k.user_id and u.active) as here, k.paused_at is not null as paused, coalesce(k.expires_at <= now(), false) as expired,
              -- 換過金鑰時，舊的只用到 old_until。
              to_json(least(k.expires_at, case when k.token_hash <> $1 then k.old_until end)) #>> '{}' as until, d.id::text, d.name, d.state, d.host, d.port, d.database, d.schema_name as schema, d.ssl, k.username, k.password_encrypted,
              coalesce(k.used_at < now() - interval '1 minute', true) as stale
         from tabloom.keys k join tabloom.databases d on d.id = k.database_id where k.token_hash = $1 or (k.old_hash = $1 and k.old_until > now())`, [hashToken(token)])
    if (!k) return null
    // 拿得出金鑰的人才看得到原因，所以可以說清楚。
    if (k.paused) throw new UserError('這把金鑰已經停用。請負責的人在 tabloom 的「系統對接」恢復，程式不用改。', 401)
    if (k.expired) throw new UserError('這把金鑰已經到期。請負責的人在 tabloom 的「系統對接」延長，程式不用改。', 401)
    // 沒有人核可也能開，所以不能超過保管的人現在看得到的。
    if (!k.here) throw new UserError('負責這把金鑰的人已經離開。請管理這份資料的人在 tabloom 的「系統對接」接手，程式不用改。', 401)
    if (k.state === 'archived') throw new UserError('這份資料已經封存，不能再查。', 409)
    this.#letIn(k.id)
    if (k.user) await this.#fitKey(k.id, k.key, k.user, k.limits)
    if (k.stale) await this.#db.query('update tabloom.keys set used_at = now() where id = $1', [k.key])
    const pool = this.#connect(`${k.id}/${k.username}`, k, () => ({ username: k.username, password: this.#decrypt(k.password_encrypted, k.id, k.username) }))
    return { key: k.key, database: k.id, pool, schema: k.schema, until: k.until }
  }

  /** 查過不必調整的，內容沒變就不用再算。 */
  #fits = new Map<string, string>()
  /** 保管的人看得到的變少了，金鑰跟著變少；只會更嚴，不會放寬。算不出來時停用，請他重新確認範圍。 */
  async #fitKey(id: string, keyId: string, user: string, saved: Record<string, RowLimit>) {
    const own = await new Meta(this.#db, id, user).savedLimitsOf(user), sign = JSON.stringify([own, saved])
    if (!own.length || this.#fits.get(keyId) === sign) return
    const manager = await this.owner(id)
    if (manager === user) return
    const key = (await this.keys(id, manager)).find((x) => x.id === keyId)!, next: Record<string, RowLimit> = {}, left = key.tables.filter((t) => !own.some((l) => l.name === t && l.hidden))
    const apart = detached((await this.#catalog(id, manager)).cat, own, left).map((d) => d.detail), tables = left.filter((t) => !apart.includes(t))
    let lost = !tables.length
    for (const l of own) {
      if (!tables.includes(l.name)) continue
      const now: RowLimit = saved[l.name] ?? { match: 'all', filters: [] }, columns = { ...now.columns }
      for (const [f, how] of Object.entries(l.columns)) if (columns[f] !== 'hide') columns[f] = how
      const same = now.match === l.match && isDeepStrictEqual(now.filters, l.filters), has = now.match === 'all' && l.match === 'all' && l.filters.every((f) => now.filters.some((x) => isDeepStrictEqual(x, f)))
      const all = (x: { match: string; filters: unknown[] }) => x.match === 'all' || x.filters.length < 2
      const filters = !l.filters.length || same || has ? now.filters : !now.filters.length ? l.filters : all(now) && all(l) ? [...now.filters, ...l.filters] : null
      if (!filters || filters.some((f) => f.op === 'isMe' || columns[f.field])) { lost = true; break }
      const limit: RowLimit = { match: filters === now.filters ? now.match : now.filters.length ? 'all' : l.match, filters, columns }
      if (!isDeepStrictEqual({ match: now.match, filters: now.filters, columns: now.columns ?? {} }, limit)) next[l.name] = limit
    }
    if (!lost && (Object.keys(next).length || tables.length < key.tables.length)) await this.setKeyTables(id, manager, keyId, tables, next).catch((e: unknown) => { console.error(e); lost = true })
    if (lost) {
      await this.#db.query('update tabloom.keys set paused_at = coalesce(paused_at, now()), old_hash = null, old_until = null where id = $1', [keyId])
      throw new UserError('負責這把金鑰的人現在看得到的資料變少了，所以先停用。請他在 tabloom 的「系統對接」重新申請。', 401)
    }
    const { rows: [now] } = await this.#db.query<{ limits: Record<string, RowLimit> }>('select limits from tabloom.keys where id = $1', [keyId])
    this.#fits.set(keyId, JSON.stringify([own, now!.limits]))
  }

  async #account(id: string, accountId: string) {
    const { rows: [row] } = await this.#db.query<Pick<AppAccount, 'name' | 'username' | 'access'>>(
      'select name, username, access from tabloom.accounts where id = $1 and database_id = $2', [accountId, id])
    if (!row) throw new UserError('找不到這個帳號，可能已經刪除。', 404)
    return row
  }

  /** 交給申請的人的連線資料。 */
  async connectionOf(id: string, name: string, credentials: Credentials) { return this.#connection(await this.#owned(id, await this.owner(id)), name, credentials) }

  #connection({ host, port, database, schema, ssl }: Target, name: string, credentials: Credentials): AppConnection {
    return { name, host, port, database, schema, ssl, ...credentials }
  }

  async members(id: string, userId: string): Promise<Members> {
    await this.#owned(id, userId)
    // 剛改過群組的限制時，有人會換成照另一個群組，名單要馬上看得出來。
    await this.sync({ database: id })
    const { rows } = await this.#db.query<Omit<Member, 'limits'> & { username: string | null; saved: Omit<MemberLimit, 'active'>[] }>(
      `select u.id::text as "userId", m.username, coalesce((select json_agg(l.config || jsonb_build_object('table', l.table_name) order by l.table_name)
                from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id), '[]') as saved,
              u.email, u.id = d.owner_id as owner, not u.active as off, m.username is not null as connected, m.access,
              u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email) as pending, to_json(m.until) #>> '{}' as until,
              (select g.name from tabloom.shares s join tabloom.groups g on g.id = s.group_id join tabloom.group_people p on p.group_id = s.group_id
                where s.database_id = d.id and p.user_id = m.user_id and d.owner_id <> m.user_id order by g.name limit 1) as "group"
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where d.id = $1 and m.share_id is null order by owner desc, u.email`, [id])
    const { pool, schema } = await this.#admin(id, userId)
    // 刪除、還沒過 7 天的表格不列出來；救回來時限制還在。
    const { rows: aside } = await this.#db.query<{ name: string }>(`select table_name as name from tabloom.views where database_id = $1 and kind = 'base' and config ? 'deleted'`, [id])
    const present = (saved: Omit<MemberLimit, 'active'>[]) => saved.filter((l) => !aside.some((a) => a.name === l.table))
    try {
      const members: Member[] = []
      for (const { username, saved, off, ...m } of rows) members.push({ ...m, ...(off && { off }), limits: saved.length ? await this.#limits(pool, schema, username!, present(saved)) : [] })
      const groups: GroupShare[] = []
      for (const { username, saved, ...g } of await this.#shares(id)) groups.push({ ...g, limits: await this.#limits(pool, schema, username, present(saved)) })
      const { rows: admins } = await this.#db.query<{ email: string }>('select email from tabloom.users where admin and active order by email')
      return { members, groups, ...await myRole(pool), admins: admins.map((a) => a.email) }
    } catch (e) {
      throw explainConnectError(e) ?? e
    }
  }

  /** tabloom 替他建立帳號的同事；使用自己帳號的人，權限不歸這裡管。 */
  async managedMember(id: string, ownerId: string, memberId: string): Promise<Managed> {
    await this.#owned(id, ownerId)
    return this.memberOf(id, memberId)
  }
  /** 同上；呼叫的人要先確認他能不能決定（access/sharing.ts）。 */
  async memberOf(id: string, memberId: string): Promise<Managed> {
    if (memberId.startsWith(GROUP)) {
      const { id: share, name, username, access } = await this.#share(id, memberId.slice(GROUP.length))
      return { user: GROUP + share, username, email: `群組「${name}」`, access }
    }
    const { rows: [m] } = await this.#db.query<Managed>(
      `select u.id::text as user, u.email, m.username, m.access from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.id::text = $2 and m.access is not null and m.username is not null`, [id, memberId])
    if (!m) throw new UserError('只能設定由 tabloom 建立帳號的同事。使用自己帳號的人，請資料庫管理者設定。', 409)
    return m
  }

  /** 誰可以同意、哪些人改要同意，都記著資料庫的帳號，換了帳號要重新設定。 */
  /** 換了調整表格的人，能同意的人也跟著換。 */
  async managersChanged(id: string) { await this.#syncGates(id) }
  async #syncGates(id: string) {
    if (!(await this.#db.query('select from tabloom.gates where database_id = $1 limit 1', [id])).rowCount) return
    const { pool, schema } = await this.#admin(id, await this.owner(id))
    await restructure(pool, (tx) => syncGates(tx, this.#db, id, schema))
  }

  /**
   * 加入成員或改變權限。access 是 null 時，對方要自己輸入 PostgreSQL 帳號。回傳沒有資格分享的表格。
   * hidden 是新加入時不給看的表格，在他連得進來之前就藏好；open 是以前藏起來、這次管理者看過決定要給的；until 沒有寫時，已經是成員的照原本的。
   */
  async share(id: string, ownerId: string, member: { id: string; email: string }, access: Access | null, given: { hidden?: string[]; open?: string[]; until?: string | null } = {}): Promise<Omit<Shared, 'token'>> {
    const { until } = given
    if (until && !(Date.parse(until) > Date.now())) throw new UserError('期限要在今天以後。')
    const shared = await this.#invite(id, ownerId, member, access, given)
    // 管理者剛決定過，不必再請他確認。
    await this.#db.query('update tabloom.members set kept_at = now(), asked_at = null, asked_why = null, asked_mail = null where database_id = $1 and user_id = $2', [id, member.id])
    if (until !== undefined) await this.#db.query('update tabloom.members set until = $3 where database_id = $1 and user_id = $2', [id, member.id, until])
    // 管理者同意了，以前移除過的紀錄與還沒回覆的申請就不用再留著。
    await this.#db.query('delete from tabloom.blocked where database_id = $1 and user_id = $2', [id, member.id])
    await this.#db.query(`update tabloom.requests set state = 'approved', done_at = now(), by_id = $3 where database_id = $1 and user_id = $2 and state = 'waiting' and (access = 'view' or $4)`, [id, member.id, ownerId, access !== 'view'])
    return shared
  }

  async #invite(id: string, ownerId: string, member: { id: string; email: string }, access: Access | null, { hidden = [], open = [], until = null }: { hidden?: string[]; open?: string[]; until?: string | null }): Promise<Omit<Shared, 'token'>> {
    const target = await this.#owned(id, ownerId)
    if (member.id === ownerId) throw new UserError('你是管理者，本來就可以使用全部的內容。')
    const { rows: [current] } = await this.#db.query<{ username: string | null; access: Access | null; share: string | null }>(
      'select username, access, share_id::text as share from tabloom.members where database_id = $1 and user_id = $2', [id, member.id])
    // 從群組改成個別設定，沿用群組的限制；剛離開群組的人在離開時就記下了。
    if (current?.share) await this.#leaveGroup(id, member.id)
    if (!access) {
      if (current?.access) throw new UserError('這位成員已經有 tabloom 建立的帳號。要改用自己的帳號，請先移除再重新加入。', 409)
      await this.#db.query('insert into tabloom.members (database_id, user_id, until) values ($1, $2, $3) on conflict (database_id, user_id) do update set share_id = null, until = excluded.until', [id, member.id, until])
      return { unshared: [] }
    }
    const { pool, schema } = await this.#admin(id, ownerId)
    if (current?.access && current.username) {
      const unshared = await this.#changeAccess(id, pool, schema, { username: current.username, user: member.id }, access)
      await this.#db.query('update tabloom.members set access = $3 where database_id = $1 and user_id = $2', [id, member.id, access])
      // 降級後，原本由他調整的表格改由管理者負責。
      if (access === 'view') await this.#db.query(`with kept as (${keepDuties('g.database_id = $1 and g.user_id = $2')}) delete from tabloom.managers where database_id = $1 and user_id = $2`, [id, member.id])
      await this.#syncGates(id)
      await this.#syncDrafts(id)
      return { unshared }
    }
    let restored: string[]
    const { unshared, ...credentials } = await createRole(pool, schema, member.email, access, await this.#closed(id, member.id), await this.#pairings(id))
    try {
      await this.#test(target, credentials).catch((e) => {
        throw e instanceof UserError ? new UserError(`已經可以建立帳號，但新帳號連不上資料庫：${e.message}`, 409) : e
      })
      restored = await transaction(this.#db, async (settings) => {
        await settings.query(
          `insert into tabloom.members (database_id, user_id, access, until) values ($1, $2, $3, $4)
           on conflict (database_id, user_id) do update set access = excluded.access, until = excluded.until, share_id = null`, [id, member.id, access, until])
        return (await this.#restore(settings, pool, schema, id, ownerId, { user: member.id, username: credentials.username, email: member.email, access }, member.id, hidden, open)).restored
      })
      await this.#save(id, member.id, credentials)
      await this.#syncGates(id)
      await this.#syncDrafts(id)
    } catch (e) {
      await dropRole(pool, credentials.username).catch(() => {})
      throw e
    }
    await this.#syncGone(id).catch(() => {})
    return { unshared, ...(restored.length && { restored }) }
  }

  /**
   * 以前移除過的同事加回來、再分享給同一個群組時，沿用當時的限制；who 是記在誰的名下，hidden 是這次選的。
   * 他還連不進來，所以不會有人先看到。
   */
  async #restore(settings: pg.PoolClient, pool: pg.Pool, schema: string, id: string, ownerId: string, member: Managed, who: string, hidden: string[], open: string[] = []) {
    const meta = new Meta(settings, id, ownerId), before = (await settings.query('select from tabloom.past_limits where database_id = $1 and who = $2 limit 1', [id, who])).rowCount
    // 負責人決定收起來的欄位：透過群組進來的人不在名單上，一開始就看不到。個別邀請的人照邀請的人選的。
    // 系統覺得敏感、還沒有人決定過的也先收起來，等負責人確認。
    const graded = member.user.startsWith(GROUP)
    if (!before && !hidden.length && !graded) return { restored: [], covered: 0 }
    return transaction(pool, async (tx) => {
      const cat = await Catalog.load(tx, schema, meta, null, true), all = (await reviveMember(settings, id, who, cat, tx)).filter((p) => !(p.limit.hidden && open.includes(p.table)))
      const past = [...all.filter((p) => !hidden.includes(p.table)), ...hidden.map((name) => ({ table: cat.table(name).name, limit: { match: 'all', filters: [], hidden: true } as RowLimit }))]
      const sensitive = graded ? await coveredIn(settings, tx, cat, id, member.access === 'view') : null
      // 這一下每張正式的表都看過了。
      if (graded && member.access === 'view') await know(settings, tx, id, [...(await tableOids(tx, cat, cat.tables.filter((t) => !t.draft))).values()])
      for (const [table, columns] of sensitive?.found ?? []) {
        const at = past.findIndex((p) => p.table === table), next = cover(past[at]?.limit, columns)
        if (next) past.splice(at < 0 ? past.length : at, at < 0 ? 0 : 1, { table, limit: next })
      }
      // 受限制的表不再由他負責，否則他看得到全部。
      if (!member.user.startsWith(GROUP)) await settings.query('delete from tabloom.managers where database_id = $1 and user_id = $2 and table_name = any($3)', [id, member.user, past.map((p) => p.table)])
      // 條件可能互相參照，所以先全部存好再套用。
      for (const { table, limit } of past) await meta.saveLimit(table, member.user, limit)
      for (const { table, limit } of past) {
        const t = cat.table(table), closed: RowLimit = { match: 'all', filters: [], hidden: true }
        if (await attempt(tx, () => applyLimit(tx, cat, t, limit, member))) continue
        await meta.saveLimit(table, member.user, closed)
        await applyLimit(tx, cat, t, closed, member)
      }
      await forget(settings, id, who)
      return { restored: all.flatMap((p) => (cat.aside.some((g) => g.table === p.table) ? [] : [p.table])), covered: sensitive?.undecided ?? 0 }
    })
  }

  async setAccess(id: string, ownerId: string, memberId: string, access: Access, given: { until?: string | null } = {}): Promise<Omit<Shared, 'token'>> {
    await this.#owned(id, ownerId)
    const { rows: [member] } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.id = $2`, [id, memberId])
    if (!member) throw new UserError('找不到這位成員。', 404)
    return this.share(id, ownerId, member, access, given)
  }

  // ---- 停用、封存與刪除 ----

  /**
   * 換到另一個狀態。先改設定，成員馬上就受影響，資料庫連不上也一樣；
   * 直接連線的帳號要改資料庫裡的權限，改不了的回傳名稱，由負責人請資料庫管理者處理。
   */
  setState(id: string, ownerId: string, from: DbState, to: DbState, settle: (tx: pg.PoolClient) => Promise<void>) { return this.#inLine(id, () => this.#setState(id, ownerId, from, to, settle)) }
  async #setState(id: string, ownerId: string, from: DbState, to: DbState, settle: (tx: pg.PoolClient) => Promise<void>): Promise<string[]> {
    await this.#owned(id, ownerId)
    await transaction(this.#db, async (tx) => {
      const { rowCount } = await tx.query('update tabloom.databases set state = $3, state_at = now(), outside_at = null, sealed = null, kept_at = case when $3 = \'active\' then now() else kept_at end where id = $1 and state = $2', [id, from, to])
      if (!rowCount) throw new UserError('剛才有人改過狀態，請重新整理再看一次。', 409)
      await settle(tx)
    })
    this.#states.set(id, to)
    this.#forgetAll(id)
    return this.#limitAccounts(id, ownerId, to)
  }

  async #limitAccounts(id: string, ownerId: string, state: DbState) {
    const accounts = (await this.#managed(id)).filter((m) => !m.user), left: string[] = []
    if (!accounts.length) return left
    // 在「系統對接」停用或已經到期的，恢復使用資料庫時不會跟著打開。
    const { rows: off } = await this.#db.query<{ username: string }>('select username from tabloom.accounts where database_id = $1 and (paused_at is not null or expires_at <= now())', [id])
    const admin = await this.#admin(id, ownerId).catch(() => null)
    for (const a of accounts) {
      try {
        if (!admin) throw new Error('連不上')
        await this.#changeAccess(id, admin.pool, admin.schema, a, a.access)
        await setLogin(admin.pool, a.username, state !== 'archived' && !off.some((o) => o.username === a.username))
      } catch { left.push(a.name) }
    }
    return left
  }

  #forgetAll(id: string) { for (const key of [...this.#pools.keys()]) if (key.startsWith(`${id}/`)) this.#forget(key) }

  /** 用負責人的連線看資料庫的大小與狀況；只看系統目錄，不讀內容。 */
  async inspect(id: string): Promise<Facts> {
    const { pool, schema } = await this.#admin(id, await this.owner(id))
    try {
      const { rows: [r] } = await pool.query<Facts>(FACTS, [schema])
      return r!
    } catch (e) { throw explainConnectError(e) ?? e }
  }

  /** 刪除時會一起刪掉哪些表。 */
  async tableList(id: string, ownerId: string) {
    const { pool, schema } = await this.#admin(id, ownerId)
    return (await pool.query<{ name: string; oid: number }>(TABLES, [schema])).rows
  }

  // ---- 測試區重建示範資料（playground.ts） ----

  /** 換下來的舊內容，還沒有重建過時是 null。 */
  async before(id: string) {
    return (await this.#db.query<{ id: string }>(BESIDE, [id, BEFORE])).rows[0]?.id ?? null
  }

  /** 同一個伺服器上另開一個空的 schema，用負責人的帳號加入，用來準備新的內容。大家正在用的完全不動。 */
  async prepareNext(id: string): Promise<{ id: string; owner: string }> {
    const owner = await this.owner(id), row = await this.#owned(id, owner)
    inUse(row, '重建')
    const { pool } = await this.#admin(id, owner)
    // 上次做到一半就停掉的。
    for (const old of (await this.#db.query<{ id: string }>(BESIDE, [id, NEXT])).rows) await this.dropNext(old.id)
    const schema = NEXT + randomBytes(4).toString('hex')
    await pool.query(`create schema ${quote(schema)}`)
    return { id: await this.#beside(this.#db, row, owner, `${row.name}（準備中）`, schema), owner }
  }

  async #beside(db: Db, row: MemberRow, owner: string, name: string, schema: string) {
    const { rows: [d] } = await db.query<{ id: string }>(
      `insert into tabloom.databases (name, host, port, database, schema_name, ssl, owner_id) values ($1, $2, $3, $4, $5, $6, $7) returning id::text`,
      [name, row.host, row.port, row.database, schema, row.ssl, owner])
    await db.query('insert into tabloom.members (database_id, user_id, username, password_encrypted) values ($1, $2, $3, $4)',
      [d!.id, owner, row.username, this.#secrets.encrypt(this.#decrypt(row.password_encrypted!, row.id, owner), `${d!.id}/${owner}`)])
    return d!.id
  }

  /** 準備到一半不要了。 */
  async dropNext(id: string) {
    const owner = await this.owner(id), { pool, schema } = await this.#admin(id, owner)
    if (!schema.startsWith(NEXT)) throw new Error('只能刪除準備中的內容。')
    await pool.query(`drop schema if exists ${quote(schema)} cascade`)
    await this.#remove(id, owner)
  }

  /**
   * 把準備好的換上去，一次完成：中途出錯時，正在用的完全不變。成員、群組與帳號照舊；
   * 原本的表格與畫面換到只有負責人看得到的「重建前」，更早的那一次刪除。seen 是按的人看到的表名。
   */
  swapNext(id: string, next: string, seen: string[] | null, done: (tx: pg.PoolClient, tables: number) => Promise<void>) {
    return this.#inLine(id, async () => {
      const owner = await this.owner(id), row = await this.#owned(id, owner)
      inUse(row, '重建')
      const { pool, schema } = await this.#admin(id, owner), ready = await this.#get(next, owner)
      if (!ready.schema.startsWith(NEXT)) throw new Error('只能換上準備好的內容。')
      const old = (await this.#db.query<{ id: string; schema: string }>(BESIDE, [id, BEFORE])).rows
      const { rows: keys } = await this.#db.query<{ username: string; user: null }>('select username, null as user from tabloom.keys where database_id = $1', [id])
      const managed = await this.#managed(id), before = BEFORE + randomBytes(4).toString('hex')
      await transaction(this.#db, async (settings) => {
        await settings.query('select from tabloom.databases where id = any($1) order by id for update', [[id, next]])
        const aside = await this.#beside(settings, row, owner, `${row.name}（重建前）`, before)
        await settings.query('delete from tabloom.teams where view_id in (select v.id from tabloom.views v where v.database_id = $1)', [id])
        // 定時的報告用到頻道，所以先刪。
        const { rows: about } = await settings.query<{ name: string }>(
          `select c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
            where c.table_schema = 'tabloom' and c.column_name = 'database_id' and t.table_type = 'BASE TABLE' and c.table_name <> all($1) order by c.table_name <> 'deliveries', 1`, [[...KEPT, ...CARRIED]])
        for (const { name } of about) await settings.query(`delete from tabloom.${quote(name)} where database_id = $1`, [id])
        await settings.query(`update tabloom.shares set limits = '{}' where database_id = $1`, [id])
        for (const name of CARRIED) {
          await settings.query(`update tabloom.${name} set database_id = $2 where database_id = $1`, [id, aside])
          await settings.query(`update tabloom.${name} set database_id = $2 where database_id = $1`, [next, id])
        }
        await settings.query('delete from tabloom.databases where id = $1', [next])
        const tables = await restructure(pool, async (tx) => {
          for (const b of old) await tx.query(`drop schema if exists ${quote(b.schema)} cascade`)
          await tx.query(`create schema ${quote(before)}`)
          const names = (await tx.query<{ name: string }>(TABLES, [schema])).rows.map((t) => t.name)
          if (seen && (names.length !== seen.length || names.some((n) => !seen.includes(n)))) throw new UserError('現在的表格和你剛才看到的不一樣，所以沒有重建。請重新打開再看一次。', 409)
          for (const [from, to] of [[schema, before], [ready.schema, schema]] as const) {
            const { rows } = await tx.query<{ name: string; kind: string; mine: boolean }>(
              `select c.relname as name, c.relkind as kind, pg_has_role(c.relowner, 'usage') as mine from pg_class c where c.relnamespace = $1::regnamespace and c.relkind in ('r', 'p', 'f')
                  and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') order by 1`, [quote(from)])
            const others = rows.filter((t) => !t.mine)
            if (others.length) throw new UserError(`有 ${others.length} 張表不是用負責人的資料庫帳號建立的（${others.slice(0, 5).map((t) => t.name).join('、')}），所以沒有重建。請資料庫管理者處理。`, 409)
            for (const t of rows) await tx.query(`alter ${t.kind === 'f' ? 'foreign ' : ''}table ${quote(from)}.${quote(t.name)} set schema ${quote(to)}`)
          }
          await tx.query(`drop schema ${quote(ready.schema)}`)
          for (const m of managed) await grant(tx, schema, m.username, m.access)
          await syncGates(tx, settings, id, schema)
          return names.length
        })
        await done(settings, tables)
      })
      this.#forgetAll(next)
      // 以下只是收拾，沒做完也不影響新的內容。
      for (const k of keys) this.#forget(`${id}/${k.username}`)
      await this.#dropRoles(id, owner, keys)
      for (const b of old) await this.#remove(b.id, owner).catch((e: Error) => console.error(`更早的備份沒有清乾淨：${e.message}`))
    })
  }

  /** 有沒有用別的名稱或別的主機名稱加入同一份資料。連不上的那一個無法確認，名稱相同就當作是。 */
  async #twin(row: MemberRow, me: pg.Pool) {
    const { rows } = await this.#db.query<{ id: string; owner: string; schema: string; same: boolean }>(
      `select id::text, owner_id::text as owner, schema_name as schema, database = $2 and schema_name = $3 as same from tabloom.databases where id <> $1`, [row.id, row.database, row.schema])
    const who = async (pool: pg.Pool, schema: string) => ({
      ...(await pool.query<{ started: string; place: string }>(PLACE, [schema])).rows[0]!,
      system: await pool.query<{ id: string }>(SYSTEM).then((r) => r.rows[0]!.id, () => null),
    })
    const mine = await who(me, row.schema)
    return (await Promise.all(rows.map(async (d) => {
      try {
        const its = await who((await this.#admin(d.id, d.owner)).pool, d.schema)
        return its.place === mine.place && (its.started === mine.started || (its.system !== null && its.system === mine.system))
      } catch { return d.same }
    }))).some(Boolean)
  }

  /**
   * 刪除全部資料，再移除連線。輪到時才用 check 重新確認能不能刪；刪完以前鎖住設定裡的這一筆，
   * 狀態、負責人與保存規定都不能改，才不會一邊取回、一邊刪掉。
   */
  destroy(id: string, ownerId: string, seen: string[], check: () => Promise<Seal>, done: (gone: { tables: number; rows: number }) => Promise<void>) {
    return this.#inLine(id, async () => {
      const gone = await transaction(this.#db, async (tx) => {
        // 表很大時會等比較久。
        await tx.query('set local idle_in_transaction_session_timeout = 0')
        await tx.query('select from tabloom.databases where id = $1 for update', [id])
        return this.#dropTables(id, ownerId, seen, await check())
      })
      // 資料已經刪了，先留下紀錄，後面清理帳號沒做完也查得到。
      await done(gone)
      return this.#remove(id, ownerId)
    })
  }

  /** 刪除這個 schema 裡的每一張表。seen 是他看到的表名，seal 是封存時記下的。有任何一件事對不上時，一張都不刪。 */
  async #dropTables(id: string, ownerId: string, seen: string[], seal: Seal) {
    const row = await this.#owned(id, ownerId)
    if (row.state !== 'archived') throw new UserError('要先封存才能刪除。', 409)
    // tabloom 自己的設定也是一個 schema，刪掉整個平台就不能用了。
    if (row.schema === 'tabloom') throw new UserError('這裡存的是 tabloom 自己的設定，不能刪除。', 409)
    const { pool, schema } = await this.#admin(id, ownerId)
    if (await this.#twin(row, pool)) throw new UserError('同一份資料也用另一個名稱加入了 tabloom，可能還有人在用，所以不能刪除。只要移除這個連線就好。', 409)
    const ref = (name: string) => `${quote(schema)}.${quote(name)}`
    return restructure(pool, async (tx) => {
      const list = async () => (await tx.query<{ oid: number; name: string; mine: boolean; outside: boolean }>(TABLES, [schema])).rows
      const rows = await list()
      const same = rows.length === seen.length && rows.every((t) => seen.includes(t.name))
      if (!same) throw new UserError('現在的表格和你剛才看到的不一樣，所以沒有刪除。請重新打開再看一次。', 409)
      const others = rows.filter((t) => !t.mine || t.outside)
      if (others.length) throw new UserError(`有 ${others.length} 張表不是用你的資料庫帳號建立的，或接到別的地方（${others.slice(0, 5).map((t) => t.name).join('、')}），所以一張都沒有刪。請資料庫管理者處理。`, 409)
      if (rows.length) await tx.query(`lock table ${rows.map((t) => ref(t.name)).join(', ')} in access exclusive mode`)
      // 鎖住以後才看，才不會漏掉剛改的。
      const { rows: tangled } = await tx.query<{ name: string }>(TANGLED, [schema])
      if (tangled.length) throw new UserError(`有些表分成好幾張存放，其中有別人的，或放在別的地方（${tangled.slice(0, 5).map((t) => t.name).join('、')}），所以一張都沒有刪。請資料庫管理者處理。`, 409)
      const now = await list()
      if (now.length !== rows.length || now.some((t) => !seal.tables.includes(t.oid))) throw new UserError('封存之後有人新增或換過表格，所以沒有刪除。請先取回看一看，確定不要了再重新封存。', 409)
      await this.#untouched(tx, rows.map((t) => ref(t.name)), seal)
      const { rows: [facts] } = await tx.query<Facts>(FACTS, [schema])
      if (rows.length) await tx.query(`drop table ${rows.map((t) => ref(t.name)).join(', ')} restrict`).catch((e: Error & { code?: string }) => {
        if (e.code === '2BP01') throw new UserError('資料庫裡還有別的程式用到這些表（例如檢視或另一個 schema 的表），所以一張都沒有刪。請資料庫管理者確認。', 409)
        throw e
      })
      return { tables: rows.length, rows: facts!.rows }
    })
  }

  /**
   * 封存之後有沒有人新增或改過任何一筆。PostgreSQL 數的筆數會晚幾秒，剛寫的看不到，所以直接看每一筆是哪個交易寫的。
   * 每一筆只記編號的後 32 位元，換算成離現在多久再比。
   */
  async #untouched(tx: pg.PoolClient, tables: string[], seal: Seal) {
    // 表很大時要看比較久；藏起來的列也要看到，看不到就讓它出錯，不要當作沒有。
    await tx.query(`set local statement_timeout = '10min'; set local row_security = off`)
    const { rows: [now] } = await tx.query<{ xid: string; past: string }>('select x::text as xid, (x - $1::numeric)::text as past from (select pg_snapshot_xmax(pg_current_snapshot())::text::numeric as x) s', [seal.xid])
    if (now!.past.startsWith('-')) throw new UserError('這個資料庫在封存之後換過伺服器或還原過，所以沒有刪除。請先取回看一看，再重新封存。', 409)
    for (const table of tables) {
      const query = { text: `select from ${table} where mod(mod($1::numeric - xmin::text::numeric, 4294967296) + 4294967296, 4294967296) <= $2::numeric limit 1`, values: [now!.xid, now!.past], query_timeout: 610_000 }
      if ((await tx.query(query)).rowCount) throw new UserError('封存之後還有別的程式寫入過這份資料，所以沒有刪除。請先找出是誰在用；確定不要了，再取回、重新封存一次。', 409)
    }
  }

  /**
   * 管理者把整個資料庫交給另一位成員。對方沿用原本的資料庫連線（看不到密碼），以前的限制與帳號一併拿掉；
   * 原本的管理者換成一個新的帳號，只能改資料。資料庫帳號不能建立別的帳號時，他要自己輸入帳號才能再用。
   */
  async handOver(id: string, ownerId: string, memberId: string): Promise<{ kept: boolean; leftover: string[]; to: string }> {
    // 連按兩次時，兩邊同時增減帳號會互相卡到，留下沒用到的帳號，所以一次只做一個。
    if (this.#handing.has(id)) throw new UserError('正在交接，請等一下再看。', 409)
    this.#handing.add(id)
    return this.#inLine(id, () => this.#handOver(id, ownerId, memberId)).finally(() => this.#handing.delete(id))
  }
  readonly #handing = new Set<string>()

  /**
   * 管理者的帳號停用之後，由他指定的代理人接手。停用的人不再是成員，恢復之後要由新的管理者重新邀請。
   * done 和換人在同一個交易裡，紀錄不會少。
   */
  async takeOver(id: string, deputyId: string, done: (tx: pg.PoolClient, db: { id: string; name: string }, from: string) => Promise<void>): Promise<{ leftover: string[] }> {
    // 使用期限到了，或已經不在分享到的群組裡的人，先移除再判斷。
    await this.expire(deputyId)
    await this.sync({ user: deputyId })
    if (this.#handing.has(id)) throw new UserError('正在交接，請等一下再看。', 409)
    this.#handing.add(id)
    return this.#inLine(id, async () => {
      const { rows: [d] } = await this.#db.query<{ name: string; owner: string; email: string; active: boolean; deputy: string | null; left: boolean }>(
        `select d.name, d.owner_id::text as owner, o.email, o.active, d.deputy_id::text as deputy, m.password_encrypted is not null as left
           from tabloom.databases d join tabloom.users o on o.id = d.owner_id left join tabloom.members m on m.database_id = d.id and m.user_id = d.owner_id where d.id = $1`, [id])
      if (d?.deputy !== deputyId) throw new UserError('只有代理人可以接手。', 403)
      if (d.active) throw new UserError(`負責人（${d.email}）的帳號還在使用，請他自己交給你。`, 409)
      if (!d.left) throw new UserError(`負責人（${d.email}）沒有留下連線用的資料庫帳號，所以不能接手。請系統管理員先恢復他的帳號。`, 409)
      const { leftover } = await this.#handOver(id, d.owner, deputyId, (tx) => done(tx, { id, name: d.name }, d.email))
      return { leftover }
    }).finally(() => this.#handing.delete(id))
  }

  /** 有 gone 時是代理人接手：原本的管理者已經停用，不替他建立帳號，也不再是成員。 */
  async #handOver(id: string, ownerId: string, memberId: string, gone?: (tx: pg.PoolClient) => Promise<void>): Promise<{ kept: boolean; leftover: string[]; to: string }> {
    const target = await this.#owned(id, ownerId)
    if (memberId === ownerId) throw new UserError('你已經是管理者了。')
    if (!target.username || !target.password_encrypted) throw new UserError('請先輸入你的資料庫帳號，才能交給別人。', 409)
    const { rows: [to] } = await this.#db.query<{ email: string; active: boolean; pending: boolean }>(
      `select u.email, u.active, u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email) as pending
         from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.id::text = $2`, [id, memberId])
    if (!to) throw new UserError('找不到這位成員。', 404)
    if (!to.active) throw new UserError('這位同事的帳號已經停用，請選別人。', 409)
    if (to.pending) throw new UserError('對方還沒開啟邀請連結，等他登入過再交給他。', 409)
    const main: Credentials = { username: target.username, password: this.#decrypt(target.password_encrypted, id, ownerId) }
    // 先確定這組帳號連得上，不要把打不開的資料庫交出去。
    await this.#test(target, main)
    const { rows: [me] } = await this.#db.query<{ email: string }>('select email from tabloom.users where id = $1', [ownerId])
    const { pool, schema } = await this.#admin(id, ownerId)
    const mine = !gone && (await myRole(pool)).canCreateAccounts ? await createRole(pool, schema, me!.email, 'edit', await this.#closed(id, ownerId), await this.#pairings(id)) : null
    let old: { username: string | null; access: Access | null } | undefined
    try {
      if (mine) await this.#test(target, mine)
      old = await transaction(this.#db, async (tx) => {
        // 同時按兩次，或同時移除對方時，只有一邊會成功。
        const { rowCount } = await tx.query('select from tabloom.databases where id = $1 and owner_id = $2 for update', [id, ownerId])
        const { rows: [was] } = await tx.query<{ username: string | null; access: Access | null }>('select username, access from tabloom.members where database_id = $1 and user_id = $2 for update', [id, memberId])
        if (!rowCount || !was) throw new UserError('剛才有人改過成員，請重新整理再試一次。', 409)
        // 對方也可能剛被停用；交給他的話，就沒有人能管理了。
        if (!(await tx.query('select from tabloom.users where id = $1 and active for share', [memberId])).rowCount) throw new UserError('對方的帳號剛才停用了，所以沒有換人。', 409)
        // 連線測試時，負責人的帳號可能剛好恢復了。鎖住他的帳號，交接完才能再改。
        if (gone && !(await tx.query('select from tabloom.databases d join tabloom.users o on o.id = d.owner_id where d.id = $1 and d.deputy_id = $2 and not o.active for share of o', [id, memberId])).rowCount) throw new UserError('負責人的帳號剛才恢復了，所以沒有接手。', 409)
        const save = (user: string, c: Credentials | null, access: Access | null) => tx.query('update tabloom.members set username = $3, password_encrypted = $4, access = $5, share_id = null, until = null, kept_at = now(), asked_at = null, asked_why = null, asked_mail = null where database_id = $1 and user_id = $2',
          [id, user, c?.username ?? null, c && this.#secrets.encrypt(c.password, `${id}/${user}`), access])
        await save(memberId, main, null)
        await save(ownerId, mine, mine && 'edit')
        await tx.query('delete from tabloom.limits where database_id = $1 and user_id = $2', [id, memberId])
        await tx.query('delete from tabloom.managers where database_id = $1 and user_id = $2', [id, memberId])
        await forget(tx, id, memberId)
        await tx.query('update tabloom.databases set owner_id = $2, deputy_id = nullif(deputy_id, $2) where id = $1', [id, memberId])
        if (gone) {
          // 他可能也在分享到的群組裡，不記下來的話帳號恢復後又會進來。
          await tx.query('insert into tabloom.blocked values ($1, $2) on conflict do nothing', [id, ownerId])
          await tx.query('delete from tabloom.members where database_id = $1 and user_id = $2', [id, ownerId])
          // 他自己負責的表，跟著整個資料庫一起交接。
          await tx.query('update tabloom.checks set user_id = $3 where database_id = $1 and user_id = $2', [id, ownerId, memberId])
          await this.#stopMail(tx, id, ownerId)
          await gone(tx)
        }
        return was
      })
    } catch (e) {
      // 別人剛交接完時，這裡的連線已經關掉，用現在的管理者去刪。
      if (mine) await this.owner(id).then((user) => this.#admin(id, user)).then((m) => dropRole(m.pool, mine.username)).catch(() => {})
      throw e
    } finally {
      this.#forget(`${id}/${ownerId}`)
      this.#forget(`${id}/${memberId}`)
    }
    await this.#syncGates(id)
    await this.#syncDrafts(id)
    return { kept: !!mine, to: to.email, leftover: old.access && old.username ? await this.#dropRoles(id, memberId, [{ username: old.username, user: memberId }]) : [] }
  }

  async removeMember(id: string, userId: string, memberId: string): Promise<string[]> {
    await this.#owned(id, userId)
    if (memberId === userId) throw new UserError('不能移除自己；不再使用時可以移除整個連線。')
    return this.#removeMember(id, memberId)
  }

  // ---- 分享給整個群組 ----

  /** 分享給哪些群組，各有誰；removed 是在群組裡、但以前移除過的人，所以進不來。 */
  async #shares(id: string) {
    const { rows } = await this.#db.query<Omit<GroupShare, 'limits'> & { username: string; saved: Omit<MemberLimit, 'active'>[] }>(
      `with ${BEST} select s.id::text, g.name, g.claim is not null as company, g.claim = '*' as everyone, s.access, s.username,
              coalesce((select json_agg(t.value || jsonb_build_object('table', t.key) order by t.key) from jsonb_each(s.limits) t), '[]') as saved,
              coalesce((select json_agg(json_build_object('id', u.id::text, 'email', u.email) order by u.email) from tabloom.members m join tabloom.users u on u.id = m.user_id where m.share_id = s.id and u.active), '[]') as people,
              coalesce((select json_agg(json_build_object('id', u.id::text, 'email', u.email) order by u.email) from tabloom.group_people p join tabloom.users u on u.id = p.user_id
                         join tabloom.blocked b on b.database_id = s.database_id and b.user_id = u.id where p.group_id = s.group_id and u.active), '[]') as removed,
              coalesce((select json_agg(json_build_object('email', u.email, 'group', og.name) order by u.email) from tabloom.group_people p join tabloom.users u on u.id = p.user_id
                         join tabloom.members m on m.database_id = s.database_id and m.user_id = u.id join tabloom.shares o on o.id = m.share_id and o.id <> s.id join tabloom.groups og on og.id = o.group_id
                        where p.group_id = s.group_id and u.active), '[]') as elsewhere,
              coalesce((select json_agg(json_build_object('email', u.email, 'follows', case when m.share_id is null then u.id::text else '${GROUP}' || b.share_id end) order by u.email)
                          from tabloom.group_people p join tabloom.users u on u.id = p.user_id and u.active join tabloom.members m on m.database_id = s.database_id and m.user_id = u.id
                          left join best b on b.database_id = s.database_id and b.user_id = u.id
                         where p.group_id = s.group_id and u.id <> d.owner_id and (m.share_id is null or b.share_id <> s.id)), '[]') as away
         from tabloom.shares s join tabloom.groups g on g.id = s.group_id join tabloom.databases d on d.id = s.database_id where s.database_id = $1 order by g.name`, [id, null, null])
    return rows
  }

  async #share(id: string, shareId: string) {
    const { rows: [s] } = await this.#db.query<{ id: string; name: string; username: string; access: Access; claim: string | null }>(
      `select s.id::text, g.name, g.claim, s.username, s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1 and s.id::text = $2`, [id, shareId])
    if (!s) throw new UserError('找不到這個群組，可能已經停止分享。', 404)
    return s
  }

  /**
   * 預設公開：新的資料庫建立時就分享給「全公司」（只能看）。只在還沒有任何表的時候做：
   * 新建的表有草稿這一關，原本就有的表沒有，不能讓它們一接上就被全公司看到。
   * none 是還沒有「全公司」這個群組；tables 是裡面已經有表，先不分享；failed 是帳號建不出來。
   */
  async shareEveryone(id: string, ownerId: string): Promise<EveryoneShared> {
    const { rows: [group] } = await this.#db.query<{ id: string }>(`select id::text from tabloom.groups where claim = '*'`)
    if (!group) return 'none'
    const { pool, schema } = await this.#admin(id, ownerId)
    const { rows: [t] } = await pool.query<{ n: number }>(`select count(*)::int as n from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE'`, [schema])
    if (t!.n) return 'tables'
    try { await this.addShare(id, ownerId, group.id, 'view', []); return 'shared' } catch (e) {
      if (!(e instanceof UserError)) throw e
      return 'failed'
    }
  }

  /** 存好之後群組裡的人才進得來，所以 hidden 的表格從頭到尾都沒有人看到。 */
  addShare(id: string, ownerId: string, groupId: string, access: 'view' | 'edit', hidden: string[]) { return this.#inLine(id, () => this.#addShare(id, ownerId, groupId, access, hidden)) }
  async #addShare(id: string, ownerId: string, groupId: string, access: 'view' | 'edit', hidden: string[]): Promise<Omit<Shared, 'token'>> {
    const target = await this.#owned(id, ownerId)
    inUse(target, '分享')
    const { rows: [group] } = await this.#db.query<{ name: string; used: boolean; claim: string | null }>(
      'select name, claim, exists (select from tabloom.shares where database_id = $2 and group_id = g.id) as used from tabloom.groups g where id = $1', [groupId, id])
    if (!group) throw new UserError('找不到這個群組，可能已經刪除。', 404)
    if (isEveryone(group) && access !== 'view') throw new UserError(VIEW_ONLY)
    if (group.used) throw new UserError(`已經分享給「${group.name}」了，直接在下面改權限就好。`, 409)
    const { pool, schema } = await this.#admin(id, ownerId)
    const { unshared, ...credentials } = await createRole(pool, schema, 'group', access, await this.#closed(id), await this.#pairings(id))
    let restored: string[], covered: number
    try {
      await this.#test(target, credentials).catch((e) => {
        throw e instanceof UserError ? new UserError(`已經可以建立帳號，但新帳號連不上資料庫：${e.message}`, 409) : e
      })
      ;({ restored, covered } = await transaction(this.#db, async (settings) => {
        const { rows: [s] } = await settings.query<{ id: string }>(
          'insert into tabloom.shares (database_id, group_id, username, password_encrypted, access) values ($1, $2, $3, $4, $5) returning id::text',
          [id, groupId, credentials.username, this.#secrets.encrypt(credentials.password, `${id}/${credentials.username}`), access])
        return this.#restore(settings, pool, schema, id, ownerId, { user: GROUP + s!.id, username: credentials.username, email: `群組「${group.name}」`, access }, TEAM + groupId, hidden)
      }))
    } catch (e) {
      await dropRole(pool, credentials.username).catch(() => {})
      if ((e as { code?: string }).code === '23505') throw new UserError(`已經分享給「${group.name}」了，直接在下面改權限就好。`, 409)
      throw e
    }
    await this.#syncGone(id).catch(() => {})
    await this.sync({ database: id })
    return { unshared, ...(restored.length && { restored }), ...(covered && { covered }) }
  }

  /** 部門調整時，把同一份權限也給另一個群組。先收好限制再建立，所以沿用的方式和「再分享一次」相同。 */
  async copyShare(shareId: string, groupId: string): Promise<{ id: string; database: string }> {
    const { rows: [s] } = await this.#db.query<{ database: string; name: string; access: 'view' | 'edit'; limits: Record<string, RowLimit> }>(
      'select s.database_id::text as database, d.name, s.access, s.limits from tabloom.shares s join tabloom.databases d on d.id = s.database_id where s.id = $1', [shareId])
    if (!s) throw new UserError('有一份分享剛才停止了，請重新看一次。', 409)
    const owner = await this.owner(s.database)
    try {
      const { pool, cat } = await this.#catalog(s.database, owner)
      const now = await shapes(pool, cat)
      await forget(this.#db, s.database, TEAM + groupId)
      await putAway(this.#db, s.database, TEAM + groupId, Object.entries(s.limits).map(([table, limit]) => ({ table, limit })), now)
      await this.addShare(s.database, owner, groupId, s.access, [])
    } catch (e) {
      await forget(this.#db, s.database, TEAM + groupId)
      throw e instanceof UserError ? new UserError(`「${s.name}」沒有換成：${e.message}`, e.status) : e
    }
    const { rows: [made] } = await this.#db.query<{ id: string }>('select id::text from tabloom.shares where database_id = $1 and group_id = $2', [s.database, groupId])
    return { id: made!.id, database: s.database }
  }

  /** 停止一份分享；呼叫的人要自己確認他能不能做。 */
  async dropShare(id: string, shareId: string) { return this.#inLine(id, () => this.#endShare(id, shareId)) }

  /** 換了群組之後，照同一份名單重新設定哪些人改之前要先問。 */
  async regate(ids: string[]) {
    for (const id of ids) await this.#syncGates(id).catch((e: Error) => console.error(`無法更新要先經過同意的設定：${e.message}`))
  }

  setShare(id: string, ownerId: string, shareId: string, access: 'view' | 'edit') { return this.#inLine(id, () => this.#setShare(id, ownerId, shareId, access)) }
  async #setShare(id: string, ownerId: string, shareId: string, access: 'view' | 'edit'): Promise<{ unshared: string[]; covered?: number }> {
    await this.#owned(id, ownerId)
    const { username, claim, access: was } = await this.#share(id, shareId)
    if (isEveryone({ claim }) && access !== 'view') throw new UserError(VIEW_ONLY)
    const { pool, schema } = await this.#admin(id, ownerId)
    const unshared = await this.#changeAccess(id, pool, schema, { username, user: GROUP + shareId }, access)
    await this.#db.query('update tabloom.shares set access = $2 where id = $1', [shareId, access])
    // 從能改變成只能看：他們不再是一起填資料的人，沒有人決定過的敏感欄位和分享給只能看的群組時一樣先收起來。
    let covered = 0
    if (was !== 'view' && access === 'view') {
      const member = await this.memberOf(id, GROUP + shareId)
      await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
        const meta = new Meta(settings, id, ownerId), cat = await Catalog.load(tx, schema, meta, null, true)
        for (const [table, columns] of (await coveredIn(settings, tx, cat, id, true)).found) {
          const next = cover((await meta.savedLimits(table)).find((l) => l.user === member.user)?.limit, columns)
          if (!next) continue
          covered += Object.keys(next.columns ?? {}).length - Object.keys((await meta.savedLimits(table)).find((l) => l.user === member.user)?.limit.columns ?? {}).length
          await meta.saveLimit(table, member.user, next)
          await applyLimit(tx, cat, cat.table(table), next, member)
        }
        await syncGates(tx, settings, id, schema)
      }))
      await this.sync({ database: id })
    }
    await this.#handBack(this.#db, id)
    return { unshared, ...(covered > 0 && { covered }) }
  }

  async removeShare(id: string, ownerId: string, shareId: string): Promise<string[]> {
    await this.#owned(id, ownerId)
    await this.#share(id, shareId)
    return this.#inLine(id, () => this.#endShare(id, shareId))
  }

  /** 先讓群組裡的人進不來，再刪帳號：資料庫連不上時也會馬上失效。 */
  async #endShare(id: string, shareId: string): Promise<string[]> {
    const { username, aside } = await transaction(this.#db, async (tx) => {
      const aside = await this.#arrange(tx, id, null, shareId)
      const { rows: [s] } = await tx.query<{ username: string; team: string; limits: Record<string, RowLimit> }>(`delete from tabloom.shares where id = $1 returning username, '${TEAM}' || group_id as team, limits`, [shareId])
      if (s) aside.push(...await this.#setAside(tx, [{ database: id, who: s.team, limits: s.limits }]))
      return { username: s?.username, aside }
    })
    await this.#refine(aside)
    if (!username) return []
    this.#forget(`${id}/${username}`)
    return this.#dropRoles(id, await this.owner(id), [{ username, user: GROUP + shareId }])
  }

  /** 刪除群組之前，每個分享給它的資料庫都要先停止。 */
  async endGroup(groupId: string) {
    const { rows } = await this.#db.query<{ id: string; database: string }>('select id::text, database_id::text as database from tabloom.shares where group_id = $1', [groupId])
    const left: string[] = []
    for (const s of rows) left.push(...await this.#inLine(s.database, () => this.#endShare(s.database, s.id)))
    await this.#db.query('delete from tabloom.past_limits where who = $1', [TEAM + groupId])
    return left
  }

  /** 個別設定的、以前移除過的，改成和群組裡其他人一樣。 */
  async followGroup(id: string, ownerId: string, memberId: string): Promise<string[]> {
    await this.#owned(id, ownerId)
    if (memberId === ownerId) throw new UserError('你是管理者，本來就可以使用全部的內容。')
    const { rowCount } = await this.#db.query(`select from tabloom.shares s join tabloom.group_people p using (group_id) where s.database_id = $1 and p.user_id::text = $2 limit 1`, [id, memberId])
    if (!rowCount) throw new UserError('他不在任何一個分享到的群組裡。', 409)
    const left = await this.#removeMember(id, memberId)
    await forget(this.#db, id, memberId)
    await this.#db.query('delete from tabloom.blocked where database_id = $1 and user_id = $2', [id, memberId])
    await this.sync({ database: id })
    return left
  }

  /**
   * 照群組現在有誰，補上與拿掉成員；個別邀請的不動。在好幾個群組裡時照比較嚴的那一組（見 BEST）。
   * 能不能用在每個請求都會重新判斷（SELECT），這裡是讓名單、個人金鑰跟著對。
   */
  async sync({ database = null, user = null }: { database?: string | null; user?: string | null }) {
    const { rows: [r] } = await this.#db.query<{ stale: boolean }>(`with ${BEST} select
        exists (select from best b left join tabloom.members m using (database_id, user_id) where m.database_id is null or m.share_id <> b.share_id)
        or exists (select from tabloom.members m where m.share_id is not null and ($1::bigint is null or m.database_id = $1) and ($2::bigint is null or m.user_id = $2)
                     and not exists (select from best b where b.database_id = m.database_id and b.user_id = m.user_id)) as stale`, [database, user, null])
    // 多半沒有變，不必排隊。
    if (r!.stale) await this.#refine(await transaction(this.#db, (tx) => this.#arrange(tx, database, user)))
    // 指定某些人改之前要先問的，群組裡換了人就要重新設定。每個請求也會重新判斷，所以連不上時下次再試就好。
    if (!r!.stale && (user || database)) return
    const { rows: gated } = await this.#db.query<{ id: string }>(`select distinct database_id::text as id from tabloom.gates where config ->> 'only' is not null and ($1::bigint is null or database_id = $1)`, [database])
    for (const g of gated) await this.#syncGates(g.id).catch((e: Error) => console.error(`無法更新要先經過同意的設定：${e.message}`))
    const { rows: drafted } = await this.#db.query<{ id: string }>(`select distinct database_id::text as id from tabloom.drafts where $1::bigint is null or database_id = $1`, [database])
    for (const d of drafted) await this.#syncDrafts(d.id).catch((e: Error) => console.error(`無法更新草稿給誰看：${e.message}`))
  }

  /** ending 是正要停止的分享。同時在另一個群組的人直接換過去，他的個人金鑰才不會跟著刪除。 */
  async #arrange(tx: pg.PoolClient, database: string | null, user: string | null, ending: string | null = null): Promise<Aside[]> {
    await tx.query('select pg_advisory_xact_lock($1)', [SYNC])
    const { rows: gone } = await tx.query<{ database: string; who: string; share: string }>(`with ${BEST}, gone as (delete from tabloom.members m where m.share_id is not null and ($1::bigint is null or m.database_id = $1) and ($2::bigint is null or m.user_id = $2)
      and not exists (select from best b where b.database_id = m.database_id and b.user_id = m.user_id)
      returning m.database_id, m.user_id, m.share_id), kept as (${keepDuties('exists (select from gone where gone.database_id = g.database_id and gone.user_id = g.user_id)')})
      select database_id::text as database, user_id::text as who, share_id::text as share from gone`, [database, user, ending])
    for (const g of gone) await this.#stopMail(tx, g.database, g.who)
    const aside = await this.#asideOf(tx, gone)
    await tx.query(`with ${BEST} insert into tabloom.members (database_id, user_id, share_id) select database_id, user_id, share_id from best
      on conflict (database_id, user_id) do update set share_id = excluded.share_id where members.share_id <> excluded.share_id`, [database, user, ending])
    await this.#handBack(tx, database)
    return aside
  }

  /** 群組只能看，或那張表對群組有限制時，裡面的人以前建立的表改由管理者負責；換到別的群組也一樣。 */
  async #handBack(db: pg.Pool | pg.PoolClient, database: string | null) {
    await db.query(`delete from tabloom.managers x using tabloom.members m, tabloom.shares s where ($1::bigint is null or x.database_id = $1)
      and m.database_id = x.database_id and m.user_id = x.user_id and s.id = m.share_id and (s.access = 'view' or s.limits ? x.table_name)`, [database])
  }

  /** 離開群組的人之後可能再個別加回來，所以記下群組當時的限制，和移除個別成員一樣。 */
  async #asideOf(tx: pg.PoolClient, gone: { database: string; who: string; share: string }[]) {
    if (!gone.length) return []
    const { rows } = await tx.query<{ id: string; limits: Record<string, RowLimit> }>('select id::text, limits from tabloom.shares where id = any($1)', [[...new Set(gone.map((g) => g.share))]])
    const limits = new Map(rows.map((s) => [s.id, s.limits]))
    return this.#setAside(tx, gone.map((g) => ({ ...g, limits: limits.get(g.share) ?? {} })))
  }

  /** 和離開在同一個交易裡先記成「全部藏起來」，中間才沒有空檔；#refine 再換成當時真正的限制。 */
  async #setAside(tx: pg.PoolClient, list: { database: string; who: string; limits: Record<string, RowLimit> }[]): Promise<Aside[]> {
    const aside: Aside[] = []
    for (const { database, who, limits: saved } of list) {
      const limits = Object.entries(saved).map(([table, limit]) => ({ table, limit }))
      await forget(tx, database, who)
      if (!limits.length) continue
      await putAway(tx, database, who, limits, null)
      const mark = randomBytes(8).toString('hex')
      await tx.query(`update tabloom.past_limits set config = config || jsonb_build_object('mark', $4::text) where database_id = $1 and who = $2 and table_oid = $3`, [database, who, UNKNOWN, mark])
      aside.push({ database, who, mark, limits })
    }
    return aside
  }

  /** 要連到使用者的資料庫看表格現在的樣子，所以在交易之外做。連不上就維持全部藏起來。 */
  async #refine(aside: Aside[]) {
    await Promise.all([...new Set(aside.map((a) => a.database))].map(async (database) => {
      const now = await this.owner(database).then((owner) => this.#catalog(database, owner)).then(({ pool, cat }) => shapes(pool, cat)).catch(() => null)
      if (!now) return
      for (const { who, mark, limits } of aside.filter((a) => a.database === database)) {
        await transaction(this.#db, async (tx) => {
          // 這段時間已經加回來的話就沒有了，不要再補上；又離開一次的話，由那一次來換。
          if ((await tx.query(`delete from tabloom.past_limits where database_id = $1 and who = $2 and table_oid = $3 and config ->> 'mark' = $4`, [database, who, UNKNOWN, mark])).rowCount) await putAway(tx, database, who, limits, now)
        })
      }
    }))
  }

  /** 還在群組裡的人要改成個別設定或移除之前。 */
  async #leaveGroup(id: string, memberId: string) {
    await this.#refine(await transaction(this.#db, async (tx) => {
      await tx.query('select pg_advisory_xact_lock($1)', [SYNC])
      const { rows } = await tx.query<{ share: string }>('select share_id::text as share from tabloom.members where database_id = $1 and user_id = $2 and share_id is not null', [id, memberId])
      return this.#asideOf(tx, rows.map((r) => ({ ...r, database: id, who: memberId })))
    }))
  }

  /** 期限到了的個別邀請。原本看不到某些內容、或不能改的人，不會因為也在群組裡而能做更多。 */
  async expire(user: string | null = null) { await because('overdue', () => this.#expire(user), null) }
  async #expire(user: string | null) {
    const { rows } = await this.#db.query<{ id: string; user: string; limited: boolean }>(
      `select m.database_id::text as id, m.user_id::text as user, exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id)
              or m.access is null or (m.access = 'view' and exists (select from tabloom.shares s join tabloom.group_people p using (group_id) where s.database_id = m.database_id and p.user_id = m.user_id and s.access = 'edit')) as limited
         from tabloom.members m join tabloom.databases d on d.id = m.database_id where (m.until <= now() or (m.share_id is null and m.asked_at <= ${OVERDUE})) and d.owner_id <> m.user_id and ($1::bigint is null or m.user_id = $1)`, [user])
    for (const m of rows) {
      // 負責人說過還要給他看的表留著，其他的收回；收不回來時先不動，他仍然進不來，下次再試。
      const stays = await staysFor(this.#db, m.id, m.user) && await this.manager(m.id).then((manager) => closeRest(this.#db, m.id, m.user, manager))
        .catch((e: Error) => { console.error(`無法收回沒有人確認的表：${e.message}`); return true })
      if (!stays) await this.#removeMember(m.id, m.user, m.limited)
    }
  }

  // 先移除成員再刪帳號：資料庫連不上時，對方也會馬上失去使用權。
  async #removeMember(id: string, memberId: string, block = true): Promise<string[]> {
    await this.#keepLimits(id, memberId)
    // 他可能也在分享到的群組裡，不記下來的話馬上又會進來。
    if (block) await this.#db.query('insert into tabloom.blocked select $1, id from tabloom.users where id = $2 on conflict do nothing', [id, memberId])
    const { rows: [gone] } = await this.#db.query<{ username: string | null; access: Access | null; ownerId: string }>(
      `with kept as (${keepDuties('g.database_id = $1 and g.user_id = $2')}) delete from tabloom.members m using tabloom.databases d
        where d.id = m.database_id and m.database_id = $1 and m.user_id = $2
        returning m.username, m.access, d.owner_id::text as "ownerId"`, [id, memberId])
    await this.#stopMail(this.#db, id, memberId)
    this.#forget(`${id}/${memberId}`)
    await this.#syncDrafts(id).catch((e: Error) => console.error(`無法更新草稿給誰看：${e.message}`))
    return gone?.access && gone.username ? this.#dropRoles(id, gone.ownerId, [{ username: gone.username, user: memberId }]) : []
  }

  /** 離開的人不再收到定時寄的報告；之後再加回來，也要由管理者重新選，不會自己恢復。 */
  async #stopMail(db: pg.Pool | pg.PoolClient, id: string, who: string) {
    await db.query('update tabloom.deliveries set people = array_remove(people, $2::bigint) where database_id = $1 and $2::bigint = any(people)', [id, who])
    await db.query(`delete from tabloom.deliveries where database_id = $1 and channel_id is null and people = '{}'`, [id])
    // 草稿也一樣，要重新邀請。
    await db.query('update tabloom.drafts set guests = array_remove(guests, $2) where database_id = $1 and $2 = any(guests)', [id, who])
  }

  /** 移除之前記下他的限制；資料庫連不上也要能移除，那時加回來會全部先藏起來。 */
  async #keepLimits(id: string, memberId: string) {
    const { rows: [m] } = await this.#db.query<{ access: Access | null }>('select access from tabloom.members where database_id = $1 and user_id = $2', [id, memberId])
    await this.#leaveGroup(id, memberId)
    // 用自己帳號的人沒有這裡的限制，以前收起來的還留著；群組裡的人上面已經記下。
    if (!m?.access) return
    const ownerId = await this.owner(id), saved = await new Meta(this.#db, id, ownerId).savedLimitsOf(memberId)
    await forget(this.#db, id, memberId)
    if (!saved.length) return
    const now = await this.#catalog(id, ownerId).then(({ pool, cat }) => shapes(pool, cat)).catch(() => null)
    await putAway(this.#db, id, memberId, saved.map(({ name, match, filters, hidden, columns }) => ({ table: name, limit: hidden ? { match, filters, hidden } : { match, filters, ...(Object.keys(columns).length && { columns }) } })), now)
  }

  #forget(name: string) {
    for (const key of [name, name + READ, ...[...this.#pools.keys()].filter((k) => k.startsWith(name + EACH_OF))]) {
      const entry = this.#pools.get(key)
      this.#pools.delete(key)
      entry?.pool.end().catch(() => {})
    }
  }

  async close() {
    clearInterval(this.#sweeper)
    await Promise.all([...this.#pools.values()].map((p) => p.pool.end()))
    this.#pools.clear()
  }
}
