import { REPORTABLE, TASKS, type UsageItem, type UsageReport, type UsageRow } from '../../shared/platform/usage.ts'
import type { Db } from '../db.ts'

const DAYS = 365
const TABLE = '/api/databases/:db/tables/:table'

/** 哪個請求代表完成了什麼；查詢與儲存排版這類背景動作不算。doing 是那個人開著的功能。 */
const DONE: Record<string, string | ((body: any, doing: Map<string, string>) => string | null)> = {
  'POST /api/databases/:db/tables': 'table',
  'POST /api/databases/:db/templates': 'template',
  'POST /api/databases/:db/again': 'again',
  'POST /api/databases/:db/import': (b) => (b.check ? null : 'import'),
  'POST /api/databases/:db/books': (b) => (b.check ? null : 'books'),
  'POST /api/databases/:db/moves': (b) => (b.check ? null : 'relocate'),
  [`POST ${TABLE}/import`]: (b) => (b.check ? null : 'import'),
  // 有 expect 的是「貼上資料」比對後的寫入，其他是直接貼在格子上。
  [`POST ${TABLE}/paste`]: (b) => (b.expect ? 'import' : 'change'),
  [`POST ${TABLE}/rows`]: 'change',
  [`POST ${TABLE}/changes`]: (b, doing) => (b.remove && doing.has('samples') ? 'samples' : 'change'),
  [`POST ${TABLE}/fields`]: 'field',
  [`POST ${TABLE}/cells`]: 'field',
  [`PUT ${TABLE}/fields/:field/lookups`]: (_, doing) => (doing.has('field') ? 'field' : null),
  [`PUT ${TABLE}/formulas`]: (b) => (b.was ? null : 'field'),
  [`PUT ${TABLE}/rollups`]: (b) => (b.was ? null : 'field'),
  [`POST ${TABLE}/projections`]: 'made',
  [`POST ${TABLE}/views`]: (b) => (b.config?.remind ? 'remind' : (b.kind ?? 'grid') === 'grid' ? null : 'view'),
  // 已經有一樣的提醒時，是改那一個。
  'PATCH /api/databases/:db/views/:id': (_, doing) => (doing.has('remind') ? 'remind' : null),
  [`POST ${TABLE}/rules`]: 'rule',
  [`PUT ${TABLE}/rules/:rule`]: 'rule',
  [`POST ${TABLE}/automations`]: 'automate',
  'PUT /api/databases/:db/automations/:id': 'automate',
  [`PUT ${TABLE}/check`]: 'check',
  [`PUT ${TABLE}/sign`]: 'sign',
  [`PUT ${TABLE}/stage`]: 'stage',
  [`POST ${TABLE}/stage/wait`]: 'stage',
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
  'POST /api/databases/:db/groups': 'invite',
  'POST /api/databases/:db/ask': 'ask',
  // 打開是為了停掉的，停掉就是做完。
  [`DELETE ${TABLE}/sign`]: 'sign',
  [`DELETE ${TABLE}/ask`]: 'ask-people',
  'DELETE /api/databases/:db/views/:id/teams': 'teams',
  'DELETE /api/databases/:db/deliveries/:what': 'delivery',
  'DELETE /api/databases/:db/watches/:id': 'watch',
  [`POST ${TABLE}/query`]: searching,
  [`POST ${TABLE}/wide`]: searching,
  [`POST ${TABLE}/across`]: searching,
  // near 是同一次搜尋再看寫法很像的。
  'POST /api/databases/:db/find': (b) => (b.text?.trim() && !b.near ? 'search' : null),
}
function searching(b: any) { return b.search?.trim() && !b.offset ? 'search' : null }

/** 邊打字邊找，停下來這麼久以後才算下一次搜尋。 */
const PAUSE = 10_000
/** 這麼久以前打開的就不用再記得。 */
const DAY = 86_400_000

const readDoing = (header: unknown) => new Map(String(header ?? '').split(',').flatMap((x) => {
  const [, task, visit] = x.match(/^([a-z-]{1,20})\.([a-z0-9]{1,20})$/) ?? []
  return task && visit && Object.hasOwn(TASKS, task) ? [[task, visit] as const] : []
}))

/** 統計功能的使用次數。使用者編號只在記憶體裡停留到下一次寫入，不會存下來。 */
export class Usage {
  readonly #db: Db
  #waiting = new Map<string, { user: string; event: string; n: number; seconds: number }>()
  /** 這一次打開已經算過做完；只有打開的編號與時間，沒有是誰。 */
  #counted = new Map<string, number>()
  /** 每個人上一次搜尋的時間。 */
  #searched = new Map<string, number>()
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

  /**
   * 請求結束後，記下完成或沒有成功；回傳做的是哪一件事。
   * 「做完」不會比「打開」多：同一次打開只算一次；沒有打開視窗就做的（例如直接留言），打開也算一次。
   */
  finished(user: string, method: string, route: string | undefined, body: unknown, status: number, header?: unknown, now = Date.now()) {
    const doing = readDoing(header), done = DONE[`${method} ${route}`]
    const event = typeof done === 'function' ? done(body ?? {}, doing) : done
    if (!event) return null
    const add = (event: string) => this.#add(user, { event, n: 1, seconds: 0 })
    const ok = status < 400
    if (event === 'search') {
      const last = this.#searched.get(user) ?? 0
      this.#searched.set(user, now)
      if (!ok || now - last >= PAUSE) add(`${ok ? 'done' : 'fail'}.search`)
    } else if (!Object.hasOwn(TASKS, event)) add(`${ok ? 'done' : 'fail'}.${event}`)
    else {
      const visit = doing.get(event)
      // 正在做別的事時順手做的，例如建立看板時多加一個欄位，不算另外一件。
      if (!visit && doing.size) return event
      const key = `${event}.${visit}`
      if (!visit) add(`open.${event}`)
      if (!ok) add(`fail.${event}`)
      else if (!visit || !this.#counted.has(key)) add(`done.${event}`)
      if (ok && visit) this.#counted.set(key, now)
    }
    return event
  }

  #forget(now = Date.now()) {
    for (const [key, at] of this.#counted) if (now - at > DAY) this.#counted.delete(key)
    for (const [user, at] of this.#searched) if (now - at > PAUSE) this.#searched.delete(user)
  }

  async flush() {
    this.#forget()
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
    return { rows }
  }
}
