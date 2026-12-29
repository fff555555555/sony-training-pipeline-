"""Billboard JAPAN chart collector (Hot 100 / Hot Albums)."""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from ..config import settings
from ..db import now_iso, record_run
from ..http import FetchError, fetch, save_raw
from ..normalize import (
    clean_text,
    mentions_sony,
    parse_int,
    parse_number,
    strip_tags,
)

CHART_NAMES = {
    "hot100": "Billboard Japan Hot 100",
    "hot_albums": "Billboard Japan Hot Albums",
}
CHART_URL = "https://www.billboard-japan.com/charts/detail?a={code}"


def _search(pattern: str, text: str, flags: int = re.S) -> str:
    m = re.search(pattern, text, flags)
    return m.group(1) if m else ""


def parse_chart_page(html_text: str, code: str) -> dict[str, Any]:
    """Parse one Billboard JAPAN chart page into a snapshot dict."""
    week_date = ""
    m = re.search(r"\[\s*(\d{4})/(\d{1,2})/(\d{1,2})\s*公開\]", html_text)
    if m:
        week_date = f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    period = ""
    m = re.search(r"集計期間[：:]\s*([^）\)<]+)", html_text)
    if m:
        period = clean_text(m.group(1))

    entries: list[dict[str, Any]] = []
    for rm in re.finditer(r'<tr class="rank(\d+)"[^>]*>(.*?)</tr>', html_text, re.S):
        row = rm.group(2)
        rank = parse_int(rm.group(1))
        title_m = re.search(r'class="musuc_title"[^>]*>(.*?)</p>', row, re.S)
        artist_m = re.search(r'class="artist_name"[^>]*>(.*?)</p>', row, re.S)
        title = clean_text(strip_tags(title_m.group(1))) if title_m else ""
        artist = clean_text(strip_tags(artist_m.group(1))) if artist_m else ""
        if not title and not artist:
            continue
        last_raw = _search(r'class="last"[^>]*>\s*前回[：:]\s*(.*?)</span>', row)
        last_rank = parse_int(last_raw) if re.search(r"\d", last_raw or "") else None
        weeks_raw = _search(r'class="charts_in"[^>]*>\s*チャートイン[：:]\s*(.*?)</span>', row)
        weeks = parse_int(weeks_raw)
        points = None
        points_label = ""
        extra_label = ""
        pm = re.search(
            r'<p class="score_point">(.*?)</p>\s*<p class="num">(.*?)</p>', row, re.S
        )
        if pm:
            points_label = clean_text(strip_tags(pm.group(1)))
            points = parse_number(pm.group(2))
        em = re.search(r'<p class="score_earn">(.*?)</p>', row, re.S)
        if em:
            extra_label = clean_text(strip_tags(em.group(1)))
        if last_rank is None and weeks == 1:
            status = "NEW"
        elif last_rank is None and (weeks or 0) > 1:
            status = "RE"
        else:
            status = ""
        entries.append(
            {
                "rank": rank,
                "title": title,
                "artist": artist,
                "last_rank": last_rank,
                "peak_rank": None,
                "weeks_on_chart": weeks,
                "points": points,
                "points_text": points_label or extra_label,
                "points_unit": "PT" if points is not None else "",
                "release_date": None,
                "label": None,
                "status": status,
            }
        )
    entries.sort(key=lambda e: e["rank"] or 9999)
    return {
        "source": "billboard_japan",
        "code": code,
        "name": CHART_NAMES.get(code, code),
        "week_date": week_date,
        "period_text": period,
        "published_at": week_date,
        "url": CHART_URL.format(code=code),
        "entries": entries,
    }


def fetch_chart(code: str) -> dict[str, Any]:
    url = CHART_URL.format(code=code)
    resp = fetch(url, timeout=30)
    save_raw("billboard_japan", resp.data)
    snapshot = parse_chart_page(resp.text, code)
    snapshot["url"] = resp.url
    if not snapshot["entries"]:
        raise FetchError(f"Billboard JAPAN {code} 页面解析为空（可能需要更新解析器）")
    return snapshot


def _is_sony(entry: dict[str, Any]) -> bool:
    return mentions_sony(entry.get("artist", "") + " " + entry.get("title", ""), artists=[entry.get("artist", "")])


def upsert_snapshot(conn: sqlite3.Connection, snapshot: dict[str, Any]) -> int | None:
    if not snapshot.get("week_date") or not snapshot.get("entries"):
        return None
    conn.execute(
        """
        INSERT INTO chart_snapshots(source, code, name, week_date, period_text, published_at, entry_count, url, fetched_at)
        VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(source, code, week_date) DO UPDATE SET
            name=excluded.name, period_text=excluded.period_text, published_at=excluded.published_at,
            entry_count=excluded.entry_count, url=excluded.url, fetched_at=excluded.fetched_at
        """,
        (
            snapshot["source"], snapshot["code"], snapshot["name"], snapshot["week_date"],
            snapshot.get("period_text"), snapshot.get("published_at"), len(snapshot["entries"]),
            snapshot.get("url"), now_iso(),
        ),
    )
    row = conn.execute(
        "SELECT id FROM chart_snapshots WHERE source=? AND code=? AND week_date=?",
        (snapshot["source"], snapshot["code"], snapshot["week_date"]),
    ).fetchone()
    snapshot_id = row["id"]
    conn.execute("DELETE FROM chart_entries WHERE snapshot_id=?", (snapshot_id,))
    for e in snapshot["entries"]:
        conn.execute(
            """
            INSERT INTO chart_entries(snapshot_id, source, code, week_date, rank, title, artist, last_rank, peak_rank,
                weeks_on_chart, points, points_text, points_unit, release_date, label, status, is_sony, raw_json)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                snapshot_id, snapshot["source"], snapshot["code"], snapshot["week_date"], e.get("rank"),
                e.get("title"), e.get("artist"), e.get("last_rank"), e.get("peak_rank"),
                e.get("weeks_on_chart"), e.get("points"), e.get("points_text"), e.get("points_unit"),
                e.get("release_date"), e.get("label"), e.get("status"), 1 if _is_sony(e) else 0,
                "{}",
            ),
        )
    return snapshot_id


def collect(conn: sqlite3.Connection, codes: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
    codes = codes or settings.billboard_charts
    results: list[dict[str, Any]] = []
    for code in codes:
        started = now_iso()
        try:
            snap = fetch_chart(code)
            upsert_snapshot(conn, snap)
            conn.commit()
            record_run(conn, f"billboard_japan:{code}", started, "ok", len(snap["entries"]), f"chart {snap['week_date']}")
            results.append({"source": f"billboard_japan:{code}", "status": "ok", "items": len(snap["entries"]), "week_date": snap["week_date"]})
        except Exception as exc:  # noqa: BLE001
            conn.rollback()
            record_run(conn, f"billboard_japan:{code}", started, "error", 0, str(exc))
            results.append({"source": f"billboard_japan:{code}", "status": "error", "items": 0, "message": str(exc)})
        conn.commit()
    return results
