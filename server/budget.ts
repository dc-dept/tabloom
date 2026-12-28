import pg from 'pg'
import { UserError } from './errors.ts'

const WAIT = 15_000
/** 滿了的時候，先等自己的連線空出來這麼久，才去關別人的；重新連線比多等一下貴得多。 */
const PATIENCE = 150

/**
 * 每位成員用自己的帳號連線，所以連線不能共用；人多時加起來會超過 PostgreSQL 允許的數量，連不進去。
 * 這裡管總數：滿了就關掉別人閒置的連線，全部都在忙才排隊。
 */
export class Budget {
  max: number
  /** 最近用過的排在後面。 */
  readonly #pools = new Set<SharedPool>()
  readonly #waiting = new Set<() => void>()
  constructor(max: number) { this.max = max }

  add(pool: SharedPool) {
    this.#pools.add(pool)
    pool.on('release', () => this.#next())
    pool.on('remove', () => this.#next())
  }

  remove(pool: SharedPool) { this.#pools.delete(pool) }

  #next() { const [first] = this.#waiting; first?.() }

  /** 等到可以多開一條連線才執行 connect。檢查與執行之間不能等別的事，否則會超過總數。 */
  async room(pool: SharedPool, connect: () => Promise<pg.PoolClient>): Promise<pg.PoolClient> {
    this.#pools.delete(pool)
    this.#pools.add(pool)
    const end = Date.now() + WAIT
    // 排在前面的人先用，否則一直有新的請求時會等不到。
    let first = !this.#waiting.size
    const patient = Date.now() + PATIENCE
    const start = () => {
      const client = connect()
      // 沒連上就空出位置；還有位置時也讓下一位接著試。
      client.then(() => {}, () => this.#next())
      if (this.#open < this.max) this.#next()
      return client
    }
    for (;;) {
      if (pool.idleCount > pool.waitingCount || pool.totalCount >= pool.options.max) return start()
      if (first) {
        if (this.#open < this.max) return start()
        if (pool.totalCount && Date.now() < patient) { await released(pool, patient - Date.now()); continue }
        // 先關有好幾條的人多出來的，否則每個人唯一的那一條會輪流被關掉，每次操作都要重新連線。
        const free = [...this.#pools].filter((p) => p !== pool && p.idleCount > p.waitingCount)
        const idle = free.find((p) => p.totalCount > 1) ?? free[0]
        if (idle) { await idle.dropIdle(); continue }
      }
      await this.#turn(end - Date.now())
      first = true
    }
  }

  get #open() { return [...this.#pools].reduce((n, p) => n + p.totalCount, 0) }

  #turn(ms: number) {
    return new Promise<void>((resolve, reject) => {
      const done = () => { clearTimeout(timer); this.#waiting.delete(done); resolve() }
      const timer = setTimeout(() => {
        this.#waiting.delete(done)
        reject(new UserError('現在使用的人太多，請稍後再試一次。', 503))
      }, Math.max(ms, 0))
      this.#waiting.add(done)
    })
  }
}

/** 等到這組連線有一條空出來，最多等 ms。 */
const released = (pool: SharedPool, ms: number) => new Promise<void>((resolve) => {
  const done = () => { clearTimeout(timer); pool.off('release', done); resolve() }
  const timer = setTimeout(done, ms)
  pool.on('release', done)
})

type Callback = (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: any) => void) => void

/** 和其他人共用連線總數的一組連線。 */
export class SharedPool extends pg.Pool {
  readonly #budget: Budget
  constructor(config: pg.PoolConfig, budget: Budget) {
    super(config)
    this.#budget = budget
    budget.add(this)
  }

  override connect(): Promise<pg.PoolClient>
  override connect(callback: Callback): void
  override connect(callback?: Callback): Promise<pg.PoolClient> | void {
    const client = this.#budget.room(this, () => super.connect())
    if (!callback) return client
    client.then((c) => callback(undefined, c, c.release.bind(c)), (e: Error) => callback(e, undefined, () => {}))
  }

  async dropIdle() {
    const client = await super.connect().catch(() => null)
    client?.release(true)
  }

  override end(): Promise<void>
  override end(callback: () => void): void
  override end(callback?: () => void): Promise<void> | void {
    this.#budget.remove(this)
    return callback ? super.end(callback) : super.end()
  }
}
