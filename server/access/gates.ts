import { createHash } from 'node:crypto'
import pg from 'pg'
import type { GateConfig } from '../../shared/types.ts'
import { quote, type Db } from '../db.ts'
import { HELD, UserError } from '../errors.ts'

// 哪些修改要負責人同意才會生效。由 PostgreSQL 的觸發程序執行，不管是從 tabloom、匯入、個人金鑰，
// 還是直接連到資料庫，沒有經過同意都寫不進去。tabloom 只是先把這些修改收下來，等同意之後用同意的人的帳號寫入。

/** 可以同意的人；username 是他在資料庫的帳號；keeper 是資料庫的管理者或這張表的負責人，其他的是代理人。
 * shared 是透過群組進來的：帳號整組共用，所以不寫出帳號，資料庫照樣擋；他按同意時由 tabloom 認人，再代他寫入（agreeFor）。 */
export interface Approver { user: string; email: string; username: string | null; keeper: boolean; shared?: true }
export interface GateRow { table: string; config: GateConfig; approvers: Approver[]; /** 改之前要先問的人與他們的帳號；null 是可以同意的人以外都要。 */ held: { users: string[]; roles: string[] } | null }

/** 指整個群組時，寫 team: 和群組的編號；停止分享時收起來的限制也這樣記，再分享給同一個群組時沿用。 */
export const TEAM = 'team:'

/** u 是不是這張表的負責人，和畫面上寫的同一位（care.ts 的 ASSIGNED）：約定過的照約定，沒有的話是建立這張表的人。換人之後，原本那位就不算。 */
export const isKeeper = (table: string) => `(exists (select from tabloom.checks c where c.database_id = d.id and c.user_id = u.id and c.table_name = ${table})
                  or exists (select from tabloom.managers x where x.database_id = d.id and x.user_id = u.id and x.table_name = ${table}) and not exists (select from tabloom.checks c where c.database_id = d.id and c.table_name = ${table}))`

/** 現在能同意的人：管理者、這張表的負責人，以及他指定的代理人（people）裡看得到整張表、也能修改的。用在有 d（tabloom.databases）的查詢裡。
 * 透過群組進來的人共用一個帳號，放行那個帳號就等於整個群組都能直接改，所以只記他這個人（shared），不記帳號；選了其中一位要先問時，整個群組都要。 */
const approvers = (table: string, people: string) => `coalesce((
              select json_agg(json_strip_nulls(json_build_object('user', u.id::text, 'email', u.email, 'username', m.username, 'keeper', u.id = d.owner_id or ${isKeeper(table)}, 'shared', case when m.share_id is not null then true end)) order by u.id = d.owner_id desc, u.email)
                from tabloom.members m join tabloom.users u on u.id = m.user_id left join tabloom.shares s on s.id = m.share_id
               where m.database_id = d.id and u.active and (u.id = d.owner_id
                  or ((${people} ? u.id::text or ${isKeeper(table)}) and coalesce(s.access, m.access) is distinct from 'view' and not coalesce(s.limits ? ${table}, false)
                      and not exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = u.id and l.table_name = ${table})))), '[]')`

/** 哪些表是「重要」的。有設定要先經過同意的就是，只管其中幾欄的也算；沒有另外存等級。別的功能要分一般和重要時都問這裡。 */
export async function importantTables(settings: Db, database: string): Promise<Set<string>> {
  const { rows } = await settings.query<{ table: string }>('select table_name as table from tabloom.gates where database_id = $1', [database])
  return new Set(rows.map((r) => r.table))
}

/** 和這張表有關的事誰能按同意，一般的表也問得到；代理人只存在 gates 的 people，一般的表沒有代理人。 */
export async function approversOf(settings: Db, database: string, table: string): Promise<Approver[]> {
  const { rows: [r] } = await settings.query<{ approvers: Approver[] }>(
    `select ${approvers('$2', `(select g.config -> 'people' from tabloom.gates g where g.database_id = d.id and g.table_name = $2)`)} as approvers from tabloom.databases d where d.id = $1`, [database, table])
  return r?.approvers ?? []
}

/** tables 裡哪幾張由這個人負責，和 approversOf 說的負責人是同一位；代理人不算。 */
export async function tablesKeptBy(settings: Db, database: string, user: string, tables: string[]): Promise<Set<string>> {
  const { rows } = await settings.query<{ name: string }>(
    `select t.name from unnest($3::text[]) as t(name), tabloom.databases d
      where d.id = $1 and exists (select from json_array_elements(${approvers('t.name', `'[]'::jsonb`)}) a where a ->> 'user' = $2::text and (a ->> 'keeper')::boolean)`, [database, user, tables])
  return new Set(rows.map((r) => r.name))
}

/** 每張表的負責人：能決定這張表給誰看、送到哪裡。和 approversOf 同一套，只多要求表是他建立的，或是管理者交給他的，
 * 因為一般的表誰都能把自己設成負責人（careRoutes.ts），那樣只代表他會照顧內容。代理人只管改資料，不在這裡；沒有列出來的由管理者決定。 */
export async function tableKeepers(settings: Db, database: string): Promise<Map<string, { user: string; email: string; oid: string }>> {
  const { rows } = await settings.query<{ table: string; oid: string; maker: string; approvers: Approver[] }>(
    `select x.table_name as table, x.table_oid::text as oid, x.user_id::text as maker, ${approvers('x.table_name', `'[]'::jsonb`)} as approvers
       from tabloom.managers x join tabloom.databases d on d.id = x.database_id where d.id = $1 and x.user_id <> d.owner_id`, [database])
  return new Map(rows.flatMap((r) => r.approvers.flatMap((a) => (a.keeper && a.user === r.maker ? [[r.table, { user: a.user, email: a.email, oid: r.oid }] as const] : []))))
}

/** 每張重要的表的設定，與現在能同意的人。 */
export async function readGates(settings: Db, database: string): Promise<GateRow[]> {
  const { rows } = await settings.query<Omit<GateRow, 'held'>>(
    `select g.table_name as table, g.config, ${approvers('g.table_name', `g.config -> 'people'`)} as approvers
       from tabloom.gates g join tabloom.databases d on d.id = g.database_id where g.database_id = $1 order by g.table_name`, [database])
  if (rows.every((g) => g.config.only === null)) return rows.map((g) => ({ ...g, held: null }))
  // 每個帳號有誰在用：群組的帳號算上每一位成員，還沒有人用的也列出來。
  const { rows: people } = await settings.query<{ user: string | null; username: string | null; who: string[] }>(
    `select m.user_id::text as user, coalesce(s.username, m.username) as username,
            array(select '${TEAM}' || p.group_id from tabloom.group_people p where p.user_id = m.user_id) || m.user_id::text as who
       from tabloom.members m left join tabloom.shares s on s.id = m.share_id where m.database_id = $1
     union all select null, username, array['${TEAM}' || group_id] from tabloom.shares where database_id = $1`, [database])
  return rows.map((g) => {
    const { only } = g.config
    if (only === null) return { ...g, held: null }
    const free = g.approvers.filter((a) => !a.shared).map((a) => a.user), picked = people.filter((p) => !(p.user && free.includes(p.user)) && p.who.some((w) => only.includes(w)))
    const roles = new Set(picked.flatMap((p) => p.username ?? [])), users = people.filter((p) => picked.includes(p) || (p.username !== null && roles.has(p.username)))
    return { ...g, held: { users: users.flatMap((p) => p.user ?? []), roles: [...roles].sort() } }
  })
}

const NAME = 'tabloom_gate'
const ACTING = 'tabloom.acting'
/** 這個交易是替誰做的。只會讓放行的變少，所以誰都可以設。 */
export const actFor = (tx: Db, username: string) => tx.query('select set_config($1, $2, true)', [ACTING, username])
const AGREED = 'tabloom.agreed'
/** 這個交易是同意過的，只放行這一張表（oid）與分開存的那幾張；連帶動到別張重要的表時照樣擋。
 * 只抵銷 acting 那一道，登入的帳號自己不能改時還是擋，所以別人設了也沒有用。 */
export const agreeFor = (tx: Db, database: string, oid: string) => tx.query('select set_config($1, $2, true)', [AGREED, `${NAME}_${database}_${oid}`])
/**
 * 看的是登入的帳號（session_user），所以刪除別張表連帶清空的、換成別的角色執行的也算。表格的擁有者不受限制。
 * 用「之後」的觸發程序，別的觸發程序改過的內容與算出來的欄位也看得到。說明裡不寫出內容。
 */
const BODY = `
declare
  rule jsonb := tg_argv[1]::jsonb;
  root oid := coalesce(pg_partition_root(tg_relid), tg_relid);
  owner oid := (select relowner from pg_class where oid = root);
  who text;
  held boolean := false;
  names text[];
begin
  -- tabloom 用管理者的帳號代替別人執行時，另外寫明是替誰做的；兩個都要能直接改才放行。
  foreach who in array array[session_user::text, case when regexp_replace(tg_name, '_all$', '') is distinct from current_setting('${AGREED}', true) then nullif(current_setting('${ACTING}', true), '') end] loop
    if who is not null and not pg_has_role(who, owner, 'member') and (rule -> 'roles' ? who) = (rule ->> 'list' = 'only') then held := true; end if;
  end loop;
  if not held then return null; end if;
  if tg_op = 'UPDATE' and rule -> 'columns' <> 'null'::jsonb then
    -- 編號與名稱都看：在 tabloom 之外改名，或備份還原後編號不同，都還認得。
    select array_agg(distinct n) into names from (
      select a.attname::text as n from pg_attribute a, jsonb_array_elements(rule -> 'columns') c where a.attrelid = root and a.attnum = (c ->> 0)::int
      union select c ->> 1 from jsonb_array_elements(rule -> 'columns') c) x;
    if not exists (select from unnest(names) n where to_jsonb(old) -> n is distinct from to_jsonb(new) -> n) then return null; end if;
  elsif tg_op = 'UPDATE' and to_jsonb(old) is not distinct from to_jsonb(new) then return null;
  end if;
  raise exception using errcode = '${HELD}', message = 'tabloom: the change needs approval', table = tg_table_name;
end`

interface Wanted { table: string; name: string; when: string; each: 'row' | 'statement'; args: [string, string] }

/** 每一個觸發程序該是什麼樣子。連到好幾筆與攤開的欄位存在別的表格，那些表格也要擋。 */
async function wanted(tx: Db, settings: Db, database: string, schema: string, gates: GateRow[]): Promise<Wanted[]> {
  if (!gates.length) return []
  const { rows: columns } = await tx.query<{ table: string; oid: string; name: string; num: number; pk: boolean }>(
    `select c.relname::text as table, c.oid::text as oid, a.attname::text as name, a.attnum::int as num, coalesce(a.attnum = any(p.conkey), false) as pk
       from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
       left join pg_constraint p on p.conrelid = c.oid and p.contype = 'p'
      where n.nspname = $1 and c.relkind in ('r', 'p') and c.relname = any($2)`, [schema, gates.map((g) => g.table)])
  const { rows: apart } = await settings.query<{ table: string; field: string; at: string }>(
    `select table_name as table, field_name as field, coalesce(options ->> 'via', options ->> 'table') as at from tabloom.fields where database_id = $1 and kind in ('links', 'cell')`, [database])
  return gates.flatMap(({ table, config, approvers, held }): Wanted[] => {
    const own = columns.filter((c) => c.table === table)
    if (!own.length) return []
    const { fields, add, del } = config
    const gated = (name: string) => fields === 'all' || fields.includes(name)
    const elsewhere = [...new Set(apart.filter((a) => a.table === table && gated(a.field)).map((a) => a.at))]
    const list = held === null ? { list: 'except', roles: approvers.flatMap((a) => a.username ?? []).sort() } : { list: 'only', roles: held.roles }
    const some = fields === 'all' || fields.length > 0
    const make = (at: string, columns: [number, string][] | null, ops: string[]): Wanted[] => {
      const rule = JSON.stringify({ ...list, columns })
      const one = (name: string, when: string, each: Wanted['each']): Wanted => ({ table: at, name, when, each, args: [createHash('sha256').update(JSON.stringify([BODY, when, each, rule])).digest('hex').slice(0, 16), rule] })
      // 同一個資料庫可能在 tabloom 裡加入兩次，各自只管自己設定的。
      const name = `${NAME}_${database}_${own[0]!.oid}`
      return [...(ops.length ? [one(name, ops.join(' or '), 'row')] : []), ...(ops.includes('delete') ? [one(`${name}_all`, 'truncate', 'statement')] : [])]
    }
    // 刪掉再新增一筆就等於改了內容，所以有欄位要同意時，刪除也要；換了編號也會認不得是哪一筆。
    const ops = [(add || elsewhere.length > 0) && 'insert', some && 'update', (del || some) && 'delete'].filter((o) => typeof o === 'string')
    return [...make(table, fields === 'all' ? null : own.filter((c) => c.pk || fields.includes(c.name)).map((c) => [c.num, c.name]), ops),
      ...elsewhere.flatMap((at) => make(at, null, ['insert', 'update', 'delete']))]
  })
}

/** 讓資料庫裡的觸發程序和設定一致。tx 要是管理者的帳號；沒有變的不動，才不會鎖住表格。 */
export async function syncGates(tx: Db, settings: Db, database: string, schema: string) {
  const gates = await readGates(settings, database)
  const { rows: now } = await tx.query<{ table: string; name: string; id: string; on: boolean }>(
    `select c.relname::text as table, t.tgname::text as name, split_part(encode(t.tgargs, 'escape'), '\\000', 1) as id, t.tgenabled = 'O' as on
       from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = t.tgfoid
      where n.nspname = $1 and not c.relispartition and not t.tgisinternal and p.proname = $2 and p.pronamespace = n.oid and starts_with(t.tgname, $3)`, [schema, NAME, `${NAME}_${database}_`])
  // 表格整張刪除之後，觸發程序跟著不見，函式還在。
  if (!gates.length && !now.length && !(await tx.query('select from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1 and p.proname = $2 limit 1', [schema, NAME])).rowCount) return
  const want = await wanted(tx, settings, database, schema, gates)
  const key = (t: { table: string; name: string }) => JSON.stringify([t.table, t.name])
  const [have, need] = [new Map(now.map((t) => [key(t), t])), new Map(want.map((t) => [key(t), t]))]
  const at = quote(schema), run = `${at}.${quote(NAME)}()`
  if (want.length) {
    const { rows: [f] } = await tx.query<{ body: string }>(`select p.prosrc as body from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1 and p.proname = $2 and p.pronargs = 0`, [schema, NAME])
    if (f?.body !== BODY) await tx.query(`create or replace function ${run} returns trigger language plpgsql set search_path = pg_catalog, pg_temp as ${pg.escapeLiteral(BODY)}`)
  }
  for (const t of now) if (!need.has(key(t))) await tx.query(`drop trigger ${quote(t.name)} on ${at}.${quote(t.table)}`)
  for (const t of want) {
    const old = have.get(key(t))
    if (old?.id === t.args[0] && old.on) continue
    if (old) await tx.query(`drop trigger ${quote(t.name)} on ${at}.${quote(t.table)}`)
    await tx.query(`create trigger ${quote(t.name)} after ${t.when} on ${at}.${quote(t.table)} for each ${t.each} execute function ${run.slice(0, -2)}(${t.args.map((a) => pg.escapeLiteral(a)).join(', ')})`)
      .catch((e: { code?: string }) => { throw e.code === '42501' ? new UserError(`「${t.table}」不是用管理者的資料庫帳號建立的，不能設定要同意才能改。請資料庫管理者處理。`, 403) : e })
  }
  // 沒有表格要擋時，不在使用者的資料庫留下東西。
  if (!want.length && !(await tx.query(`select from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1 and p.proname = $2 limit 1`, [schema, NAME])).rowCount) await tx.query(`drop function if exists ${run}`)
}

/** 設定要同意的欄位改名或刪除了。 */
export async function renameGated(settings: Db, database: string, table: string, from: string, to: string | null) {
  await settings.query(`update tabloom.gates set config = jsonb_set(config, '{fields}', (select coalesce(jsonb_agg(case when f = $3 then $4::text else f end order by i), '[]')
      from jsonb_array_elements_text(config -> 'fields') with ordinality x(f, i) where f <> $3 or $4::text is not null))
    where database_id = $1 and table_name = $2 and jsonb_typeof(config -> 'fields') = 'array' and config -> 'fields' ? $3`, [database, table, from, to])
}
