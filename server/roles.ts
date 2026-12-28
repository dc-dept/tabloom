import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Access } from '../shared/types.ts'
import { quote, transaction } from './db.ts'
import { UserError } from './errors.ts'
import { dropLimits, PRIVILEGES } from './limits.ts'

// 替成員建立專屬的 PostgreSQL 角色。權限仍由資料庫執行，tabloom 只負責授權。

/** 只把驗證碼送給資料庫，密碼才不會出現在資料庫的紀錄檔。 */
function scramVerifier(password: string) {
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256')
  const hmac = (text: string) => createHmac('sha256', salted).update(text).digest()
  const stored = createHash('sha256').update(hmac('Client Key')).digest('base64')
  return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${stored}:${hmac('Server Key').toString('base64')}`
}

export async function canCreateRoles(pool: pg.Pool) {
  const { rows } = await pool.query<{ ok: boolean }>('select rolsuper or rolcreaterole as ok from pg_roles where rolname = current_user')
  return rows[0]!.ok
}

/** tabloom 建立的角色。 */
export interface Managed { username: string; access: Access }

/** others 是同一個資料庫裡 tabloom 建立的其他角色。 */
export async function createRole(pool: pg.Pool, schema: string, owner: string, access: Access, others: Managed[]) {
  const label = owner.split('@')[0]!.replace(/[^a-z0-9]+/g, '_').slice(0, 30)
  const username = `tabloom_${label}_${randomBytes(4).toString('hex')}`
  const password = randomBytes(24).toString('hex')
  const unshared = await transaction(pool, async (tx) => {
    await tx.query(`create role ${quote(username)} login password '${scramVerifier(password)}'`).catch((e) => {
      if (e.code === '42501') throw new UserError('你的資料庫帳號不能替別人建立帳號。請資料庫管理者開放 CREATEROLE，或讓對方使用自己的帳號。', 403)
      throw e
    })
    return grant(tx, schema, username, access, others)
  })
  return { username, password, unshared }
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

/** 直接連線的程式不必在每張表前面加上 schema。 */
export const useSchema = (pool: pg.Pool, role: string, schema: string) => pool.query(`alter role ${quote(role)} set search_path to ${quote(schema)}`)

/** hidden 是對這個人藏起來的表格，pairings 是存放配對的表格；藏起來的以及和它有關的配對都不重新授權。 */
export const changeAccess = (pool: pg.Pool, schema: string, role: string, access: Access, others: Managed[], hidden: string[], pairings: string[]) =>
  transaction(pool, (tx) => grant(tx, schema, role, access, others, hidden, pairings))

/** 授權目前與之後建立的表格；回傳自己沒有資格分享的表格。 */
async function grant(tx: pg.PoolClient, schema: string, role: string, access: Access, others: Managed[], hidden: string[] = [], pairings: string[] = []): Promise<string[]> {
  const to = quote(role)
  const inSchema = quote(schema)
  const wanted = PRIVILEGES[access]
  const { rows: [can] } = await tx.query<{ database: string; connect: boolean; usage: boolean; create: boolean; owns: boolean }>(
    `select current_database() as database, has_database_privilege(current_database(), 'connect with grant option') as connect,
            has_schema_privilege($1, 'usage with grant option') as usage, has_schema_privilege($1, 'create with grant option') as create,
            exists (select from pg_class where relowner = (select oid from pg_roles where rolname = $2)) as owns`, [schema, role])
  if (access === 'create') {
    if (!can!.create) throw new UserError('你的資料庫帳號不能讓別人建立表格。請資料庫管理者開放這個 schema 的 CREATE 權限。', 409)
    // 建立的人擁有自己的表；加入這個角色，管理者才能一起管。
    await tx.query(`grant ${to} to current_user with inherit true, set true; grant create on schema ${inSchema} to ${to}`)
  } else if (can!.owns) {
    // 不再能建立表格時，原本建立的轉給管理者，否則他仍然能任意修改。
    await tx.query(`grant ${to} to current_user with inherit true, set true; reassign owned by ${to} to current_user`)
  }
  if (access !== 'create' && can!.create) await tx.query(`revoke create on schema ${inSchema} from ${to}`)
  const { rows: tables } = await tx.query<{ name: string; sequence: boolean; grantable: string[] }>(
    `select c.relname as name, c.relkind = 'S' as sequence, array(
              select p from unnest(case when c.relkind = 'S' then '{usage}' else $2::text[] end) p
               where case when c.relkind = 'S' then has_sequence_privilege(c.oid, p || ' with grant option')
                          else has_table_privilege(c.oid, p || ' with grant option') end) as grantable
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p', 'S') and not c.relispartition
        and (c.relkind = 'S' or has_any_column_privilege(c.oid, 'select'))
        and pg_get_userbyid(c.relowner) <> $5 and c.relname <> all($3) and not (c.relname = any($4) and exists (
              select from pg_constraint k join pg_class t on t.oid = k.confrelid where k.conrelid = c.oid and k.contype = 'f' and t.relname = any($3)))
      order by c.relname`, [schema, wanted, hidden, pairings, role])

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
  // 之後建立的表格也一樣，不論是用這個帳號，還是其他能建立表格的人建立的。
  const share = (creator: string | null, to: string, access: Access) => {
    const defaults = `alter default privileges${creator === null ? '' : ` for role ${quote(creator)}`} in schema ${inSchema}`
    statements.push(
      `${defaults} revoke all on tables from ${quote(to)}`, `${defaults} grant ${PRIVILEGES[access].join(', ')} on tables to ${quote(to)}`,
      `${defaults} revoke all on sequences from ${quote(to)}`, access !== 'view' && `${defaults} grant usage on sequences to ${quote(to)}`)
  }
  share(null, role, access)
  for (const other of others) {
    if (other.access === 'create') share(other.username, role, access)
    if (access === 'create') share(role, other.username, other.access)
  }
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

/** 刪除角色；它建立的東西轉給目前的帳號，不會跟著刪除。 */
export async function dropRole(pool: pg.Pool, role: string) {
  const { rowCount } = await pool.query('select from pg_roles where rolname = $1', [role])
  if (!rowCount) return
  const r = quote(role)
  await transaction(pool, async (tx) => {
    await dropLimits(tx, role)
    await tx.query(`grant ${r} to current_user with inherit true, set true;
      reassign owned by ${r} to current_user; drop owned by ${r}; drop role ${r}`)
  })
}
