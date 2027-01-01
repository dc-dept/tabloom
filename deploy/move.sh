#!/bin/bash
# 把 host 是 db 的資料庫 data 與 tabloom 建立的帳號複製到另一台 PostgreSQL；由 tabloom move 與 hosted/move.sh 使用。
# 呼叫前要準備好：sql 與 in_db 在原本的資料庫執行，remote 在新的資料庫執行 psql，work 是暫存的資料夾。
# 做完後 $work/settings.sql 是要在 tabloom 的設定資料庫執行的內容，參數是 host、port、name、ssl。
copy_data() {
  local here="database_id in (select id from tabloom.databases where host = 'db' and database = 'data')"
  # 帳號連同密碼的驗證碼一起搬，同事與其他程式不必更換密碼。
  sql -d tabloom > "$work/roles.sql" <<SQL
select format('create role %I login password %L;', rolname, rolpassword) from pg_authid
 where rolname in (select username from tabloom.members where access is not null and $here union select username from tabloom.accounts where $here union select username from tabloom.keys where $here union select username from tabloom.shares where $here);
select format('alter role %I set search_path to %s;', r.rolname, substr(c, 13)) from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
 where c like 'search\_path=%' and r.rolname in (select username from tabloom.accounts where $here);
SQL
  in_db pg_dump --no-owner data > "$work/data.sql"
  # 較舊的 PostgreSQL 不認得這項設定；只處理檔頭，不會動到資料。
  sed -i '1,40{/^SET transaction_timeout/d}' "$work/data.sql"
  # 全部成功才會留下來。
  cat "$work/roles.sql" "$work/data.sql" | remote --single-transaction -o /dev/null

  # 修改紀錄用 PostgreSQL 內部的編號認表格與欄位。表格的編號換成新的；刪過欄位的表格，欄位編號也會變，舊紀錄對不起來，改成 0 不再顯示。
  local tables="select format('%I.%I', relnamespace::regnamespace, relname), oid,
      not exists (select from pg_attribute where attrelid = c.oid and attnum > 0 and attisdropped) from pg_class c
    where relkind in ('r', 'p') and relnamespace::regnamespace::text !~ '^(pg_|information_schema)' order by 1"
  { echo "begin; create temp table was (name text, oid bigint, kept boolean); create temp table now (name text, oid bigint, kept boolean);"
    echo 'copy was from stdin csv;'; sql -d data --csv -c "$tables"; echo '\.'
    echo 'copy now from stdin csv;'; remote --csv -c "$tables"; echo '\.'
    cat <<SQL
update tabloom.history h set table_oid = coalesce((select n.oid from was w join now n using (name) where w.oid = h.table_oid and w.kept), 0) where $here;
delete from tabloom.settled s where $here and not exists (select from was w join now n using (name) where w.oid = s.table_oid);
update tabloom.settled s set table_oid = (select n.oid from was w join now n using (name) where w.oid = s.table_oid) where $here;
delete from tabloom.advice a where $here and not exists (select from was w join now n using (name) where w.oid = a.table_oid);
update tabloom.advice a set table_oid = (select n.oid from was w join now n using (name) where w.oid = a.table_oid) where $here;
delete from tabloom.missions m where $here and not exists (select from was w join now n using (name) where w.oid = m.table_oid and w.kept);
update tabloom.missions m set table_oid = (select n.oid from was w join now n using (name) where w.oid = m.table_oid) where $here;
delete from tabloom.missing m where $here and table_oid is not null and not exists (select from was w join now n using (name) where w.oid = m.table_oid);
-- 新的編號可能正好是另一張表原本的編號，所以先換成負的。
update tabloom.missing m set table_oid = (select -n.oid from was w join now n using (name) where w.oid = m.table_oid) where $here and table_oid is not null;
update tabloom.missing set table_oid = -table_oid where $here and table_oid is not null;
delete from tabloom.pins p where $here and not exists (select from was w join now n using (name) where w.oid = p.table_oid);
delete from tabloom.comments c where $here and not exists (select from was w join now n using (name) where w.oid = c.table_oid);
-- 欄位的編號變了就認不出是哪一欄，只留給當時和現在都沒有任何限制的人。
update tabloom.comments c set free = array(select u from unnest(c.free) u where not exists (select from tabloom.limits l where l.database_id = c.database_id and l.user_id = u)) where $here;
update tabloom.comments c set shown = '{moved}' where $here and exists (select from was w where w.oid = c.table_oid and not w.kept);
update tabloom.comments c set table_oid = (select n.oid from was w join now n using (name) where w.oid = c.table_oid) where $here;
-- 新的編號可能正好是另一張表原本的編號，所以先換成不會重複的，再一起換回來。
update tabloom.pins p set table_oid = (select -n.oid from was w join now n using (name) where w.oid = p.table_oid) where $here;
update tabloom.pins set table_oid = -table_oid where $here;
delete from tabloom.prefs p where $here and key ~ '^(declined|recent|view|asked|question|table|handed|stay|see|unwatch):' and not exists (select from was w join now n using (name) where w.oid::text = split_part(p.key, ':', 2));
update tabloom.prefs p set key = (select 'new ' || split_part(p.key, ':', 1) || ':' || n.oid || substr(p.key, length(split_part(p.key, ':', 1) || ':' || w.oid) + 1) from was w join now n using (name) where w.oid::text = split_part(p.key, ':', 2)) where $here and key ~ '^(declined|recent|view|asked|question|table|handed|stay|see|unwatch):';
update tabloom.prefs set key = substr(key, 5) where $here and key like 'new %';
update tabloom.prefs p set value = coalesce((select jsonb_object_agg(n.oid::text, v.value) from jsonb_each(p.value) v join was w on w.oid::text = v.key join now n using (name)), '{}') where $here and key = 'diagram';
update tabloom.managers m set table_oid = coalesce((select n.oid from was w join now n using (name) where w.oid = m.table_oid), 0) where $here;
update tabloom.table_use t set table_oid = coalesce((select n.oid from was w join now n using (name) where w.oid = t.table_oid), 0) where $here;
update tabloom.trash set table_oid = 0 where $here;
update tabloom.key_changes c set table_oid = coalesce((select n.oid from was w join now n using (name) where w.oid = c.table_oid), 0) where $here;
update tabloom.member_keys k set tables = array(select n.oid from was w join now n using (name) where w.oid = any(k.tables)) where $here;
update tabloom.past_limits set table_oid = -table_oid where $here and table_oid > 0;
update tabloom.past_limits p set
    table_oid = coalesce((select n.oid from was w join now n using (name) where w.oid = -p.table_oid), p.table_oid),
    snapshot = case when snapshot is null or exists (select from was w where w.oid = -p.table_oid and not w.kept) then null else jsonb_build_object(
      'fields', (select coalesce(jsonb_object_agg(f.key, case when f.value ? 'to' then f.value || jsonb_build_object('to', coalesce((select n.oid || '/' || split_part(f.value ->> 'to', '/', 2)
          from was w join now n using (name) where w.kept and w.oid::text = split_part(f.value ->> 'to', '/', 1)), '')) else f.value end), '{}') from jsonb_each(p.snapshot -> 'fields') f),
      'known', (select coalesce(jsonb_object_agg(n.oid::text, k.value), '{}') from jsonb_each(p.snapshot -> 'known') k join was w on w.oid::text = k.key and w.kept join now n using (name))) end
  where $here and table_oid < 0;
update tabloom.databases set host = :'host', port = :'port', database = :'name', ssl = :'ssl' where host = 'db' and database = 'data';
commit;
SQL
  } > "$work/settings.sql"
}
