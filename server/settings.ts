import { SAVED_KINDS } from '../shared/table/kinds.ts'
import { createHash } from 'node:crypto'
import type { Db } from './db.ts'
import { PEOPLE } from './account/people.ts'
import { ORIGINALS } from './row/originals.ts'
import { MEASURES } from './measure/sql.ts'
import { RESTORED } from './platform/restored.ts'
import { GRADES } from './access/grades.ts'
import { TRAIL } from './access/trail.ts'
import { HANDOUTS } from './ai/handouts.ts'
import { SPOT_CHECKS } from './ai/spotChecks.ts'
import { INTEGRATIONS } from './ai/integrations.ts'
import { SKILLS } from './ai/skills.ts'

/** 目前所有規定的樣子。還沒有 applied 的舊版會把規定改回去，樣子就會和最後一次執行完不同。 */
const SHAPE = `(select md5(coalesce(string_agg(t.relname || c.conname || pg_get_constraintdef(c.oid), ',' order by t.relname, c.conname), ''))
  from pg_constraint c join pg_class t on t.oid = c.conrelid where c.connamespace = 'tabloom'::regnamespace and t.relname <> 'applied')`

/**
 * 每一版的設定只執行一次，用內容的雜湊值記住是哪一版。
 * 換回上一版時，那一版以前執行過，所以跳過，不會把新版放寬的規定改回去而無法啟動。
 * 因此設定只能增加或放寬：舊版還在用的表、欄位不能刪除、改名或加上更嚴的規定。
 * 中間換回過沒有這個紀錄的舊版時，規定已經被它改掉，所以再執行一次。
 */
export async function applyOnce(db: Db, sql: string) {
  const version = createHash('sha256').update(sql).digest('hex')
  const { rows: [made] } = await db.query<{ made: boolean }>(`select to_regclass('tabloom.applied') is not null as made`)
  if (made!.made && (await db.query(`select from tabloom.applied where version = $1 and (select shape from tabloom.applied order by at desc limit 1) = ${SHAPE}`, [version])).rowCount) return
  // 一次送出的好幾句是同一個交易；新舊兩個版本同時啟動時輪流執行。
  await db.query(`
    select pg_advisory_xact_lock(hashtext('tabloom.settings'));
    ${sql};
    create table if not exists tabloom.applied (version text primary key, shape text not null, at timestamptz not null);
    insert into tabloom.applied values ('${version}', ${SHAPE}, clock_timestamp()) on conflict (version) do update set shape = excluded.shape, at = excluded.at;
  `)
}

/** 建立 tabloom 自己的設定表，都放在設定資料庫的 tabloom schema。 */
export async function ensureSettings(db: Db) {
  await applyOnce(db, `
    create schema if not exists tabloom;
    create table if not exists tabloom.users (
      id bigint generated always as identity primary key,
      email text not null unique check (email = lower(email)),
      password_hash text not null,
      admin boolean not null default false,
      active boolean not null default true,
      created_at timestamptz not null default now()
    );
    -- token 只存雜湊，設定資料庫外洩時也無法直接拿來登入。
    create table if not exists tabloom.sessions (
      token_hash bytea primary key,
      user_id bigint not null references tabloom.users on delete cascade,
      expires_at timestamptz not null
    );
    create table if not exists tabloom.invites (
      email text primary key,
      token_hash bytea not null unique,
      admin boolean not null,
      expires_at timestamptz not null
    );
    create table if not exists tabloom.databases (
      id bigint generated always as identity primary key,
      name text not null,
      host text not null,
      port int not null,
      database text not null,
      schema_name text not null,
      ssl text not null check (ssl in ('verify', 'require', 'disable')),
      owner_id bigint not null references tabloom.users
    );
    -- 每位成員用自己的 PostgreSQL 帳號連線；username 是 null 表示還沒設定。
    create table if not exists tabloom.members (
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      username text,
      password_encrypted bytea,
      primary key (database_id, user_id)
    );
    create table if not exists tabloom.fields (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      field_name text not null,
      kind text not null check (kind in ('longtext', 'select', 'multi', 'person')),
      options jsonb not null default '[]',
      primary key (database_id, table_name, field_name)
    );
    create table if not exists tabloom.views (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      name text not null,
      config jsonb not null
    );
    alter table tabloom.fields drop constraint if exists fields_kind_check, add constraint fields_kind_check check (kind in (${SAVED_KINDS.map((k) => `'${k}'`).join(', ')}));
    -- 帶出來與統計的欄位依建立的先後排列。
    alter table tabloom.fields add column if not exists id bigint generated always as identity;
    -- 公司帳號的身分。登入服務保證 subject 不會改變，email 則可能換人使用。
    alter table tabloom.users add column if not exists oidc_issuer text, add column if not exists oidc_subject text;
    create unique index if not exists users_oidc on tabloom.users (oidc_issuer, oidc_subject);
    alter table tabloom.members add column if not exists access text;
    alter table tabloom.members drop constraint if exists members_access_check;
    -- 以前分成「可以改」與「可以改，也能建立新表」（create），現在能改的人都能建立。
    update tabloom.members set access = 'edit' where access = 'create';
    alter table tabloom.members add constraint members_access_check check (access in ('view', 'edit'));
    alter table tabloom.views add column if not exists kind text not null default 'grid';
    -- 「全部資料」的排版也存在這裡，kind 是 base，每張表一筆。
    create unique index if not exists views_base on tabloom.views (database_id, table_name) where kind = 'base';
    create index if not exists views_table on tabloom.views (database_id, table_name);
    -- 有值的只有那個人看得到；空白的大家都看得到。
    alter table tabloom.views add column if not exists owner bigint references tabloom.users on delete cascade;
    create table if not exists tabloom.trash (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      table_oid bigint not null,
      payload bytea not null,
      deleted_at timestamptz not null default now(),
      expires_at timestamptz not null
    );
    create index if not exists trash_table on tabloom.trash (database_id, user_id, table_oid);
    create table if not exists tabloom.history (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      table_oid bigint not null,
      row_id text not null,
      action text not null,
      payload bytea not null,
      at timestamptz not null default now()
    );
    create index if not exists history_row on tabloom.history (database_id, table_oid, row_id, id);
    create index if not exists history_at on tabloom.history (at);
    -- 訂閱的人常常來問「這張表之後有沒有人改過」。
    create index if not exists history_table_at on tabloom.history (database_id, table_oid, at);
    -- 給其他程式使用的 PostgreSQL 帳號；密碼不保存。
    create table if not exists tabloom.accounts (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      name text not null,
      username text not null,
      access text not null check (access in ('view', 'edit'))
    );
    create index if not exists accounts_database on tabloom.accounts (database_id);
    -- 給 AI 助理或其他系統的金鑰，只存雜湊。看得到哪些表格由 username 這個角色的權限決定。
    create table if not exists tabloom.keys (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      name text not null,
      token_hash bytea not null unique,
      username text not null,
      password_encrypted bytea not null,
      used_at timestamptz
    );
    create index if not exists keys_database on tabloom.keys (database_id);
    -- 每張表看得到哪幾筆、哪幾欄，格式和 limits.config 相同。
    alter table tabloom.keys add column if not exists limits jsonb not null default '{}';
    -- 個人金鑰：用本人的資料庫帳號連線，所以能做的不會超過本人；離開資料庫時跟著刪除。tables 是表格的編號，改名後不變。
    create table if not exists tabloom.member_keys (
      id bigint generated always as identity primary key,
      database_id bigint not null,
      user_id bigint not null,
      name text not null,
      token_hash bytea not null unique,
      tables bigint[] not null,
      can_write boolean not null default false,
      can_create boolean not null default false,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      used_at timestamptz,
      foreign key (database_id, user_id) references tabloom.members (database_id, user_id) on delete cascade
    );
    create index if not exists member_keys_member on tabloom.member_keys (database_id, user_id);
    -- 不管幾筆，寫入前都先請本人確認。以前開的金鑰照原本的做法。
    alter table tabloom.member_keys add column if not exists confirm_writes boolean not null default false;
    -- 用個人金鑰送來的修改。waiting 要由本人在畫面上確認才會寫入；payload 加密，寫入後改存怎麼復原。
    create table if not exists tabloom.key_changes (
      id bigint generated always as identity primary key,
      database_id bigint not null,
      user_id bigint not null,
      key_id bigint references tabloom.member_keys on delete set null,
      key_name text not null,
      table_oid bigint not null,
      action text not null check (action in ('insert', 'update', 'create')),
      rows int not null,
      state text not null check (state in ('waiting', 'done', 'undone', 'refused')),
      -- 本人確認過的不算進「一小時內自動寫入幾筆」；那是同一個人所有金鑰合計。
      confirmed boolean not null default false,
      payload bytea,
      at timestamptz not null default now(),
      foreign key (database_id, user_id) references tabloom.members (database_id, user_id) on delete cascade
    );
    create index if not exists key_changes_member on tabloom.key_changes (database_id, user_id, id);
    create index if not exists key_changes_key on tabloom.key_changes (key_id);
    -- 透過哪一把金鑰改的；自己動手改的是 null。
    alter table tabloom.history add column if not exists via text;
    -- 每位同事看得到哪些資料；實際的限制是使用者資料庫裡的資料列權限。
    create table if not exists tabloom.limits (
      database_id bigint not null,
      user_id bigint not null,
      table_name text not null,
      config jsonb not null,
      primary key (database_id, user_id, table_name),
      foreign key (database_id, user_id) references tabloom.members (database_id, user_id) on delete cascade
    );
    -- 移除的同事、金鑰不再開放的表格原本的限制；加回來時沿用。who 是使用者的編號，或 key: 加上金鑰的編號。
    create table if not exists tabloom.past_limits (
      database_id bigint not null references tabloom.databases on delete cascade,
      who text not null,
      table_oid bigint not null,
      table_name text not null,
      config jsonb not null,
      snapshot jsonb,
      primary key (database_id, who, table_oid)
    );
    -- 同事可以調整哪些表格，也就是他建立的；透過群組使用的人也記是哪一位。這裡有的，他一定能改、也沒有被限制。表格由管理者的帳號擁有；記下編號，刪除後再建立同名的表格不會沿用。
    create table if not exists tabloom.managers (
      database_id bigint not null,
      user_id bigint not null,
      table_name text not null,
      table_oid bigint not null,
      primary key (database_id, table_name),
      foreign key (database_id, user_id) references tabloom.members (database_id, user_id) on delete cascade
    );
    -- 每天每個功能用了幾次、停留幾秒；不記是誰。
    create table if not exists tabloom.usage (
      day date not null,
      who text not null check (who in ('new', 'keeper', 'reader')),
      event text not null,
      n bigint not null,
      seconds bigint not null,
      primary key (day, who, event)
    );
    -- user_id 是 null 表示沒有附上 email。
    create table if not exists tabloom.feedback (
      id bigint generated always as identity primary key,
      text text not null,
      screen text not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      done_at timestamptz
    );
    -- 送到 Teams 頻道的提醒。知道網址的人就能在頻道發言，所以加密保存。
    create table if not exists tabloom.teams (
      view_id bigint primary key references tabloom.views on delete cascade,
      url bytea not null,
      hour smallint not null check (hour between 0 and 23),
      zone text not null,
      sent_on date not null,
      at timestamptz not null,
      count int,
      error text
    );
    -- 管理者加過的 Teams 頻道。知道網址的人就能在頻道發言，所以加密保存。
    create table if not exists tabloom.channels (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      name text not null,
      url bytea not null
    );
    -- 每週或每月送出的報告；view_id 是 null 表示每週整理。sent_on 是最近一次輪到的日期。
    create table if not exists tabloom.deliveries (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      view_id bigint references tabloom.views on delete cascade,
      every text not null check (every in ('week', 'month')),
      day smallint not null check (day between 1 and 28),
      hour smallint not null check (hour between 0 and 23),
      span text,
      detail boolean not null,
      channel_id bigint references tabloom.channels,
      people bigint[] not null,
      zone text not null,
      sent_on date not null,
      at timestamptz,
      sent int,
      error text,
      unique nulls not distinct (database_id, view_id)
    );
    -- 每張表約定多久確認一次內容。負責的人離開後，由管理者負責。
    create table if not exists tabloom.checks (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      every int not null check (every > 0),
      user_id bigint references tabloom.users on delete set null,
      at timestamptz,
      by_id bigint references tabloom.users on delete set null,
      primary key (database_id, table_name)
    );
    -- 請每個人確認自己那一筆，每張表同時只有一次。
    create table if not exists tabloom.asks (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      field_name text not null,
      message text not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      unique (database_id, table_name)
    );
    -- ok 是 false 表示本人說要改，note 是他寫的內容。
    create table if not exists tabloom.answers (
      ask_id bigint not null references tabloom.asks on delete cascade,
      row_id text not null,
      user_id bigint references tabloom.users on delete set null,
      ok boolean not null,
      note text not null,
      at timestamptz not null default now(),
      primary key (ask_id, row_id)
    );
    -- 看的人發現哪一筆有錯，寫給維護的人；done_at 是處理好的時間。
    create table if not exists tabloom.reports (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      row_id text not null,
      user_id bigint references tabloom.users on delete set null,
      note text not null,
      at timestamptz not null default now(),
      done_at timestamptz
    );
    create index if not exists reports_table on tabloom.reports (database_id, table_name);
    -- payload 是他直接填好的內容，加密存著。how 是怎麼處理的，reply 是不改的原因。那一筆刪除、改編號時依 table_oid 跟著走，和留言一樣（comments.ts 的 followRows）。
    alter table tabloom.reports add column if not exists payload bytea, add column if not exists table_oid bigint, add column if not exists gone timestamptz,
      add column if not exists how text check (how in ('applied', 'done', 'kept')), add column if not exists reply text not null default '', add column if not exists seen boolean not null default false;
    -- 由他的 AI 替他送的。
    alter table tabloom.reports add column if not exists ai boolean not null default false;
    -- 透過 AI 查不到的：缺哪一類資料。不記是誰問的，連這裡也查不到；table_oid 是 null 表示沒有哪張表合適，只給管理者看。
    -- payload 加密；digest 是帶密鑰的雜湊，同樣的只留一件。處理過的留著，再有人問也不再列。day 只用來清掉太久的。
    create table if not exists tabloom.missing (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_oid bigint,
      digest bytea not null,
      payload bytea not null,
      day date not null default current_date,
      done boolean not null default false
    );
    -- 他自己在畫面上按的，不是 AI 替他說的；一樣不記是誰。
    alter table tabloom.missing add column if not exists person boolean not null default false;
    -- 維護的人看到時確實還沒有。之後找得到了就是補好了；一開始就有的，是他看不到，不能自己收掉。
    alter table tabloom.missing add column if not exists absent boolean not null default false;
    create unique index if not exists missing_once on tabloom.missing (database_id, coalesce(table_oid, 0), digest);
    -- 看過、確定沒有錯的可疑資料。key 是依內容算出來的代號，看不出內容；內容改了就會重新檢查。
    create table if not exists tabloom.settled (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_oid bigint not null,
      key text not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      primary key (database_id, table_oid, key)
    );
    -- 團隊任務：一起處理一張表可能有錯的。只記哪一筆、哪一欄與內容的代號；不記內容，也不記是誰處理的。
    create table if not exists tabloom.missions (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_oid bigint not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      items jsonb not null,
      total int not null default 0,
      unknown text[] not null default '{}',
      done_at timestamptz
    );
    create unique index if not exists missions_one on tabloom.missions (database_id) where done_at is null;
    -- 個人金鑰的 AI 對可疑的資料提出的建議，只給本人看，按了才會改。key 和 settled 的相同，內容改過就對不上，不會再出現。
    create table if not exists tabloom.advice (
      id bigint generated always as identity,
      database_id bigint not null,
      user_id bigint not null,
      table_oid bigint not null,
      key text not null,
      key_name text not null,
      payload bytea not null,
      at timestamptz not null default now(),
      primary key (database_id, user_id, table_oid, key),
      foreign key (database_id, user_id) references tabloom.members (database_id, user_id) on delete cascade
    );
    -- 每個人上次看過別人改了什麼，是到什麼時候。
    create table if not exists tabloom.seen (
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      at timestamptz not null,
      primary key (database_id, user_id)
    );
    -- 每個人自己釘選的資料；只存是哪一筆，不存內容。
    create table if not exists tabloom.pins (
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      table_oid bigint not null,
      row_id text not null,
      at timestamptz not null default now(),
      primary key (database_id, user_id, table_oid, row_id)
    );
    -- 每個人自己的習慣：按過「先不要」的建議、關係圖上移過的位置。
    create table if not exists tabloom.prefs (
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      key text not null,
      value jsonb not null,
      at timestamptz not null default now(),
      primary key (database_id, user_id, key)
    );
    -- 本人直接填好的新內容：[{field, value}]。維護的人按一下就照改。
    alter table tabloom.answers add column if not exists changes jsonb not null default '[]';
    -- 公司帳號帶來的部門或群組，每次登入整份換掉；太久沒登入就不再算數，因為人可能已經調走。
    alter table tabloom.users add column if not exists company_groups text[] not null default '{}', add column if not exists company_at timestamptz;
    -- 群組由系統管理員維護。claim 有值的跟著公司帳號，不能自己加人。
    create table if not exists tabloom.groups (
      id bigint generated always as identity primary key,
      name text not null unique,
      claim text unique
    );
    create table if not exists tabloom.group_members (
      group_id bigint not null references tabloom.groups on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      primary key (group_id, user_id)
    );
    -- 分享給整個群組：同一個群組共用一個 PostgreSQL 帳號，所以有人離開時不必動到資料庫。limits 的格式和 keys 相同。
    create table if not exists tabloom.shares (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      group_id bigint not null references tabloom.groups,
      username text not null,
      password_encrypted bytea not null,
      access text not null check (access in ('view', 'edit')),
      limits jsonb not null default '{}',
      unique (database_id, group_id)
    );
    -- share_id 有值的是透過群組進來的，username 與 access 都空白，照 shares 的；until 是個別邀請的期限。
    alter table tabloom.members add column if not exists share_id bigint references tabloom.shares, add column if not exists until timestamptz;
    alter table tabloom.members drop constraint if exists members_share_check, add constraint members_share_check check (share_id is null or (username is null and password_encrypted is null and access is null and until is null));
    create index if not exists members_share on tabloom.members (share_id);
    -- 移除過的同事：之後就算在群組裡，也要管理者再同意一次。以前移除時有留下限制的也算。
    do $$ begin
      if to_regclass('tabloom.blocked') is null then
        create table tabloom.blocked (
          database_id bigint not null references tabloom.databases on delete cascade,
          user_id bigint not null references tabloom.users on delete cascade,
          primary key (database_id, user_id)
        );
        insert into tabloom.blocked select distinct p.database_id, u.id from tabloom.past_limits p join tabloom.users u on u.id::text = p.who
         where not exists (select from tabloom.members m where m.database_id = p.database_id and m.user_id = u.id);
      end if;
    end $$;
    -- 沒有權限的人自己申請，由管理者決定。
    create table if not exists tabloom.requests (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      access text not null check (access in ('view', 'edit')),
      note text not null,
      state text not null default 'waiting' check (state in ('waiting', 'approved', 'refused')),
      reply text not null default '',
      at timestamptz not null default now(),
      done_at timestamptz,
      by_id bigint references tabloom.users on delete set null
    );
    create unique index if not exists requests_waiting on tabloom.requests (database_id, user_id) where state = 'waiting';
    -- 每個資料庫的負責人資料與狀態；負責人就是 owner_id。state 不是 active 時，tabloom 的連線都是唯讀。
    alter table tabloom.databases
      add column if not exists purpose text not null default '',
      -- 哪個部門的。
      add column if not exists dept text not null default '',
      add column if not exists secrecy text check (secrecy in ('public', 'internal', 'secret', 'top')),
      add column if not exists keep text check (keep in ('none', 'until', 'forever')),
      add column if not exists keep_until date,
      add column if not exists deputy_id bigint references tabloom.users on delete set null,
      add column if not exists state text not null default 'active' check (state in ('active', 'readonly', 'archived')),
      add column if not exists state_at timestamptz not null default now(),
      -- 負責人最近一次確認還要留著；這個功能出現以前的資料庫從更新那天開始算。
      add column if not exists kept_at timestamptz not null default now(),
      add column if not exists used_at timestamptz,
      add column if not exists changed_at timestamptz,
      -- 最近一次發現有人不經過 tabloom 寫入。
      add column if not exists outside_at timestamptz,
      add column if not exists down_at timestamptz,
      add column if not exists down_why text,
      -- 封存時的交易編號與有哪些表（databases.ts 的 Seal）。
      add column if not exists sealed jsonb;
    alter table tabloom.databases drop constraint if exists databases_keep_until, add constraint databases_keep_until check (coalesce(keep = 'until', false) = (keep_until is not null));
    -- 只記哪一天用過，用來算最近有幾個人在用。
    alter table tabloom.members add column if not exists used_on date;
    -- 每週（星期一開始）有幾個人回來用；只有人數。
    create table if not exists tabloom.weekly (week date primary key, people int not null);
    create table if not exists tabloom.policy (id boolean primary key default true check (id), days jsonb not null);
    -- 資料庫刪除後紀錄還要在，所以不連到 tabloom.databases。
    create table if not exists tabloom.events (
      id bigint generated always as identity primary key,
      database_id bigint,
      name text not null,
      action text not null,
      who text,
      note text not null default '',
      at timestamptz not null default now()
    );
    create index if not exists events_database on tabloom.events (database_id, id);
    -- 依業務或部門申請新的資料庫。核准後才有 database_id；資料庫移除之後紀錄還在。
    create table if not exists tabloom.orders (
      id bigint generated always as identity primary key,
      user_id bigint not null references tabloom.users on delete cascade,
      dept text not null default '',
      name text not null,
      purpose text not null,
      secrecy text,
      state text not null default 'waiting' check (state in ('waiting', 'approved', 'refused')),
      reply text not null default '',
      by_id bigint references tabloom.users on delete set null,
      database_id bigint references tabloom.databases on delete set null,
      at timestamptz not null default now(),
      done_at timestamptz
    );
    create index if not exists orders_user on tabloom.orders (user_id, state);
    -- 停用期間還要用的人說的話。
    create table if not exists tabloom.objections (
      database_id bigint not null,
      user_id bigint not null,
      note text not null,
      at timestamptz not null default now(),
      primary key (database_id, user_id),
      -- 移除成員時，他說的話也一起消失，才不會一直擋著。
      foreign key (database_id, user_id) references tabloom.members on delete cascade
    );
    -- 每小時檢查一次，每天留一筆。writes 是 PostgreSQL 自己數的修改筆數。
    create table if not exists tabloom.sizes (
      database_id bigint not null references tabloom.databases on delete cascade,
      day date not null,
      at timestamptz not null,
      facts jsonb not null,
      primary key (database_id, day)
    );
    -- 每小時各類操作的次數與快慢；kind 是 up 的那一筆數的是執行了幾分鐘。
    create table if not exists tabloom.health (
      hour timestamptz not null,
      kind text not null,
      n int not null,
      failed int not null,
      buckets int[] not null,
      primary key (hour, kind)
    );
    -- 誰下載了幾筆。
    create table if not exists tabloom.exports (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint references tabloom.users on delete set null,
      table_name text not null,
      rows int not null,
      at timestamptz not null default now()
    );
    create index if not exists exports_database on tabloom.exports (database_id, at);
    -- 哪些修改要負責人同意才會生效；擋下的是使用者的資料庫裡的觸發程序（gates.ts），這裡是設定。
    create table if not exists tabloom.gates (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      config jsonb not null,
      primary key (database_id, table_name)
    );
    -- 等同意的修改。payload 加密，存要改成什麼與送出當時的內容；新增的還沒有 row_id。
    create table if not exists tabloom.proposals (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      row_id text,
      action text not null,
      payload bytea not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      state text not null default 'waiting',
      reason text,
      decided_by bigint references tabloom.users on delete set null,
      decided_at timestamptz
    );
    create index if not exists proposals_waiting on tabloom.proposals (database_id, state);
    -- 上傳的圖檔。表格裡只存代號（tabloom:image/ 加上 hash），同一張只留一份。
    create table if not exists tabloom.images (
      database_id bigint not null references tabloom.databases on delete cascade,
      hash text not null,
      data bytea storage external not null,
      thumb bytea storage external,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      primary key (database_id, hash)
    );
    -- 附件。和圖檔一樣，表格裡只存代號與檔名（tabloom:file/ 加上 hash 與檔名）。
    create table if not exists tabloom.files (
      database_id bigint not null references tabloom.databases on delete cascade,
      hash text not null,
      data bytea storage external not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      primary key (database_id, hash)
    );
    -- 誰上傳過哪一張圖或哪個檔案。內容一樣的只留一份，但傳過的每個人都算，見 seen.ts。
    create table if not exists tabloom.uploads (
      database_id bigint not null references tabloom.databases on delete cascade,
      hash text not null,
      user_id bigint not null references tabloom.users on delete cascade,
      primary key (database_id, hash, user_id)
    );
    -- 自動化：table_name 的某一筆變成符合條件時通知或在別張表新增，用 user_id 這個人的權限做。last 是上次做了什麼。
    create table if not exists tabloom.automations (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      name text not null,
      config jsonb not null,
      user_id bigint references tabloom.users on delete set null,
      active boolean not null default true,
      last jsonb,
      error text
    );
    create index if not exists automations_table on tabloom.automations (database_id, table_name);
    -- 哪一筆讓它新增了哪一筆；新增的那筆還沒有人處理時，不會再新增一次。只存編號。
    create table if not exists tabloom.automation_runs (
      automation_id bigint not null references tabloom.automations on delete cascade,
      row_id text not null,
      made_oid bigint not null,
      made_id text not null,
      at timestamptz not null default now(),
      primary key (automation_id, row_id)
    );
    -- 給每個人的通知；只存是哪一筆，內容用收到的人的權限現讀。
    create table if not exists tabloom.notices (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      automation_id bigint references tabloom.automations on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      table_name text not null,
      row_id text not null,
      by_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now()
    );
    create unique index if not exists notices_row on tabloom.notices (user_id, automation_id, row_id);
    -- 自動化要通知的網址與簽章用的密鑰，都加密。host 只用來顯示。
    create table if not exists tabloom.hooks (
      automation_id bigint primary key references tabloom.automations on delete cascade,
      url bytea not null,
      host text not null,
      secret bytea not null
    );
    -- 要送給其他系統的內容；加密，送到之後就清掉。
    create table if not exists tabloom.hook_sends (
      id uuid primary key,
      seq bigint generated always as identity,
      automation_id bigint not null references tabloom.automations on delete cascade,
      row_id text not null,
      body bytea,
      state text not null default 'waiting' check (state in ('waiting', 'sent', 'failed')),
      tries int not null default 0,
      next_at timestamptz not null default now(),
      at timestamptz not null default now(),
      error text
    );
    create index if not exists hook_sends_automation on tabloom.hook_sends (automation_id, state, next_at);
    -- 一筆資料上的留言，內容加密。shown 是寫的人當時看得到的欄位（代號），free 是當時沒有任何限制的人；gone 是那一筆刪除的時間，編號換成別筆用的是 -infinity。
    create table if not exists tabloom.comments (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_oid bigint not null,
      row_id text not null,
      user_id bigint references tabloom.users on delete set null,
      shown text[] not null default '{}',
      free bigint[] not null default '{}',
      body bytea not null,
      at timestamptz not null default now(),
      gone timestamptz
    );
    -- 送出以後又改過的時間；沒改過是空的。
    alter table tabloom.comments add column if not exists edited_at timestamptz;
    create index if not exists comments_row on tabloom.comments (database_id, table_oid, row_id);
    -- 提到的同事，以及寫的人確認過可以給他看的。cleared 是他看不到、但留言沒有寫到的欄位。
    create table if not exists tabloom.comment_readers (
      comment_id bigint not null references tabloom.comments on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      mentioned boolean not null,
      cleared text[] not null default '{}',
      seen_at timestamptz,
      primary key (comment_id, user_id)
    );
    create index if not exists comment_readers_unseen on tabloom.comment_readers (user_id) where mentioned and seen_at is null;
    -- 每個人的顯示方式，以及全公司一致的名稱、主色與標誌（只有一列）。
    alter table tabloom.users add column if not exists display jsonb not null default '{}';
    create table if not exists tabloom.brand (
      only_one boolean primary key default true check (only_one),
      name text not null,
      color text,
      logo text
    );
    -- 左側清單的分組，大家看到的一樣。name 空白是有人特地拿出來的，「範本-」開頭的表才不會又自動收回去。
    create table if not exists tabloom.table_groups (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      name text,
      primary key (database_id, table_name)
    );
    -- 給其他系統的金鑰：只能送意見進來，看不到任何資料。
    create table if not exists tabloom.feedback_keys (
      id bigint generated always as identity primary key,
      name text not null,
      hash bytea not null unique,
      created_at timestamptz not null default now(),
      used_at timestamptz
    );
    -- 從其他系統送來的沒有畫面；source 是那個系統的名稱，金鑰刪掉後仍然看得出從哪裡來。done_at 是處理完的時間。
    alter table tabloom.feedback alter column screen drop not null,
      add column if not exists state text not null default 'new' check (state in ('new', 'planned', 'done', 'declined')),
      add column if not exists reply text, add column if not exists replied_at timestamptz, add column if not exists seen_at timestamptz,
      add column if not exists key_id bigint references tabloom.feedback_keys on delete set null, add column if not exists source text, add column if not exists reporter text;
    -- kind 是哪一類，許願的由提的人選，其他的管理員分；fixed_in 是哪一版改好的；solved 是提的人說解決了沒。
    alter table tabloom.feedback add column if not exists kind text check (kind in ('wish', 'change', 'polish')), add column if not exists fixed_in text, add column if not exists solved boolean;
    -- 同一件事的意見合成的待辦，由管理員的 AI 整理；state 是管理員的決定，place 是建議的順序。
    create table if not exists tabloom.feedback_todos (
      id bigint generated always as identity primary key,
      title text not null,
      kind text not null check (kind in ('wish', 'change', 'polish')),
      why text not null,
      reply text not null,
      advice text not null default 'do' check (advice in ('do', 'skip')),
      place int not null,
      state text not null default 'new' check (state in ('new', 'planned', 'done', 'declined')),
      fixed_in text,
      made_at timestamptz not null default now(),
      decided_at timestamptz
    );
    -- apart_from 是管理員說過不是同一件事的待辦。
    alter table tabloom.feedback add column if not exists todo_id bigint references tabloom.feedback_todos on delete set null, add column if not exists apart_from bigint[] not null default '{}';
    create index if not exists feedback_todo on tabloom.feedback (todo_id);
    -- open 是提的人同意把整理過的標題給大家看；shown 是管理員先給看（true）或收回（false），沒說時決定過才給看。
    alter table tabloom.feedback add column if not exists open boolean not null default false;
    alter table tabloom.feedback_todos add column if not exists shown boolean;
    create table if not exists tabloom.feedback_wants (
      todo_id bigint not null references tabloom.feedback_todos on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      primary key (todo_id, user_id)
    );
    -- 誰的 AI 可以整理意見，只有一位；user_id 是 null 表示關著。
    create table if not exists tabloom.feedback_sorter (
      one boolean primary key default true check (one),
      user_id bigint references tabloom.users on delete set null,
      until timestamptz not null,
      sorted_at timestamptz
    );
    create table if not exists tabloom.feedback_shots (
      feedback_id bigint not null references tabloom.feedback on delete cascade,
      n smallint not null,
      data bytea not null,
      primary key (feedback_id, n)
    );
    -- 每個人的小苗：換過的造型、花掉的陽光、現在戴著什麼。off 是收起來，也不再記錄。
    create table if not exists tabloom.sprouts (
      user_id bigint primary key references tabloom.users on delete cascade,
      off boolean not null default false,
      owned text[] not null default '{}',
      spent int not null default 0,
      worn jsonb not null default '{}'
    );
    -- 小房間裡每一件擺在哪裡：代號對到 [x, y]。
    alter table tabloom.sprouts add column if not exists room jsonb not null default '{}';
    -- 哪一天因為什麼得到幾次陽光，只給本人看。keys 是打散過的代號，同一筆才不會重複算，隔兩天就清掉。
    create table if not exists tabloom.sunshine (
      user_id bigint not null references tabloom.users on delete cascade,
      day date not null,
      kind text not null,
      n smallint not null,
      keys text[] not null,
      primary key (user_id, day, kind)
    );
    -- 陽光的帳目：花掉的（負的）、同事送的謝謝，以及只算一次、sunshine 沒有日期的收入。餘額仍以 sprouts.spent 與 sunshine 為準，這裡用來看哪一天因為什麼。
    create table if not exists tabloom.sunshine_ledger (
      id bigint generated always as identity primary key,
      user_id bigint not null references tabloom.users on delete cascade,
      day date not null,
      kind text not null,
      n int not null,
      -- 謝謝誰、誰謝的；what 是造型的代號或原因的代號。
      other_id bigint references tabloom.users on delete set null,
      what text
    );
    create index if not exists sunshine_ledger_user on tabloom.sunshine_ledger (user_id, day);
    create unique index if not exists sunshine_ledger_once on tabloom.sunshine_ledger (user_id, what) where kind in ('idea', 'team');
    -- 每個人自己訂閱的表或某一筆（row_id 是 null 就是整張表）。只存訂了什麼，改了什麼用本人的權限從 history 現讀，見 watches.ts。
    -- seen_at、mailed_at 之後的才算新的；sent_at 是上次寄信的時間；gone 和 comments 一樣，是那一筆刪除的時間。
    create table if not exists tabloom.watches (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      table_oid bigint not null,
      row_id text,
      mail text not null default 'no' check (mail in ('no', 'soon', 'day')),
      zone text not null,
      seen_at timestamptz not null default now(),
      mailed_at timestamptz not null default now(),
      sent_at timestamptz,
      gone timestamptz
    );
    -- 負責人不用訂閱也會通知：別人第一次改他的表時自動加上（auto），換人負責就拿掉；見 care.ts 的 tellKeeper。
    alter table tabloom.watches add column if not exists auto boolean not null default false;
    create unique index if not exists watches_auto on tabloom.watches (database_id, user_id, table_oid) where auto;
    create index if not exists watches_user on tabloom.watches (user_id, database_id);
    create index if not exists watches_row on tabloom.watches (database_id, table_oid, row_id);
    -- AI 看一欄文字、照 instruction 產生的幾欄。outputs 是 [{key, name}]，key 不會變。
    create table if not exists tabloom.projections (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      field_name text not null,
      instruction text not null,
      outputs jsonb not null
    );
    create index if not exists projections_table on tabloom.projections (database_id, table_name);
    -- 每一筆是看著哪一份原文、填了什麼；只存加了密鑰的雜湊值。現在的內容對不上，就是有人改過。before 是上一次的狀態，復原時用。
    create table if not exists tabloom.projected (
      projection_id bigint not null references tabloom.projections on delete cascade,
      row_id text not null,
      source text,
      cells jsonb not null,
      before jsonb,
      primary key (projection_id, row_id)
    );
    -- AI 送回來、等著確認的，加密。source 是它看的那一份原文；確認後留著，復原時才回得來，30 天後刪除。
    create table if not exists tabloom.project_answers (
      projection_id bigint not null references tabloom.projections on delete cascade,
      row_id text not null,
      source text not null,
      payload bytea not null,
      at timestamptz not null default now(),
      primary key (projection_id, row_id)
    );
    -- 貼在表上的告示，過了 ends 就不再出現。instead 是請大家改看的另一張表。
    create table if not exists tabloom.signs (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      text text not null,
      until date not null,
      ends timestamptz not null,
      instead text,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      primary key (database_id, table_name)
    );
    -- 訂閱認的是表格的編號，貼告示時一起記下，才對得到。
    alter table tabloom.signs add column if not exists table_oid bigint;
    delete from tabloom.signs where ends < now();
    -- 改或刪欄位之前，先告訴用到的同事。people 是還沒看過的人，sent 是當時告訴了幾位；done 是已經改了。
    create table if not exists tabloom.plans (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      field_name text not null,
      action text not null check (action in ('delete', 'rename', 'kind')),
      to_name text,
      on_day date,
      note text not null default '',
      user_id bigint references tabloom.users on delete set null,
      people bigint[] not null,
      sent int not null,
      done boolean not null default false,
      at timestamptz not null default now()
    );
    create unique index if not exists plans_field on tabloom.plans (database_id, table_name, field_name) where not done;
    -- 每張表最近什麼時候有人用，見 idle.ts。asked_at 是問負責人的時間（封存以後問的是要不要刪除），due_at 是哪一天會自動封存；看不出有沒有人用時 due_at 是空的，原因在 unsure。
    -- archived_by 是空的表示自動封存；writes 是 PostgreSQL 自己數的修改筆數，變多就是有人改過。
    create table if not exists tabloom.table_use (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      table_oid bigint not null,
      used_at timestamptz not null default now(),
      writes float8 not null default 0,
      keep boolean not null default false,
      kept_at timestamptz,
      asked_at timestamptz,
      due_at timestamptz,
      unsure text[] not null default '{}',
      archived_at timestamptz,
      archived_by bigint references tabloom.users on delete set null,
      primary key (database_id, table_name)
    );
    -- 還是草稿的表；沒有在這裡的就是正式，所以以前的表都算正式。看得到的是資料庫的負責人、建立與負責這張表的人，以及 guests
    -- （使用者的編號，或 group: 加上分享的編號）。keys 是改回草稿時先停掉的金鑰，變成正式時接回來。
    create table if not exists tabloom.drafts (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      guests text[] not null default '{}',
      keys bigint[] not null default '{}',
      primary key (database_id, table_name)
    );
    -- 從什麼時候開始算放了多久：說「還在準備」或換人負責就重新算。mailed 是寄到第幾次提醒了。
    alter table tabloom.drafts add column if not exists since timestamptz, add column if not exists mailed smallint not null default 0;
    -- 部門調整的過渡期：跟著公司帳號的群組，先照調整前的名單算到 until；was 是那時登入系統給的名稱。
    alter table tabloom.group_members add column if not exists until timestamptz, add column if not exists was text;
    -- 部門調整之後，原本的人暫時留著的那一個群組。
    alter table tabloom.groups add column if not exists leftover_at timestamptz;
    create or replace view tabloom.group_people as
      select m.group_id, m.user_id from tabloom.group_members m join tabloom.groups g on g.id = m.group_id where case when m.until is null then g.claim is null else m.until > now() end
      union select g.id, u.id from tabloom.groups g join tabloom.users u on g.claim = any(u.company_groups) and u.company_at > now() - interval '14 days'
      -- 「全公司」（shared/account/groups.ts 的 EVERYONE）：用公司帳號登入過、還在用的人，不看部門，也不看多久沒登入。
      union select g.id, u.id from tabloom.groups g join tabloom.users u on g.claim = '*' and u.oidc_subject is not null and u.active;
    -- 登入時帶來的部門變動太大、先不套用的那一份，等系統管理員確認（org.ts）。
    alter table tabloom.users add column if not exists company_held text[], add column if not exists held_at timestamptz;
    -- 系統管理員確認過的變動：這段時間同樣的變動直接套用。
    create table if not exists tabloom.claim_ok (claim text not null, change text not null check (change in ('lose', 'gain')), until timestamptz not null, primary key (claim, change));
    -- 個別開的權限：kept_at 是最近一次有人確認，asked_at 有值的在等負責人確認，過了期限就停（databases.ts 的 GRACE）。
    alter table tabloom.members add column if not exists kept_at timestamptz not null default now(), add column if not exists asked_at timestamptz, add column if not exists asked_why text, add column if not exists asked_mail timestamptz;
    -- 程式用的金鑰（programs.ts）：RD 自己開，用本人當下的權限，再減去沒有勾選的表格與欄位。本人停用或離開之後留著、停下來，管理者可以接手。
    create table if not exists tabloom.programs (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      name text not null,
      token_hash bytea not null unique,
      can_create boolean not null default false,
      can_delete boolean not null default false,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      used_at timestamptz,
      paused_at timestamptz
    );
    create index if not exists programs_database on tabloom.programs (database_id, user_id);
    -- match 是用哪幾欄認出同一筆；fields 是「程式寫的名稱」對到「現在的名稱」，欄位改名之後程式不用改；was 是這張表以前的名稱。
    create table if not exists tabloom.program_tables (
      program_id bigint not null references tabloom.programs on delete cascade,
      database_id bigint not null,
      table_name text not null,
      match text[] not null default '{}',
      fields jsonb not null default '{}',
      was text[] not null default '{}',
      primary key (program_id, table_name)
    );
    create index if not exists program_tables_name on tabloom.program_tables (database_id, table_name);
    -- 程式建的表是誰、用哪一把金鑰、什麼時候建的；金鑰刪掉之後仍然留著。table_name 是空的時候還在建。
    create table if not exists tabloom.made_tables (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      table_name text not null default '',
      user_id bigint not null references tabloom.users on delete cascade,
      program_id bigint references tabloom.programs on delete set null,
      program text not null,
      at timestamptz not null default now(),
      -- 看過了，和很像的那張不是同一件事。
      apart_at timestamptz
    );
    create index if not exists made_tables_name on tabloom.made_tables (database_id, table_name);
    -- 部門調整後給了新的群組，或留給調整前的人：請負責人看過，不會自己停。
    alter table tabloom.shares add column if not exists asked_at timestamptz, add column if not exists asked_mail timestamptz;
    -- 管理者確定頻道裡都是該看的人：那一份照管理者看得到的送，不只送全公司看得到的。
    alter table tabloom.teams add column if not exists whole boolean not null default false;
    alter table tabloom.deliveries add column if not exists whole boolean not null default false;
  `)
  // 每次啟動都要做：清掉過期的，以及補上換回舊版期間由舊版寫下的。
  await db.query(`
    delete from tabloom.sessions where expires_at < now();
    delete from tabloom.invites where expires_at < now();
    update tabloom.feedback set state = 'done' where done_at is not null and state = 'new';
    insert into tabloom.uploads select database_id, hash, user_id from tabloom.images where user_id is not null on conflict do nothing;
  `)
  await applyOnce(db, INTEGRATIONS)
  await applyOnce(db, TRAIL)
  await applyOnce(db, GRADES)
  await applyOnce(db, PEOPLE)
  await applyOnce(db, ORIGINALS)
  await applyOnce(db, MEASURES)
  await applyOnce(db, HANDOUTS)
  await applyOnce(db, SPOT_CHECKS)
  await applyOnce(db, SKILLS)
  await applyOnce(db, RESTORED)
}
