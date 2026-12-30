import { REPORTABLE, type UsageItem, type UsageReport, type UsageRow, type Feedback } from '../shared/usage.ts'
import type { Db } from './db.ts'

const DAYS = 365
const TABLE = '/api/databases/:db/tables/:table'

/** 哪個請求代表完成了什麼；查詢與儲存排版這類背景動作不算。 */
const DONE: Record<string, string | ((body: any) => string | null)> = {
  'POST /api/databases/:db/tables': 'table',
  'POST /api/databases/:db/import': (b) => (b.check ? null : 'import'),
  [`POST ${TABLE}/import`]: (b) => (b.check ? null : 'import'),
  // 有 expect 的是「貼上資料」比對後的寫入，其他是直接貼在格子上。
  [`POST ${TABLE}/paste`]: (b) => (b.expect ? 'import' : 'change'),
  [`POST ${TABLE}/rows`]: 'change',
  [`POST ${TABLE}/changes`]: 'change',
  [`POST ${TABLE}/fields`]: 'field',
  [`PUT ${TABLE}/formulas`]: (b) => (b.was ? null : 'field'),
  [`PUT ${TABLE}/rollups`]: (b) => (b.was ? null : 'field'),
  [`POST ${TABLE}/views`]: (b) => (b.config?.remind ? 'remind' : (b.kind ?? 'grid') === 'grid' ? null : 'view'),
  [`POST ${TABLE}/rules`]: 'rule',
  [`POST ${TABLE}/automations`]: 'automate',
  [`PUT ${TABLE}/check`]: 'check',
  [`PUT ${TABLE}/gate`]: 'gate',
  [`PUT ${TABLE}/ask`]: 'ask-people',
  [`POST ${TABLE}/ask/answers`]: 'answer',
  [`POST ${TABLE}/reports`]: 'report',
  [`POST ${TABLE}/rows/:id/comments`]: 'comment',
  [`POST ${TABLE}/check`]: 'confirm',
  'PUT /api/databases/:db/views/:id/teams': 'teams',
  'PUT /api/databases/:db/deliveries/:what': 'delivery',
  'PUT /api/databases/:db/watches': 'watch',
  'POST /api/databases/:db/members': 'invite',
  'POST /api/databases/:db/ask': 'ask',
  [`POST ${TABLE}/query`]: (b) => (b.search?.trim() && !b.offset ? 'search' : null),
}

/** 統計功能的使用次數。使用者編號只在記憶體裡停留到下一次寫入，不會存下來。 */
export class Usage {
  readonly #db: Db
  #waiting = new Map<string, { user: string; event: string; n: number; seconds: number }>()
  constructor(db: Db) { this.#db = db }

  #add(user: string, { event, n, seconds }: UsageItem) {
    const key = `${user} ${event}`
    const now = this.#waiting.get(key) ?? { user, event, n: 0, seconds: 0 }
    this.#waiting.set(key, { ...now, n: now.n + n, seconds: now.seconds + seconds })
  }

  /** 畫面回報的點擊與停留時間；不認得的略過。 */
  report(user: string, items: UsageItem[]) {
    for (const item of items) if (REPORTABLE.has(item.event)) this.#add(user, item)
  }

  /** 請求結束後，記下完成或沒有成功。 */
  finished(user: string, method: string, route: string | undefined, body: unknown, status: number) {
    const done = DONE[`${method} ${route}`]
    const event = typeof done === 'function' ? done(body ?? {}) : done
    if (event) this.#add(user, { event: `${status < 400 ? 'done' : 'fail'}.${event}`, n: 1, seconds: 0 })
  }

  async flush() {
    if (!this.#waiting.size) return
    const items = [...this.#waiting.values()]
    this.#waiting = new Map()
    await this.#db.query(
      `insert into tabloom.usage as now (day, who, event, n, seconds)
       select current_date, w.who, i.event, sum(i.n), sum(i.seconds)
         from unnest($1::bigint[], $2::text[], $3::bigint[], $4::bigint[]) i (user_id, event, n, seconds)
         join tabloom.users u on u.id = i.user_id
         cross join lateral (select case
           when u.created_at > now() - interval '1 day' then 'new'
           when exists (select from tabloom.members m where m.user_id = u.id)
            and not exists (select from tabloom.members m left join tabloom.shares s on s.id = m.share_id where m.user_id = u.id and coalesce(s.access, m.access) is distinct from 'view') then 'reader'
           else 'keeper' end as who) w
        group by w.who, i.event
       on conflict (day, who, event) do update set n = now.n + excluded.n, seconds = now.seconds + excluded.seconds`,
      [items.map((i) => i.user), items.map((i) => i.event), items.map((i) => i.n), items.map((i) => i.seconds)])
  }

  async purge() {
    await this.#db.query('delete from tabloom.usage where day < current_date - $1::int', [DAYS])
  }

  async read(): Promise<UsageReport> {
    await this.flush()
    const { rows } = await this.#db.query<UsageRow>(
      `select event, who, sum(n)::int as n, sum(seconds)::int as seconds,
              coalesce(sum(n) filter (where day > current_date - 7), 0)::int as week,
              coalesce(sum(n) filter (where day <= current_date - 7 and day > current_date - 14), 0)::int as before
         from tabloom.usage where day > current_date - 30 group by event, who order by event, who`)
    const { rows: feedback } = await this.#db.query<Feedback>(
      `select f.id::text, f.text, f.screen, u.email, f.at from tabloom.feedback f left join tabloom.users u on u.id = f.user_id
        where f.done_at is null order by f.id desc limit 200`)
    return { rows, feedback }
  }

  /** user 是 null 表示沒有附上 email。 */
  async say(text: string, screen: string, user: string | null) {
    await this.#db.query('insert into tabloom.feedback (text, screen, user_id) values ($1, $2, $3)', [text, screen, user])
  }
  async settle(id: string) {
    await this.#db.query('update tabloom.feedback set done_at = now() where id = $1', [id])
  }
}
