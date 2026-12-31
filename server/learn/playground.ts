import type pg from 'pg'
import type { Me, PlaygroundPlan } from '../../shared/types.ts'
import type { Databases } from '../database/databases.ts'
import { actAs, fillDemo, type App } from './demo.ts'
import { UserError } from '../errors.ts'
import type { Registrar } from '../database/registry.ts'
import { localTime } from '../notify/teams.ts'

// 測試區：登入就加入大家共用的示範資料，隨意玩；每天清晨整份重建。
// 只有 config.ts 的 isPlayground 確定是測試區時才建立這個物件，正式區連 API 都沒有。

/** 每天幾點以後重建。 */
const HOUR = 4
const ZONE = process.env.TZ || 'Asia/Taipei'
const QUIET = '30 minutes'
/** 失敗之後隔多久再試。 */
const RETRY = 30 * 60_000
const DAY = 86_400_000

/** 重建的一天從清晨算起，所以半夜還算前一天。 */
const dayOf = (at: Date) => localTime(new Date(at.getTime() - HOUR * 3_600_000), ZONE).today

export class Playground {
  readonly #tabloom: App
  readonly #db: pg.Pool
  readonly #url: string
  readonly #target: [host: string, port: number, database: string]
  readonly #databases: Databases
  readonly #registrar: Registrar
  readonly #changed: (db: string) => void
  /** 加入與重建一次只做一件，重建時剛好有人加入才不會看不到新的表格。 */
  #line: Promise<unknown> = Promise.resolve()
  #resetting = false
  #wait = 0

  constructor(tabloom: App, db: pg.Pool, url: string, data: string, databases: Databases, registrar: Registrar, changed: (db: string) => void) {
    const to = new URL(data)
    this.#tabloom = tabloom
    this.#db = db
    this.#url = url
    this.#target = [to.hostname, Number(to.port || 5432), decodeURIComponent(to.pathname.slice(1))]
    this.#databases = databases
    this.#registrar = registrar
    this.#changed = changed
  }

  #inLine<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.#line.then(run, run)
    this.#line = mine.catch(() => {})
    return mine
  }

  /** 試用站自動建立的那一個（trial.ts）；別人另外加入的資料庫都不算。 */
  async find() {
    const { rows: [d] } = await this.#db.query<{ id: string; name: string; owner: string; manager: string; active: boolean }>(
      `select d.id::text, d.name, d.owner_id::text as owner, u.email as manager, d.state = 'active' as active from tabloom.databases d join tabloom.users u on u.id = d.owner_id
        where d.host = $1 and d.port = $2 and d.database = $3 and d.schema_name = 'public' order by d.id limit 1`, this.#target)
    return d ?? null
  }

  async #found() {
    const d = await this.find()
    if (!d) throw new UserError('還沒有示範資料庫。', 404)
    return d
  }

  /** 還沒加入的人直接加入，可以改，也能建立新表。被移除過的不會再自動加入。 */
  async join(me: Pick<Me, 'id' | 'email'>) {
    const missing = async () => {
      const d = await this.find()
      if (!d?.active || d.owner === me.id) return null
      const { rowCount } = await this.#db.query('select from tabloom.members where database_id = $1 and user_id = $2 union all select from tabloom.blocked where database_id = $1 and user_id = $2', [d.id, me.id])
      return rowCount ? null : d
    }
    try {
      if (!await missing()) return
      await this.#inLine(async () => {
        const d = await missing()
        if (d) await this.#databases.share(d.id, d.owner, me, 'edit')
      })
    } catch (e) {
      // 沒有加入仍然可以登入，不要因此擋住使用者。
      console.error(`沒有自動加入示範資料：${(e as Error).message}`)
    }
  }

  async plan(me: Pick<Me, 'id'>): Promise<PlaygroundPlan> {
    const d = await this.#found()
    // 示範資料是用負責人的名義放的，分不出哪些是他自己改的，所以不列。
    const { rows } = await this.#db.query<{ email: string }>(
      `select u.email from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.user_id <> $2 and h.user_id <> $3 group by u.id, u.email order by max(h.at) desc`, [d.id, me.id, d.owner])
    return { others: rows.map((r) => r.email), tables: (await this.#databases.tableList(d.id, d.owner)).map((t) => t.name), manager: d.manager, before: await this.#databases.before(d.id) !== null }
  }

  /** 先在旁邊建好新的，再一次換上；失敗時大家正在用的完全不變。seen 是按的人看到會清掉的表格。 */
  async reset(who: string, seen: string[] | null) {
    if (this.#resetting) throw new UserError('正在重建，請等一下再看。', 409)
    this.#resetting = true
    try {
      const d = await this.#found()
      await this.#inLine(async () => {
        const next = await this.#databases.prepareNext(d.id)
        try {
          await actAs(this.#tabloom, this.#url, next.owner, (call) => fillDemo(call, next.id, this.#db))
          await this.#databases.swapNext(d.id, next.id, seen, (tx, tables) => this.#registrar.log(d, 'reset', who, `清掉 ${tables} 張表`, tx))
        } catch (e) {
          await this.#databases.dropNext(next.id).catch(() => {})
          throw e
        }
      })
      this.#changed(d.id)
    } finally { this.#resetting = false }
  }

  /**
   * 啟動時補做一次：示範資料在 before 之前放的才重建，之後不管重新啟動幾次都不會再做。
   * 畫面上按不到按鈕的人（例如只管部署的）用它換上新的示範資料。before 還沒到就不做，免得那之前每次啟動都重建。
   */
  async renew(before: Date): Promise<boolean> {
    try {
      if (before.getTime() > Date.now()) throw new UserError('PLAYGROUND_RENEW 的時間還沒到。', 400)
      const d = await this.find()
      if (!d?.active) return false
      const { rowCount } = await this.#db.query(`select from tabloom.events where database_id = $1 and action in ('add', 'reset') and at >= $2 limit 1`, [d.id, before])
      if (rowCount) return false
      await this.reset('系統（部署設定）', null)
      console.log('已換上新的示範資料，原本的留在「重建前」。')
      return true
    } catch (e) {
      console.error(`沒有換上新的示範資料，現在的內容不變：${(e as Error).message}`)
      return false
    }
  }

  /** 每分鐘看一次。清晨有人在改就等他停下來；電腦關著錯過的，開機後補做。 */
  async tick(now = new Date()): Promise<boolean> {
    if (this.#resetting || now.getTime() < this.#wait) return false
    try {
      const d = await this.find()
      if (!d?.active) return false
      const { rows: [r] } = await this.#db.query<{ last: number | null; busy: boolean }>(
        `select extract(epoch from (select max(at) from tabloom.events where database_id = $1 and action in ('play', 'reset')))::float8 as last,
                exists (select from tabloom.history where database_id = $1 and at > $2::timestamptz - interval '${QUIET}') as busy`, [d.id, now])
      const last = r!.last === null ? null : new Date(r!.last * 1000)
      // 剛開啟，或停用很久又開啟：先讓大家看到說明，下一個清晨才開始。
      if (!last || now.getTime() - last.getTime() > 7 * DAY) { await this.#registrar.log(d, 'play', '系統'); return false }
      if (r!.busy || dayOf(now) <= dayOf(last)) return false
      await this.reset('系統（每天）', null)
      return true
    } catch (e) {
      this.#wait = now.getTime() + RETRY
      console.error(`沒有重建示範資料，半小時後再試：${(e as Error).message}`)
      return false
    }
  }
}
