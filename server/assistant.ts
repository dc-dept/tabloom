import { PLAIN } from '../shared/theme.ts'
import type pg from 'pg'
import { createHash, randomBytes } from 'node:crypto'
import { FREE_ROWS, isBorrowed, KEY_DAYS, type CellValue, type Change, type Field, type FieldEdit, type KeyChange, type KeyPreview, type KeySettings, type Me, type MemberKey, type Row, type Table } from '../shared/types.ts'
import { saveAi } from './aiAccess.ts'
import type { Catalog } from './catalog.ts'
import { updateRows } from './changes.ts'
import { quote, transaction, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { nameLinks, type Entry } from './history.ts'
import { convert } from './import.ts'
import { codeField, getRows, holdAdd, holdsAdd, insertRows, similarValues } from './rows.ts'
import { Secrets } from './secrets.ts'

// 個人金鑰：AI 助理用本人的資料庫帳號做事，能做的是本人當下的權限，再減去沒勾選的。
// 只能查、新增、修改與建立新表。刪除、改欄位、改權限一律沒有對應的功能。

const PREFIX = 'tabloom_me_'
const newToken = () => PREFIX + randomBytes(32).toString('base64url')
const hash = (token: string) => createHash('sha256').update(token).digest()
export const isMemberToken = (token: string) => token.startsWith(PREFIX)

/** 一小時內最多建立幾張表，免得寫錯的程式一直建。 */
const NEW_TABLES = 5
/** 一把金鑰最多有幾件事在等確認。 */
const MAX_WAITING = 20
const WAITING_DAYS = 7
const UNDO_DAYS = 30

export interface UsedKey { id: string; name: string; database: string; me: Me; /** null 是本人看得到的全部。 */ tables: ReadonlySet<string> | null; write: boolean; create: boolean; confirm: boolean }

/** 一筆新增或修改；id 只有修改時才有，expect 是送出當時的內容，doubt 是 AI 說哪裡不確定，source 是它抄下的原文。 */
export interface Item { id?: string; doubt?: string; source?: string; values: Record<string, CellValue>; expect?: Record<string, CellValue> }
/** 建立新表沒有內容要留。 */
/** AI 附上的整份原文，以及用到了哪幾句（內容本來就一樣、不必改的也算），才算得出還有哪幾句沒處理。 */
export interface Basis { letter?: string; sources?: string[] }
type Payload = Basis & ({ items: Item[] } | { undo: Change })
interface Owner { database: string; user: string }

const GONE = '找不到這把金鑰，可能已經刪除。'

export class MemberKeys {
  readonly #db: pg.Pool
  readonly #secrets: Secrets
  constructor(db: pg.Pool, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom assistant changes')
  }

  async purge() {
    await this.#db.query(`delete from tabloom.key_changes where at < now() - make_interval(days => case when state = 'waiting' then $1::int else $2::int end)`, [WAITING_DAYS, UNDO_DAYS])
  }

  // ---- 金鑰 ----

  /** names 是呼叫的人看得到的表格，編號對應名稱；看不到的不列出來。user 是 null 時列出這個資料庫每個人的。 */
  async list(database: string, user: string | null, names: ReadonlyMap<string, string>): Promise<MemberKey[]> {
    const { rows } = await this.#db.query<Omit<MemberKey, 'tables'> & { oids: string[] }>(
      `select k.id::text, k.name, k.tables::text[] as oids, k.can_write as write, k.can_create as create, k.confirm_writes as confirm, to_json(k.used_at) #>> '{}' as "usedAt", to_json(k.expires_at) #>> '{}' as "expiresAt", u.email as who
         from tabloom.member_keys k join tabloom.users u on u.id = k.user_id
        where k.database_id = $1 and ($2::bigint is null or k.user_id = $2) order by k.id`, [database, user])
    return rows.map(({ oids, who, ...k }) => ({ ...k, tables: oids.flatMap((o) => names.get(o) ?? []), ...(user === null && { who }) }))
  }

  /** 金鑰只在建立或更換時出現一次。 */
  async add({ database, user }: Owner, { name, write, create, confirm = false }: KeySettings, oids: string[], days: number): Promise<{ token: string }> {
    checkSettings(name, oids, create)
    if (!KEY_DAYS.includes(days)) throw new UserError('請選擇可以用多久。')
    const token = newToken()
    await this.#db.query(`insert into tabloom.member_keys (database_id, user_id, name, token_hash, tables, can_write, can_create, expires_at, confirm_writes)
      values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8), $9)`, [database, user, name.trim(), hash(token), oids, write, create, days, confirm])
    await saveAi(this.#db, user, 'before')
    return { token }
  }

  async change({ database, user }: Owner, id: string, { name, write, create, confirm }: KeySettings, oids: string[]) {
    checkSettings(name, oids, create)
    const { rowCount } = await this.#db.query('update tabloom.member_keys set name = $4, tables = $5, can_write = $6, can_create = $7, confirm_writes = coalesce($8, confirm_writes) where id = $1 and database_id = $2 and user_id = $3',
      [id, database, user, name.trim(), oids, write, create, confirm ?? null])
    if (!rowCount) throw new UserError(GONE, 404)
    // 收回修改的權限時，還沒確認的也不再等。
    if (!write) await this.#db.query(`delete from tabloom.key_changes where key_id = $1 and state = 'waiting'`, [id])
  }

  /** 換一把新的，舊的馬上失效。 */
  async renew({ database, user }: Owner, id: string, days: number): Promise<{ token: string }> {
    if (!KEY_DAYS.includes(days)) throw new UserError('請選擇可以用多久。')
    const token = newToken()
    const { rowCount } = await this.#db.query('update tabloom.member_keys set token_hash = $4, expires_at = now() + make_interval(days => $5) where id = $1 and database_id = $2 and user_id = $3',
      [id, database, user, hash(token), days])
    if (!rowCount) throw new UserError(GONE, 404)
    return { token }
  }

  /** user 是 null 時由管理者停用別人的。 */
  async remove(database: string, user: string | null, id: string) {
    const { rowCount } = await this.#db.query(
      `with gone as (delete from tabloom.member_keys where id = $1 and database_id = $2 and ($3::bigint is null or user_id = $3) returning id),
            waiting as (delete from tabloom.key_changes where key_id in (select id from gone) and state = 'waiting')
       select from gone`, [id, database, user])
    if (!rowCount) throw new UserError(GONE, 404)
  }

  /** 每次都重新讀取：停用、到期、改勾選或離開資料庫，下一次就生效。認不得時是 null。 */
  async use(token: string): Promise<UsedKey | null> { return this.#use('k.token_hash = $1', hash(token)) }

  /** 平台已經確認是誰，不必再帶金鑰；能做什麼看他最新開的那一把。它到期就不能用，不會退回更早、範圍可能更大的。 */
  async useOf(user: string): Promise<UsedKey | null> { return this.#use('k.id = (select max(id) from tabloom.member_keys where user_id = $1)', user) }

  /** 由平台確認身分時，每個人只有一份範圍；開新的就取代以前的，在別的資料庫開的也一樣。 */
  async replace(owner: Owner, settings: KeySettings, oids: string[], days: number) {
    const { token } = await this.add(owner, settings, oids, days)
    await this.#db.query(
      `with gone as (delete from tabloom.member_keys where user_id = $1 and id < (select id from tabloom.member_keys where token_hash = $2) returning id)
       delete from tabloom.key_changes where key_id in (select id from gone) and state = 'waiting'`, [owner.user, hash(token)])
  }

  async #use(which: string, value: Buffer | string): Promise<UsedKey | null> {
    const { rows: [k] } = await this.#db.query<Omit<UsedKey, 'tables' | 'me'> & Me & { user: string; oids: string[]; stale: boolean }>(
      `select k.id::text, k.name, k.database_id::text as database, k.tables::text[] as oids, k.can_write as write, k.can_create as create, k.confirm_writes as confirm, u.id::text as user, u.email,
              coalesce(k.used_at < now() - interval '1 minute', true) as stale
         from tabloom.member_keys k join tabloom.users u on u.id = k.user_id
        where ${which} and u.active and k.expires_at > now()`, [value])
    if (!k) return null
    if (k.stale) await this.#db.query('update tabloom.member_keys set used_at = now() where id = $1', [k.id])
    // 就算本人是系統管理員，金鑰也不是。
    return { id: k.id, name: k.name, database: k.database, me: { id: k.user, email: k.email, admin: false, display: PLAIN }, tables: new Set(k.oids), write: k.write, create: k.create, confirm: k.confirm }
  }

  // ---- 修改 ----

  /**
   * 先占好這次的筆數，再去寫入：同一個人的要求在這裡排隊，所以拆成很多小批、同時送或多開幾把金鑰，都不會超過上限。
   * 超過時整批改成等本人確認；本人要求每次確認時，一筆也要等。
   */
  async reserve(key: UsedKey, table: string, action: 'insert' | 'update', items: Item[], /** 有疑問的不管幾筆都要等。 */ ask = false, basis: Basis = {}): Promise<{ id: string; state: 'waiting' | 'done' }> {
    return transaction(this.#db, async (tx) => {
      await this.#lock(tx, key, 'can_write')
      const { rows: [n] } = await tx.query<{ rows: string; waiting: string }>(
        `select coalesce(sum(rows) filter (where not confirmed and action <> 'create' and state in ('done', 'undone') and at > now() - interval '1 hour'), 0)::text as rows,
                count(*) filter (where state = 'waiting')::text as waiting from tabloom.key_changes where database_id = $1 and user_id = $2`, [key.database, key.me.id])
      const state = ask || key.confirm || Number(n!.rows) + items.length > FREE_ROWS ? 'waiting' : 'done'
      if (state === 'waiting' && Number(n!.waiting) >= MAX_WAITING) throw new UserError(`已經有 ${MAX_WAITING} 件修改在等本人確認，請先請他到 tabloom 處理。`, 409)
      const payload = state === 'waiting' ? this.#seal({ items, ...basis }, { database: key.database, user: key.me.id }) : null
      const { rows: [r] } = await tx.query<{ id: string }>(
        `insert into tabloom.key_changes (database_id, user_id, key_id, key_name, table_oid, action, rows, state, payload) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id::text`,
        [key.database, key.me.id, key.id, key.name, table, action, items.length, state, payload])
      return { id: r!.id, state }
    })
  }

  /** 占一張新表的名額。建好後用 created 補上編號，失敗時用 forget 還回去。 */
  async reserveTable(key: UsedKey): Promise<string> {
    return transaction(this.#db, async (tx) => {
      await this.#lock(tx, key, 'can_create')
      const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from tabloom.key_changes where database_id = $1 and user_id = $2 and action = 'create' and at > now() - interval '1 hour'`, [key.database, key.me.id])
      if (n!.n >= NEW_TABLES) throw new UserError(`一小時內最多建立 ${NEW_TABLES} 張新表，請稍後再試，或請本人在 tabloom 建立。`, 429)
      const { rows: [r] } = await tx.query<{ id: string }>(
        `insert into tabloom.key_changes (database_id, user_id, key_id, key_name, table_oid, action, rows, state) values ($1, $2, $3, $4, 0, 'create', 0, 'done') returning id::text`, [key.database, key.me.id, key.id, key.name])
      return r!.id
    })
  }

  async #lock(tx: Db, key: UsedKey, needs: 'can_write' | 'can_create') {
    await tx.query('select from tabloom.members where database_id = $1 and user_id = $2 for no key update', [key.database, key.me.id])
    const { rowCount } = await tx.query(`select from tabloom.member_keys where id = $1 and ${needs} for update`, [key.id])
    if (!rowCount) throw new UserError('這把金鑰已經停用，或不能再做這件事。', 403)
  }

  /** 新表建好後，這把金鑰也看得到它。 */
  async created(key: UsedKey, change: string, table: string) {
    await this.#db.query('update tabloom.key_changes set table_oid = $2 where id = $1', [change, table])
    await this.#db.query('update tabloom.member_keys set tables = array_append(tables, $2::bigint) where id = $1', [key.id, table])
  }

  /** 本人只同意了其中幾筆，剩下的留著等他決定，不會不見。 */
  async leave(owner: Owner, id: string, items: Item[], { letter, sources }: Basis) {
    const { rows: [left] } = await this.#db.query<{ id: string }>(`insert into tabloom.key_changes (database_id, user_id, key_id, key_name, table_oid, action, rows, state, payload, at)
      select database_id, user_id, key_id, key_name, table_oid, action, $2, 'waiting', $3, at from tabloom.key_changes where id = $1 returning id::text`, [id, items.length, this.#seal({ items, letter, sources }, owner)])
    return left!.id
  }

  async forget(id: string) {
    await this.#db.query('delete from tabloom.key_changes where id = $1', [id])
  }

  /** rows 是本人只同意其中幾筆時，實際寫入的筆數。 */
  async saveUndo(id: string, owner: Owner, undo: Change, sources: string[] | undefined, rows: number | null = null) {
    await this.#db.query('update tabloom.key_changes set payload = $2, rows = coalesce($3, rows) where id = $1', [id, this.#seal({ undo, sources }, owner), rows])
  }

  #seal(payload: Payload, { database, user }: Owner) {
    return this.#secrets.encrypt(JSON.stringify(payload), `${database}/${user}`)
  }

  /** 等確認的全部列出來，其他的列最近 50 件。 */
  async changes({ database, user }: Owner, names: ReadonlyMap<string, string>, id: string | null = null): Promise<(KeyChange & { payload: Payload | null; confirmed: boolean })[]> {
    const { rows } = await this.#db.query<Omit<KeyChange, 'table' | 'undoable'> & { oid: string; payload: Buffer | null; confirmed: boolean }>(
      `select id::text, key_name as key, table_oid::text as oid, action, rows, state, confirmed, to_json(at) #>> '{}' as at, payload from tabloom.key_changes
        where database_id = $1 and user_id = $2 and ($3::bigint is null or id = $3) order by state = 'waiting' desc, case when state = 'waiting' then id end, id desc limit 50`, [database, user, id])
    return rows.map(({ oid, payload, ...c }) => {
      const open = payload && id !== null ? JSON.parse(this.#secrets.decrypt(payload, `${database}/${user}`)) as Payload : null
      return { ...c, table: names.get(oid) ?? null, undoable: c.state === 'done' && payload !== null, payload: open }
    })
  }

  /** 有沒有還能用的金鑰、有沒有等確認的，以及 AI 直接做完的最後一件；還沒寫完的不算。 */
  async pulse({ database, user }: Owner) {
    const { rows: [r] } = await this.#db.query<{ active: boolean; waiting: boolean; latest: string; advised: string | null }>(
      `select exists (select from tabloom.member_keys where database_id = $1 and user_id = $2 and expires_at > now()) as active, coalesce(bool_or(state = 'waiting'), false) as waiting,
              (select max(id)::text from tabloom.advice where database_id = $1 and user_id = $2) as advised,
              coalesce(max(id) filter (where state = 'done' and not confirmed and (payload is not null or (action = 'create' and table_oid <> 0))), 0)::text as latest
         from tabloom.key_changes where database_id = $1 and user_id = $2`, [database, user])
    return r!
  }

  /** 同一把金鑰前後半小時內送來的，連同 id 這一次：用到原文的哪幾句。一封信常常分成修改和新增兩次送。 */
  async around({ database, user }: Owner, key: { id: string } | { change: string }): Promise<{ letter?: string; sources: string[] }> {
    const { rows } = await this.#db.query<{ id: string; payload: Buffer }>(
      `select k.id::text, k.payload from tabloom.key_changes k, (select $3::bigint as key_id, now() as at where $4::bigint is null union all select key_id, at from tabloom.key_changes where id = $4) x
        where k.database_id = $1 and k.user_id = $2 and k.key_id = x.key_id and k.payload is not null and k.at between x.at - interval '30 minutes' and x.at + interval '30 minutes'`,
      [database, user, 'id' in key ? key.id : null, 'change' in key ? key.change : null])
    const all = rows.map((r) => ({ id: r.id, payload: JSON.parse(this.#secrets.decrypt(r.payload, `${database}/${user}`)) as Payload }))
    const own = 'change' in key ? all.find((r) => r.id === key.change)?.payload : undefined
    return { letter: own?.letter, sources: all.flatMap(({ payload }) => payload.sources ?? []) }
  }

  async one(owner: Owner, id: string, names: ReadonlyMap<string, string>) {
    const [change] = await this.changes(owner, names, id)
    if (!change) throw new UserError('找不到這次的修改，可能已經過期。', 404)
    return change
  }

  /** 只有還在原本狀態時才會換，按兩下或開兩個視窗都只會做一次。 */
  async move({ database, user }: Owner, id: string, from: KeyChange['state'], to: KeyChange['state']) {
    const { rowCount } = await this.#db.query(
      `update tabloom.key_changes set state = $5, confirmed = confirmed or $4 = 'waiting', payload = case when $5 in ('refused', 'undone') then null else payload end
        where id = $3 and database_id = $1 and user_id = $2 and state = $4`, [database, user, id, from, to])
    if (!rowCount) throw new UserError('這次的修改已經處理過了。', 409)
  }

  /** 還沒決定時換掉內容；已經同意或退回的不能再改。 */
  async revise({ database, user }: Owner, id: string, items: Item[], { letter, sources }: Basis) {
    const { rowCount } = await this.#db.query(`update tabloom.key_changes set payload = $4 where id = $3 and database_id = $1 and user_id = $2 and state = 'waiting'`,
      [database, user, id, this.#seal({ items, letter, sources }, { database, user })])
    if (!rowCount) throw new UserError('這次的修改已經處理過了。', 409)
  }

  /** 沒有做成時放回原本的狀態與內容。 */
  async putBack(owner: Owner, id: string, state: 'waiting' | 'done', payload: Payload) {
    await this.#db.query(`update tabloom.key_changes set state = $2, confirmed = confirmed and $2 = 'done', payload = $3 where id = $1`, [id, state, this.#seal(payload, owner)])
  }
}

function checkSettings(name: string, oids: string[], create: boolean) {
  if (!name.trim()) throw new UserError('請輸入給哪個 AI 用，例如「我的助理」。')
  if (!oids.length && !create) throw new UserError('請至少選一張表格。')
}

/** 編號對應名稱。 */
export async function tableNames(db: Db, cat: Catalog): Promise<Map<string, string>> {
  const { rows } = await db.query<{ oid: string; name: string }>(
    `select c.oid::text as oid, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = any($2)`, [cat.schema, cat.tables.map((t) => t.name)])
  return new Map(rows.map((r) => [r.oid, r.name]))
}

export interface RowInput { id?: string; doubt?: string; source?: string; values: { field: string; value: string | number | boolean | null }[] }

/** 把 AI 寫的文字轉成欄位的內容；cat 只有這把金鑰看得到的。有一格不對就整批退回，並說出是哪一格。 */
export async function readItems(tx: pg.PoolClient, cat: Catalog, table: Table, action: 'insert' | 'update', rows: RowInput[]): Promise<Item[]> {
  if (!table.can[action]) throw new UserError(`本人不能${action === 'insert' ? '新增' : '修改'}「${table.name}」的資料，所以金鑰也不能。`, 403)
  const items: Item[] = rows.map(({ id, doubt, source }) => ({ ...(id !== undefined && { id }), ...(doubt?.trim() && { doubt: doubt.trim() }), ...(source?.trim() && { source: source.trim() }), values: {} }))
  if (action === 'update' && new Set(rows.map((r) => r.id)).size !== rows.length) throw new UserError('同一筆資料只能出現一次，請把要改的欄位寫在一起。')
  const cells = new Map<Field, { row: number; text: string }[]>()
  for (const [row, { values }] of rows.entries()) {
    if (new Set(values.map((v) => v.field)).size !== values.length) throw new UserError(`第 ${row + 1} 筆有欄位寫了兩次。`)
    for (const { field, value } of values) {
      const f = cat.field(table, field)
      if (f.readonly) throw new UserError(`「${field}」是自動產生的，不能填。`)
      if (!cells.has(f)) cells.set(f, [])
      cells.get(f)!.push({ row, text: value === null ? '' : String(value) })
    }
  }
  for (const [f, list] of cells) {
    for (const { row, text } of list) {
      // 不知道對方在哪個時區，沒寫清楚時存進去的時間會差好幾個小時。
      if (f.kind === 'datetime' && text.trim() && !/(Z|[+-]\d\d:?\d\d)$/i.test(text.trim())) throw new UserError(`第 ${row + 1} 筆的「${f.name}」要寫出時區，例如 2026-12-28T15:00:00+08:00。`)
    }
    for (const [i, v] of (await convert(tx, cat, f, list.map((c) => c.text))).entries()) {
      const { row, text } = list[i]!
      if (v === undefined) throw new UserError(`第 ${row + 1} 筆的「${f.name}」不能填「${text.slice(0, 40)}」。${await whatFits(tx, cat, f, text)}`)
      items[row]!.values[f.name] = f.kind === 'checkbox' ? v === 'true' : v
    }
  }
  // 抄錯數字最難發現，所以先和它自己抄的原文對一次；它說得出原因的，交給本人決定。
  for (const [i, { source, doubt, values }] of items.entries()) {
    const wrong = source && !doubt && Object.entries(values).find(([name, v]) => !backed(cat.field(table, name), v, source))
    if (wrong) throw new UserError(`第 ${i + 1} 筆的「${wrong[0]}」是 ${wrong[1]}，但你抄的原文裡沒有這個${cat.field(table, wrong[0]).kind === 'number' ? '數字' : '日期'}。抄錯了請改正；確定沒錯，就在 doubt 寫出是怎麼來的，讓本人決定。`)
  }
  if (action === 'insert') {
    const empty = items.findIndex((i) => Object.values(i.values).every((v) => v === null || v === false))
    if (empty >= 0) throw new UserError(`第 ${empty + 1} 筆沒有內容。`)
    return items
  }
  const found = new Map((await getRows(tx, cat, table, items.map((i) => i.id!))).map((r) => [r.id, r]))
  const missing = items.find((i) => !found.has(i.id!))
  // 看不到的和不存在的說法相同。
  if (missing) throw new UserError(`「${table.name}」裡沒有 id 是「${missing.id}」的資料，請先用 query_table 查出 id。`, 404)
  return items.flatMap((i) => {
    const now = found.get(i.id!)!.values
    const names = Object.keys(i.values).filter((n) => i.values[n] !== (now[n] ?? null))
    const pick = (from: Record<string, CellValue>) => Object.fromEntries(names.map((n) => [n, from[n] ?? null]))
    return names.length ? [{ ...i, values: pick(i.values), expect: pick(now) }] : []
  })
}

/** 日期或數字在不在原文裡；原文沒有寫數字（例如「下週三」「三千元」）時看不出來，當作有。 */
export function backed(f: Pick<Field, 'kind'>, value: CellValue, source: string) {
  if (value === null || (f.kind !== 'number' && f.kind !== 'date')) return true
  const said = new Set((source.normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(\.\d+)?/g) ?? []).map(Number))
  if (!said.size) return true
  if (f.kind === 'date') { const [, month, day] = String(value).split('-').map(Number); return said.has(day!) && (said.has(month!) || !/\d\s*[月/.-]\s*\d/.test(source)) }
  // 「三萬」「一千二」也看不出來。
  if (/[一二兩三四五六七八九十][十百千萬億]/.test(source)) return true
  const n = Math.abs(Number(value))
  // 三萬寫成 3 萬、25% 寫成 0.25。
  return n === 0 || [1, 1e3, 1e4, 1e6, 1e8, 0.01].some((by) => [...said].some((s) => Math.abs(s * by - n) < 1e-9 * Math.max(1, n)))
}

/** 比對時不看空白、標點與全形半形。 */
const bare = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
/** 整份原文裡，還沒有對應到任何一筆的句子；招呼、開場白與署名不算。 */
export function unusedLines(letter: string, sources: string[]): string[] {
  const used = sources.map(bare).filter(Boolean)
  const covered = (part: string) => { const p = bare(part); return p.length < 2 || used.some((s) => s.includes(p) || (s.length > 3 && p.includes(s))) }
  // 開頭有招呼的信，最後短短一行是署名。
  const signed = GREETING.test(letter.trim()) ? letter.trim().replace(/\n\s*[^\d\n，,。；;]{2,10}$/, '') : letter
  // 一句裡只處理了一半時，只列沒處理的那一半；「1,250」的逗號不算斷開，「另外新增：」這種開場不列。
  return signed.split(/[\n。；;！!]|(?<=[\s：:])(?=\d{1,2}[.、)]\s*\D)/).flatMap((line) => {
    const text = line.replace(/^\s*(\d{1,2}[.、)]\s*(?=\D)|[-*•・]\s*)/, '').trim()
    const left = text.split(/，|,(?!\d{3})|(?<=[：:])(?!\d{2})/).filter((part) => !/[：:]$/.test(part) && !covered(part)).map((part) => part.trim()).join('，')
    return left.length < 3 || (!/\d/.test(left) && GREETING.test(left)) ? [] : [left]
  })
}
const GREETING = /^(您好|你好|各位|大家好|哈囉|嗨|hi|hello|dear|謝謝|感謝|多謝|麻煩|敬上|順頌|祝|以上|此致|best|regards|thanks)/i

export async function whatFits(db: Db, cat: Catalog, f: Field, text: string) {
  if (f.kind === 'select' || f.kind === 'multi') return `可以填：${f.options!.join('、')}${f.kind === 'multi' ? '；好幾項用頓號隔開' : ''}。`
  if (f.kind === 'number') return '請填數字。'
  if (f.kind === 'date') return '請寫成 YYYY-MM-DD。'
  if (f.kind === 'image') return '請填圖片的網址。'
  if (f.kind === 'file') return '檔案要在畫面上放，不能用寫的。'
  if (f.kind === 'person') return '請填成員的 email。'
  if (f.linkTable) {
    const to = cat.table(f.linkTable)
    const similar = to.labelField ? await similarValues(db, cat, to, to.labelField, text) : []
    return `「${to.name}」裡沒有這個名稱，或有好幾筆同名${similar.length ? `。相近的有：${similar.join('、')}` : ''}。`
  }
  return ''
}

/** 真正寫入，用本人的權限。回傳寫好的資料與怎麼復原。 */
export async function writeItems(tx: pg.PoolClient, cat: Catalog, table: Table, items: Item[], log: Entry[]) {
  const updated = await updateRows(tx, cat, table, items.filter((i) => i.id !== undefined).map((i) => ({ id: i.id!, values: i.values, expect: i.expect })), log)
  const fresh = items.flatMap((i) => (i.id === undefined ? [i.values] : [])), wait = holdsAdd(table)
  if (wait) for (const values of fresh) await holdAdd(tx, cat, table, values)
  const added = await getRows(tx, cat, table, wait ? [] : await insertRows(tx, cat, table, fresh))
  log.push(...added.map((r) => ({ id: r.id!, action: 'insert' as const })))
  const undo: Change = { update: updated.undo, remove: added.map((r) => r.id!) }
  // 整筆都在等負責人同意的還沒有改，不算在內。
  const changed = new Set(updated.undo.map((u) => u.id))
  return { rows: [...(table.gate?.holds ? updated.rows.filter((r) => changed.has(r.id!)) : updated.rows), ...added], undo, skipped: updated.skipped }
}

/** 要新增的哪幾筆，表裡已經有內容一樣的；AI 沒收到結果時常會再送一次。 */
export async function repeated(db: Db, cat: Catalog, table: Table, items: Item[]): Promise<ReadonlySet<Item>> {
  const label = table.labelField, pk = table.primaryKey
  const added = items.filter((i) => i.id === undefined && label && i.values[label])
  if (!label || !pk || !added.length) return new Set()
  const { rows } = await db.query<{ id: string }>(`select ${quote(pk)}::text as id from ${cat.ref(table)} where ${quote(label)}::text = any($1) limit 2000`, [added.map((i) => i.values[label])])
  const found = new Map<CellValue, Row[]>()
  for (const r of await getRows(db, cat, table, rows.map((r) => r.id))) found.set(r.values[label]!, [...found.get(r.values[label]!) ?? [], r])
  return new Set(added.filter((i) => found.get(i.values[label]!)?.some((r) => Object.entries(i.values).every(([n, v]) => (r.values[n] ?? null) === (v ?? null)))))
}

/** 原文裡說到「改之前」的數字或日期。 */
const OLD_VALUE = /(原[^\d，,；;。]{0,4}|由|從|舊[^\d，,；;。]{0,3})\s*\d[\d,./月日年-]*/g

/** 改錯了也不容易發現的：數字差了十倍以上、填成原文說的舊內容、改到別筆，或要新增的已經有同名的。不必 AI 自己說，都要本人看過。 */
export async function suspicious(db: Db, cat: Catalog, table: Table, items: Item[]): Promise<ReadonlyMap<Item, string>> {
  const found = new Map<Item, string>()
  const now = new Map((await getRows(db, cat, table, items.flatMap((i) => i.id ?? []))).map((r) => [r.id, r]))
  for (const item of items) for (const f of table.fields.filter((x) => x.kind === 'number' && !x.primaryKey && x.name in item.values)) {
    const [before, after] = [item.id === undefined ? 0 : Math.abs(Number(now.get(item.id)?.values[f.name] ?? 0)), Math.abs(Number(item.values[f.name] ?? 0))]
    if (before && after && Math.max(before / after, after / before) >= 10) found.set(item, `「${f.name}」和原本差了 ${Math.floor(Math.max(before / after, after / before))} 倍`)
  }
  // 「原訂 11/5，改為 11/15」填成 11/5。
  for (const item of items) for (const [name, v] of Object.entries(item.source ? item.values : {})) {
    const f = table.fields.find((x) => x.name === name), rest = item.source!.replace(OLD_VALUE, ' ')
    if (f && /\d/.test(rest) && backed(f, v, item.source!) && !backed(f, v, rest)) found.set(item, `「${name}」填的可能是改之前的內容，請對照原文`)
  }
  const code = codeField(table), said = new Map(items.map((i) => [i, i.source?.match(/[A-Za-z0-9][\w-]*\d[\w-]*/g) ?? []]))
  if (code && items.some((i) => i.id !== undefined && said.get(i)!.length)) {
    const { rows } = await db.query<{ v: string }>(`select distinct ${quote(code.name)}::text as v from ${cat.ref(table)} where ${quote(code.name)}::text = any($1)`, [[...said.values()].flat()])
    const known = new Set(rows.map((r) => r.v))
    for (const i of items) {
      const own = i.id === undefined ? null : now.get(i.id)?.values[code.name], other = said.get(i)!.find((c) => known.has(c))
      if (own && other && !i.source!.includes(String(own))) found.set(i, `原文說的是 ${other}，這一筆是 ${own}`)
    }
  }
  const label = table.fields.find((f) => f.name === table.labelField && f.kind === 'text' && !isBorrowed(f))
  const added = label ? items.filter((i) => i.id === undefined && i.values[label.name]) : []
  if (label && added.length) {
    // 本來就會重複的欄位（例如品名）不算。
    const col = quote(label.name)
    const { rows } = await db.query<{ v: string }>(`select ${col}::text as v from ${cat.ref(table)} where ${col}::text = any($1) and not exists (select from ${cat.ref(table)} where ${col} is not null group by ${col} having count(*) > 1) group by 1`, [added.map((i) => i.values[label.name])])
    const taken = new Set(rows.map((r) => r.v))
    for (const i of added) if (taken.has(String(i.values[label.name]))) found.set(i, `表裡已經有「${i.values[label.name]}」`)
  }
  return found
}

/** 給本人看的內容：每一筆會變成什麼樣子。改之前的內容現查，所以他後來看不到的不會出現。 */
export async function preview(db: Db, cat: Catalog, table: Table, items: Item[], change: KeyChange): Promise<KeyPreview> {
  const now = new Map((await getRows(db, cat, table, items.flatMap((i) => i.id ?? []))).map((r) => [r.id, r]))
  const seen = (name: string) => table.fields.some((f) => f.name === name)
  const [twins, odd] = await Promise.all([repeated(db, cat, table, items), suspicious(db, cat, table, items)])
  const coded = codeField(table)
  const rows = items.map((item) => {
    const { id, values, expect } = item
    const row = id === undefined ? undefined : now.get(id)
    const label = row && table.labelField ? row.labels[table.labelField] ?? row.values[table.labelField] : null
    const code = row && coded && row.values[coded.name]
    const edits: FieldEdit[] = Object.keys(values).filter(seen).map((field) => ({ field, before: row?.values[field] ?? null, after: values[field] ?? null, labels: {} }))
    return { name: id === undefined ? null : label === null || label === undefined ? `#${id}` : String(label), ...(code && { code: String(code) }), stale: id !== undefined && (!row || Object.keys(expect ?? {}).some((n) => (row.values[n] ?? null) !== expect![n])), ...(twins.has(item) ? { repeat: true } : odd.has(item) && { check: odd.get(item)! }), ...(item.doubt && { doubt: item.doubt }), ...(item.source && { source: item.source }), edits }
  })
  await nameLinks(db, cat, table, rows.flatMap((r) => r.edits))
  const used = new Set(rows.flatMap((r) => r.edits.map((e) => e.field)))
  return { change, fields: table.fields.map((f) => f.name).filter((n) => used.has(n)), rows }
}
