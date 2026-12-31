#!/bin/bash
# 在 Ubuntu 24.04 的 VM 上安裝 tabloom。重複執行會保留原本的設定與資料，並套用這個資料夾裡的新設定檔。
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo '請用 sudo 執行。' >&2; exit 1; }
source_dir=$(dirname "$(readlink -f "$0")")
dir=/opt/tabloom
mkdir -p "$dir/certs"
chmod 700 "$dir"

if [ ! -f "$dir/.env" ]; then
  read -rp '網域，例如 tabloom.example.com：' domain
  read -rp '第一位管理員的 email：' email
  read -rp '公司 proxy，例如 http://proxy.example.com:8080（不需要就留空）：' proxy
  for value in "$domain" "$email" "$proxy"; do
    [[ $value != *[\'\"\$\\\ ]* ]] || { echo '設定裡不能有空白、引號、$ 或反斜線。' >&2; exit 1; }
  done
  [[ $domain =~ ^[A-Za-z0-9.-]+$ ]] || { echo '網域只填名稱，不含 https:// 與斜線。' >&2; exit 1; }
  [ -n "$email" ] || { echo 'email 不能留空。' >&2; exit 1; }
  (umask 077; cat > "$dir/.env" <<ENV
IMAGE='${IMAGE:-ghcr.io/dc-dept/tabloom}'
DOMAIN='${domain,,}'
ADMIN_EMAIL='$email'
PROXY='$proxy'
# internal 是暫時的自簽憑證；用 tabloom cert 換成公司的憑證
TLS='internal'
# 備份與更新依這個時區在凌晨 2:30 執行
TZ='Asia/Taipei'
# 備份另外複製到這個資料夾，要是掛載進來的其他機器或磁碟，例如 /mnt/backup
BACKUP_COPY=''
# 可以連線的資料庫主機，逗號分隔；db 是這台 VM 自己的
DATABASE_HOSTS='db'
# 公司帳號登入，說明見 README
OIDC_ISSUER=''
OIDC_CLIENT_ID=''
OIDC_CLIENT_SECRET=''
OIDC_TRUST_EMAIL=''
OIDC_GROUPS_CLAIM=''
# 用姓名找全公司的同事時填 keycloak，說明見 docs/people.md
DIRECTORY=''
# 寄報告給同事用的郵件伺服器，說明見 README；留空時不能寄 email
MAIL_HOST=''
MAIL_PORT='25'
MAIL_FROM=''
MAIL_USER=''
MAIL_PASSWORD=''
# 「問問看」使用的 AI 模型，說明見 README；留空時用內建的規則
AI_URL=''
AI_MODEL=''
AI_KEY=''
# 自動產生，不要修改
TABLOOM_SECRET='$(openssl rand -hex 32)'
SETTINGS_PASSWORD='$(openssl rand -hex 24)'
DATA_PASSWORD='$(openssl rand -hex 24)'
ENV
  )
fi
. "$dir/.env"

if [ -n "$PROXY" ]; then
  export http_proxy="$PROXY" https_proxy="$PROXY"
  conf=/etc/systemd/system/docker.service.d/tabloom-proxy.conf
  # systemd 會把 % 當成特殊符號。
  wanted=$(printf '[Service]\nEnvironment="HTTP_PROXY=%s" "HTTPS_PROXY=%s" "NO_PROXY=localhost,127.0.0.1"' "${PROXY//%/%%}" "${PROXY//%/%%}")
  if [ "$(cat "$conf" 2>/dev/null)" != "$wanted" ]; then
    mkdir -p "$(dirname "$conf")"
    (umask 077; echo "$wanted" > "$conf")
    systemctl daemon-reload
    if systemctl is-active --quiet docker; then systemctl restart docker; fi
  fi
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
fi
systemctl enable --now docker

install -m 644 "$source_dir/compose.yaml" "$source_dir/Caddyfile" "$source_dir/init-db.sh" "$source_dir/move.sh" "$dir/"
install -m 755 "$source_dir/tabloom" /usr/local/sbin/tabloom
cat > /etc/systemd/system/tabloom-nightly.service <<'UNIT'
[Unit]
Description=Back up and update tabloom
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/tabloom nightly
UNIT
cat > /etc/systemd/system/tabloom-nightly.timer <<UNIT
[Unit]
Description=Back up and update tabloom every night
[Timer]
OnCalendar=*-*-* 02:30:00 $TZ
# 當時沒有開機的話，開機後補做
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload

echo '下載並啟動 tabloom，需要幾分鐘…'
tabloom update
# 重新執行時套用修改過的 Caddyfile。
docker compose --project-directory "$dir" restart caddy
systemctl enable --now tabloom-nightly.timer

echo
echo "安裝完成：https://$DOMAIN"
docker compose --project-directory "$dir" logs --no-log-prefix tabloom | grep '建立第一位管理員' | tail -1 || true
[ "$TLS" != internal ] || echo '目前是暫時的自簽憑證，瀏覽器會出現警告。拿到公司的憑證後執行 sudo tabloom cert。'
