import type pg from 'pg'
import { createHash, randomBytes } from 'node:crypto'
import type { Access, AccessKey, AppAccount, AppConnection, Database, Member, MemberLimit, Members, RowLimit, Shared, SslMode } from '../shared/types.ts'
import { Budget } from './budget.ts'
import { createPool, prepare, quote, restructure, transaction } from './db.ts'
import { syncGates } from './gates.ts'
import { explainConnectError, UserError } from './errors.ts'
import { applyLimit, dropLimits, hiddenTables, limitedTables, openColumns, type Managed } from './limits.ts'
import { Catalog } from './catalog.ts'
import { KEY, Meta } from './meta.ts'
import { changeAccess, changePassword, createReader, createRole, dropRole, grant, myRole, readableBy, setReadable, takeOver, useSchema } from './roles.ts'
import { attempt, forget, putAway, reviveKey, reviveMember, shapes } from './past.ts'
import { Secrets } from './secrets.ts'

export interface Target { host: string; port: number; database: string; schema: string; ssl: SslMode }
export interface Credentials { username: string; password: string }

/** 一台資料庫伺服器最多同時開幾條：連上後依它允許的總數取六成，其他留給 tabloom 的設定、其他程式與備份。PostgreSQL 預設總共 100 條。 */
const MAX_CONNECTIONS = 60
export const shareOf = (allowed: number) => Math.min(200, Math.max(5, Math.floor(allowed * 0.6)))

interface MemberRow extends Omit<Database, 'owner'> { owner: boolean; password_encrypted: Buffer | null }

const SELECT = `
  select d.id::text, d.name, d.host, d.port, d.database, d.schema_name as schema, d.ssl,
         d.owner_id = m.user_id as owner, (select email from tabloom.users where id = d.owner_id) as manager, m.username, m.access, m.password_encrypted
    from tabloom.databases d join tabloom.members m on m.database_id = d.id`

const newToken = () => `tabloom_${randomBytes(32).toString('base64url')}`
const hashToken = (token: string) => createHash('sha256').update(token).digest()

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

  #open(target: Target, credentials: Credentials, budget?: Budget) {
    const { host, port, database, ssl } = target
    return createPool({
      host, port, database, user: credentials.username, password: credentials.password, max: 4,
      // 看一看再按下一步時不必重新連線；別人需要時會先關掉閒置的。
      idleTimeoutMillis: 120_000,
      ...(budget && { onConnect: async (c: pg.ClientBase) => {
        const { direct, allowed } = await prepare(c)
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
    return row
  }

  async #owned(id: string, userId: string) {
    const row = await this.#get(id, userId)
    if (!row.owner) throw new UserError('只有加入這個資料庫的人可以管理它。', 403)
    return row
  }

  async isOwner(id: string, userId: string) { return !!(await this.#get(id, userId)).owner }

  async requireOwner(id: string, userId: string) {
    await this.#owned(id, userId)
  }

  async connect(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string; access: Access | null }> {
    const row = await this.#get(id, userId)
    if (!this.#checked.has(id)) {
      const check = this.#reclaim(id).catch((e: Error) => { this.#checked.delete(id); console.error(`無法檢查同事的資料庫帳號擁有哪些表格：${e.message}`) })
      this.#checked.set(id, check)
    }
    await this.#checked.get(id)
    return { pool: this.#pool(row, userId), schema: row.schema, access: row.access }
  }

  /** 能建立新表的同事不擁有表格，由 tabloom 用管理者的帳號代為執行；其他人是 null。呼叫的人要自己檢查他能不能做。 */
  async asManager(id: string, userId: string) {
    return (await this.#get(id, userId)).access === 'create' ? this.manager(id) : null
  }

  /** 管理者的連線。看得到全部，所以呼叫的人不能把內容交給別人。 */
  async manager(id: string) {
    const user = await this.owner(id)
    return { ...await this.connect(id, user), user }
  }

  /** 他在這個資料庫的帳號名稱。 */
  async username(id: string, user: string) {
    const { rows: [m] } = await this.#db.query<{ username: string | null }>('select username from tabloom.members where database_id = $1 and user_id = $2', [id, user])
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
          if (t.schema === row.schema && user.access === 'create' && !pairings.includes(t.name)) await meta.addManager(t.name, t.oid, user.user!)
        }
      }
      for (const m of managed) await grant(tx, row.schema, m.username, m.access, await this.#hidden(id, m.username), pairings)
      const cat = await Catalog.load(tx, row.schema, meta)
      for (const table of cat.tables) for (const { limit, ...member } of await meta.limits(table.name)) await applyLimit(tx, cat, table, limit, member)
    }))
  }

  #pool(row: MemberRow, userId: string) {
    if (row.username === null || !row.password_encrypted) throw new UserError('請先設定你在這個資料庫的帳號與密碼。', 409)
    return this.#connect(`${row.id}/${userId}`, row, () => ({ username: row.username!, password: this.#decrypt(row.password_encrypted!, row.id, userId) }))
  }

  /** 沿用或建立一組連線；同一台伺服器的連線合計有上限。 */
  #connect(key: string, target: Target, credentials: () => Credentials) {
    let entry = this.#pools.get(key)
    if (!entry) {
      const server = `${target.host}:${target.port}`
      if (!this.#budgets.has(server)) this.#budgets.set(server, new Budget(MAX_CONNECTIONS))
      entry = { pool: this.#open(target, credentials(), this.#budgets.get(server)), usedAt: 0 }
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
    await this.#syncGates(id)
    if (!row.owner) return
    // 之後的表格會由新帳號建立，要重新授權，成員才看得到。
    const { pool, schema } = await this.connect(id, userId)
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

  /** tabloom 建立的所有帳號：成員的與給其他程式的。 */
  async #managed(id: string) {
    const { rows } = await this.#db.query<{ name: string; username: string; access: Access; user: string | null }>(
      `select u.email as name, m.username, m.access, m.user_id::text as user
         from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and m.access is not null and m.username is not null
       union all select name, username, access, null from tabloom.accounts where database_id = $1`, [id])
    return rows
  }

  /** 刪除 tabloom 建立的帳號；刪不掉的回傳名稱，不影響成員已經被移除。 */
  async #dropRoles(id: string, ownerId: string, roles: { username: string; user: string | null }[]): Promise<string[]> {
    const left: string[] = []
    if (!roles.length) return left
    const { pool } = await this.connect(id, ownerId).catch(() => ({ pool: null }))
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
    // 移除連線之後沒有人能同意了，不能讓別的程式還被擋著。
    const { rowCount: gated } = await this.#db.query('delete from tabloom.gates where database_id = $1', [id])
    if (gated) await this.manager(id).then(({ pool, schema }) => restructure(pool, (tx) => syncGates(tx, this.#db, id, schema)))
    const { rows: keys } = await this.#db.query<{ username: string; user: null }>('select username, null as user from tabloom.keys where database_id = $1', [id])
    const left = await this.#dropRoles(id, userId, [...await this.#managed(id), ...keys])
    await this.#db.query('delete from tabloom.databases where id = $1', [id])
    for (const key of this.#pools.keys()) if (key.startsWith(`${id}/`)) this.#forget(key)
    return left
  }

  async accounts(id: string, userId: string): Promise<{ accounts: AppAccount[]; canCreateAccounts: boolean }> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<AppAccount>(
      `select a.id::text, a.name, a.username, a.access from tabloom.accounts a where a.database_id = $1 order by a.id`, [id])
    const { pool } = await this.connect(id, userId)
    try {
      return { accounts: rows, canCreateAccounts: (await myRole(pool)).canCreateAccounts }
    } catch (e) {
      throw explainConnectError(e) ?? e
    }
  }

  async addAccount(id: string, userId: string, rawName: string, access: AppAccount['access']): Promise<{ connection: AppConnection; unshared: string[] }> {
    const target = await this.#owned(id, userId)
    const name = rawName.trim()
    if (!name) throw new UserError('請輸入用途，例如「報表」。')
    const { pool, schema } = await this.connect(id, userId)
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
    const account = await this.#account(id, accountId)
    const { pool } = await this.connect(id, userId)
    return this.#connection(target, account.name, { username: account.username, password: await changePassword(pool, account.username) })
  }

  /** 刪不掉時留在清單裡：這個帳號不經過 tabloom，仍然連得進來。 */
  async removeAccount(id: string, userId: string, accountId: string) {
    await this.#owned(id, userId)
    const { username } = await this.#account(id, accountId)
    const { pool } = await this.connect(id, userId)
    await dropRole(pool, username, true)
    await this.#db.query('delete from tabloom.accounts where id = $1', [accountId])
  }

  // ---- 給 AI 助理與其他系統的金鑰 ----

  async #catalog(id: string, userId: string) {
    const { pool, schema } = await this.connect(id, userId)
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
    const { pool, schema } = await this.connect(id, userId)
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
    const { rows: [k] } = await this.#db.query<Target & Credentials & { key: string; id: string; password_encrypted: Buffer; stale: boolean }>(
      `select k.id::text as key, d.id::text, d.host, d.port, d.database, d.schema_name as schema, d.ssl, k.username, k.password_encrypted,
              coalesce(k.used_at < now() - interval '1 minute', true) as stale
         from tabloom.keys k join tabloom.databases d on d.id = k.database_id where k.token_hash = $1`, [hashToken(token)])
    if (!k) return null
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
    const { pool, schema } = await this.connect(id, userId)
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

  /** 誰可以同意、哪些人改要同意，都記著資料庫的帳號，換了帳號要重新設定。 */
  async #syncGates(id: string) {
    if (!(await this.#db.query('select from tabloom.gates where database_id = $1 limit 1', [id])).rowCount) return
    const { pool, schema } = await this.manager(id)
    await restructure(pool, (tx) => syncGates(tx, this.#db, id, schema))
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
    const { pool, schema } = await this.connect(id, ownerId)
    if (current?.access && current.username) {
      const unshared = await this.#changeAccess(id, pool, schema, { username: current.username, user: member.id }, access)
      await this.#db.query('update tabloom.members set access = $3 where database_id = $1 and user_id = $2', [id, member.id, access])
      // 降級後，原本由他調整的表格改由管理者負責。
      if (access !== 'create') await this.#db.query('delete from tabloom.managers where database_id = $1 and user_id = $2', [id, member.id])
      await this.#syncGates(id)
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
      await this.#syncGates(id)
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

  /**
   * 管理者把整個資料庫交給另一位成員。對方沿用原本的資料庫連線（看不到密碼），以前的限制與帳號一併拿掉；
   * 原本的管理者換成一個新的帳號，只能改資料。資料庫帳號不能建立別的帳號時，他要自己輸入帳號才能再用。
   */
  async handOver(id: string, ownerId: string, memberId: string): Promise<{ kept: boolean; leftover: string[] }> {
    // 連按兩次時，兩邊同時增減帳號會互相卡到，留下沒用到的帳號，所以一次只做一個。
    if (this.#handing.has(id)) throw new UserError('正在交接，請等一下再看。', 409)
    this.#handing.add(id)
    return this.#handOver(id, ownerId, memberId).finally(() => this.#handing.delete(id))
  }
  readonly #handing = new Set<string>()

  async #handOver(id: string, ownerId: string, memberId: string): Promise<{ kept: boolean; leftover: string[] }> {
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
    const { pool, schema } = await this.connect(id, ownerId)
    const mine = (await myRole(pool)).canCreateAccounts ? await createRole(pool, schema, me!.email, 'edit') : null
    let old: { username: string | null; access: Access | null } | undefined
    try {
      if (mine) await this.#test(target, mine)
      old = await transaction(this.#db, async (tx) => {
        // 同時按兩次，或同時移除對方時，只有一邊會成功。
        const { rowCount } = await tx.query('select from tabloom.databases where id = $1 and owner_id = $2 for update', [id, ownerId])
        const { rows: [was] } = await tx.query<{ username: string | null; access: Access | null }>('select username, access from tabloom.members where database_id = $1 and user_id = $2 for update', [id, memberId])
        if (!rowCount || !was) throw new UserError('剛才有人改過成員，請重新整理再試一次。', 409)
        const save = (user: string, c: Credentials | null, access: Access | null) => tx.query('update tabloom.members set username = $3, password_encrypted = $4, access = $5 where database_id = $1 and user_id = $2',
          [id, user, c?.username ?? null, c && this.#secrets.encrypt(c.password, `${id}/${user}`), access])
        await save(memberId, main, null)
        await save(ownerId, mine, mine && 'edit')
        await tx.query('delete from tabloom.limits where database_id = $1 and user_id = $2', [id, memberId])
        await tx.query('delete from tabloom.managers where database_id = $1 and user_id = $2', [id, memberId])
        await forget(tx, id, memberId)
        await tx.query('update tabloom.databases set owner_id = $2 where id = $1', [id, memberId])
        return was
      })
    } catch (e) {
      // 別人剛交接完時，這裡的連線已經關掉，用現在的管理者去刪。
      if (mine) await this.manager(id).then((m) => dropRole(m.pool, mine.username)).catch(() => {})
      throw e
    } finally {
      this.#forget(`${id}/${ownerId}`)
      this.#forget(`${id}/${memberId}`)
    }
    await this.#syncGates(id)
    return { kept: !!mine, leftover: old.access && old.username ? await this.#dropRoles(id, memberId, [{ username: old.username, user: memberId }]) : [] }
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

  #forget(key: string) {
    const entry = this.#pools.get(key)
    this.#pools.delete(key)
    entry?.pool.end().catch(() => {})
  }

  async close() {
    clearInterval(this.#sweeper)
    await Promise.all([...this.#pools.values()].map((p) => p.pool.end()))
    this.#pools.clear()
  }
}
