#!/bin/bash
# 在用完即丟的 Ubuntu 24.04 上，從安裝到還原與搬移實際走一遍。會刪除 /opt/tabloom，不要在正式的 VM 執行。
# 用法：先 docker build -t tabloom .，再 sudo THROWAWAY=yes deploy/test.sh
set -euo pipefail
[ "${THROWAWAY:-}" = yes ] || { echo '這會刪除 /opt/tabloom 與裡面的資料。確定是用完即丟的機器時，加上 THROWAWAY=yes。' >&2; exit 1; }
here=$(dirname "$(readlink -f "$0")")
dir=/opt/tabloom
work=$(mktemp -d)
export IMAGE=localhost:5000/tabloom
step() { echo; echo "=== $*"; }
fail() { echo "失敗：$*" >&2; docker compose --project-directory "$dir" logs --tail 30 tabloom >&2 || true; exit 1; }
same() { [ "$1" = "$2" ] || fail "$3：應該是「$2」，結果是「$1」"; }
refuse() { if "$@" > "$work/out" 2>&1; then cat "$work/out"; fail "應該要拒絕：$*"; fi; tail -1 "$work/out"; }

# 443 被佔用時 Docker 只說佔用，不說是誰。
port_owner() {
  [ $? = 0 ] && return
  { echo '443 的使用情形：'; ss -tanpe 'sport = :443'; sysctl net.ipv4.ip_local_port_range
    docker ps -a --format '{{.Names}} {{.Status}} {{.Ports}}'
    journalctl -u docker --since -2min --no-pager | tail -40; } >&2 || true
}
trap port_owner EXIT

docker rm -f tabloom-test-registry tabloom-test-external >/dev/null 2>&1 || true
if [ -d "$dir" ]; then docker compose --project-directory "$dir" down -v || true; umount "$dir-copy" 2>/dev/null || true; rm -rf "$dir"; fi

# GitHub 的機器有時已經有程式聽 127.0.0.2:443，正式站的 0.0.0.0:443 就會衝突；測試只用 127.0.0.1。
local_only() {
  mkdir -p "$dir"
  cat > "$dir/compose.override.yaml" <<'YAML'
services:
  caddy:
    ports: !override ["127.0.0.1:443:443"]
YAML
}

step '準備映像檔'
docker run -d --name tabloom-test-registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
for name in postgres:17 caddy:2; do docker image inspect "$name" >/dev/null 2>&1 || docker pull -q "$name"; done
docker tag tabloom "$IMAGE:main"; docker tag postgres:17 "$IMAGE:postgres-17"; docker tag caddy:2 "$IMAGE:caddy-2"
for tag in main postgres-17 caddy-2; do docker push -q "$IMAGE:$tag"; done

step '安裝'
local_only
"$here/install.sh" <<< $'tabloom.example.com\nadmin@example.com\n' | tee "$work/install"
token=$(grep -o '#invite/.*' "$work/install" | cut -d/ -f2)
curl_opts=(-k)
# api 身分 方法 路徑 [內容]
api() {
  # Caddy 剛重新啟動時還沒備妥憑證（35）或還沒接受連線（7），請求都還沒送出，等一下再試不會重複執行。
  local code try
  for try in {1..15}; do
    code=0; ask "$@" || code=$?
    case $code in 7|35) sleep 1;; *) break;; esac
  done
  [ $code = 0 ] || { cat "$work/response" >&2; return 1; }
  cat "$work/response"
}
ask() {
  local body=(); [ -z "${4:-}" ] || body=(-H 'content-type: application/json' -d "$4")
  curl -sS --max-time 60 --fail-with-body --noproxy tabloom.example.com --resolve tabloom.example.com:443:127.0.0.1 "${curl_opts[@]}" -b "$work/$1" -c "$work/$1" -X "$2" "${body[@]}" "https://tabloom.example.com/api$3" > "$work/response"
}
api admin POST /invite/accept "{\"token\":\"$token\",\"password\":\"correct horse battery\"}" >/dev/null
password=$(tabloom connection | sed 's/.*tabloom_admin:\(.*\)@db.*/\1/')
database() { echo "{\"name\":\"名冊\",\"host\":\"$1\",\"port\":5432,\"database\":\"$2\",\"schema\":\"public\",\"ssl\":\"disable\",\"username\":\"tabloom_admin\",\"password\":\"$password\"}"; }
db=/databases/$(api admin POST /databases "$(database db data)" | jq -r .id)
echo '不能連到其他主機，管理資料的帳號也讀不到 tabloom 的設定'
refuse api admin POST /databases "$(database example.com data)"
refuse api admin POST /databases "$(database db tabloom)"

step '建立資料、同事與給其他程式的帳號'
roster=$db/tables/roster
api admin POST "$db/tables" '{"name":"roster","fields":[{"name":"name","kind":"text"},{"name":"phone","kind":"text"},{"name":"old","kind":"text"},{"name":"team","kind":"text"}]}' >/dev/null
api admin POST "$db/tables" '{"name":"rooms","fields":[{"name":"name","kind":"text"},{"name":"floor","kind":"text"}]}' >/dev/null
# 刪過欄位的表格，匯出再匯入後欄位的編號會變。
api admin DELETE "$roster/fields/old" >/dev/null
add() { api admin POST "$1/rows" "$2" | jq -r .id; }
person=$(add "$roster" "{\"values\":{\"name\":\"Ann\",\"phone\":\"1\",\"team\":\"A\"}}")
gone=$(add "$roster" "{\"values\":{\"name\":\"Bob\",\"phone\":\"2\",\"team\":\"B\"}}")
room=$(add "$db/tables/rooms" "{\"values\":{\"name\":\"R1\",\"floor\":\"1\"}}")
api admin POST "$roster/changes" "{\"update\":[{\"id\":\"$person\",\"values\":{\"phone\":\"11\"}}]}" >/dev/null
api admin POST "$db/tables/rooms/changes" "{\"update\":[{\"id\":\"$room\",\"values\":{\"floor\":\"2\"}}]}" >/dev/null
api admin POST "$roster/changes" "{\"remove\":[\"$gone\"]}" >/dev/null
token=$(api admin POST "$db/members" '{"email":"colleague@example.com","access":"edit"}' | jq -r .token)
api colleague POST /invite/accept "{\"token\":\"$token\",\"password\":\"correct horse battery\"}" >/dev/null
api colleague POST "$db/tables" '{"name":"theirs"}' >/dev/null
api admin POST "$db/accounts" '{"name":"report","access":"view"}' > "$work/account"
key=$(api colleague POST "$db/my-keys" '{"name":"ai","tables":["theirs"],"write":false,"create":false,"days":30}' | jq -r .token)
key_sees() { curl -sS --max-time 60 --fail-with-body --noproxy tabloom.example.com --resolve tabloom.example.com:443:127.0.0.1 "${curl_opts[@]}" -H "Authorization: Bearer $key" https://tabloom.example.com/api/v1/tables | jq -r '[.tables[].name] | join(",")'; }
names() { api "$1" POST "$roster/query" '{"match":"all","filters":[],"sorts":[],"search":"","limit":50,"offset":0}' | jq -r "[.rows[].values[\"name\"]] | join(\",\")"; }
history() { api admin GET "$1/rows/$2/history" | jq -r '[.[].changes[] | "\(.field):\(.before)>\(.after)"] | join(",")'; }
same "$(names colleague)" Ann '同事看到的名冊'
edited=$(history "$roster" "$person"); [[ $edited == *'phone:1>11'* ]] || fail "修改紀錄：$edited"
rooms_edited=$(history "$db/tables/rooms" "$room"); [[ $rooms_edited == *'floor:1>2'* ]] || fail "修改紀錄：$rooms_edited"

step '公司的憑證'
req() { openssl req -newkey rsa:2048 -nodes -keyout "$work/$1.key" -subj "/CN=$2" "${@:3}" 2>/dev/null; }
req ca 'Example CA' -x509 -days 30 -out "$work/ca.pem"
for name in tabloom other; do
  req "$name" "$name.example.com" | openssl x509 -req -CA "$work/ca.pem" -CAkey "$work/ca.key" -days 20 -extfile <(echo "subjectAltName=DNS:$name.example.com") -out "$work/$name.pem" 2>/dev/null
done
refuse tabloom cert "$work/other.pem" "$work/other.key"
refuse tabloom cert "$work/tabloom.pem" "$work/other.key"
tabloom cert "$work/tabloom.pem" "$work/tabloom.key"
openssl pkcs12 -export -in "$work/tabloom.pem" -inkey "$work/tabloom.key" -certfile "$work/ca.pem" -passout pass:pfx -out "$work/tabloom.pfx"
tabloom cert "$work/tabloom.pfx" <<< pfx
curl_opts=(--cacert "$work/ca.pem")
same "$(names admin)" Ann '用公司憑證連線'

step '備份'
mkdir -p "$dir-copy"
sed -i "s#^BACKUP_COPY=.*#BACKUP_COPY='$dir-copy'#" "$dir/.env"
refuse tabloom backup
same "$(api admin GET /host | jq 'has("backup")')" true '備份失敗時提醒管理員'
mount -t tmpfs tmpfs "$dir-copy"
tabloom backup
backup=$(find "$dir/backups" -name '*.tar' | sort | tail -1)
cmp "$backup" "$dir-copy/$(basename "$backup")"
same "$(api admin GET /host | jq 'has("backup")')" false '備份成功後不再提醒'
mkdir "$work/bin"; printf '#!/bin/sh\necho Avail; echo 100\n' > "$work/bin/df"; chmod +x "$work/bin/df"
PATH="$work/bin:$PATH" refuse tabloom backup
same "$(find "$dir/backups" -name '*.tar' | sort | tail -1)" "$backup" '空間不夠時沒有備份'
tabloom backup

step '還原演練'
platform() { api admin GET /registry | jq -r "$1"; }
same "$(platform .backup.drill)" null '還沒演練過'
cp "$backup" "$dir/backups/tabloom-99990101-000000.tar"; truncate -s 5000 "$dir/backups/tabloom-99990101-000000.tar"
refuse tabloom drill
same "$(api admin GET /host | jq .drill)" true '演練失敗時提醒管理員'
rm "$dir/backups/tabloom-99990101-000000.tar"
tabloom drill
same "$(api admin GET /host | jq 'has("drill")')" false '演練成功後不再提醒'
[ "$(platform .backup.drill)" != null ] || fail '平台總覽沒有演練的時間'
same "$(names admin)" Ann '演練後的名冊不變'

step '還原'
api admin POST "$roster/changes" "{\"update\":[{\"id\":\"$person\",\"values\":{\"phone\":\"999\"}}]}" >/dev/null
api admin DELETE "$db/tables/theirs" >/dev/null
add "$roster" "{\"values\":{\"name\":\"Later\"}}" >/dev/null
# 備份之後刪除的帳號，還原後先停著，勾了才恢復。
api admin DELETE "$db/accounts/$(api admin GET "$db/accounts" | jq -r '.accounts[0].id')" >/dev/null
head -c 5000 "$backup" > "$work/broken.tar"
refuse tabloom restore "$work/broken.tar" <<< yes
# 內容完整但設定對不上：還原後啟動不了，要自己換回原本的內容。
mkdir "$work/bad"; tar xf "$backup" -C "$work/bad"
sed -i "s/^SETTINGS_PASSWORD=.*/SETTINGS_PASSWORD='00'/" "$work/bad/env"
tar cf "$work/bad.tar" -C "$work/bad" env db.tar.gz
refuse tabloom restore "$work/bad.tar" <<< yes
same "$(names admin)" Ann,Later '還原失敗後的名冊'
tabloom restore "$backup" <<< yes
# 備份當時的登入不能再用。
for who in admin colleague; do refuse api $who GET /databases; done
check_restored() {
  for who in admin colleague; do api $who POST /login "{\"email\":\"$who@example.com\",\"password\":\"correct horse battery\"}" >/dev/null; done
  same "$(names admin)" Ann '還原後的名冊'
  same "$(names colleague)" Ann '還原後同事看到的名冊'
  same "$(history "$roster" "$person")" "$edited" '還原後的修改紀錄'
}
check_restored
withheld() { api admin GET /restored | jq -r "$1"; }
give_all() { same "$(api "$1" POST /restored "$(api "$1" GET /restored | jq -c '{ give: [.items[].id], leave: [], seen: true }')" | jq -c .failed)" '[]' '恢復勾選的'; }
same "$(withheld '[.compared, .closed, [.items[] | .kind + " " + .who]] | tojson')" '[true,[],["account report"]]' '還原後先沒有恢復的'
give_all admin
same "$(withheld '.items | length')" 0 '恢復後沒有剩下的'
api colleague POST "$db/tables/theirs/fields" '{"name":"note","kind":"text"}' >/dev/null
trash=$(api admin GET "$roster/trash" | jq -r '.[0].id')
api admin POST "$roster/changes" "{\"restore\":[\"$trash\"]}" >/dev/null
same "$(names admin)" Ann,Bob '救回備份前刪除的資料'

step '在全新的 VM 上還原'
cp "$backup" "$work/moved.tar"
docker compose --project-directory "$dir" down -v
rm -rf "$dir"
local_only
"$here/install.sh" <<< $'tabloom.example.com\nadmin@example.com\n' >/dev/null
tabloom restore "$work/moved.tar" <<< yes
tabloom cert "$work/tabloom.pfx" <<< pfx
check_restored
# 沒有還原前的可以比：金鑰與帳號都先停著，也要提醒管理員。
same "$(withheld '.compared')" false '還原到新的地方'
refuse key_sees
give_all admin
same "$(withheld '.at')" null '處理完就不再提醒'
# 個人的 AI 金鑰不列出來，由本人再開一把。
key=$(api colleague POST "$db/my-keys" '{"name":"ai","tables":["theirs"],"write":false,"create":false,"days":30}' | jq -r .token)
same "$(key_sees)" theirs '個人金鑰看得到的表格'

step '更新、壞掉的版本與換回上一版'
running() { docker inspect -f '{{.Image}}' "$(docker compose --project-directory "$dir" ps -q tabloom)"; }
publish() { printf 'FROM tabloom\n%s\n' "$1" | docker build -q -t "$IMAGE:main" - >/dev/null; docker push -q "$IMAGE:main" >/dev/null; docker tag tabloom "$IMAGE:main"; }
first=$(running)
publish 'CMD ["node", "-e", "process.exit(1)"]'
refuse tabloom nightly
same "$(running)" "$first" '新版本壞掉時'
same "$(names admin)" Ann '新版本壞掉時的名冊'
publish 'LABEL version=2'
tabloom nightly
second=$(running); [ "$second" != "$first" ] || fail '沒有更新'
tabloom rollback
same "$(running)" "$first" '換回上一版'
tabloom nightly
same "$(running)" "$first" '暫停自動更新'
tabloom update
same "$(running)" "$second" '恢復更新'

step '公司帳號登入的設定'
sed -i "s#^OIDC_ISSUER=.*#OIDC_ISSUER='https://sso.example.com'#; s/^OIDC_CLIENT_ID=.*/OIDC_CLIENT_ID='tabloom'/; s/^OIDC_CLIENT_SECRET=.*/OIDC_CLIENT_SECRET='x'/" "$dir/.env"
# 重新啟動的幾秒內，使用者只會等一下，不會看到錯誤。
touch "$work/restarting"
while [ -e "$work/restarting" ]; do
  curl -sS -o /dev/null -w '%{http_code}\n' --max-time 40 --noproxy tabloom.example.com --resolve tabloom.example.com:443:127.0.0.1 "${curl_opts[@]}" https://tabloom.example.com/api/me 2>&1 || true
  sleep 0.2
done > "$work/during" & visitor=$!
tabloom restart
rm "$work/restarting"; wait "$visitor"
same "$(sort -u "$work/during")" 200 '重新啟動期間打開網站'
same "$(api admin GET /me | jq -r .companySignIn)" true '公司帳號登入'

if [ -d /run/systemd/system ]; then
  step '重新啟動 Docker 與每晚的工作'
  systemctl is-enabled docker tabloom-nightly.timer
  systemctl restart docker
  docker start tabloom-test-registry >/dev/null
  for _ in $(seq 60); do names admin >/dev/null 2>&1 && break; sleep 2; done
  same "$(names admin)" Ann '重新啟動後的名冊'
  systemctl start tabloom-nightly.service
fi
tabloom status

step '搬到外部的 PostgreSQL'
docker run -d --name tabloom-test-external --network tabloom_front -e POSTGRES_PASSWORD=external "postgres:${EXTERNAL_POSTGRES:-17}" >/dev/null
for _ in $(seq 60); do docker exec tabloom-test-external pg_isready -q -h 127.0.0.1 && break; sleep 1; done
external() { docker exec -i tabloom-test-external psql -U postgres -v ON_ERROR_STOP=1 -At "$@"; }
external -q <<< "create role tabloom_admin login password 'external'; create database roster owner tabloom_admin;"
move() { tabloom move <<< $'tabloom-test-external\n5432\nroster\nexternal\n3'; }
refuse move
external -q <<< 'alter role tabloom_admin createrole;'
# 搬到一半失敗時，原本的資料庫要照常使用。
taken=$(docker compose --project-directory "$dir" exec -T -u postgres db psql -At tabloom -c "select username from tabloom.members where access = 'edit'")
external -q <<< "create role \"$taken\";"
refuse move
same "$(names colleague)" Ann '搬移失敗後的名冊'
external -q <<< "drop role \"$taken\";"
move
api admin PUT "$db/credentials" '{"username":"tabloom_admin","password":"external"}' >/dev/null
same "$(names admin)" Ann '搬移後的名冊'
same "$(names colleague)" Ann '搬移後同事看到的名冊'
same "$(key_sees)" theirs '搬移後個人金鑰看得到的表格'
api colleague POST "$db/tables/theirs/fields" '{"name":"note","kind":"text"}' >/dev/null
api colleague POST "$roster/changes" "{\"update\":[{\"id\":\"$person\",\"values\":{\"phone\":\"12\"}}]}" >/dev/null
same "$(external -d roster -c "select phone from roster where id = $person")" 12 '外部資料庫的內容'
same "$(history "$db/tables/rooms" "$room")" "$rooms_edited" '搬移後的修改紀錄'
same "$(history "$roster" "$person")" 'phone:11>12' '刪過欄位的表格只留下搬移後的紀錄'
docker exec -e PGPASSWORD="$(jq -r .connection.password "$work/account")" tabloom-test-external psql -h 127.0.0.1 -U "$(jq -r .connection.username "$work/account")" roster -At -c 'select name from roster'

step '再執行一次安裝，設定與資料都保留'
"$here/install.sh" < /dev/null >/dev/null
same "$(names admin)" Ann '重新安裝後的名冊'

docker rm -f tabloom-test-registry tabloom-test-external >/dev/null
umount "$dir-copy"
rm -rf "$work"
echo; echo '全部通過。'
