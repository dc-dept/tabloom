import type pg from 'pg'
import { splitMulti, type CellValue, type FieldEdit, type HistoryEntry, type News, type Row, type Table, type TableAdd, type TableEdit } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { codeField, getRow, getRows, labelOf } from './rows.ts'
import { Secrets } from './secrets.ts'
import { columnNames, tableOid, type Owner } from './trash.ts'

const DAYS = 365

/** 一筆資料的一次變動；was 是主鍵被修改前的編號。 */
export interface Entry { id: string; action: HistoryEntry['action']; was?: string; before?: Row; after?: Row }

interface Change { attnum: number; before: CellValue; after: CellValue }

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

  async forget(ids: string[]) {
    if (ids.length) await this.#db.query('delete from tabloom.history where id = any($1)', [ids])
  }

  async list(target: Db, cat: Catalog, table: Table, id: string, database: string): Promise<HistoryEntry[]> {
    // 讀得到這筆資料的人，才讀得到它的紀錄。
    const row = await getRow(target, cat, table, id)
    const { rows } = await this.#db.query<{ id: string; at: string; by: string; via: string | null; action: HistoryEntry['action']; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.action, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 order by h.id desc limit 100`,
      [database, await tableOid(target, cat, table), id])
    const read = await this.#read(target, cat, table, database, rows)
    const mine = rows.flatMap(({ payload: _, ...entry }, i): HistoryEntry[] => (entry.action === 'update' && !read[i]!.length ? [] : [{ ...entry, changes: read[i]! }]))
    const wide = await this.#wide(target, cat, table, row, database)
    return wide.length ? [...mine, ...wide].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1)).slice(0, 100) : mine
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
      found.push(...rows.flatMap(({ payload: _, ...entry }, i) => { const c = read[i]!.find((x) => x.field === f.name); return c ? [{ ...entry, changes: [{ ...c, field: f.cell!.value }] }] : [] }))
    }
    return found
  }

  /** 整張表最近改了什麼，最新的在前面。只列讀取者看得到、現在還在的資料。 */
  async recent(target: Db, cat: Catalog, table: Table, database: string, news?: { not: string; since: string }): Promise<TableEdit[]> {
    const { rows } = await this.#db.query<{ id: string; row: string; at: string; by: string; via: string | null; payload: Buffer }>(
      `select h.id::text, h.row_id as row, to_json(h.at) #>> '{}' as at, u.email as by, h.via, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.action = 'update' ${news ? 'and h.user_id <> $3 and h.at > $4' : ''} order by h.id desc limit 300`,
      [database, await tableOid(target, cat, table), ...(news ? [news.not, news.since] : [])])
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
