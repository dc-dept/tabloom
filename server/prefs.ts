import { READER_DAYS, tell, type ReadersPage } from '../shared/readers.ts'
import type { DiagramPlaces, LastViews, Pin, SavedQuestion, Table } from '../shared/types.ts'
import { canKeep } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import type { Owner } from './trash.ts'

/** 每個人最多記幾件「先不要」；更早的會再問一次。 */
const MAX_DECLINED = 500
/** 最近看過的留幾筆，每張表記得看過哪幾個畫面。 */
const MAX_RECENT = 12, MAX_SEEN = 50
/** 常問的問題最多存幾個；更多就不好找了。 */
const MAX_QUESTIONS = 20
/** 左側最上面最多釘選幾張表。 */
const MAX_TABLES = 20
// 後面接表格編號的，搬移資料庫時由 deploy/move.sh 換成新的編號；新增一種時那裡也要加。
const DECLINED = 'declined:', RECENT = 'recent:', VIEW = 'view:', ASKED = 'asked:', QUESTION = 'question:', TABLE = 'table:'
const DIAGRAM = 'diagram', WEEKLY = 'weekly', FOLDED = 'folded'

/** 每個人自己的習慣，換一台電腦也一樣。只存表格與資料的編號、欄位名稱，以及他自己存的問題，不存資料的內容。 */
export class Prefs {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async #save(owner: Owner, key: string, value: unknown) {
    await this.#db.query(`insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, $4)
      on conflict (database_id, user_id, key) do update set value = excluded.value, at = now()`, [owner.database, owner.user, key, JSON.stringify(value)])
  }

  /** 這張表上，他按過「先不要」的建議。 */
  async declined(oid: number, owner: Owner): Promise<Set<string>> {
    const prefix = `${DECLINED}${oid}:`
    const { rows } = await this.#db.query<{ key: string }>('select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3)', [owner.database, owner.user, prefix])
    return new Set(rows.map((r) => r.key.slice(prefix.length)))
  }

  async decline(oid: number, owner: Owner, keys: string[][]) {
    for (const key of keys) await this.#save(owner, `${DECLINED}${oid}:${JSON.stringify(key)}`, true)
    await this.#trim(owner, DECLINED, MAX_DECLINED)
  }

  /** 只留最近的幾項。 */
  async #trim(owner: Owner, prefix: string, keep: number) {
    await this.#db.query(`delete from tabloom.prefs where database_id = $1 and user_id = $2 and key in (
      select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3) order by at desc offset $4)`, [owner.database, owner.user, prefix, keep])
  }

  /** 打開過這一筆。 */
  async sawRow(oid: number, owner: Owner, row: string) {
    await this.#save(owner, `${RECENT}${oid}:${row}`, true)
    await this.#trim(owner, RECENT, MAX_RECENT)
  }

  /** 最近打開過的，新的在前面；看不到的表格不列出。 */
  async recent(target: Db, cat: Catalog, owner: Owner): Promise<Pin[]> {
    const { rows } = await this.#db.query<{ key: string }>('select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3) order by at desc', [owner.database, owner.user, RECENT])
    if (!rows.length) return []
    return (await this.#after(target, cat, RECENT, rows)).map(({ table, rest }) => ({ table, row: rest }))
  }

  /** 代號裡表格編號與後面的內容；看不到的表格略過。 */
  async #after(target: Db, cat: Catalog, prefix: string, rows: { key: string }[]) {
    const names = new Map([...await this.#oids(target, cat)].map(([name, oid]) => [oid, name]))
    return rows.flatMap(({ key }) => {
      const at = key.indexOf(':', prefix.length), table = names.get(key.slice(prefix.length, at))
      return table === undefined ? [] : [{ table, rest: key.slice(at + 1) }]
    })
  }

  /** 他存起來的問題，先存的在前面。只存問題，答案每次重新找。 */
  async questions(target: Db, cat: Catalog, owner: Owner): Promise<SavedQuestion[]> {
    const { rows } = await this.#db.query<{ key: string }>('select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3) order by at', [owner.database, owner.user, QUESTION])
    if (!rows.length) return []
    return (await this.#after(target, cat, QUESTION, rows)).map(({ table, rest }) => ({ table, text: rest }))
  }

  async keepQuestion(oid: number, owner: Owner, text: string, on: boolean) {
    const key = `${QUESTION}${oid}:${text}`
    if (!on) {
      await this.#db.query('delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, key])
      return
    }
    const { rowCount } = await this.#db.query(`insert into tabloom.prefs (database_id, user_id, key, value)
      select $1, $2, $3, 'true' where (select count(*) from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $4) and key <> $3) < ${MAX_QUESTIONS}
      on conflict (database_id, user_id, key) do update set at = tabloom.prefs.at`, [owner.database, owner.user, key, QUESTION])
    if (!rowCount) throw new UserError(`最多存 ${MAX_QUESTIONS} 個問題，請先拿掉幾個不常問的。`)
  }

  /** 在這張表停在哪個畫面；null 是全部資料。 */
  async sawView(oid: number, owner: Owner, view: string | null) {
    const { rows: [saved] } = await this.#db.query<{ value: LastViews }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, `${VIEW}${oid}`])
    const seen = saved?.value.seen ?? []
    await this.#save(owner, `${VIEW}${oid}`, { view, seen: view === null ? seen : [...seen.filter((v) => v !== view), view].slice(-MAX_SEEN) } satisfies Omit<LastViews, 'at'>)
  }

  /** 他的 AI 查過這些表；只記最近一次是什麼時候，給 readers 算人數。一小時內接著查的不必再寫。 */
  async asked(target: Db, cat: Catalog, owner: Owner, tables: Table[]) {
    const { rows } = await target.query<{ oid: string }>('select distinct r::regclass::oid::text as oid from unnest($1::text[]) r', [tables.map((t) => cat.ref(t))])
    await this.#db.query(`insert into tabloom.prefs as p (database_id, user_id, key, value) select $1, $2, k, 'true' from unnest($3::text[]) k
      on conflict (database_id, user_id, key) do update set at = now() where p.at < now() - interval '1 hour'`, [owner.database, owner.user, rows.map((r) => ASKED + r.oid)])
  }

  /** 他的 AI 最近查過哪些表，新的在前面；at 最多差一小時。 */
  async lately(user: string): Promise<{ database: string; oid: string; at: string }[]> {
    const { rows } = await this.#db.query<{ database: string; oid: string; at: string }>(`select database_id::text as database, substr(key, ${ASKED.length + 1}) as oid, to_json(at) #>> '{}' as at from tabloom.prefs where user_id = $1 and starts_with(key, $2) order by at desc limit 10`, [user, ASKED])
    return rows
  }

  /** 每張表上次停在哪個畫面。 */
  async views(target: Db, cat: Catalog, owner: Owner): Promise<Record<string, LastViews>> {
    const { rows } = await this.#db.query<{ key: string; value: Omit<LastViews, 'at'>; at: string }>(`select key, value, to_char(at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3)`, [owner.database, owner.user, VIEW])
    if (!rows.length) return {}
    const saved = new Map(rows.map((r) => [r.key.slice(VIEW.length), { ...r.value, at: r.at }]))
    return Object.fromEntries([...await this.#oids(target, cat)].flatMap(([name, oid]) => (saved.has(oid) ? [[name, saved.get(oid)!]] : [])))
  }

  /**
   * 他維護的每張表最近大概有多少同事打開過，或讓 AI 查過。從每個人上次打開與上次查的時間算，同一個人只算一次；
   * 出去的只有 tell 說的，不能加上是誰、確切人數或時間。
   * 用自己資料庫帳號的人看不看得到不歸 tabloom 管，打開過才算；還沒登入過的人不算能打開。
   */
  async readers(target: Db, cat: Catalog, owner: Owner): Promise<ReadersPage> {
    const mine = cat.tables.filter(canKeep)
    if (!mine.length) return { tables: [], teams: false }
    const oids = await this.#oids(target, cat)
    const { rows } = await this.#db.query<{ table: string; read: boolean; teams: string[] }>(
      `select t.name as "table", p.at is not null as read, array(select g.name from tabloom.group_people x join tabloom.groups g on g.id = x.group_id where x.user_id = u.id) as teams
         from unnest($3::text[], $4::text[]) t (name, oid)
         join tabloom.members m on m.database_id = $1 and m.user_id <> $2
         join tabloom.users u on u.id = m.user_id and u.active
         left join tabloom.shares s on s.id = m.share_id
         left join tabloom.limits l on l.database_id = m.database_id and l.user_id = m.user_id and l.table_name = t.name
         left join lateral (select max(at) as at from tabloom.prefs where database_id = m.database_id and user_id = m.user_id and key in ('${VIEW}' || t.oid, '${ASKED}' || t.oid) and at > now() - make_interval(days => ${READER_DAYS})) p on true
        where coalesce(l.config ->> 'hidden', s.limits -> t.name ->> 'hidden', '') <> 'true'
          and (p.at is not null or coalesce(m.access, s.access) is not null and not (u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email)))`,
      [owner.database, owner.user, mine.map((t) => t.name), mine.map((t) => oids.get(t.name)!)])
    const { rows: [some] } = await this.#db.query<{ teams: boolean }>('select exists (select from tabloom.groups) as teams')
    const tables = mine.map((t) => tell(t.name, rows.filter((r) => r.table === t.name)))
    return { tables: tables.sort((a, b) => (b.people ?? 0) - (a.people ?? 0)), teams: some!.teams }
  }

  /** 關係圖上，他自己移過的表格放在哪裡；看不到的表格不列出。 */
  async places(target: Db, cat: Catalog, owner: Owner): Promise<DiagramPlaces> {
    const { rows: [saved] } = await this.#db.query<{ value: DiagramPlaces }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, DIAGRAM])
    if (!saved) return {}
    const oids = await this.#oids(target, cat)
    return Object.fromEntries(cat.tables.flatMap((t) => { const at = saved.value[oids.get(t.name)!]; return at ? [[t.name, at]] : [] }))
  }

  async place(target: Db, cat: Catalog, owner: Owner, places: DiagramPlaces) {
    const oids = await this.#oids(target, cat)
    await this.#save(owner, DIAGRAM, Object.fromEntries(Object.entries(places).map(([name, at]) => [oids.get(cat.table(name).name)!, at])))
  }

  /** 每週整理看到哪一週，記那一週的星期一。 */
  async sawWeek(owner: Owner, monday?: string): Promise<string | null> {
    if (monday) { await this.#save(owner, WEEKLY, monday); return monday }
    const { rows: [saved] } = await this.#db.query<{ value: string }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, WEEKLY])
    return saved?.value ?? null
  }

  /** 釘選在左側最上面的表格，先釘的在前面；看不到的不列出。 */
  async tables(target: Db, cat: Catalog, owner: Owner): Promise<string[]> {
    const { rows } = await this.#db.query<{ key: string }>('select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, $3) order by at', [owner.database, owner.user, TABLE])
    if (!rows.length) return []
    const names = new Map([...await this.#oids(target, cat)].map(([name, oid]) => [oid, name]))
    return rows.flatMap((r) => names.get(r.key.slice(TABLE.length)) ?? [])
  }

  async pinTable(oid: number, owner: Owner, on: boolean) {
    const key = `${TABLE}${oid}`
    if (!on) {
      await this.#db.query('delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, key])
      return
    }
    // 已經刪除的表也佔一個位置的話，會滿得莫名其妙，所以擠掉最早的，不擋下來。
    await this.#db.query(`insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, 'true') on conflict (database_id, user_id, key) do nothing`, [owner.database, owner.user, key])
    await this.#trim(owner, TABLE, MAX_TABLES)
  }

  /** 左側收起來的分組；只列出現在看得到的，不然收回權限後還看得到名稱。 */
  async folded(owner: Owner, groups: string[]): Promise<string[]> {
    if (!groups.length) return []
    const { rows: [saved] } = await this.#db.query<{ value: string[] }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [owner.database, owner.user, FOLDED])
    return saved?.value.filter((g) => groups.includes(g)) ?? []
  }

  async fold(owner: Owner, groups: string[]) { await this.#save(owner, FOLDED, groups) }

  /** 用編號記，改名後位置還在。 */
  async #oids(target: Db, cat: Catalog) {
    const { rows } = await target.query<{ oid: string; n: number }>('select r::regclass::oid::text as oid, n::int as n from unnest($1::text[]) with ordinality u(r, n)', [cat.tables.map((t) => cat.ref(t))])
    return new Map(rows.map((r) => [cat.tables[r.n - 1]!.name, r.oid]))
  }
}
