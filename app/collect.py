"""Collection orchestrator."""

from __future__ import annotations

import sqlite3
import time
from typing import Any

from .config import settings
from .db import get_meta, init_db, now_iso, set_meta
from .sources import billboard, news, oricon


def run_collect(conn: sqlite3.Connection, *, skip_news: bool = False) -> list[dict[str, Any]]:
    settings.ensure_dirs()
    results: list[dict[str, Any]] = []
    t0 = time.time()
    results += billboard.collect(conn)
    results += oricon.collect(conn)
    if not skip_news:
        results += news.collect_all_news(conn)
    set_meta(conn, "last_collect_at", now_iso())
    set_meta(conn, "last_collect_seconds", round(time.time() - t0, 1))
    conn.commit()
    return results


def main() -> None:
    init_db()
    from .db import connect

    conn = connect()
    try:
        results = run_collect(conn)
        for r in results:
            print(f"[{r['status']}] {r['source']}: {r.get('items', 0)} items {r.get('message', '')}")
    finally:
        conn.close()


if __name__ == "__main__":
    main()

