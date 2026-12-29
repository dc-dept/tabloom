import type { TeamsNotice, TeamsPreview, Table, View } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { listRows, type Viewer } from './rows.ts'
import { Secrets } from './secrets.ts'

// 把提醒送到 Teams 的頻道。只有管理者能設定：頻道裡的人不一定有權限看這張表。

/** Teams 的「工作流程」給的網址只會在這些網域；限制網域，才不會被拿來連到內部的其他服務。 */
const HOSTS = ['.powerplatform.com', '.logic.azure.com']
const LIMIT = 20

export type Post = (url: string, body: string) => Promise<{ status: number }>
const post: Post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(15_000) })

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

interface Saved { view: string; database: string; owner: string; url: Buffer; hour: number; zone: string }
interface Target { db: Db; cat: Catalog; email: string }

/** 那個時區現在的日期與時刻。 */
export function localTime(now: Date, timeZone: string) {
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(now).split(' ')
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return { today: day!, hour: Number(time!.slice(0, 2)), workday: weekday > 0 && weekday < 6 }
}

/** 內容都用不解讀格式的文字，資料裡的符號不會變成連結或粗體。 */
const text = (t: string, more: object = {}) => ({ type: 'TextRun', text: t, ...more })
const line = (...inlines: { text: string }[]) => ({ type: 'RichTextBlock', inlines })

export class Teams {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #url: string
  readonly #post: Post
  readonly #open: (database: string, user: string) => Promise<Target>

  constructor(db: Db, secret: string, url: string, open: (database: string, user: string) => Promise<Target>, send: Post = post) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom teams webhooks')
    this.#url = url.replace(/\/+$/, '')
    this.#open = open
    this.#post = send
  }

  async read(view: string): Promise<TeamsNotice | null> {
    const { rows: [r] } = await this.#db.query<TeamsNotice>('select hour, at, count, error from tabloom.teams where view_id = $1', [view])
    return r ?? null
  }

  async #message({ db, cat, email }: Target, database: string, id: string, zone: string, now: Date) {
    const table = cat.tables.find((t) => t.views.some((v) => v.id === id))
    const view = table?.views.find((v) => v.id === id)
    if (!table || !view?.config.remind) throw new UserError('這個提醒已經不在了。', 404)
    const { today } = localTime(now, zone)
    const viewer: Viewer = { email, clock: { today, timeZone: zone } }
    // 頻道是大家一起看的，所以不分是誰負責。
    const filters = view.config.filters.filter((f) => f.op !== 'isMe')
    const page = await listRows(db, cat, table, { match: view.config.match, filters, sorts: view.config.sorts, search: '', offset: 0, limit: LIMIT }, viewer)
    return { count: page.total, body: card(table, view, page, `${this.#url}/#${database}/${encodeURIComponent(table.name)}`, today, zone) }
  }

  /** 送出前先看頻道裡會出現什麼。 */
  async preview(database: string, owner: string, view: string, zone: string): Promise<TeamsPreview> {
    const { body } = await this.#message(await this.#open(database, owner), database, view, zone, new Date())
    const [title, ...lines] = body.attachments[0]!.content.body.map((b) => b.inlines.map((i) => i.text).join(''))
    return { title: title!, lines }
  }

  /** 太忙或暫時連不上時再試；網址不對就不必再試。 */
  async #deliver(url: string, body: string, pauses: number[]) {
    for (let i = 0; ; i++) {
      const status = await this.#post(url, body).then((r) => r.status, () => 0)
      if (status >= 200 && status < 300) return
      if (i >= pauses.length || (status >= 400 && status < 500 && status !== 429)) {
        throw new UserError(status === 0 ? '連不到 Teams。請確認伺服器能連到外部網路，或稍後再試。'
          : status === 429 || status >= 500 ? 'Teams 現在太忙，請稍後再試。'
          : 'Teams 沒有接受這個網址。請回到 Teams 確認工作流程還在，再重新複製一次網址。', 502)
      }
      await wait(pauses[i]!)
    }
  }

  /** 先送一則，確定收得到才存。沒有給網址時沿用原本的。 */
  async save(database: string, owner: string, view: string, given: string | undefined, hour: number, zone: string) {
    const url = given === undefined ? await this.#saved(view) : check(given)
    const now = new Date()
    const { count, body } = await this.#message(await this.#open(database, owner), database, view, zone, now)
    await this.#deliver(url, JSON.stringify(body), [])
    // 剛剛已經送過今天的，明天才開始。
    await this.#db.query(
      `insert into tabloom.teams (view_id, url, hour, zone, sent_on, at, count) values ($1, $2, $3, $4, $5, now(), $6)
       on conflict (view_id) do update set url = excluded.url, hour = excluded.hour, zone = excluded.zone, sent_on = excluded.sent_on, at = excluded.at, count = excluded.count, error = null`,
      [view, this.#secrets.encrypt(url, view), hour, zone, localTime(now, zone).today, count])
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
    const { rows } = await this.#db.query<Saved & { sent_on: string }>(
      `select t.view_id::text as view, v.database_id::text as database, d.owner_id::text as owner, t.url, t.hour, t.zone, t.sent_on::text
         from tabloom.teams t join tabloom.views v on v.id = t.view_id join tabloom.databases d on d.id = v.database_id where d.state <> 'archived'`)
    for (const r of rows) {
      const { today, hour, workday } = localTime(now, r.zone)
      if (!workday || hour < r.hour || r.sent_on >= today) continue
      // 先記下已經輪到，同時有兩個 tabloom 在執行時才不會送兩次。
      const { rowCount } = await this.#db.query('update tabloom.teams set sent_on = $2 where view_id = $1 and sent_on < $2', [r.view, today])
      if (!rowCount) continue
      let count: number | null = null, error: string | null = null
      try {
        const m = await this.#message(await this.#open(r.database, r.owner), r.database, r.view, r.zone, now)
        count = m.count
        if (count) await this.#deliver(this.#decrypt(r.url, r.view), JSON.stringify(m.body), pauses)
      } catch (e) {
        error = e instanceof UserError ? e.message : '讀不到資料，沒有送出。'
        if (!(e instanceof UserError)) console.error(`提醒沒有送到 Teams：${(e as Error).message}`)
      }
      await this.#db.query('update tabloom.teams set at = now(), count = $2, error = $3 where view_id = $1', [r.view, count, error])
    }
  }
}

function check(given: string) {
  const url = URL.canParse(given.trim()) ? new URL(given.trim()) : null
  if (url?.hostname.endsWith('.webhook.office.com')) throw new UserError('這是舊的「連接器」網址，Microsoft 已經停用。請照上面的步驟，用「工作流程」取得新的網址。')
  if (url?.protocol !== 'https:' || url.username || !HOSTS.some((h) => url.hostname.endsWith(h))) throw new UserError('這不是 Teams「工作流程」給的網址。請照上面的步驟，在 Teams 複製整段網址再貼上。')
  return url.href
}

/** Teams 的訊息卡片：每一筆的名稱（可以打開）、日期與負責人，不放其他欄位。 */
function card(table: Table, view: View, page: Awaited<ReturnType<typeof listRows>>, link: string, today: string, zone: string) {
  const at = view.config.sorts[0]?.field
  const day = table.fields.find((f) => f.name === at && (f.kind === 'date' || f.kind === 'datetime'))
  const person = table.fields.find((f) => f.kind === 'person')
  const rows = page.rows.map((r) => {
    const label = table.labelField && (r.labels[table.labelField] ?? r.values[table.labelField])
    const when = day && r.values[day.name] ? String(r.values[day.name]) : null
    const date = when && (day!.kind === 'date' ? when : localTime(new Date(when), zone).today)
    const left = date && Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)
    const who = person && r.values[person.name]
    const more = [date && `${date}（${left === 0 ? '今天' : Number(left) < 0 ? `過了 ${-Number(left)} 天` : `剩 ${left} 天`}）`, who && String(who).split('@')[0]].filter(Boolean).join('，')
    const open = r.id === null ? {} : { selectAction: { type: 'Action.OpenUrl', url: `${link}?row=${encodeURIComponent(r.id)}` } }
    return line(text(String(label || '未命名'), { weight: 'Bolder', ...open }), ...(more ? [text(`　${more}`)] : []))
  })
  const rest = page.total - page.rows.length
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          line(text(page.total ? `${view.name}：${page.total} 筆` : `${view.name}：目前沒有要處理的`, { weight: 'Bolder', size: 'Medium' })),
          ...(page.total ? rows : [line(text('之後有的話，會在工作天送到這裡。'))]),
          ...(rest > 0 ? [line(text(`另外還有 ${rest} 筆。`))] : []),
        ],
        actions: [{ type: 'Action.OpenUrl', title: '打開 tabloom', url: `${link}/${view.id}` }],
      },
    }],
  }
}
