// 給出去的資料：每把金鑰哪一天拿了哪張表、幾次、幾筆。只記數量，不記內容。
// 先記在記憶體，每分鐘寫一次；直接連資料庫的帳號不經過這裡，所以記不到。
import { TOOK_DAYS, type Took } from '../../shared/ai/integration.ts'
import type { Db } from '../db.ts'

/** 用 applyOnce 執行，要在建立設定表之後。 */
export const HANDOUTS = `
    -- kind 是 read 或 write，link_id 是那一把金鑰；金鑰刪掉之後紀錄仍然留著，所以不連過去。
    create table if not exists tabloom.handouts (
      database_id bigint not null references tabloom.databases on delete cascade,
      kind text not null,
      link_id bigint not null,
      day date not null,
      table_name text not null,
      times int not null,
      rows bigint not null,
      primary key (database_id, kind, link_id, day, table_name)
    );
`

export type KeyKind = 'read' | 'write'
interface Given { database: string; kind: KeyKind; id: string; table: string; times: number; rows: number }

/** 一次回答裡有幾筆資料。合計、分組與算好的數字不是一筆一筆的資料，算 0 筆、只算一次。 */
export function rowsIn(answer: unknown): number {
  if (typeof answer !== 'object' || answer === null) return 0
  const a = answer as Record<string, unknown>, list = [a.rows, a.lowest, a.topmost].find(Array.isArray)
  return list ? list.length : 'values' in a ? 1 : 0
}

export class Handouts {
  readonly #db: Db
  #given = new Map<string, Given>()
  constructor(db: Db) { this.#db = db }

  /** tables 是這次用到的表，第一張是問的那張，筆數算在它上面；其他是連過去帶出來的。 */
  gave(database: string, kind: KeyKind, id: string, tables: string[], answer: unknown) {
    for (const [i, table] of tables.entries()) {
      const key = JSON.stringify([database, kind, id, table]), now = this.#given.get(key) ?? { database, kind, id, table, times: 0, rows: 0 }
      now.times++
      if (i === 0) now.rows += rowsIn(answer)
      this.#given.set(key, now)
    }
  }

  async flush() {
    const given = [...this.#given.values()]
    this.#given = new Map()
    for (const [i, g] of given.entries()) try {
      await this.#db.query(
        `insert into tabloom.handouts as h (database_id, kind, link_id, day, table_name, times, rows) select id, $2, $3, current_date, $4, $5, $6 from tabloom.databases where id = $1
         on conflict (database_id, kind, link_id, day, table_name) do update set times = h.times + excluded.times, rows = h.rows + excluded.rows`, [g.database, g.kind, g.id, g.table, g.times, g.rows])
    } catch (e) {
      // 寫不進去的放回去，下一分鐘再寫；稽核的紀錄不能悄悄不見。
      for (const left of given.slice(i)) {
        const key = JSON.stringify([left.database, left.kind, left.id, left.table]), now = this.#given.get(key)
        this.#given.set(key, now ? { ...now, times: now.times + left.times, rows: now.rows + left.rows } : left)
      }
      throw e
    }
  }

  /** 最近一段時間每把金鑰拿了什麼，拿最多的在前面。 */
  async recent(database: string): Promise<Map<string, Took[]>> {
    await this.flush()
    const { rows } = await this.#db.query<Took & { key: string }>(
      `select kind || ' ' || link_id as key, table_name as table, sum(times)::int as times, sum(rows)::float8 as rows from tabloom.handouts
        where database_id = $1 and day > current_date - $2::int group by 1, 2 order by 4 desc, 3 desc, 2`, [database, TOOK_DAYS])
    const found = new Map<string, Took[]>()
    for (const { key, ...took } of rows) found.set(key, [...found.get(key) ?? [], took])
    return found
  }

  async purge() { await this.#db.query(`delete from tabloom.handouts where day < current_date - 365`) }
}
