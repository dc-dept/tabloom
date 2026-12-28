import { createHmac, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Freshness } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'

/** 同一個資料庫的人共用結果，人再多也只隔這麼久問一次。 */
const SHARE = 3000
/** 每個人看得到哪些表、會帶出哪些表，隔這麼久重新讀。 */
const KEEP = 60_000

type State = Map<string, { data: string; shape: string }>

/**
 * 看表格有沒有改過，不必讀內容。PostgreSQL 自己會數每張表改了幾筆，所以其他程式改的也算；
 * 但它最多晚十秒才更新，經由 tabloom 改的另外記，馬上就知道。
 */
export class Fresh {
  // 用亂數的金鑰打散，看不出表格實際改了幾筆：可能有他看不到的資料。
  readonly #key = randomBytes(32)
  readonly #states = new Map<string, { at: number; state: Promise<State> }>()
  readonly #related = new Map<string, { at: number; tables: Promise<Map<string, string[]>> }>()
  readonly #touched = new Map<string, number>()

  /** 經由 tabloom 改過這張表。 */
  touch(db: string, table: string) {
    const key = JSON.stringify([db, table])
    this.#touched.set(key, (this.#touched.get(key) ?? 0) + 1)
  }

  #state(db: string, connect: () => Promise<{ pool: pg.Pool; schema: string }>) {
    const now = Date.now(), known = this.#states.get(db)
    if (known && known.at > now - SHARE) return known.state
    const state = connect().then(async ({ pool, schema }) => {
      const { rows } = await pool.query<{ name: string; data: string; shape: string }>(
        `select c.relname as name, c.xmin::text as shape,
                (select string_agg(concat_ws(' ', pg_relation_filenode(p.oid), pg_stat_get_tuples_inserted(p.oid), pg_stat_get_tuples_updated(p.oid), pg_stat_get_tuples_deleted(p.oid)), ',' order by p.oid)
                   from (select c.oid union select relid from pg_partition_tree(c.oid) where c.relkind = 'p') p(oid)) as data
           from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition`, [schema])
      return new Map(rows.map((r) => [r.name, r]))
    })
    this.#states.set(db, { at: now, state })
    // 沒讀到就不要留著，下一個人再試。
    state.catch(() => { if (this.#states.get(db)?.state === state) this.#states.delete(db) })
    return state
  }

  /** 每張表和它會帶出內容的表。只有他看得到的。 */
  async #tables(db: string, user: string, names: string[], load: () => Promise<Catalog>) {
    const now = Date.now(), key = JSON.stringify([db, user]), known = this.#related.get(key)
    if (known && known.at > now - KEEP) {
      const tables = await known.tables
      // 剛建立或剛改名的表格還不在裡面。
      if (known.at > now - SHARE || names.every((n) => tables.has(n))) return tables
    }
    for (const [k, v] of this.#related) if (v.at <= now - KEEP) this.#related.delete(k)
    const tables = load().then((cat) => new Map(cat.tables.map((t) =>
      [t.name, [...new Set([t.name, ...t.fields.flatMap((f) => [f.linkTable, f.rollup?.table, f.cell?.table].filter((x) => x !== undefined && x !== null))])]])))
    this.#related.set(key, { at: now, tables })
    tables.catch(() => { if (this.#related.get(key)?.tables === tables) this.#related.delete(key) })
    return tables
  }

  /** 看不到的表格略過。 */
  async read(db: string, user: string, names: string[], load: () => Promise<Catalog>, connect: () => Promise<{ pool: pg.Pool; schema: string }>): Promise<Freshness> {
    const [tables, state] = await Promise.all([this.#tables(db, user, names, load), this.#state(db, connect)])
    const seen = [...new Set(names.flatMap((n) => tables.get(n) ?? []))].toSorted()
    const mark = (parts: unknown) => createHmac('sha256', this.#key).update(JSON.stringify([user, parts])).digest('base64url').slice(0, 16)
    return {
      data: mark(seen.map((n) => [n, state.get(n)?.data, this.#touched.get(JSON.stringify([db, n])) ?? 0])),
      shape: mark(seen.map((n) => [n, state.get(n)?.shape])),
    }
  }
}
