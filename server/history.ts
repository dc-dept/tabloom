import type pg from 'pg'
import { splitMulti, type CellValue, type FieldEdit, type HistoryEntry, type News, type Row, type Table, type TableAdd, type TableEdit, type TableImport } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { codeField, getRow, getRows, labelOf } from './rows.ts'
import { Secrets } from './secrets.ts'
import { columnNames, tableOid, type Owner } from './trash.ts'

const DAYS = 365

/** 一筆資料的一次變動；was 是主鍵被修改前的編號。 */
export interface Entry { id: string; action: HistoryEntry['action']; was?: string; before?: Row; after?: Row }

interface SavedUpdate { id: string; row: string; at: string; by: string; via: string | null; payload: Buffer }

interface Change { attnum: number; before: CellValue; after: CellValue }

/** 一次匯入只記一筆：檔名、新增了哪些資料，以及改到的內容記在哪幾筆紀錄。幾萬筆也不會變慢。 */
const IMPORT = 'import'
interface Batch { file: string; added: string[]; edits: string[] }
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
async function fieldKeys(db: Db, cat: Catalog, table: Table) {
  const names = await columnNames(db, cat.ref(table))
  for (const f of table.fields) if (f.via?.was) names.set(f.via.was, f.name)
  // 後面的優先：新的紀錄一律用配對表格的編號。
  for (const f of table.fields) if (f.cell) names.set(f.cell.key, f.name)
  for (const f of table.fields) if (f.via) names.set(-await tableOid(db, cat, f.via.table), f.name)
  return names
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
export class RowHistory {
  readonly #db: Db
  readonly #secrets: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom row history')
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
    const kept = entries.flatMap(({ id, action, was, before, after }) => {
      const changes: Change[] = action !== 'update' ? [] : fields
        .map((f) => ({ attnum: attnums.get(f.name)!, before: before!.values[f.name] ?? null, after: after!.values[f.name] ?? null }))
        .filter((c) => c.before !== c.after)
      return action === 'update' && !changes.length ? [] : [{ id, action, was, payload: this.#secrets.encrypt(JSON.stringify(changes), owner.database) }]
    })
    for (const { id, was } of kept) {
      if (was !== undefined && was !== id) {
        await this.#db.query('update tabloom.history set row_id = $1 where database_id = $2 and table_oid = $3 and row_id = $4', [id, owner.database, oid, was])
      }
    }
    const { rows } = await this.#db.query<{ id: string }>(
      `insert into tabloom.history (database_id, user_id, table_oid, via, row_id, action, payload)
       select $1, $2, $3, $7, * from unnest($4::text[], $5::text[], $6::bytea[]) returning id::text`,
      [owner.database, owner.user, oid, kept.map((k) => k.id), kept.map((k) => k.action), kept.map((k) => k.payload), via])
    return rows.map((r) => r.id)
  }

  /** 記下一次匯入。db 是建立表格時的交易，那時整個一起成功或失敗。 */
  async saveImport(tx: Db, cat: Catalog, table: Table, { file, added, edits }: Batch, owner: Owner, db = this.#db): Promise<string[]> {
    if (!added.length && !edits.length) return []
    const payload = this.#secrets.encrypt(JSON.stringify({ file, added: pack(added), edits: pack(edits) }), owner.database)
    const { rows } = await db.query<{ id: string }>(
      `insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload) values ($1, $2, $3, $4, $5, $6) returning id::text`,
      [owner.database, owner.user, await tableOid(tx, cat, table), WHOLE, IMPORT, payload])
    return rows.map((r) => r.id)
  }

  /** 最近匯入的檔案，最新的在前面。 */
  async #batches(target: Db, cat: Catalog, table: Table, database: string, limit: number | null, only?: string, since?: string) {
    const { rows } = await this.#db.query<{ id: string; at: string; by: string; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 and h.action = $4 and ($6::text is null or h.id::text = $6) and ($7::timestamptz is null or h.at >= $7) order by h.id desc limit $5`,
      [database, await tableOid(target, cat, table), WHOLE, IMPORT, limit, only ?? null, since ?? null])
    return rows.flatMap(({ payload, ...r }) => {
      try {
        return [{ ...r, ...JSON.parse(this.#secrets.decrypt(payload, database)) as { file: string; added: Packed; edits: Packed } }]
      } catch {
        return []
      }
    })
  }

  /** 最近匯入了哪些檔案。讀取者一筆都看不到的，連檔名也不列出來。 */
  async imports(target: Db, cat: Catalog, table: Table, database: string): Promise<{ imports: TableImport[]; /** 改到的內容記在哪幾筆紀錄，不必再逐筆列出。 */ edits: string[] }> {
    const all = await this.#batches(target, cat, table, database, 10)
    const imports: TableImport[] = []
    for (const b of all) {
      const ids = await present(target, cat, table, unpack(b.added))
      const named = new Map((await getRows(target, cat, table, ids.slice(0, FEW))).map((r) => [r.id, r]))
      const edits = await this.#edits(target, cat, table, database, await this.#updates(b.edits))
      if (!ids.length && !edits.length) continue
      imports.push({ id: b.id, at: b.at, by: b.by, file: b.file, added: ids.length, names: ids.slice(0, FEW).map((row) => ({ row, name: named.has(row) ? nameOf(table, named.get(row)!) : null })), updated: new Set(edits.map((e) => e.row)).size, edits: edits.slice(0, 300) })
    }
    return { imports, edits: all.flatMap((b) => unpack(b.edits)) }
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
    const added = batch ? await present(target, cat, table, unpack(batch.added)) : []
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

  async forget(ids: string[]) {
    if (ids.length) await this.#db.query('delete from tabloom.history where id = any($1)', [ids])
  }

  async list(target: Db, cat: Catalog, table: Table, id: string, database: string): Promise<HistoryEntry[]> {
    // 讀得到這筆資料的人，才讀得到它的紀錄。
    const row = await getRow(target, cat, table, id)
    const batches = await this.#batches(target, cat, table, database, 50)
    const { rows } = await this.#db.query<{ id: string; at: string; by: string; via: string | null; action: HistoryEntry['action']; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.action, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 order by h.id desc limit 100`,
      [database, await tableOid(target, cat, table), id])
    const read = await this.#read(target, cat, table, database, rows)
    const entries = rows.flatMap(({ payload: _, ...entry }, i): HistoryEntry[] => {
      const file = batches.find((b) => holds(b.edits, entry.id))?.file
      return entry.action === 'update' && !read[i]!.length ? [] : [{ ...entry, ...(file !== undefined && { file }), changes: read[i]! }]
    })
    const came = batches.filter((b) => holds(b.added, id)).map((b): HistoryEntry => ({ id: b.id, at: b.at, by: b.by, via: null, file: b.file, action: 'insert', changes: [] }))
    const wide = await this.#wide(target, cat, table, row, database)
    return [...entries, ...came, ...wide].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1)).slice(0, 100)
  }

  /** 明細表的這一筆，在寬表那一格改過什麼；寬表和那一列也要讀得到才列。 */
  async #wide(target: Db, cat: Catalog, table: Table, row: Row, database: string): Promise<HistoryEntry[]> {
    const found: HistoryEntry[] = []
    for (const from of cat.tables) for (const f of from.fields) {
      if (f.cell?.table !== table.name || row.values[f.cell.by] !== f.cell.at) continue
      const id = row.values[f.cell.link]
      if (id == null || !(await getRows(target, cat, from, [String(id)])).length) continue
      const { rows } = await this.#db.query<{ id: string; at: string; by: string; via: string | null; action: HistoryEntry['action']; payload: Buffer }>(
        `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.action, h.payload
           from tabloom.history h join tabloom.users u on u.id = h.user_id
          where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 and h.action = 'update' order by h.id desc limit 300`,
        [database, await tableOid(target, cat, from), String(id)])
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
    const seen = rows.filter((r) => found.has(r.row))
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
    return rows.flatMap((r) => { const row = found.get(r.row); return row ? [{ ...r, name: nameOf(table, row) }] : [] })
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

  /** 上次看過之後，別人在能修改的表格裡改了什麼。第一次來時看最近七天。 */
  async news(target: Db, cat: Catalog, owner: Owner): Promise<News> {
    const { rows: [when] } = await this.#db.query<{ since: string; at: string }>(
      `select to_json(coalesce((select at from tabloom.seen where database_id = $1 and user_id = $2), now() - interval '7 days')) #>> '{}' as since, to_json(now()) #>> '{}' as at`, [owner.database, owner.user])
    // 沒有人改過的表格不必逐張去查。
    const { rows } = await this.#db.query<{ oid: string }>('select distinct table_oid::text as oid from tabloom.history where database_id = $1 and user_id <> $2 and at > $3', [owner.database, owner.user, when!.since])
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
    const edits = rows.map(({ payload }) => this.#open(payload, database).flatMap(({ attnum, before, after }): FieldEdit[] => {
      const field = table.fields.find((f) => f.name === names.get(attnum))
      return field ? [{ field: field.name, before, after, labels: {} }] : []
    }))

    await nameLinks(target, cat, table, edits.flat())
    return edits.map((e) => e.filter((c) => c.before !== c.after))
  }

  #open(payload: Buffer, database: string): Change[] {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, database))
    } catch {
      return []
    }
  }
}
