import { randomBytes } from 'node:crypto'
import pg from 'pg'
import type { SslMode } from '../../shared/types.ts'
import type { Credentials, Target } from './databases.ts'
import { createPool, quote, transaction } from '../db.ts'
import { explainConnectError, isPgError, UserError } from '../errors.ts'
import { scramVerifier } from '../access/roles.ts'

// 申請核准之後，由誰開好給他用的地方。改由別的服務開時，只要另外寫一個 Provisioner，申請與核准都不用改（docs/provision.md）。

export interface Made { target: Target; credentials: Credentials }
export type Place = Pick<Target, 'host' | 'port' | 'database' | 'schema'> & { username: string | null }
export interface Provisioner {
  /** 開一個空的地方，與擁有它、有 CREATEROLE 的帳號。做不到時丟出 UserError，說明會顯示給系統管理員看。 */
  create(order: { /** 這件申請的編號。 */ id: string; name: string }): Promise<Made>
  /** 收回空的地方；裡面還有東西，或不是這裡開的，就不動。 */
  discard(place: Place): Promise<void>
}

/** 開出來的 schema 名稱：固定的編號，不含部門或用途，改名與部門重組時才不用動它。 */
const REGION = /^ws_\d+(_[0-9a-f]+)?$/

/**
 * 大家共用一個 database，每件申請一個 schema 與擁有它的帳號。
 * 用的帳號要能在這個 database 建立 schema（CREATE），也要有 CREATEROLE，不必是超級使用者。
 */
export class SharedDatabase implements Provisioner {
  readonly host: string
  readonly #port: number
  readonly #ssl: SslMode
  readonly #config: { user: string; password: string; database: string }

  constructor(url: string, password = '') {
    const u = new URL(url), mode = u.searchParams.get('sslmode'), database = decodeURIComponent(u.pathname.slice(1))
    if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username || !database) throw new Error('PROVISION_URL 要寫成 postgres://帳號:密碼@主機:5432/資料庫。')
    this.host = u.hostname
    this.#port = Number(u.port || 5432)
    this.#ssl = mode === 'disable' ? 'disable' : mode === 'require' ? 'require' : 'verify'
    this.#config = { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) || password, database }
  }

  /** 一次做完；中途失敗時什麼都不會留下。 */
  async #run<T>(what: string, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
    const pool = createPool({ host: this.host, port: this.#port, ...this.#config, max: 1, ssl: this.#ssl === 'disable' ? false : { rejectUnauthorized: this.#ssl === 'verify' }, application_name: 'tabloom' })
    try { return await transaction(pool, work) } catch (e) {
      if (isPgError(e) && e.code === '42501') throw new UserError(`${what}帳號「${this.#config.user}」的權限不夠，請資料庫管理者給它 CREATEROLE，以及在「${this.#config.database}」建立 schema 的權限（CREATE）。`, 409)
      const known = explainConnectError(e)
      if (known) throw new UserError(`${what}${known.message}`, known.status)
      throw e
    } finally { await pool.end() }
  }

  async create({ id, name }: { id: string; name: string }): Promise<Made> {
    const { database } = this.#config, password = randomBytes(24).toString('hex')
    const region = await this.#run('沒有配發。', async (tx) => {
      // 試用站和正式站放在同一台時，編號可能已經有人用了；角色的名稱是整台共用的。
      const plain = `ws_${id.padStart(4, '0')}`
      const { rowCount } = await tx.query('select from pg_roles where rolname = $1 union all select from pg_namespace where nspname = $1', [plain])
      const region = rowCount ? `${plain}_${randomBytes(3).toString('hex')}` : plain, r = quote(region)
      await tx.query(`create role ${r} login createrole password '${scramVerifier(password)}'`)
      await tx.query(`grant ${r} to current_user with inherit true, set true`)
      await tx.query(`create schema ${r} authorization ${r}`)
      await tx.query(`comment on schema ${r} is ${pg.escapeLiteral(name)}`)
      const { rows: [can] } = await tx.query<{ yes: boolean }>(`select has_database_privilege(current_database(), 'connect with grant option') as yes`)
      // 資料庫管理者收回大家的連線權限時，負責人與同事的帳號才連得進來。
      if (can!.yes) await tx.query(`grant connect on database ${quote(database)} to ${r} with grant option`)
      // 開好之後，這個帳號平常讀不到裡面的資料。
      await tx.query(`revoke ${r} from current_user`)
      return region
    })
    return { target: { host: this.host, port: this.#port, database, schema: region, ssl: this.#ssl }, credentials: { username: region, password } }
  }

  async discard({ host, port, database, schema, username }: Place) {
    if (host !== this.host || port !== this.#port || database !== this.#config.database || username !== schema || !REGION.test(schema)) return
    await this.#run('沒有收回。', async (tx) => {
      const r = quote(schema)
      if (!(await tx.query('select from pg_roles where rolname = $1', [schema])).rowCount) return
      await tx.query(`grant ${r} to current_user with inherit true, set true`)
      // 不加 cascade：裡面還有任何東西就會失敗，整個都不動。
      await tx.query(`drop schema if exists ${r}`)
      await tx.query(`drop owned by ${r}`)
      await tx.query(`drop role ${r}`)
    })
  }
}
