import { createHash } from 'node:crypto'
import type pg from 'pg'
import { kindOfFile, MAX_ORIGINAL, type Basis, type Found, type Original, type Piece, type Reading, type Shelf } from '../../shared/row/originals.ts'
import { cleanName } from '../../shared/row/files.ts'
import { refHash } from '../../shared/row/pictures.ts'
import { seesAll } from '../../shared/types.ts'
import { transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { everyField, narrowedIn } from '../notify/comments.ts'
import type { Catalog } from '../table/catalog.ts'
import { embed, packed, type EmbedOptions } from './embed.ts'
import { grams, plain, rank, type Said } from './passages.ts'
import { readApart } from './reading.ts'
import { getRows } from './rows.ts'
import { objectStore, type Store, type StoreOptions } from './store.ts'
import { tableOids } from './trash.ts'

/**
 * 原檔與讀出來的文字都放在設定資料庫，不在使用者的資料庫裡加東西；檔案本身有物件儲存就放那裡。
 * original_rows 記著哪一段放進了哪一筆，跟著那一筆走（comments.ts 的 followRows），看得到那一筆的人才看得到那一段。
 */
export const ORIGINALS = `
  create table if not exists tabloom.originals (
    id bigint generated always as identity primary key,
    -- 資料庫或人刪掉之後留著空的，才知道物件儲存裡還有哪一份要清（purge）。
    database_id bigint references tabloom.databases on delete set null,
    user_id bigint references tabloom.users on delete set null,
    name text not null,
    size bigint not null,
    hash text not null,
    -- 放在物件儲存的哪裡；空的是放在 data。
    key text,
    data bytea storage external,
    -- 縮小後的圖，可以直接放進圖片欄位的代號。
    picture text,
    -- saving 還沒存完，kept 留著，clearing 要清還沒清完，cleared 清掉了。
    state text not null default 'saving',
    read text not null default 'waiting',
    said text,
    at timestamptz not null default now(),
    cleared_at timestamptz
  );
  create index if not exists originals_database on tabloom.originals (database_id, id);
  create index if not exists originals_user on tabloom.originals (user_id);
  create table if not exists tabloom.original_parts (
    original_id bigint not null references tabloom.originals on delete cascade,
    n int not null,
    title text not null,
    head text,
    body text not null,
    -- 找字時比對的寫法（passages.ts 的 plain），連檔名一起；先算好才找得快。
    plain text not null,
    -- 向量是哪個模型算的；換了模型就重算。用 real[] 存，沒有 pgvector 也能用，有的話查詢時直接轉。
    model text,
    vector real[],
    primary key (original_id, n)
  );
  create table if not exists tabloom.original_rows (
    id bigint generated always as identity primary key,
    original_id bigint not null references tabloom.originals on delete cascade,
    database_id bigint not null references tabloom.databases on delete cascade,
    table_oid bigint not null,
    row_id text not null,
    quote text,
    -- AI 的哪一次修改，改回去時一起拿掉。
    change_id bigint,
    at timestamptz not null default now(),
    gone timestamptz
  );
  create index if not exists original_rows_row on tabloom.original_rows (database_id, table_oid, row_id);
  create index if not exists original_rows_original on tabloom.original_rows (original_id);
`

/** 每人預設最多放多少。 */
export const DEFAULT_QUOTA = 500 * 1024 * 1024
const GONE = '找不到這個檔案，可能已經清掉，或你現在看不到它。'
/** 一次交出多少字。 */
const PAGE = 20_000

export interface Seat { database: string; user: string; /** AI 只開放了幾張表：自己的檔案放進別張表的，也不給。 */ narrow?: boolean; /** 用自己的資料庫帳號連，tabloom 不一定知道他少看到哪些。 */ own?: boolean }
interface Saved { id: string; name: string; size: string; hash: string; key: string | null; state: string; read: Reading; said: string | null; at: string; cleared: string | null; picture: string | null; user: string | null; by: string | null }

/** 他看得到哪些表。whole 是每一筆每一欄都看得到的，plain 是每一欄都看得到、但可能只有幾筆。 */
interface Sight { names: Map<number, string>; whole: number[]; plain: number[] }
/** 管理者是誰、看得到什麼，用來比對這個人少看到哪些（和留言同一套，comments.ts）。 */
export type Full = (database: string) => Promise<{ user: string; cat: Catalog }>
async function sightOf(db: Db, cat: Catalog, { database, user, own }: Seat, full: Full | null): Promise<Sight> {
  const oids = await tableOids(db, cat, cat.tables), narrowed = own ? await narrowedIn(db, cat) : new Set<string>()
  const all = full && await full(database), every = (t: Catalog['tables'][number]) => (!all || all.user === user ? !t.partial : everyField({ db, cat, narrowed }, all.cat, t))
  const pick = (fits: (t: Catalog['tables'][number]) => boolean) => cat.tables.filter(fits).map((t) => oids.get(t.name)!)
  return { names: new Map([...oids].map(([name, oid]) => [oid, name])), whole: pick((t) => seesAll(t) && !narrowed.has(t.name) && every(t)), plain: pick(every) }
}

/** 整份都能看：自己傳的，或放進去的每一張表他都看得到全部。一張都沒放的，只有自己看得到。 */
const ELSEWHERE = 'exists (select from tabloom.original_rows r where r.original_id = o.id and r.table_oid <> all($3))'
const WHOLE = `(o.user_id = $2 and (not $4 or not ${ELSEWHERE}) or exists (select from tabloom.original_rows r where r.original_id = o.id) and not ${ELSEWHERE})`
const COLUMNS = `o.id::text, o.name, o.size::text, o.hash, o.key, o.state, o.read, o.said, to_json(o.at) #>> '{}' as at, to_json(o.cleared_at) #>> '{}' as cleared, o.picture, o.user_id::text as "user", u.email as by`

export interface OriginalsOptions { store?: StoreOptions | null; quota?: number; embed?: EmbedOptions | null }

export class Originals {
  readonly #db: pg.Pool
  readonly #store: Store | null
  readonly #quota: number
  readonly #embed: EmbedOptions | null
  /** 正在讀的，要用的人可以等它。 */
  readonly #reading = new Map<string, Promise<void>>()
  #vector: boolean | null = null
  readonly #full: Full | null
  constructor(db: pg.Pool, { store = null, quota = DEFAULT_QUOTA, embed = null }: OriginalsOptions = {}, full: Full | null = null) {
    this.#full = full
    this.#db = db
    this.#store = store && objectStore(store)
    this.#quota = quota
    this.#embed = embed
  }

  // ---- 存與清 ----

  async add({ database, user }: Seat, name: string, data: Buffer, picture: string | null): Promise<string> {
    if (!data.length) throw new UserError('這個檔案是空的。')
    if (data.length > MAX_ORIGINAL) throw new UserError(`檔案太大，一個最多 ${MAX_ORIGINAL / 1024 / 1024} MB。`, 413)
    const hash = createHash('sha256').update(data).digest('hex'), kind = kindOfFile(name)
    const id = await transaction(this.#db, async (tx) => {
      // 同一個人的排隊，同時傳好幾個時才不會一起超過。
      await tx.query('select from tabloom.users where id = $1 for no key update', [user])
      const { rows: [same] } = await tx.query<{ id: string }>(`select id::text from tabloom.originals where database_id = $1 and user_id = $2 and hash = $3 and name = $4 and state = 'kept'`, [database, user, hash, cleanName(name)])
      if (same) return same.id
      const used = await this.#used(tx, user)
      if (used + data.length > this.#quota) throw new UserError(`放不下了：你已經用了 ${size(used)}，最多 ${size(this.#quota)}，這個檔案要 ${size(data.length)}。請先到「檔案」清掉不用的。`, 413)
      const { rows: [r] } = await tx.query<{ id: string }>(`insert into tabloom.originals (database_id, user_id, name, size, hash, picture, data, state, read) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id::text`,
        [database, user, cleanName(name), data.length, hash, picture, this.#store ? null : data, this.#store ? 'saving' : 'kept', kind === 'picture' || kind === 'other' ? 'empty' : 'waiting'])
      // 先記下要放在哪裡，放到一半斷掉時才清得到。編號可能在還原備份後重複，所以也寫上內容的雜湊值。
      if (this.#store) await tx.query('update tabloom.originals set key = $2 where id = $1', [r!.id, `${database}/${r!.id}-${hash.slice(0, 16)}`])
      return r!.id
    })
    const { rows: [now] } = await this.#db.query<{ state: string; key: string | null; read: Reading }>('select state, key, read from tabloom.originals where id = $1', [id])
    if (now?.state === 'saving') {
      try { await this.#store!.put(now.key!, data) } catch (e) {
        console.error(`原檔沒有存進去：${(e as Error).message}`)
        await this.#drop(id, now.key)
        throw new UserError('檔案沒有存成功，請稍後再試一次。資料沒有改。', 503)
      }
      await this.#db.query(`update tabloom.originals set state = 'kept' where id = $1`, [id])
    }
    if (now?.read === 'waiting') this.#start(id, data)
    return id
  }

  async #used(db: Db, user: string) {
    const { rows: [r] } = await db.query<{ used: string }>(`select coalesce(sum(size), 0)::text as used from tabloom.originals where user_id = $1 and database_id is not null and state in ('saving', 'kept')`, [user])
    return Number(r!.used)
  }

  async #drop(id: string, key: string | null) {
    if (key) await this.#store?.drop(key).catch(() => {})
    await this.#db.query('delete from tabloom.originals where id = $1', [id])
  }

  /** 只有傳的人能清。沒有放進任何表的整個拿掉；放進去過的留下檔名與當時抄的那一句。 */
  async clear(seat: Seat, id: string) {
    const { rows: [o] } = await this.#db.query<{ id: string }>(`update tabloom.originals set state = 'clearing', cleared_at = now(), data = null, picture = null where id = $1 and database_id = $2 and user_id = $3 and state = 'kept' returning id::text`, [id, seat.database, seat.user])
    if (!o) throw new UserError(GONE, 404)
    await this.#db.query('delete from tabloom.original_parts where original_id = $1', [id])
    await this.#sweep(id)
  }

  /** 物件儲存那一份刪掉才算清完；連不上就下次再試。 */
  async #sweep(only: string | null = null) {
    const { rows } = await this.#db.query<{ id: string; key: string | null; kept: boolean }>(
      `select o.id::text, o.key, o.database_id is not null and o.state = 'clearing' and exists (select from tabloom.original_rows r where r.original_id = o.id) as kept from tabloom.originals o
        where ($1::bigint is null or o.id = $1) and (o.state = 'clearing' or o.database_id is null or o.state = 'saving' and o.at < now() - interval '1 hour') limit 200`, [only])
    for (const o of rows) try {
      if (o.key) { if (!this.#store) continue; await this.#store.drop(o.key) }
      await this.#db.query(o.kept ? `update tabloom.originals set state = 'cleared', key = null where id = $1` : 'delete from tabloom.originals where id = $1', [o.id])
    } catch (e) { console.error(`原檔還沒有清掉，下次再試：${(e as Error).message}`) }
  }

  // ---- 讀 ----

  #start(id: string, data?: Buffer) {
    const now = this.#reading.get(id) ?? this.#read(id, data).catch((e: Error) => { console.error(`原檔沒有讀完：${e.message}`) }).finally(() => this.#reading.delete(id))
    this.#reading.set(id, now)
    return now
  }

  async #read(id: string, data?: Buffer) {
    const { rows: [o] } = await this.#db.query<Saved>(`select ${COLUMNS} from tabloom.originals o left join tabloom.users u on u.id = o.user_id where o.id = $1 and o.state = 'kept'`, [id])
    if (!o) return
    const bytes = data ?? await this.#bytes(o)
    let pieces: Piece[] = [], read: Reading = 'done', said: string | null = null
    try {
      const got = await readApart(bytes, o.name)
      pieces = got.pieces
      if (!pieces.length) { read = 'empty'; said = '裡面沒有讀得到的文字，可能是掃描的。請打開原檔看著填。' } else if (got.cut) said = '內容很長，只讀了前面的部分。'
    } catch (e) { read = 'failed'; said = (e as Error).message.slice(0, 200) }
    await transaction(this.#db, async (tx) => {
      // 讀的時候可能已經清掉了。
      const { rowCount } = await tx.query(`update tabloom.originals set read = $2, said = $3 where id = $1 and state = 'kept'`, [id, read, said])
      if (!rowCount) return
      await tx.query('delete from tabloom.original_parts where original_id = $1', [id])
      await tx.query('insert into tabloom.original_parts (original_id, n, title, head, body, plain) select $1, n, t, h, b, p from unnest($2::text[], $3::text[], $4::text[], $5::text[]) with ordinality x(t, h, b, p, n)',
        [id, pieces.map((p) => p.title), pieces.map((p) => p.head ?? null), pieces.map((p) => p.body), pieces.map((p) => plain([o.name, p.title, p.head, p.body].filter(Boolean).join('\n')))])
    })
    await this.#measure(id).catch((e: Error) => console.error(`原檔還沒有算好意思相近的索引，下次再試：${e.message}`))
  }

  /** 算出每一段的向量；沒有設定模型時只用字找。 */
  async #measure(only: string | null = null) {
    if (!this.#embed) return
    for (;;) {
      const { rows } = await this.#db.query<{ id: string; n: number; text: string }>(`select original_id::text as id, n, concat_ws(E'\\n', nullif(title, ''), head, body) as text from tabloom.original_parts where model is distinct from $1 and ($2::bigint is null or original_id = $2) order by original_id, n limit 32`, [this.#embed.model, only])
      if (!rows.length) return
      const made = await embed(this.#embed, rows.map((r) => r.text))
      await this.#db.query(`update tabloom.original_parts p set model = $1, vector = v::real[] from unnest($2::bigint[], $3::int[], $4::text[]) x(id, n, v) where p.original_id = x.id and p.n = x.n`, [this.#embed.model, rows.map((r) => r.id), rows.map((r) => r.n), made.map(packed)])
    }
  }

  /** 每分鐘看一次：重新啟動時讀到一半的、還沒算好的、要清還沒清完的。 */
  async tick() {
    const { rows } = await this.#db.query<{ id: string }>(`select id::text from tabloom.originals where state = 'kept' and read = 'waiting' and at < now() - interval '1 minute' order by id limit 5`)
    for (const { id } of rows) await this.#start(id)
    await this.#measure()
    await this.#sweep()
  }
  /** 關閉前等讀到一半的做完。 */
  settled = async () => { await Promise.all(this.#reading.values()) }

  async #bytes(o: Pick<Saved, 'id' | 'key' | 'hash'>) {
    const data = o.key ? await (this.#store ?? none()).get(o.key) : (await this.#db.query<{ data: Buffer | null }>('select data from tabloom.originals where id = $1', [o.id])).rows[0]?.data
    if (!data) throw new UserError(GONE, 404)
    if (createHash('sha256').update(data).digest('hex') !== o.hash) throw new Error('原檔的內容和上傳時不同')
    return data
  }

  // ---- 誰看得到 ----

  /** 看得到整份的那一個；看不到、不存在與已經清掉的，說的都一樣。 */
  async #one(seat: Seat, sight: Sight, id: string): Promise<Saved> {
    const { rows: [o] } = await this.#db.query<Saved>(`select ${COLUMNS} from tabloom.originals o left join tabloom.users u on u.id = o.user_id where o.id = $5 and o.database_id = $1 and o.state = 'kept' and ${WHOLE}`, [seat.database, seat.user, sight.whole, !!seat.narrow, id])
    if (!o) throw new UserError(GONE, 404)
    return o
  }

  async #shown(rows: Saved[], sight: Sight, user: string): Promise<Original[]> {
    const { rows: links } = await this.#db.query<{ id: string; oid: string; n: number }>('select original_id::text as id, table_oid::text as oid, count(distinct row_id)::int as n from tabloom.original_rows where original_id = any($1) and gone is null group by 1, 2 order by 1, 2', [rows.map((r) => r.id)])
    return rows.map((o) => ({
      id: o.id, name: o.name, size: Number(o.size), at: o.at, kind: kindOfFile(o.name), read: o.read, ...(o.said && { said: o.said }), mine: o.user === user, by: o.by, whole: true, ...(o.cleared && { cleared: o.cleared }),
      // 只看得到幾筆的表，不說一共放進幾筆。
      tables: links.flatMap((l) => (l.id === o.id && sight.names.has(Number(l.oid)) ? [{ name: sight.names.get(Number(l.oid))!, rows: sight.whole.includes(Number(l.oid)) ? l.n : 0 }] : [])),
    }))
  }

  /** 自己傳的；寫了哪張表時，是那張表背後、看得到整份的。 */
  async list(db: Db, cat: Catalog, seat: Seat, table: string | null = null, ids: string[] | null = null): Promise<Shelf> {
    const sight = await sightOf(db, cat, seat, this.#full), oid = table === null ? null : [...sight.names].find(([, n]) => n === table)?.[0] ?? 0
    const { rows } = await this.#db.query<Saved>(
      `select ${COLUMNS} from tabloom.originals o left join tabloom.users u on u.id = o.user_id where o.database_id = $1 and o.state <> 'saving' and ${WHOLE}
          and ($6::bigint[] is null or o.id = any($6)) and (case when $5::bigint is null then $6::bigint[] is not null or o.user_id = $2 else exists (select from tabloom.original_rows r where r.original_id = o.id and r.table_oid = $5 and r.gone is null) end) order by o.id desc limit 500`,
      [seat.database, seat.user, sight.whole, !!seat.narrow, oid, ids])
    return { files: await this.#shown(rows, sight, seat.user), used: await this.#used(this.#db, seat.user), most: this.#quota }
  }

  async open(db: Db, cat: Catalog, seat: Seat, id: string) {
    const o = await this.#one(seat, await sightOf(db, cat, seat, this.#full), id)
    return { name: o.name, size: Number(o.size), data: await this.#bytes(o) }
  }

  /** 讀好的文字，從第幾段開始；一次大約兩萬字。還在讀的等一下。 */
  async text(db: Db, cat: Catalog, seat: Seat, id: string, from = 0): Promise<{ file: Original; pieces: Piece[]; next: number | null; picture: string | null }> {
    const sight = await sightOf(db, cat, seat, this.#full)
    await this.#one(seat, sight, id)
    await Promise.race([this.#reading.get(id), new Promise((done) => { setTimeout(done, 20_000).unref() })])
    const o = await this.#one(seat, sight, id), [file] = await this.#shown([o], sight, seat.user)
    const { rows } = await this.#db.query<Piece & { n: number }>(`select n, title, head, body from (select *, sum(length(body)) over (order by n) - length(body) as before from tabloom.original_parts where original_id = $1 and n > $2) x where before < $3 order by n`, [id, from, PAGE])
    const last = rows.at(-1)?.n ?? from, { rowCount: more } = await this.#db.query('select from tabloom.original_parts where original_id = $1 and n > $2 limit 1', [id, last])
    return { file: file!, pieces: rows.map(({ title, head, body }) => ({ title, ...(head && { head }), body })), next: more ? last : null, picture: o.picture }
  }

  /** 自己傳的才能拿來放進表裡，或說是從它來的。 */
  async mine({ database, user }: Seat, id: string): Promise<{ id: string; name: string; hash: string; picture: string | null; bytes: () => Promise<Buffer> }> {
    const { rows: [o] } = await this.#db.query<Saved>(`select ${COLUMNS} from tabloom.originals o left join tabloom.users u on u.id = o.user_id where o.id = $1 and o.database_id = $2 and o.user_id = $3 and o.state = 'kept'`, [id, database, user])
    if (!o) throw new UserError('找不到這個檔案。只能用本人自己上傳、還沒清掉的。', 404)
    return { id: o.id, name: o.name, hash: o.hash, picture: refHash(o.picture) ? o.picture : null, bytes: () => this.#bytes(o) }
  }

  /** 自己傳的這幾份叫什麼，給確認 AI 的修改時看。 */
  async names({ database, user }: Seat, ids: string[]) {
    const { rows } = await this.#db.query<{ id: string; name: string; cleared: boolean }>(`select id::text, name, state <> 'kept' as cleared from tabloom.originals where database_id = $1 and user_id = $2 and id = any($3) order by originals.id`, [database, user, [...new Set(ids)]])
    return rows.map(({ cleared, ...o }) => ({ ...o, picture: kindOfFile(o.name) === 'picture', ...(cleared && { cleared: true as const }) }))
  }

  // ---- 放進哪幾筆 ----

  /** 資料寫好之後記下是從哪一份來的；同一筆同一份只留最新的那一句。 */
  async link({ database }: Seat, original: string, oid: number, rows: { id: string; quote?: string }[], change: string | null = null) {
    if (!rows.length) return
    const ids = rows.map((r) => r.id)
    await transaction(this.#db, async (tx) => {
      await tx.query('delete from tabloom.original_rows where original_id = $1 and table_oid = $2 and row_id = any($3) and gone is null', [original, oid, ids])
      await tx.query('insert into tabloom.original_rows (original_id, database_id, table_oid, row_id, quote, change_id) select $1, $2, $3, r, q, $6 from unnest($4::text[], $5::text[]) x(r, q)', [original, database, oid, ids, rows.map((r) => r.quote ?? null), change])
    })
  }
  /** AI 的那一次改回去了。rows 是只改回其中幾筆。 */
  async unlink({ database }: Seat, change: string, rows: string[] | null) {
    await this.#db.query('delete from tabloom.original_rows where database_id = $1 and change_id = $2 and ($3::text[] is null or row_id = any($3))', [database, change, rows])
  }

  /** 這一筆的依據。有看不到的欄位時一個都不給，因為抄的那一句可能寫著它。呼叫的人先確認看得到這一筆。 */
  async basis(db: Db, cat: Catalog, seat: Seat, table: string, row: string): Promise<Basis[]> {
    const sight = await sightOf(db, cat, seat, this.#full), oid = [...sight.names].find(([, n]) => n === table)?.[0]
    if (oid === undefined || !sight.plain.includes(oid)) return []
    const { rows } = await this.#db.query<Saved & { quote: string | null; whole: boolean }>(`select ${COLUMNS}, l.quote, ${WHOLE} as whole from tabloom.original_rows l join tabloom.originals o on o.id = l.original_id left join tabloom.users u on u.id = o.user_id
      where l.database_id = $1 and l.table_oid = $5 and l.row_id = $6 and l.gone is null order by l.id desc limit 20`, [seat.database, seat.user, sight.whole, !!seat.narrow, oid, row])
    return rows.map((o) => ({ id: o.id, name: o.name, at: o.at, by: o.by, quote: o.quote, whole: o.whole && !o.cleared, ...(o.whole && !o.cleared && kindOfFile(o.name) === 'picture' && { picture: true as const }), ...(o.cleared && { cleared: true as const }) }))
  }

  // ---- 找 ----

  /**
   * 在看得到的原檔裡找。兩種來源：看得到整份的檔案，找裡面的每一段；看不到整份的，只找抄進他看得到的那幾筆的句子。
   * 每次都用他自己的連線重新確認，所以權限收回後馬上找不到。只給段落，不拿來算數字。
   */
  async find(db: Db, cat: Catalog, seat: Seat, question: string, most = 8): Promise<Found[]> {
    const asked = question.trim().slice(0, 500), words = grams(asked)
    if (!asked) throw new UserError('請寫要找什麼。')
    const sight = await sightOf(db, cat, seat, this.#full), like = words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`)
    const at = [seat.database, seat.user, sight.whole, !!seat.narrow]
    const said: (Said & { file: string; n: number | null; title: string; row?: { oid: number; id: string } })[] = []
    if (like.length) {
      const { rows } = await this.#db.query<{ file: string; n: number; title: string; head: string | null; body: string }>(
        `select p.original_id::text as file, p.n, p.title, p.head, p.body from tabloom.original_parts p join tabloom.originals o on o.id = p.original_id
          where o.database_id = $1 and o.state = 'kept' and ${WHOLE} and p.plain like any($5) order by (select count(*) from unnest($5::text[]) w where p.plain like w) desc, p.original_id desc limit 500`, [...at, like])
      said.push(...rows.map((r) => ({ file: r.file, n: r.n, title: r.title, text: [r.head, r.body].filter(Boolean).join('\n') })))
    }
    const { rows: quotes } = like.length && sight.plain.length ? await this.#db.query<{ file: string; oid: string; row: string; quote: string }>(
      `select l.original_id::text as file, l.table_oid::text as oid, l.row_id as row, l.quote from tabloom.original_rows l join tabloom.originals o on o.id = l.original_id
        where l.database_id = $1 and l.gone is null and l.quote is not null and l.table_oid = any($5) and not (o.state = 'kept' and ${WHOLE}) and lower(normalize(l.quote, NFKC)) like any($6)
        order by (select count(*) from unnest($6::text[]) w where lower(normalize(l.quote, NFKC)) like w) desc, l.id desc limit 500`, [...at, sight.plain, like]) : { rows: [] }
    for (const oid of new Set(quotes.map((q) => Number(q.oid)))) {
      const mine = quotes.filter((q) => Number(q.oid) === oid)
      const there = new Set((await getRows(db, cat, cat.table(sight.names.get(oid)!), [...new Set(mine.map((q) => q.row))])).map((r) => r.id))
      said.push(...mine.filter((q) => there.has(q.row)).map((q) => ({ file: q.file, n: null, title: '', text: q.quote, row: { oid, id: q.row } })))
    }
    const best = rank(words, said).map((s) => ({ ...s, by: 'words' as const }))
    const close = await this.#near(asked, at).catch((e: Error) => { console.error(`沒有用意思找：${e.message}`); return [] })
    // 兩種都找到的排前面；名次各自算，分數的尺度不同，不能直接加。
    type Hit = (typeof said)[number] & { by: Found['by'] }
    const score = new Map<string, number>(), keep = new Map<string, Hit>()
    for (const all of [best, close.map((c): Hit => ({ ...c, by: 'meaning' }))] as Hit[][]) for (const [i, s] of all.entries()) {
      const key = s.n === null ? `${s.file}/${s.row!.oid}/${s.row!.id}` : `${s.file}#${s.n}`
      score.set(key, (score.get(key) ?? 0) + 1 / (30 + i))
      if (!keep.has(key)) keep.set(key, s)
    }
    const top = [...keep].sort(([a], [b]) => score.get(b)! - score.get(a)!).slice(0, most).map(([, s]) => s)
    const { rows: files } = await this.#db.query<Saved & { whole: boolean }>(`select ${COLUMNS}, ${WHOLE} as whole from tabloom.originals o left join tabloom.users u on u.id = o.user_id where o.id = any($5) and o.database_id = $1`, [...at, top.map((t) => t.file)])
    return top.flatMap((t) => {
      const o = files.find((f) => f.id === t.file)
      return o ? [{ file: { id: o.id, name: o.name, at: o.at, whole: o.whole && !o.cleared, ...(o.cleared && { cleared: true as const }) }, title: t.title, text: t.text, by: t.by, rows: t.row ? [{ table: sight.names.get(t.row.oid)!, id: t.row.id }] : [] }] : []
    })
  }

  /** 意思相近的；先篩出看得到整份的再比，不會因為前幾名都看不到而漏掉。 */
  async #near(asked: string, at: unknown[]) {
    if (!this.#embed) return []
    this.#vector ??= (await this.#db.query(`select from pg_extension where extname = 'vector'`)).rowCount === 1
    const [v] = await embed(this.#embed, [asked])
    // 向量都先調成長度 1，所以內積就是相近的程度。
    const close = this.#vector ? '1 - (p.vector::vector <=> $6::real[]::vector)' : '(select sum(a * b) from unnest(p.vector, $6::real[]) x(a, b))'
    const { rows } = await this.#db.query<{ file: string; n: number; title: string; head: string | null; body: string; close: number }>(
      `select * from (select p.original_id::text as file, p.n, p.title, p.head, p.body, (${close})::float8 as close from tabloom.original_parts p join tabloom.originals o on o.id = p.original_id
        where o.database_id = $1 and o.state = 'kept' and ${WHOLE} and p.model = $5 and cardinality(p.vector) = cardinality($6::real[])) x where close >= $7 order by close desc limit 20`, [...at, this.#embed.model, packed(v!), this.#embed.least ?? 0.4])
    return rows.map((r) => ({ file: r.file, n: r.n, title: r.title, text: [r.head, r.body].filter(Boolean).join('\n') }))
  }
}

const none = (): never => { throw new Error('這個原檔放在物件儲存，但現在沒有設定 FILES_S3_*') }
export const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1).replace(/\.0$/, '')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
