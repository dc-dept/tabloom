import pg from 'pg'
import { SharedPool, type Budget } from './budget.ts'
import { isUnanswered } from './errors.ts'
import { sign } from './access/trail.ts'

// 日期與時間保留 PostgreSQL 給的文字，避免被轉成執行環境的時區。
const keepText = new Set<number>([pg.types.builtins.DATE, pg.types.builtins.TIMESTAMP, pg.types.builtins.TIMESTAMPTZ])

/** budget 是要和其他人共用的連線總數。 */
/**
 * 查詢最多 30 秒；沒做完的交易最多放兩分鐘，不要一直鎖著資料。
 * 這裡的查詢都很短，編譯（JIT）花的時間比省下的多，資料多時常多等 0.2 秒以上。
 */
const LIMITS = { statement_timeout: '30s', idle_in_transaction_session_timeout: '2min', jit: 'off' }
/** 經過連線池的連線。 */
const pooled = new WeakSet<pg.ClientBase>()
/** 經過連線池、而且只能讀的連線。 */
const reading = new WeakSet<pg.ClientBase>()
/** 一個帳號好幾個人用時，這條連線是替誰開的。 */
const asking = new WeakMap<pg.ClientBase, string>()
/**
 * 資料列的規則用這個設定分辨是誰（access/limits.ts）。沒有說是誰時比不到任何一筆，所以漏了只會看不到，不會看到別人的。
 * 只有群組共用的帳號會用到；那些帳號的密碼不離開伺服器，使用的人改不了這個設定。
 */
export const ME = 'tabloom.me'
/** 這個交易是替誰做的；用管理者的連線換成群組的帳號時要說。 */
export const askFor = (tx: pg.ClientBase, email: string) => tx.query('select set_config($1, $2, true)', [ME, email])

/**
 * 剛連上時設定時限。代管的 PostgreSQL 前面常有連線池（PgBouncer）：它不收開頭就帶的設定，而且每個交易可能換一條連線，
 * 設在連線上會影響別人。經過連線池時，看到的程序編號和真正的不同，這時改成每個交易各自設定。
 */
export async function prepare(c: pg.ClientBase, /** 停用的資料庫：由 PostgreSQL 擋下所有的修改。 */ readOnly = false, /** 群組共用的帳號：現在是誰。 */ me: string | null = null) {
  const limits = readOnly ? { ...LIMITS, default_transaction_read_only: 'on' } : LIMITS
  const { rows: [r] } = await c.query<{ direct: boolean; allowed: number }>(
    `select x.direct, current_setting('max_connections')::int as allowed, ${Object.entries(limits).map(([name, value]) => `case when x.direct then set_config('${name}', '${value}', false) end`).join(', ')},
            case when x.direct and $2::text is not null then set_config('${ME}', $2, false) end
       from (select pg_backend_pid() = $1 as direct) x`, [(c as unknown as { processID: number | null }).processID ?? 0, me])
  if (!r!.direct) { pooled.add(c); if (me !== null) asking.set(c, me); if (readOnly) reading.add(c) }
  return r!
}
const SETTINGS = `${Object.entries(LIMITS).map(([name, value]) => `set local ${name} = '${value}'`).join('; ')}`

export const isPooled = (c: pg.ClientBase) => pooled.has(c)
/** 開始一個交易；經過連線池時一併設定時限。 */
export const begin = (tx: pg.ClientBase, mode = '') => tx.query(`begin ${mode || (reading.has(tx) ? 'read only' : '')}${isPooled(tx) ? `; ${SETTINGS}${asking.has(tx) ? `; set local ${ME} = ${pg.escapeLiteral(asking.get(tx)!)}` : ''}` : ''}`)

export function createPool(config: pg.PoolConfig, budget?: Budget) {
  const options: pg.PoolConfig = {
    max: 10,
    // 網路斷了卻沒有通知時，資料庫的時限傳不回來：這邊自己放棄。
    query_timeout: 35_000,
    keepAlive: true,
    connectionTimeoutMillis: 10_000,
    onConnect: async (c) => { await prepare(c) },
    ...config,
    types: {
      getTypeParser: (oid: number, format?: 'text' | 'binary') =>
        keepText.has(oid) ? (v: string) => v : pg.types.getTypeParser(oid, format as 'text'),
    } as pg.CustomTypesConfig,
  }
  const pool = budget ? new SharedPool(options, budget) : new pg.Pool(options)
  // 閒置連線斷掉時 pool 會自己補上；沒有監聽的話整個程式會結束。
  pool.on('error', () => {})
  return pool
}

export type Db = pg.Pool | pg.PoolClient

export const quote = pg.escapeIdentifier

/** 經過連線池時，是誰只能說在交易裡，所以單獨的一句查詢也包成交易。 */
export function alwaysAsked(pool: pg.Pool) {
  const run = async (...args: unknown[]) => {
    const c = await pool.connect(), ask = () => (c.query as (...a: unknown[]) => Promise<unknown>)(...args)
    let broken: Error | undefined
    try {
      if (!isPooled(c)) return await ask()
      await begin(c)
      const result = await ask()
      await c.query('commit')
      return result
    } catch (e) {
      if (isUnanswered(e)) broken = e as Error
      else if (isPooled(c)) await c.query('rollback').catch((err: Error) => { broken = err })
      throw e
    } finally {
      c.release(broken)
    }
  }
  pool.query = run as unknown as typeof pool.query
  return pool
}

export async function transaction<T>(pool: pg.Pool, run: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect()
  let broken: Error | undefined
  try {
    await begin(tx)
    await sign(pool, tx)
    const result = await run(tx)
    await tx.query('commit')
    // 讓 PostgreSQL 馬上更新改了幾筆，同事的畫面才知道要更新（fresh.ts）。已經存好了，這一步沒做成也不影響。
    await tx.query('select pg_stat_force_next_flush()').catch((e: Error) => { if (!('severity' in e)) broken = e })
    return result
  } catch (e) {
    // 對方沒有回應時，還原也不會有回應；關掉連線，資料庫會自己還原。
    if (isUnanswered(e)) broken = e as Error
    else await tx.query('rollback').catch((err: Error) => { broken = err })
    throw e
  } finally {
    tx.release(broken)
  }
}

/**
 * 調整結構用的交易。調整要等別人用完那張表格，等待時後面的人也全部卡住，所以最多等兩秒就放棄，請他稍後再試。
 */
export const restructure = <T>(pool: pg.Pool, run: (tx: pg.PoolClient) => Promise<T>) => transaction(pool, async (tx) => {
  await tx.query(`set local lock_timeout = '2s'`)
  return run(tx)
})
