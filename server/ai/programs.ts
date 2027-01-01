import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { canBeUnique, canKeep, isBorrowed, KEY_DAYS, KEY_SOON, PROGRAM_TABLES, type CellValue, type Field, type MadeTable, type Me, type Program, type ProgramSettings, type ProgramTable, type Rule, type Table } from '../../shared/types.ts'
import { similarTables } from '../../shared/table/similar.ts'
import { PLAIN } from '../../shared/account/theme.ts'
import { whatFits, writeItems, type Item } from './assistant.ts'
import { keepers } from '../care/care.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { cast, convert, isText } from '../import/import.ts'
import { holdsAdd, valueExpr } from '../row/rows.ts'
import { createRule, filled, keyOf } from '../table/rules.ts'
import { tableOids } from '../row/trash.ts'

// 程式用的金鑰：RD 自己開，不必等人。用本人當下的權限，再減去沒有勾選的表格與欄位；
// 照不能重複的欄位認出同一筆，所以重送也不會變兩筆。改欄位、改權限一律沒有對應的功能。

const PREFIX = 'tabloom_app_'
export const newToken = () => PREFIX + randomBytes(32).toString('base64url')
export const hash = (token: string) => createHash('sha256').update(token).digest()
export const isProgramToken = (token: string) => token.startsWith(PREFIX)

/** 一個人一小時內最多用程式建幾張表。 */
const NEW_TABLES = 5
/** 一次最多幾筆。 */
export const MAX_ROWS = 200
/** 錯的地方最多列幾個。 */
const MAX_PROBLEMS = 100

const GONE = '找不到這把金鑰，可能已經刪除。'

/** 一把金鑰能寫的一張表。fields 是程式寫的名稱對到現在的名稱。 */
export interface Grant { table: string; match: string[]; fields: Record<string, string>; was: string[] }
export interface UsedProgram { id: string; name: string; database: string; me: Me; create: boolean; remove: boolean; tables: Grant[] }
interface Owner { database: string; user: string }

export interface Problem { row: number | null; field: string | null; message: string }
/** 一次說完所有要改的地方；這一批都沒有寫入。 */
export class ProblemsError extends UserError {
  readonly problems: Problem[]
  constructor(problems: Problem[], done = '寫入') {
    super(`${problems.length} 個地方要改，這一批都沒有${done}。`)
    this.problems = problems.toSorted((a, b) => (a.row ?? 0) - (b.row ?? 0)).slice(0, MAX_PROBLEMS)
  }
}

/** 欄位改名（to 有值）或刪除（to 是 null）之後，程式照原本的名稱仍然寫得進去。 */
export async function followPrograms(db: Db, database: string, table: string, from: string, to: string | null) {
  const { rows } = await db.query<{ id: string; match: string[]; fields: Record<string, string> }>(
    'select program_id::text as id, match, fields from tabloom.program_tables where database_id = $1 and table_name = $2', [database, table])
  for (const r of rows) {
    if (!Object.values(r.fields).includes(from)) continue
    const said = Object.entries(r.fields)
    const fields = Object.fromEntries(to === null ? said.filter(([, now]) => now !== from) : [...said.map(([k, now]) => [k, now === from ? to : now]), [from, to], [to, to]])
    // 少了認出同一筆的欄位就不能再寫，不然會認錯。
    const match = to !== null ? r.match.map((m) => (m === from ? to : m)) : r.match.includes(from) ? [] : r.match
    await db.query('update tabloom.program_tables set fields = $3, match = $4 where program_id = $1 and table_name = $2', [r.id, table, JSON.stringify(fields), match])
  }
}

export class Programs {
  readonly #db: pg.Pool
  constructor(db: pg.Pool) { this.#db = db }

  // ---- 金鑰 ----

  /** cat 是呼叫的人看得到的；看不到的表不列名稱。user 是 null 時列出每個人的，只有管理者能看。 */
  async list(database: string, user: string | null, cat: Catalog): Promise<Program[]> {
    const { rows } = await this.#db.query<Omit<Program, 'tables'> & { tables: Grant[]; user: string }>(
      `select p.id::text, p.name, p.can_create as create, p.can_delete as remove, to_json(p.used_at) #>> '{}' as "usedAt", to_json(p.expires_at) #>> '{}' as "expiresAt",
              case when not u.active or not exists (select from tabloom.members m where m.database_id = p.database_id and m.user_id = p.user_id) then 'gone' when p.paused_at is not null then 'paused' when p.expires_at <= now() then 'expired' end as stopped, u.email as who, p.user_id::text as "user",
              coalesce((select jsonb_agg(jsonb_build_object('table', t.table_name, 'match', t.match, 'fields', t.fields, 'was', t.was) order by t.table_name) from tabloom.program_tables t where t.program_id = p.id), '[]') as tables
         from tabloom.programs p join tabloom.users u on u.id = p.user_id
        where p.database_id = $1 and ($2::bigint is null or p.user_id = $2) order by p.id`, [database, user])
    return rows.map(({ tables, user: _, who, ...p }) => ({ ...p, ...(user === null && { who }),
      tables: tables.flatMap((g): ProgramTable[] => (cat.tables.some((t) => t.name === g.table) ? [{ table: g.table, match: g.match, fields: [...new Set(Object.values(g.fields))] }] : [])) }))
  }

  async open({ database, user }: Owner, s: ProgramSettings, days: number): Promise<{ id: string; token: string }> {
    checkSettings(s, days)
    const token = newToken()
    return transaction(this.#db, async (tx) => {
      const { rows: [p] } = await tx.query<{ id: string }>(`insert into tabloom.programs (database_id, user_id, name, token_hash, can_create, can_delete, expires_at, kept)
        values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7), (select coalesce(array_agg(uid), '{}') from tabloom.gates where database_id = $1)) returning id::text`, [database, user, s.name.trim(), hash(token), s.create, s.remove, days])
      await this.#grant(tx, database, p!.id, s.tables)
      return { id: p!.id, token }
    })
  }

  async change({ database, user }: Owner, id: string, s: ProgramSettings, /** 本人看得到的；看不到的留著，不會因為存一次就不見。 */ seen: ReadonlySet<string>) {
    checkSettings(s)
    await transaction(this.#db, async (tx) => {
      const { rowCount } = await tx.query('update tabloom.programs set name = $4, can_create = $5, can_delete = $6, changed_at = now() where id = $1 and database_id = $2 and user_id = $3', [id, database, user, s.name.trim(), s.create, s.remove])
      if (!rowCount) throw new UserError(GONE, 404)
      await tx.query('delete from tabloom.program_tables where program_id = $1 and table_name = any($2) and table_name <> all($3)', [id, [...seen], s.tables.map((t) => t.table)])
      await this.#grant(tx, database, id, s.tables)
    })
  }

  /** 現在選了哪些，用來看這次多用到什麼。 */
  async settings(database: string, id: string): Promise<Omit<ProgramSettings, 'name'>> {
    const { rows: [p] } = await this.#db.query<{ create: boolean; remove: boolean; tables: Grant[] }>(
      `select p.can_create as create, p.can_delete as remove, coalesce((select jsonb_agg(jsonb_build_object('table', t.table_name, 'match', t.match, 'fields', t.fields)) from tabloom.program_tables t where t.program_id = p.id), '[]') as tables
         from tabloom.programs p where p.id = $1 and p.database_id = $2`, [id, database])
    if (!p) throw new UserError(GONE, 404)
    return { ...p, tables: p.tables.map((t) => ({ table: t.table, match: t.match, fields: [...new Set(Object.values(t.fields))] })) }
  }

  async #grant(tx: Db, database: string, program: string, tables: ProgramTable[]) {
    const { rows } = await tx.query<Grant>('select table_name as "table", match, fields, was from tabloom.program_tables where program_id = $1', [program])
    for (const t of tables) {
      const old = rows.find((r) => r.table === t.table)
      const names = new Set([...t.fields, ...t.match])
      // 以前的名稱留著，除非現在有別的欄位叫這個名稱。
      const kept = Object.entries(old?.fields ?? {}).filter(([said, now]) => names.has(now) && !names.has(said))
      const fields = Object.fromEntries([...kept, ...[...names].map((n) => [n, n])])
      await tx.query(`insert into tabloom.program_tables (program_id, database_id, table_name, match, fields) values ($1, $2, $3, $4, $5)
        on conflict (program_id, table_name) do update set match = excluded.match, fields = excluded.fields`, [program, database, t.table, t.match, JSON.stringify(fields)])
    }
  }

  /** 換一把新的，舊的馬上失效；停下來的也跟著恢復。 */
  async renew({ database, user }: Owner, id: string, days: number): Promise<{ token: string }> {
    if (!KEY_DAYS.includes(days)) throw new UserError('請選擇可以用多久。')
    const token = newToken()
    const { rowCount } = await this.#db.query('update tabloom.programs set token_hash = $4, old_hash = null, old_until = null, handed = true, expires_at = now() + make_interval(days => $5), paused_at = null where id = $1 and database_id = $2 and user_id = $3', [id, database, user, hash(token), days])
    if (!rowCount) throw new UserError(GONE, 404)
    return { token }
  }

  /** 只有本人能恢復或延長；程式不用改。 */
  async resume({ database, user }: Owner, id: string, days: number | undefined) {
    if (days !== undefined && !KEY_DAYS.includes(days)) throw new UserError('請選擇可以用多久。')
    const { rowCount } = await this.#db.query('update tabloom.programs set paused_at = null, expires_at = coalesce(now() + make_interval(days => $4), expires_at) where id = $1 and database_id = $2 and user_id = $3', [id, database, user, days ?? null])
    if (!rowCount) throw new UserError(GONE, 404)
  }

  /** user 是 null 時由管理者停別人的。 */
  async pause(database: string, user: string | null, id: string) {
    const { rowCount } = await this.#db.query('update tabloom.programs set paused_at = coalesce(paused_at, now()) where id = $1 and database_id = $2 and ($3::bigint is null or user_id = $3)', [id, database, user])
    if (!rowCount) throw new UserError(GONE, 404)
  }

  async remove(database: string, user: string | null, id: string) {
    const { rowCount } = await this.#db.query('delete from tabloom.programs where id = $1 and database_id = $2 and ($3::bigint is null or user_id = $3)', [id, database, user])
    if (!rowCount) throw new UserError(GONE, 404)
  }

  /** 本人離開之後由管理者接手：金鑰不變，程式不用改，之後照管理者的權限。還在的人的不能拿走。 */
  async take({ database, user }: Owner, id: string) {
    const { rowCount } = await this.#db.query(
      `update tabloom.programs p set user_id = $3, paused_at = null from tabloom.users u where p.id = $1 and p.database_id = $2 and u.id = p.user_id
          and (not u.active or not exists (select from tabloom.members m where m.database_id = p.database_id and m.user_id = p.user_id))`, [id, database, user])
    if (!rowCount) throw new UserError('開這把金鑰的人還在，請他自己處理；要先擋下來可以按「停用」。', 409)
  }

  /** 每次都重新讀取，所以停用、到期、改勾選，下一次就生效。認不得時是 null。 */
  async use(token: string): Promise<UsedProgram | null> {
    const { rows: [p] } = await this.#db.query<Omit<UsedProgram, 'me'> & { user: string; email: string; stale: boolean; paused: boolean; expired: boolean; here: boolean }>(
      `select p.id::text, p.name, p.database_id::text as database, p.can_create as create, p.can_delete as remove, u.id::text as "user", u.email, coalesce(p.used_at < now() - interval '1 minute', true) as stale,
              p.paused_at is not null as paused, p.expires_at <= now() as expired, u.active and exists (select from tabloom.members m where m.database_id = p.database_id and m.user_id = p.user_id) as here,
              coalesce((select jsonb_agg(jsonb_build_object('table', t.table_name, 'match', t.match, 'fields', t.fields, 'was', t.was) order by t.table_name) from tabloom.program_tables t where t.program_id = p.id), '[]') as tables
         from tabloom.programs p join tabloom.users u on u.id = p.user_id where p.token_hash = $1 or (p.old_hash = $1 and p.old_until > now())`, [hash(token)])
    if (!p) return null
    // 拿得出金鑰的人才看得到原因，所以可以說清楚。
    // 之後又加回來的，要本人按恢復才繼續，不會自己又能寫。
    if (!p.here) await this.#db.query('update tabloom.programs set paused_at = now() where id = $1 and paused_at is null', [p.id])
    if (!p.here) throw new UserError('開這把金鑰的人已經離開，所以先停下來。請管理資料庫的人在「讓程式寫入」接手，程式不用改。', 401)
    if (p.paused) throw new UserError('這把金鑰已經停用。請開金鑰的人在 tabloom 的「讓程式寫入」恢復，程式不用改。', 401)
    if (p.expired) throw new UserError('這把金鑰已經到期。請開金鑰的人在 tabloom 的「讓程式寫入」延長，程式不用改。', 401)
    if (p.stale) await this.#db.query('update tabloom.programs set used_at = now() where id = $1', [p.id])
    return { id: p.id, name: p.name, database: p.database, create: p.create, remove: p.remove, tables: p.tables, me: { id: p.user, email: p.email, admin: false, display: PLAIN } }
  }

  // ---- 程式建的表 ----

  /** 先占名額再建，同時送很多個也不會超過。建好用 made，失敗用 forget 還回去。 */
  async reserve(p: UsedProgram): Promise<string> {
    return transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.users where id = $1 for no key update', [p.me.id])
      if (!(await tx.query('select from tabloom.programs where id = $1 and can_create for update', [p.id])).rowCount) throw new UserError('這把金鑰不能再建表。', 403)
      const { rows: [n] } = await tx.query<{ hour: number; all: number }>(
        `select count(*) filter (where user_id = $1 and at > now() - interval '1 hour')::int as hour, count(*) filter (where program_id = $2)::int as all from tabloom.made_tables where user_id = $1 or program_id = $2`, [p.me.id, p.id])
      if (n!.all >= PROGRAM_TABLES) throw new UserError(`一把金鑰最多留 ${PROGRAM_TABLES} 張表，現在已經滿了。請先刪掉不用的表。每一次測試不必開一張新表，放在同一張、多一欄寫是哪一次就好。`, 429)
      if (n!.hour >= NEW_TABLES) throw new UserError(`一個人一小時最多用程式建 ${NEW_TABLES} 張表，請稍後再試。`, 429)
      const { rows: [r] } = await tx.query<{ id: string }>('insert into tabloom.made_tables (database_id, user_id, program_id, program) values ($1, $2, $3, $4) returning id::text', [p.database, p.me.id, p.id, p.name])
      return r!.id
    })
  }

  async made(p: UsedProgram, id: string, table: ProgramTable) {
    await transaction(this.#db, async (tx) => {
      await tx.query('update tabloom.made_tables set table_name = $2 where id = $1', [id, table.table])
      await this.#grant(tx, p.database, p.id, [table])
    })
  }

  async forget(id: string) { await this.#db.query('delete from tabloom.made_tables where id = $1', [id]) }

  /** 是不是這把金鑰建的。 */
  async isOwn(p: UsedProgram, table: string) {
    return !!(await this.#db.query('select from tabloom.made_tables where program_id = $1 and table_name = $2', [p.id, table])).rowCount
  }

  /** 程式建的每一張表：誰、用哪一把金鑰、什麼時候建的，以及現在要留意什麼。只列看得到的。 */
  async tables(target: Db, cat: Catalog, { database, user }: Owner): Promise<MadeTable[]> {
    const { rows } = await this.#db.query<Omit<MadeTable, 'draft' | 'mine' | 'keeper' | 'noNote' | 'like'> & { apart: boolean }>(
      `select m.table_name as "table", m.program, u.email as by, to_json(m.at) #>> '{}' as at, m.apart_at is not null as apart from tabloom.made_tables m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.table_name <> '' order by m.at desc`, [database])
    const found = rows.flatMap(({ apart, ...r }) => { const t = cat.tables.find((x) => x.name === r.table); return t ? [{ t, r, apart }] : [] })
    if (!found.length) return []
    const [keeper, oids] = [await keepers(this.#db, database), await tableOids(target, cat, found.map((f) => f.t))]
    return found.map(({ t, r, apart }) => {
      const who = keeper.of(t.name, oids.get(t.name)!)
      // 草稿還在試，封存的不再用，都不提醒。
      const live = !t.draft && !t.archived
      const like = live && !apart ? similarTables({ name: t.name, fields: t.fields.filter((f) => !f.primaryKey && !isBorrowed(f)).map((f) => f.name) }, cat.tables.filter((x) => x !== t && !x.draft && !x.archived))[0]?.table : undefined
      return { ...r, draft: !!t.draft, keeper: who.email, mine: who.id === user && canKeep(t), noNote: live && !t.note?.trim(), ...(like && { like }) }
    })
  }

  /** 看過了，不是同一件事。 */
  async apart(database: string, table: string) {
    await this.#db.query('update tabloom.made_tables set apart_at = now() where database_id = $1 and table_name = $2', [database, table])
  }

  /** 快到期、已經停下來的，提醒開金鑰的人；開的人離開了，提醒管理者。 */
  async due({ database, user }: Owner, manager: boolean): Promise<{ id: string; name: string; why: 'soon' | 'expired' | 'paused' | 'gone'; expiresAt: string }[]> {
    const { rows } = await this.#db.query<{ id: string; name: string; why: 'soon' | 'expired' | 'paused' | 'gone'; expiresAt: string }>(
      `select * from (select p.id, p.id::text as sid, p.name, to_json(p.expires_at) #>> '{}' as "expiresAt",
          case when not x.here then case when $3 then 'gone' end when p.user_id <> $2 then null when p.paused_at is not null then 'paused' when p.expires_at <= now() then 'expired' when p.expires_at < now() + make_interval(days => $4) then 'soon' end as why
         from tabloom.programs p cross join lateral (select exists (select from tabloom.users u join tabloom.members m on m.user_id = u.id where u.id = p.user_id and u.active and m.database_id = p.database_id) as here) x
        where p.database_id = $1 and p.used_at is not null) y where why is not null order by id`, [database, user, manager, KEY_SOON])
    return rows.map((r) => ({ id: (r as unknown as { sid: string }).sid, name: r.name, why: r.why, expiresAt: r.expiresAt }))
  }
}

function checkSettings({ name, tables, create }: ProgramSettings, days?: number) {
  if (!name.trim()) throw new UserError('請輸入給哪支程式用，例如「每晚速度測試」。')
  if (!tables.length && !create) throw new UserError('請至少選一張表格，或讓它可以建表。')
  if (new Set(tables.map((t) => t.table)).size !== tables.length) throw new UserError('同一張表只能選一次。')
  if (days !== undefined && !KEY_DAYS.includes(days)) throw new UserError('請選擇可以用多久。')
}

/** 程式寫得進去的欄位：自動產生的、放檔案的不行。 */
export const canSend = (f: Field) => !f.readonly && !f.primaryKey && f.kind !== 'file' && f.kind !== 'other'

/** 存之前檢查選的欄位；要認出同一筆的欄位沒有「不能重複」時，由呼叫的人加上。 */
export function checkGrant(cat: Catalog, { table: name, match, fields }: ProgramTable) {
  const table = cat.table(name)
  if (!fields.length && !match.length) return null
  if (!table.can.insert && !table.can.update) throw new UserError(`你自己不能修改「${name}」，所以程式也不能。`, 403)
  if (!match.length) throw new UserError(`請選「${name}」用哪一欄認出同一筆，例如編號。`)
  for (const n of [...match, ...fields]) if (!canSend(cat.field(table, n))) throw new UserError(`「${n}」是自動產生的或放檔案的，程式不能寫。`)
  for (const n of match) if (!canBeUnique(cat.field(table, n))) throw new UserError(`「${n}」這種欄位不能用來認出同一筆。`)
  return ruleOf(table, match) ? null : table
}
/** 靠這幾欄認出同一筆的規則。 */
export const ruleOf = (table: Table, match: string[]): Rule | undefined =>
  table.rules.find((r) => r.kind === 'unique' && r.fields.length === match.length && r.fields.every((f) => match.includes(f)))
export const addMatch = (tx: pg.PoolClient, cat: Catalog, table: Table, match: string[]) => createRule(tx, cat, table, { kind: 'unique', fields: match })

// ---- 認得程式寫的名稱 ----

const unknownTable = (p: UsedProgram, name: string) => new UserError(`沒有「${name}」這張表，或沒有開放給這把金鑰。能用的有：${p.tables.map((t) => t.table).join('、') || '沒有'}。要加上它，請開金鑰的人到 tabloom 的「讓程式寫入」勾選。`, 404)
/** 表改名之後，用原本的名稱也找得到；兩張都說得通時不猜。 */
export function grantOf(p: UsedProgram, name: string): Grant {
  const now = p.tables.find((t) => t.table === name), before = p.tables.filter((t) => t.table !== name && t.was.includes(name))
  if (before.length + (now ? 1 : 0) > 1) throw new UserError(`「${name}」現在分不出是哪一張：${[...(now ? [now] : []), ...before].map((t) => t.table).join('、')}。表改過名稱，請照現在的名稱寫。`, 409)
  const found = now ?? before[0]
  if (!found) throw unknownTable(p, name)
  return found
}

/** 欄位現在的名稱；不能寫的說明原因。 */
function fieldOf(table: Table, grant: Grant, said: string): Field | string {
  const now = grant.fields[said] ?? null, same = table.fields.find((f) => f.name === said)
  if (now && now !== said && same) return `「${said}」改名成「${now}」了，現在又有另一欄叫「${said}」，分不出是哪一欄。請改寫成現在的名稱。`
  const field = table.fields.find((f) => f.name === (now ?? said))
  const may = [...new Set(Object.values(grant.fields))]
  if (!field) return `沒有這個欄位。能寫的有：${may.join('、')}。`
  if (!now) return `這把金鑰不能寫這一欄。能寫的有：${may.join('、')}；要加上它，請到「讓程式寫入」勾選。`
  if (!canSend(field)) return '這一欄是自動產生的或放檔案的，不能寫。'
  return field
}

// ---- 寫入 ----

export type Sent = string | number | boolean | null | string[]
interface Batch { fields: Field[]; /** 每一欄的內容；undefined 是沒有送。 */ columns: (string | null | undefined)[][]; count: number }

const textOf = (v: Sent) => (v === null ? '' : Array.isArray(v) ? v.join('\n') : String(v))

/** 轉成欄位的內容，把每一個不對的地方都找出來。cat 是金鑰看得到的。 */
export async function readBatch(tx: pg.PoolClient, cat: Catalog, table: Table, grant: Grant, rows: Record<string, Sent>[], done = '寫入'): Promise<Batch> {
  if (!grant.match.length || !ruleOf(table, grant.match)) throw new UserError(`「${table.name}」${Object.keys(grant.fields).length ? '認出同一筆的欄位已經刪除，或不再檢查重複' : '只開放給這把金鑰查'}，所以不能寫。請開金鑰的人到「讓程式寫入」重新選一次。`, 409)
  if (!table.can.insert && !table.can.update) throw new UserError(`開金鑰的人不能修改「${table.name}」的資料，所以程式也不能。`, 403)
  const problems: Problem[] = [], columns = new Map<Field, (string | null | undefined)[]>(), said = new Map<string, Field>()
  for (const name of new Set(rows.flatMap((r) => Object.keys(r)))) {
    const at = rows.findIndex((r) => name in r), field = fieldOf(table, grant, name)
    if (typeof field === 'string') { problems.push({ row: at + 1, field: name, message: field }); continue }
    if ([...said.values()].includes(field)) { problems.push({ row: at + 1, field: name, message: `和「${[...said].find(([, f]) => f === field)![0]}」是同一欄，只要寫一個。` }); continue }
    said.set(name, field)
  }
  for (const [name, f] of said) {
    const given = rows.flatMap((r, i) => (name in r ? [{ i, text: textOf(r[name]!) }] : []))
    const column: (string | null | undefined)[] = rows.map(() => undefined)
    const values = await convert(tx, cat, f, given.map((g) => g.text))
    for (const [n, { i, text }] of given.entries()) {
      // 匯入 Excel 時「N/A」當作空白；程式送來的多半是量測失敗，不能悄悄清掉原本的內容。
      const v = values[n] === null && text.trim() ? undefined : values[n]
      if (f.kind === 'datetime' && text.trim() && !/(Z|[+-]\d\d:?\d\d)$/i.test(text.trim())) problems.push({ row: i + 1, field: name, message: '要寫出時區，例如 2026-12-28T15:00:00+08:00。' })
      else if (v === undefined) problems.push({ row: i + 1, field: name, message: `不能填「${text.slice(0, 40)}」。${problems.length < MAX_PROBLEMS ? await whatFits(tx, cat, f, text) : ''}` })
      else if (v === null && f.required && !grant.match.includes(f.name)) problems.push({ row: i + 1, field: name, message: '是必填欄位，不能清空。' })
      column[i] = f.kind === 'checkbox' && v === null ? 'false' : v ?? null
    }
    columns.set(f, column)
  }
  // 少了認出同一筆的欄位，就不知道要改哪一筆。
  const match = grant.match.map((m) => cat.field(table, m)), seen = new Map<string, number>()
  for (const i of rows.keys()) {
    const empty = match.filter((f) => !columns.get(f)?.[i]?.trim())
    for (const f of empty) if (!problems.some((p) => p.row === i + 1 && (p.field === f.name || (p.field !== null && grant.fields[p.field] === f.name)))) problems.push({ row: i + 1, field: f.name, message: '要填，才認得出是哪一筆。' })
    if (empty.length) continue
    const key = JSON.stringify(match.map((f) => { const v = columns.get(f)![i]!; return f.kind === 'text' ? v.trim().toLowerCase() : f.kind === 'number' ? String(Number(v)) : v }))
    if (seen.has(key)) problems.push({ row: i + 1, field: grant.match[0]!, message: `和第 ${seen.get(key)! + 1} 筆是同一筆，一批裡只能出現一次。` })
    else seen.set(key, i)
  }
  if (problems.length) throw new ProblemsError(problems, done)
  return { fields: [...columns.keys()], columns: [...columns.values()], count: rows.length }
}

/** 每一筆對到表裡的哪一筆，以及哪幾格不一樣。 */
async function findRows(tx: Db, cat: Catalog, table: Table, match: string[], { fields, columns }: Batch) {
  const n = fields.length, at = match.map((m) => fields.findIndex((f) => f.name === m))
  const differs = fields.map((f, i) => {
    // 只差大小寫或空白的編號也算同一筆，不必為此更新。
    if (at.includes(i)) return 'false'
    const old = valueExpr(cat, table, f), now = cast(f, `u.c${i}`)
    const differ = isText(f) ? `coalesce(${old}::text, '') <> coalesce(u.c${i}, '')` : f.kind === 'checkbox' ? `coalesce(${old}, false) <> coalesce(${now}, false)` : `${old} is distinct from ${now}`
    return `u.b${i} and ${differ}`
  })
  const { rows } = await tx.query<{ id: string; n: string; changed: boolean[] }>(
    `select r.${quote(table.primaryKey!)}::text as id, u.n, array[${differs.join(', ')}] as changed
       from unnest(${fields.map((_, i) => `$${i + 1}::text[]`).join(', ')}, ${fields.map((_, i) => `$${n + i + 1}::boolean[]`).join(', ')})
            with ordinality as u(${fields.map((_, i) => `c${i}`).join(', ')}, ${fields.map((_, i) => `b${i}`).join(', ')}, n)
       join ${cat.ref(table)} r on ${at.map((i) => { const f = fields[i]!, c = `r.${quote(f.name)}`; return `${filled(f, c)} and ${keyOf(f, c)} = ${keyOf(f, cast(f, `u.c${i}`))}` }).join(' and ')}`,
    [...columns.map((col) => col.map((v) => v ?? null)), ...columns.map((col) => col.map((v) => v !== undefined))])
  return new Map(rows.map((r) => [Number(r.n) - 1, r]))
}

/** 有就更新，沒有就新增。鎖住表再找，兩支程式同時送同一筆也不會變兩筆。 */
export async function putRows(tx: pg.PoolClient, cat: Catalog, table: Table, match: string[], batch: Batch, log: Entry[]) {
  await tx.query(`lock table ${cat.ref(table)} in share row exclusive mode`)
  const found = await findRows(tx, cat, table, match, batch), { fields, columns, count } = batch
  const value = (f: Field, v: string | null | undefined): CellValue => (f.kind === 'checkbox' ? v === 'true' : v ?? null)
  const items: Item[] = [], problems: Problem[] = [], fresh: Item[] = []
  const must = table.fields.filter((f) => f.required && !f.readonly)
  for (let i = 0; i < count; i++) {
    const old = found.get(i)
    if (old) {
      const values = Object.fromEntries(fields.flatMap((f, c) => (old.changed[c] ? [[f.name, value(f, columns[c]![i])]] : [])))
      if (Object.keys(values).length) items.push({ id: old.id, values })
      continue
    }
    for (const f of must) { const c = fields.indexOf(f); if (c < 0 || columns[c]![i] === undefined) problems.push({ row: i + 1, field: f.name, message: '表裡還沒有這一筆，新增時這一欄必填。' }) }
    fresh.push({ values: Object.fromEntries(fields.flatMap((f, c) => (columns[c]![i] === undefined ? [] : [[f.name, value(f, columns[c]![i])]]))) })
  }
  if (problems.length) throw new ProblemsError(problems)
  if (fresh.length && !table.can.insert) throw new UserError(`開金鑰的人不能在「${table.name}」新增資料，所以程式也不能。`, 403)
  if (items.length && !table.can.update) throw new UserError(`開金鑰的人不能修改「${table.name}」的資料，所以程式也不能。`, 403)
  cat.held = []
  const { undo } = await writeItems(tx, cat, table, [...items, ...fresh], log)
  // 重送的那幾筆換掉還在等同意的，不會越積越多。
  if (holdsAdd(table)) for (const h of cat.held) if (h.action === 'add') h.key = match
  return { added: undo.remove!.length, updated: undo.update!.length, same: count - items.length - fresh.length }
}

/** 要刪的是哪幾筆；找不到的另外說，重送才不會出錯。 */
export async function findKeys(tx: pg.PoolClient, cat: Catalog, table: Table, grant: Grant, keys: (string | number | Record<string, Sent>)[]) {
  const rows = keys.map((k): Record<string, Sent> => (typeof k === 'object' ? k : { [grant.match[0] ?? '']: k }))
  const wrong = keys.flatMap((k, i): Problem[] => (typeof k !== 'object' ? grant.match.length > 1 ? [{ row: i + 1, field: null, message: `靠 ${grant.match.map((m) => `「${m}」`).join('、')} 一起認出是哪一筆，每一筆都要寫成 {欄位: 值}。` }] : []
    : Object.keys(k).filter((n) => !grant.match.includes(grant.fields[n] ?? n)).map((n) => ({ row: i + 1, field: n, message: `不是用來認出同一筆的欄位。只要寫 ${grant.match.map((m) => `「${m}」`).join('、')}。` }))))
  if (wrong.length) throw new ProblemsError(wrong, '刪除')
  const found = await findRows(tx, cat, table, grant.match, await readBatch(tx, cat, table, grant, rows, '刪除'))
  return { ids: [...found.values()].map((r) => r.id), missing: keys.filter((_, i) => !found.has(i)) }
}
