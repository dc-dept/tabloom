/** 數字的算法。recipe 與 scope 的寫法在 shared/measure/recipe.ts；改名時由 follow.ts 跟著改。 */
export const MEASURES = `
  create table if not exists tabloom.measures (
    id bigint generated always as identity primary key,
    database_id bigint not null references tabloom.databases on delete cascade,
    name text not null,
    owner_id bigint references tabloom.users on delete set null,
    at timestamptz not null default now(),
    gone_at timestamptz
  );
  create unique index if not exists measures_name on tabloom.measures (database_id, lower(name)) where gone_at is null;
  -- 每一版都留著；現在用的是最大的那一版，改回舊的也是新的一版。
  create table if not exists tabloom.measure_versions (
    measure_id bigint not null references tabloom.measures on delete cascade,
    n int not null,
    recipe jsonb not null,
    unit text not null default '',
    note text not null default '',
    also text[] not null default '{}',
    user_id bigint references tabloom.users on delete set null,
    ai boolean not null default false,
    why text not null default '',
    at timestamptz not null default now(),
    primary key (measure_id, n)
  );
  -- 等負責人決定的修改，一個算法一次一件。base 是從第幾版改的，0 是新的算法。
  create table if not exists tabloom.measure_changes (
    id bigint generated always as identity primary key,
    measure_id bigint not null references tabloom.measures on delete cascade,
    base int not null,
    recipe jsonb not null,
    unit text not null default '',
    note text not null default '',
    also text[] not null default '{}',
    user_id bigint references tabloom.users on delete set null,
    ai boolean not null default false,
    why text not null default '',
    zone text not null,
    at timestamptz not null default now(),
    -- 沒有人反對就自動換新；AI 替負責人提的要他自己按，所以是 false。
    auto boolean not null,
    -- 通知送到了才開始算三個工作天，到 due 為止。
    told_at timestamptz,
    due timestamptz,
    held text,
    state text not null default 'waiting',
    said text not null default '',
    decided_by bigint references tabloom.users on delete set null,
    decided_at timestamptz
  );
  create unique index if not exists measure_changes_waiting on tabloom.measure_changes (measure_id) where state = 'waiting';
  create index if not exists measure_changes_due on tabloom.measure_changes (due) where state = 'waiting' and held is null;
  -- 只有本人看得到的說法。
  create table if not exists tabloom.measure_words (
    user_id bigint not null references tabloom.users on delete cascade,
    measure_id bigint not null references tabloom.measures on delete cascade,
    database_id bigint not null references tabloom.databases on delete cascade,
    word text not null,
    filters jsonb not null default '[]',
    sure boolean not null default true,
    at timestamptz not null default now(),
    primary key (database_id, user_id, word)
  );
  -- 有人說不對的，以及負責人確認過、改算法時拿來重測的題目。payload 是應該是多少與說明，加密。
  create table if not exists tabloom.measure_checks (
    id bigint generated always as identity primary key,
    measure_id bigint not null references tabloom.measures on delete cascade,
    scope jsonb not null,
    payload bytea not null,
    state text not null default 'open',
    user_id bigint references tabloom.users on delete set null,
    ai boolean not null default false,
    at timestamptz not null default now()
  );
  create index if not exists measure_checks_measure on tabloom.measure_checks (measure_id);
`
