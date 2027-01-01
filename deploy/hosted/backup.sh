#!/bin/bash
# 由資料庫的 backup.make() 與 backup.restore() 執行。備份是整個資料庫伺服器的檔案：
# 修改紀錄與救回資料要靠 PostgreSQL 內部的表格與欄位編號，匯出再匯入會變。
set -euo pipefail
unset PGPASSWORD
disk=/var/lib/postgresql
case ${1:-} in
  make) pg_basebackup -h /var/run/postgresql -U postgres -D - -Ft -X fetch -c fast | gzip | base64 -w 1000000 ;;
  restore)
    rm -rf "$disk/restore"; mkdir -m 700 "$disk/restore"
    trap '[ -f "$disk/restore/.ready" ] || rm -rf "$disk/restore"' EXIT
    base64 -d | tar xzf - -C "$disk/restore"
    [ "$(cat "$disk/restore/PG_VERSION")" = "$PG_MAJOR" ]
    pg_verifybackup --quiet "$disk/restore"
    rm "$disk/restore/backup_manifest"
    # 還原前誰有什麼權限一起帶過去，tabloom 啟動時才知道哪些已經收回。用它自己的帳號讀；讀不到就當作沒有可以比的。
    psql -X -q -At -v ON_ERROR_STOP=1 -h /var/run/postgresql -U tabloom -d tabloom -c 'select tabloom.access_now()' > "$disk/restore/.now" || rm -f "$disk/restore/.now"
    touch "$disk/restore/.ready"
    # 等這次的回覆送出後才停下來，由 tabloom-start 換上。
    pid=$(head -1 "$PGDATA/postmaster.pid")
    setsid bash -c "sleep 1; kill -INT $pid" < /dev/null > /dev/null 2>&1 & ;;
  *) exit 2 ;;
esac
