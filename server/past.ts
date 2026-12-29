import type pg from 'pg'
import { canMask } from '../shared/mask.ts'
import type { ColumnLimit, FieldKind, RowLimit } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { closableFields, columnNumbers } from './limits.ts'

// 同事移除之後再加回來、金鑰拿掉一張表之後再選回來，都沿用當時的限制，不會默默變成全部看得到。
// 這段時間沒有人替它跟著改名，所以一起記下當時每一欄的代號；對不上時寧可藏多一點。

/** 當時有哪些欄位；讀不到資料庫時是 null。 */
interface Snapshot { oid: string; fields: Record<string, { key: string; kind: FieldKind }> }
export interface Past { table: string; limit: RowLimit; snapshot: Snapshot | null }

export async function snapshots(db: Db, cat: Catalog, names: string[]) {
  const numbers = await columnNumbers(db, cat, cat.tables.filter((t) => names.includes(t.name)))
  return new Map([...numbers].map(([name, { oid, fields }]): [string, Snapshot] => [name, { oid, fields: Object.fromEntries(fields.map(({ field: f, key }) => [f.name, { key, kind: f.kind }])) }]))
}

/** 移除時先收起來，換掉這個人（或這把金鑰）在同一張表更早的。 */
export async function putAway(settings: Db, database: string, who: string, past: Past[]) {
  for (const { table, limit, snapshot } of past) {
    await settings.query(`insert into tabloom.past_limits values ($1, $2, $3, $4, $5) on conflict (database_id, who, table_name) do update set config = excluded.config, snapshot = excluded.snapshot`,
      [database, who, table, limit, snapshot && JSON.stringify(snapshot)])
  }
}

export async function forget(settings: Db, database: string, who: string, tables?: string[]) {
  await settings.query('delete from tabloom.past_limits where database_id = $1 and who = $2 and ($3::text[] is null or table_name = any($3))', [database, who, tables ?? null])
}

/** 收起來的限制換成現在的樣子。name 是收起來時的表名，table 是現在的。 */
export async function revive(settings: Db, db: Db, cat: Catalog, database: string, who: string): Promise<{ name: string; table: string; limit: RowLimit }[]> {
  const { rows } = await settings.query<{ name: string; limit: RowLimit; snapshot: Snapshot | null }>('select table_name as name, config as limit, snapshot from tabloom.past_limits where database_id = $1 and who = $2', [database, who])
  if (!rows.length) return []
  const now = await columnNumbers(db, cat, cat.tables)
  return rows.flatMap(({ name, limit, snapshot }) => {
    const [table, found] = [...now].find(([n, t]) => (snapshot ? t.oid === snapshot.oid : n === name)) ?? []
    return table === undefined ? [] : [{ name, table, limit: refit(cat, table, found!.fields.map(({ field, key }) => ({ name: field.name, key })), limit, snapshot) }]
  })
}

function refit(cat: Catalog, name: string, keys: { name: string; key: string }[], limit: RowLimit, snapshot: Snapshot | null): RowLimit {
  const HIDDEN: RowLimit = { match: 'all', filters: [], hidden: true }
  if (limit.hidden || !snapshot) return HIDDEN
  const table = cat.table(name)
  /** 當時的欄位現在叫什麼；類型換過的不算同一欄。 */
  const nowOf = (was: string) => {
    const old = snapshot.fields[was], current = old && keys.find((k) => k.key === old.key)
    return current && table.fields.find((f) => f.name === current.name && f.kind === old.kind)
  }
  const filters = []
  for (const f of limit.filters) {
    const field = nowOf(f.field)
    if (!field) return HIDDEN
    // 選項或名稱可能已經改了。找不到的「不是」會變成全部看得到，所以整張表先藏起來。
    if (f.value !== undefined && ['isNot', 'notContains'].includes(f.op) && !field.options?.includes(f.value)) return HIDDEN
    filters.push({ ...f, field: field.name })
  }
  const columns: Record<string, ColumnLimit> = {}
  if (limit.columns) {
    for (const f of closableFields(table)) {
      const key = keys.find((k) => k.name === f.name)!.key
      const [was, old] = Object.entries(snapshot.fields).find(([, o]) => o.key === key) ?? []
      // 這段時間新增的欄位先不給看。
      const how = old ? limit.columns[was!] : 'hide'
      if (how) columns[f.name] = how === 'mask' && (!canMask(f.kind) || f.kind !== old!.kind) ? 'hide' : how
    }
  }
  return { match: limit.match, filters, ...(Object.keys(columns).length && { columns }) }
}

/** 金鑰不能整張表藏起來，改成每一欄都不給看。 */
export const forKey = (cat: Catalog, table: string, limit: RowLimit): RowLimit =>
  limit.hidden ? { match: 'all', filters: [], columns: Object.fromEntries(closableFields(cat.table(table)).map((f) => [f.name, 'hide' as const])) } : limit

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
