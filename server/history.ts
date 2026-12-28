import type pg from 'pg'
import { splitMulti, type CellValue, type HistoryEntry, type Row, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { getRow, labelOf } from './rows.ts'
import { Secrets } from './secrets.ts'
import { columnNames, tableOid, type Owner } from './trash.ts'

const DAYS = 365

/** 一筆資料的一次變動；was 是主鍵被修改前的編號。 */
export interface Entry { id: string; action: HistoryEntry['action']; was?: string; before?: Row; after?: Row }

interface Change { attnum: number; before: CellValue; after: CellValue }

/** 欄位的編號，改名後不變。連到好幾筆的欄位沒有自己的編號，用配對表格的，並加上負號。 */
async function fieldKeys(db: Db, cat: Catalog, table: Table) {
  const names = await columnNames(db, cat.ref(table))
  for (const f of table.fields) if (f.via?.was) names.set(f.via.was, f.name)
  // 後面的優先：新的紀錄一律用配對表格的編號。
  for (const f of table.fields) if (f.via) names.set(-await tableOid(db, cat, f.via.table), f.name)
  return names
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
  async save(tx: pg.PoolClient, cat: Catalog, table: Table, entries: Entry[], owner: Owner): Promise<string[]> {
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
      `insert into tabloom.history (database_id, user_id, table_oid, row_id, action, payload)
       select $1, $2, $3, * from unnest($4::text[], $5::text[], $6::bytea[]) returning id::text`,
      [owner.database, owner.user, oid, kept.map((k) => k.id), kept.map((k) => k.action), kept.map((k) => k.payload)])
    return rows.map((r) => r.id)
  }

  async forget(ids: string[]) {
    if (ids.length) await this.#db.query('delete from tabloom.history where id = any($1)', [ids])
  }

  async list(target: Db, cat: Catalog, table: Table, id: string, database: string): Promise<HistoryEntry[]> {
    // 讀得到這筆資料的人，才讀得到它的紀錄。
    await getRow(target, cat, table, id)
    const { rows } = await this.#db.query<{ id: string; at: string; by: string; action: HistoryEntry['action']; payload: Buffer }>(
      `select h.id::text, to_json(h.at) #>> '{}' as at, u.email as by, h.action, h.payload
         from tabloom.history h join tabloom.users u on u.id = h.user_id
        where h.database_id = $1 and h.table_oid = $2 and h.row_id = $3 order by h.id desc limit 100`,
      [database, await tableOid(target, cat, table), id])
    const names = await fieldKeys(target, cat, table)
    const entries = rows.flatMap(({ payload, ...entry }): HistoryEntry[] => {
      const changes = this.#open(payload, database).flatMap(({ attnum, before, after }) => {
        const field = table.fields.find((f) => f.name === names.get(attnum))
        return field ? [{ field: field.name, before, after, labels: {} as Record<string, string | null> }] : []
      })
      return entry.action === 'update' && !changes.length ? [] : [{ ...entry, changes }]
    })

    // 連結對象的名稱用讀取者的權限現查，不保存。
    for (const f of table.fields) {
      const linked = f.kind === 'link' || f.via ? cat.tables.find((t) => t.name === f.linkTable) : undefined
      const changes = linked ? entries.flatMap((e) => e.changes.filter((c) => c.field === f.name)) : []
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
    return entries.map((e) => ({ ...e, changes: e.changes.filter((c) => c.before !== c.after) })).filter((e) => e.action !== 'update' || e.changes.length)
  }

  #open(payload: Buffer, database: string): Change[] {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, database))
    } catch {
      return []
    }
  }
}
