import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Database, Member, SslMode } from '../shared/types.ts'
import { createPool, type Db } from './db.ts'
import { explainConnectError, UserError } from './errors.ts'
import { normalizeEmail } from './auth.ts'

export interface Target { host: string; port: number; database: string; schema: string; ssl: SslMode }
export interface Credentials { username: string; password: string }

interface MemberRow extends Omit<Database, 'owner'> { owner: boolean; password_encrypted: Buffer | null }

const SELECT = `
  select d.id::text, d.name, d.host, d.port, d.database, d.schema_name as schema, d.ssl,
         d.owner_id = m.user_id as owner, m.username, m.password_encrypted
    from tabloom.databases d join tabloom.members m on m.database_id = d.id`

const publicFields = ({ password_encrypted: _, ...d }: MemberRow): Database => d

/** 使用者的資料庫連線：誰能用哪個資料庫、用什麼帳號連。 */
export class Databases {
  readonly #db: Db
  readonly #key: Buffer
  readonly #allowedHosts: string[] | null
  // 每位成員各自一組連線，權限才會是自己的。
  readonly #pools = new Map<string, { pool: pg.Pool; usedAt: number }>()
  readonly #sweeper: NodeJS.Timeout

  constructor(db: Db, secret: string, allowedHosts: string[] | null) {
    this.#db = db
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom database passwords', 32))
    this.#allowedHosts = allowedHosts
    this.#sweeper = setInterval(() => {
      for (const [key, p] of this.#pools) if (p.usedAt < Date.now() - 10 * 60_000) this.#forget(key)
    }, 60_000).unref()
  }

  // 把資料庫與使用者綁進密文，密文搬到別列就無法解開。
  #aad = (databaseId: string, userId: string) => Buffer.from(`${databaseId}/${userId}`)

  #encrypt(password: string, databaseId: string, userId: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(this.#aad(databaseId, userId))
    const body = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body])
  }

  #decrypt(data: Buffer, databaseId: string, userId: string) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, data.subarray(0, 12), { authTagLength: 16 })
        .setAAD(this.#aad(databaseId, userId)).setAuthTag(data.subarray(12, 28))
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      throw new UserError('無法讀取保存的資料庫密碼，請重新輸入。', 409)
    }
  }

  #open(target: Target, credentials: Credentials) {
    const { host, port, database, ssl } = target
    return createPool({
      host, port, database, user: credentials.username, password: credentials.password, max: 4,
      ssl: ssl === 'disable' ? false : { rejectUnauthorized: ssl === 'verify' },
      application_name: 'tabloom',
    })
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

  async connect(id: string, userId: string): Promise<{ pool: pg.Pool; schema: string }> {
    const row = await this.#get(id, userId)
    if (row.username === null || !row.password_encrypted) throw new UserError('請先設定你在這個資料庫的帳號與密碼。', 409)
    const key = `${id}/${userId}`
    let entry = this.#pools.get(key)
    if (!entry) {
      const password = this.#decrypt(row.password_encrypted, id, userId)
      entry = { pool: this.#open(row, { username: row.username, password }), usedAt: 0 }
      this.#pools.set(key, entry)
    }
    entry.usedAt = Date.now()
    return { pool: entry.pool, schema: row.schema }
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
    await this.#test(await this.#get(id, userId), credentials)
    await this.#save(id, userId, credentials)
  }

  async #save(id: string, userId: string, { username, password }: Credentials) {
    await this.#db.query('update tabloom.members set username = $3, password_encrypted = $4 where database_id = $1 and user_id = $2',
      [id, userId, username, this.#encrypt(password, id, userId)])
    this.#forget(`${id}/${userId}`)
  }

  // 主機位址不開放修改，否則其他成員保存的密碼會被送到新的主機。
  async rename(id: string, userId: string, name: string) {
    await this.#owned(id, userId)
    if (!name.trim()) throw new UserError('請輸入名稱。')
    await this.#db.query('update tabloom.databases set name = $2 where id = $1', [id, name.trim()])
  }

  /** 只移除 tabloom 裡的連線與檢視，不會動到資料庫本身。 */
  async remove(id: string, userId: string) {
    const { owner } = await this.#get(id, userId)
    if (owner) await this.#db.query('delete from tabloom.databases where id = $1', [id])
    else await this.#db.query('delete from tabloom.members where database_id = $1 and user_id = $2', [id, userId])
    for (const key of this.#pools.keys()) if (owner ? key.startsWith(`${id}/`) : key === `${id}/${userId}`) this.#forget(key)
  }

  async members(id: string, userId: string): Promise<Member[]> {
    await this.#owned(id, userId)
    const { rows } = await this.#db.query<Member>(
      `select u.id::text as "userId", u.email, u.id = d.owner_id as owner, m.username is not null as connected
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where d.id = $1 order by owner desc, u.email`, [id])
    return rows
  }

  async addMember(id: string, userId: string, email: string) {
    await this.#owned(id, userId)
    const { rowCount } = await this.#db.query(
      `insert into tabloom.members (database_id, user_id) select $1, id from tabloom.users where email = $2 and active
       on conflict (database_id, user_id) do update set username = tabloom.members.username`, [id, normalizeEmail(email)])
    if (!rowCount) throw new UserError('這個 email 還沒有 tabloom 帳號，請先請管理員邀請。', 404)
  }

  async removeMember(id: string, userId: string, memberId: string) {
    await this.#owned(id, userId)
    if (memberId === userId) throw new UserError('不能移除自己；不再使用時可以移除整個連線。')
    await this.#db.query('delete from tabloom.members where database_id = $1 and user_id::text = $2', [id, memberId])
    this.#forget(`${id}/${memberId}`)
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
