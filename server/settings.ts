import type { Db } from './db.ts'

/** 建立 tabloom 自己的設定表，都放在設定資料庫的 tabloom schema。 */
export async function ensureSettings(db: Db) {
  await db.query(`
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
    alter table tabloom.fields drop constraint if exists fields_kind_check, add constraint fields_kind_check check (kind in ('longtext', 'select', 'multi', 'person', 'formula', 'lookup', 'rollup', 'links', 'cell', 'image'));
    -- 帶出來與統計的欄位依建立的先後排列。
    alter table tabloom.fields add column if not exists id bigint generated always as identity;
    -- 公司帳號的身分。登入服務保證 subject 不會改變，email 則可能換人使用。
    alter table tabloom.users add column if not exists oidc_issuer text, add column if not exists oidc_subject text;
    create unique index if not exists users_oidc on tabloom.users (oidc_issuer, oidc_subject);
    alter table tabloom.members add column if not exists access text;
    alter table tabloom.members drop constraint if exists members_access_check, add constraint members_access_check check (access in ('view', 'edit', 'create'));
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
    -- 能建立新表的同事可以調整哪些表格。表格由管理者的帳號擁有；記下編號，刪除後再建立同名的表格不會沿用。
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
    -- 看過、確定沒有錯的可疑資料。key 是依內容算出來的代號，看不出內容；內容改了就會重新檢查。
    create table if not exists tabloom.settled (
      database_id bigint not null references tabloom.databases on delete cascade,
      table_oid bigint not null,
      key text not null,
      user_id bigint references tabloom.users on delete set null,
      at timestamptz not null default now(),
      primary key (database_id, table_oid, key)
    );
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
    delete from tabloom.sessions where expires_at < now();
    delete from tabloom.invites where expires_at < now();
  `)
}
