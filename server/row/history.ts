import { SPOKEN_VIA } from '../../shared/ask/say.ts'
import type pg from 'pg'
import { periodRange, seesAll, splitMulti, type CellValue, type Clock, type FieldEdit, type FieldKind, type HistoryEntry, type News, type Row, type Table, type TableAdd, type TableEdit, type TableImport, type WeekTable } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { tellKeeper } from '../care/care.ts'
import { bringBack, followRows } from '../notify/comments.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { codeField, getRow, getRows, labelOf } from './rows.ts'
import { Secrets } from '../secrets.ts'
import { columnNames, relaidTo, tableOid, type Owner } from './trash.ts'

const DAYS = 365

/**
 * 一筆資料的一次變動；link 是別張表刪除或救回資料時，連過去的欄位跟著變，不是有人改了它，所以只用來回看某一天。
 * 刪除時 before 是刪掉的內容。was 是主鍵被修改前的編號，deletedAt 是這一筆刪除的時間，復原時用來認出是哪一次刪除的。
 */
export interface Entry { id: string; action: HistoryEntry['action'] | 'link'; was?: string; deletedAt?: string; before?: Row; after?: Row }

interface SavedUpdate { id: string; row: string; at: string; by: string; via: string | null; payload: Buffer }

/** 一欄從 was 變成 now：沒有 was 是新增，沒有 now 是刪除。seen 是當時看得到這一欄、又訂閱這張表的人。 */
export interface ColumnChange { was: { name: string; kind: FieldKind } | null; now: { name: string; kind: FieldKind } | null; seen: string[] }
export interface ColumnStep extends ColumnChange { user: string; by: string; inside: boolean }
/** 記欄位怎麼改的那種紀錄。 */
export const COLUMNS = 'columns'

interface Change { attnum: number; before: CellValue; after: CellValue; /** 當時是圖片或附件欄位；文字欄裡的代號不算，後來換了類型也不能從這裡打開。 */ held?: true }

/** 一次匯入只記一筆：檔名、新增了哪些資料，以及改到的內容記在哪幾筆紀錄。幾萬筆也不會變慢。 */
const IMPORT = 'import'
interface Batch { file: string; added: string[]; edits: string[] }
/** past 是當時新增、但編號後來給別筆用了的；只用來知道以前那一筆是什麼時候來的。 */
interface SavedBatch { file: string; added: Packed; edits: Packed; past?: Packed }
/** 回看時一次最多看幾次修改。 */
const MOST_BACK = 200_000

/** 從現在往回走的一步。changes 是 null 表示這是以前用過這個編號的另一筆，讀取者不能看內容。 */
export interface Step { row: string; action: 'insert' | 'update' | 'link' | 'delete' | 'restore'; user: string; at: string; /** 復原的那一筆是什麼時候刪除的。 */ deletedAt?: string; changes: { field: string; before: CellValue; after: CellValue }[] | null }
/** 整張表的紀錄不屬於哪一筆資料。 */
const WHOLE = ''
const FEW = 5
/** 一次最多看幾次修改，以及每次從資料庫拿幾筆。 */
const MOST = 100_000
const AT_ONCE = 5000

export interface Who { at: string; by: string; via: string | null; file?: string }
/** 一段時間裡，讀取者看得到的一筆經歷了什麼。edits 由早到晚，還沒改過的是空的。 */
export interface Span { row: string; came?: Who & { how: 'added' | 'restored' }; edits: (Who & FieldEdit)[]; /** 最後一次動到它的紀錄，用來排序。 */ last: bigint }
/** mine 是讀取者自己刪除的；again 是這段時間之後又復原的時間。 */
export interface Removal extends Who { row: string; mine: boolean; again?: string }
/** 找改錯的時候，最近的修改超過這麼多次就是整批更新。 */
const LATELY = 20_000
/** 每週整理每張表最多列出這麼多筆。 */
const WEEK_ROWS = 100

/** 每一格從一開始到最後變成什麼；改了又改回的不算。 */
export function net<E extends FieldEdit>(edits: E[]): E[] {
  const cells = new Map<string, E>()
  for (const e of edits) { const first = cells.get(e.field); cells.set(e.field, first ? { ...e, before: first.before, labels: { ...first.labels, ...e.labels } } : e) }
  return [...cells.values()].filter((e) => e.before !== e.after)
}

interface Event extends Who { id: string; row: string; user: string; action: 'insert' | 'delete' | 'restore'; inside: boolean }

/** 連續的編號只記開頭和個數。 */
type Packed = (string | [number, number])[]
export function pack(ids: string[]): Packed {
  const out: Packed = []
  for (const id of ids) {
    const n = Number(id), last = out.at(-1)
    if (!Number.isSafeInteger(n) || String(n) !== id) out.push(id)
    else if (Array.isArray(last) && last[0] + last[1] === n) last[1]++
    else out.push([n, 1])
  }
  return out
}
export const unpack = (packed: Packed) => packed.flatMap((p) => (Array.isArray(p) ? Array.from({ length: p[1] }, (_, i) => String(p[0] + i)) : [p]))
const holds = (packed: Packed, id: string) => packed.some((p) => (Array.isArray(p) ? String(Number(id)) === id && Number(id) >= p[0] && Number(id) < p[0] + p[1] : p === id))

/** 這一筆叫什麼；有代號的一起寫，名稱相像的才分得出來。 */
export const nameOf = (table: Table, row: Row) => {
  const label = table.labelField ? row.labels[table.labelField] ?? (row.values[table.labelField] === null ? null : String(row.values[table.labelField])) : null
  const code = codeField(table)
  return [code && row.values[code.name], label].filter(Boolean).join(' ') || null
}

/** 欄位的編號，改名後不變。連到好幾筆的欄位沒有自己的編號，用配對表格的，並加上負號。 */
export async function fieldKeys(db: Db, cat: Catalog, table: Table) {
  const names = await columnNames(db, cat.ref(table))
  for (const f of table.fields) if (f.via?.was) names.set(f.via.was, f.name)
  // 後面的優先：新的紀錄一律用配對表格的編號。
  for (const f of table.fields) if (f.cell) names.set(f.cell.key, f.name)
  for (const f of table.fields) if (f.via) names.set(-await tableOid(db, cat, f.via.table), f.name)
  // 重新建立過的欄位，以前的編號也認得。放在最前面，新的紀錄才會用現在的編號。
  const old = [...new Set((table.relaid ?? []).map(([from]) => from))].flatMap((n): [number, string][] => { const now = names.has(n) ? undefined : names.get(relaidTo(table, n)); return now === undefined ? [] : [[n, now]] })
  return old.length ? new Map([...old, ...names]) : names
}

/** 連結對象的名稱用讀取者的權限現查，不保存。 */
export async function nameLinks(target: Db, cat: Catalog, table: Table, edits: FieldEdit[]) {
  for (const f of table.fields) {
    const linked = f.kind === 'link' || f.via ? cat.tables.find((t) => t.name === f.linkTable) : undefined
    const changes = linked ? edits.filter((c) => c.field === f.name) : []
    if (!changes.length) continue
    const pk = quote(linked!.primaryKey!)
    const { rows: found } = await target.query<{ id: string; label: string | null }>(
      `select l.${pk}::text as id, ${labelOf(linked!, 'l')} as label from ${cat.ref(linked!)} l where l.${pk}::text = any($1)`,
      [changes.flatMap((c) => [c.before, c.after]).filter((v) => v !== null).flatMap((v) => (f.via ? splitMulti(v) : String(v)))])
    const labels = Object.fromEntries(found.map((r) => [r.id, r.label]))
    // 連到好幾筆時，看不到或已經刪除的不列出來；編號也不透露。
    const known = (v: CellValue) => (f.via ? splitMulti(v).filter((x) => x in labels).join('\n') || null : v)
    for (const c of changes) Object.assign(c, { labels, before: known(c.before), after: known(c.after) })
  }
}

/** 讀取者看得到、現在還在的有哪些，順序不變。 */
async function present(target: Db, cat: Catalog, table: Table, ids: string[]) {
  if (!ids.length || !table.primaryKey) return []
  const pk = quote(table.primaryKey)
  const { rows } = await target.query<{ id: string }>(`select r.${pk}::text as id from ${cat.ref(table)} r where r.${pk} = any($1::text[]::${cat.field(table, table.primaryKey).pgType}[])`, [ids])
  const seen = new Set(rows.map((r) => r.id))
  return ids.filter((id) => seen.has(id))
}

/**
 * 誰在什麼時候改了什麼。只包含經過 tabloom 的修改，內容加密保存。
 * 讀取時用讀取者自己的權限過濾，看不到的欄位與資料也看不到它的紀錄。
 */
/** 上一個完整的星期，ago 是再往前幾週；to 是下一週的星期一。 */
export const lastWeek = (today: string, ago = 0) => periodRange('上個星期', today, -ago)!
/** 那個星期的頭尾兩天，以及在使用者的時區從哪個時刻到哪個時刻。 */
export async function weekRange(db: Db, { today, timeZone }: Clock, ago = 0) {
  const { from, to } = lastWeek(today, ago)
  const { rows: [at] } = await db.query<{ from: string; to: string }>(`select to_json($1::timestamp at time zone $3) #>> '{}' as "from", to_json($2::timestamp at time zone $3) #>> '{}' as "to"`, [from, to, timeZone])
  return { from, to: new Date(Date.parse(to) - 86_400_000).toISOString().slice(0, 10), at: at! }
}

export class RowHistory {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #saved?: (owner: Owner, what: string) => void
  /** saved 是有人自己動手改好時要做的；透過金鑰、自動化或別人同意才寫入的不算。 */
  constructor(db: Db, secret: string, saved?: (owner: Owner, what: string) => void) {
    this.#db = db
    this.#saved = saved
    this.#secrets = new Secrets(secret, 'tabloom row history')
  }

  /** 記下誰改了這張表的欄位，給訂閱的人看。不是某一筆的修改，所以 table_oid 是 0、row_id 是表格的編號，其他讀取紀錄的地方都讀不到。 */
  async saveColumns(db: Db, owner: Owner, oid: string, changes: ColumnChange[]) {
    // 調整可能花很久，記的是改好的時候，才不會算成已經看過的。
    await db.query(`insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload, at) values ($1, $2, 0, $3, $4, $5, clock_timestamp())`,
      [owner.database, owner.user, oid, COLUMNS, this.#secrets.encrypt(JSON.stringify(changes), owner.database)])
  }

  /** from 起這張表的欄位怎麼變了，照先後；inside 是在 to 以前。 */
  async columns(database: string, oid: string, { from, to }: { from: string; to: string }): Promise<ColumnStep[]> {
    const { rows } = await this.#db.query<{ user: string; by: string; inside: boolean; payload: Buffer }>(
      `select h.user_id::text as "user", u.email as by, h.at < $4::timestamptz as inside, h.payload from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = 0 and h.row_id = $2 and h.action = '${COLUMNS}' and h.at >= $3 order by h.id`, [database, oid, from, to])
    return rows.flatMap(({ payload, ...r }) => (this.#open(payload, database) as unknown as ColumnChange[]).map((c) => ({ ...r, ...c })))
  }

  async purge() {
    await this.#db.query('delete from tabloom.history where at < now() - make_interval(days => $1)', [DAYS])
  }

  /** 在提交前最後呼叫：紀錄存不進去就不修改。交易失敗時要用 forget 清掉。 */
  async save(tx: pg.PoolClient, cat: Catalog, table: Table, entries: Entry[], owner: Owner, via: string | null = null): Promise<string[]> {
    if (!entries.length) return []
    const oid = await tableOid(tx, cat, table)
    const attnums = new Map([...await fieldKeys(tx, cat, table)].map(([attnum, name]) => [name, attnum]))
    const fields = table.fields.filter((f) => !f.readonly)
    const kept = entries.flatMap(({ id, action, was, deletedAt, before, after }) => {
      const edited = action === 'update' || action === 'link'
      // 刪除時連自動編號一起留下；算出來的與別張表的內容沒有自己的編號，不會留。
      const changes: Change[] = !before ? [] : (edited ? fields : table.fields.filter((f) => attnums.has(f.name)))
        .map((f) => ({ attnum: attnums.get(f.name)!, before: before.values[f.name] ?? null, after: after?.values[f.name] ?? null, ...((f.kind === 'image' || f.kind === 'file') && { held: true as const }) }))
        .filter((c) => c.before !== c.after)
      const payload = action === 'restore' ? { deletedAt } : changes
      return edited && !changes.length ? [] : [{ id, action, was, deletedAt, payload: this.#secrets.encrypt(JSON.stringify(payload), owner.database) }]
    })
    const moved = new Map(kept.flatMap(({ id, was }) => (was !== undefined && was !== id ? [[was, id] as const] : [])))
    const back = kept.filter((k) => k.action === 'restore')
    await this.#release(this.#db, owner.database, oid, kept.filter((k) => k.action === 'insert').map((k) => k.id))
    await this.#release(this.#db, owner.database, oid, back.map((k) => k.id), back.map((k) => k.deletedAt ?? null))
    await this.#release(this.#db, owner.database, oid, [...moved.values()].filter((id) => !moved.has(id)))
    if (moved.size) {
      await this.#db.query(
        `update tabloom.history h set row_id = m.id from unnest($3::text[], $4::text[]) as m(was, id)
          where h.database_id = $1 and h.table_oid = $2 and h.row_id = m.was`, [owner.database, oid, [...moved.keys()], [...moved.values()]])
    }
    // 匯入時新增的編號記在一起，要另外改；新增的資料由 #starts 分辨，不必逐次檢查。
    const [taken, since] = [[...moved.values(), ...back.map((k) => k.id)], back.map((k) => k.deletedAt).sort()[0]]
    if (taken.length) await this.#renumber(this.#db, owner.database, oid, taken, moved, moved.size ? undefined : since)
    await this.#fresh(this.#db, owner.database, table.name, kept.filter((k) => k.action === 'insert').map((k) => k.id))
    const timed = (action: Entry['action']) => kept.filter((k) => k.action === action).map((k) => ({ id: k.id, at: k.deletedAt ?? null }))
    await followRows(this.#db, owner.database, oid, { taken: timed('insert').map((k) => k.id), moved, gone: timed('delete'), back: timed('restore') })
    if (kept.some((k) => k.action !== 'link')) await tellKeeper(this.#db, owner.database, table.name, oid, owner.user)
    const { rows } = await this.#db.query<{ id: string }>(
      `insert into tabloom.history (database_id, user_id, table_oid, via, row_id, action, payload)
       select $1, $2, $3, $7, * from unnest($4::text[], $5::text[], $6::bytea[]) returning id::text`,
      [owner.database, owner.user, oid, kept.map((k) => k.id), kept.map((k) => k.action), kept.map((k) => k.payload), via])
    const changed = kept.filter((k) => k.action === 'insert' || k.action === 'update' || k.action === 'delete')
    if ((via === null || via === SPOKEN_VIA) && changed.length) this.#saved?.(owner, `${owner.database}:${oid}:${changed.length === 1 ? changed[0]!.id : WHOLE}`)
    return rows.map((r) => r.id)
  }

  /**
   * 編號換成另一筆資料用時，以前那一筆的紀錄不能跟著算在它身上：看得到新的這一筆的人，不一定看得到以前那一筆。
   * 移到負的表格編號，不再有人讀得到，期限到了一樣刪除。刪除的紀錄留著，才分得出從哪裡開始是另一筆。
   * since 是每一筆從什麼時候起的才移。
   */
  async #release(db: Db, database: string, oid: number, ids: string[], since: (string | null)[] = []) {
    if (!ids.length) return
    await db.query(
      `update tabloom.history h set table_oid = -h.table_oid from unnest($3::text[], $4::timestamptz[]) as x(id, since)
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = x.id and h.action <> 'delete' and (x.since is null or h.at > x.since)`,
      [database, oid, ids, ids.map((_, i) => since[i] ?? null)])
  }

  /** 編號以前給別筆用過時，AI 替那一筆填了什麼和現在這一筆無關。 */
  async #fresh(db: Db, database: string, table: string, ids: string[]) {
    if (ids.length) for (const t of ['projected', 'project_answers']) await db.query(`delete from tabloom.${t} d using tabloom.projections p where p.id = d.projection_id and p.database_id = $1 and p.table_name = $2 and d.row_id = any($3)`, [database, table, ids])
  }

  /** 以前的匯入新增過這幾個編號的，不再算是現在這一筆；moved 是改過編號的，舊的換成新的。 */
  async #renumber(db: Db, database: string, oid: number, taken: string[], moved: ReadonlyMap<string, string> = new Map(), since?: string) {
    const { rows } = await db.query<{ id: string; payload: Buffer }>(
      `select id::text, payload from tabloom.history where database_id = $1 and table_oid = $2 and row_id = $3 and action = $4 and ($5::timestamptz is null or at > $5)`, [database, oid, WHOLE, IMPORT, since ?? null])
    const gone = new Set(taken)
    for (const { id, payload } of rows) {
      const batch = this.#batch(payload, database)
      const old = batch ? unpack(batch.added) : []
      if (!old.some((x) => gone.has(x) || moved.has(x))) continue
      const added = pack(old.flatMap((x) => moved.get(x) ?? (gone.has(x) ? [] : x)))
      const past = pack([...unpack(batch!.past ?? []), ...old.filter((x) => gone.has(x) && !moved.has(x))])
      await db.query('update tabloom.history set payload = $2 where id = $1', [id, this.#secrets.encrypt(JSON.stringify({ ...batch, added, past }), database)])
    }
  }

  /** 現在的這一筆從哪一次紀錄開始；編號以前給別筆用過時，更早的不是它的。 */
  async #starts(database: string, oid: number, ids: string[]) {
    const { rows } = await this.#db.query<{ row: string; start: string }>(
      `select row_id as row, max(case action when 'delete' then id + 1 else id end)::text as start
         from (select id, row_id, action, lead(action) over (partition by row_id order by id) as next from tabloom.history
                where database_id = $1 and table_oid = $2 and row_id = any($3) and action in ('insert', 'delete', 'restore')) e
        where action = 'insert' or (action = 'delete' and next is distinct from 'restore') group by 1`, [database, oid, ids])
    const starts = new Map(rows.map((r) => [r.row, BigInt(r.start)]))
    return (row: string, id: string) => BigInt(id) >= (starts.get(row) ?? 0n)
  }

  /** 記下一次匯入。db 是建立表格時的交易，那時整個一起成功或失敗。 */
  async saveImport(tx: Db, cat: Catalog, table: Table, { file, added, edits }: Batch, owner: Owner, db = this.#db): Promise<string[]> {
    if (!added.length && !edits.length) return []
    const oid = await tableOid(tx, cat, table)
    await this.#release(db, owner.database, oid, added)
    if (added.length) await this.#renumber(db, owner.database, oid, added)
    await followRows(db, owner.database, oid, { taken: added })
    await this.#fresh(db, owner.database, table.name, added)
    const payload = this.#secrets.encrypt(JSON.stringify({ file, added: pack(added), edits: pack(edits) }), owner.database)
    await tellKeeper(db, owner.database, table.name, oid, owner.user)
    const { rows } = await db.query<{ id: string }>(
      `insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload) values ($1, $2, $3, $4, $5, $6) returning id::text`,
      [owner.database, owner.user, oid, WHOLE, IMPORT, payload])
    this.#saved?.(owner, `${owner.database}:${oid}:${WHOLE}`)
    return rows.map((r) => r.id)
  }

  /** 現在的每一筆是不是都經過 tabloom 新增或匯入。 */
  async broughtAll(database: string, oid: number, ids: string[]) {
    const { rows } = await this.#db.query<{ row: string; payload: Buffer | null }>(`select row_id as row, case when action = '${IMPORT}' then payload end as payload from tabloom.history where database_id = $1 and table_oid = $2 and action in ('insert', '${IMPORT}')`, [database, oid])
    const known = new Set(rows.filter((r) => !r.payload).map((r) => r.row)), batches = rows.flatMap((r) => (r.payload ? this.#batch(r.payload, database) ?? [] : []))
    return ids.every((id) => known.has(id) || batches.some((b) => holds(b.added, id)))
  }

  /** 這幾筆裡，有哪些被人改過。 */
  async edited(database: string, oid: number, ids: string[]) {
    const { rows } = await this.#db.query<{ row: string }>(`select distinct row_id as row from tabloom.history where database_id = $1 and table_oid = $2 and action = 'update' and row_id = any($3)`, [database, oid, ids])
    return new Set(rows.map((r) => r.row))
  }

  /** 最近匯入的檔案，最新的在前面。 */
  async #batches(target: Db, cat: Catalog, table: Table, database: string, limit: number | null, only?: string, since?: string) {
    const { rows } = await this.#db.query<{ id: string; at: string; by: string; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 and h.action = $4 and ($6::text is null or h.id::text = $6) and ($7::timestamptz is null or h.at >= $7) order by h.id desc limit $5`,
      [database, await tableOid(target, cat, table), WHOLE, IMPORT, limit, only ?? null, since ?? null])
    return rows.flatMap(({ payload, ...r }) => {
      const batch = this.#batch(payload, database)
      return batch ? [{ ...r, ...batch }] : []
    })
  }

  /** 最近匯入了哪些檔案。讀取者一筆都看不到的，連檔名也不列出來。 */
  async imports(target: Db, cat: Catalog, table: Table, database: string): Promise<{ imports: TableImport[]; /** 改到的內容記在哪幾筆紀錄，不必再逐筆列出。 */ edits: string[] }> {
    const all = await this.#batches(target, cat, table, database, 10)
    const imports: TableImport[] = []
    for (const b of all) {
      const ids = await this.#still(target, cat, table, database, b)
      const named = new Map((await getRows(target, cat, table, ids.slice(0, FEW))).map((r) => [r.id, r]))
      const edits = await this.#edits(target, cat, table, database, await this.#updates(b.edits))
      if (!ids.length && !edits.length) continue
      imports.push({ id: b.id, at: b.at, by: b.by, file: b.file, added: ids.length, names: ids.slice(0, FEW).map((row) => ({ row, name: named.has(row) ? nameOf(table, named.get(row)!) : null })), updated: new Set(edits.map((e) => e.row)).size, edits: edits.slice(0, 300) })
    }
    return { imports, edits: all.flatMap((b) => unpack(b.edits)) }
  }

  /** 這次匯入新增的，讀取者看得到、現在還是同一筆的有哪些。 */
  async #still(target: Db, cat: Catalog, table: Table, database: string, batch: { id: string; added: Packed }) {
    const ids = await present(target, cat, table, unpack(batch.added))
    const own = ids.length ? await this.#starts(database, await tableOid(target, cat, table), ids) : () => true
    return ids.filter((row) => own(row, batch.id))
  }

  async #updates(edits: Packed) {
    const { rows } = await this.#db.query<SavedUpdate>(
      `select h.id::text, h.row_id as row, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id where h.id = any($1) order by h.id desc`, [unpack(edits)])
    return rows
  }

  /**
   * 把一次匯入改回去要做什麼：拿掉新增的、改回原本的內容。
   * 匯入之後又有人改過的留著；改過又改回來的不算。
   */
  async undoImport(target: Db, cat: Catalog, table: Table, database: string, id: string) {
    const [batch] = await this.#batches(target, cat, table, database, 1, id)
    const added = batch ? await this.#still(target, cat, table, database, batch) : []
    const edits = batch ? await this.#edits(target, cat, table, database, await this.#updates(batch.edits)) : []
    if (!added.length && !edits.length) throw new UserError('這次匯入的資料已經不在了。', 404)

    const { rows } = await this.#db.query<{ row: string; payload: Buffer }>(
      `select row_id as row, payload from tabloom.history
        where database_id = $1 and table_oid = $2 and action = 'update' and id > $3 and row_id = any($4) order by id`, [database, await tableOid(target, cat, table), id, added])
    const names = await fieldKeys(target, cat, table)
    const first = new Map<string, Map<string, CellValue>>()
    for (const r of rows) {
      const was = first.get(r.row) ?? new Map<string, CellValue>()
      for (const c of this.#open(r.payload, database)) { const f = names.get(c.attnum); if (f && !was.has(f)) was.set(f, c.before) }
      first.set(r.row, was)
    }
    const now = new Map((await getRows(target, cat, table, [...first.keys()])).map((r) => [r.id, r.values]))
    const changed = new Set([...first].filter(([row, was]) => [...was].some(([f, v]) => f in (now.get(row) ?? {}) && (now.get(row)![f] ?? null) !== v)).map(([row]) => row))
    return { added: added.filter((x) => !changed.has(x)), changed, edits }
  }

  /** 刪除沒有完成，留言還在原本那一筆上。 */
  async undelete(target: Db, cat: Catalog, table: Table, owner: Owner, ids: string[], at: string) {
    await bringBack(this.#db, owner.database, await tableOid(target, cat, table), ids.map((id) => ({ id, at })))
  }

  async forget(ids: string[]) {
    if (ids.length) await this.#db.query('delete from tabloom.history where id = any($1)', [ids])
  }

  async list(target: Db, cat: Catalog, table: Table, id: string, database: string): Promise<HistoryEntry[]> {
    // 讀得到這筆資料的人，才讀得到它的紀錄。
    const row = await getRow(target, cat, table, id)
    const batches = await this.#batches(target, cat, table, database, 50)
    const oid = await tableOid(target, cat, table), own = await this.#starts(database, oid, [id])
    const { rows: found } = await this.#db.query<{ id: string; at: string; by: string; via: string | null; action: HistoryEntry['action']; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.action, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 and h.action <> 'link' order by h.id desc limit 100`,
      [database, oid, id])
    const rows = found.filter((r) => own(id, r.id))
    const read = await this.#read(target, cat, table, database, rows)
    const entries = rows.flatMap(({ payload: _, ...entry }, i): HistoryEntry[] => {
      const file = batches.find((b) => holds(b.edits, entry.id))?.file
      // 刪除時留下的整筆內容不是修改。
      const changes = entry.action === 'update' ? read[i]! : []
      return entry.action === 'update' && !changes.length ? [] : [{ ...entry, ...(file !== undefined && { file }), changes }]
    })
    const came = batches.filter((b) => holds(b.added, id) && own(id, b.id)).map((b): HistoryEntry => ({ id: b.id, at: b.at, by: b.by, via: null, file: b.file, action: 'insert', changes: [] }))
    const wide = await this.#wide(target, cat, table, row, database)
    return [...entries, ...came, ...wide].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1)).slice(0, 100)
  }

  /** 這幾筆的圖片與附件欄位以前放過什麼；讀不到那一筆或那一欄的人，也讀不到這些。當時還是文字的不算。 */
  async was(target: Db, cat: Catalog, table: Table, ids: string[], database: string): Promise<CellValue[]> {
    const there = await present(target, cat, table, ids), oid = await tableOid(target, cat, table)
    if (!there.length) return []
    const own = await this.#starts(database, oid, there), names = await fieldKeys(target, cat, table)
    const kept = new Set(table.fields.filter((f) => f.kind === 'image' || f.kind === 'file').map((f) => f.name))
    const { rows } = await this.#db.query<{ id: string; row: string; payload: Buffer }>(
      `select id::text, row_id as row, payload from tabloom.history where database_id = $1 and table_oid = $2 and row_id = any($3) and action = 'update'`, [database, oid, there])
    return rows.filter((r) => own(r.row, r.id)).flatMap((r) => this.#open(r.payload, database)).filter((c) => c.held && kept.has(names.get(c.attnum)!)).flatMap((c) => [c.before, c.after])
  }

  /** 明細表的這一筆，在寬表那一格改過什麼；寬表和那一列也要讀得到才列。 */
  async #wide(target: Db, cat: Catalog, table: Table, row: Row, database: string): Promise<HistoryEntry[]> {
    const found: HistoryEntry[] = []
    for (const from of cat.tables) for (const f of from.fields) {
      if (f.cell?.table !== table.name || row.values[f.cell.by] !== f.cell.at) continue
      const id = row.values[f.cell.link]
      if (id == null || !(await getRows(target, cat, from, [String(id)])).length) continue
      const oid = await tableOid(target, cat, from), own = await this.#starts(database, oid, [String(id)])
      const { rows: all } = await this.#db.query<{ id: string; at: string; by: string; via: string | null; action: HistoryEntry['action']; payload: Buffer }>(
        `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.action, h.payload
           from tabloom.history h join tabloom.users u on u.id = h.user_id
          where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 and h.action = 'update' order by h.id desc limit 300`,
        [database, oid, String(id)])
      const rows = all.filter((r) => own(String(id), r.id))
      const read = await this.#read(target, cat, from, database, rows)
      const batches = await this.#batches(target, cat, from, database, 50)
      found.push(...rows.flatMap(({ payload: _, ...entry }, i) => { const c = read[i]!.find((x) => x.field === f.name); const file = batches.find((b) => holds(b.edits, entry.id))?.file; return c ? [{ ...entry, ...(file !== undefined && { file }), changes: [{ ...c, field: f.cell!.value }] }] : [] }))
    }
    return found
  }

  /** 整張表最近改了什麼，最新的在前面。只列讀取者看得到、現在還在的資料。 */
  async recent(target: Db, cat: Catalog, table: Table, database: string, news?: { not: string; since: string }, /** 另外整批列出的紀錄。 */ apart: string[] = []): Promise<TableEdit[]> {
    const { rows } = await this.#db.query<SavedUpdate>(
      `select h.id::text, h.row_id as row, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.action = 'update' and h.id <> all($3) ${news ? 'and h.user_id <> $4 and h.at > $5' : ''} order by h.id desc limit 300`,
      [database, await tableOid(target, cat, table), apart, ...(news ? [news.not, news.since] : [])])
    return this.#edits(target, cat, table, database, rows)
  }

  /** 只留讀取者看得到、現在還在的；rows 是最新的在前面。 */
  async #edits(target: Db, cat: Catalog, table: Table, database: string, rows: SavedUpdate[]): Promise<TableEdit[]> {
    const found = new Map((await getRows(target, cat, table, [...new Set(rows.map((r) => r.row))])).map((r) => [r.id, r]))
    const own = await this.#starts(database, await tableOid(target, cat, table), [...found.keys()].map(String))
    const seen = rows.filter((r) => found.has(r.row) && own(r.row, r.id))
    const read = await this.#read(target, cat, table, database, seen)
    const later = new Set<string>()
    return seen.flatMap(({ payload: _, ...entry }, i) => {
      const row = found.get(entry.row)!
      return read[i]!.map((c): TableEdit => {
        const cell = JSON.stringify([entry.row, c.field]), latest = !later.has(cell) && (row.values[c.field] ?? null) === c.after
        later.add(cell)
        return { ...entry, ...c, latest, name: nameOf(table, row) }
      })
    })
  }

  /** 整張表最近新增了哪些，最新的在前面。和 recent 一樣，只列讀取者看得到、現在還在的。 */
  async added(target: Db, cat: Catalog, table: Table, database: string): Promise<TableAdd[]> {
    const { rows } = await this.#db.query<Omit<TableAdd, 'name'>>(
      `select h.id::text, h.row_id as row, to_json(h.at) #>> '{}' as at, u.email as by, h.via
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.action = 'insert' order by h.id desc limit 300`,
      [database, await tableOid(target, cat, table)])
    const found = new Map((await getRows(target, cat, table, [...new Set(rows.map((r) => r.row))])).map((r) => [r.id, r]))
    const own = await this.#starts(database, await tableOid(target, cat, table), [...found.keys()].map(String))
    return rows.flatMap((r) => { const row = own(r.row, r.id) ? found.get(r.row) : undefined; return row ? [{ ...r, name: nameOf(table, row) }] : [] })
  }

  /**
   * at 之後的每一步，最新的在前面，用來從現在往回推。every 是能看刪除內容的管理者；
   * 其他人只知道編號換過另一筆，看不到以前那一筆的內容。first 是這張表最早的紀錄。
   */
  async since(target: Db, cat: Catalog, table: Table, database: string, at: string, every: boolean, ids?: string[]): Promise<{ steps: Step[]; first: string | null }> {
    const oid = await tableOid(target, cat, table), names = await fieldKeys(target, cat, table), known = new Set(table.fields.map((f) => f.name))
    const wanted = ids && new Set(ids), steps: Step[] = []
    const { rows: [first] } = await this.#db.query<{ at: string | null }>(`select to_json(min(at)) #>> '{}' as at from tabloom.history where database_id = $1 and table_oid = any($2)`, [database, [oid, -oid]])
    for (let last: string | null = null, count = 0; ;) {
      const { rows }: { rows: { id: string; row: string; action: Step['action'] | typeof IMPORT; user: string; at: string; payload: Buffer | null }[] } = await this.#db.query(
        `select h.id::text, h.row_id as row, h.action, h.user_id::text as "user", to_json(h.at) #>> '{}' as at, case when h.table_oid > 0 or $4 then h.payload end as payload
           from tabloom.history h where h.database_id = $1 and h.table_oid = any($2) and h.at > $3 and ($5::bigint is null or h.id < $5) and ($6::text[] is null or h.row_id = any($6)) order by h.id desc limit $7`,
        [database, [oid, -oid], at, every, last, ids ? [...ids, WHOLE] : null, AT_ONCE])
      count += rows.length
      if (count > MOST_BACK) throw new UserError('從那一天到現在的修改太多，一次算不完。請選近一點的日期。')
      for (const { id: _, row, action, user, at, payload } of rows) {
        if (action === IMPORT) {
          const batch = payload && this.#batch(payload, database)
          for (const id of batch ? [...unpack(batch.added), ...unpack(batch.past ?? [])] : []) if (!wanted || wanted.has(id)) steps.push({ row: id, action: 'insert', user, at, changes: [] })
          continue
        }
        const saved = payload && this.#open(payload, database)
        steps.push({ row, action, user, at, ...(action === 'restore' && saved && !Array.isArray(saved) && { deletedAt: (saved as { deletedAt?: string }).deletedAt }),
          changes: !saved ? null : !Array.isArray(saved) ? [] : saved.flatMap((c) => { const field = names.get(c.attnum); return field !== undefined && known.has(field) ? [{ field, before: c.before, after: c.after }] : [] }) })
      }
      if (rows.length < AT_ONCE) return { steps, first: first!.at }
      last = rows.at(-1)!.id
    }
  }

  /**
   * 從 from 起、to 以前，每一筆新增、復原或改了什麼。只包含讀取者現在看得到的；刪除的只給編號，能不能告訴他由呼叫的人決定。
   * 編號可能被重新使用，所以刪除或重新新增以前的紀錄屬於另一筆，不算在現在這一筆上。
   */
  async between(target: Db, cat: Catalog, table: Table, owner: Owner, { from, to, row }: { from: string; to: string; row?: string }): Promise<{ spans: Span[]; removals: Removal[]; /** 這段時間新增後又刪除的。 */ brief: number }> {
    const oid = await tableOid(target, cat, table), { database } = owner
    const { rows: own } = await this.#db.query<Event>(
      `select h.id::text, h.row_id as row, h.user_id::text as "user", h.action, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.at < $4::timestamptz as inside
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.at >= $3 and h.action in ('insert', 'delete', 'restore') and ($5::text is null or h.row_id = $5) order by h.id`, [database, oid, from, to, row ?? null])
    const batches = await this.#batches(target, cat, table, database, null, undefined, from)
    const files = new Map(batches.flatMap((b) => unpack(b.edits).map((id) => [id, b.file] as const)))
    const end = Date.parse(to)
    const events = [...own, ...batches.flatMap((b) => (row === undefined ? unpack(b.added) : holds(b.added, row) ? [row] : []).map((r): Event =>
      ({ id: b.id, row: r, user: '', action: 'insert', at: b.at, by: b.by, via: null, file: b.file, inside: Date.parse(b.at) < end })))].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))

    const life = new Map<string, Event[]>()
    for (const e of events) life.set(e.row, [...life.get(e.row) ?? [], e])
    const came = new Map<string, Event>(), start = new Map<string, bigint>(), removals: Removal[] = []
    let brief = 0
    for (const [id, list] of life) {
      for (const [i, e] of list.entries()) {
        const before = list[i - 1], next = list[i + 1]
        if (e.action === 'insert') start.set(id, BigInt(e.id))
        // 刪除後沒有復原：現在還在的是另一筆。
        if (e.action === 'delete' && next?.action !== 'restore') start.set(id, BigInt(e.id))
        if (!e.inside) continue
        if (e.action === 'insert') came.set(id, e)
        else if (e.action === 'restore') { if (before?.action !== 'delete') came.set(id, e) }
        else if (next?.action === 'restore' && next.inside) continue
        else if (came.get(id)?.action === 'insert') { came.delete(id); brief++ }
        else { came.delete(id); removals.push({ row: id, at: e.at, by: e.by, via: e.via, mine: e.user === String(owner.user), ...(next?.action === 'restore' && { again: next.at }) }) }
      }
    }

    for (const [id, e] of came) if (BigInt(e.id) < (start.get(id) ?? 0n)) came.delete(id)

    const { rows: touched } = await this.#db.query<{ row: string }>(
      `select distinct row_id as row from tabloom.history where database_id = $1 and table_oid = $2 and action = 'update' and at >= $3 and at < $4 and ($5::text is null or row_id = $5)`, [database, oid, from, to, row ?? null])
    const seen = await present(target, cat, table, [...new Set([...came.keys(), ...touched.map((r) => r.row)])])
    const spans = new Map<string, Span>()
    const spanOf = (id: string) => { const s = spans.get(id) ?? { row: id, edits: [], last: 0n }; spans.set(id, s); return s }
    for (const id of seen) {
      const e = came.get(id)
      if (e) Object.assign(spanOf(id), { came: { at: e.at, by: e.by, via: e.via, ...(e.file !== undefined && { file: e.file }), how: e.action === 'insert' ? 'added' : 'restored' }, last: BigInt(e.id) })
    }
    for (let last = '0', count = 0; ;) {
      const { rows } = await this.#db.query<SavedUpdate>(
        `select h.id::text, h.row_id as row, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.payload
           from tabloom.history h join tabloom.users u on u.id = h.user_id
          where h.database_id = $1 and h.table_oid = $2 and h.action = 'update' and h.at >= $3 and h.at < $4 and h.id > $5 and h.row_id = any($6) order by h.id limit $7`, [database, oid, from, to, last, seen, AT_ONCE])
      count += rows.length
      if (count > MOST) throw new UserError('這段時間的修改太多，一次看不完。請把時間縮短，或用 id 只看某一筆。')
      const kept = rows.filter((r) => BigInt(r.id) >= (start.get(r.row) ?? 0n))
      const read = await this.#read(target, cat, table, database, kept)
      for (const [i, { id, row, at, by, via }] of kept.entries()) {
        if (!read[i]!.length) continue
        const span = spanOf(row), file = files.get(id)
        span.last = BigInt(id)
        span.edits.push(...read[i]!.map((c) => ({ ...c, at, by, via, ...(file !== undefined && { file }) })))
      }
      if (rows.length < AT_ONCE) break
      last = rows.at(-1)!.id
    }
    return { spans: [...spans.values()].sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0)), removals: removals.reverse(), brief }
  }

  /** 最近幾天每一筆怎麼改的，用來找出改錯的。整批更新時幾乎每一筆都改過，看不出哪一筆特別，所以不看。 */
  async lately(target: Db, cat: Catalog, table: Table, database: string, days: number): Promise<Span[]> {
    const { rows: [some] } = await this.#db.query<{ n: number; from: string; to: string }>(
      `select count(*)::int as n, to_json(now() - make_interval(days => $3)) #>> '{}' as "from", to_json(now()) #>> '{}' as "to" from (
         select from tabloom.history where database_id = $1 and table_oid = $2 and at >= now() - make_interval(days => $3) and action in ('insert', 'update', $4) limit $5) h`,
      [database, await tableOid(target, cat, table), days, IMPORT, LATELY + 1])
    if (!some!.n || some!.n > LATELY) return []
    return (await this.between(target, cat, table, { database, user: '' }, some!)).spans
  }

  /** 一張表（或其中一筆）在這段時間的變化，只包含讀取者看得到的；沒有變是 null。not 是不算這個人自己改的。 */
  async changes(target: Db, cat: Catalog, table: Table, owner: Owner, span: { from: string; to: string; row?: string; /** 那一筆已經刪除，現在同一個編號的是別筆。 */ gone?: boolean }, not?: string): Promise<WeekTable | null> {
    const none: WeekTable = { table: table.name, added: 0, names: [], changed: 0, fields: [], edits: [], removed: 0, people: [] }
    const got = await this.between(target, cat, table, owner, span).catch((e) => { if (e instanceof UserError) return null; throw e })
    if (!got) return { ...none, tooMany: true }
    if (span.gone) return seesAll(table) && got.removals.some((r) => r.by !== not) ? { ...none, removed: 1 } : null
    const spans = not === undefined ? got.spans : got.spans.map((s) => ({ ...s, came: s.came?.by === not ? undefined : s.came, edits: s.edits.filter((e) => e.by !== not) }))
    // 只看一筆時，救回來之後又改了什麼比較要緊。
    const arrived = (s: Span) => !!s.came && !(span.row !== undefined && net(s.edits).length)
    const added = spans.filter(arrived)
    const changes = spans.filter((s) => !arrived(s)).map((s) => ({ row: s.row, cells: net(s.edits) })).filter((c) => c.cells.length)
    const cells = new Set(changes.flatMap((c) => c.cells.map((e) => JSON.stringify([c.row, e.field]))))
    const people = new Set([...added.map((s) => s.came!.by), ...spans.flatMap((s) => s.edits.flatMap((e) => (cells.has(JSON.stringify([s.row, e.field])) ? e.by : [])))])
    // 刪除了幾筆，只有看得到整張表的人才知道。
    const removed = seesAll(table) ? got.removals.filter((r) => !r.again && r.by !== not).length : 0
    if (!added.length && !changes.length && !removed) return null
    const fields = new Map<string, number>()
    for (const c of changes) for (const e of c.cells) fields.set(e.field, (fields.get(e.field) ?? 0) + 1)
    const shown = changes.slice(0, WEEK_ROWS), news = added.slice(0, FEW)
    const named = new Map((await getRows(target, cat, table, [...shown, ...news].map((s) => s.row))).map((r) => [r.id, nameOf(table, r)]))
    return { ...none, added: added.length, names: news.map(({ row }) => ({ row, name: named.get(row) ?? null })), changed: changes.length, removed, people: [...people],
      fields: [...fields].map(([field, rows]) => ({ field, rows })).sort((a, b) => b.rows - a.rows),
      edits: shown.flatMap((c) => c.cells.map(({ field, before, after, labels, at, by, via }) => ({ row: c.row, name: named.get(c.row) ?? null, field, before, after, labels, at, by, ...(via && { via }) }))) }
  }

  /** 這段時間裡，能修改的表格各有什麼變化。 */
  async week(target: Db, cat: Catalog, owner: Owner, { from, to }: { from: string; to: string }): Promise<WeekTable[]> {
    const { rows } = await this.#db.query<{ oid: string }>('select distinct table_oid::text as oid from tabloom.history where database_id = $1 and table_oid > 0 and at >= $2 and at < $3', [owner.database, from, to])
    const touched = new Set(rows.map((r) => Number(r.oid)))
    const out: WeekTable[] = []
    if (touched.size) for (const table of cat.tables) {
      if (!table.can.update || !table.primaryKey || !touched.has(await tableOid(target, cat, table))) continue
      const found = await this.changes(target, cat, table, owner, { from, to })
      if (found) out.push(found)
    }
    return out
  }

  /** 上次看過之後，別人在能修改的表格裡改了什麼。第一次來時看最近七天。 */
  async news(target: Db, cat: Catalog, owner: Owner): Promise<News> {
    const { rows: [when] } = await this.#db.query<{ since: string; at: string }>(
      `select to_json(coalesce((select at from tabloom.seen where database_id = $1 and user_id = $2), now() - interval '7 days')) #>> '{}' as since, to_json(now()) #>> '{}' as at`, [owner.database, owner.user])
    // 沒有人改過的表格不必逐張去查；訂閱整張表的已經另外通知，同一件事不說兩次。
    const { rows } = await this.#db.query<{ oid: string }>(`select distinct h.table_oid::text as oid from tabloom.history h where h.database_id = $1 and h.user_id <> $2 and h.at > $3
      and not exists (select from tabloom.watches w where w.database_id = $1 and w.user_id = $2 and w.table_oid = h.table_oid and w.row_id is null)`, [owner.database, owner.user, when!.since])
    const changed = new Set(rows.map((r) => Number(r.oid)))
    const tables: News['tables'] = []
    if (changed.size) for (const table of cat.tables) {
      if (!table.can.update || !table.primaryKey || !changed.has(await tableOid(target, cat, table))) continue
      const edits = await this.recent(target, cat, table, owner.database, { not: owner.user, since: when!.since })
      if (edits.length) tables.push({ table: table.name, edits })
    }
    return { ...when!, tables }
  }

  async seen(owner: Owner, at: string) {
    if (Number.isNaN(Date.parse(at))) return
    await this.#db.query(`insert into tabloom.seen (database_id, user_id, at) values ($1, $2, least($3::timestamptz, now()))
      on conflict (database_id, user_id) do update set at = greatest(tabloom.seen.at, excluded.at)`, [owner.database, owner.user, new Date(at).toISOString()])
  }

  /** 每一筆紀錄改了哪些欄位，順序和 rows 相同；用讀取者自己的權限過濾。 */
  async #read(target: Db, cat: Catalog, table: Table, database: string, rows: { payload: Buffer }[]): Promise<FieldEdit[][]> {
    const names = await fieldKeys(target, cat, table)
    const edits = rows.map(({ payload }) => [this.#open(payload, database)].flat().flatMap(({ attnum, before, after }): FieldEdit[] => {
      const field = table.fields.find((f) => f.name === names.get(attnum))
      return field ? [{ field: field.name, before, after, labels: {} }] : []
    }))

    await nameLinks(target, cat, table, edits.flat())
    return edits.map((e) => e.filter((c) => c.before !== c.after))
  }

  #batch(payload: Buffer, database: string): SavedBatch | null {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, database))
    } catch {
      return null
    }
  }

  #open(payload: Buffer, database: string): Change[] {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, database))
    } catch {
      return []
    }
  }
}
