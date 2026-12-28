import pg from 'pg'
import { SharedPool, type Budget } from './budget.ts'

// 日期與時間保留 PostgreSQL 給的文字，避免被轉成執行環境的時區。
const keepText = new Set<number>([pg.types.builtins.DATE, pg.types.builtins.TIMESTAMP, pg.types.builtins.TIMESTAMPTZ])

/** budget 是要和其他人共用的連線總數。 */
export function createPool(config: pg.PoolConfig, budget?: Budget) {
  const options: pg.PoolConfig = {
    max: 10,
    statement_timeout: 30_000,
    connectionTimeoutMillis: 10_000,
    // 這裡的查詢都很短，編譯（JIT）花的時間比省下的多，資料多時常多等 0.2 秒以上。
    onConnect: async (c) => { await c.query('set jit = off') },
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

export async function transaction<T>(pool: pg.Pool, run: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect()
  let broken: Error | undefined
  try {
    await tx.query('begin')
    const result = await run(tx)
    await tx.query('commit')
    return result
  } catch (e) {
    await tx.query('rollback').catch((err: Error) => { broken = err })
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
