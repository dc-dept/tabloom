#!/bin/bash
# 啟動 PostgreSQL；有準備好的還原檔時先換上，換上後起不來就換回原本的。
set -euo pipefail
disk=/var/lib/postgresql
[ -n "${PGPASSWORD:-}" ] || { echo '請設定 PGPASSWORD。' >&2; exit 1; }
# 官方映像檔第一次啟動時要有這一項；init.sh 會再拿掉。
export POSTGRES_PASSWORD=$PGPASSWORD
# 平台給的共享記憶體可能很小；建立資料時就要用。
export POSTGRES_INITDB_ARGS='-c dynamic_shared_memory_type=mmap'
# 改過百分之一的資料就整理表格，和 compose.yaml 一樣，否則一直有人修改的大表會慢慢變慢。
start=(postgres -c max_connections=200 -c max_wal_size=512MB -c autovacuum_vacuum_scale_factor=0.01)

swap() {
  # 停在一半時，下一次從這裡接著做；下面的都做完才拿掉 .ready，不會有權限沒有比對過就開放。
  if [ -f "$disk/restore/.ready" ]; then
    if [ -d "$PGDATA" ]; then rm -rf "$disk/before-restore"; mv "$PGDATA" "$disk/before-restore"; fi
    mv "$disk/restore" "$PGDATA"
  elif [ ! -f "$PGDATA/.ready" ]; then return 0; fi
  local quiet="-c listen_addresses='' -c max_connections=200"
  # 密碼照現在的設定，不是備份當時的；備份當時的登入一律失效，否則之後停用或換掉的人又能進來。
  # 換上的記號每次不同，畫面靠它分辨是還原了，還是換回原本的（server/platform/backup.ts）。
  # restored_now 是還原前的權限，tabloom 啟動時用來比對（server/platform/restored.ts）；內容很長，所以從標準輸入送。
  if pg_ctl -s -w -t 600 -D "$PGDATA" -o "$quiet" start \
    && {
      echo "alter role tabloom password :'password'; alter role tabloom_admin password :'password'; delete from tabloom.sessions; comment on schema backup is :'mark';"
      echo 'set role tabloom; create table if not exists tabloom.restored_now (at timestamptz not null default now(), now jsonb); delete from tabloom.restored_now;'
      if [ -s "$PGDATA/.now" ]; then echo "insert into tabloom.restored_now (now) values (convert_from(decode('$(base64 -w 0 "$PGDATA/.now")', 'base64'), 'UTF8')::jsonb);"
      else echo 'insert into tabloom.restored_now (now) values (null);'; fi
    } | PGPASSWORD='' psql -X -q -U postgres -d tabloom -v ON_ERROR_STOP=1 -v password="$PGPASSWORD" -v mark="$(cat /proc/sys/kernel/random/uuid)" --single-transaction -f -
  then
    pg_ctl -s -w -t 600 -D "$PGDATA" -m fast stop
    rm -f "$PGDATA/.now" "$PGDATA/.ready"
    echo '已還原備份。'
  else
    pg_ctl -s -D "$PGDATA" -m immediate stop || true
    rm -rf "$PGDATA"; mv "$disk/before-restore" "$PGDATA"
    echo '備份起不來，換回原本的資料。' >&2
  fi
}

stopping=
while :; do
  swap
  docker-entrypoint.sh "${start[@]}" & pid=$!
  # 平台只等 10 秒，所以不等大家離線。
  trap 'stopping=yes; kill -INT $pid' TERM INT
  code=0
  while kill -0 $pid 2>/dev/null; do code=0; wait $pid || code=$?; done
  [ -z "$stopping" ] && [ -f "$disk/restore/.ready" ] || exit $code
done
