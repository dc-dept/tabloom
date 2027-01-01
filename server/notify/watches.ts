import { withoutRefs } from '../../shared/row/pictures.ts'
import { seesAll, type Watch, type WatchList, type WatchMail, type WatchNews, type WeekTable } from '../../shared/types.ts'
import { quietKey } from '../care/care.ts'
import type { Catalog } from '../table/catalog.ts'
import { transaction, type Db } from '../db.ts'
import type { Line, Message, Sender } from './deliver.ts'
import type { Target } from './digest.ts'
import { UserError } from '../errors.ts'
import type { RowHistory } from '../row/history.ts'
import type pg from 'pg'
import { columnText } from '../../shared/table/columns.ts'
import { columnNews, reshapedBy } from '../table/columnNews.ts'
import { COLUMNS, nameOf } from '../row/history.ts'
import { columnNumbers } from '../access/limits.ts'
import { read, tableNames } from '../row/pins.ts'
import { localTime } from './teams.ts'
import { DAYS, tableOid, type Owner } from '../row/trash.ts'

// 每個人自己訂閱一張表或某一筆，別人改了就通知；負責人的表自動訂閱（care.ts 的 tellKeeper）。
//
// 修改的時候不必替每個人各記一份：訂閱只記「上次看到什麼時候」，之後的變化由修改紀錄算出來。
// 所以一次改很多筆、同一格改很多次，都自然合成一則；看得到什麼也一律用收的人現在的權限決定。

/** 每個人在一個資料庫裡最多訂閱幾項。 */
const MOST = 100
/** 很久沒來的人，只看最近這幾天。 */
const BACK = 30
/** 剛存的那一刻，紀錄可能比資料早一點點出現；先不算，才不會看過之後漏掉。 */
const SETTLE = 2
/** 第一個修改之後等這麼久才寄，接著改的才會在同一封；之後一小時最多一封。 */
const GATHER = 10
const MORNING = 8
/** 超過這麼多次修改時不逐筆整理，不然每分鐘都要重算一次。 */
const MANY = 5000
/** 信裡每一種最多列幾筆。 */
const NAMES = 5

const iso = (column: string) => `to_json(${column}) #>> '{}'`
/** 別人在這段時間動過 w 訂閱的東西；要不要告訴他，還要用他的權限看過才知道。 */
const touched = (since: string, to: string) => `h.database_id = w.database_id and h.table_oid = w.table_oid and h.user_id <> w.user_id and h.action <> 'link'
  and h.at >= ${since} and h.at < ${to} and (w.row_id is null or h.row_id = w.row_id)`
/** 別人在這段時間替整張表貼了告示，而且還貼著。 */
const signed = (since: string, to: string) => `s.database_id = w.database_id and s.table_oid = w.table_oid and w.row_id is null and s.user_id is distinct from w.user_id and s.ends > now() and s.at >= ${since} and s.at < ${to}`
const hasSign = (since: string, to: string) => `exists (select from tabloom.signs s where ${signed(since, to)})`
/** 別人在這段時間改了整張表的欄位；見 history.ts 的 saveColumns。 */
const reshaped = (since: string, to: string) => `h.database_id = w.database_id and h.table_oid = 0 and h.row_id = w.table_oid::text and h.action = '${COLUMNS}' and w.row_id is null and h.user_id <> w.user_id and h.at >= ${since} and h.at < ${to}`
const hasColumns = (since: string, to: string) => `exists (select from tabloom.history h where ${reshaped(since, to)})`
const times = (since: string, to: string) => `(select count(*)::int from (select from tabloom.history h where ${touched(since, to)} limit ${MANY + 1}) x) as n`
const LIVE = `(w.gone is null or w.gone > '-infinity')`
/** 訂了整張表，就不必再為其中一筆另外通知一次。 */
const covered = (more = '') => `(w.row_id is not null and exists (select from tabloom.watches t where t.user_id = w.user_id and t.database_id = w.database_id and t.table_oid = w.table_oid and t.row_id is null ${more}))`

const NOTHING = { added: 0, names: [], changed: 0, fields: [], edits: [], removed: 0, people: [] }
interface Pending { id: string; oid: string; row: string | null; since: string; to: string; gone: boolean; /** 別人動過幾次，最多數到 MANY 多一次。 */ n: number; /** 有新貼的告示。 */ signed: boolean; /** 有人改了欄位。 */ reshaped: boolean }
interface Mailing extends Pending { database: string; name: string; user: string; email: string; mail: WatchMail; zone: string; first: string; sent: string | null }

export class Watches {
  readonly #db: pg.Pool
  readonly #url: string
  readonly #open: (database: string, user: string) => Promise<Target>
  readonly #sender: Sender
  readonly #history: RowHistory

  constructor(db: pg.Pool, url: string, open: (database: string, user: string) => Promise<Target>, sender: Sender, history: RowHistory) {
    this.#db = db
    this.#url = url.replace(/\/+$/, '')
    this.#open = open
    this.#sender = sender
    this.#history = history
  }

  async list(target: Db, cat: Catalog, owner: Owner): Promise<WatchList> {
    const { rows } = await this.#db.query<{ id: string; oid: string; row: string | null; mail: WatchMail; gone: boolean }>(
      `select w.id::text, w.table_oid::text as oid, w.row_id as row, w.mail, w.gone is not null as gone from tabloom.watches w
        where w.database_id = $1 and w.user_id = $2 and ${LIVE} order by w.id`, [owner.database, owner.user])
    if (!rows.length) return { mail: this.#sender.mails, watches: [] }
    const names = await tableNames(target, cat)
    const mine = rows.flatMap(({ oid, ...r }) => (names.has(oid) ? { ...r, table: names.get(oid)! } : []))
    const labels = await this.#labels(target, cat, mine.flatMap((m) => (m.row !== null && !m.gone ? { table: m.table, row: m.row } : [])))
    return { mail: this.#sender.mails, watches: mine.map(({ gone, ...m }): Watch => ({ ...m, label: m.row === null || gone ? null : labels.get(JSON.stringify([m.table, m.row])) ?? null })) }
  }

  async #labels(target: Db, cat: Catalog, wanted: { table: string; row: string }[]) {
    if (!wanted.length) return new Map<string, string>()
    return new Map((await read(target, cat, wanted)).map(({ table, row }) => [JSON.stringify([table, row.id]), withoutRefs(nameOf(cat.table(table), row) ?? `第 ${row.id} 筆`)]))
  }

  /** 訂閱，或改變要不要寄信。從現在起的變化才通知。 */
  async set(target: Db, cat: Catalog, owner: Owner, { table: name, row, mail, zone }: { table: string; row: string | null; mail?: WatchMail; zone: string }) {
    const table = cat.table(name)
    if (!table.primaryKey) throw new UserError(`「${name}」沒有修改紀錄，所以不能訂閱。`)
    if (mail && mail !== 'no' && !this.#sender.mails) throw new UserError('這個 tabloom 還沒有設定郵件伺服器，請架設的人設定。', 409)
    if (row !== null && !(await read(target, cat, [{ table: name, row }])).length) throw new UserError('找不到這一筆，可能已經刪除。', 404)
    const key = [owner.database, owner.user, await tableOid(target, cat, table), row]
    await transaction(this.#db, async (tx) => {
      // 連按兩下時排隊，才不會訂閱兩次。
      await tx.query('select from tabloom.users where id = $1 for update', [owner.user])
      const { rowCount } = await tx.query(`update tabloom.watches set mail = coalesce($5, mail), zone = $6, auto = false, mailed_at = case when mail = 'no' then now() else mailed_at end
        where database_id = $1 and user_id = $2 and table_oid = $3 and row_id is not distinct from $4 and gone is null`, [...key, mail ?? null, zone])
      if (row === null) await tx.query('delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, quietKey(key[2] as number)])
      if (rowCount) return
      const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from tabloom.watches w where database_id = $1 and user_id = $2 and not auto and ${LIVE}`, [owner.database, owner.user])
      if (n!.n >= MOST) throw new UserError(`最多訂閱 ${MOST} 項，請先取消幾項。`)
      await tx.query(`insert into tabloom.watches (database_id, user_id, table_oid, row_id, mail, zone) values ($1, $2, $3, $4, $5, $6)`, [...key, mail ?? 'no', zone])
    })
  }

  async remove(owner: Owner, id: string) {
    // 先記下不用通知，再拿掉；同時有人在改時才不會又加回來。
    await this.#db.query(`insert into tabloom.prefs (database_id, user_id, key, value) select database_id, user_id, 'unwatch:' || table_oid, 'true' from tabloom.watches where id = $1 and database_id = $2 and user_id = $3 and row_id is null on conflict do nothing`, [id, owner.database, owner.user])
    const { rows: [r] } = await this.#db.query<{ oid: string; row: string | null }>('delete from tabloom.watches where id = $1 and database_id = $2 and user_id = $3 returning table_oid::text as oid, row_id as row', [id, owner.database, owner.user])
    if (!r) throw new UserError('這項訂閱已經取消了。', 404)
    // 另外訂閱的那幾筆改由自己通知；訂整張表時已經說過的不再說一次。
    if (r.row === null) await this.#db.query('update tabloom.watches set seen_at = now(), mailed_at = now() where database_id = $1 and user_id = $2 and table_oid = $3', [owner.database, owner.user, r.oid])
  }

  /** 有沒有人動過他訂閱的東西。畫面常常來問，大多數時候沒有，不必連到使用者的資料庫。 */
  async pending(owner: Owner): Promise<Pending[]> {
    const since = `greatest(w.seen_at, now() - interval '${BACK} days')`, to = `now() - interval '${SETTLE} seconds'`
    return (await this.#db.query<Pending>(`select w.id::text, w.table_oid::text as oid, w.row_id as row, ${iso(since)} as since, ${iso(to)} as "to", w.gone is not null as gone, ${times(since, to)}, ${hasSign(since, to)} as signed, ${hasColumns(since, to)} as reshaped from tabloom.watches w
      where w.database_id = $1 and w.user_id = $2 and ${LIVE} and not ${covered()} and (exists (select from tabloom.history h where ${touched(since, to)}) or ${hasSign(since, to)} or ${hasColumns(since, to)}) order by w.id`, [owner.database, owner.user])).rows
  }

  /** 看過之後別人改了什麼，用他自己的權限算；看不到的修改就像沒有發生。 */
  async news({ db, cat, email }: Target, owner: Owner, pending: Pending[]): Promise<WatchNews[]> {
    const names = await tableNames(db, cat), out: WatchNews[] = []
    for (const { id, oid, row, since, to, gone, n, signed: posted, reshaped: altered } of pending) {
      const name = names.get(oid), table = name === undefined ? undefined : cat.table(name)
      if (!table?.primaryKey) continue
      // 只看得到一部分的人照樣逐筆算，才不會從「改了很多」知道有他看不到的修改。
      const news = n > MANY && seesAll(table) ? { ...NOTHING, table: table.name, tooMany: true as const } : await this.#history.changes(db, cat, table, owner, { from: since, to, ...(row !== null && { row, gone }) }, email)
      // 告示寫給看得到這張表的每個人看，所以只看得到一部分的人也通知。
      const sign = posted && table.sign ? { text: table.sign.text, until: table.sign.until, by: table.sign.by } : undefined
      const columns = altered ? columnNews(await this.#history.columns(owner.database, oid, { from: since, to }), table, owner.user) : []
      if (news || sign || columns.length) out.push({ id, table: table.name, row, label: null, at: to, news: news ?? { ...NOTHING, table: table.name }, ...(sign && { sign }), ...(columns.length > 0 && { columns }) })
    }
    const labels = await this.#labels(db, cat, out.flatMap((n) => (n.row !== null && !n.news.removed ? { table: n.table, row: n.row } : [])))
    return out.map((n) => ({ ...n, label: n.row === null ? null : labels.get(JSON.stringify([n.table, n.row])) ?? null }))
  }

  /**
   * 調整欄位之前先看有誰訂閱、各自看得到哪些欄位：刪掉之後就查不出來了。回傳的在調整好、還沒提交時呼叫，記下怎麼變了。
   * 要在開始調整之前做，用的是每個人自己的連線，才不會和調整互相等。
   */
  async reshaping({ database, user }: Owner, /** 先確認他真的能改，才去讀每位訂閱者的結構；不能改的在這裡就會擋下。 */ allowed: () => Promise<Catalog>, name: string | undefined): Promise<((tx: pg.PoolClient, was: Catalog) => Promise<(settings: Db, now: Catalog) => Promise<void>>) | null> {
    const { rows } = await this.#db.query<{ user: string; same: string[]; oids: string[] }>(
      // 同一個群組的人權限一樣，讀一次就好。
      `select min(w.user_id)::text as user, array_agg(distinct w.user_id::text) as same, array_agg(distinct w.table_oid::text) as oids
         from tabloom.watches w join tabloom.members m on m.database_id = w.database_id and m.user_id = w.user_id
        where w.database_id = $1 and w.user_id <> $2 and w.row_id is null group by coalesce('group ' || m.share_id, w.user_id::text)`, [database, user])
    if (!rows.length) return null
    const mine = await allowed()
    // 改一張表的欄位，只會連帶動到用到它的那幾張。
    const near = new Set(mine.tables.filter((t) => t.name === name || t.fields.some((f) => [f.linkTable, f.via?.table, f.rollup?.table, f.cell?.table].includes(name))).map((t) => t.name))
    const seen = new Map<string, Map<string, string[]>>(), oids = new Set(rows.flatMap((r) => r.oids))
    const here = new Set(near.size ? [...await tableNames((await this.#open(database, user)).db, mine)].flatMap(([oid, n]) => (near.has(n) ? oid : [])) : [])
    for (const r of rows.filter((r) => r.oids.some((oid) => here.has(oid)))) {
      // 打不開的人（已經移除、停用）當作什麼都看不到，不能讓別人因此改不了欄位。
      const target = await this.#open(database, r.user).catch(() => null)
      const names = target && await tableNames(target.db, target.cat).catch(() => null)
      if (names) for (const oid of r.oids) for (const f of names.has(oid) ? target!.cat.table(names.get(oid)!).fields : []) {
        const fields = seen.get(oid) ?? new Map<string, string[]>()
        seen.set(oid, fields.set(f.name, [...fields.get(f.name) ?? [], ...r.same]))
      }
    }
    return async (tx, was) => {
      const before = await columnNumbers(tx, was, was.tables)
      return async (settings, now) => {
        const after = new Map([...await columnNumbers(tx, now, now.tables)].map(([, t]) => [String(t.oid), t.fields]))
        for (const [, { oid, fields }] of before) {
          const id = String(oid), next = after.get(id)
          const changes = next && oids.has(id) ? reshapedBy(fields, next).map((c) => ({ ...c, seen: c.was ? seen.get(id)?.get(c.was.name) ?? [] : [] })) : []
          if (changes.length) await this.#history.saveColumns(settings, { database, user }, id, changes)
        }
      }
    }
  }

  /** 只算看到的那個時候以前的；看的時候又有人改，下次還會通知。 */
  async seen(owner: Owner, items: { id: string; at: string }[]) {
    if (items.some((i) => Number.isNaN(Date.parse(i.at)))) return
    await this.#db.query(`update tabloom.watches w set seen_at = greatest(w.seen_at, least(x.at, now())) from unnest($3::bigint[], $4::timestamptz[]) as x(id, at)
      where w.id = x.id and w.database_id = $1 and w.user_id = $2`, [owner.database, owner.user, items.map((i) => i.id), items.map((i) => i.at)])
  }

  /** 刪除的過了可以復原的期限，以及已經離開這個資料庫的人，都不用再留。 */
  async purge() {
    await this.#db.query(`delete from tabloom.watches w where w.gone < now() - make_interval(days => $1)
      or not exists (select from tabloom.members m where m.database_id = w.database_id and m.user_id = w.user_id)`, [DAYS + 1])
  }

  /** 每分鐘執行一次：同一個人在同一個資料庫訂閱的，合成一封。 */
  async tick(now = new Date(), pauses = [5_000, 30_000]) {
    if (!this.#sender.mails) return
    // 在 tabloom 裡看過的就不再寄。
    const since = `greatest(w.mailed_at, w.seen_at, $1::timestamptz - interval '${BACK} days')`, to = `($1::timestamptz - interval '${SETTLE} seconds')`
    const { rows } = await this.#db.query<Mailing>(
      `select w.id::text, w.table_oid::text as oid, w.row_id as row, w.mail, w.zone, w.database_id::text as database, d.name, u.id::text as "user", u.email,
              ${iso(since)} as since, ${iso(to)} as "to", w.gone is not null as gone, ${times(since, to)}, ${hasSign(since, to)} as signed, ${hasColumns(since, to)} as reshaped, ${iso('f.first')} as first, ${iso('w.sent_at')} as sent
         from tabloom.watches w join tabloom.users u on u.id = w.user_id and u.active join tabloom.databases d on d.id = w.database_id and d.state <> 'archived'
           join tabloom.members m on m.database_id = w.database_id and m.user_id = w.user_id
           cross join lateral (select least((select min(h.at) from tabloom.history h where ${touched(since, to)}), (select min(s.at) from tabloom.signs s where ${signed(since, to)}), (select min(h.at) from tabloom.history h where ${reshaped(since, to)})) as first) f
        where w.mail <> 'no' and ${LIVE} and not ${covered(`and t.mail <> 'no'`)} and f.first is not null order by w.id`, [now])
    const people = new Map<string, Mailing[]>()
    for (const r of rows) people.set(`${r.database} ${r.user}`, [...people.get(`${r.database} ${r.user}`) ?? [], r])
    for (const list of people.values()) {
      const mornings = list.filter((r) => r.mail === 'day' && morning(new Date(r.first), r.zone) < morning(now, r.zone)), soon = list.filter((r) => r.mail === 'soon')
      if (!mornings.length && !soon.some((r) => Date.parse(r.first) <= now.getTime() - GATHER * 60_000)) continue
      await this.#send([...soon, ...mornings], now, pauses).catch((e: Error) => { if (!(e instanceof UserError)) console.error(`訂閱的通知沒有寄出：${e.message}`) })
    }
  }

  async #send(due: Mailing[], now: Date, pauses: number[]) {
    const { database, user, email, name } = due[0]!
    // 先記下已經輪到，同時有兩個 tabloom 在執行時才不會寄兩次；寄不出去時也一小時後才再試。
    const { rows } = await this.#db.query<{ id: string }>(`update tabloom.watches w set sent_at = $4 where w.id = any($3) and w.database_id = $1 and w.user_id = $2 and (w.sent_at is null or w.sent_at <= $4::timestamptz - interval '1 hour')
      and not exists (select from tabloom.watches o where o.database_id = $1 and o.user_id = $2 and o.sent_at > $4::timestamptz - interval '1 hour') returning w.id::text`, [database, user, due.map((d) => d.id), now])
    const mine = due.filter((d) => rows.some((r) => r.id === d.id))
    if (!mine.length) return
    const news = await this.news(await this.#open(database, user), { database, user }, mine)
    if (news.length) await this.#sender.email(email, letter(news, name, `${this.#url}/#${database}`), pauses)
    // 都是他看不到的修改時沒有寄，不能占掉這一小時的額度。
    await this.#db.query(`update tabloom.watches w set mailed_at = x."to", sent_at = case when $4 then w.sent_at else x.sent end from unnest($1::bigint[], $2::timestamptz[], $3::timestamptz[]) as x(id, "to", sent) where w.id = x.id`,
      [mine.map((d) => d.id), mine.map((d) => d.to), mine.map((d) => d.sent), news.length > 0])
  }
}

/** 最近一次早上 8 點是哪一天。 */
function morning(at: Date, zone: string) {
  const { today, hour } = localTime(at, zone)
  return hour < MORNING ? new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10) : today
}

/** 信會留在 tabloom 外面，所以只寫是哪幾筆、改了哪幾欄、欄位怎麼變，不寫內容；告示本來就是要給大家看的，所以寫出來。 */
function letter(all: WatchNews[], database: string, home: string): Message {
  const one = all.length === 1 ? all[0]! : null
  return {
    title: one ? `「${one.label ?? one.table}」${one.sign ? '貼了告示' : '有變動'}` : `你訂閱的 ${all.length} 項有變動`,
    lines: all.flatMap(({ table, row, label, news, sign, columns = [] }): Line[] => {
      const url = `${home}/${encodeURIComponent(table)}`, by = news.people.length ? `（${news.people.slice(0, 3).map((p) => p.split('@')[0]).join('、')}${news.people.length > 3 ? ` 等 ${news.people.length} 人` : ''}）` : ''
      if (row !== null) return [news.removed ? { text: table, url, note: '你訂閱的那一筆已經刪除' } : { text: label ?? table, url: `${url}?row=${encodeURIComponent(row)}`, note: `${news.added ? '救回來了' : news.fields.length ? `改了${news.fields.map((f) => `「${f.field}」`).join('')}` : '有變動'}${by}` }]
      const changed = news.tooMany || news.added || news.changed || news.removed
      return [...(sign ? [{ text: table, url, note: `貼了告示：${sign.text}` }] : []), ...columns.map((c) => ({ text: table, url, note: `${c.by.map((p) => p.split('@')[0]).join('、')}${columnText(c)}` })), ...(!changed ? [] : [{ text: table, url, note: news.tooMany ? '改了很多' : `${countText(news)}${by}` }]), ...named('新增', news.names.map((n) => withoutRefs(n.name ?? '未命名')), news.added), ...named('修改', changedRows(news), news.changed)]
    }),
    more: `資料庫「${database}」。內容照你的權限產生，自己改的不算。不想再收到：打開 tabloom，按左下角的帳號，選「我的訂閱」。`,
    link: { text: '打開 tabloom', url: one ? `${home}/${encodeURIComponent(one.table)}${one.row !== null && !one.news.removed ? `?row=${encodeURIComponent(one.row)}` : ''}` : home },
  }
}
const countText = ({ added, changed, removed }: WeekTable) => [added && `新增 ${added.toLocaleString()} 筆`, changed && `修改 ${changed.toLocaleString()} 筆`, removed && `刪除 ${removed.toLocaleString()} 筆`].filter(Boolean).join('、')
const named = (what: string, names: string[], total: number): Line[] => (total ? [{ note: `・${what}：${names.slice(0, NAMES).join('、')}${total > NAMES ? ` 等 ${total.toLocaleString()} 筆` : ''}` }] : [])
function changedRows({ edits }: WeekTable) {
  const rows = new Map<string, { name: string; fields: string[] }>()
  for (const e of edits) { const r = rows.get(e.row) ?? { name: withoutRefs(e.name ?? '未命名'), fields: [] }; r.fields.push(e.field); rows.set(e.row, r) }
  return [...rows.values()].map((r) => `${r.name}（${r.fields.join('、')}）`)
}
