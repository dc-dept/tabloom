import { randomBytes } from 'node:crypto'
import type { SslMode } from '../shared/types.ts'
import type { Credentials, Target } from './databases.ts'
import { createPool, quote, transaction } from './db.ts'
import { explainConnectError, isPgError, UserError } from './errors.ts'
import { scramVerifier } from './roles.ts'

// 申請核准之後，由誰建立資料庫。換成公司的資料庫服務時，只要另外寫一個 Provisioner，申請與核准都不用改（docs/provision.md）。

export interface Made { target: Target; credentials: Credentials }
export interface Provisioner {
  /** 建立一個空的資料庫，與擁有它、有 CREATEROLE 的帳號。做不到時丟出 UserError，說明會顯示給系統管理員看。 */
  create(order: { /** 這件申請的編號。 */ id: string; name: string; /** 負責人的 email。 */ owner: string }): Promise<Made>
  /** 剛建立好卻加入不了 tabloom 時收回；裡面還沒有任何資料。 */
  discard(made: Made): Promise<void>
}

/** 直接在一台 PostgreSQL 上建立。用的帳號要有 CREATEDB 與 CREATEROLE，不必是超級使用者。 */
export class OwnCluster implements Provisioner {
  readonly host: string
  readonly #port: number
  readonly #ssl: SslMode
  readonly #config: { user: string; password: string; database: string }

  constructor(url: string, password = '') {
    const u = new URL(url), mode = u.searchParams.get('sslmode')
    if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username) throw new Error('PROVISION_URL 要寫成 postgres://帳號:密碼@主機:5432/postgres。')
    this.host = u.hostname
    this.#port = Number(u.port || 5432)
    this.#ssl = mode === 'disable' ? 'disable' : mode === 'require' ? 'require' : 'verify'
    this.#config = { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) || password, database: decodeURIComponent(u.pathname.slice(1)) || 'postgres' }
  }

  async #run<T>(work: (pool: ReturnType<typeof createPool>) => Promise<T>): Promise<T> {
    const pool = createPool({ host: this.host, port: this.#port, ...this.#config, max: 1, ssl: this.#ssl === 'disable' ? false : { rejectUnauthorized: this.#ssl === 'verify' }, application_name: 'tabloom' })
    try { return await work(pool) } catch (e) {
      if (isPgError(e) && e.code === '42501') throw new UserError(`沒有建立資料庫。帳號「${this.#config.user}」的權限不夠，請資料庫管理者給它 CREATEDB 與 CREATEROLE。`, 409)
      const known = explainConnectError(e)
      if (known) throw new UserError(`沒有建立資料庫。${known.message}`, known.status)
      throw e
    } finally { await pool.end() }
  }

  async create({ name }: { name: string }): Promise<Made> {
    const label = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'db'
    const id = `tabloom_${label}_${randomBytes(4).toString('hex')}`, password = randomBytes(24).toString('hex')
    const made: Made = { target: { host: this.host, port: this.#port, database: id, schema: 'public', ssl: this.#ssl }, credentials: { username: id, password } }
    try {
      await this.#run(async (pool) => {
        await pool.query(`create role ${quote(id)} login createrole password '${scramVerifier(password)}'`)
        await pool.query(`grant ${quote(id)} to current_user with inherit true, set true`)
        await pool.query(`create database ${quote(id)} owner ${quote(id)} template template0`)
        // 同一台上的帳號預設連得進每個資料庫，看得到表格的名稱；只留擁有者，同事的由 tabloom 另外開放。
        await transaction(pool, async (tx) => { await tx.query(`set local role ${quote(id)}`); await tx.query(`revoke all on database ${quote(id)} from public`) })
        // 建好之後，這個帳號平常讀不到裡面的資料。
        await pool.query(`revoke ${quote(id)} from current_user`)
      })
    } catch (e) {
      await this.discard(made).catch((left: Error) => console.error(`「${id}」只建立到一半，請資料庫管理者刪除：${left.message}`))
      throw e
    }
    return made
  }

  async discard({ credentials: { username } }: Made) {
    await this.#run(async (pool) => {
      if (!(await pool.query('select from pg_roles where rolname = $1', [username])).rowCount) return
      await pool.query(`grant ${quote(username)} to current_user with inherit true, set true`)
      await pool.query(`drop database if exists ${quote(username)} with (force)`)
      await pool.query(`drop role ${quote(username)}`)
    })
  }
}
