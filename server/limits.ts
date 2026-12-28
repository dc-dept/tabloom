import pg from 'pg'
import { isBorrowed, type Filter, type RowLimit, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { isPgError, UserError } from './errors.ts'
import { filterSql, Params } from './rows.ts'

// 每位同事看得到哪些資料，由 PostgreSQL 的資料列權限（RLS）執行，連直接連線也繞不過。
// 每張表一條「其他人照常使用」，再替受限制的角色各加一條只會縮小範圍的規則。

const EVERYONE = 'tabloom_everyone'
const PREFIX = 'tabloom_rows_'

/** 規則裡不能用參數，改用跳脫過的文字。 */
class Literals extends Params {
  override add(value: unknown) {
    return pg.escapeLiteral(String(value))
  }
}

function condition(cat: Catalog, table: Table, { match, filters }: RowLimit, email: string) {
  const parts = filters.map((f) => {
    const field = cat.field(table, f.field)
    if (isBorrowed(field) || field.via) throw new UserError(`「${f.field}」的內容存在別張表，不能用來限制看得到的資料。`)
    if (f.op === 'within') throw new UserError('「幾天內到期」每天都會變，不能用來限制看得到的資料。')
    const sql = filterSql(cat, table, f, new Literals(), { email }, quote(table.name))
    if (sql === null) throw new UserError(`「${f.field}」的條件還沒填完。`)
    return `(${sql})`
  })
  return parts.join(match === 'any' ? ' or ' : ' and ')
}

/** 還沒儲存前先看會剩下幾筆。 */
export async function previewLimit(db: Db, cat: Catalog, table: Table, limit: RowLimit, email: string) {
  const { rows: [r] } = await db.query<{ total: string; visible: string }>(
    `select count(*) as total, count(*) filter (where ${limit.filters.length ? condition(cat, table, limit, email) : 'true'}) as visible from ${cat.ref(table)}`)
  return { total: Number(r!.total), visible: Number(r!.visible) }
}

/** 換上新的條件；沒有條件就是全部都看得到。要在交易裡執行。 */
export async function applyLimit(tx: pg.PoolClient, cat: Catalog, table: Table, limit: RowLimit, member: { username: string; email: string }) {
  const ref = cat.ref(table)
  const role = quote(member.username)
  const policy = quote(PREFIX + member.username)
  const { rows: [now] } = await tx.query<{ mine: boolean; on: boolean }>(
    `select pg_has_role(relowner, 'usage') as mine, relrowsecurity as on from pg_class where oid = $1::regclass`, [ref])
  if (!now!.mine) throw new UserError(`「${table.name}」不是用你的資料庫帳號建立的，不能設定誰看得到哪些資料。請資料庫管理者處理。`, 403)
  await tx.query(`drop policy if exists ${policy} on ${ref}`)
  if (!limit.filters.length) return tidy(tx, [ref])

  if (!now!.on) await tx.query(`alter table ${ref} enable row level security; create policy ${quote(EVERYONE)} on ${ref} using (true) with check (true)`)
  await tx.query(`create policy ${policy} on ${ref} as restrictive to ${role} using (${condition(cat, table, limit, member.email)})`)
  // 用對方的身分實際讀一次，確定條件能用。
  try {
    await tx.query(`grant ${role} to current_user with inherit false, set true; set local role ${role}; select count(*) from ${ref}; reset role`)
  } catch (e) {
    if (isPgError(e) && e.code === '42P17') throw new UserError('兩張表的條件互相參照，沒辦法判斷。請改用這張表自己的欄位。', 409)
    throw e
  }
}

/** 沒有人受限制時，把表格恢復原狀；使用者自己加的規則不動。 */
async function tidy(tx: pg.PoolClient, refs: string[]) {
  for (const ref of refs) {
    const { rows } = await tx.query<{ name: string }>('select polname as name from pg_policy where polrelid = $1::regclass', [ref])
    if (rows.length === 1 && rows[0]!.name === EVERYONE) await tx.query(`drop policy ${quote(EVERYONE)} on ${ref}; alter table ${ref} disable row level security`)
  }
}

/** 角色刪除前先移除它的限制。 */
export async function dropLimits(tx: pg.PoolClient, role: string) {
  const { rows } = await tx.query<{ ref: string }>(
    `select format('%I.%I', n.nspname, c.relname) as ref from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where p.polname = $1 and pg_has_role(c.relowner, 'usage')`, [PREFIX + role])
  for (const { ref } of rows) await tx.query(`drop policy ${quote(PREFIX + role)} on ${ref}`)
  await tidy(tx, rows.map((r) => r.ref))
}

/** 目前真的有限制的表格；可能有人在 tabloom 之外移除了。 */
export async function limitedTables(db: Db, schema: string, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select c.relname as name from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and p.polname = $2 and c.relrowsecurity`, [schema, PREFIX + role])
  return new Set(rows.map((r) => r.name))
}

/** 選項改名後，條件要的內容也跟著改，否則同事會突然什麼都看不到。 */
export async function renameLimitValues(tx: pg.PoolClient, cat: Catalog, table: Table, field: string, renames: ReadonlyMap<string, string>) {
  for (const { limit, ...member } of await cat.meta.limits(table.name)) {
    const filters = limit.filters.map((f): Filter => (f.field === field && renames.has(f.value ?? '') ? { ...f, value: renames.get(f.value!)! } : f))
    if (JSON.stringify(filters) === JSON.stringify(limit.filters)) continue
    await applyLimit(tx, cat, table, { ...limit, filters }, member)
    await cat.meta.saveLimit(table.name, member.user, { ...limit, filters })
  }
}

/** 條件用到的欄位不能刪除或換類型，否則限制會跟著消失。 */
export async function checkUnlimited(cat: Catalog, table: Table, field: string) {
  const who = (await cat.meta.limits(table.name)).filter((l) => l.limit.filters.some((f) => f.field === field)).map((l) => l.email)
  if (who.length) throw new UserError(`「${field}」用來決定 ${who.join('、')} 看得到哪些資料。請先到「邀請同事、設定權限」改掉條件。`, 409)
}
