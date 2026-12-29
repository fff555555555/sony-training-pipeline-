"""Fetch the tail page (rank 41+) of one Oricon chart on its own runner."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.sources.oricon import ORICON_CHARTS, fetch_tail


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: fetch_oricon_tail.py <code> <output.json>")
        return 2
    code, output = sys.argv[1], Path(sys.argv[2])
    cfg = ORICON_CHARTS.get(code, {})
    try:
        snapshot = fetch_tail(code, 5)
    except Exception as exc:  # noqa: BLE001 - the head artifact still keeps 40 entries
        snapshot = {
            "source": "oricon",
            "code": code,
            "name": cfg.get("name", ""),
            "week_date": "",
            "entries": [],
            "page_errors": [str(exc)],
            "partial": True,
            "page": 5,
        }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
    print(
        f"{code}: tail page 5 -> {len(snapshot.get('entries') or [])} entries, "
        f"week {snapshot.get('week_date')}, page_errors={len(snapshot.get('page_errors') or [])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
