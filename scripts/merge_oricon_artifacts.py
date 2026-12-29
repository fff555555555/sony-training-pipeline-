"""Merge per-chart Oricon JSON artifacts into the training database."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.db import connect, init_db, now_iso, record_run
from app.sources.oricon import ORICON_CHARTS, upsert_snapshot


def main() -> int:
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "oricon-artifacts")
    init_db()
    conn = connect()
    try:
        for code in ORICON_CHARTS:
            started = now_iso()
            path = folder / f"{code}.json"
            if not path.exists():
                message = "Oricon artifact missing：该榜单在独立 runner 上采集失败或未上传；其它源继续"
                record_run(conn, f"oricon:{code}", started, "error", 0, message)
                print(f"[ERR] oricon:{code}: {message}")
                conn.commit()
                continue
            try:
                snapshot = json.loads(path.read_text(encoding="utf-8"))
                count = upsert_snapshot(conn, snapshot)
                if not count:
                    raise ValueError("快照没有有效条目")
                message = f"week {snapshot.get('week_date')}"
                page_errors = snapshot.get("page_errors") or []
                if page_errors:
                    message += "; 部分分页失败: " + "; ".join(page_errors)[:260]
                record_run(conn, f"oricon:{code}", started, "ok", len(snapshot.get("entries") or []), message)
                conn.commit()
                print(f"[OK ] oricon:{code}: {len(snapshot.get('entries') or [])} 条 {message}")
            except Exception as exc:  # noqa: BLE001
                conn.rollback()
                record_run(conn, f"oricon:{code}", started, "error", 0, str(exc)[:500])
                conn.commit()
                print(f"[ERR] oricon:{code}: {exc}")
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
