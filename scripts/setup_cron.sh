#!/usr/bin/env bash
# macOS / Linux：每天 23:59（北京时间）自动更新，采集当日数据并生成次日刊。
# 默认只打印 crontab 行；
# 确认后运行 `bash scripts/setup_cron.sh --install` 写入当前用户的 crontab。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LINE="59 15 * * * cd \"$ROOT\" && /usr/bin/env python3 run.py daily --scheduled >> \"$ROOT/logs/daily.log\" 2>&1"
if [[ "${1:-}" == "--install" ]]; then
  mkdir -p "$ROOT/logs"
  ( crontab -l 2>/dev/null | grep -v 'run.py daily' || true; echo "$LINE" ) | crontab -
  echo "已写入 crontab（15:59 UTC = 23:59 北京时间；次日刊）："
  echo "$LINE"
else
  echo "将下面这行加入 crontab（crontab -e），或运行 bash scripts/setup_cron.sh --install（15:59 UTC = 23:59 北京时间；次日刊）："
  echo "$LINE"
fi
