#!/bin/bash
# 取得 main 最新的映像檔。新版本先在旁邊啟動，健康檢查通過才換上；失敗時原本的版本不受影響。
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
. ./.env

docker compose pull --quiet

new=$(docker image inspect -f '{{.Id}}' "$IMAGE:main")
running=$(docker compose ps -q tabloom)
if [ -n "$running" ] && [ "$(docker inspect -f '{{.Image}}' "$running")" != "$new" ]; then
  candidate=tabloom-candidate
  docker rm -f "$candidate" >/dev/null 2>&1 || true
  trap 'docker rm -f "$candidate" >/dev/null 2>&1 || true' EXIT
  docker compose run -d --no-deps --name "$candidate" tabloom >/dev/null
  for _ in $(seq 60); do
    state=$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$candidate")
    case $state in 'running starting') sleep 2 ;; *) break ;; esac
  done
  if [ "$state" != 'running healthy' ]; then
    docker logs --tail 50 "$candidate" >&2
    echo "新版本無法啟動（$state），繼續使用原本的版本。" >&2
    exit 1
  fi
  docker rm -f "$candidate" >/dev/null
  echo "更新到 $new"
fi

docker compose up -d --wait --wait-timeout 180 --quiet-pull
# 只清掉 tabloom 自己的舊映像檔。
docker image prune -f --filter label=org.opencontainers.image.source=https://github.com/dc-dept/tabloom >/dev/null
