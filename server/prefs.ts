import type { DiagramPlaces } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import type { Owner } from './trash.ts'

/** 每個人最多記幾件「先不要」；更早的會再問一次。 */
const MAX_DECLINED = 500
const DECLINED = 'declined:', DIAGRAM = 'diagram', WEEKLY = 'weekly'

/** 每個人自己的習慣，換一台電腦也一樣。只存表格的編號與欄位名稱，不存資料。 */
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
    await this.#db.query(`delete from tabloom.prefs where database_id = $1 and user_id = $2 and key in (
      select key from tabloom.prefs where database_id = $1 and user_id = $2 and starts_with(key, '${DECLINED}') order by at desc offset ${MAX_DECLINED})`, [owner.database, owner.user])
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

  /** 用編號記，改名後位置還在。 */
  async #oids(target: Db, cat: Catalog) {
    const { rows } = await target.query<{ oid: string; n: number }>('select r::regclass::oid::text as oid, n::int as n from unnest($1::text[]) with ordinality u(r, n)', [cat.tables.map((t) => cat.ref(t))])
    return new Map(rows.map((r) => [cat.tables[r.n - 1]!.name, r.oid]))
  }
}
