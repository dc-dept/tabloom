import type { Commenter, CommentTo, Mention, RowComment } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { read } from './pins.ts'
import { getRows } from './rows.ts'
import { Secrets } from './secrets.ts'
import { DAYS, tableOid, type Owner } from './trash.ts'

// 在一筆資料上留言、提到同事。
//
// 留言是自由寫的，可能抄了某一欄的內容，所以「看得到那一筆」還不夠：
// 每一則記下寫的人當時看不到哪幾欄（covered），讀的人看不到的欄位要全部在裡面才讀得到。
// 也就是說，讀的人至少要看得到寫的人看得到的。寫的人確認過沒有寫到那幾欄，才能另外開放給某一個人（comment_readers.covered）。

/** 一個人與他自己的連線；看得到什麼由資料庫決定。 */
export interface Seat { db: Db; cat: Catalog }
export type Open = (user: string) => Promise<Seat>

const MAX = 500
const GONE = '找不到這一筆，可能已經刪除。'
/** 提到的同事一次檢查幾位；每位都要用自己的帳號連線。 */
const AT_ONCE = 4

const short = (email: string) => email.split('@')[0]!
const list = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 編號以前給別筆用過的，不再出現在現在這一筆上。 */
const FOREVER = '-infinity'

/**
 * 留言跟著那一筆走；在 history 記下修改時一起呼叫，編號換成別筆用時才不會把舊的留言接上去。
 * taken 是剛給別筆用的編號，moved 是改了編號的，gone 是刪除的（值是最近刪除的時間，不能復原的是 null），back 是復原的。
 */
export async function followRows(db: Db, database: string, oid: number, { taken = [], moved = new Map(), gone = [], back = [] }: {
  taken?: string[]; moved?: ReadonlyMap<string, string>; gone?: { id: string; at: string | null }[]; back?: { id: string; at: string | null }[]
}) {
  const leave = [...taken, ...back.map((b) => b.id), ...[...moved.values()].filter((id) => !moved.has(id))]
  if (leave.length) await db.query(`update tabloom.comments set gone = $4 where database_id = $1 and table_oid = $2 and row_id = any($3) and gone is null`, [database, oid, leave, FOREVER])
  if (moved.size) {
    await db.query(`update tabloom.comments c set row_id = m.id from unnest($3::text[], $4::text[]) as m(was, id)
      where c.database_id = $1 and c.table_oid = $2 and c.row_id = m.was and c.gone is null`, [database, oid, [...moved.keys()], [...moved.values()]])
  }
  if (gone.length) {
    await db.query(`update tabloom.comments c set gone = coalesce(x.at, $5::timestamptz) from unnest($3::text[], $4::timestamptz[]) as x(id, at)
      where c.database_id = $1 and c.table_oid = $2 and c.row_id = x.id and c.gone is null`, [database, oid, gone.map((g) => g.id), gone.map((g) => g.at), FOREVER])
  }
  await bringBack(db, database, oid, back)
}

/** 刪除的時間完全相同，才是同一次刪除的那一筆。 */
export async function bringBack(db: Db, database: string, oid: number, back: { id: string; at: string | null }[]) {
  if (!back.length) return
  await db.query(`update tabloom.comments c set gone = null from unnest($3::text[], $4::timestamptz[]) as x(id, at)
    where c.database_id = $1 and c.table_oid = $2 and c.row_id = x.id and c.gone = x.at`, [database, oid, back.map((b) => b.id), back.map((b) => b.at)])
}

/** 欄位改名時一起換，否則原本看得到的人會突然看不到。 */
export async function renameCovered(db: Db, database: string, oid: number, from: string, to: string) {
  await db.query('update tabloom.comments set covered = array_replace(covered, $3, $4) where database_id = $1 and table_oid = $2 and $3 = any(covered)', [database, oid, from, to])
  await db.query(`update tabloom.comment_readers r set covered = array_replace(r.covered, $3, $4) from tabloom.comments c
    where c.id = r.comment_id and c.database_id = $1 and c.table_oid = $2 and $3 = any(r.covered)`, [database, oid, from, to])
}

/**
 * 這幾筆裡，他和管理者看到的不一樣的是哪幾欄：藏起來的、遮住的、連到他看不到的資料的，以及因此算出來不同的統計。
 * 他讀不到的那一筆不在結果裡。
 */
async function coveredIn(mine: Seat, all: Seat, name: string, ids: string[]): Promise<Map<string, string[]>> {
  const table = mine.cat.tables.find((t) => t.name === name), whole = all.cat.tables.find((t) => t.name === name)
  if (!table?.primaryKey) return new Map()
  const [seen, full] = [await getRows(mine.db, mine.cat, table, ids), mine === all || !whole?.primaryKey ? [] : await getRows(all.db, all.cat, whole, ids)]
  if (mine === all) return new Map(seen.map((r) => [r.id!, []]))
  const known = new Set(table.fields.map((f) => f.name)), rows = new Map(full.map((r) => [r.id, r]))
  return new Map(seen.flatMap((r) => {
    const f = rows.get(r.id)
    // 管理者自己也讀不到那一筆時，分不出少了什麼，當作每一欄都看不到。
    if (!f) return [[r.id!, [...known]] as const]
    return [[r.id!, whole!.fields.filter(({ name: n }) => !known.has(n) || JSON.stringify([r.values[n] ?? null, r.labels[n] ?? null]) !== JSON.stringify([f.values[n] ?? null, f.labels[n] ?? null])).map((x) => x.name)] as const]
  }))
}

interface Saved { id: string; oid: string; row: string; user: string | null; by: string | null; at: string; covered: string[]; mine: boolean; unseen: boolean; allowed: string[] | null; mentions: { email: string }[]; body: Buffer }

export class Comments {
  readonly #db: Db
  readonly #secrets: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom row comments')
  }

  async #row(seat: Seat, name: string, row: string) {
    const table = seat.cat.table(name)
    const [found] = await read(seat.db, seat.cat, [{ table: table.name, row }])
    if (!found) throw new UserError(GONE, 404)
    return { table, id: found.row.id!, oid: await tableOid(seat.db, seat.cat, table) }
  }

  /** where 接在 tabloom.comments c 後面；$1 是資料庫，$2 是讀的人。 */
  async #saved(owner: Owner, where: string, params: unknown[]) {
    const { rows } = await this.#db.query<Saved>(
      `select c.id::text, c.table_oid::text as oid, c.row_id as row, c.user_id::text as user, u.email as by, to_json(c.at) #>> '{}' as at, c.covered, c.user_id = $2 is true as mine, coalesce(me.mentioned and me.seen_at is null, false) as unseen, me.covered as allowed, c.body,
              coalesce((select json_agg(json_build_object('email', w.email) order by w.email) from tabloom.comment_readers r join tabloom.users w on w.id = r.user_id where r.comment_id = c.id and r.mentioned), '[]') as mentions
         from tabloom.comments c left join tabloom.users u on u.id = c.user_id left join tabloom.comment_readers me on me.comment_id = c.id and me.user_id = $2
        where c.database_id = $1 and c.gone is null and ${where}`, [owner.database, owner.user, ...params])
    return rows
  }

  #readable = (c: Pick<Saved, 'mine' | 'covered' | 'allowed'>, covered: string[]) =>
    c.mine || covered.every((f) => c.covered.includes(f) || !!c.allowed?.includes(f))

  #text(body: Buffer, database: string) {
    try { return this.#secrets.decrypt(body, database) } catch { return null }
  }

  /** 這一筆的留言，由早到晚。看不到的不列，也不說有幾則。 */
  async list(mine: Seat, all: Seat, owner: Owner, name: string, row: string): Promise<RowComment[]> {
    const { table, id, oid } = await this.#row(mine, name, row)
    const saved = (await this.#saved(owner, 'c.table_oid = $3 and c.row_id = $4 order by c.id desc limit $5', [oid, id, MAX])).reverse()
    if (!saved.length) return []
    const covered = (await coveredIn(mine, all, table.name, [id])).get(id)
    if (!covered) throw new UserError(GONE, 404)
    return saved.filter((c) => this.#readable(c, covered)).flatMap(({ id, by, at, mine, unseen, mentions, body }) => {
      const text = this.#text(body, owner.database)
      return text === null ? [] : [{ id, by, at, mine, text, mentions: mentions.map((m) => m.email), ...(unseen && { unseen }) }]
    })
  }

  /** 看得到這一筆的其他同事，以及他們少看到哪幾欄（寫的人自己看得到的才說）。 */
  async people(mine: Seat, all: Seat, open: Open, owner: Owner, name: string, row: string, only?: string[]): Promise<Commenter[]> {
    const { table, id } = await this.#row(mine, name, row)
    const own = (await coveredIn(mine, all, table.name, [id])).get(id) ?? []
    const { rows: members } = await this.#db.query<{ id: string; email: string; username: string; plain: boolean }>(
      `select u.id::text, u.email, m.username, u.id <> d.owner_id and m.access is not null and not exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id) as plain
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where m.database_id = $1 and u.id <> $2 and u.active and m.username is not null and ($3::text[] is null or u.id::text = any($3)) order by u.email`, [owner.database, owner.user, only ?? null])
    // 沒有任何限制的同事都看得到一樣的內容，問一次就好，不必每位都連線。
    const { rows: roles } = await all.db.query<{ name: string }>(`select rolname as name from pg_roles where rolname = any($1) and has_table_privilege(oid, $2::regclass, 'select')`,
      [members.filter((m) => m.plain).map((m) => m.username), all.cat.ref(all.cat.table(table.name))])
    const plain = new Set(roles.map((r) => r.name)), found = new Map<string, string[]>()
    const left = members.filter((m) => { if (m.plain && plain.has(m.username)) found.set(m.id, []); return !m.plain })
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let m = left.shift(); m; m = left.shift()) {
        // 帳號連不上的人現在也看不到，不列出來就好。
        const covered = await open(m.id).then((seat) => coveredIn(seat, all, table.name, [id])).catch(() => null)
        const missing = covered?.get(id)
        if (missing) found.set(m.id, missing.filter((f) => !own.includes(f)))
      }
    }))
    return members.flatMap((m) => { const missing = found.get(m.id); return missing ? [{ id: m.id, email: m.email, missing }] : [] })
  }

  async add(mine: Seat, all: Seat, open: Open, owner: Owner, name: string, row: string, text: string, to: CommentTo[]): Promise<RowComment> {
    if (!text) throw new UserError('請先寫下內容。')
    const { table, id, oid } = await this.#row(mine, name, row)
    if (new Set(to.map((t) => t.user)).size !== to.length) throw new UserError('同一位同事提到了兩次。')
    const people = new Map((to.length ? await this.people(mine, all, open, owner, name, id, to.map((t) => t.user)) : []).map((p) => [p.id, p]))
    const readers = to.map(({ user, mention, fields }) => {
      const p = people.get(user)
      if (!p) throw new UserError('提到的同事看不到這一筆，所以沒有送出。請重新整理再挑一次。', 409)
      const unsaid = p.missing.filter((f) => !fields.includes(f))
      if (unsaid.length) throw new UserError(`${short(p.email)} 看不到${list(unsaid)}，所以沒有送出。確認留言沒有寫到這幾欄，再勾選讓他看到。`, 409)
      return { user, mention, email: p.email, covered: p.missing }
    })
    const covered = await this.#mineCovered(mine, all, table.name, id)
    const { rows: [saved] } = await this.#db.query<{ id: string; at: string; by: string }>(
      `with c as (insert into tabloom.comments (database_id, table_oid, row_id, user_id, covered, body) values ($1, $2, $3, $4, $5, $6) returning id, at, user_id),
            r as (insert into tabloom.comment_readers (comment_id, user_id, mentioned, covered) select c.id, x.user_id, x.mentioned, array(select jsonb_array_elements_text(x.covered)) from c, jsonb_to_recordset($7::jsonb) as x(user_id bigint, mentioned boolean, covered jsonb))
       select c.id::text, to_json(c.at) #>> '{}' as at, u.email as by from c join tabloom.users u on u.id = c.user_id`,
      [owner.database, oid, id, owner.user, covered, this.#secrets.encrypt(text, owner.database), JSON.stringify(readers.map((r) => ({ user_id: r.user, mentioned: r.mention, covered: r.covered })))])
    return { ...saved!, text, mine: true, mentions: readers.filter((r) => r.mention).map((r) => r.email).toSorted() }
  }

  /** 寫的人看不到的欄位，記多了會讓別人多看到；兩次讀取之間剛好有人在改時，再看一次，兩次都不一樣的才算。 */
  async #mineCovered(mine: Seat, all: Seat, name: string, id: string) {
    const once = async () => { const c = (await coveredIn(mine, all, name, [id])).get(id); if (!c) throw new UserError(GONE, 404); return c }
    const first = await once()
    if (!first.length) return first
    const again = new Set(await once())
    return first.filter((f) => again.has(f))
  }

  /** 只能刪自己寫的；管理者看得到的都能刪。 */
  async remove(owner: Owner, id: string) {
    const { rowCount } = await this.#db.query(`delete from tabloom.comments where database_id = $1 and id::text = $2 and (user_id = $3 or $4)`, [owner.database, id, owner.user, !!owner.every])
    if (!rowCount) throw new UserError('這則留言已經不在了，或不是你寫的。', 404)
  }

  /** 畫面常常來問，大多數時候沒有，不必連到使用者的資料庫。 */
  async anyMention(owner: Owner) {
    const { rowCount } = await this.#db.query(`select from tabloom.comment_readers r join tabloom.comments c on c.id = r.comment_id
      where c.database_id = $1 and r.user_id = $2 and r.mentioned and r.seen_at is null and c.gone is null limit 1`, [owner.database, owner.user])
    return !!rowCount
  }

  /** 刪除的資料過了可以復原的期限，留言也一起刪掉。 */
  async purge() {
    await this.#db.query('delete from tabloom.comments where gone < now() - make_interval(days => $1)', [DAYS + 1])
  }

  /** 提到我、還沒看過的。留言的內容要打開那一筆才看得到。 */
  async mentions(mine: Seat, all: () => Promise<Seat>, owner: Owner): Promise<Mention[]> {
    const saved = await this.#saved(owner, 'me.mentioned and me.seen_at is null order by c.id desc limit 100', [])
    if (!saved.length) return []
    const { rows: named } = await mine.db.query<{ oid: string; n: number }>('select r::regclass::oid::text as oid, n::int as n from unnest($1::text[]) with ordinality u(r, n)', [mine.cat.tables.map((t) => mine.cat.ref(t))])
    const names = new Map(named.map((t) => [t.oid, mine.cat.tables[t.n - 1]!.name]))
    const here = saved.flatMap((c) => (names.has(c.oid) ? [{ ...c, table: names.get(c.oid)! }] : []))
    const shown = new Map((await read(mine.db, mine.cat, here)).map((s) => [JSON.stringify([s.table, s.row.id]), s.row]))
    const whole = shown.size ? await all() : null
    const covered = new Map<string, Map<string, string[]>>()
    for (const table of new Set(here.map((c) => c.table))) {
      const ids = [...new Set(here.filter((c) => c.table === table && shown.has(JSON.stringify([table, c.row]))).map((c) => c.row))]
      if (ids.length) covered.set(table, await coveredIn(mine, whole!, table, ids))
    }
    return here.flatMap((c) => {
      const row = shown.get(JSON.stringify([c.table, c.row])), hidden = covered.get(c.table)?.get(c.row), label = mine.cat.table(c.table).labelField
      if (!row || !hidden || !this.#readable(c, hidden)) return []
      return [{ id: c.id, table: c.table, row: c.row, label: label && row.values[label] ? String(row.values[label]) : `第 ${c.row} 筆`, by: c.by, at: c.at }]
    })
  }

  /** 看過這幾則了；只動得到提到自己的。 */
  async seen(owner: Owner, ids: string[]) {
    await this.#db.query(`update tabloom.comment_readers r set seen_at = now() from tabloom.comments c
      where c.id = r.comment_id and c.database_id = $1 and r.user_id = $2 and c.id::text = any($3) and r.seen_at is null`, [owner.database, owner.user, ids])
  }
}
