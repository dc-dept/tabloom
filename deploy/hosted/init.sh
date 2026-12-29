#!/bin/bash
# 第一次啟動時執行。設定與資料各用一個一般帳號；密碼相同，因為都由 tabloom 使用。
set -euo pipefail
PGPASSWORD= psql -X -q -v ON_ERROR_STOP=1 -v password="$PGPASSWORD" -d postgres <<'SQL'
create role tabloom login password :'password';
create role tabloom_admin login createrole password :'password';
create database tabloom owner tabloom;
create database data owner tabloom_admin;
revoke connect on database tabloom, postgres, template1 from public;
-- 超級使用者只能在容器裡使用，不能從網路登入。
alter role postgres password null;
SQL
PGPASSWORD= psql -X -q -v ON_ERROR_STOP=1 -d tabloom <<'SQL'
-- tabloom 的帳號不是超級使用者，只能經由這兩個函式備份與還原整個資料庫。執行的程式固定，不接受任何參數。
create schema backup;
create unlogged table backup.outgoing (n bigint generated always as identity, data text);
create unlogged table backup.incoming (n bigint generated always as identity, data text);
create function backup.make() returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  truncate backup.outgoing;
  copy backup.outgoing (data) from program 'tabloom-backup make';
end $$;
create function backup.restore() returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  copy (select data from backup.incoming order by n) to program 'tabloom-backup restore';
end $$;
revoke all on all functions in schema backup from public;
grant usage on schema backup to tabloom;
grant execute on all functions in schema backup to tabloom;
grant select on backup.outgoing to tabloom;
grant insert on backup.incoming to tabloom;
SQL
