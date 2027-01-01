import type pg from 'pg'
import { periodOf, yearIn } from '../../shared/table/spread.ts'
import { emptyTidied, tidyText, type AskWhy } from '../../shared/table/tidied.ts'
import { formulaFields, type SpreadSuggestion, type Table } from '../../shared/types.ts'
import { keepDeciding } from '../access/deciding.ts'
import { importantTables, syncGates } from '../access/gates.ts'
import { keepColumns } from '../access/limits.ts'
import { keepers } from '../care/care.ts'
import type { Databases } from '../database/databases.ts'
import { quote, restructure, transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { DryRun } from '../formats.ts'
import type { Message } from '../notify/deliver.ts'
import type { RowHistory } from '../row/history.ts'
import { valueExpr } from '../row/rows.ts'
import { tableOid } from '../row/trash.ts'
import { Catalog } from './catalog.ts'
import { findUses } from './impact.ts'
import type { Meta } from './meta.ts'
import { proposeMonths, spreadTable } from './spread.ts'

// 「1月、2月、3月…」各一欄的表，由系統找出來，改成一格存一筆，再告訴負責的人（使用者決定，2027-01-01）。
// 填寫的畫面不變，也隨時能改回來。只有確定不會弄壞別的東西才自己改；拿不準的先問負責的人，不動資料。

/** 超過這麼多格要鎖住表格太久，先問。 */
const MAX_CELLS = 300_000
/** 現在改不了的（例如有算式用到），過幾天再看一次。 */
const AGAIN_DAYS = 7
/** 改存之後照樣能用的用法；其他的（圖表、自動化、表單…）先問。 */
const SAFE = new Set(['filter', 'sort', 'total', 'color'])

/** 名稱和日期對得起來：寫得出年份，而且一個接一個。 */
function sure({ columns, unit, dated }: SpreadSuggestion, table: Table): AskWhy | null {
  const written = columns.every((c) => periodOf(c.field)?.dated || /^\d{4}/.test(periodOf(c.field)?.at ?? ''))
  if (!written) {
    // 年份是從表名來的：表名寫了兩個年份，或月份不是從小排到大（例如四月開始的會計年度），就不能替他決定。
    const rest = table.name.normalize('NFKC').replace(String(yearIn(table.name)), '')
    if (!dated || yearIn(rest) !== null || /[~～至到\-–/]\s*\d{2,4}(?!\d)/.test(rest)) return 'year'
  }
  for (const measure of new Set(columns.map((c) => c.measure))) {
    const at = columns.filter((c) => c.measure === measure).map((c) => c.at)
    if (at.some((a, i) => i > 0 && a <= at[i - 1]!)) return written ? 'guess' : 'year'
    const step = (a: string) => (unit === 'month' ? Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)) : unit === 'quarter' ? Number(a.slice(0, 4)) * 4 + Number(/第(\d)季/.exec(a)?.[1]) : unit === 'year' ? Number(a) : null)
    if (at.some((a, i) => i > 0 && step(a) !== null && step(a)! - step(at[i - 1]!)! !== 1)) return 'guess'
  }
  return null
}

/** 每一格的內容合成一個代碼，改存前後要一模一樣。 */
async function fingerprint(tx: Db, cat: Catalog, table: Table, names: string[]) {
  const cells = names.map((n) => `nullif((${valueExpr(cat, table, cat.field(table, n), 'r')})::text, '')`)
  const { rows: [r] } = await tx.query<{ mark: string | null }>(
    `select count(*) || ' ' || coalesce(md5(string_agg(md5(r.${quote(table.primaryKey!)}::text || jsonb_build_array(${cells.join(', ')})::text), '' order by r.${quote(table.primaryKey!)})), '') as mark from ${cat.ref(table)} r`)
  return r!.mark
}

/** 要告訴誰哪一張表。 */
interface News { to: string; name: string; fields: string[]; why: AskWhy | null }

interface Deps {
  pool: pg.Pool
  databases: Databases
  metaOf: (settings: Db, db: string, user: string) => Meta
  history: RowHistory
  touch: (db: string) => void
  /** 寄信告訴負責的人；沒有郵件伺服器時只在畫面上說。 */
  tell: (db: string, people: string[], message: Message) => Promise<unknown>
  link: (db: string, table: string) => string
}

export class TidyWide {
  readonly #deps: Deps
  constructor(deps: Deps) { this.#deps = deps }

  /** 每小時一次，看過全部的資料庫。 */
  async sweep() {
    const { rows } = await this.#deps.pool.query<{ id: string }>(`select id::text from tabloom.databases where state = 'active' order by tabloom.databases.id`)
    for (const { id } of rows) await this.#sweepOne(id).catch((e: Error) => console.error(`沒有檢查完要整理的寬表：${e.message}`))
  }

  async #sweepOne(db: string) {
    const { databases, pool, metaOf } = this.#deps
    const { pool: target, schema, user } = await databases.manager(db)
    const cat = await Catalog.load(target, schema, metaOf(pool, db, user))
    const news: News[] = []
    for (const table of cat.tables) if (periodsIn(table)) await this.#one(db, table.name, false).then((n) => { if (n) news.push(n) }, (e: Error) => console.error(`有一張寬表沒有檢查完：${e.message}`))
    // 一個人一封，不管有幾張表。寄信慢或寄不出去，都不擋下一個資料庫。
    for (const to of new Set(news.map((n) => n.to))) {
      const mine = news.filter((n) => n.to === to), { name } = mine[0]!
      this.#deps.tell(db, [to], { ...tidyText(mine), link: { text: '打開這張表', url: this.#deps.link(db, name) } }).catch((e: Error) => console.error(`沒有寄出通知：${e.message}`))
    }
  }

  /** 剛建立或匯入的表：確定的當場就改，拿不準的由畫面上的建議問。沒做成不影響建立。 */
  async fresh(db: string, name: string) {
    await this.#one(db, name, true).catch((e: Error) => console.error(`剛建立的寬表沒有整理：${e.message}`))
  }

  async #one(db: string, name: string, made: boolean): Promise<News | null> {
    const { databases, pool, metaOf, touch } = this.#deps
    if (databases.isFrozen(db)) return null
    const { pool: target, schema, user } = await databases.manager(db)
    const open = (tx: Db, settings: Db) => Catalog.load(tx, schema, metaOf(settings, db, user))
    const cat = await open(target, pool), table = cat.tables.find((t) => t.name === name)
    if (!table || !periodsIn(table) || !table.primaryKey || table.archived || table.sampled || table.practice || cat.cellsIn(name).length || table.fields.some((f) => f.cell)) return null
    const was = (await cat.meta.tidied(name)) ?? emptyTidied
    if (was.state === 'left' || was.state === 'ask' || was.state === 'done' || (was.state === 'later' && Date.now() - Date.parse(was.at!) < AGAIN_DAYS * 86_400_000)) return null
    const spread = await proposeMonths(target, cat, table)
    if (!spread) return null
    const oid = await tableOid(target, cat, table), keeper = (await keepers(pool, db)).of(name, oid)
    const why = await this.#doubt(target, cat, table, spread, oid, user, made)
    // 剛建立的人還在看著這張表，畫面自己會問。
    if (why && made) return null
    const columns = spread.columns.map((c) => c.field)
    try {
      await transaction(pool, (settings) => restructure(target, async (tx) => {
        const now = await open(tx, settings), at = now.table(name)
        const before = await fingerprint(tx, now, at, columns)
        await keepDeciding(tx, now, () => keepColumns(tx, now, () => open(tx, settings), async () => {
          const detail = await spreadTable(tx, now, at, spread, spread.name, { keepTotals: true })
          const { rows: [m] } = await settings.query<{ user: string }>('select user_id::text as user from tabloom.managers where database_id = $1 and table_name = $2 and table_oid = $3', [db, name, oid])
          if (m) await now.meta.addManager(detail, await tableOid(tx, now, detail), m.user)
        }))
        await syncGates(tx, settings, db, schema)
        const after = await open(tx, settings)
        if (await fingerprint(tx, after, after.table(name), columns) !== before) throw new UserError('改存之後的內容和原本的不一樣，所以沒有改。', 409)
        // 要先問的，試做一次就還原，確定負責的人按下去做得到。
        if (why) throw new DryRun()
        await now.meta.saveTidied(name, { state: 'done', at: new Date().toISOString(), to: keeper.id })
      }))
    } catch (e) {
      if (!(e instanceof DryRun)) {
        // 有人正在用，下一次再看；有東西擋著的，問了也按不下去，過幾天再看。
        if (!(e instanceof UserError) && (e as { code?: string }).code !== '2BP01') throw e
        await cat.meta.saveTidied(name, { state: 'later', at: new Date().toISOString() })
        return null
      }
      await cat.meta.saveTidied(name, { state: 'ask', at: new Date().toISOString(), to: keeper.id, why: why! })
    }
    touch(db)
    return { to: keeper.id, name, fields: columns, why }
  }

  /** 為什麼不能自己改；null 是可以。 */
  async #doubt(target: Db, cat: Catalog, table: Table, spread: SpreadSuggestion, oid: number, user: string, made: boolean): Promise<AskWhy | null> {
    const { pool } = this.#deps, db = cat.meta.database
    if ((await importantTables(pool, db)).has(table.name)) return 'important'
    const fields = spread.columns.map((c) => cat.field(table, c.field)), names = new Set(fields.map((f) => f.name))
    const doubt = sure(spread, table)
    if (doubt) return doubt
    // 換回來時類型要和原本的一樣；還沒填過的月份，匯入時會被當成文字，跟著其他月份就好。
    for (const { measure } of spread.values) {
      const same = spread.columns.filter((c) => c.measure === measure).map((c) => cat.field(table, c.field)), numbers = same.filter((f) => f.kind === 'number')
      if (new Set((numbers.length ? numbers : same).map((f) => f.pgType)).size > 1) return 'guess'
    }
    if (fields.some((f) => f.kind === 'checkbox')) return 'guess'
    if (fields.some((f) => f.note)) return 'note'
    if (table.sets.some((s) => s.parts.some((p) => names.has(p.field))) || table.fields.some((f) => f.formula && formulaFields(f.formula).some((n) => names.has(n)))
      || (await cat.meta.projections()).some((p) => p.table === table.name && (names.has(p.field) || p.outputs.some((o) => names.has(o.name))))) return 'used'
    for (const f of fields) {
      const { uses, unseen, blocked } = await findUses(pool, cat, cat, user, table, f)
      if (blocked || unseen.mine || unseen.other || uses.some((u) => !['view', 'base'].includes(u.kind) || u.sends || u.how.some((h) => !SAFE.has(h)))) return 'used'
    }
    if (await this.#outside(target, cat, table, oid, [...names], made)) return 'outside'
    const { rows: [n] } = await target.query<{ n: string }>(`select count(*) as n from ${cat.ref(table)}`)
    return Number(n!.n) * names.size > MAX_CELLS ? 'big' : null
  }

  /** 有沒有 tabloom 以外的東西可能直接讀寫這幾欄：它們用的是資料庫裡真的欄位，改存之後就找不到了。 */
  async #outside(target: Db, cat: Catalog, table: Table, oid: number, names: string[], made: boolean) {
    const { pool, history } = this.#deps, db = cat.meta.database
    const { rows: [on] } = await pool.query<{ programs: boolean; known: string[]; maker: boolean }>(
      `select exists (select from tabloom.accounts where database_id = $1) or exists (select from tabloom.program_tables where database_id = $1 and table_name = $2) or exists (select from tabloom.made_tables where database_id = $1 and table_name = $2) as programs,
              array(select username from tabloom.members where database_id = $1 and access is not null and username is not null union select username from tabloom.shares where database_id = $1 union select username from tabloom.keys where database_id = $1) as known,
              exists (select from tabloom.managers where database_id = $1 and table_name = $2 and table_oid = $3) as maker`, [db, table.name, oid])
    if (on!.programs) return true
    const { rows: [has] } = await target.query<{ others: boolean; needed: boolean }>(
      `select c.relowner <> (select oid from pg_roles where rolname = current_user) or c.relkind <> 'r'
                or exists (select from aclexplode(c.relacl) x left join pg_roles r on r.oid = x.grantee where x.grantee <> c.relowner and (r.rolname is null or r.rolname <> all($2::name[]))) as others,
              exists (select from pg_depend d join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid where d.refclassid = 'pg_class'::regclass and d.refobjid = c.oid and a.attname = any($3::name[])) as needed
         from pg_class c where c.oid = $1`, [oid, on!.known, names])
    if (has!.others || has!.needed) return true
    if (made || on!.maker) return false
    // 每一筆都是經過 tabloom 加進來的，才知道沒有別的程式在寫這張表。
    const { rows } = await target.query<{ id: string }>(`select ${quote(table.primaryKey!)}::text as id from ${cat.ref(table)}`)
    return !rows.length || !await history.broughtAll(db, oid, rows.map((r) => r.id))
  }
}

/** 先只看名稱，不查資料，沒有攤開欄位的表馬上略過。週次與星期幾本來就是固定的幾欄，不會越來越寬，不主動提。 */
const periodsIn = (table: Table) => table.fields.filter((f) => { const p = !f.primaryKey && !f.cell ? periodOf(f.name) : null; return p && p.unit !== 'week' && p.unit !== 'weekday' }).length >= 3
