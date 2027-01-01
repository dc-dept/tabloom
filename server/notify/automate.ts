import type pg from 'pg'
import { withoutRefs } from '../../shared/row/pictures.ts'
import { codeAt, serialOf } from '../../shared/table/serial.ts'
import { canFill, canKeep, canSend, canTrigger, fitsFill, formulaDepends, isBorrowed, isComplete, splitMulti, TRIGGER_OPS, type Automated, type Automation, type AutomationCheck, type AutomationConfig, type CellValue, type Field, type Fill, type Notice, type Numbering, type Row, type HookInfo, type Table } from '../../shared/types.ts'
import type { Catalog, Held } from '../table/catalog.ts'
import { quote, transaction, type Db } from '../db.ts'
import { explainConnectError, explainPgError, isPgError, UserError } from '../errors.ts'
import { nameOf, type Entry, type RowHistory } from '../row/history.ts'
import { HANDED, type Hooks } from './hooks.ts'
import { comesLater, limitsOn } from '../access/limits.ts'
import { read } from '../row/pins.ts'
import { checkOpen, filterSql, getRows, holdAdd, insertRows, Params } from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import { assignNumbers } from '../table/serial.ts'
import { localTime } from './teams.ts'
import { tableOid, type Owner } from '../row/trash.ts'

// 某一筆變成符合條件時，通知負責的人、在另一張表新增一筆，或通知其他系統（hooks.ts）。
// 在修改提交之後才做，用設定的人的權限，所以做不到他自己做不到的事；沒做成也不影響剛才的修改。

/** 一次修改最多替幾筆新增、通知；再多就像是整批整理資料，不是一筆一筆處理的。 */
const MOST_MADE = 100
const MOST_TOLD = 1000
const MOST_SENT = 300
/** 新增的資料又讓別的自動化新增時，一次修改全部加起來最多幾筆。 */
const MOST_IN_ALL = 300
/** 一張表最多設定幾個，每次修改才不會等太久。 */
const MOST_RULES = 20
const MOST_NOTICES = 200
/** 寫在修改紀錄裡；看得到那張表的人都看得到，所以不寫是哪一個自動化。 */
const VIA = '自動新增'
const LEFT = '設定的人已經不在這個資料庫。請打開它再儲存一次，之後就用你的權限做'

interface Saved { id: string; table: string; name: string; config: AutomationConfig; user: string | null; email: string | null }
interface Target { pool: pg.Pool; cat: Catalog; /** 是不是管理者。 */ owner: boolean }
export interface Actor { id: string; /** 他自己看得到的結構；沒受邀的人是 null。 */ cat: Catalog | null }
/** 一張表改了什麼；came 是整批匯入時新增的編號，不在 log 裡。 */
export interface Touched { table: string; log: Entry[]; came?: string[] }

const quoted = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 設定對不對。儲存時與每次執行前都檢查，因為欄位可能後來改過。 */
export function checkAutomation(cat: Catalog, table: Table, { filters, notify, create, send }: AutomationConfig) {
  if (!table.primaryKey || !canKeep(table)) throw new UserError(`只有可以修改「${table.name}」、也看得到全部資料的人能設定自動化。`, 403)
  if (!filters.length) throw new UserError('請先選什麼情況要自動做。')
  for (const f of filters) {
    const field = cat.field(table, f.field)
    if (!canTrigger(field) || f.than !== undefined || !TRIGGER_OPS(field.kind).includes(f.op)) throw new UserError(`「${f.field}」不能用這種條件。`)
    if (!isComplete(f)) throw new UserError(`請填好「${f.field}」的條件。`)
  }
  if (!notify && !create && !send) throw new UserError('請選要通知誰、要新增到哪張表，或要通知哪個系統。')
  if (notify) {
    if (!notify.fields.length && !notify.people.length) throw new UserError('請選要通知誰。')
    for (const f of notify.fields) if (cat.field(table, f).kind !== 'person') throw new UserError(`「${f}」不是同事的欄位，不能用來通知。`)
  }
  if (send) {
    if (!send.fields.length) throw new UserError('請選要送出哪些欄位。')
    for (const f of send.fields) if (cat.field(table, f).sealed) throw new UserError(`「${f}」是機密，不能送給其他系統。`)
    for (const f of send.fields) if (!canSend(cat.field(table, f))) throw new UserError(`「${f}」不能送給其他系統。`)
  }
  if (!create) return
  const to = cat.table(create.table)
  checkOpen(to, true)
  if (!to.can.insert || !to.primaryKey) throw new UserError(`你不能在「${to.name}」新增資料。`, 403)
  if (!create.values.length) throw new UserError(`請選要在「${to.name}」填哪些內容。`)
  if (new Set(create.values.map((v) => v.field)).size !== create.values.length) throw new UserError('同一欄只能填一次。')
  for (const v of create.values) {
    const field = cat.field(to, v.field), ways = [v.from, v.value, v.self, v.days, v.serial].filter((x) => x !== undefined)
    if (!canFill(field) || ways.length !== 1) throw new UserError(`「${v.field}」不能這樣填。`)
    if (v.from !== undefined && !fitsFill(field, cat.field(table, v.from))) throw new UserError(`「${v.from}」的內容放不進「${v.field}」。`)
    if (v.self && field.linkTable !== table.name) throw new UserError(`「${v.field}」不是連到「${table.name}」的欄位。`)
    if (v.days !== undefined && field.kind !== 'date' && field.kind !== 'datetime') throw new UserError(`「${v.field}」不是日期。`)
    if (v.serial && field.kind !== 'text') throw new UserError(`「${v.field}」不能接著編號。`)
    if (v.value !== undefined && (field.linkTable || ((field.kind === 'select' || field.kind === 'person') && !field.options!.includes(v.value)))) throw new UserError(`「${v.value}」不在「${v.field}」的選項裡。`)
  }
  const lacking = to.fields.filter((f) => f.required && canFill(f) && !create.values.some((v) => v.field === f.name)).map((f) => f.name)
  if (lacking.length) throw new UserError(`「${to.name}」的${quoted(lacking)}一定要填，請選要填什麼。`)
}

/** 哪些人看不到這一欄的全部內容；named 是連到別筆時，連那一筆的名稱也算。 */
async function unseenBy(cat: Catalog, table: Table, name: string, named: boolean, later: boolean, passed: string[] = []) {
  const field = cat.field(table, name), found = new Map<string, string>()
  // 算出來的看得到結果就推得回去；不知道怎麼算的（在 tabloom 之外建立的、帶出來的），任何一欄看不到都算。
  const known = !isBorrowed(field) && (!field.readonly || field.primaryKey || !!field.formula)
  const needs = new Set([name, ...(field.formula ? formulaDepends(table.fields, field.formula) : [])])
  for (const { user, email, limit } of await limitsOn(cat, table, later)) if (limit.hidden || limit.filters.length) found.set(user, email)
  const limits = (name: string) => (later ? cat.meta.savedLimits(name) : cat.meta.limits(name))
  // 欄位只看這張表自己的；寬表的欄位只是同名。
  for (const { user, email, limit } of await limits(table.name)) if (Object.keys(limit.columns ?? {}).some((c) => !known || needs.has(c))) found.set(user, email)
  if (!named || !field.linkTable || passed.includes(field.linkTable)) return found
  const target = cat.tables.find((t) => t.name === field.linkTable), label = target && (target.labelField ?? target.primaryKey)
  if (target && label) for (const [user, email] of await unseenBy(cat, target, label, true, later, [...passed, table.name])) found.set(user, email)
  // 設定的人自己也看不到那張表。
  else for (const { user, email } of await limits(field.linkTable)) found.set(user, email)
  return found
}

/** 誰會因為自動新增，看到原本看不到的內容。條件用到的也算：只要看得到多了一筆，就猜得出來。 */
async function whoSees(cat: Catalog, table: Table, { filters, create }: AutomationConfig) {
  if (!create) return []
  const to = cat.table(create.table), later = await comesLater(cat, to.name), there = await limitsOn(cat, to, later), own = await (later ? cat.meta.savedLimits(to.name) : cat.meta.limits(to.name)), found = new Set<string>()
  const reads = (user: string, field?: string) => !there.some((l) => l.user === user && l.limit.hidden) && !(field !== undefined && own.some((l) => l.user === user && l.limit.columns?.[field] === 'hide'))
  for (const { field } of filters) for (const [user, email] of await unseenBy(cat, table, field, true, later)) if (reads(user)) found.add(email)
  for (const { from, field } of create.values) {
    if (from === undefined) continue
    // 填進連結欄位時只存編號，名稱由看的人用自己的權限讀。
    for (const [user, email] of await unseenBy(cat, table, from, !cat.field(to, field).linkTable, later)) if (reads(user, field)) found.add(email)
  }
  return [...found].sort()
}

/** 哪幾筆符合條件。was 是把這幾欄換回原本的內容來看。 */
async function matching(db: Db, cat: Catalog, table: Table, { match, filters }: AutomationConfig, ids: string[], was?: Record<string, CellValue>[]) {
  if (!ids.length) return new Set<string>()
  const params = new Params(), pk = quote(table.primaryKey!), ref = cat.ref(table)
  const list = `any(${params.add(ids)}::text[]::${cat.field(table, table.primaryKey!).pgType}[])`
  const from = was ? `(select (jsonb_populate_record(b, p.was)).* from ${ref} b join unnest(${params.add(ids)}::text[], ${params.add(was.map((w) => JSON.stringify(w)))}::text[]::jsonb[]) as p(id, was) on b.${pk}::text = p.id where b.${pk} = ${list}) r`
    : `(select * from ${ref} b where b.${pk} = ${list}) r`
  const parts = filters.map((f) => `(${filterSql(cat, table, f, params, { email: '' })})`)
  const { rows } = await db.query<{ id: string }>(`select r.${pk}::text as id from ${from} where ${parts.join(match === 'any' ? ' or ' : ' and ')}`, params.values)
  return new Set(rows.map((r) => r.id))
}

/** 這次修改讓哪幾筆從不符合變成符合；fresh 是剛新增的。 */
async function became(db: Db, cat: Catalog, table: Table, config: AutomationConfig, { log, came = [] }: Touched) {
  const used = [...new Set(config.filters.map((f) => f.field))]
  const added = new Set([...came, ...log.filter((e) => e.action === 'insert').map((e) => e.id)])
  const changed = new Map<string, Record<string, CellValue>>()
  for (const e of log) {
    if (e.action !== 'update') continue
    const earlier = changed.get(e.was ?? e.id) ?? {}
    changed.delete(e.was ?? e.id)
    // 同一筆改了好幾次時，留最早的內容。
    const now = Object.fromEntries(used.filter((n) => e.before && n in e.before.values && (e.before.values[n] ?? null) !== (e.after?.values[n] ?? null)).map((n) => {
      const v = e.before!.values[n] ?? null
      return [n, cat.field(table, n).kind === 'multi' && v !== null ? splitMulti(v) as unknown as CellValue : v]
    }))
    changed.set(e.id, { ...now, ...earlier })
  }
  const edited = [...changed].filter(([id, was]) => !added.has(id) && Object.keys(was).length)
  const now = await matching(db, cat, table, config, [...added, ...edited.map(([id]) => id)])
  const left = edited.filter(([id]) => now.has(id))
  const before = await matching(db, cat, table, config, left.map(([id]) => id), left.map(([, was]) => was))
  return { ids: [...[...added].filter((id) => now.has(id)), ...left.map(([id]) => id).filter((id) => !before.has(id))], added }
}

/** 照設定算出要新增的內容。 */
function valuesOf(table: Table, to: Table, fills: Fill[], row: Row, zone: string, at: Date): Record<string, CellValue> {
  return Object.fromEntries(fills.filter((v) => !v.serial).map((v): [string, CellValue] => {
    const field = to.fields.find((f) => f.name === v.field)!
    if (v.self) return [v.field, row.id]
    if (v.days !== undefined) return [v.field, dayAfter(field, v.days, zone, at)]
    if (v.value !== undefined) return [v.field, field.kind === 'checkbox' ? v.value === 'true' : v.value]
    const from = table.fields.find((f) => f.name === v.from)!, value = row.values[from.name] ?? null
    if (value === null || field.kind === from.kind || field.linkTable) return [v.field, value]
    return [v.field, field.kind === 'text' || field.kind === 'longtext' ? textOf(from, row) : value]
  }))
}
const textOf = (f: Field, row: Row) => (f.linkTable ? row.labels[f.name] ?? null : f.kind === 'multi' ? splitMulti(row.values[f.name] ?? null).join('、') : withoutRefs(String(row.values[f.name] ?? '')))
function dayAfter(field: Field, days: number, zone: string, at: Date) {
  const then = new Date(at.getTime() + days * 86_400_000)
  return field.kind === 'date' ? localTime(then, zone).today : then.toISOString()
}

/** 接著最後一號編；看不出規律的留空白。回傳怎麼編，等同意時才排隊決定的要用。 */
async function number(tx: Db, cat: Catalog, to: Table, fills: Fill[], list: Record<string, CellValue>[], zone: string, at: Date, assign = true) {
  let last: Numbering | undefined
  for (const { field } of fills.filter((v) => v.serial)) {
    const { rows } = await tx.query<{ v: string }>(`select ${quote(field)} as v from ${cat.ref(to)} where coalesce(${quote(field)}, '') <> '' order by ${quote(to.primaryKey!)} desc limit 50`)
    const code = serialOf(rows.map((r) => r.v), localTime(at, zone).today)
    if (!code) continue
    for (const [i, values] of list.entries()) values[field] = codeAt(code, i)
    last = { field, prefix: code.prefix, width: code.width }
    if (assign) await assignNumbers(tx, cat, to, last, list)
  }
  return last
}

/** 連到別筆的欄位送編號與名稱，複選送清單，其他照原本的內容。 */
function payload({ name, config }: Pick<Saved, 'name'> & { config: AutomationConfig }, table: Table, row: Row | null, type: string, at: string) {
  const values = Object.fromEntries(config.send!.fields.map((f) => {
    const field = table.fields.find((x) => x.name === f)!, value = row?.values[f] ?? null
    return [f, value === null ? null : field.kind === 'multi' ? splitMulti(value) : field.linkTable ? { id: value, name: row!.labels[f] ?? null } : typeof value === 'string' ? withoutRefs(value) : value]
  }))
  return { type, timestamp: at, data: { automation: name, table: table.name, id: row?.id ?? null, values } }
}

/** 看得到條件用的每一欄，才能告訴他是什麼條件；連到的那張表只看得到一部分時，也可能猜出看不到的名稱。 */
const seesCondition = (cat: Catalog, table: string, { filters }: Pick<AutomationConfig, 'filters'>) => {
  const fields = cat.tables.find((t) => t.name === table)?.fields
  return !!fields && filters.every((f) => {
    const field = fields.find((x) => x.name === f.field), to = field?.linkTable && cat.tables.find((t) => t.name === field.linkTable)
    return !!field && (!field.linkTable || (!!to && !to.partial))
  })
}

/** 送給負責人，同意後才新增；回傳每一件的編號。 */
type Propose = (db: Db, cat: Catalog, held: Held[], by: Owner) => Promise<string[]>
/** 等同意的那一筆還沒有編號，先記是哪一件。 */
const ASKED = 'ask:'

export class Automations {
  readonly #db: pg.Pool
  readonly #history: RowHistory
  readonly #open: (database: string, user: string) => Promise<Target>
  readonly #touch: (database: string) => void
  readonly #hooks: Hooks
  readonly #propose: Propose
  constructor(db: pg.Pool, history: RowHistory, hooks: Hooks, open: (database: string, user: string) => Promise<Target>, touch: (database: string) => void, propose: Propose) {
    this.#propose = propose
    this.#db = db
    this.#history = history
    this.#hooks = hooks
    this.#open = open
    this.#touch = touch
  }

  async purge() {
    await this.#db.query(`delete from tabloom.notices where at < now() - interval '180 days'`)
    await this.#hooks.purge()
  }

  // ---- 設定 ----

  /** 會新增到他看不到的表時，只說有這一個，不說內容。 */
  async list(cat: Catalog, database: string, table: Table): Promise<Automation[]> {
    const { rows } = await this.#db.query<Omit<Automation, 'config'> & { config: AutomationConfig }>(
      `select a.id::text, a.name, a.config, a.active, a.last, coalesce(a.error, case when a.config ? 'send' and a.user_id is distinct from d.owner_id then $3 end) as error, u.email as by, (select nullif(count(*), 0)::int from tabloom.hook_sends s where s.automation_id = a.id and s.state = 'failed' and s.body is not null) as unsent, (select json_build_object('count', count(*), 'error', (array_agg(s.error order by s.at desc) filter (where s.error is not null))[1]) from tabloom.hook_sends s where s.automation_id = a.id and s.state = 'waiting' having count(*) > 0) as trying from tabloom.automations a join tabloom.databases d on d.id = a.database_id left join tabloom.users u on u.id = a.user_id
        where a.database_id = $1 and a.table_name = $2 order by a.id`, [database, table.name, HANDED])
    return rows.map((r) => {
      const { config: { seenBy: _, ...config } } = r, to = config.create && cat.tables.find((t) => t.name === config.create!.table)
      const whole = !config.create || (to && !to.partial && config.create.values.every((v) => to.fields.some((f) => f.name === v.field)))
      // 表已經刪除的，停下來的原因裡有寫。
      return whole ? { ...r, config } : { ...r, config: null, last: r.last && { at: r.last.at, told: r.last.told }, error: r.error && (r.active ? '沒有做成。內容和你看不到的表格有關，請設定的人或管理者處理' : r.error.startsWith('用到的欄位') ? '用到的欄位已經刪除' : r.error) }
    })
  }

  /** 儲存前先看：現在有幾筆已經符合、會新增什麼、誰會因此看到更多。 */
  async check(db: Db, cat: Catalog, table: Table, config: AutomationConfig, owner: boolean): Promise<AutomationCheck> {
    checkAutomation(cat, table, config)
    const seenBy = await whoSees(cat, table, config)
    if (seenBy.length && !owner) throw new UserError(HIDDEN, 403)
    const params = new Params(), where = config.filters.map((f) => `(${filterSql(cat, table, f, params, { email: '' })})`).join(config.match === 'any' ? ' or ' : ' and ')
    const pk = quote(table.primaryKey!), ref = cat.ref(table)
    const { rows: [n] } = await db.query<{ now: number; one: string | null }>(
      `select count(*)::int as now, coalesce(max(r.${pk}::text), (select x.${pk}::text from ${ref} x limit 1)) as one from ${ref} r where ${where}`, params.values)
    const [row] = config.create && n!.one !== null ? await getRows(db, cat, table, [n!.one]) : []
    if (!row) return { seenBy, now: n!.now, sample: null }
    const to = cat.table(config.create!.table), values = valuesOf(table, to, config.create!.values, row, config.zone, new Date())
    const label = nameOf(table, row) ?? `第 ${row.id} 筆`
    return { seenBy, now: n!.now, sample: { label, values: config.create!.values.map((v) => {
      const from = table.fields.find((f) => f.name === v.from), value = values[v.field] ?? null
      return { field: v.field, text: v.serial ? '（接著編號）' : v.self ? label : value === null ? '（空白）' : from ? (from.kind === 'checkbox' ? (value ? '有勾選' : '沒有勾選') : textOf(from, row) ?? '') : value === true ? '有勾選' : value === false ? '沒有勾選' : v.days !== undefined ? String(value).slice(0, 10) : splitMulti(value).join('、') }
    }) } }
  }

  /** 新增或修改；之後就用儲存的這個人的權限做。 */
  async save(cat: Catalog, database: string, user: string, owner: boolean, table: Table, name: string, config: AutomationConfig, id: string | null, url?: string) {
    checkAutomation(cat, table, config)
    const seenBy = await whoSees(cat, table, config), news = seenBy.filter((who) => !config.seenBy?.includes(who))
    if (seenBy.length && !owner) throw new UserError(HIDDEN, 403)
    if (news.length) throw new UserError(`${news.join('、')} 原本看不到條件或要填的部分內容，自動新增到「${config.create!.table}」後就會看到。請確認後再試一次。`, 409)
    if (config.send && !owner) throw new UserError(OUTSIDE, 403)
    const people = new Set(await cat.meta.people()), gone = config.notify?.people.filter((p) => !people.has(p)) ?? []
    if (gone.length) throw new UserError(`${gone.join('、')} 已經不在這個資料庫，請換成別人。`)
    const saved = { ...config, seenBy }
    if (id !== null) {
      // 看不到它新增到哪裡的人，不能改掉它。
      const now = (await this.list(cat, database, table)).find((a) => a.id === id)?.config
      if (!now) throw new UserError(GONE, 404)
      if (now.send && !owner) throw new UserError(OUTSIDE, 403)
    }
    await transaction(this.#db, async (tx) => {
      if (id === null) {
        const { rows: [r] } = await tx.query<{ id: string }>(`insert into tabloom.automations (database_id, table_name, name, config, user_id)
          select $1, $2, $3, $4, $5 where (select count(*) from tabloom.automations where database_id = $1 and table_name = $2) < ${MOST_RULES} returning id::text`, [database, table.name, name, saved, user])
        if (!r) throw new UserError(`一張表最多 ${MOST_RULES} 個自動化，請先刪掉不用的。`, 409)
        id = r.id
      } else await tx.query('update tabloom.automations set name = $3, config = $4, user_id = $5, active = true, error = null where id = $1 and database_id = $2', [id, database, name, saved, user])
      if (config.send) await this.#hooks.save(tx, id, url)
      else await this.#hooks.remove(tx, id)
    })
    return { id: id! }
  }

  async find(database: string, id: string) {
    const { rows: [r] } = await this.#db.query<{ table: string; sends: boolean }>('select table_name as table, config ? \'send\' as sends from tabloom.automations where id = $1 and database_id = $2', [id, database])
    if (!r) throw new UserError(GONE, 404)
    return r
  }

  async turn(id: string, active: boolean) {
    await this.#db.query('update tabloom.automations set active = $2, error = case when $2 then null else error end where id = $1', [id, active])
  }

  async remove(id: string) {
    // 先刪通知的設定，權限紀錄才看得到是哪一份資料停止送出去。
    await this.#db.query('delete from tabloom.hooks where automation_id = $1', [id])
    await this.#db.query('delete from tabloom.automations where id = $1', [id])
  }

  /** 其他系統收到的樣子；只有管理者看得到。 */
  async hook(db: Db, cat: Catalog, id: string, table: string): Promise<HookInfo | null> {
    const found = await this.#hooks.read(id)
    if (!found) return null
    const names = new Map((await read(db, cat, found.sends.map((s) => ({ table, row: s.row })))).map((s) => [s.row.id, nameOf(cat.table(table), s.row)]))
    return { ...found, sends: found.sends.map((s) => ({ ...s, ...(names.get(s.row) && { label: names.get(s.row)! }) })) }
  }

  /** 拿現有的一筆送一則測試；type 是 test，對方分得出來。 */
  async test(db: Db, cat: Catalog, database: string, table: Table, id: string) {
    const rule = (await this.list(cat, database, table)).find((a) => a.id === id)
    if (!rule?.config?.send) throw new UserError(GONE, 404)
    const { rows: [one] } = await db.query<{ id: string }>(`select ${quote(table.primaryKey!)}::text as id from ${cat.ref(table)} limit 1`)
    const [row] = one ? await getRows(db, cat, table, [one.id]) : []
    await this.#hooks.test(id, payload({ name: rule.name, config: rule.config }, table, row ?? null, 'test', new Date().toISOString()))
  }

  // ---- 執行 ----

  /** 修改提交之後呼叫。沒做成的記在那個自動化上，不會讓剛才的修改失敗。 */
  async run(database: string, actor: Actor, touched: Touched[]): Promise<Automated[]> {
    try {
      const tables = touched.filter((t) => t.came?.length || t.log.some((e) => e.action === 'insert' || e.action === 'update'))
      if (!tables.length) return []
      const { rows: rules } = await this.#db.query<Saved>(
        `select a.id::text, a.table_name as table, a.name, a.config, m.user_id::text as user, u.email from tabloom.automations a
           left join tabloom.users u on u.id = a.user_id and u.active left join tabloom.members m on m.database_id = a.database_id and m.user_id = u.id
          where a.database_id = $1 and a.active order by a.id`, [database])
      if (!rules.some((r) => tables.some((t) => t.table === r.table))) return []
      return await this.#each(database, actor, tables, rules)
    } catch (e) {
      console.error(`自動化沒有執行：${(e as Error).message}`)
      return []
    }
  }

  async #each(database: string, actor: Actor, tables: Touched[], rules: Saved[]) {
    const done: Automated[] = []
    const opened = new Map<string, Promise<Target>>()
    const open = (user: string) => { if (!opened.has(user)) opened.set(user, this.#open(database, user)); return opened.get(user)! }
    // 新增的又可能觸發別的；同一串裡每一個只做一次，所以一定會停下來。
    const queue = tables.map((t) => ({ ...t, before: [] as string[] }))
    let made = 0
    for (let at = queue.shift(); at; at = queue.shift()) {
      for (const rule of rules) {
        if (rule.table !== at.table || at.before.includes(rule.id)) continue
        try {
          if (!rule.user) throw new UserError(LEFT)
          const { pool, cat, owner } = await open(rule.user), table = cat.table(rule.table)
          checkAutomation(cat, table, rule.config)
          const { ids, added } = await became(pool, cat, table, rule.config, at)
          if (!ids.length) continue
          const notes: string[] = []
          let error: string | null = null
          const told = rule.config.notify ? await this.#tell(database, actor, rule, pool, cat, table, ids, notes) : { told: 0 }
          let created: { ids: string[] } = { ids: [] }
          try {
            if (rule.config.create) created = await this.#make(database, actor, rule, pool, cat, table, ids, added, MOST_IN_ALL - made, notes)
          } catch (e) { error = await this.#why(e, pool, cat, rule) }
          made += created.ids.length
          const sent = rule.config.send ? await this.#send(rule, owner, pool, cat, table, ids, notes) : 0
          const note = notes.join('；')
          await this.#db.query('update tabloom.automations set last = $2, error = $3 where id = $1', [rule.id, { at: new Date().toISOString(), made: created.ids.length, told: told.told, ...(sent && { sent }), ...(note && { note }) }, error])
          this.#say(done, actor, rule, { ...told, sent, note: error ? '沒有新增成功，請到這張表的「自動化」看原因' : note, ids: created.ids })
          if (created.ids.length) queue.push({ table: rule.config.create!.table, log: created.ids.map((id) => ({ id, action: 'insert' as const })), before: [...at.before, rule.id] })
        } catch (e) {
          await this.#db.query('update tabloom.automations set error = $2 where id = $1', [rule.id, await this.#why(e, null, null, rule)])
        }
      }
    }
    if (made) this.#touch(database)
    return done
  }

  /** 告訴剛才修改的人做了什麼；條件用到他看不到的欄位時不說，否則猜得出內容。 */
  #say(done: Automated[], { cat }: Actor, { name, table, config }: Saved, { ids, note, sent, ...told }: { told: number; self?: true; sent: number; note: string; ids: string[] }) {
    const to = config.create && cat?.tables.find((t) => t.name === config.create!.table)
    if (!cat || !seesCondition(cat, table, config)) return
    if (config.create && !to && !told.told && !sent) return
    done.push({ name, ...told, ...(sent && { sent }), ...(note && (!config.create || to) && { note }), ...(ids.length && to && { made: { table: to.name, ids } }) })
  }

  async #why(e: unknown, pool: pg.Pool | null, cat: Catalog | null, { config }: Saved) {
    if (e instanceof UserError) return e.message
    const known = (pool && cat && isPgError(e) ? await explainViolation(pool, cat, cat.table(config.create!.table), e, config.zone).catch(() => null) : null) ?? explainConnectError(e) ?? explainPgError(e)
    if (!known) console.error(`自動化沒有做成：${(e as Error).message}`)
    return known?.message ?? '發生錯誤，沒有做成。'
  }

  async #tell(database: string, actor: Actor, rule: Saved, db: Db, cat: Catalog, table: Table, ids: string[], notes: string[]): Promise<{ told: number; self?: true }> {
    if (ids.length > MOST_TOLD) { notes.push(`一次有 ${ids.length.toLocaleString()} 筆，超過 ${MOST_TOLD.toLocaleString()} 筆，所以沒有通知`); return { told: 0 } }
    const { fields, people } = rule.config.notify!
    const rows = await getRows(db, cat, table, ids)
    const wanted = rows.flatMap((r) => [...new Set([...people, ...fields.map((f) => r.values[f])].filter(Boolean).map((p) => String(p).toLowerCase()))].map((who) => ({ row: r.id!, who })))
    const { rows: members } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.active and u.email = any($2)`, [database, [...new Set(wanted.map((w) => w.who))]])
    const found = wanted.flatMap((w) => { const id = members.find((m) => m.email === w.who)?.id; return id ? [{ row: w.row, id }] : [] })
    // 自己改的自己知道，不必再通知。
    const list = found.filter((w) => w.id !== actor.id)
    await this.#db.query(
      `insert into tabloom.notices (database_id, automation_id, user_id, table_name, row_id, by_id) select $1, $2, x.who, $3, x.row, $4 from unnest($5::bigint[], $6::text[]) as x(who, row)
       on conflict (user_id, automation_id, row_id) do update set at = now(), by_id = excluded.by_id`, [database, rule.id, table.name, actor.id, list.map((w) => w.id), list.map((w) => w.row)])
    const empty = rows.length - new Set(found.map((w) => w.row)).size
    if (empty) notes.push(`有 ${empty.toLocaleString()} 筆沒有填要通知誰，或那個人不在這個資料庫`)
    return { told: new Set(list.map((w) => w.id)).size, ...(list.length < found.length && { self: true as const }) }
  }

  /** 送出的是這個時候的內容，之後再改也不會變。 */
  async #send(rule: Saved, owner: boolean, db: Db, cat: Catalog, table: Table, ids: string[], notes: string[]) {
    if (!owner) throw new UserError(HANDED)
    if (ids.length > MOST_SENT) { notes.push(`一次有 ${ids.length.toLocaleString()} 筆，超過 ${MOST_SENT} 筆，所以沒有通知其他系統`); return 0 }
    const at = new Date().toISOString()
    await this.#hooks.add(rule.id, (await getRows(db, cat, table, ids)).map((row) => ({ row: row.id!, body: payload(rule, table, row, 'row.matched', at) })))
    return ids.length
  }

  async #make(database: string, actor: Actor, rule: Saved, pool: pg.Pool, cat: Catalog, table: Table, ids: string[], added: ReadonlySet<string>, left: number, notes: string[]) {
    const { create, zone, seenBy = [] } = rule.config, to = cat.table(create!.table)
    // 儲存之後才改了權限，或換了欄位。
    if ((await whoSees(cat, table, rule.config)).some((who) => !seenBy.includes(who))) throw new UserError(`有人的權限改過，自動新增會讓他看到原本看不到的內容，所以先不做。請管理者打開這個自動化，確認後再儲存一次。`)
    const most = Math.min(MOST_MADE, left)
    const oid = await tableOid(pool, cat, to)
    const wanted = await this.#open1(database, rule.id, pool, cat, to, oid, ids, added)
    if (wanted.length < ids.length) notes.push(`有 ${(ids.length - wanted.length).toLocaleString()} 筆上次新增到「${to.name}」的還沒有人處理，所以沒有再新增一次`)
    if (wanted.length > most) throw new UserError(`一次有 ${wanted.length.toLocaleString()} 筆符合，超過 ${most} 筆，所以都沒有新增到「${to.name}」。需要的話請用匯入或貼上。`)
    if (!wanted.length) return { ids: [] }
    let logged: string[] = []
    const at = new Date()
    const remember = (rows: string[], made: string[]) => this.#db.query(`insert into tabloom.automation_runs (automation_id, row_id, made_oid, made_id) select $1, x.row, $2, x.made from unnest($3::text[], $4::text[]) as x(row, made)
        on conflict (automation_id, row_id) do update set made_oid = excluded.made_oid, made_id = excluded.made_id, at = now()`, [rule.id, oid, rows, made])
    const asker = await this.#asker(cat, to, rule, actor)
    if (asker !== null) {
      const rows = await getRows(pool, cat, table, wanted), values = rows.map((r) => valuesOf(table, to, create!.values, r, zone, at))
      const numbering = await number(pool, cat, to, create!.values, values, zone, at, false)
      cat.held = []
      try {
        for (const v of values) await holdAdd(pool, cat, to, v, numbering)
        await remember(rows.map((r) => r.id!), (await this.#propose(pool, cat, cat.held, { database, user: asker })).map((id) => ASKED + id))
      } finally { cat.held = null }
      notes.push(`有 ${rows.length.toLocaleString()} 筆先送給負責人，同意後才會新增到「${to.name}」`)
      return { ids: [] }
    }
    try {
      const made = await transaction(pool, async (tx) => {
        const rows = await getRows(tx, cat, table, wanted), values = rows.map((r) => valuesOf(table, to, create!.values, r, zone, at))
        await number(tx, cat, to, create!.values, values, zone, at)
        const made = await insertRows(tx, cat, to, values)
        logged = await this.#history.save(tx, cat, to, made.map((id) => ({ id, action: 'insert' as const })), { database, user: rule.user! }, VIA)
        return { rows: rows.map((r) => r.id!), made }
      })
      await remember(made.rows, made.made)
      return { ids: made.made }
    } catch (e) {
      await this.#history.forget(logged)
      throw e
    }
  }

  /**
   * 新增要先經過同意時，由誰送出；null 是不用。設定的人可以直接新增，但改資料的人自己不行時也要同意，才不會繞過。
   * 這時用改資料的人的名義送，設定的人才能同意。
   */
  async #asker(cat: Catalog, to: Table, rule: Saved, actor: Actor) {
    if (!to.gate?.add) return null
    const gate = (await cat.meta.gates()).find((g) => g.table === to.name)
    if (!gate || (!gate.approvers.some((a) => a.user === actor.id) && (gate.held === null || gate.held.users.includes(actor.id)))) return actor.id
    return to.gate.holds ? rule.user! : null
  }

  /** 同意之後新增了：把等著的那一件換成新增的那一筆。 */
  async made(asked: string, id: string) {
    await this.#db.query('update tabloom.automation_runs set made_id = $2, at = now() where made_id = $1', [ASKED + asked, id])
  }

  /** 按錯又改回來、再改一次時，不要重複新增：上次新增的還在，而且新增後沒有人改過，就是還沒處理。 */
  async #open1(database: string, rule: string, db: Db, cat: Catalog, to: Table, oid: number, ids: string[], added: ReadonlySet<string>) {
    const { rows } = await this.#db.query<{ row: string; made: string }>(
      `select r.row_id as row, r.made_id as made from tabloom.automation_runs r where r.automation_id = $1 and r.row_id = any($2) and r.made_oid = $3
          and not exists (select from tabloom.history h where h.database_id = $4 and h.table_oid = $3 and h.row_id = r.made_id and h.action = 'update' and h.at >= r.at)`, [rule, ids.filter((id) => !added.has(id)), oid, database])
    const asked = rows.flatMap((r) => (r.made.startsWith(ASKED) ? [r.made.slice(ASKED.length)] : []))
    const { rows: still } = asked.length ? await this.#db.query<{ id: string }>(`select id::text from tabloom.proposals where id = any($1) and state = 'waiting'`, [asked]) : { rows: [] }
    const there = new Set([...still.map((p) => ASKED + p.id), ...(await getRows(db, cat, to, rows.filter((r) => !r.made.startsWith(ASKED)).map((r) => r.made))).map((r) => r.id)])
    const waiting = new Set(rows.filter((r) => there.has(r.made)).map((r) => r.row))
    return ids.filter((id) => !waiting.has(id))
  }

  // ---- 通知 ----

  /** 用收到的人的權限現讀；看不到那一筆就不列，看不到條件用的欄位時不說是什麼條件。 */
  async notices(db: Db, cat: Catalog, database: string, user: string): Promise<Notice[]> {
    const { rows } = await this.#db.query<Omit<Notice, 'label' | 'name'> & { name: string } & { filters: AutomationConfig['filters'] }>(
      `select n.id::text, a.name, n.table_name as table, n.row_id as row, u.email as by, n.at, a.config -> 'filters' as filters
         from tabloom.notices n join tabloom.automations a on a.id = n.automation_id left join tabloom.users u on u.id = n.by_id
        where n.database_id = $1 and n.user_id = $2 order by n.at desc, n.id desc limit ${MOST_NOTICES}`, [database, user])
    const open = rows.filter((r) => cat.tables.some((t) => t.name === r.table))
    if (!open.length) return []
    const seen = new Map((await read(db, cat, open)).map((s) => [JSON.stringify([s.table, s.row.id]), s.row]))
    return open.flatMap(({ filters, name, ...n }) => {
      const row = seen.get(JSON.stringify([n.table, n.row]))
      return row ? [{ ...n, name: seesCondition(cat, n.table, { filters }) ? name : null, label: nameOf(cat.table(n.table), row) ?? `第 ${n.row} 筆` }] : []
    })
  }

  /** 看過了，不再列出來。 */
  async seen(database: string, user: string, ids: string[]) {
    await this.#db.query('delete from tabloom.notices where database_id = $1 and user_id = $2 and id = any($3)', [database, user, ids])
  }
}

const GONE = '這個自動化已經刪除。'
const OUTSIDE = '要通知其他系統的自動化，只有管理者能設定。'
const HIDDEN = '有些同事看不到這張表的全部內容，這樣新增會讓他們看到。請管理者設定。'
