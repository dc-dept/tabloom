import pg from 'pg'
import { groupBy } from '../../shared/table/spread.ts'
import { canMask } from '../../shared/access/mask.ts'
import { formulaDepends, isBorrowed, type Access, type ColumnLimit, type Field, type Filter, type RowLimit, type Table } from '../../shared/types.ts'
import { CELLS_PREFIX, ROWS_PREFIX as PREFIX, type Catalog } from '../table/catalog.ts'
import { ME, quote, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import { ACCOUNT, followFilters, GROUP, KEY } from '../table/meta.ts'
import { filterSql } from '../row/rows.ts'
import { Params } from '../row/params.ts'

// 每位同事看得到哪些資料，由 PostgreSQL 的資料列權限（RLS）執行，連直接連線也繞不過。
// 每張表一條「其他人照常使用」，再替受限制的角色各加一條只會縮小範圍的規則。

export const PRIVILEGES: Record<Access, string[]> = { view: ['select'], 
  // 建立與調整表格由 tabloom 用管理者的帳號代為執行，所以這個角色在資料庫裡不能建立東西。
  edit: ['select', 'insert', 'update', 'delete'] }

/** 由 tabloom 建立帳號的同事或群組；群組的 user 是 group: 加上編號。 */
export interface Managed { user: string; username: string; email: string; access: Access }

const EVERYONE = 'tabloom_everyone'

/** 群組共用一個帳號：「是他本人」不寫死是誰，由連線上說的是誰決定（db.ts 的 ME）。沒有說時比不到任何一筆。email 不會有這個字元。 */
const ANYONE = '\0me'

/** 規則裡不能用參數，改用跳脫過的文字。 */
class Literals extends Params {
  override add(value: unknown) {
    if (value === ANYONE) return `lower(nullif(current_setting('${ME}', true), ''))`
    return pg.escapeLiteral(String(value))
  }
}

/** 用來判斷看不看得到的 SQL；表格在裡面用自己的名稱。email 是 null 時是一整個群組。 */
export function conditionOf(cat: Catalog, table: Table, { match, filters }: RowLimit, email: string | null) {
  const parts = filters.map((f) => {
    const field = cat.field(table, f.field)
    if (isBorrowed(field) || field.via) throw new UserError(`「${f.field}」的內容存在別張表，不能用來限制看得到的資料。`)
    if (f.op === 'within' || f.op === 'past' || f.op === 'during' || f.op === 'notDuring') throw new UserError('「幾天內到期」、「已經過了」與「這個月」這類條件每天都會變，不能用來限制看得到的資料。')
    const sql = filterSql(cat, table, f, new Literals(), { email: email ?? ANYONE, exact: true }, quote(table.name))
    if (sql === null) throw new UserError(`「${f.field}」的條件還沒填完。`)
    return `(${sql})`
  })
  return parts.join(match === 'any' ? ' or ' : ' and ')
}

/** 明細存的是寬表的每一格，看得到哪幾筆照寬表的設定；只拿明細、沒拿寬表的金鑰帶不到那個設定。limits 是本人的，回傳這樣的明細。 */
export const detached = (cat: Catalog, limits: { name: string }[], tables: string[]) => tables.flatMap((detail) =>
  cat.cellsIn(detail).filter((c) => !tables.includes(c.table.name) && limits.some((l) => l.name === c.table.name)).map((c) => ({ detail, main: c.table.name })))

/** 還沒儲存前先看會剩下幾筆。一整個群組時（email 是 null），「是他本人」算有填人的，也就是每個人的加起來。 */
export async function previewLimit(db: Db, cat: Catalog, table: Table, asked: RowLimit, email: string | null) {
  const limit: RowLimit = email === null ? { ...asked, filters: asked.filters.map((f) => (f.op === 'isMe' ? { field: f.field, op: 'notEmpty' } : f)) } : asked
  const { rows: [r] } = await db.query<{ total: string; visible: string }>(
    `select count(*) as total, count(*) filter (where ${limit.filters.length ? conditionOf(cat, table, limit, email) : 'true'}) as visible from ${cat.ref(table)}`)
  return { total: Number(r!.total), visible: Number(r!.visible) }
}

/** 看不到或遮住原文時，AI 從它產生的欄位一起藏；和 Meta.saveLimit 存的一樣。 */
const closeMade = (table: Table, limit: RowLimit): RowLimit => {
  const made = table.fields.filter((f) => f.ai && Object.hasOwn(limit.columns ?? {}, f.ai.from))
  return made.length ? { ...limit, columns: { ...limit.columns, ...Object.fromEntries(made.map((f) => [f.name, 'hide' as const])) } } : limit
}

/**
 * 換上新的設定；沒有條件就是每一筆都看得到，hidden 是整張表都看不到，columns 是看不到或遮住的欄位。
 * 要在交易裡執行，而且設定要先存好：配對與明細會看存好的內容。
 */
export async function applyLimit(tx: pg.PoolClient, cat: Catalog, table: Table, chosen: RowLimit, member: Managed) {
  // 還是草稿時，沒受邀的人不管原本的設定是什麼都看不到。
  const draft = (await cat.meta.drafts()).some((d) => d.name === table.name && !d.open.includes(member.user))
  const limit: RowLimit = draft ? { match: 'all', filters: [], hidden: true } : closeMade(table, chosen)
  const ref = cat.ref(table)
  const role = quote(member.username)
  const policy = quote(PREFIX + member.username)
  const closed = limit.hidden ? [] : Object.keys(limit.columns ?? {})
  const { rows: [now] } = await tx.query<{ mine: boolean; on: boolean; whole: boolean }>(
    `select pg_has_role(relowner, 'usage') as mine, relrowsecurity as on, has_table_privilege($2::name, oid, 'select') as whole
       from pg_class where oid = $1::regclass`, [ref, member.username])
  if (!now!.mine) throw new UserError(`「${table.name}」不是用你的資料庫帳號建立的，不能設定誰看得到哪些資料。請資料庫管理者處理。`, 403)
  await tx.query(`drop policy if exists ${policy} on ${ref}`)
  if ((limit.hidden || limit.filters.length || closed.length) && await cat.meta.manages(member.user, table.name)) throw new UserError(`「${table.name}」由對方管理，他一定看得到全部。要限制的話，請先把他的權限改成「可以看」。`, 409)
  if (member.user.startsWith(KEY) && limit.filters.some((f) => f.op === 'isMe')) throw new UserError('金鑰不屬於任何人，所以不能用「是他本人」決定看得到哪些資料。')
  for (const name of closed) checkClosable(cat, table, name, limit)
  // 只限制明細的幾筆時，寬表上那幾格看起來會和空白一樣，對方填了才發現存不進去。
  const [cell] = limit.filters.length ? cat.cellsIn(table.name) : []
  if (cell) throw new UserError(`「${table.name}」存的是「${cell.table.name}」的每一格，請到「${cell.table.name}」設定對方看得到哪幾列，這裡會跟著一樣。`, 409)
  if (!limit.hidden) {
    const saved = await cat.meta.savedLimitsOf(member.user)
    const wide = cat.cellsIn(table.name).find((c) => saved.some((l) => l.hidden && l.name === c.table.name))
    if (wide) throw new UserError(`對方看不到「${wide.table.name}」，所以也看不到存它每一格的「${table.name}」。請先開放「${wide.table.name}」。`, 409)
  }
  if (limit.hidden) {
    await tidy(tx, [ref])
    await hide(tx, ref, table.name, member.username)
    await limitPairings(tx, cat, table, member)
    await limitDetails(tx, cat, table, member)
    return tryOthers(tx, cat, table, member)
  }
  if (closed.length) {
    // 在 tabloom 之外建立的計算欄位也可能用到藏起來的欄位，那時一樣不能拿來當條件。
    const { hidden } = await splitColumns(tx, ref, closed), by = limit.filters.find((f) => hidden.includes(f.field))
    if (by) throw new UserError(`「${by.field}」是用看不到的欄位算出來的，不能同時用來決定看得到哪幾筆。請先改掉條件。`)
    await showColumns(tx, cat, table, closed, member)
  }
  else if (!now!.whole) {
    // 收回整張表的權限時，每一欄各自的權限也一併收回。
    await tx.query(`revoke all on ${ref} from ${role}`)
    await show(tx, ref, member)
  }
  if (!limit.filters.length) {
    await tidy(tx, [ref])
    await limitPairings(tx, cat, table, member)
    await limitDetails(tx, cat, table, member)
    return closed.length ? tryOthers(tx, cat, table, member) : undefined
  }

  if (!now!.on) await openToEveryone(tx, ref)
  await tx.query(`create policy ${policy} on ${ref} as restrictive to ${role} using (${conditionOf(cat, table, limit, member.user.startsWith(GROUP) ? null : member.email)})`)
  await limitPairings(tx, cat, table, member)
  await limitDetails(tx, cat, table, member)
  await tryAs(tx, role, ref, table.name)
  if (closed.length) await tryOthers(tx, cat, table, member)
}

/** 別張表的條件可能要查這張表，那樣對方會連那張表也打不開。 */
async function tryOthers(tx: Db, cat: Catalog, table: Table, member: Managed) {
  for (const { name, filters } of await cat.meta.limitsOf(member.user)) {
    if (name !== table.name && filters.length && cat.tables.some((t) => t.name === name)) await tryAs(tx, quote(member.username), cat.ref(name), name)
  }
}

/** 可以個別藏起來的欄位；其他的跟著別的設定走。 */
export const closableFields = (table: Table) => table.fields.filter((f) => !f.primaryKey && !isBorrowed(f) && !f.cell)

/** 哪些欄位可以藏起來或遮住。 */
function checkClosable(cat: Catalog, table: Table, name: string, limit: RowLimit) {
  const f = cat.field(table, name), masked = limit.columns![name] === 'mask'
  if (f.primaryKey) throw new UserError(`「${name}」用來分辨每一筆，不能藏起來。`)
  if (isBorrowed(f)) throw new UserError(`「${name}」的內容來自別的欄位，請到原本的那一欄設定，這裡會跟著一樣。`)
  if (f.cell) throw new UserError(`「${name}」存在「${f.cell.table}」裡，不能只藏其中幾欄。`)
  if (cat.cellsIn(table.name).length) throw new UserError(`「${table.name}」存的是「${cat.cellsIn(table.name)[0]!.table.name}」的每一格，不能只藏其中幾欄。`)
  const drawn = limit.filters.find((x) => { const by = table.fields.find((o) => o.name === x.field)?.formula; return by && formulaDepends(table.fields, by).has(name) })
  if (drawn) throw new UserError(`「${drawn.field}」用「${name}」算出來，又用來決定看得到哪幾筆，所以「${name}」不能藏起來或遮住。請先改掉條件。`)
  if (limit.filters.some((x) => x.field === name)) throw new UserError(`「${name}」用來決定看得到哪幾筆，不能同時藏起來或遮住。請先改掉條件。`)
  if (masked && !canMask(f.kind)) throw new UserError(`「${name}」這種欄位沒辦法遮住一部分，請選看不到。`)
  if (masked && !table.primaryKey) throw new UserError(`「${table.name}」沒有主鍵，不能遮住一部分，請選看不到。`)
}

/** 哪些欄位要收回。照別的欄位算出來的，看得到結果就推得回去，所以一起藏。 */
async function splitColumns(tx: Db, ref: string, closed: string[]) {
  const { rows } = await tx.query<{ name: string; needs: string[] }>(
    `select a.attname::text as name, array(select b.attname::text from pg_attrdef e join pg_depend p on p.classid = 'pg_attrdef'::regclass and p.objid = e.oid and p.refclassid = 'pg_class'::regclass and p.refobjid = a.attrelid
              join pg_attribute b on b.attrelid = a.attrelid and b.attnum = p.refobjsubid where e.adrelid = a.attrelid and e.adnum = a.attnum and a.attgenerated <> '' and b.attnum <> a.attnum) as needs
       from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`, [ref])
  const shut = (c: { name: string; needs: string[] }) => closed.includes(c.name) || c.needs.some((n) => closed.includes(n))
  return { hidden: rows.filter(shut).map((c) => c.name), open: rows.filter((c) => !shut(c)).map((c) => c.name) }
}

/**
 * 只開放一部分的欄位。遮住的和看不到的一樣，資料庫都不讓他讀原文；遮住的樣子由 tabloom 另外產生（masks.ts）。
 * 不能刪除整筆：看不到的內容會跟著消失，而他救不回來。
 */
async function showColumns(tx: Db, cat: Catalog, table: Table, closed: string[], { username, access, email }: Managed) {
  const ref = cat.ref(table), to = quote(username)
  const { hidden, open } = await splitColumns(tx, ref, closed)
  if (access !== 'view') await checkRulesClosed(tx, ref, hidden, email)
  await tx.query(`revoke all on ${ref} from ${to}`)
  await tx.query(`grant ${PRIVILEGES[access].filter((p) => p !== 'delete').map((p) => `${p} (${open.map(quote).join(', ')})`).join(', ')} on ${ref} to ${to}`)
  if (access !== 'view') for (const sequence of await sequencesOf(tx, ref)) await tx.query(`grant usage on sequence ${sequence} to ${to}`)
  const { rows: left } = await tx.query<{ name: string }>(
    `select n as name from unnest($2::text[]) n where has_column_privilege($1::name, $3::regclass, n, 'select, insert, update')`, [username, hidden, ref])
  if (left.length) throw new UserError(`資料庫另外開放了「${table.name}」的「${left.map((l) => l.name).join('」、「')}」，沒辦法對 ${email} 藏起來。請資料庫管理者調整。`, 409)
}

/**
 * 一條規則同時用到看得到與看不到的欄位時，改看得到的那一欄、看會不會被擋，就猜得出看不到的內容。
 * 例如起訖日期不能重疊、兩欄合起來不能重複。只能看的人不會碰到。
 */
async function mixedRules(tx: Db, ref: string, hidden: string[]) {
  const { rows } = await tx.query<{ id: string; names: string[] }>(
    `select d.classid || '/' || d.objid as id, array_agg(distinct a.attname::text) as names from pg_depend d join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
       left join pg_constraint c on d.classid = 'pg_constraint'::regclass and c.oid = d.objid and c.conrelid = d.refobjid and c.contype in ('u', 'x', 'c', 'p', 'f')
       left join pg_index i on d.classid = 'pg_class'::regclass and i.indexrelid = d.objid and (i.indisunique or i.indisexclusion)
      where d.refclassid = 'pg_class'::regclass and d.refobjid = $1::regclass and d.refobjsubid > 0 and (c.oid is not null or i.indexrelid is not null) group by d.classid, d.objid`, [ref])
  return rows.filter((r) => r.names.some((n) => hidden.includes(n)) && r.names.some((n) => !hidden.includes(n))).map((r) => ({ id: r.id, names: r.names }))
}

/** known 是原本就有的，不重複擋：在 tabloom 之外加的規則不該讓無關的調整都做不了。 */
async function checkRulesClosed(tx: Db, ref: string, hidden: string[], email: string, known: string[] = []) {
  const split = (await mixedRules(tx, ref, hidden)).find((r) => !known.includes(r.id))
  if (!split) return
  const say = (names: string[]) => names.map((n) => `「${n}」`).join('、')
  throw new UserError(`${say(split.names)}一起用在同一條規則裡，例如不能重複或不能重疊。${email} 看不到${say(split.names.filter((n) => hidden.includes(n)))}，但改其他幾欄、看會不會被擋下，就猜得出內容。請把這幾欄一起藏起來、移除那條規則，或讓對方只能看。`, 409)
}

/** 每張表有哪些欄位，用改名也不會變的代號記著。 */
const keyed = (table: Table, numbers: Map<string, string>) => table.fields.map((f) => ({ field: f, key: f.via ? `via ${f.via.table}` : numbers.get(f.name) ?? `name ${f.name}` }))

export async function columnNumbers(tx: Db, cat: Catalog, tables: Table[]) {
  const { rows } = await tx.query<{ oid: string; table: string; name: string | null; num: number }>(
    `select c.oid::text as oid, c.relname as table, a.attname::text as name, a.attnum::int as num from pg_class c join pg_namespace n on n.oid = c.relnamespace
       left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where n.nspname = $1 and c.relname = any($2)`, [cat.schema, tables.map((t) => t.name)])
  return new Map(tables.map((t) => {
    const own = rows.filter((r) => r.table === t.name)
    return [t.name, { oid: own[0]!.oid, fields: keyed(t, new Map(own.flatMap((r) => (r.name === null ? [] : [[r.name, `column ${r.num}`]])))) }]
  }))
}

/**
 * 調整結構之後，看不到的欄位仍然看不到：改名的跟著走，換類型而重建的照舊。
 * 新增的欄位先當作看不到，因為管理的人還沒決定要不要給他看。
 */
export async function keepColumns<T>(tx: pg.PoolClient, cat: Catalog, reload: () => Promise<Catalog>, run: () => Promise<T>): Promise<T> {
  const names = await cat.meta.columnLimited()
  const tables = cat.tables.filter((t) => names.includes(t.name))
  if (!tables.length) return run()
  const mixed = async (table: string, limit: RowLimit) => mixedRules(tx, `${quote(cat.schema)}.${quote(table)}`, (await splitColumns(tx, `${quote(cat.schema)}.${quote(table)}`, Object.keys(limit.columns!))).hidden)
  const saved = []
  for (const [name, was] of await columnNumbers(tx, cat, tables)) {
    const limits = []
    for (const l of (await cat.meta.savedLimits(name)).filter((l) => l.limit.columns)) limits.push({ ...l, known: l.access === 'view' ? [] : (await mixed(name, l.limit)).map((r) => r.id) })
    saved.push({ ...was, limits })
  }
  const result = await run()
  const now = await reload()
  const after = new Map([...(await columnNumbers(tx, now, now.tables))].map(([name, t]) => [t.oid, { name, fields: t.fields }]))
  const shape = (fields: ReturnType<typeof keyed>) => JSON.stringify(fields.filter(({ field: f }) => !isBorrowed(f)).map(({ field: f, key }) => [key, f.name, f.kind, f.formula]))
  for (const { oid, fields: old, limits } of saved) {
    const next = after.get(oid)
    if (!next) continue
    const table = now.table(next.name)
    // 欄位沒變也可能多了一條規則，所以一律重新確認。
    if (shape(old) === shape(next.fields)) {
      for (const { limit, access, email, known } of limits) if (access !== 'view') await checkRulesClosed(tx, now.ref(table), (await splitColumns(tx, now.ref(table), Object.keys(limit.columns!))).hidden, email, known)
      continue
    }
    for (const { user } of limits) {
      // 執行時條件可能跟著改了，所以重新讀一次；欄位照原本的。
      const found = (await now.meta.savedLimits(table.name)).find((l) => l.user === user)
      if (!found) continue
      const { limit, ...member } = found, columns: Record<string, ColumnLimit> = {}
      const { columns: closed = {} } = limits.find((l) => l.user === user)!.limit
      for (const { field: f, key } of next.fields) {
        if (f.primaryKey || isBorrowed(f) || f.cell) continue
        const was = old.find((o) => o.key === key) ?? old.find((o) => o.field.name === f.name)
        // 新增的欄位：個別受限的人先當作看不到；群組照系統剛剛的判斷（grades.ts 的 coverNew），一般的欄位照常看得到。
        const how = was ? closed[was.field.name] : user.startsWith(GROUP) ? limit.columns?.[f.name] : 'hide'
        // 原本整個遮住的改成文字之後會露出頭尾，所以先藏起來。
        if (how) columns[f.name] = how === 'mask' && (!canMask(f.kind) || (f.kind === 'text' && !!was && was.field.kind !== 'text')) ? 'hide' : how
      }
      // 給其他程式的帳號照標成機密的；改名與刪除已經跟著改了。
      const to = { ...limit, columns: user.startsWith(ACCOUNT) ? limit.columns ?? {} : columns }
      await now.meta.saveLimit(table.name, user, to)
      await applyLimit(tx, now, table, to, member)
    }
  }
  return result
}

/** 設定成看不到、但實際上讀得到的欄位；可能有人在 tabloom 之外開放了。 */
export async function openColumns(db: Db, schema: string, role: string, table: string, columns: string[]) {
  const { rows } = await db.query<{ name: string }>(
    `select a.attname::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
      where n.nspname = $1 and c.relname = $2 and a.attname = any($3) and not a.attisdropped and has_column_privilege($4::name, c.oid, a.attnum, 'select')`, [schema, table, columns, role])
  return rows.map((r) => r.name)
}

/** 重新開放整張表。 */
async function show(tx: Db, ref: string, { username, access }: Managed) {
  await tx.query(`grant ${PRIVILEGES[access].join(', ')} on ${ref} to ${quote(username)}`)
  if (access !== 'view') for (const sequence of await sequencesOf(tx, ref)) await tx.query(`grant usage on sequence ${sequence} to ${quote(username)}`)
}

/** 這張表用來產生編號的序列。 */
async function sequencesOf(tx: Db, ref: string) {
  const { rows } = await tx.query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name from pg_depend d join pg_class c on c.oid = d.objid and c.relkind = 'S' join pg_namespace n on n.oid = c.relnamespace
      where d.classid = 'pg_class'::regclass and d.refclassid = 'pg_class'::regclass and d.refobjid = $1::regclass and d.deptype in ('a', 'i')`, [ref])
  return rows.map((r) => r.name)
}

/** 收回整張表的權限。別的帳號或 PUBLIC 給的收不回來，這時不能說已經藏起來了。 */
async function hide(tx: Db, ref: string, name: string, username: string) {
  await tx.query(`revoke all on ${ref} from ${quote(username)}`)
  // 從編號的序列也看得出有幾筆。
  for (const sequence of await sequencesOf(tx, ref)) await tx.query(`revoke all on sequence ${sequence} from ${quote(username)}`)
  const { rows: [r] } = await tx.query<{ left: boolean }>(`select has_any_column_privilege($1::name, $2::regclass, 'select, insert, update') as left`, [username, ref])
  if (r!.left) throw new UserError(`資料庫另外開放了讀取「${name}」的權限，沒辦法藏起來。請資料庫管理者調整。`, 409)
}

/** 用對方的身分實際讀一次，確定條件能用。 */
async function tryAs(tx: Db, role: string, ref: string, name: string) {
  try {
    await tx.query(`grant ${role} to current_user with inherit false, set true; set local role ${role}; select count(*) from ${ref}; reset role`)
  } catch (e) {
    if (isPgError(e) && e.code === '42501') throw new UserError(`「${name}」的條件要用到對方看不到的表或欄位，這樣對方會打不開「${name}」。請先改掉其中一個設定。`, 409)
    if (isPgError(e) && e.code === '42P17') throw new UserError('兩張表的條件互相參照，沒辦法判斷。請改用這張表自己的欄位。', 409)
    throw e
  }
}

/** 和這張表有關的配對表格，都跟著調整。 */
async function limitPairings(tx: Db, cat: Catalog, table: Table, member: Managed) {
  for (const source of cat.tables) {
    for (const { via, linkTable } of source.fields) {
      if (via && (source === table || linkTable === table.name)) await limitPairing(tx, cat, via, source, cat.table(linkTable!), member)
    }
  }
}

/**
 * 攤開的欄位存在明細表：看不到那一筆的人，也看不到它的明細；看不到整張表的人，明細表也整張藏起來，
 * 重新開放時一起還回去，除非明細表自己另外設定成藏起來。明細表不能再攤開，所以只有一層。
 */
export async function limitDetails(tx: Db, cat: Catalog, table: Table, member: Managed) {
  const { username } = member, key = member.user.startsWith(KEY)
  const own = new Set((await cat.meta.limitsOf(member.user)).filter((l) => l.hidden).map((l) => l.name))
  const details = new Map(table.fields.flatMap(({ cell }) => (cell ? [[cell.table, cell.link] as const] : [])))
  for (const [detail, link] of details) {
    const ref = cat.ref(detail)
    const { rows: [now] } = await tx.query<{ mine: boolean; on: boolean; limited: boolean; hidden: boolean; readable: boolean }>(
      `select pg_has_role(relowner, 'usage') as mine, relrowsecurity as on, not has_any_column_privilege($2::name, $3::regclass, 'select') as hidden, has_any_column_privilege($2::name, oid, 'select') as readable,
              exists (select from pg_policy where polname = $4 and polrelid = $3::regclass) as limited
         from pg_class where oid = $1::regclass`, [ref, username, cat.ref(table), PREFIX + username])
    if (!now!.mine) throw new UserError(`「${detail}」不是用你的資料庫帳號建立的，不能設定誰看得到哪些資料。請資料庫管理者處理。`, 403)
    const policy = quote(CELLS_PREFIX + username)
    await tx.query(`drop policy if exists ${policy} on ${ref}`)
    if (now!.hidden) await hide(tx, ref, detail, username)
    // 金鑰的明細表只開放寬表用到的欄位，由 shareCells 處理。
    else if (!now!.readable && !own.has(detail) && !key) await show(tx, ref, member)
    if (!now!.limited && !now!.hidden) {
      await tidy(tx, [ref])
      await limitPairings(tx, cat, cat.table(detail), member)
      continue
    }
    if (!now!.on) await openToEveryone(tx, ref)
    // 查詢用對方的身分執行，所以會套用那張表的限制。整張表都看不到的，明細也一筆都看不到。
    const seen = now!.hidden ? 'false' : `exists (select from ${cat.ref(table)} t where t.${quote(table.primaryKey!)} = ${ref}.${quote(link)})`
    await tx.query(`create policy ${policy} on ${ref} as restrictive to ${quote(username)} using (${seen})`)
    await limitPairings(tx, cat, cat.table(detail), member)
  }
}

/** 連到好幾筆的配對：兩邊都看得到，才看得到這一對。兩張表都沒有限制這個人時就不必加。 */
export async function limitPairing(tx: Db, cat: Catalog, via: NonNullable<Field['via']>, source: Table, target: Table, { user, username, access }: Pick<Managed, 'user' | 'username' | 'access'>) {
  const ref = cat.ref(via.table)
  const name = PREFIX + username
  const { rows: [now] } = await tx.query<{ mine: boolean; on: boolean; limited: boolean; hidden: boolean; readable: boolean }>(
    `select pg_has_role(relowner, 'usage') as mine, relrowsecurity as on,
            exists (select from pg_policy where polname = any($5) and polrelid in ($3::regclass, $4::regclass)) as limited,
            not has_any_column_privilege($2::name, $3::regclass, 'select') or not has_any_column_privilege($2::name, $4::regclass, 'select') as hidden,
            has_table_privilege($2::name, oid, 'select') as readable
       from pg_class where oid = $1::regclass`, [ref, username, cat.ref(source), cat.ref(target), [name, CELLS_PREFIX + username]])
  if (!now!.mine) throw new UserError(`「${via.table}」不是用你的資料庫帳號建立的，不能設定誰看得到哪些資料。請資料庫管理者處理。`, 403)
  await tx.query(`drop policy if exists ${quote(name)} on ${ref}`)
  // 這一欄對他藏起來時，配對也要讀不到；從對方那張表也看不出來。
  const field = source.fields.find((f) => f.via?.table === via.table)?.name
  const closed = field !== undefined && (await cat.meta.limitsOf(user)).some((l) => l.name === source.name && Object.hasOwn(l.columns, field))
  if (now!.hidden || closed) {
    await tidy(tx, [ref])
    return hide(tx, ref, via.table, username)
  }
  if (!now!.readable) await tx.query(`grant ${PRIVILEGES[access].join(', ')} on ${ref} to ${quote(username)}`)
  if (!now!.limited) return tidy(tx, [ref])
  if (!now!.on) await openToEveryone(tx, ref)
  // 這兩個查詢用對方的身分執行，所以會套用那兩張表的限制。
  const seen = (to: Table, column: string) => `exists (select from ${cat.ref(to)} t where t.${quote(to.primaryKey!)} = ${ref}.${quote(column)})`
  await tx.query(`create policy ${quote(name)} on ${ref} as restrictive to ${quote(username)} using (${seen(source, via.from)} and ${seen(target, via.to)})`)
}

const openToEveryone = (tx: Db, ref: string) =>
  tx.query(`alter table ${ref} enable row level security; create policy ${quote(EVERYONE)} on ${ref} using (true) with check (true)`)

/** 沒有人受限制時，把表格恢復原狀；使用者自己加的規則不動。 */
async function tidy(tx: Db, refs: string[]) {
  for (const ref of refs) {
    const { rows } = await tx.query<{ name: string }>('select polname as name from pg_policy where polrelid = $1::regclass', [ref])
    if (rows.length === 1 && rows[0]!.name === EVERYONE) await tx.query(`drop policy ${quote(EVERYONE)} on ${ref}; alter table ${ref} disable row level security`)
  }
}

/** 看不到這張表全部內容的人；明細表跟著寬表。 */
export const limitsOn = async (cat: Catalog, table: Table, /** 草稿變成正式之後的樣子。 */ later = false) =>
  (await Promise.all([...new Set([table.name, ...cat.cellsIn(table.name).map((c) => c.table.name)])].map((name) => (later ? cat.meta.savedLimits(name) : cat.meta.limits(name))))).flat()

/** 內容要放進 target 時，看誰的限制：target 還是草稿的話，要照變成正式之後的樣子，不然到時候才露出來。 */
export const comesLater = async (cat: Catalog, target: string) => (await cat.meta.drafts()).some((d) => d.name === target)

/** 這一欄的內容加進 target 的 label 之後，誰會看到原本看不到的。 */
export async function newlySeen(cat: Catalog, source: Table, field: string, target: Table, label: string) {
  const later = await comesLater(cat, target.name), there = await (later ? cat.meta.savedLimits(target.name) : cat.meta.limits(target.name))
  return (await limitsOn(cat, source, later)).filter(({ user, limit }) => {
    if (!limit.hidden && !limit.filters.length && !limit.columns?.[field]) return false
    const at = there.find((l) => l.user === user)?.limit
    // 遮住的還看得到一部分。
    return !at?.hidden && at?.columns?.[label] !== 'hide'
  }).map((l) => l.email).filter((email, i, all) => all.indexOf(email) === i)
}

/** 角色刪除前先移除它的限制。 */
export async function dropLimits(tx: pg.PoolClient, role: string) {
  const { rows } = await tx.query<{ ref: string; name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as ref, p.polname as name from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where p.polname = any($1) and pg_has_role(c.relowner, 'usage')`, [[PREFIX + role, CELLS_PREFIX + role]])
  for (const { ref, name } of rows) await tx.query(`drop policy ${quote(name)} on ${ref}`)
  await tidy(tx, rows.map((r) => r.ref))
}

/** 目前真的有限制的表格；可能有人在 tabloom 之外移除了。 */
export async function limitedTables(db: Db, schema: string, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select c.relname as name from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and p.polname = $2 and c.relrowsecurity`, [schema, PREFIX + role])
  return new Set(rows.map((r) => r.name))
}

/** 這個角色讀不到的表格。 */
export async function hiddenTables(db: Db, schema: string, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p') and not has_any_column_privilege($2::name, c.oid, 'select')`, [schema, role])
  return new Set(rows.map((r) => r.name))
}

/**
 * 刪除這幾筆會不會動到對方看不到的資料：連過來的會變成空白，或跟著刪除。
 * 分別用管理者與對方的身分數，數字不同就是有看不到的。這幾筆自己連出去的配對是它的內容，不算。
 */
export async function touchesUnseen(manager: Db, mine: Db, all: Catalog, table: Table, ids: string[]) {
  const own = table.fields.flatMap(({ via }) => (via ? [JSON.stringify([via.table, via.from])] : []))
  const { rows: links } = await manager.query<{ ref: string; name: string; from: string[]; to: string[] }>(
    `select format('%I.%I', n.nspname, c.relname) as ref, c.relname as name,
            array(select a.attname::text from unnest(k.conkey) with ordinality u(n, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n order by i) as from,
            array(select a.attname::text from unnest(k.confkey) with ordinality u(n, i) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n order by i) as to
       from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
      where k.contype = 'f' and k.confrelid = $1::regclass and k.conparentid = 0`, [all.ref(table)])
  for (const { ref, name, from, to } of links) {
    if (own.includes(JSON.stringify([name, from[0]]))) continue
    const count = async (db: Db) => (await db.query<{ n: string }>(
      `select count(*) as n from ${ref} s join ${all.ref(table)} t on ${from.map((f, i) => `s.${quote(f)} = t.${quote(to[i]!)}`).join(' and ')}
        where t.${quote(table.primaryKey!)}::text = any($1)`, [ids])).rows[0]!.n
    const seen = await count(mine).catch((e) => { if (isPgError(e) && e.code === '42501') return '0'; throw e })
    if (await count(manager) !== seen) return true
  }
  // 攤開的欄位會跟著刪掉明細，連到那些明細的資料也要算。
  for (const [name, [cell]] of groupBy(table.fields.flatMap((f) => (f.cell ? [f.cell] : [])), (c) => c.table)) {
    const detail = all.table(name)
    if (!detail.primaryKey) continue
    const { rows } = await manager.query<{ id: string }>(`select ${quote(detail.primaryKey)}::text as id from ${all.ref(detail)} where ${quote(cell!.link)}::text = any($1)`, [ids])
    if (rows.length && await touchesUnseen(manager, mine, all, detail, rows.map((r) => r.id))) return true
  }
  return false
}

/** 連結的「包含」可能同時指好幾個名稱，不能只換成其中一個。 */
export const followLimit = (cat: Catalog, table: Table, filters: Filter[], field: string, renames: ReadonlyMap<string, string>) =>
  filters.flatMap((f) => (cat.field(table, field).kind === 'link' && (f.op === 'contains' || f.op === 'notContains') ? [f] : followFilters([f], field, renames)))

/** 選項改名後，條件要的內容也跟著改，否則同事會突然什麼都看不到。 */
export async function renameLimitValues(tx: pg.PoolClient, cat: Catalog, table: Table, field: string, renames: ReadonlyMap<string, string>) {
  for (const { limit, ...member } of await cat.meta.savedLimits(table.name)) {
    const filters = followLimit(cat, table, limit.filters, field, renames)
    if (JSON.stringify(filters) === JSON.stringify(limit.filters)) continue
    await applyLimit(tx, cat, table, { ...limit, filters }, member)
    await cat.meta.saveLimit(table.name, member.user, { ...limit, filters })
  }
}

/** 條件用到的欄位不能刪除或換類型，否則限制會跟著消失。 */
export async function checkUnlimited(cat: Catalog, table: Table, field: string) {
  const who = (await cat.meta.savedLimits(table.name)).filter((l) => l.limit.filters.some((f) => f.field === field)).map((l) => l.email)
  if (who.length) throw new UserError(`「${field}」用來決定 ${who.join('、')} 看得到哪些資料。請先到「邀請同事、設定權限」改掉條件。`, 409)
}
