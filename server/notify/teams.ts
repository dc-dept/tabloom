import type { TeamsNotice, TeamsPreview, Table, View } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { stillForAll } from '../access/everyone.ts'
import type { Db } from '../db.ts'
import { previewOf, teamsUrl, type Line, type Message, type Sender, type Shared } from './deliver.ts'
import { UserError } from '../errors.ts'
import { listRows, type Viewer } from '../row/rows.ts'
import { Secrets } from '../secrets.ts'

// 把提醒送到 Teams 的頻道。頻道裡的人不一定有權限看這張表，所以由管理者設定；
// 全公司本來就看得到的表，負責人也可以設定，那樣的每次送出前都再確認一次（access/everyone.ts）。

const LIMIT = 20
/** 頻道的內容用管理者的權限產生，他的帳號停用後就不能再用。 */
export const OWNER_GONE = '管理者的帳號已經停用，所以先不送。把資料庫換人管理後會繼續。'

interface Saved { view: string; database: string; owner: string; url: Buffer; hour: number; zone: string }
interface Target { db: Db; cat: Catalog; email: string }

/** 那個時區現在的日期與時刻。 */
export function localTime(now: Date, timeZone: string) {
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(now).split(' ')
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return { today: day!, hour: Number(time!.slice(0, 2)), workday: weekday > 0 && weekday < 6 }
}

export class Teams {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #url: string
  readonly #sender: Sender
  readonly #open: (database: string, user: string, shared?: Shared) => Promise<Target>

  constructor(db: Db, secret: string, url: string, open: (database: string, user: string, shared?: Shared) => Promise<Target>, sender: Sender) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom teams webhooks')
    this.#url = url.replace(/\/+$/, '')
    this.#open = open
    this.#sender = sender
  }

  async read(view: string): Promise<TeamsNotice | null> {
    const { rows: [r] } = await this.#db.query<TeamsNotice>('select hour, at, count, error, whole from tabloom.teams where view_id = $1', [view])
    return r ?? null
  }

  async #message(database: string, owner: string, id: string, zone: string, now: Date, /** 負責人設定的。 */ keeper = false, /** 管理者確定頻道裡都是該看的人。 */ whole = false) {
    const mine = await this.#open(database, owner), found = mine.cat.tables.find((t) => t.views.some((v) => v.id === id))
    if (found?.draft) throw new UserError(`「${found.name}」還是草稿，先不送。變成正式之後會自動恢復。`, 409)
    if (!found?.views.some((v) => v.id === id && v.config.remind)) throw new UserError('這個提醒已經不在了。', 404)
    if (keeper) await stillForAll(this.#db, database, mine.cat, [found.name])
    // 頻道是大家一起看的：分享給全公司的資料庫照全公司看得到的內容產生。管理者說過頻道裡都是該看的人，那一份才照他看得到的。
    const { db, cat, email } = await this.#open(database, owner, whole && !keeper ? 'whole' : true), table = cat.tables.find((t) => t.name === found.name), view = table?.views.find((v) => v.id === id)
    if (!table || !view) throw new UserError(`全公司看不到「${found.name}」，所以不送到頻道。`, 409)
    // 條件用到收起來的欄位時，少了條件會多算。
    if (!view.config.remind || view.loose) throw new UserError('這個提醒的條件用到全公司看不到的欄位，所以不送到頻道。', 409)
    const { today } = localTime(now, zone)
    const viewer: Viewer = { email, clock: { today, timeZone: zone } }
    // 頻道是大家一起看的，所以不分是誰負責。
    const filters = view.config.filters.filter((f) => f.op !== 'isMe')
    const page = await listRows(db, cat, table, { match: view.config.match, filters, sorts: view.config.sorts, search: '', offset: 0, limit: LIMIT }, viewer)
    return { count: page.total, message: remindMessage(table, view, page, `${this.#url}/#${database}/${encodeURIComponent(table.name)}`, today, zone) }
  }

  /** 送出前先看頻道裡會出現什麼。 */
  async preview(database: string, owner: string, view: string, zone: string, whole = false): Promise<TeamsPreview> {
    return previewOf((await this.#message(database, owner, view, zone, new Date(), false, whole)).message)
  }

  /** 先送一則，確定收得到才存。沒有給網址時沿用原本的。 */
  async save(database: string, owner: string, view: string, given: string | undefined, hour: number, zone: string, whole = false) {
    const url = given === undefined ? await this.#saved(view) : teamsUrl(given)
    const now = new Date()
    const { count, message } = await this.#message(database, owner, view, zone, now, false, whole)
    await this.#sender.teams(url, message)
    // 剛剛已經送過今天的，明天才開始。
    await this.#db.query(
      `insert into tabloom.teams (view_id, url, hour, zone, sent_on, at, count, whole) values ($1, $2, $3, $4, $5, now(), $6, $7)
       on conflict (view_id) do update set whole = excluded.whole, url = excluded.url, hour = excluded.hour, zone = excluded.zone, sent_on = excluded.sent_on, at = excluded.at, count = excluded.count, error = null`,
      [view, this.#secrets.encrypt(url, view), hour, zone, localTime(now, zone).today, count, whole])
  }

  async #saved(view: string) {
    const { rows: [r] } = await this.#db.query<{ url: Buffer }>('select url from tabloom.teams where view_id = $1', [view])
    if (!r) throw new UserError('請貼上 Teams 給的網址。')
    return this.#decrypt(r.url, view)
  }

  #decrypt(url: Buffer, view: string) {
    try { return this.#secrets.decrypt(url, view) } catch { throw new UserError('無法讀取保存的網址，請重新貼上。', 409) }
  }

  async remove(view: string) {
    await this.#db.query('delete from tabloom.teams where view_id = $1', [view])
  }

  /** 每分鐘執行一次；工作天到了設定的時間就送，沒有要處理的就不送。 */
  async tick(now = new Date(), pauses = [5_000, 30_000]) {
    const { rows } = await this.#db.query<Saved & { sent_on: string; active: boolean; keeper: boolean; whole: boolean }>(
      `select t.view_id::text as view, v.database_id::text as database, d.owner_id::text as owner, o.active, t.url, t.hour, t.zone, t.sent_on::text, t.whole, v.config #> '{keeper,teams}' is not null as keeper
         from tabloom.teams t join tabloom.views v on v.id = t.view_id join tabloom.databases d on d.id = v.database_id join tabloom.users o on o.id = d.owner_id where d.state <> 'archived'`)
    for (const r of rows) {
      const { today, hour, workday } = localTime(now, r.zone)
      if (!workday || hour < r.hour || r.sent_on >= today) continue
      // 先記下已經輪到，同時有兩個 tabloom 在執行時才不會送兩次。
      const { rowCount } = await this.#db.query('update tabloom.teams set sent_on = $2 where view_id = $1 and sent_on < $2', [r.view, today])
      if (!rowCount) continue
      let count: number | null = null, error: string | null = null
      try {
        if (!r.active) throw new UserError(OWNER_GONE)
        const m = await this.#message(r.database, r.owner, r.view, r.zone, now, r.keeper, r.whole)
        count = m.count
        if (count) await this.#sender.teams(this.#decrypt(r.url, r.view), m.message, pauses)
      } catch (e) {
        error = e instanceof UserError ? e.message : '讀不到資料，沒有送出。'
        if (!(e instanceof UserError)) console.error(`提醒沒有送到 Teams：${(e as Error).message}`)
      }
      await this.#db.query('update tabloom.teams set at = now(), count = $2, error = $3 where view_id = $1', [r.view, count, error])
    }
  }
}

/** 提醒的訊息：每一筆的名稱（可以打開）、日期與負責人，不放其他欄位。 */
function remindMessage(table: Table, view: View, page: Awaited<ReturnType<typeof listRows>>, link: string, today: string, zone: string): Message {
  const at = view.config.sorts[0]?.field
  const day = table.fields.find((f) => f.name === at && (f.kind === 'date' || f.kind === 'datetime'))
  const person = table.fields.find((f) => f.kind === 'person')
  const lines = page.rows.map((r): Line => {
    const label = table.labelField && (r.labels[table.labelField] ?? r.values[table.labelField])
    const when = day && r.values[day.name] ? String(r.values[day.name]) : null
    const date = when && (day!.kind === 'date' ? when : localTime(new Date(when), zone).today)
    const left = date && Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)
    const who = person && r.values[person.name]
    const more = [date && `${date}（${left === 0 ? '今天' : Number(left) < 0 ? `過了 ${-Number(left)} 天` : `剩 ${left} 天`}）`, who && String(who).split('@')[0]].filter(Boolean).join('，')
    return { text: String(label || (table.partial && !table.labelField ? '名稱沒有公開' : '未命名')), ...(more && { note: more }), ...(r.id !== null && { url: `${link}?row=${encodeURIComponent(r.id)}` }) }
  })
  const rest = page.total - page.rows.length
  return {
    title: page.total ? `${view.name}：${page.total} 筆` : `${view.name}：目前沒有要處理的`,
    lines: page.total ? lines : [{ note: '之後有的話，會在工作天送到這裡。' }],
    ...(rest > 0 && { more: `另外還有 ${rest} 筆。` }),
    link: { text: '打開 tabloom', url: `${link}/${view.id}` },
  }
}
