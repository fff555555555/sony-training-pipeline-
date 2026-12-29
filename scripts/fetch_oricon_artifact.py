"""Fetch one Oricon chart in an isolated GitHub Actions job and save a JSON artifact."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.config import settings
from app.sources.oricon import fetch_chart


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: fetch_oricon_artifact.py <code> <output.json>")
        return 2
    code, output = sys.argv[1], Path(sys.argv[2])
    snapshot = fetch_chart(code, settings.oricon_pages)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
    print(f"{code}: {len(snapshot.get('entries') or [])} entries, week {snapshot.get('week_date')}, page_errors={len(snapshot.get('page_errors') or [])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
