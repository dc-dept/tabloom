import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import pg from 'pg'
import { groupBy } from '../../shared/table/spread.ts'
import type { Access, Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { dropLimits, PRIVILEGES } from './limits.ts'

// 替成員建立專屬的 PostgreSQL 角色。權限仍由資料庫執行，tabloom 只負責授權。

/** 只把驗證碼送給資料庫，密碼才不會出現在資料庫的紀錄檔。 */
export function scramVerifier(password: string) {
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256')
  const hmac = (text: string) => createHmac('sha256', salted).update(text).digest()
  const stored = createHash('sha256').update(hmac('Client Key')).digest('base64')
  return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${stored}:${hmac('Server Key').toString('base64')}`
}

export async function myRole(pool: pg.Pool) {
  const { rows } = await pool.query<{ canCreateAccounts: boolean; superuser: boolean }>(
    'select rolsuper or rolcreaterole as "canCreateAccounts", rolsuper as superuser from pg_roles where rolname = current_user')
  return rows[0]!
}

/** hidden 是還不給他看的表格（草稿），pairings 是存放配對的表格。 */
export async function createRole(pool: pg.Pool, schema: string, owner: string, access: Access, hidden: string[], pairings: string[]) {
  return transaction(pool, async (tx) => {
    const credentials = await addRole(tx, owner)
    return { ...credentials, unshared: await grant(tx, schema, credentials.username, access, hidden, pairings) }
  })
}

async function addRole(tx: Db, owner: string) {
  const label = owner.split('@')[0]!.replace(/[^a-z0-9]+/g, '_').slice(0, 30)
  const username = `tabloom_${label}_${randomBytes(4).toString('hex')}`
  const password = randomBytes(24).toString('hex')
  await tx.query(`create role ${quote(username)} login password '${scramVerifier(password)}'`).catch((e) => {
    if (e.code === '42501') throw new UserError('你的資料庫帳號不能替別人建立帳號。請資料庫管理者開放 CREATEROLE，或讓對方使用自己的帳號。', 403)
    throw e
  })
  return { username, password }
}

/** 給金鑰用的角色：只能讀選好的表格，之後新增的表格也看不到。 */
export const createReader = (pool: pg.Pool, cat: Catalog, tables: string[]) => transaction(pool, async (tx) => {
  const credentials = await addRole(tx, 'key')
  const to = quote(credentials.username)
  const { rows: [d] } = await tx.query<{ name: string }>('select current_database() as name')
  await tx.query(`grant connect on database ${quote(d!.name)} to ${to}; grant usage on schema ${quote(cat.schema)} to ${to}`)
  await setReadable(tx, cat, credentials.username, tables)
  return credentials
})

/** 換成只能讀這幾張表。 */
export async function setReadable(tx: Db, cat: Catalog, role: string, tables: string[]) {
  const wanted = new Set(tables.map((name) => cat.table(name).name))
  const to = quote(role)
  for (const t of cat.tables) await tx.query(`revoke all on ${cat.ref(t)} from ${to}; ${wanted.has(t.name) ? `grant select on ${cat.ref(t)} to ${to}` : ''}`)
  for (const { via, source, target } of pairings(cat)) {
    await tx.query(`revoke all on ${cat.ref(via)} from ${to}; ${wanted.has(source) && wanted.has(target) ? `grant select on ${cat.ref(via)} to ${to}` : ''}`)
  }
  for (const t of cat.tables) if (wanted.has(t.name)) await shareCells(tx, cat, role, t, wanted)
  // 沒有資格分享時，PostgreSQL 只會警告；別的帳號或 PUBLIC 給的權限也收不回來。要以實際的結果為準。
  const readable = new Set(await readableBy(tx, cat, role))
  const missing = [...wanted].filter((n) => !readable.has(n))
  if (missing.length) throw new UserError(`你的資料庫帳號不能分享「${missing.join('」、「')}」。請資料庫管理者開放。`, 403)
  const open = [...readable].filter((n) => !wanted.has(n))
  if (open.length) throw new UserError(`資料庫另外開放了讀取「${open.join('」、「')}」的權限，沒辦法只給選好的表格。請資料庫管理者調整。`, 409)
}

const pairings = (cat: Catalog) => cat.tables.flatMap((t) => t.fields.flatMap((f) => (f.via ? [{ via: f.via.table, source: t.name, target: f.linkTable! }] : [])))

/**
 * 攤開的欄位存在明細表，少了它那幾欄就看不到。只選了寬表的金鑰，明細表只開放寬表用到的欄位；
 * 明細表之後另外加的欄位（例如備註）不會跟著開放。
 */
export async function shareCells(tx: Db, cat: Catalog, role: string, table: Table, whole: ReadonlySet<string>) {
  for (const [name, cells] of groupBy(table.fields.flatMap((f) => (f.cell ? [f.cell] : [])), (c) => c.table)) {
    if (whole.has(name)) continue
    const key = cat.tables.find((t) => t.name === name)?.primaryKey
    const columns = [...new Set([...(key ? [key] : []), ...cells.flatMap((c) => [c.link, c.by, c.value])])]
    await tx.query(`revoke all on ${cat.ref(name)} from ${quote(role)}; grant select (${columns.map(quote).join(', ')}) on ${cat.ref(name)} to ${quote(role)}`)
  }
}

/** 這個角色讀得到哪些表格；只因為寬表而看得到幾欄的明細表不算。 */
export async function readableBy(db: Db, cat: Catalog, role: string) {
  const { rows } = await db.query<{ name: string; whole: boolean }>(
    `select c.relname as name, has_table_privilege($3::name, c.oid, 'select') as whole from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relname = any($2) and has_any_column_privilege($3::name, c.oid, 'select') order by c.relname`,
    [cat.schema, cat.tables.map((t) => t.name), role])
  return rows.filter((r) => r.whole || !cat.cellsIn(r.name).length).map((r) => r.name)
}

/** 新的配對表格：兩邊都讀得到的金鑰才讀得到配對。 */
export async function sharePairing(db: Db, cat: Catalog, via: string, source: string, target: string) {
  const roles = await cat.meta.keyRoles()
  if (!roles.length) return
  const { rows } = await db.query<{ name: string }>(
    `select rolname as name from pg_roles where rolname = any($1) and has_any_column_privilege(oid, $2::regclass, 'select') and has_any_column_privilege(oid, $3::regclass, 'select')`,
    [roles, cat.ref(source), cat.ref(target)])
  for (const { name } of rows) await db.query(`grant select on ${cat.ref(via)} to ${quote(name)}`)
}

/** 換一個新密碼，舊的馬上失效；已經連著的連線也一併中斷。 */
export async function changePassword(pool: pg.Pool, role: string) {
  const password = randomBytes(24).toString('hex')
  const r = quote(role)
  await transaction(pool, async (tx) => {
    // 要是這個角色的成員，才能中斷它的連線。
    await tx.query(`alter role ${r} password '${scramVerifier(password)}'; grant ${r} to current_user with inherit true`)
    await tx.query('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1', [role])
  })
  return password
}

/** 到期之後資料庫自己就不讓它連進來，tabloom 沒在執行也一樣；null 是沒有期限。 */
export const setExpiry = (pool: pg.Pool, role: string, until: string | null) => pool.query(`alter role ${quote(role)} valid until ${pg.escapeLiteral(until ?? 'infinity')}`)

/** 封存時讓直接連線的帳號進不來，正在用的也中斷；恢復時密碼不變。 */
export const setLogin = (pool: pg.Pool, role: string, open: boolean) => transaction(pool, async (tx) => {
  const r = quote(role)
  await tx.query(`alter role ${r} ${open ? 'login' : 'nologin'}`)
  if (open) return
  await tx.query(`grant ${r} to current_user with inherit true`)
  await tx.query('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1', [role])
})

/** 直接連線的程式不必在每張表前面加上 schema。 */
export const useSchema = (pool: pg.Pool, role: string, schema: string) => pool.query(`alter role ${quote(role)} set search_path to ${quote(schema)}`)

/** hidden 是對這個人藏起來的表格，pairings 是存放配對的表格；藏起來的以及和它有關的配對都不重新授權。after 在同一個交易裡收回他看不到的欄位。 */
export const changeAccess = (pool: pg.Pool, schema: string, role: string, access: Access, hidden: string[], pairings: string[], after: (tx: pg.PoolClient) => Promise<void>) =>
  transaction(pool, async (tx) => { const unshared = await grant(tx, schema, role, access, hidden, pairings); await after(tx); return unshared })

/** 授權目前與之後建立的表格；回傳自己沒有資格分享的表格。 */
export async function grant(tx: Db, schema: string, role: string, access: Access, hidden: string[] = [], pairings: string[] = []): Promise<string[]> {
  const to = quote(role)
  const inSchema = quote(schema)
  const wanted = PRIVILEGES[access]
  const { rows: [can] } = await tx.query<{ database: string; connect: boolean; usage: boolean }>(
    `select current_database() as database, has_database_privilege(current_database(), 'connect with grant option') as connect,
            has_schema_privilege($1, 'usage with grant option') as usage`, [schema])
  const { rows: tables } = await tx.query<{ name: string; sequence: boolean; grantable: string[] }>(
    `select c.relname as name, c.relkind = 'S' as sequence, array(
              select p from unnest(case when c.relkind = 'S' then '{usage}' else $2::text[] end) p
               where case when c.relkind = 'S' then has_sequence_privilege(c.oid, p || ' with grant option')
                          else has_table_privilege(c.oid, p || ' with grant option') end) as grantable
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p', 'S') and not c.relispartition
        and (c.relkind = 'S' or has_any_column_privilege(c.oid, 'select'))
        and c.relname <> all($3)
        and not (c.relkind = 'S' and exists (select from pg_depend d join pg_class t on t.oid = d.refobjid where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i') and t.relname = any($3)))
        and not (c.relname = any($4) and exists (
              select from pg_constraint k join pg_class t on t.oid = k.confrelid where k.conrelid = c.oid and k.contype = 'f' and t.relname = any($3)))
      order by c.relname`, [schema, wanted, hidden, pairings])

  const statements = [
    can!.connect && `grant connect on database ${quote(can!.database)} to ${to}`,
    can!.usage && `grant usage on schema ${inSchema} to ${to}`,
  ]
  for (const t of tables) {
    if (!t.grantable.length) continue
    const on = `${t.sequence ? 'sequence' : 'table'} ${inSchema}.${quote(t.name)}`
    statements.push(`revoke all on ${on} from ${to}`)
    if (!t.sequence || access !== 'view') statements.push(`grant ${t.grantable.join(', ')} on ${on} to ${to}`)
  }
  // 之後用這個帳號建立的表格也一樣。
  const defaults = `alter default privileges in schema ${inSchema}`
  statements.push(
    `${defaults} revoke all on tables from ${to}`, `${defaults} grant ${wanted.join(', ')} on tables to ${to}`,
    `${defaults} revoke all on sequences from ${to}`, access !== 'view' && `${defaults} grant usage on sequences to ${to}`)
  await tx.query(statements.filter(Boolean).join(';\n'))

  if (access === 'view') {
    // 別的帳號或 PUBLIC 給的權限收不回來；不能讓畫面說「可以看」，實際上卻能改。
    const { rows } = await tx.query<{ name: string }>(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = $1 and c.relkind in ('r', 'p')
          and (has_any_column_privilege($2::name, c.oid, 'insert, update') or has_table_privilege($2::name, c.oid, 'delete'))`, [schema, role])
    if (rows.length) throw new UserError(`資料庫另外開放了修改「${rows.map((r) => r.name).join('」、「')}」的權限，無法限制成只能看。請資料庫管理者調整。`, 409)
  }
  return tables.filter((t) => !t.sequence && t.grantable.length < wanted.length).map((t) => t.name)
}

/**
 * 把這個角色建立的表格轉給目前的帳號，並刪除它建立的其他東西與它的權限。
 * 表格上會自動執行的內容（觸發程序、規則、預設值、檢查條件、資料列權限）一律拿掉：
 * 否則管理者下次寫入時，會用管理者的權限執行別人寫的程式。tabloom 建立的表格沒有這些；
 * 每個人看到不同資料的限制要由呼叫的人重新設定。回傳轉移的表格。
 */
export async function takeOver(tx: Db, role: string): Promise<{ schema: string; name: string; oid: string }[]> {
  const r = quote(role)
  await tx.query(`grant ${r} to current_user with inherit true, set true`)
  const { rows: tables } = await tx.query<{ schema: string; name: string; oid: string }>(
    `select n.nspname as schema, c.relname as name, c.oid::text as oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and c.relowner = (select oid from pg_roles where rolname = $1) order by c.oid`, [role])
  for (const t of tables) await tx.query(`alter table ${quote(t.schema)}.${quote(t.name)} owner to current_user`)
  await tx.query(`drop owned by ${r} cascade`)
  for (const t of tables) {
    const ref = `${quote(t.schema)}.${quote(t.name)}`
    const { rows } = await tx.query<{ sql: string }>(
      `select format('drop trigger %I on %s', tgname, $2::text) as sql from pg_trigger where tgrelid = $1 and not tgisinternal
       union all select format('drop rule %I on %s', rulename, $2) from pg_rewrite where ev_class = $1
       union all select format('drop policy %I on %s', polname, $2) from pg_policy where polrelid = $1
       union all select format('alter table %s drop constraint %I', $2, conname) from pg_constraint where conrelid = $1 and contype = 'c'
       union all select format('alter table %s alter column %I drop default', $2, attname)
         from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where d.adrelid = $1 and a.attgenerated = ''`, [t.oid, ref])
    for (const { sql } of rows) await tx.query(sql)
    await tx.query(`alter table ${ref} disable row level security, no force row level security`)
  }
  return tables
}

/** 刪除角色；它建立的表格轉給目前的帳號，不會跟著刪除。keepAll 用在給其他程式的帳號：檢視與函式也留下來。 */
export async function dropRole(pool: pg.Pool, role: string, keepAll = false) {
  const { rowCount } = await pool.query('select from pg_roles where rolname = $1', [role])
  if (!rowCount) return
  const r = quote(role)
  await transaction(pool, async (tx) => {
    await dropLimits(tx, role)
    if (keepAll) await tx.query(`grant ${r} to current_user with inherit true, set true; reassign owned by ${r} to current_user; drop owned by ${r}`)
    else await takeOver(tx, role)
    await tx.query(`drop role ${r}`)
  })
}
