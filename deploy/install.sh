#!/bin/bash
# 在 Ubuntu 24.04 的 VM 上安裝試用站，並每 5 分鐘檢查更新。重複執行會保留原本的設定與資料。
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
  read -rp '憑證：1) 公司核發的憑證檔  2) Let'"'"'s Encrypt（網站要能從網際網路連入）  3) 暫時自簽 [1/2/3]：' choice
  case $choice in
    1) tls='/certs/cert.pem /certs/key.pem' ;;
    2) tls=$email ;;
    3) tls=internal ;;
    *) echo '請輸入 1、2 或 3。' >&2; exit 1 ;;
  esac
  for value in "$domain" "$email" "$proxy"; do
    [[ $value != *[\'\"\$\\\ ]* ]] || { echo '設定裡不能有空白、引號、$ 或反斜線。' >&2; exit 1; }
  done
  [ -n "$domain" ] && [ -n "$email" ] || { echo '網域與 email 不能留空。' >&2; exit 1; }
  (umask 077; cat > "$dir/.env" <<EOF
IMAGE='ghcr.io/dc-dept/tabloom'
DOMAIN='$domain'
ADMIN_EMAIL='$email'
PROXY='$proxy'
TLS='$tls'
TABLOOM_SECRET='$(openssl rand -hex 32)'
DB_PASSWORD='$(openssl rand -hex 24)'
EOF
  )
fi
. "$dir/.env"

if [[ $TLS == /certs/* ]] && { [ ! -f "$dir/certs/cert.pem" ] || [ ! -f "$dir/certs/key.pem" ]; }; then
  echo "請把憑證（含中繼憑證）放到 $dir/certs/cert.pem，私鑰放到 $dir/certs/key.pem，再執行一次。" >&2
  exit 1
fi

if [ -n "$PROXY" ]; then
  export http_proxy="$PROXY" https_proxy="$PROXY"
  mkdir -p /etc/systemd/system/docker.service.d
  # systemd 會把 % 當成特殊符號。
  printf '[Service]\nEnvironment="HTTP_PROXY=%s" "HTTPS_PROXY=%s" "NO_PROXY=localhost,127.0.0.1"\n' "${PROXY//%/%%}" "${PROXY//%/%%}" \
    > /etc/systemd/system/docker.service.d/tabloom-proxy.conf
  chmod 600 /etc/systemd/system/docker.service.d/tabloom-proxy.conf
  systemctl daemon-reload
  if systemctl is-active --quiet docker; then systemctl restart docker; fi
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
fi

install -m 644 "$source_dir/compose.yaml" "$source_dir/Caddyfile" "$dir/"
install -m 755 "$source_dir/update.sh" "$dir/"
cat > /etc/systemd/system/tabloom-update.service <<EOF
[Unit]
Description=Update tabloom
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=$dir/update.sh
EOF
cat > /etc/systemd/system/tabloom-update.timer <<'EOF'
[Unit]
Description=Check for tabloom updates
[Timer]
OnBootSec=2min
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload

"$dir/update.sh"
# 重新執行時套用修改過的 Caddyfile 或憑證。
docker compose --project-directory "$dir" restart caddy
systemctl enable --now tabloom-update.timer

echo
echo "完成：https://$DOMAIN"
docker compose --project-directory "$dir" logs --no-log-prefix tabloom | grep '建立第一位管理員' | tail -1 || true
