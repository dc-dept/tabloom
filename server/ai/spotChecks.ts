// 拿了名單的系統，每天回報一次看的情況；這裡核對它有沒有照名單，有問題就提醒負責的人。
// 只收統計與異常，不收誰看了什麼；要查是誰，由負責的人到那個系統查。
import type { SpotCheck, SpotFound, SpotReport } from '../../shared/ai/integration.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Catalog } from '../table/catalog.ts'

/** 用 applyOnce 執行，要在建立設定表之後。 */
export const SPOT_CHECKS = `
    -- 每把查詢金鑰一天一列：那天有沒有拿名單，以及它回報的情況。key_id 不連過去，金鑰刪掉之後紀錄仍然留著。
    create table if not exists tabloom.spot_checks (
      database_id bigint not null references tabloom.databases on delete cascade,
      key_id bigint not null,
      day date not null,
      listed boolean not null default false,
      report jsonb,
      found jsonb,
      at timestamptz,
      primary key (database_id, key_id, day)
    );
`

/** 拿名單之後過了兩天還沒有回報，才算沒有回報：前一天的本來就是隔天才送。 */
const LATE = 2
/** 這幾天都沒有拿名單的，當作沒有在用，不提醒。 */
const IDLE = 7
const DAY = 86_400_000

/**
 * 核對一份回報。cat 是這把金鑰現在看得到的，機密的欄位不在裡面。
 * 收回權限到對方重讀之間最多差一分鐘，剛好在這時回報的會多提醒一次，隔天就好了。
 */
export function checkReport(cat: Catalog, { tables, outside }: SpotReport): SpotFound[] {
  return [
    ...outside.filter((o) => o.count > 0).map((o) => ({ why: 'outside' as const, table: o.name, count: o.count })),
    ...tables.flatMap((t): SpotFound[] => {
      const at = cat.tables.find((x) => x.name === t.name)
      if (!at) return [{ why: 'table', table: t.name }]
      const kept = [...new Set(t.fields)].filter((f) => !at.fields.some((x) => x.name === f) && !at.masked?.some((m) => m.name === f)), sealed = kept.filter((f) => at.withheld?.includes(f)), rest = kept.filter((f) => !sealed.includes(f))
      return [...(sealed.length ? [{ why: 'sealed' as const, table: t.name, fields: sealed }] : []), ...(rest.length ? [{ why: 'field' as const, table: t.name, fields: rest }] : [])]
    }),
  ]
}

/** 說給對方的程式聽，它自己就能先改。 */
const SAY: Record<SpotFound['why'], (f: SpotFound) => string> = {
  outside: (f) => `「${f.table}」有 ${f.count} 次給不在名單上的人看，請照名單擋下。`,
  sealed: (f) => `「${f.table}」還存著機密的${names(f)}，請刪掉。`,
  field: (f) => `「${f.table}」還存著沒有開放的${names(f)}，請刪掉。`,
  table: (f) => `「${f.table}」沒有開放給這把金鑰，請把存著的刪掉。`,
}
const names = (f: SpotFound) => (f.fields ?? []).map((n) => `「${n}」`).join('、')

export class SpotChecks {
  readonly #db: Db
  /** 今天已經記過拿名單的金鑰，不必每次都寫。 */
  readonly #listed = new Map<string, string>()
  constructor(db: Db) { this.#db = db }

  async listed(database: string, key: string) {
    const today = new Date().toISOString().slice(0, 10), at = `${database} ${key}`
    if (this.#listed.get(at) === today) return
    await this.#db.query(`insert into tabloom.spot_checks (database_id, key_id, day, listed) values ($1, $2, current_date, true) on conflict (database_id, key_id, day) do update set listed = true`, [database, key])
    this.#listed.set(at, today)
  }

  /** 同一天重送就換成新的。 */
  async report(database: string, key: string, cat: Catalog, { day, tables, outside }: SpotReport) {
    const apart = Math.round((Date.parse(day) - Date.parse(new Date().toISOString().slice(0, 10))) / DAY)
    if (!(apart <= 1 && apart >= -IDLE)) throw new UserError(`day 要寫最近 ${IDLE} 天以內的日期，例如 2027-01-31。`)
    const twice = [tables, outside].some((list) => new Set(list.map((t) => t.name)).size !== list.length)
    if (twice) throw new UserError('同一張表只能寫一次。')
    const found = checkReport(cat, { day, tables, outside })
    await this.#db.query(
      `insert into tabloom.spot_checks (database_id, key_id, day, report, found, at) values ($1, $2, $3, $4, $5, now())
       on conflict (database_id, key_id, day) do update set report = excluded.report, found = excluded.found, at = excluded.at`, [database, key, day, { tables, outside }, JSON.stringify(found)])
    return { ok: found.length === 0, problems: found.map((f) => SAY[f.why](f)) }
  }

  /** 每把拿過名單的金鑰，最近一次回報的結果。 */
  async recent(database: string): Promise<Map<string, SpotCheck>> {
    const { rows } = await this.#db.query<{ key: string; day: string | null; report: Pick<SpotReport, 'tables'> | null; found: SpotFound[] | null; late: boolean }>(
      `select s.key, l.day::text as day, l.report, l.found,
              s.used >= current_date - ${IDLE} and s.since <= current_date - ${LATE} and coalesce(l.day, '-infinity') < current_date - ${LATE} as late
         from (select key_id::text as key, min(day) filter (where listed) as since, max(day) filter (where listed) as used from tabloom.spot_checks where database_id = $1 and day > current_date - 30 group by 1) s
         left join lateral (select day, report, found from tabloom.spot_checks c where c.database_id = $1 and c.key_id::text = s.key and c.report is not null order by c.day desc limit 1) l on true`, [database])
    return new Map(rows.map((r) => [r.key, { day: r.day, tables: (r.report?.tables ?? []).map(({ name, people, rows }) => ({ name, people, rows })), found: r.found ?? [], late: !!r.late }]))
  }

  async purge() { await this.#db.query('delete from tabloom.spot_checks where day < current_date - 365') }
}
