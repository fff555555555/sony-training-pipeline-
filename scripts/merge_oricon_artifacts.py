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
                entries = list(snapshot.get("entries") or [])
                page_errors = list(snapshot.get("page_errors") or [])
                tail_path = folder / f"{code}-tail.json"
                if tail_path.exists():
                    tail = json.loads(tail_path.read_text(encoding="utf-8"))
                    if tail.get("week_date") == snapshot.get("week_date"):
                        entries.extend(tail.get("entries") or [])
                    else:
                        page_errors.append(
                            f"尾部页周日期不一致：{tail.get('week_date')!r} != {snapshot.get('week_date')!r}"
                        )
                    page_errors.extend(tail.get("page_errors") or [])
                else:
                    page_errors.append("尾部页 artifact 缺失（第 5 页）")
                by_rank: dict[int, dict] = {}
                for entry in entries:
                    rank = entry.get("rank")
                    if isinstance(rank, int) and rank not in by_rank:
                        by_rank[rank] = entry
                snapshot["entries"] = [by_rank[k] for k in sorted(by_rank)]
                snapshot["page_errors"] = page_errors
                count = upsert_snapshot(conn, snapshot)
                if not count:
                    raise ValueError("快照没有有效条目")
                message = f"week {snapshot.get('week_date')}"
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
