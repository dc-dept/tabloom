#!/bin/bash
# 備份、再改掉一些資料、還原，確認每一張表和備份時完全相同。只能在用完即丟的正式站環境執行，會覆蓋資料。
set -euo pipefail
[ "${THROWAWAY:-}" = yes ] || { echo '這會還原到舊的內容。確定是用完即丟的環境時，加上 THROWAWAY=yes。' >&2; exit 1; }
db() { docker compose --project-directory /opt/tabloom exec -T -u postgres db psql -X -At -v ON_ERROR_STOP=1 "$@"; }
# 兩個資料庫的每一張表：筆數，以及全部內容的摘要。
summary() {
  for name in tabloom data; do
    db -d "$name" -c "select format('select %L, count(*), md5(coalesce(string_agg(md5(t::text), '''' order by md5(t::text)), '''')) from %I.%I t;', '$name.' || relname, relnamespace::regnamespace, relname)
      from pg_class where relkind = 'r' and relnamespace::regnamespace::text in ('public', 'tabloom') and relname <> 'sessions' order by relname" | db -d "$name"
  done
}
before=$(summary)
started=$SECONDS
tabloom backup
echo "備份花了 $((SECONDS - started)) 秒"
db -d data -c 'update "設備" set "數量" = 0 where id % 7 = 0' -c 'delete from "借用" where id % 5 = 0' -c 'drop table if exists "多出來的"' -c 'create table "多出來的" (id int)'
[ "$(summary)" != "$before" ] || { echo '沒有改到資料，這次測試沒有意義。' >&2; exit 1; }
started=$SECONDS
tabloom restore "$(find /opt/tabloom/backups -name '*.tar' | sort | tail -1)" <<< yes
echo "還原花了 $((SECONDS - started)) 秒"
diff <(echo "$before") <(summary) && echo "還原後和備份時完全相同：$(wc -l <<< "$before") 張表"
