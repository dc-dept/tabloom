import type pg from 'pg'
import { createHash, randomBytes } from 'node:crypto'
import type { Access, AccessKey, AppAccount, AppConnection, Database, Member, MemberLimit, Members, RowLimit, Shared, SslMode } from '../shared/types.ts'
import { Budget } from './budget.ts'
import { createPool, prepare, quote, restructure, transaction } from './db.ts'
import { explainConnectError, UserError } from './errors.ts'
import { applyLimit, dropLimits, hiddenTables, limitedTables, openColumns, type Managed } from './limits.ts'
import { Catalog } from './catalog.ts'
import { KEY, Meta } from './meta.ts'
import { changeAccess, changePassword, createReader, createRole, dropRole, grant, myRole, readableBy, setLogin, setReadable, takeOver, useSchema } from './roles.ts'
import { attempt, forget, putAway, reviveKey, reviveMember, shapes } from './past.ts'
import { Secrets } from './secrets.ts'
import type { DbState } from '../shared/registry.ts'

export interface Target { host: string; port: number; database: string; schema: string; ssl: SslMode }
export interface Credentials { username: string; password: string }

export interface Facts {
  size: number; tables: number; rows: number; /** 資料庫自己數的：總共改過幾筆。 */ writes: number
  largest: { name: string; size: number }[]
  /** 伺服器現在的連線數、上限與版本。 */
  used: number; max: number; version: number
  superuser: boolean
}
const FACTS = `
  with t as (select c.oid, c.relname, c.relkind, c.relispartition, c.reltuples, pg_total_relation_size(c.oid) as size
               from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p', 'm'))
  select coalesce(sum(size), 0)::float8 as size, (count(*) filter (where relkind in ('r', 'p') and not relispartition))::int as tables,
         coalesce(sum(greatest(reltuples, 0)) filter (where relkind = 'r'), 0)::float8 as rows,
         coalesce(sum(pg_stat_get_tuples_inserted(oid) + pg_stat_get_tuples_updated(oid) + pg_stat_get_tuples_deleted(oid)) filter (where relkind = 'r'), 0)::float8 as writes,
         (select coalesce(json_agg(x), '[]') from (select relname as name, size::float8 from t order by size desc, relname limit 5) x) as largest,
         (select coalesce(sum(numbackends), 0)::int from pg_stat_database) as used, current_setting('max_connections')::int as max,
         current_setting('server_version_num')::int / 10000 as version, (select rolsuper from pg_roles where rolname = current_user) as superuser
    from t`

/** 刪除時會一起刪掉的表；擴充套件的不算。 */
const TABLES = `
  select c.relname as name, pg_has_role(c.relowner, 'usage') as mine from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = $1 and c.relkind in ('r', 'p', 'f') and not c.relispartition
     and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') order by 1`

/** 一台資料庫伺服器最多同時開幾條：連上後依它允許的總數取六成，其他留給 tabloom 的設定、其他程式與備份。PostgreSQL 預設總共 100 條。 */
const MAX_CONNECTIONS = 60
export const shareOf = (allowed: number) => Math.min(200, Math.max(5, Math.floor(allowed * 0.6)))

interface MemberRow extends Omit<Database, 'owner'> { owner: boolean; password_encrypted: Buffer | null }

const SELECT = `
  select d.id::text, d.name, d.host, d.port, d.database, d.schema_name as schema, d.ssl,
         d.owner_id = m.user_id as owner, (select email from tabloom.users where id = d.owner_id) as manager, m.username, m.access, m.password_encrypted, d.state
    from tabloom.databases d join tabloom.members m on m.database_id = d.id`

/** 停用時另外開的唯讀連線。 */
const READ = '/read'

const newToken = () => `tabloom_${randomBytes(32).toString('base64url')}`
const hashToken = (token: string) => createHash('sha256').update(token).digest()

/** 停用之後不再開新的入口。 */
const inUse = (row: MemberRow) => { if (row.state !== 'active') throw new UserError('這個資料庫已經停用，要先恢復使用才能再開放給其他程式。', 409) }

const publicFields = ({ password_encrypted: _, ...d }: MemberRow): Database => d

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

  constructor(db: pg.Pool, secret: string, allowedHosts: string[] | null) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom database passwords')
    this.#allowedHosts = allowedHosts
    this.#sweeper = setInterval(() => {
      for (const [key, p] of this.#pools) if (p.usedAt < Date.now() - 10 * 60_000) this.#forget(key)
    }, 60_000).unref()
  }

  #decrypt(data: Buffer, databaseId: string, userId: string) {
    try {
      return this.#secrets.decrypt(data, `${databaseId}/${userId}`)
    } catch {
      throw new UserError('無法讀取保存的資料庫密碼，請重新輸入。', 409)
    }
  }

  #open(target: Target, credentials: Credentials, budget?: Budget, readOnly = false) {
    const { host, port, database, ssl } = target
    return createPool({
      host, port, database, user: credentials.username, password: credentials.password, max: 4,
      // 看一看再按下一步時不必重新連線；別人需要時會先關掉閒置的。
      idleTimeoutMillis: 120_000,
      ...(budget && { onConnect: async (c: pg.ClientBase) => {
        const { direct, allowed } = await prepare(c, readOnly)
        budget.max = direct ? shareOf(allowed) : Math.min(shareOf(allowed), MAX_CONNECTIONS)
      } }),
      ssl: ssl === 'disable' ? false : { rejectUnauthorized: ssl === 'verify' },
      application_name: 'tabloom',
    }, budget)
  }

  async #test(target: Target, credentials: Credentials) {
    if (this.#allowedHosts && !this.#allowedHosts.some((h) => (h.startsWith('.') ? target.host.endsWith(h) : target.host === h))) {
      throw new UserError(`管理員沒有開放連線到「${target.host}」。`, 403)
    }
    const pool = this.#open(target, credentials)
    try {
      const { rows: [r] } = await pool.query<{ version: number; found: boolean; usable: boolean | null }>(
        `select current_setting('server_version_num')::int as version, n.oid is not null as found,
                has_schema_privilege(n.oid, 'usage') as usable
           from (select 1) x left join pg_namespace n on n.nspname = $1`, [target.schema])
      if (r!.version < 160000) throw new UserError(`這個資料庫是 PostgreSQL ${Math.floor(r!.version / 10000)}，tabloom 需要 16 以上。`)
      if (!r!.found) throw new UserError(`資料庫裡沒有「${target.schema}」這個 schema。`)
      if (!r!.usable) throw new UserError(`帳號「${credentials.username}」沒有使用「${target.schema}」的權限。`, 403)
    } catch (e) {
      throw explainConnectError(e) ?? e
    } finally {
      await pool.end()
    }
  }

  async list(userId: string): Promise<Database[]> {
    const { rows } = await this.#db.query<MemberRow>(`${SELECT} where m.user_id = $1 order by d.name, d.id`, [userId])
    return rows.map(publicFields)
  }

  async #get(id: string, userId: string): Promise<MemberRow> {
    const { rows: [row] } = await this.#db.query<MemberRow>(`${SELECT} where d.id::text = $1 and m.user_id = $2`, [id, userId])
    if (!row) throw new UserError('找不到這個資料庫，或你還不是它的成員。', 404)
    this.#states.set(id, row.state)
    return row
  }

  async #owned(id: string, userId: string) {
    const row = await this.#get(id, userId)
    if (!row.owner) throw new UserError('只有加入這個資料庫的人可以管理它。', 403)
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

  async connect(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string; access: Access | null; frozen: boolean }> {
    const row = await this.#get(id, userId)
    if (row.state === 'archived') throw new UserError(`「${row.name}」已經封存，現在打不開；資料都還在。需要的話，請負責人（${row.manager}）取回。`, 409)
    const frozen = row.state !== 'active'
    await this.#check(id)
    return { pool: this.#pool(row, userId, frozen), schema: row.schema, access: row.access, frozen }
  }

  /** 管理帳號與權限用的連線：停用、封存之後仍然能收回權限與刪除帳號。不要拿來改資料。 */
  async #admin(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string }> {
    const row = await this.#get(id, userId)
    await this.#check(id)
    return { pool: this.#pool(row, userId), schema: row.schema }
  }

  async #check(id: string) {
    if (!this.#checked.has(id)) {
      const check = this.#reclaim(id).catch((e: Error) => { this.#checked.delete(id); console.error(`無法檢查同事的資料庫帳號擁有哪些表格：${e.message}`) })
      this.#checked.set(id, check)
    }
    await this.#checked.get(id)
  }

  /** 剛讀過的狀態；每次連線都會重新讀。 */
  isFrozen = (id: string) => this.#states.get(id) === 'readonly'

  /** 能建立新表的同事不擁有表格，由 tabloom 用管理者的帳號代為執行；其他人是 null。呼叫的人要自己檢查他能不能做。 */
  async asManager(id: string, userId: string) {
    return (await this.#get(id, userId)).access === 'create' ? this.manager(id) : null
  }

  /** 管理者的連線。看得到全部，所以呼叫的人不能把內容交給別人。 */
  async manager(id: string) {
    const user = await this.owner(id)
    return { ...await this.connect(id, user), user }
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
          if (t.schema === row.schema && user.access === 'create' && !pairings.includes(t.name)) await meta.addManager(t.name, t.oid, user.user!)
        }
      }
      for (const m of managed) await grant(tx, row.schema, m.username, m.access, await this.#hidden(id, m.username), pairings)
      const cat = await Catalog.load(tx, row.schema, meta)
      for (const table of cat.tables) for (const { limit, ...member } of await meta.limits(table.name)) await applyLimit(tx, cat, table, limit, member)
    }))
  }

  #pool(row: MemberRow, userId: string, readOnly = false) {
    if (row.username === null || !row.password_encrypted) throw new UserError('請先設定你在這個資料庫的帳號與密碼。', 409)
    return this.#connect(`${row.id}/${userId}${readOnly ? READ : ''}`, row, () => ({ username: row.username!, password: this.#decrypt(row.password_encrypted!, row.id, userId) }), readOnly)
  }

  /** 沿用或建立一組連線；同一台伺服器的連線合計有上限。 */
  #connect(key: string, target: Target, credentials: () => Credentials, readOnly = false) {
    let entry = this.#pools.get(key)
    if (!entry) {
      const server = `${target.host}:${target.port}`
      if (!this.#budgets.has(server)) this.#budgets.set(server, new Budget(MAX_CONNECTIONS))
      entry = { pool: this.#open(target, credentials(), this.#budgets.get(server), readOnly), usedAt: 0 }
      this.#pools.set(key, entry)
    }
    entry.usedAt = Date.now()
    return entry.pool
  }

  async add(userId: string, name: string, target: Target, credentials: Credentials): Promise<Database> {
    if (!name.trim()) throw new UserError('請輸入名稱。')
    await this.#test(target, credentials)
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
    if (!row.owner) return
    // 之後的表格會由新帳號建立，要重新授權，成員才看得到。
    const { pool, schema } = await this.#admin(id, userId)
    const failed: string[] = []
    for (const m of await this.#managed(id)) {
      await this.#changeAccess(id, pool, schema, m, m.access).catch(() => failed.push(m.name))
    }
    if (failed.length) throw new UserError(`帳號已經更換，但新帳號無法更新這些帳號的權限：${failed.join('、')}。`, 409)
  }

  /** 重新授權；對這個人藏起來的表格維持看不到。 */
  async #changeAccess(id: string, pool: pg.Pool, schema: string, { username, user }: { username: string; user: string | null }, access: Access) {
    const { rows } = await this.#db.query<{ via: string }>(`select options ->> 'via' as via from tabloom.fields where database_id = $1 and kind = 'links'`, [id])
    return changeAccess(pool, schema, username, access, await this.#hidden(id, username), rows.map((r) => r.via), async (tx) => {
      const meta = new Meta(this.#db, id, await this.owner(id))
      if (!user || !(await meta.limitsOf(user)).some((l) => Object.keys(l.columns).length)) return
      const cat = await Catalog.load(tx, schema, meta)
      for (const table of cat.tables) {
        for (const { limit, ...member } of await meta.limits(table.name)) if (member.user === user && limit.columns) await applyLimit(tx, cat, table, limit, { ...member, access })
      }
    })
  }

  /** 對這個人藏起來的表格。 */
  async #hidden(id: string, username: string) {
    // 寬表藏起來時，存每一格的明細表也一起藏。
    const { rows } = await this.#db.query<{ name: string }>(
      `with hidden as (select l.table_name as name from tabloom.limits l join tabloom.members m using (database_id, user_id)
                        where database_id = $1 and m.username = $2 and l.config ->> 'hidden' = 'true')
       select name from hidden union select f.options ->> 'table' from tabloom.fields f join hidden h on h.name = f.table_name where f.database_id = $1 and f.kind = 'cell'`, [id, username])
    return rows.map((r) => r.name)
  }

  /** tabloom 建立的所有帳號：成員的與給其他程式的。直接連線的程式不經過 tabloom，所以停用時在資料庫裡就只給它讀。 */
  async #managed(id: string) {
    const { rows } = await this.#db.query<{ name: string; username: string; access: Access; user: string | null }>(
      `select u.email as name, m.username, m.access, m.user_id::text as user
         from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and m.access is not null and m.username is not null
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
    await this.#owned(id, userId)
    if (!name.trim()) throw new UserError('請輸入名稱。')
    await this.#db.query('update tabloom.databases set name = $2 where id = $1', [id, name.trim()])
  }

  /** 移除連線與檢視，以及 tabloom 建立的帳號；不會動到資料。回傳刪不掉的帳號。 */
  async remove(id: string, userId: string): Promise<string[]> {
    const { owner } = await this.#get(id, userId)
    if (!owner) return this.#removeMember(id, userId)
    const { rows: keys } = await this.#db.query<{ username: string; user: null }>('select username, null as user from tabloom.keys where database_id = $1', [id])
    const left = await this.#dropRoles(id, userId, [...await this.#managed(id), ...keys])
    await this.#db.query('delete from tabloom.databases where id = $1', [id])
    this.#forgetAll(id)
    return left
  }

  async accounts(id: string, userId: string): Promise<{ accounts: AppAccount[]; canCreateAccounts: boolean }> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<AppAccount>(
      `select a.id::text, a.name, a.username, a.access from tabloom.accounts a where a.database_id = $1 order by a.id`, [id])
    const { pool } = await this.#admin(id, userId)
    try {
      return { accounts: rows, canCreateAccounts: (await myRole(pool)).canCreateAccounts }
    } catch (e) {
      throw explainConnectError(e) ?? e
    }
  }

  async addAccount(id: string, userId: string, rawName: string, access: AppAccount['access']): Promise<{ connection: AppConnection; unshared: string[] }> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入用途，例如「報表」。')
    const { pool, schema } = await this.#admin(id, userId)
    const { unshared, ...credentials } = await createRole(pool, schema, 'app', access)
    try {
      await useSchema(pool, credentials.username, schema)
      await this.#test(target, credentials)
      await this.#db.query('insert into tabloom.accounts (database_id, name, username, access) values ($1, $2, $3, $4)', [id, name, credentials.username, access])
    } catch (e) {
      await dropRole(pool, credentials.username).catch(() => {})
      throw e
    }
    return { connection: this.#connection(target, name, credentials), unshared }
  }

  async resetAccount(id: string, userId: string, accountId: string): Promise<AppConnection> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const account = await this.#account(id, accountId)
    const { pool } = await this.#admin(id, userId)
    return this.#connection(target, account.name, { username: account.username, password: await changePassword(pool, account.username) })
  }

  /** 刪不掉時留在清單裡：這個帳號不經過 tabloom，仍然連得進來。 */
  async removeAccount(id: string, userId: string, accountId: string) {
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
  async addKey(id: string, userId: string, rawName: string, tables: string[], limits: Record<string, RowLimit> = {}): Promise<{ token: string }> {
    const target = await this.#owned(id, userId)
    inUse(target)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入給誰用，例如「公司的 AI 助理」。')
    if (!tables.length) throw new UserError('請至少選一張表格。')
    const { pool, cat } = await this.#catalog(id, userId)
    const { username, password } = await createReader(pool, cat, tables)
    const token = newToken()
    try {
      await this.#test(target, { username, password })
      const { rows: [key] } = await this.#db.query<{ id: string }>('insert into tabloom.keys (database_id, name, token_hash, username, password_encrypted) values ($1, $2, $3, $4, $5) returning id::text',
        [id, name, hashToken(token), username, this.#secrets.encrypt(password, `${id}/${username}`)])
      // 金鑰還沒交給任何人，所以分兩步也不會有人先看到。
      if (Object.keys(limits).length) await this.setKeyTables(id, userId, key!.id, tables, limits)
    } catch (e) {
      await this.#db.query('delete from tabloom.keys where username = $1 and database_id = $2', [username, id])
      await dropRole(pool, username).catch(() => {})
      throw e
    }
    return { token }
  }

  /** limits 是每張表看得到哪幾筆、哪幾欄；沒有提到的表格照原本的，以前拿掉又選回來的也是。要全部開放就給空的條件。 */
  async setKeyTables(id: string, userId: string, keyId: string, tables: string[], limits?: Record<string, RowLimit>) {
    await this.#owned(id, userId)
    if (!tables.length) throw new UserError('請至少選一張表格；不再使用的話，請刪除這把金鑰。')
    const { username } = await this.#key(id, keyId)
    const { pool, schema } = await this.#admin(id, userId)
    await transaction(this.#db, (settings) => transaction(pool, async (tx) => {
      const { rows: [saved] } = await settings.query<{ name: string; limits: Record<string, RowLimit> }>('select name, limits from tabloom.keys where id = $1 for update', [keyId])
      const user = KEY + keyId, meta = new Meta(settings, id, userId)
      const cat = await Catalog.load(tx, schema, meta)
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
      for (const { name, match, filters, columns } of await meta.limitsOf(user)) await applyLimit(tx, cat, cat.table(name), { match, filters, columns }, { user, username, email: `金鑰「${saved!.name}」`, access: 'view' })
    }))
  }

  /** 每個限制現在是不是真的有效；可能有人在 tabloom 之外移除了。 */
  async #limits(pool: pg.Pool, schema: string, username: string, saved: Omit<MemberLimit, 'active'>[]): Promise<MemberLimit[]> {
    if (!saved.length) return []
    const rows = await limitedTables(pool, schema, username), tables = await hiddenTables(pool, schema, username)
    const found: MemberLimit[] = []
    for (const l of saved) {
      const columns = Object.keys(l.columns ?? {})
      found.push({ ...l, active: l.hidden ? tables.has(l.table) : (!l.filters.length || rows.has(l.table)) && (!columns.length || !(await openColumns(pool, schema, username, l.table, columns)).length) })
    }
    return found
  }

  async renewKey(id: string, userId: string, keyId: string): Promise<{ token: string }> {
    await this.#owned(id, userId)
    await this.#key(id, keyId)
    const token = newToken()
    await this.#db.query('update tabloom.keys set token_hash = $2 where id = $1', [keyId, hashToken(token)])
    return { token }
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
    const { rows: [k] } = await this.#db.query<Target & Credentials & { key: string; id: string; name: string; state: DbState; password_encrypted: Buffer; stale: boolean }>(
      `select k.id::text as key, d.id::text, d.name, d.state, d.host, d.port, d.database, d.schema_name as schema, d.ssl, k.username, k.password_encrypted,
              coalesce(k.used_at < now() - interval '1 minute', true) as stale
         from tabloom.keys k join tabloom.databases d on d.id = k.database_id where k.token_hash = $1`, [hashToken(token)])
    if (!k) return null
    if (k.state === 'archived') throw new UserError('這份資料已經封存，不能再查。', 409)
    if (k.stale) await this.#db.query('update tabloom.keys set used_at = now() where id = $1', [k.key])
    const pool = this.#connect(`${k.id}/${k.username}`, k, () => ({ username: k.username, password: this.#decrypt(k.password_encrypted, k.id, k.username) }))
    return { key: k.key, database: k.id, pool, schema: k.schema }
  }

  async #account(id: string, accountId: string) {
    const { rows: [row] } = await this.#db.query<{ name: string; username: string }>(
      'select name, username from tabloom.accounts where id = $1 and database_id = $2', [accountId, id])
    if (!row) throw new UserError('找不到這個帳號，可能已經刪除。', 404)
    return row
  }

  #connection({ host, port, database, schema, ssl }: Target, name: string, credentials: Credentials): AppConnection {
    return { name, host, port, database, schema, ssl, ...credentials }
  }

  async members(id: string, userId: string): Promise<Members> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<Omit<Member, 'limits'> & { username: string | null; saved: Omit<MemberLimit, 'active'>[] }>(
      `select u.id::text as "userId", m.username, coalesce((select json_agg(l.config || jsonb_build_object('table', l.table_name) order by l.table_name)
                from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id), '[]') as saved,
              u.email, u.id = d.owner_id as owner, m.username is not null as connected, m.access,
              u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email) as pending
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where d.id = $1 order by owner desc, u.email`, [id])
    const { pool, schema } = await this.#admin(id, userId)
    try {
      const members: Member[] = []
      for (const { username, saved, ...m } of rows) members.push({ ...m, limits: saved.length ? await this.#limits(pool, schema, username!, saved) : [] })
      return { members, ...await myRole(pool) }
    } catch (e) {
      throw explainConnectError(e) ?? e
    }
  }

  /** tabloom 替他建立帳號的同事；使用自己帳號的人，權限不歸這裡管。 */
  async managedMember(id: string, ownerId: string, memberId: string): Promise<Managed> {
    await this.#owned(id, ownerId)
    const { rows: [m] } = await this.#db.query<Managed>(
      `select u.id::text as user, u.email, m.username, m.access from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.id::text = $2 and m.access is not null and m.username is not null`, [id, memberId])
    if (!m) throw new UserError('只能設定由 tabloom 建立帳號的同事。使用自己帳號的人，請資料庫管理者設定。', 409)
    return m
  }

  /** 加入成員或改變權限。access 是 null 時，對方要自己輸入 PostgreSQL 帳號。回傳沒有資格分享的表格。 */
  async share(id: string, ownerId: string, member: { id: string; email: string }, access: Access | null): Promise<Omit<Shared, 'token'>> {
    const target = await this.#owned(id, ownerId)
    if (member.id === ownerId) throw new UserError('你是管理者，本來就可以使用全部的內容。')
    const { rows: [current] } = await this.#db.query<{ username: string | null; access: Access | null }>(
      'select username, access from tabloom.members where database_id = $1 and user_id = $2', [id, member.id])
    if (!access) {
      if (current?.access) throw new UserError('這位成員已經有 tabloom 建立的帳號。要改用自己的帳號，請先移除再重新加入。', 409)
      await this.#db.query('insert into tabloom.members (database_id, user_id) values ($1, $2) on conflict do nothing', [id, member.id])
      return { unshared: [] }
    }
    const { pool, schema } = await this.#admin(id, ownerId)
    if (current?.access && current.username) {
      const unshared = await this.#changeAccess(id, pool, schema, { username: current.username, user: member.id }, access)
      await this.#db.query('update tabloom.members set access = $3 where database_id = $1 and user_id = $2', [id, member.id, access])
      // 降級後，原本由他調整的表格改由管理者負責。
      if (access !== 'create') await this.#db.query('delete from tabloom.managers where database_id = $1 and user_id = $2', [id, member.id])
      return { unshared }
    }
    let restored: string[]
    const { unshared, ...credentials } = await createRole(pool, schema, member.email, access)
    try {
      await this.#test(target, credentials).catch((e) => {
        throw e instanceof UserError ? new UserError(`已經可以建立帳號，但新帳號連不上資料庫：${e.message}`, 409) : e
      })
      restored = await transaction(this.#db, async (settings) => {
        await settings.query(
          `insert into tabloom.members (database_id, user_id, access) values ($1, $2, $3)
           on conflict (database_id, user_id) do update set access = excluded.access`, [id, member.id, access])
        return this.#restore(settings, pool, schema, id, ownerId, { user: member.id, username: credentials.username, email: member.email, access })
      })
      await this.#save(id, member.id, credentials)
    } catch (e) {
      await dropRole(pool, credentials.username).catch(() => {})
      throw e
    }
    return { unshared, ...(restored.length && { restored }) }
  }

  /** 以前移除過的同事加回來時，沿用當時的限制。他還連不進來，所以不會有人先看到。 */
  async #restore(settings: pg.PoolClient, pool: pg.Pool, schema: string, id: string, ownerId: string, member: Managed) {
    if (!(await settings.query('select from tabloom.past_limits where database_id = $1 and who = $2 limit 1', [id, member.user])).rowCount) return []
    const meta = new Meta(settings, id, ownerId)
    return transaction(pool, async (tx) => {
      const cat = await Catalog.load(tx, schema, meta), past = await reviveMember(settings, id, member.user, cat, tx)
      // 條件可能互相參照，所以先全部存好再套用。
      for (const { table, limit } of past) await meta.saveLimit(table, member.user, limit)
      for (const { table, limit } of past) {
        const t = cat.table(table), hidden: RowLimit = { match: 'all', filters: [], hidden: true }
        if (await attempt(tx, () => applyLimit(tx, cat, t, limit, member))) continue
        await meta.saveLimit(table, member.user, hidden)
        await applyLimit(tx, cat, t, hidden, member)
      }
      await forget(settings, id, member.user)
      return past.map((p) => p.table)
    })
  }

  async setAccess(id: string, ownerId: string, memberId: string, access: Access): Promise<Omit<Shared, 'token'>> {
    await this.#owned(id, ownerId)
    const { rows: [member] } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.id = $2`, [id, memberId])
    if (!member) throw new UserError('找不到這位成員。', 404)
    return this.share(id, ownerId, member, access)
  }

  // ---- 停用、封存與刪除 ----

  /**
   * 換到另一個狀態。先改設定，成員馬上就受影響，資料庫連不上也一樣；
   * 直接連線的帳號要改資料庫裡的權限，改不了的回傳名稱，由負責人請資料庫管理者處理。
   */
  async setState(id: string, ownerId: string, from: DbState, to: DbState, settle: (tx: pg.PoolClient) => Promise<void>): Promise<string[]> {
    await this.#owned(id, ownerId)
    await transaction(this.#db, async (tx) => {
      const { rowCount } = await tx.query('update tabloom.databases set state = $3, state_at = now(), outside_at = null, kept_at = case when $3 = \'active\' then now() else kept_at end where id = $1 and state = $2', [id, from, to])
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
    const admin = await this.#admin(id, ownerId).catch(() => null)
    for (const a of accounts) {
      try {
        if (!admin) throw new Error('連不上')
        await this.#changeAccess(id, admin.pool, admin.schema, a, a.access)
        await setLogin(admin.pool, a.username, state !== 'archived')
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
  async tableNames(id: string, ownerId: string) {
    const { pool, schema } = await this.#admin(id, ownerId)
    return (await pool.query<{ name: string }>(TABLES, [schema])).rows.map((r) => r.name)
  }

  /** 刪除這個 schema 裡的每一張表。還有別的東西用到，或有不屬於這個帳號的表時，一張都不刪。 */
  async dropTables(id: string, ownerId: string, seen: number, writes: number) {
    const row = await this.#owned(id, ownerId)
    if (row.state !== 'archived') throw new UserError('要先封存才能刪除。', 409)
    const { rows: twins } = await this.#db.query<{ name: string }>(
      'select name from tabloom.databases where id <> $1 and lower(host) = lower($2) and port = $3 and database = $4 and schema_name = $5', [id, row.host, row.port, row.database, row.schema])
    // tabloom 自己的設定也是一個 schema，刪掉整個平台就不能用了。
    if (row.schema === 'tabloom') throw new UserError('這裡存的是 tabloom 自己的設定，不能刪除。', 409)
    if (twins.length) throw new UserError('同一份資料也用另一個名稱加入了 tabloom，還有人在用，所以不能刪除。只要移除這個連線就好。', 409)
    const { pool, schema } = await this.#admin(id, ownerId)
    return restructure(pool, async (tx) => {
      const { rows } = await tx.query<{ name: string; mine: boolean }>(TABLES, [schema])
      if (rows.length !== seen) throw new UserError(`現在有 ${rows.length} 張表，和你剛才看到的不一樣，所以沒有刪除。請重新打開再看一次。`, 409)
      const others = rows.filter((t) => !t.mine)
      if (others.length) throw new UserError(`有 ${others.length} 張表不是用你的資料庫帳號建立的（${others.slice(0, 5).map((t) => t.name).join('、')}），所以一張都沒有刪。請資料庫管理者處理。`, 409)
      if (rows.length) await tx.query(`lock table ${rows.map((t) => `${quote(schema)}.${quote(t.name)}`).join(', ')} in access exclusive mode`)
      // 鎖住以後才看，才不會漏掉剛寫進來的。
      const { rows: [now] } = await tx.query<Facts>(FACTS, [schema])
      if (now!.writes > writes) throw new UserError('封存之後還有別的程式在寫入這份資料，所以沒有刪除。請先找出是誰在用。', 409)
      if (rows.length) await tx.query(`drop table ${rows.map((t) => `${quote(schema)}.${quote(t.name)}`).join(', ')} restrict`).catch((e: Error & { code?: string; detail?: string }) => {
        if (e.code === '2BP01') throw new UserError('資料庫裡還有別的程式用到這些表（例如檢視或另一個 schema 的表），所以一張都沒有刪。請資料庫管理者確認。', 409)
        throw e
      })
      return { tables: rows.length, rows: now!.rows }
    })
  }

  async removeMember(id: string, userId: string, memberId: string): Promise<string[]> {
    await this.#owned(id, userId)
    if (memberId === userId) throw new UserError('不能移除自己；不再使用時可以移除整個連線。')
    return this.#removeMember(id, memberId)
  }

  // 先移除成員再刪帳號：資料庫連不上時，對方也會馬上失去使用權。
  async #removeMember(id: string, memberId: string): Promise<string[]> {
    await this.#keepLimits(id, memberId)
    const { rows: [gone] } = await this.#db.query<{ username: string | null; access: Access | null; ownerId: string }>(
      `delete from tabloom.members m using tabloom.databases d
        where d.id = m.database_id and m.database_id = $1 and m.user_id = $2
        returning m.username, m.access, d.owner_id::text as "ownerId"`, [id, memberId])
    this.#forget(`${id}/${memberId}`)
    return gone?.access && gone.username ? this.#dropRoles(id, gone.ownerId, [{ username: gone.username, user: memberId }]) : []
  }

  /** 移除之前記下他的限制；資料庫連不上也要能移除，那時加回來會全部先藏起來。 */
  async #keepLimits(id: string, memberId: string) {
    const { rows: [m] } = await this.#db.query<{ access: Access | null }>('select access from tabloom.members where database_id = $1 and user_id = $2', [id, memberId])
    // 用自己帳號的人沒有這裡的限制，以前收起來的還留著。
    if (!m?.access) return
    const ownerId = await this.owner(id), saved = await new Meta(this.#db, id, ownerId).limitsOf(memberId)
    await forget(this.#db, id, memberId)
    if (!saved.length) return
    const now = await this.#catalog(id, ownerId).then(({ pool, cat }) => shapes(pool, cat)).catch(() => null)
    await putAway(this.#db, id, memberId, saved.map(({ name, match, filters, hidden, columns }) => ({ table: name, limit: hidden ? { match, filters, hidden } : { match, filters, ...(Object.keys(columns).length && { columns }) } })), now)
  }

  #forget(name: string) {
    for (const key of [name, name + READ]) {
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
