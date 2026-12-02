#!/usr/bin/env bash
# 本机与 Mac mini 的学习数据双向同步（对话记录、生词、复习进度等）。两边都会先备份到各自的 data/backups/。
#   deploy/sync-data.sh
# 需要两边代码是同一版本：改过代码后先跑 deploy/deploy.sh。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; cd "$ROOT"
CONF="${DEPLOY_CONF:-$ROOT/deploy/deploy.conf}"
[ -f "$CONF" ] || { echo "缺少 ${CONF}（参考 deploy/deploy.conf.example）"; exit 1; }
# shellcheck disable=SC1090
. "$CONF"
[ -n "${MINI_HOST:-}" ] && [ -n "${MINI_DIR:-}" ] || { echo "配置里需要 MINI_HOST 和 MINI_DIR"; exit 1; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=10 "$MINI_HOST")
TS=$(date +%Y%m%d-%H%M%S); B=data/backups; mkdir -p "$B"
PY=/usr/bin/python3

echo "1/4 备份两边数据库…"
"$PY" server/sync.py snapshot data/learning.db "$B/local-$TS.db"
"${SSH[@]}" "cd '$MINI_DIR' && mkdir -p $B && $PY server/sync.py snapshot data/learning.db $B/mini-$TS.db"
scp -q -o BatchMode=yes "$MINI_HOST:$MINI_DIR/$B/mini-$TS.db" "$B/"
echo "2/4 Mac mini → 本机"
"$PY" server/sync.py data/learning.db "$B/mini-$TS.db"
echo "3/4 本机 → Mac mini"
"$PY" server/sync.py snapshot data/learning.db "$B/merged-$TS.db"
scp -q -o BatchMode=yes "$B/merged-$TS.db" "$MINI_HOST:$MINI_DIR/$B/"
"${SSH[@]}" "cd '$MINI_DIR' && $PY server/sync.py data/learning.db $B/merged-$TS.db && rm -f $B/merged-$TS.db*"
rm -f "$B/merged-$TS.db"*
# 备份只留最近 10 份
prune='ls -t data/backups/PREFIX-*.db 2>/dev/null | tail -n +11 | while read -r f; do rm -f "$f" "$f-wal" "$f-shm"; done'
bash -c "${prune/PREFIX/local}"; bash -c "${prune/PREFIX/mini}"
"${SSH[@]}" "cd '$MINI_DIR' && ${prune/PREFIX/mini}"
echo "4/4 ✅ 同步完成。打开着的页面刷新一下即可看到。"
