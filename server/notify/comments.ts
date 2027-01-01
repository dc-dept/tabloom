import { createHash } from 'node:crypto'
import { formulaFields, isShared, type Table } from '../../shared/types.ts'
import type { Commenter, CommentTo, Mention, RowComment } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { EACH } from '../database/databases.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { fieldKeys } from '../row/history.ts'
import { read } from '../row/pins.ts'
import { checkOpen } from '../row/rows.ts'
import { Secrets } from '../secrets.ts'
import { DAYS, tableOid, type Owner } from '../row/trash.ts'

// 在一筆資料上留言、提到同事。
//
// 留言是自由寫的，可能抄了某一欄的內容，所以「看得到那一筆」還不夠：
// 每一則記下寫的人當時看得到哪幾欄（shown，只看得到一部分的也算），讀的人每一欄都要看得到完整的內容才讀得到。
// 看不看得到只看設定，不比對現在的內容：內容改掉、清空或欄位刪除之後，留言裡寫的還是以前的內容。
// 寫的人確認過沒有寫到那幾欄，才能另外開放給某一個人（comment_readers.cleared）。

/** 一個人與他自己的連線；看得到什麼由資料庫決定。 */
export interface Seat { db: Db; cat: Catalog; /** 用自己的資料庫帳號，那裡另外限制了看得到哪幾筆的表。 */ narrowed?: ReadonlySet<string> }
export type Open = (user: string) => Promise<Seat>

const MAX = 500
const GONE = '找不到這一筆，可能已經刪除。'
/** 提到的同事一次檢查幾位；每位都要用自己的帳號連線。 */
const AT_ONCE = 4

const short = (email: string) => email.split('@')[0]!
const list = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 編號以前給別筆用過的，不再出現在現在這一筆上。 */
const FOREVER = '-infinity'
/** 跟著那一筆走的：留言、訂閱、同事說哪裡有錯（reports.ts），和當初是從哪份檔案來的（originals.ts）。後面是刪除後不能復原時記的時間；訂閱的人仍然要知道刪除了。 */
const FOLLOWING = [['comments', FOREVER], ['watches', 'now'], ['reports', FOREVER], ['original_rows', FOREVER]] as const

/**
 * 留言、訂閱與「這筆有錯」跟著那一筆走；在 history 記下修改時一起呼叫，編號換成別筆用時才不會把舊的留言接上去。
 * taken 是剛給別筆用的編號，moved 是改了編號的，gone 是刪除的（值是最近刪除的時間，不能復原的是 null），back 是復原的。
 */
export async function followRows(db: Db, database: string, oid: number, { taken = [], moved = new Map(), gone = [], back = [] }: {
  taken?: string[]; moved?: ReadonlyMap<string, string>; gone?: { id: string; at: string | null }[]; back?: { id: string; at: string | null }[]
}) {
  const leave = [...taken, ...back.map((b) => b.id), ...[...moved.values()].filter((id) => !moved.has(id))]
  for (const [t, lost] of FOLLOWING) {
    if (leave.length) await db.query(`update tabloom.${t} set gone = $4 where database_id = $1 and table_oid = $2 and row_id = any($3) and gone is null`, [database, oid, leave, FOREVER])
    if (moved.size) {
      await db.query(`update tabloom.${t} c set row_id = m.id from unnest($3::text[], $4::text[]) as m(was, id)
        where c.database_id = $1 and c.table_oid = $2 and c.row_id = m.was and c.gone is null`, [database, oid, [...moved.keys()], [...moved.values()]])
    }
    if (gone.length) {
      await db.query(`update tabloom.${t} c set gone = coalesce(x.at, $5::timestamptz) from unnest($3::text[], $4::timestamptz[]) as x(id, at)
        where c.database_id = $1 and c.table_oid = $2 and c.row_id = x.id and c.gone is null`, [database, oid, gone.map((g) => g.id), gone.map((g) => g.at), lost])
    }
  }
  await bringBack(db, database, oid, back)
}

/** 刪除的時間完全相同，才是同一次刪除的那一筆。 */
export async function bringBack(db: Db, database: string, oid: number, back: { id: string; at: string | null }[]) {
  if (!back.length) return
  for (const [t] of FOLLOWING) await db.query(`update tabloom.${t} c set gone = null from unnest($3::text[], $4::timestamptz[]) as x(id, at)
    where c.database_id = $1 and c.table_oid = $2 and c.row_id = x.id and c.gone = x.at`, [database, oid, back.map((b) => b.id), back.map((b) => b.at)])
}

/** 自己的資料庫帳號可能有 tabloom 不知道的資料列權限；有的話當作只看得到一部分。 */
export async function narrowedIn(db: Db, cat: Catalog): Promise<Set<string>> {
  const { rows } = await db.query<{ n: number }>('select n::int as n from unnest($1::text[]) with ordinality u(r, n) where row_security_active(r::regclass)', [cat.tables.map((t) => cat.ref(t))])
  return new Set(rows.map((r) => cat.tables[r.n - 1]!.name))
}

const everyRow = (seat: Seat, table: Table) => !table.limit && !seat.narrowed?.has(table.name)

/** 這一欄不管內容是什麼，他都看得到全部。連過去、帶出來、統計與算式要連它依據的一起看。 */
function whole(seat: Seat, table: Table, name: string): boolean {
  const f = table.fields.find((x) => x.name === name)
  if (!f) return false
  const at = (t: string | undefined) => seat.cat.tables.find((x) => x.name === t)
  if (f.lookup) {
    const { link, field } = f.lookup, to = at(table.fields.find((x) => x.name === link)?.linkTable)
    return !!to && whole(seat, table, link) && whole(seat, to, field)
  }
  if (f.rollup) {
    const { total, during, only } = f.rollup, from = at(f.rollup.table)
    return !!from && everyRow(seat, from) && [total, during, only].every((x) => !x || whole(seat, from, x.field))
  }
  if (f.cell) { const detail = at(f.cell.table); return !!detail && everyRow(seat, detail) && whole(seat, detail, f.cell.value) }
  if (f.formula) return (!isShared(f.formula) || everyRow(seat, table)) && formulaFields(f.formula).every((n) => whole(seat, table, n))
  if (f.linkTable) { const to = at(f.linkTable); return !!to && everyRow(seat, to) && !to.unnamed && (to.labelField === null || whole(seat, to, to.labelField)) }
  return true
}

/** 管理者看得到的每一欄，他都看得到完整的內容。有一欄看不到（包含連到他看不到的表），從別處抄來的字就可能寫著它。 */
export function everyField(seat: Seat, all: Catalog, table: Table): boolean {
  return !table.partial && (all.tables.find((t) => t.name === table.name) ?? table).fields.every((f) => whole(seat, table, f.name))
}

/**
 * 每一欄的代號：刪除後用同一個名稱重新建立的，算是另一欄。
 * 依據別的欄位的（連過去顯示的名稱、帶出來、統計、攤開、算式），依據換了也是另一欄，因為留言寫的是以前顯示的內容。
 * 依據的有哪些要和 whole 一致。
 */
async function keysOf(all: Seat, table: Table): Promise<Map<string, string>> {
  const at = (t: string | undefined) => all.cat.tables.find((x) => x.name === t)
  const ids = new Map<string, Promise<Map<string, number>>>()
  const idsOf = (t: Table) => {
    if (!ids.has(t.name)) ids.set(t.name, fieldKeys(all.db, all.cat, t).then((keys) => new Map([...keys].map(([id, name]) => [name, id]))))
    return ids.get(t.name)!
  }
  const basis = async (t: Table | undefined, name: string): Promise<unknown> => {
    const f = t?.fields.find((x) => x.name === name)
    if (!t || !f) return null
    const own = (await idsOf(t)).get(name) ?? null
    if (f.lookup) {
      const { link, field } = f.lookup
      return ['lookup', await basis(t, link), await basis(at(t.fields.find((x) => x.name === link)?.linkTable), field)]
    }
    if (f.rollup) {
      const from = at(f.rollup.table), { total, during, only, link } = f.rollup
      const parts = []
      for (const n of [link, total?.field, during?.field, only?.field]) parts.push(n === undefined || !from ? null : (await idsOf(from)).get(n) ?? null, n === undefined || n === link ? null : await basis(from, n))
      return ['rollup', total?.op, during?.value, during?.timeZone, only?.value, parts]
    }
    if (f.cell) return ['cell', own, await basis(at(f.cell.table), f.cell.value)]
    if (f.formula) {
      const parts = []
      for (const n of formulaFields(f.formula)) parts.push(await basis(t, n))
      // 名稱換成第幾個用到的欄位，改名才不會變成另一欄。
      const used = formulaFields(f.formula)
      return ['formula', own, JSON.stringify(f.formula, (k, v) => (['first', 'field', 'by', 'each', 'over'].includes(k) ? used.indexOf(v) : v)), parts]
    }
    if (f.linkTable) { const to = at(f.linkTable); return ['link', own, to?.labelField ? await basis(to, to.labelField) : null] }
    return own
  }
  const keys = new Map<string, string>()
  for (const f of table.fields) {
    const key = await basis(table, f.name)
    keys.set(f.name, typeof key === 'number' ? String(key) : createHash('sha256').update(JSON.stringify([f.name, key].slice(key === null ? 0 : 1))).digest('base64url').slice(0, 22))
  }
  return keys
}

/** 他看得到完整內容的欄位；now 是現在還在的欄位。管理者每一欄都看得到，是 null。 */
type Sight = { keys: ReadonlySet<string>; now: ReadonlySet<string> } | null
async function sightOf(seat: Seat, all: Seat, name: string): Promise<Sight> {
  if (seat === all) return null
  const table = seat.cat.table(name), now = await keysOf(all, all.cat.table(name))
  return { keys: new Set([...now].flatMap(([n, key]) => (whole(seat, table, n) ? [key] : []))), now: new Set(now.values()) }
}

/** 他至少看得到一部分的欄位，名稱對到代號。 */
async function shownTo(seat: Seat, all: Seat, name: string) {
  const table = seat.cat.table(name), seen = new Set([...table.fields, ...table.masked ?? []].map((f) => f.name))
  return new Map([...await keysOf(all, all.cat.table(name))].filter(([n]) => seen.has(n)))
}

interface Saved { id: string; oid: string; row: string; user: string | null; by: string | null; at: string; shown: string[]; free: boolean; mine: boolean; edited: boolean; unseen: boolean; cleared: string[] | null; mentions: { email: string }[]; body: Buffer }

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
      `select c.id::text, c.table_oid::text as oid, c.row_id as row, c.user_id::text as user, u.email as by, to_json(c.at) #>> '{}' as at, c.shown, $2 = any(c.free) as free, c.user_id = $2 is true as mine, c.edited_at is not null as edited, coalesce(me.mentioned and me.seen_at is null, false) as unseen, me.cleared, c.body,
              coalesce((select json_agg(json_build_object('email', w.email) order by w.email) from tabloom.comment_readers r join tabloom.users w on w.id = r.user_id where r.comment_id = c.id and r.mentioned), '[]') as mentions
         from tabloom.comments c left join tabloom.users u on u.id = c.user_id left join tabloom.comment_readers me on me.comment_id = c.id and me.user_id = $2
        where c.database_id = $1 and c.gone is null and ${where}`, [owner.database, owner.user, ...params])
    return rows
  }

  /** 欄位已經刪除的，現在的設定看不出他以前看不看得到，只有寫的時候就沒有任何限制的人（free）讀得到。 */
  #readable = (c: Pick<Saved, 'mine' | 'shown' | 'cleared' | 'free'>, sight: Sight) =>
    c.mine || !sight || c.shown.every((k) => sight.keys.has(k) || !!c.cleared?.includes(k) || (c.free && !sight.now.has(k)))

  #text(body: Buffer, database: string) {
    try { return this.#secrets.decrypt(body, database) } catch { return null }
  }

  /** 這一筆的留言，由早到晚。看不到的不列，也不說有幾則。 */
  async list(mine: Seat, all: Seat, owner: Owner, name: string, row: string): Promise<RowComment[]> {
    const { table, id, oid } = await this.#row(mine, name, row)
    const saved = (await this.#saved(owner, 'c.table_oid = $3 and c.row_id = $4 order by c.id desc limit $5', [oid, id, MAX])).reverse()
    if (!saved.length) return []
    const sight = await sightOf(mine, all, table.name)
    return saved.filter((c) => this.#readable(c, sight)).flatMap(({ id, by, at, mine, edited, unseen, mentions, body }) => {
      const text = this.#text(body, owner.database)
      return text === null ? [] : [{ id, by, at, mine, text, mentions: mentions.map((m) => m.email), ...(edited && { edited }), ...(unseen && { unseen }) }]
    })
  }

  /** 看得到這一筆的其他同事，以及他們看不到全部內容的是哪幾欄（寫的人自己看得到的才說）。 */
  async people(mine: Seat, all: Seat, open: Open, owner: Owner, name: string, row: string, only?: string[]): Promise<Commenter[]> {
    const { table, id } = await this.#row(mine, name, row)
    const shown = [...await shownTo(mine, all, table.name)]
    const { rows: members } = await this.#db.query<{ id: string; email: string; username: string | null; share: string | null; each: boolean; plain: boolean }>(
      `select u.id::text, u.email, m.username, m.share_id::text as share, exists (select from tabloom.shares s where s.id = m.share_id and ${EACH('s')}) as each, u.id <> d.owner_id and m.access is not null and not exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id) as plain
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where m.database_id = $1 and u.id <> $2 and u.active and (u.id = d.owner_id or m.until is null or m.until > now())
          and case when m.share_id is null then m.username is not null
                   else exists (select from tabloom.shares s join tabloom.group_people p on p.group_id = s.group_id where s.id = m.share_id and p.user_id = m.user_id)
                    and not exists (select from tabloom.blocked b where b.database_id = m.database_id and b.user_id = m.user_id) end
          and ($3::text[] is null or u.id::text = any($3)) order by u.email`, [owner.database, owner.user, only ?? null])
    // 沒有任何限制的同事都看得到一樣的內容，問一次就好，不必每位都連線。
    const { rows: roles } = await all.db.query<{ name: string }>(`select rolname as name from pg_roles where rolname = any($1) and has_table_privilege(oid, $2::regclass, 'select')`,
      [members.filter((m) => m.plain).map((m) => m.username), all.cat.ref(all.cat.table(table.name))])
    const plain = new Set(roles.map((r) => r.name)), found = new Map<string, string[]>()
    // 透過同一個群組使用的人共用一個帳號，看到的都一樣，問其中一位就好；每個人只看自己的時要一個一個問。
    const team = (m: { id: string; share: string | null; each: boolean }) => (m.share === null || m.each ? m.id : `group:${m.share}`), asked = new Set<string>()
    const left = members.filter((m) => {
      if (m.plain && plain.has(m.username!)) found.set(m.id, [])
      if (m.plain || asked.has(team(m))) return false
      return asked.add(team(m))
    })
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let m = left.shift(); m; m = left.shift()) {
        // 帳號連不上的人現在也看不到，不列出來就好。
        const sight = await open(m.id).then(async (seat) => ((await read(seat.db, seat.cat, [{ table: table.name, row: id }])).length ? sightOf(seat, all, table.name) : null)).catch(() => null)
        if (sight) found.set(team(m), shown.flatMap(([n, key]) => (!sight || sight.keys.has(key) ? [] : [n])))
      }
    }))
    return members.flatMap((m) => { const missing = found.get(team(m)); return missing ? [{ id: m.id, email: m.email, missing }] : [] })
  }

  /** 誰會看到這一則；提到看不到這一筆、或看不到某幾欄卻沒有確認過的人時擋下來。 */
  async #readers(mine: Seat, all: Seat, open: Open, owner: Owner, table: Table, id: string, to: CommentTo[]) {
    if (new Set(to.map((t) => t.user)).size !== to.length) throw new UserError('同一位同事提到了兩次。')
    const people = new Map((to.length ? await this.people(mine, all, open, owner, table.name, id, to.map((t) => t.user)) : []).map((p) => [p.id, p]))
    const shown = await shownTo(mine, all, table.name)
    const readers = to.map(({ user, mention, fields }) => {
      const p = people.get(user)
      if (!p) throw new UserError('提到的同事看不到這一筆，所以沒有送出。請重新整理再挑一次。', 409)
      const unsaid = p.missing.filter((f) => !fields.includes(f))
      if (unsaid.length) throw new UserError(`${short(p.email)} 看不到${list(unsaid)}的全部內容，所以沒有送出。確認留言沒有寫到這幾欄，再勾選讓他看到。`, 409)
      return { user, mention, email: p.email, cleared: p.missing.flatMap((f) => shown.get(f) ?? []) }
    })
    return { shown: [...shown.values()], readers, saved: JSON.stringify(readers.map((r) => ({ user_id: r.user, mentioned: r.mention, cleared: r.cleared }))), mentions: readers.filter((r) => r.mention).map((r) => r.email).toSorted() }
  }

  async add(mine: Seat, all: Seat, open: Open, owner: Owner, name: string, row: string, text: string, to: CommentTo[]): Promise<RowComment> {
    if (!text) throw new UserError('請先寫下內容。')
    const { table, id, oid } = await this.#row(mine, name, row)
    const { shown, saved: readers, mentions } = await this.#readers(mine, all, open, owner, table, id, to)
    const { rows: [saved] } = await this.#db.query<{ id: string; at: string; by: string }>(
      `with c as (insert into tabloom.comments (database_id, table_oid, row_id, user_id, shown, body, free) values ($1, $2, $3, $4, $5, $6, $8) returning id, at, user_id),
            r as (insert into tabloom.comment_readers (comment_id, user_id, mentioned, cleared) select c.id, x.user_id, x.mentioned, array(select jsonb_array_elements_text(x.cleared)) from c, jsonb_to_recordset($7::jsonb) as x(user_id bigint, mentioned boolean, cleared jsonb))
       select c.id::text, to_json(c.at) #>> '{}' as at, u.email as by from c join tabloom.users u on u.id = c.user_id`,
      [owner.database, oid, id, owner.user, shown, this.#secrets.encrypt(text, owner.database), readers, await this.#free(all, owner)])
    return { ...saved!, text, mine: true, mentions }
  }

  /** 只有寫的人能改。確認過沒有寫到哪幾欄是針對原本那段話，所以改了要重新確認；已經看過的不再提醒一次。 */
  async edit(mine: Seat, all: Seat, open: Open, owner: Owner, id: string, text: string, to: CommentTo[]): Promise<RowComment> {
    if (!text) throw new UserError('請先寫下內容。')
    const gone = new UserError('這則留言已經不在了，或不是你寫的。', 404)
    if (!/^\d{1,18}$/.test(id)) throw gone
    const [was] = await this.#saved(owner, 'c.id = $3 and c.user_id = $2', [id])
    if (!was) throw gone
    let at: Table | undefined
    for (const t of mine.cat.tables) if (String(await tableOid(mine.db, mine.cat, t)) === was.oid) { at = t; break }
    if (!at) throw gone
    checkOpen(at)
    const { table } = await this.#row(mine, at.name, was.row)
    const { shown, saved, mentions } = await this.#readers(mine, all, open, owner, table, was.row, to)
    const { rowCount } = await this.#db.query(
      `with c as (update tabloom.comments set body = $3, shown = $4, free = $5, edited_at = now() where id = $1 and user_id = $2 and gone is null returning id),
            x as (select c.id, r.user_id, r.mentioned, array(select jsonb_array_elements_text(r.cleared)) as cleared from c, jsonb_to_recordset($6::jsonb) as r(user_id bigint, mentioned boolean, cleared jsonb)),
            d as (delete from tabloom.comment_readers r using c where r.comment_id = c.id and r.user_id not in (select user_id from x)),
            n as (insert into tabloom.comment_readers (comment_id, user_id, mentioned, cleared) select id, user_id, mentioned, cleared from x
                  on conflict (comment_id, user_id) do update set mentioned = excluded.mentioned, cleared = excluded.cleared)
       select from c`, [id, owner.user, this.#secrets.encrypt(text, owner.database), shown, await this.#free(all, owner), saved])
    if (!rowCount) throw gone
    return { id, by: was.by, at: was.at, text, mine: true, mentions, edited: true }
  }

  /** 現在沒有任何限制、每一張表都看得到的同事。 */
  async #free(all: Seat, owner: Owner) {
    const { rows: members } = await this.#db.query<{ id: string; username: string }>(`select m.user_id::text as id, m.username from tabloom.members m where m.database_id = $1 and m.access is not null and m.username is not null
      and not exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id)`, [owner.database])
    const { rows: roles } = await all.db.query<{ name: string }>(`select rolname as name from pg_roles where rolname = any($1) and not exists (select from unnest($2::text[]) t where not has_table_privilege(pg_roles.oid, t::regclass, 'select'))`,
      [members.map((m) => m.username), all.cat.tables.map((t) => all.cat.ref(t))])
    const names = new Set(roles.map((r) => r.name))
    // 管理者之後把資料庫交給別人，也還讀得到。
    const { rows: [d] } = await this.#db.query<{ owner: string }>('select owner_id::text as owner from tabloom.databases where id = $1', [owner.database])
    return [d!.owner, ...members.flatMap((m) => (names.has(m.username) ? [m.id] : []))]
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
    const manager = shown.size ? await all() : null
    const sights = new Map<string, Sight>()
    for (const { table } of shown.size ? here : []) if (!sights.has(table)) sights.set(table, await sightOf(mine, manager!, table))
    return here.flatMap((c) => {
      const row = shown.get(JSON.stringify([c.table, c.row])), label = mine.cat.table(c.table).labelField
      if (!row || !this.#readable(c, sights.get(c.table)!)) return []
      return [{ id: c.id, table: c.table, row: c.row, label: label && row.values[label] ? String(row.values[label]) : `第 ${c.row} 筆`, by: c.by, at: c.at }]
    })
  }

  /** 看過這幾則了；只動得到提到自己的。 */
  async seen(owner: Owner, ids: string[]) {
    await this.#db.query(`update tabloom.comment_readers r set seen_at = now() from tabloom.comments c
      where c.id = r.comment_id and c.database_id = $1 and r.user_id = $2 and c.id::text = any($3) and r.seen_at is null`, [owner.database, owner.user, ids])
  }
}
