import { isDeepStrictEqual } from 'node:util'
import type pg from 'pg'
import { canMask } from '../../shared/access/mask.ts'
import { ownsTable, type ColumnLimit, type Field, type RowLimit, type Table } from '../../shared/types.ts'
import { type Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { closableFields, columnNumbers } from './limits.ts'

// 同事移除之後再加回來、金鑰拿掉一張表之後再選回來，都沿用當時的限制，不會默默變成全部看得到。
// 這段時間沒有人替它跟著改名，也沒有人擋下會搬走內容的調整，所以記下當時的樣子；有任何對不上的，寧可藏多一點。

type Shape = { key: string; kind: Field['kind']; /** 選項的寫法與順序。 */ options?: string[]; /** 連到哪一張表、用哪一欄當名稱。 */ to?: string }
/** 當時的樣子。known 是每一張表（用編號）有哪些欄位。 */
interface Snapshot { fields: Record<string, Shape>; known: Record<string, string[]> }
export interface Past { oid: string; table: string; limit: RowLimit; snapshot: Snapshot | null }
interface Now { oid: string; fields: Record<string, Shape> }

const HIDDEN: RowLimit = { match: 'all', filters: [], hidden: true }
/** 移除時連不上資料庫，不知道是哪一張表。 */
export const UNKNOWN = '0'

/** 現在每一張表的樣子，照名稱。 */
export async function shapes(db: Db, cat: Catalog): Promise<Map<string, Now>> {
  const numbers = await columnNumbers(db, cat, cat.tables)
  const labelOf = (name: string) => { const to = numbers.get(name); return to && `${to.oid}/${to.fields.find((f) => f.field.name === cat.table(name).labelField)?.key ?? ''}` }
  return new Map([...numbers].map(([name, { oid, fields }]) => [name, { oid, fields: Object.fromEntries(fields.map(({ field: f, key }) =>
    [f.name, { key, kind: f.kind, ...(f.options && { options: f.options }), ...(f.linkTable && { to: labelOf(f.linkTable) }) }])) }]))
}

const knownIn = (now: Map<string, Now>) => Object.fromEntries([...now.values()].map((t) => [t.oid, Object.values(t.fields).map((f) => f.key)]))

/** 移除時收起來。now 是 null 表示讀不到資料庫。 */
export async function putAway(settings: Db, database: string, who: string, limits: { table: string; limit: RowLimit }[], now: Map<string, Now> | null) {
  const known = now && knownIn(now)
  for (const { table, limit } of limits) {
    const at = now?.get(table)
    await settings.query(`insert into tabloom.past_limits values ($1, $2, $3, $4, $5, $6) on conflict (database_id, who, table_oid) do update set table_name = excluded.table_name, config = excluded.config, snapshot = excluded.snapshot`,
      [database, who, at?.oid ?? UNKNOWN, table, limit, at ? JSON.stringify({ fields: at.fields, known }) : null])
  }
}

export async function forget(settings: Db, database: string, who: string, oids?: string[]) {
  await settings.query('delete from tabloom.past_limits where database_id = $1 and who = $2 and ($3::bigint[] is null or table_oid = any($3))', [database, who, oids ?? null])
}

const read = async (settings: Db, database: string, who: string) =>
  (await settings.query<Past>('select table_oid::text as oid, table_name as "table", config as limit, snapshot from tabloom.past_limits where database_id = $1 and who = $2', [database, who])).rows

/** 名稱或選項改了，用到它的條件指的可能已經是別的，所以之後不能照用。 */
export async function outdate(settings: Db, database: string, names: string[]) {
  const words = names.filter((n) => n.trim())
  if (!words.length) return
  await settings.query(`update tabloom.past_limits p set snapshot = null where database_id = $1 and snapshot is not null and exists (
    select from jsonb_array_elements(config -> 'filters') f, unnest($2::text[]) n where f ->> 'value' <> '' and (strpos(lower(n), lower(f ->> 'value')) > 0 or strpos(lower(f ->> 'value'), lower(n)) > 0))`, [database, words])
}

/** 收起來的限制換成這張表現在的樣子。lost 表示藏起來的欄位已經不在這張表，內容可能搬到了別的地方。 */
function refit(table: Table, now: Now, { limit, snapshot }: Past): { limit: RowLimit; lost?: true } {
  if (!snapshot) return { limit: HIDDEN }
  const keys = new Set(Object.values(now.fields).map((f) => f.key))
  const lost = Object.keys(limit.columns ?? {}).some((c) => !snapshot.fields[c] || !keys.has(snapshot.fields[c].key))
  if (limit.hidden || lost) return { limit: HIDDEN, ...(lost && { lost }) }
  const filters = []
  for (const f of limit.filters) {
    const was = snapshot.fields[f.field], [name, is] = Object.entries(now.fields).find(([, x]) => x.key === was?.key) ?? []
    // 存成 jsonb 之後順序會變，所以不能比文字。
    if (name === undefined || !isDeepStrictEqual(JSON.parse(JSON.stringify(is)), was)) return { limit: HIDDEN }
    filters.push({ ...f, field: name })
  }
  const columns: Record<string, ColumnLimit> = {}
  for (const f of closableFields(table)) {
    const [was, old] = Object.entries(snapshot.fields).find(([, o]) => o.key === now.fields[f.name]!.key) ?? []
    // 這段時間新增的欄位先不給看。
    const how = old ? limit.columns?.[was!] : 'hide'
    if (how) columns[f.name] = how === 'mask' && (!canMask(f.kind) || f.kind !== old!.kind) ? 'hide' : how
  }
  return { limit: { match: limit.match, filters, ...(Object.keys(columns).length && { columns }) } }
}

/** 金鑰再選回來的表格要沿用什麼，照現在的表名。金鑰不能整張表藏起來，所以改成每一欄都不給看。 */
export async function reviveKey(settings: Db, database: string, who: string, cat: Catalog, now: () => Promise<Map<string, Now>>) {
  const past = await read(settings, database, who), found = new Map<string, RowLimit>()
  if (!past.length) return found
  for (const [name, at] of await now()) {
    const p = past.find((x) => x.oid === at.oid)
    if (!p) continue
    const table = cat.table(name), { limit } = refit(table, at, p)
    found.set(name, limit.hidden ? { match: 'all', filters: [], columns: Object.fromEntries(closableFields(table).map((f) => [f.name, 'hide' as const])) } : limit)
  }
  return found
}

/** 同事加回來時每一張表的限制。他不在的時候新增的表格與欄位也先不給看，因為裡面可能有從藏起來的地方搬過去的內容。 */
export async function reviveMember(settings: Db, database: string, who: string, cat: Catalog, db: Db): Promise<{ table: string; limit: RowLimit }[]> {
  const past = await read(settings, database, who)
  if (!past.length) return []
  const now = await shapes(db, cat), known = past.find((p) => p.snapshot)?.snapshot?.known
  const fits = new Map(past.flatMap((p) => { const [name, at] = [...now].find(([, t]) => t.oid === p.oid) ?? []; return name === undefined ? [] : [[name, refit(cat.table(name), at!, p)] as const] }))
  const all = !known || past.some((p) => p.oid === UNKNOWN) || [...fits.values()].some((f) => f.lost)
  // 不是用管理者的帳號建立的表格本來就不能限制；明細表跟著寬表。
  return cat.tables.filter((t) => ownsTable(t) && !cat.cellsIn(t.name).length).flatMap((t) => {
    const { oid, fields } = now.get(t.name)!, was = known?.[oid]
    const added = was ? closableFields(t).filter((f) => !was.includes(fields[f.name]!.key)) : []
    const limit = all || !was ? HIDDEN : fits.get(t.name)?.limit ?? (added.length ? { ...HIDDEN, hidden: undefined, columns: Object.fromEntries(added.map((f) => [f.name, 'hide' as const])) } : null)
    return limit ? [{ table: t.name, limit }] : []
  })
}

/** 套用一個限制；不行的話回到之前，由呼叫的人改用更嚴的。 */
export async function attempt(tx: pg.PoolClient, run: () => Promise<unknown>) {
  await tx.query('savepoint attempt')
  try {
    await run()
    await tx.query('release savepoint attempt')
    return true
  } catch {
    await tx.query('rollback to savepoint attempt')
    return false
  }
}
