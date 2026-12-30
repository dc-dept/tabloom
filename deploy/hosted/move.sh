#!/bin/bash
# 把從畫面下載的備份搬到另一台 PostgreSQL，例如公司的資料庫服務。在有 Docker 的電腦上執行，不會動到正在使用的 tabloom。
# 用法：deploy/hosted/move.sh 備份檔
set -euo pipefail
fail() { echo "$*" >&2; exit 1; }
here_dir=$(dirname "$(readlink -f "$0")")
file=$(readlink -e "${1:-}") || fail '請指定備份檔，例如：deploy/hosted/move.sh tabloom-20260101-0900.tar.gz'
IMAGE=${IMAGE:-ghcr.io/dc-dept/tabloom:hosted-db}
umask 077
name=tabloom-move-$$
work=$(mktemp -d)
finish() { local code=$?; docker rm -fv "$name" >/dev/null 2>&1 || true; rm -rf "$work"; exit "$code"; }
trap finish EXIT
trap 'exit 130' INT TERM

cat <<'TEXT'
新的 PostgreSQL 要先準備好（16 以上）：
  - 一個帳號，要有 CREATEROLE；沒有邀請過同事、也沒有給其他程式的帳號時不需要。
  - 兩個空的資料庫，擁有者都是這個帳號：一個放 tabloom 的設定，一個放資料。
TEXT
read -rp '主機：' PGHOST
read -rp '連接埠（通常是 5432）：' PGPORT
read -rp '放設定的資料庫名稱：' settings
read -rp '放資料的資料庫名稱：' PGDATABASE
read -rp '帳號：' PGUSER
read -rsp '密碼：' PGPASSWORD; echo
read -rp '加密連線：1) 加密並驗證憑證  2) 加密，不驗證  3) 不加密 [1/2/3]：' answer
case $answer in 1) ssl=verify PGSSLMODE=verify-full ;; 2) ssl=require PGSSLMODE=require ;; 3) ssl=disable PGSSLMODE=disable ;; *) fail '請輸入 1、2 或 3。' ;; esac
[[ $PGHOST =~ ^[A-Za-z0-9.-]+$ && $PGPORT =~ ^[0-9]+$ && -n $PGDATABASE && -n $settings && $settings != "$PGDATABASE" ]] || fail '主機、連接埠或資料庫名稱不正確；設定和資料要放在不同的資料庫。'
export PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE
roots=(); [ "$ssl" != verify ] || roots=(-v /etc/ssl/certs:/host-certs:ro -e PGSSLROOTCERT=/host-certs/ca-certificates.crt)
client() { docker run --rm -i --network "${NETWORK:-host}" "${roots[@]}" -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGPASSWORD -e PGSSLMODE --entrypoint "$1" "$IMAGE" "${@:2}"; }
remote() { client psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
in_db() { docker exec -i -e PGPASSWORD= "$name" "$1" -U postgres "${@:2}"; }
sql() { in_db psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }

echo '打開備份…'
docker create --name "$name" --network none --entrypoint sleep "$IMAGE" infinity >/dev/null
docker start "$name" >/dev/null
docker exec -i "$name" bash -euc 'mkdir -m 700 -p "$PGDATA"; tar xzf - -C "$PGDATA"; pg_verifybackup --quiet "$PGDATA"
  pg_ctl -s -w -t 600 -D "$PGDATA" -l /tmp/log -o "-c listen_addresses= -c max_connections=200" start' < "$file" || fail '這個檔案不完整，或不是從 tabloom 下載的備份。'

roles=$(sql -d tabloom -c "select count(*) from (select from tabloom.members where access is not null union all select from tabloom.accounts union all select from tabloom.keys union all select from tabloom.shares) x")
for database in "$settings" "$PGDATABASE"; do
  [ "$(remote -d "$database" -v roles="$roles" <<< "select current_setting('server_version_num')::int >= 160000 and (rolcreaterole or :roles = 0) and pg_has_role(datdba, 'usage')
        and to_regnamespace('tabloom') is null and not exists (select from pg_class where relkind in ('r', 'p', 'v', 'm', 'S', 'f') and relnamespace = 'public'::regnamespace)
      from pg_roles, pg_database where rolname = current_user and datname = current_database()")" = t ] \
    || fail "「$database」不符合條件：PostgreSQL 16 以上、是空的、擁有者是 $PGUSER$([ "$roles" = 0 ] || echo '，而且帳號有 CREATEROLE')。沒有搬移。"
done

echo '搬資料…'
# 匯出的權限會寫到管理者的帳號名稱，先在這份備份裡改成新的。
[ "$PGUSER" = tabloom_admin ] || in_db psql -X -q -v ON_ERROR_STOP=1 -v user="$PGUSER" <<< 'alter role tabloom_admin rename to :"user";'
. "$here_dir/../move.sh"
copy_data
echo '搬設定…'
# 在打開的備份上改好位置，再整個搬過去；管理者改用新的帳號，密碼到畫面上輸入。
sql -d tabloom -v host="$PGHOST" -v port="$PGPORT" -v name="$PGDATABASE" -v ssl="$ssl" < "$work/settings.sql"
sql -d tabloom <<< 'delete from tabloom.sessions;'
in_db pg_dump --no-owner --no-privileges -n tabloom tabloom > "$work/tabloom.sql"
sed -i '1,40{/^SET transaction_timeout/d}' "$work/tabloom.sql"
remote -d "$settings" --single-transaction -o /dev/null < "$work/tabloom.sql"
echo '已搬移。接下來把 tabloom 的 DATABASE_URL 換成放設定的資料庫、TABLOOM_SECRET 維持原本的，再重新部署；
打開後在資料庫的選單按「更換我的資料庫帳號」，輸入新的帳號與密碼，同事就能照常使用。'
