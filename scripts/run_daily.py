"""Daily runner used by Windows Task Scheduler / run_daily.ps1.

Runs the normal CLI (`python -X utf8 run.py daily ...`) and tees its output to
`logs/daily.log` as clean UTF-8, avoiding PowerShell 5.1 redirection encoding
issues. Exit code is propagated to the scheduler.
"""
from __future__ import annotations

import subprocess
import sys
from datetime import datetime
from pathlib import Path


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    extra = sys.argv[1:]
    log_dir = root / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log = log_dir / "daily.log"
    cmd = [sys.executable, "-X", "utf8", str(root / "run.py"), "daily", *extra]
    with log.open("a", encoding="utf-8") as f:
        f.write(f"\n===== {datetime.now():%Y-%m-%d %H:%M:%S} 开始每日更新（任务计划触发）=====\n")
        f.flush()
        try:
            proc = subprocess.Popen(
                cmd, cwd=str(root), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", bufsize=1,
            )
        except Exception as exc:  # noqa: BLE001
            f.write(f"启动失败：{exc}\n")
            f.flush()
            return 1
        assert proc.stdout is not None
        for line in proc.stdout:
            f.write(line)
            f.flush()
            try:
                sys.stdout.write(line)
                sys.stdout.flush()
            except Exception:  # hidden / no console
                pass
        code = proc.wait()
        f.write(f"===== {datetime.now():%Y-%m-%d %H:%M:%S} 结束（退出码 {code}）=====\n")
        f.flush()
    return code


if __name__ == "__main__":
    raise SystemExit(main())
