import type { Clock, Delivery, DeliveryInfo, DeliveryPlan, TeamsPreview, Tile } from '../../shared/types.ts'
import { stillForAll, tablesIn } from '../access/everyone.ts'
import type { Db } from '../db.ts'
import { previewOf, teamsUrl, type Channels, type Message, type Sender, type Shared } from './deliver.ts'
import { reportDigest, weekDigest, type Target } from './digest.ts'
import { UserError } from '../errors.ts'
import type { RowHistory } from '../row/history.ts'
import { localTime, OWNER_GONE } from './teams.ts'

// 每週或每月把報告與每週整理送出去。
// 頻道裡的人不一定有權限，所以由管理者設定，用他的權限產生；全公司本來就看得到的表，負責人也可以，送到頻道前再確認一次（access/everyone.ts）。
// email 只寄給這個資料庫的成員，每個人的內容用他本人的權限各自產生。

interface Row extends DeliveryPlan { id: string; database: string; owner: string; active: boolean; view: string | null; zone: string; sent_on: string; /** 表的負責人設定的。 */ whole: boolean; keeper: boolean; at: string | null; sent: number | null; error: string | null }
const COLUMNS = `s.id::text, s.database_id::text as database, d.owner_id::text as owner, o.active, s.view_id::text as view, s.every, s.day, s.hour, s.span, s.detail, s.channel_id::text as channel, s.people::text[] as people, s.zone, s.sent_on::text, s.whole, (select v.config #> '{keeper,delivery}' is not null from tabloom.views v where v.id = s.view_id) as keeper, s.at, s.sent, s.error`
const FROM = 'from tabloom.deliveries s join tabloom.databases d on d.id = s.database_id join tabloom.users o on o.id = d.owner_id'

const back = (day: string, n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10)

/** 最近一次輪到的是哪一天；今天還沒到時間就是上一次。 */
export function lastDue({ every, day, hour }: Pick<DeliveryPlan, 'every' | 'day' | 'hour'>, now: { today: string; hour: number }): string {
  const today = now.hour < hour ? back(now.today, 1) : now.today
  if (every === 'week') return back(today, (new Date(today).getUTCDay() - day + 7) % 7)
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1 - (d < day ? 1 : 0), day)).toISOString().slice(0, 10)
}

export class Deliveries {
  readonly #db: Db
  readonly #url: string
  readonly #open: (database: string, user: string, /** 送到頻道的，還是草稿的表不能放進去。 */ shared: Shared) => Promise<Target>
  readonly #sender: Sender
  readonly #channels: Channels
  readonly #history: RowHistory

  constructor(db: Db, url: string, open: (database: string, user: string, shared: Shared) => Promise<Target>, sender: Sender, channels: Channels, history: RowHistory) {
    this.#db = db
    this.#url = url.replace(/\/+$/, '')
    this.#open = open
    this.#sender = sender
    this.#channels = channels
    this.#history = history
  }

  /** 每週整理只有能修改資料的人看得到內容。 */
  async #people(database: string, view: string | null) {
    const { rows } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id left join tabloom.shares s on s.id = m.share_id
        where m.database_id = $1 and coalesce(s.username, m.username) is not null and u.active and ($2 or coalesce(s.access, m.access) is distinct from 'view') order by u.email`, [database, view !== null])
    return rows
  }

  async #saved(database: string, view: string | null): Promise<Row | undefined> {
    return (await this.#db.query<Row>(`select ${COLUMNS} ${FROM} where s.database_id = $1 and s.view_id is not distinct from $2`, [database, view])).rows[0]
  }

  async read(database: string, view: string | null): Promise<DeliveryInfo> {
    const [r, channels, people] = await Promise.all([this.#saved(database, view), this.#channels.list(database), this.#people(database, view)])
    const saved: Delivery | null = r ? { every: r.every, day: r.day, hour: r.hour, span: r.span, detail: r.detail, channel: r.channel, whole: r.whole, people: r.people.filter((p) => people.some((x) => x.id === p)), at: r.at, sent: r.sent, error: r.error } : null
    return { saved, channels, people, mail: this.#sender.mails }
  }

  async #message(database: string, user: string, view: string | null, plan: Pick<DeliveryPlan, 'span' | 'detail'>, clock: Clock, shared: Shared): Promise<Message | null> {
    const target = await this.#open(database, user, shared)
    const options = { clock, span: plan.span ?? undefined, detail: plan.detail, shared: !!shared, home: `${this.#url}/#${database}` }
    return view === null ? weekDigest(target, this.#history, this.#db, { database, user }, options) : reportDigest(target, view, options)
  }

  /** 現在送出的話會是什麼樣子；用管理者自己的權限。 */
  async preview(database: string, owner: string, view: string | null, plan: Pick<DeliveryPlan, 'span' | 'detail' | 'channel' | 'whole'>, zone: string): Promise<TeamsPreview | null> {
    const m = await this.#message(database, owner, view, plan, { today: localTime(new Date(), zone).today, timeZone: zone }, plan.channel !== null && (plan.whole ? 'whole' : true))
    return m && previewOf(m)
  }

  /** 存之前先確認送得到、每個人都看得到內容，不會等到那一天才發現。 */
  async save(database: string, owner: string, view: string | null, plan: DeliveryPlan, zone: string) {
    if (view === null && plan.every !== 'week') throw new UserError('每週整理只能每週送。')
    if (plan.day > (plan.every === 'week' ? 7 : 28) || plan.day < 1) throw new UserError('請重新選擇哪一天送。')
    if (plan.channel === null && !plan.people.length) throw new UserError('請選擇要送到哪個頻道，或寄給誰。')
    const now = localTime(new Date(), zone), clock = { today: now.today, timeZone: zone }
    if (plan.channel !== null) {
      await this.#channels.url(database, plan.channel)
      if (view !== null && !await this.#message(database, owner, view, plan, clock, plan.whole ? 'whole' : true)) throw new UserError('這份報告還是空的，先放進數字、圖或清單。')
    }
    if (plan.people.length) {
      const known = await this.#people(database, view)
      if (!plan.people.every((p) => known.some((k) => k.id === p))) throw new UserError('有人已經不在這個資料庫，請重新選擇要寄給誰。', 409)
      if (!this.#sender.mails) throw new UserError('這個 tabloom 還沒有設定郵件伺服器，請架設的人設定。', 409)
      // 每週整理沒有內容可能只是上週沒有人改，所以不擋。
      const blind = view === null ? [] : (await Promise.all(plan.people.map(async (p) => ((await this.#message(database, p, view, plan, clock, false).catch(() => null)) ? [] : [known.find((k) => k.id === p)!.email])))).flat()
      if (blind.length) throw new UserError(`${blind.join('、')} 看不到這份報告的內容。請先調整他們的權限，或不要寄給他們；報告只給自己看時，要先改成大家都看得到。`)
      await this.#sender.checkMail()
    }
    // 今天的時間已經過了就從下一次開始，不會一存就送出。
    await this.#db.query(
      `insert into tabloom.deliveries (database_id, view_id, every, day, hour, span, detail, channel_id, people, zone, sent_on, whole) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (database_id, view_id) do update set every = excluded.every, day = excluded.day, hour = excluded.hour, span = excluded.span, detail = excluded.detail,
         channel_id = excluded.channel_id, people = excluded.people, zone = excluded.zone, sent_on = excluded.sent_on, whole = excluded.whole, error = null`,
      [database, view, plan.every, plan.day, plan.hour, plan.span, plan.detail, plan.channel, plan.people, zone, lastDue(plan, now), plan.channel !== null && plan.whole === true])
  }

  async remove(database: string, view: string | null) {
    await this.#db.query('delete from tabloom.deliveries where database_id = $1 and view_id is not distinct from $2', [database, view])
  }

  /** 加一個頻道：先送一則，確定收得到才存。 */
  async addChannel(database: string, name: string, given: string) {
    const url = teamsUrl(given), { rows: [d] } = await this.#db.query<{ name: string }>('select name from tabloom.databases where id = $1', [database])
    await this.#sender.teams(url, { title: '這個頻道接上 tabloom 了', lines: [{ note: `之後「${d!.name}」的報告會送到這裡。` }], link: { text: '打開 tabloom', url: `${this.#url}/#${database}` } })
    return this.#channels.add(database, name, url)
  }

  renameChannel(database: string, id: string, name: string) { return this.#channels.rename(database, id, name) }

  /** 還有哪幾份送到這個頻道就不能移除，不然會悄悄停掉。 */
  async removeChannel(database: string, id: string) {
    const { rows } = await this.#db.query<{ name: string | null }>('select v.name from tabloom.deliveries s left join tabloom.views v on v.id = s.view_id where s.database_id = $1 and s.channel_id = $2', [database, id])
    if (rows.length) throw new UserError(`「${rows.map((r) => r.name ?? '每週整理').join('」「')}」還會送到這個頻道，請先改掉。`, 409)
    await this.#channels.remove(database, id)
  }

  /** 這個檢視的內容會送到頻道的是哪幾份報告：它自己是會送的報告，或放在會送的報告裡。 */
  async toChannel(database: string, view: string) {
    const { rows } = await this.#db.query<{ id: string; table: string; tiles: Tile[] | null }>(
      `select v.id::text, v.table_name as table, v.config -> 'tiles' as tiles from tabloom.deliveries s join tabloom.views v on v.id = s.view_id
        where s.database_id = $1 and s.channel_id is not null and (v.id = $2 or v.config -> 'tiles' @> jsonb_build_array(jsonb_build_object('view', $2::text)))`, [database, view])
    return rows
  }

  /** 每分鐘執行一次。停機錯過的，啟動後補送最近的一次。 */
  async tick(now = new Date(), pauses = [5_000, 30_000]) {
    const { rows } = await this.#db.query<Row>(`select ${COLUMNS} ${FROM} where d.state <> 'archived'`)
    for (const r of rows) {
      const due = lastDue(r, localTime(now, r.zone))
      if (r.sent_on >= due) continue
      // 先記下已經輪到，同時有兩個 tabloom 在執行時才不會送兩次。
      const { rowCount } = await this.#db.query('update tabloom.deliveries set sent_on = $2 where id = $1 and sent_on < $2', [r.id, due])
      if (!rowCount) continue
      // 補送的也算那一天的，「上個月」才不會差一個月。
      const clock = { today: due, timeZone: r.zone }, failed: string[] = []
      let sent = 0
      const attempt = async (who: string, send: () => Promise<boolean>) => {
        try { if (await send()) sent++ } catch (e) {
          failed.push(`${who}：${e instanceof UserError ? e.message : '讀不到資料，沒有送出。'}`)
          if (!(e instanceof UserError)) console.error(`報告沒有送出：${(e as Error).message}`)
        }
      }
      const people = (await this.#people(r.database, r.view)).filter((p) => r.people.includes(p.id))
      if (r.channel !== null) await attempt('Teams', async () => {
        if (!r.active) throw new UserError(OWNER_GONE)
        if (r.keeper) {
          const { cat } = await this.#open(r.database, r.owner, false), table = cat.tables.find((t) => t.views.some((v) => v.id === r.view))
          if (table) await stillForAll(this.#db, r.database, cat, tablesIn(table.name, table.views.find((v) => v.id === r.view)!.config.tiles))
        }
        const m = await this.#message(r.database, r.owner, r.view, r, clock, r.whole && !r.keeper ? 'whole' : true)
        if (!m && r.view !== null) throw new UserError('報告裡沒有東西可以送。')
        if (m) await this.#sender.teams(await this.#channels.url(r.database, r.channel!), m, pauses)
        return !!m
      })
      for (const p of people) await attempt(p.email, async () => {
        const m = await this.#message(r.database, p.id, r.view, r, clock, false)
        if (!m && r.view !== null) throw new UserError('看不到這份報告的內容，沒有寄。')
        if (m) await this.#sender.email(p.email, { ...m, more: 'tabloom 定時寄出，內容照你的權限產生。不想再收到，請告訴管理這個資料庫的人。' }, pauses)
        return !!m
      })
      await this.#db.query('update tabloom.deliveries set at = now(), sent = $2, error = $3 where id = $1', [r.id, sent, failed.length ? failed.join('\n') : null])
    }
  }
}
