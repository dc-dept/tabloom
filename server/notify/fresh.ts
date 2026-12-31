import { createHmac, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Freshness } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'

/** 同一個資料庫的人共用結果，人再多也只隔這麼久問一次。 */
const SHARE = 3000
/** 每個人看得到哪些表、會帶出哪些表，隔這麼久重新讀。 */
const KEEP = 60_000

/** 一個人看得到這張表的什麼。 */
export interface Sight {
  /** 會帶出內容的表，包含它自己。 */
  reads: string[]
  fields: ReadonlySet<string>
  /** 有些列可能看不到，要問資料庫才知道。 */
  limited: boolean
  key: { name: string; type: string } | null
}
export type Load = () => Promise<{ target: pg.Pool; cat: Catalog }>

type State = Map<string, { data: string; shape: string }>

/**
 * 看表格有沒有改過，不必讀內容。PostgreSQL 自己會數每張表改了幾筆，所以其他程式改的也算；
 * 但它最多晚十秒才更新，所以經由 tabloom 改的會請它馬上更新（db.ts 的 transaction），這裡也馬上重新讀。
 */
export class Fresh {
  // 用亂數的金鑰打散，看不出表格實際改了幾筆：可能有他看不到的資料。
  readonly #key = randomBytes(32)
  readonly #states = new Map<string, { at: number; state: Promise<State> }>()
  readonly #signs = new Map<string, number>()
  readonly #related = new Map<string, { at: number; db: string; asked: Set<string>; tables: Promise<Map<string, Sight>> }>()

  /** 經由 tabloom 改過：下一次問要重新讀。改一次記號只變一次，畫面才不會多更新一次。
   *  加了表格或欄位時，會帶出哪些表也要重新讀，不然之後才讀到，會說成別人改的。 */
  touch(db: string, shape = false) {
    this.#states.delete(db)
    if (shape) for (const [k, v] of this.#related) if (v.db === db) this.#related.delete(k)
  }

  /** 貼了、改了或拿掉告示：不在 PostgreSQL 的表格上，所以自己記，開著這張表的人才會馬上看到。 */
  signed(db: string, table: string) { const key = JSON.stringify([db, table]); this.#signs.set(key, (this.#signs.get(key) ?? 0) + 1) }

  /** 改了誰看得到什麼，或改了結構：馬上重新讀；沒有寫是哪個資料庫時，全部都重新讀。 */
  forget(db?: string) { if (db === undefined) return this.#related.clear(); for (const key of this.#related.keys()) if ((JSON.parse(key) as string[])[0] === db) this.#related.delete(key) }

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

  /** 他看得到的每張表。 */
  async sights(db: string, user: string, names: string[], load: Load) {
    const now = Date.now(), key = JSON.stringify([db, user]), known = this.#related.get(key)
    if (known && known.at > now - KEEP) {
      const tables = await known.tables
      // 剛建立或剛改名的表格還不在裡面，要重新讀；剛讀過還是沒有的，就是他看不到。
      if (names.every((n) => tables.has(n) || (known.at > now - SHARE && known.asked.has(n)))) return tables
    }
    for (const [k, v] of this.#related) if (v.at <= now - KEEP) this.#related.delete(k)
    const tables = load().then(async ({ target, cat }) => {
      const { rows } = await target.query<{ name: string }>(
        `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p') and row_security_active(c.oid)`, [cat.schema])
      const limited = new Set(rows.map((r) => r.name))
      // 統計與帶出來的內容可能隔好幾層，最底下那張改了，上面也要跟著變。
      const near = new Map(cat.tables.map((t) => [t.name, [t.name, ...t.fields.flatMap((f) => [f.linkTable, f.rollup?.table, f.cell?.table].filter((x) => x !== undefined && x !== null))]]))
      const far = new Set(cat.tables.filter((t) => t.fields.some((f) => f.rollup || f.lookup)).map((t) => t.name))
      return new Map(cat.tables.map((t): [string, Sight] => {
        const reads = new Set(near.get(t.name))
        for (const x of reads) if (far.has(x)) for (const y of near.get(x) ?? []) reads.add(y)
        return [t.name, {
          reads: [...reads], fields: new Set(t.fields.map((f) => f.name)), limited: !!t.limit || limited.has(t.name),
          key: t.primaryKey === null ? null : { name: t.primaryKey, type: cat.field(t, t.primaryKey).pgType },
        }]
      }))
    })
    this.#related.set(key, { at: now, db, asked: new Set([...(known && known.at > now - SHARE ? known.asked : []), ...names]), tables })
    tables.catch(() => { if (this.#related.get(key)?.tables === tables) this.#related.delete(key) })
    return tables
  }

  /** 看不到的表格略過。 */
  async read(db: string, user: string, names: string[], load: Load, connect: () => Promise<{ pool: pg.Pool; schema: string }>): Promise<Freshness> {
    const [tables, state] = await Promise.all([this.sights(db, user, names, load), this.#state(db, connect)])
    const seen = [...new Set(names.flatMap((n) => tables.get(n)?.reads ?? []))].toSorted()
    const mark = (parts: unknown) => createHmac('sha256', this.#key).update(JSON.stringify([user, parts])).digest('base64url').slice(0, 16)
    return {
      data: mark(seen.map((n) => [n, state.get(n)?.data])),
      shape: mark(seen.map((n) => [n, state.get(n)?.shape, this.#signs.get(JSON.stringify([db, n]))])),
    }
  }
}
