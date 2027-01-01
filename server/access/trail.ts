import { AsyncLocalStorage } from 'node:async_hooks'
import type pg from 'pg'

// 每次權限變動都留下紀錄。由設定資料庫的觸發程序記，所以不管從哪個功能改的、有沒有人記得寫，都不會漏；
// 這裡只負責告訴它「是誰、為什麼」。沒有說的就是 tabloom 自己整理的。

/** 為什麼變：sign-in 登入時帶來的部門、roster 貼上名單、regroup 部門調整、review 權限檢查、overdue 期限到了、group 跟著群組、source 確認過登入系統的變動、restore 還原備份之後。 */
export type Why = 'sign-in' | 'roster' | 'regroup' | 'review' | 'overdue' | 'group' | 'source' | 'restore'
interface Doing { by: string | null; why: Why | null }

const doing = new AsyncLocalStorage<Doing>()
export const withDoing = (store: Doing, run: () => void) => doing.run(store, run)
/** 這段時間的變動都記成同一個原因；by 沒有寫時照原本的人。 */
export const because = <T>(why: Why, run: () => Promise<T>, by?: string | null) => doing.run({ by: by === undefined ? doing.getStore()?.by ?? null : by, why }, run)

const traced = new WeakSet<pg.Pool>()
/** 交易開始時說明是誰、為什麼；只對設定資料庫，使用者的資料庫不會收到。 */
export async function sign(pool: pg.Pool, tx: pg.PoolClient) {
  const now = traced.has(pool) ? doing.getStore() : undefined
  if (now) await tx.query(`select set_config('tabloom.by', $1, true), set_config('tabloom.why', $2, true)`, [now.by ?? '', now.why ?? ''])
}

const WATCHED = ['users', 'groups', 'group_members', 'members', 'shares', 'limits', 'managers', 'accounts', 'keys', 'databases', 'drafts', 'programs', 'hooks', 'automations']
const CHANGES = new RegExp(`\\b(insert\\s+into|update|delete\\s+from)\\s+tabloom\\.(${WATCHED.join('|')})\\b`, 'i')

/** 沒有另外開交易的修改，也包成交易，才帶得到是誰。 */
export function trace(pool: pg.Pool, transaction: <T>(pool: pg.Pool, run: (tx: pg.PoolClient) => Promise<T>) => Promise<T>) {
  if (traced.has(pool)) return
  traced.add(pool)
  const plain = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>
  pool.query = ((...args: unknown[]) => (typeof args[0] === 'string' && typeof args.at(-1) !== 'function' && doing.getStore() && CHANGES.test(args[0])
    ? transaction(pool, (tx) => (tx.query as (...a: unknown[]) => Promise<unknown>)(...args)) : plain(...args))) as typeof pool.query
}

/** 帳號、群組與資料庫刪掉之後，名稱從以前的紀錄找。內容只記名稱，不記條件，因為條件裡可能有資料。 */
const FUNCTION = `
create or replace function tabloom.trail() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $trail$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  what text;
  about jsonb := '{}';
  person bigint := case when tg_table_name = 'users' then (r ->> 'id')::bigint else (r ->> 'user_id')::bigint end;
  team bigint := case when tg_table_name = 'groups' then (r ->> 'id')::bigint else (r ->> 'group_id')::bigint end;
  db bigint := case when tg_table_name = 'databases' then (r ->> 'id')::bigint else (r ->> 'database_id')::bigint end;
  c text;
  linked record;
begin
  -- 連帶刪除的：成員與群組的名單要記，其他的跟著它們消失，不另外說。
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 and tg_table_name not in ('members', 'group_members') then return null; end if;

  if tg_table_name = 'users' then
    if tg_op = 'INSERT' then what := 'account'; about := jsonb_build_object('admin', n -> 'admin');
    else
      if n -> 'active' is distinct from o -> 'active' then
        perform tabloom.trail_add(case when (n ->> 'active')::boolean then 'on' else 'off' end, person, null, null, '{}'); end if;
      if n -> 'admin' is distinct from o -> 'admin' then
        perform tabloom.trail_add(case when (n ->> 'admin')::boolean then 'admin' else 'not-admin' end, person, null, null, '{}'); end if;
      if n -> 'company_groups' is distinct from o -> 'company_groups' then
        about := jsonb_build_object('first', o ->> 'company_at' is null,
          'left', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements_text(o -> 'company_groups') x where not n -> 'company_groups' ? x),
          'joined', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements_text(n -> 'company_groups') x where not o -> 'company_groups' ? x));
        if (about -> 'left')::text <> '[]' or (about -> 'joined')::text <> '[]' then perform tabloom.trail_add('company', person, null, null, about); end if;
        for linked in select g.id, g.claim, about -> 'joined' ? g.claim as into_it from tabloom.groups g where about -> 'joined' ? g.claim or about -> 'left' ? g.claim loop
          perform tabloom.trail_add(case when linked.into_it then 'join' else 'leave' end, person, linked.id, null, jsonb_build_object('claim', linked.claim, 'first', about -> 'first'));
        end loop;
      end if;
      return null;
    end if;
  elsif tg_table_name = 'groups' then
    if tg_op = 'UPDATE' then
      if n ->> 'name' = o ->> 'name' and n -> 'claim' is not distinct from o -> 'claim' then return null; end if;
      what := 'group-changed'; about := jsonb_build_object('from', o ->> 'name', 'to', n ->> 'name', 'claimFrom', o -> 'claim', 'claimTo', n -> 'claim');
    else what := case tg_op when 'INSERT' then 'group-new' else 'group-gone' end; about := jsonb_build_object('name', r -> 'name', 'claim', r -> 'claim'); end if;
  elsif tg_table_name = 'group_members' then what := case tg_op when 'INSERT' then 'join' else 'leave' end;
  elsif tg_table_name = 'members' then
    what := case tg_op when 'INSERT' then 'get' when 'DELETE' then 'lose' else 'change' end;
    about := jsonb_strip_nulls(jsonb_build_object('from', tabloom.trail_access(o), 'to', tabloom.trail_access(n)));
    if tg_op = 'UPDATE' and about -> 'from' = about -> 'to' then return null; end if;
    team := coalesce((about -> 'to' ->> 'group')::bigint, (about -> 'from' ->> 'group')::bigint);
  elsif tg_table_name = 'shares' then
    if tg_op = 'UPDATE' then
      if n -> 'access' = o -> 'access' and n -> 'limits' = o -> 'limits' and n -> 'group_id' = o -> 'group_id' then return null; end if;
      about := jsonb_build_object('tables', (select coalesce(jsonb_agg(k), '[]') from (select jsonb_object_keys(n -> 'limits' || (o -> 'limits')) k) x where n -> 'limits' -> k is distinct from o -> 'limits' -> k));
      if n -> 'group_id' <> o -> 'group_id' then about := about || jsonb_build_object('wasGroup', o -> 'group_id'); end if;
    end if;
    what := case tg_op when 'INSERT' then 'share' when 'DELETE' then 'unshare' else 'share-changed' end;
    about := about || jsonb_strip_nulls(jsonb_build_object('from', o -> 'access', 'to', n -> 'access'));
  elsif tg_table_name = 'limits' then what := 'limit';
    -- 人已經離開，只是把限制收拾掉，不是讓他看到全部。
    if tg_op = 'DELETE' and not exists (select from tabloom.members m where m.database_id = db and m.user_id = person) then return null; end if;
    about := jsonb_build_object('table', r -> 'table_name', 'how', case when n is null then 'all' when n -> 'config' ->> 'hidden' = 'true' then 'hidden' else 'part' end);
  elsif tg_table_name = 'managers' then what := case tg_op when 'INSERT' then 'manage' else 'not-manage' end; about := jsonb_build_object('table', r -> 'table_name');
  elsif tg_table_name = 'drafts' then
    if tg_op = 'UPDATE' and n -> 'guests' = o -> 'guests' then return null; end if;
    -- user_id 是建立的人，不是權限有變的人。
    person := null;
    what := case tg_op when 'INSERT' then 'draft' when 'DELETE' then 'not-draft' else 'draft-guests' end;
    about := jsonb_build_object('table', r -> 'table_name',
      'added', (select coalesce(jsonb_agg(x.who order by x.who), '[]') from (select coalesce(u.email, '群組「' || g.name || '」') as who from jsonb_array_elements_text(coalesce(n -> 'guests', '[]')) i
        left join tabloom.users u on u.id::text = i left join tabloom.shares s on 'group:' || s.id = i left join tabloom.groups g on g.id = s.group_id where not coalesce(o -> 'guests', '[]') ? i) x where x.who is not null),
      'removed', (select coalesce(jsonb_agg(x.who order by x.who), '[]') from (select coalesce(u.email, '群組「' || g.name || '」') as who from jsonb_array_elements_text(coalesce(o -> 'guests', '[]')) i
        left join tabloom.users u on u.id::text = i left join tabloom.shares s on 'group:' || s.id = i left join tabloom.groups g on g.id = s.group_id where n is not null and not n -> 'guests' ? i) x where x.who is not null));
  elsif tg_table_name in ('accounts', 'keys', 'programs') then
    -- 同一次修改可能更新好幾個地方，只記最重要的一件。
    what := case when tg_op = 'INSERT' then 'program' when tg_op = 'DELETE' then 'not-program'
      when n -> 'user_id' is distinct from o -> 'user_id' then 'program-keeper'
      when n -> 'token_hash' is distinct from o -> 'token_hash' then 'program-token'
      when tg_table_name = 'accounts' and n -> 'access' = o -> 'access' and n -> 'changed_at' is distinct from o -> 'changed_at' then 'program-token'
      when (n ->> 'paused_at' is null) <> (o ->> 'paused_at' is null) then case when n ->> 'paused_at' is null then 'program-on' else 'program-off' end
      when n -> 'expires_at' is distinct from o -> 'expires_at' then 'program-term'
      when n ->> 'old_until' is null and (o ->> 'old_until')::timestamptz > now() then 'program-cut'
      when n -> 'access' is distinct from o -> 'access' or n -> 'changed_at' is distinct from o -> 'changed_at' then 'program-changed'
      -- 表格改名之類的也會動到 limits，不過那時是誰改的都算範圍有變。
      when n -> 'limits' is distinct from o -> 'limits' and (n ->> 'changed_at')::timestamptz is distinct from now() then 'program-changed' end;
    if what is null then return null; end if;
    person := case when tg_table_name = 'programs' or what = 'program-keeper' then person end;
    about := jsonb_strip_nulls(jsonb_build_object('name', r -> 'name', 'kind', tg_table_name, 'until', case when what in ('program', 'program-term') then n ->> 'expires_at' end,
      'kept', case when what = 'program-token' and n ->> 'old_until' is not null then true end));
  elsif tg_table_name = 'hooks' then
    if tg_op = 'UPDATE' and n -> 'host' = o -> 'host' then return null; end if;
    select a.database_id, a.name, a.table_name into linked from tabloom.automations a where a.id = (r ->> 'automation_id')::bigint;
    if not found then return null; end if;
    db := linked.database_id; what := case tg_op when 'INSERT' then 'hook' when 'DELETE' then 'not-hook' else 'hook-changed' end;
    about := jsonb_build_object('name', linked.name, 'table', linked.table_name, 'host', r -> 'host');
  elsif tg_table_name = 'automations' then
    -- 只記會把資料送到別的系統的。
    if tg_op <> 'UPDATE' or n -> 'active' = o -> 'active' then return null; end if;
    select h.host into linked from tabloom.hooks h where h.automation_id = (r ->> 'id')::bigint;
    if not found then return null; end if;
    person := null; what := case when (n ->> 'active')::boolean then 'hook-on' else 'hook-off' end;
    about := jsonb_build_object('name', r -> 'name', 'table', r -> 'table_name', 'host', linked.host);
  else
    if tg_op = 'UPDATE' and n -> 'owner_id' = o -> 'owner_id' then return null; end if;
    what := 'owner'; person := (n ->> 'owner_id')::bigint;
    about := jsonb_strip_nulls(jsonb_build_object('from', (select u.email from tabloom.users u where u.id = (o ->> 'owner_id')::bigint)));
  end if;
  perform tabloom.trail_add(what, person, team, db, about);
  return null;
end $trail$;`

/** 觸發程序看哪些欄位；其他欄位（例如最近使用的日子）常常在變，不必叫它。 */
const COLUMNS: Record<string, string> = {
  users: 'active, admin, company_groups', groups: 'name, claim', members: 'access, share_id, username', shares: 'access, limits, group_id',
  limits: 'config', keys: 'limits, user_id, token_hash, paused_at, expires_at, old_until, changed_at', accounts: 'access, user_id, paused_at, expires_at, changed_at',
  programs: 'user_id, token_hash, paused_at, expires_at, old_until, changed_at', hooks: 'host', automations: 'active', databases: 'owner_id', drafts: 'guests',
}

/** 用 applyOnce 執行，要在建立設定表之後。 */
export const TRAIL = `
    create table if not exists tabloom.access_events (
      id bigint generated always as identity primary key,
      at timestamptz not null default now(),
      what text not null,
      -- 人、群組、資料庫刪除後紀錄還要在，所以不連過去，另外記名稱。
      user_id bigint, group_id bigint, database_id bigint,
      person text, team text, place text,
      about jsonb not null default '{}',
      by_email text,
      why text
    );
    create index if not exists access_events_database on tabloom.access_events (database_id, id);
    create index if not exists access_events_user on tabloom.access_events (user_id, id);
    create index if not exists access_events_group on tabloom.access_events (group_id, at);
    create or replace function tabloom.trail_access(m jsonb) returns jsonb language sql stable set search_path = pg_catalog, pg_temp as $f$
      select case when m is null then null when (m ->> 'share_id') is not null then
          coalesce((select jsonb_build_object('access', s.access, 'group', s.group_id) from tabloom.shares s where s.id = (m ->> 'share_id')::bigint), jsonb_build_object('access', 'view'))
        when m ->> 'access' is not null then jsonb_build_object('access', m ->> 'access')
        when exists (select from tabloom.databases d where d.id = (m ->> 'database_id')::bigint and d.owner_id = (m ->> 'user_id')::bigint) then jsonb_build_object('access', 'owner')
        else jsonb_build_object('access', 'own') end $f$;
    create or replace function tabloom.trail_add(what text, person bigint, team bigint, db bigint, about jsonb) returns void language sql set search_path = pg_catalog, pg_temp as $f$
      insert into tabloom.access_events (what, user_id, group_id, database_id, person, team, place, about, by_email, why) values (what, person, team, db,
        (select u.email from tabloom.users u where u.id = person),
        coalesce((select g.name from tabloom.groups g where g.id = team), (select e.team from tabloom.access_events e where e.group_id = trail_add.team and e.team is not null order by e.id desc limit 1), about ->> 'name'),
        coalesce((select d.name from tabloom.databases d where d.id = db), (select e.place from tabloom.access_events e where e.database_id = db and e.place is not null order by e.id desc limit 1)),
        about, nullif(current_setting('tabloom.by', true), ''), nullif(current_setting('tabloom.why', true), '')) $f$;
    ${FUNCTION}
    ${WATCHED.map((t) => `create or replace trigger trail after insert or delete${COLUMNS[t] ? ` or update of ${COLUMNS[t]}` : ''} on tabloom.${t} for each row execute function tabloom.trail();`).join('\n')}
`
