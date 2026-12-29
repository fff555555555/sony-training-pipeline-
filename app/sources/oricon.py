"""Oricon weekly chart collector.

Oricon serves pages in Shift_JIS (cp932).  The shared HTTP layer detects the
encoding from the Content-Type / meta tag, so parsing is safe even on a
mis-configured host.  Each weekly page only lists 10 entries; remaining ranks
live on ``/rank/{code}/w/{week}/p/{page}/`` and are fetched concurrently.
"""

from __future__ import annotations

import concurrent.futures
import re
import sqlite3
import threading
import time
from datetime import date
from typing import Any

from ..config import settings
from ..db import now_iso, record_run
from ..http import FetchError, fetch, save_raw
from ..normalize import clean_text, mentions_sony, parse_int, parse_number, strip_tags

ORICON_CHARTS: dict[str, dict[str, Any]] = {
    "js": {"name": "Oricon 周间单曲榜", "short": "单曲", "unit": "枚", "pages": 5},
    "ja": {"name": "Oricon 周间专辑榜", "short": "专辑", "unit": "枚", "pages": 5},
    "dis": {"name": "Oricon 周间数字单曲榜", "short": "数字单曲", "unit": "DL", "pages": 3},
    "st": {"name": "Oricon 周间流媒体榜", "short": "流媒体", "unit": "回", "pages": 3},
    "cos": {"name": "Oricon 周间合算单曲榜", "short": "合算单曲", "unit": "PT", "pages": 2},
    "coa": {"name": "Oricon 周间合算专辑榜", "short": "合算专辑", "unit": "PT", "pages": 2},
}
BASE_URL = "https://www.oricon.co.jp"
_IGNORE_ITEMS = {"CD", "ダウンロード", "ストリーミング", "ストリーミング再生", "DL"}
_RATE_LOCK = threading.Lock()
_LAST_REQUEST = [0.0]


def _throttle() -> None:
    """Keep Oricon requests gentle; the site rate-limits bursts with HTTP 429."""
    with _RATE_LOCK:
        wait = _LAST_REQUEST[0] + settings.oricon_min_interval - time.time()
        if wait > 0:
            time.sleep(wait)
        _LAST_REQUEST[0] = time.time()


def chart_url(code: str, week: str | None = None, page: int | None = None) -> str:
    if week:
        url = f"{BASE_URL}/rank/{code}/w/{week}/"
        if page and page > 1:
            url += f"p/{page}/"
        return url
    return f"{BASE_URL}/rank/{code}/w/"


def parse_date_jp(value: str) -> str:
    m = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", value or "")
    if not m:
        return ""
    return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"


def parse_entries(html_text: str, code: str) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    cfg = ORICON_CHARTS.get(code, {})
    for m in re.finditer(r'<section[^>]*class="box-rank-entry[^"]*"[^>]*>(.*?)</section>', html_text, re.S):
        block = m.group(1)
        num_m = re.search(r'<p class="num[^"]*"[^>]*>\s*(\d+)', block)
        title_m = re.search(r'<h2[^>]*class="[^"]*title[^"]*"[^>]*>(.*?)</h2>', block, re.S)
        name_m = re.search(r'<p[^>]*class="[^"]*\bname\b[^"]*"[^>]*>(.*?)</p>', block, re.S)
        if not (num_m and title_m):
            continue
        status_m = re.search(r'<p class="status[^"]*"[^>]*>\s*([^<]+?)\s*</p>', block)
        status = clean_text(status_m.group(1)) if status_m else ""
        list_m = re.search(r'<ul class="list">(.*?)</ul>', block, re.S)
        li_raw = re.findall(r"<li[^>]*>(.*?)</li>", list_m.group(1), re.S) if list_m else []
        release_date = None
        peak_rank = None
        points = None
        points_text = ""
        label = None
        for li in li_raw:
            txt = clean_text(strip_tags(li))
            if not txt or txt in _IGNORE_ITEMS:
                continue
            if txt.startswith(("発売日", "リリース日", "配信開始日")):
                release_date = parse_date_jp(txt.split("：", 1)[-1]) or None
            elif "推定売上枚数" in txt:
                points_text = "推定売上枚数"
                points = parse_number(txt.split("：", 1)[-1])
            elif "再生数" in txt:
                points_text = "再生数"
                points = parse_number(txt.split("：", 1)[-1])
            elif "ダウンロード数" in txt:
                points_text = "ダウンロード数"
                points = parse_number(txt.split("：", 1)[-1])
            elif "換算売上ポイント" in txt or "ポイント" in txt:
                points_text = "換算売上ポイント"
                points = parse_number(txt.split("：", 1)[-1])
            elif "最高順位" in txt:
                peak_rank = parse_int(txt.split("：", 1)[-1])
            elif "登場回数" in txt:
                pass
            elif "：" not in txt and ":" not in txt:
                tokens = set(txt.split())
                if not tokens or not tokens <= _IGNORE_ITEMS:
                    label = txt
        entries.append(
            {
                "rank": parse_int(num_m.group(1)),
                "title": clean_text(strip_tags(title_m.group(1))),
                "artist": clean_text(strip_tags(name_m.group(1))) if name_m else "",
                "last_rank": None,
                "peak_rank": peak_rank,
                "weeks_on_chart": None,
                "points": points,
                "points_text": points_text,
                "points_unit": cfg.get("unit"),
                "release_date": release_date,
                "label": label,
                "status": status or "",
            }
        )
    return entries


def parse_header(html_text: str, code: str) -> dict[str, str]:
    info: dict[str, str] = {}
    m = re.search(r"<title[^>]*>(.*?)</title>", html_text, re.S)
    title = clean_text(strip_tags(m.group(1))) if m else ""
    info["title"] = title
    pm = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*[〜～~]\s*(?:(\d{4})年)?\s*(\d{1,2})月\s*(\d{1,2})日", title)
    if pm:
        y1, m1, d1 = int(pm.group(1)), int(pm.group(2)), int(pm.group(3))
        y2 = int(pm.group(4)) if pm.group(4) else y1
        m2, d2 = int(pm.group(5)), int(pm.group(6))
        info["period_text"] = f"{y1}年{m1}月{d1}日–{y2}年{m2}月{d2}日"
    cm = re.search(rf"/rank/{re.escape(code)}/w/(\d{{4}}-\d{{2}}-\d{{2}})/", html_text)
    if cm:
        info["week_date"] = cm.group(1)
    else:
        dm = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日の週間", html_text)
        if dm:
            info["week_date"] = f"{int(dm.group(1)):04d}-{int(dm.group(2)):02d}-{int(dm.group(3)):02d}"
    return info


def _fetch_page(code: str, week: str | None, page: int) -> str:
    url = chart_url(code, week, page)
    _throttle()
    resp = fetch(url, timeout=30, retries=settings.oricon_retries)
    save_raw("oricon", resp.data)
    return resp.text


def fetch_chart(code: str, max_pages: int | None = None) -> dict[str, Any]:
    cfg = ORICON_CHARTS.get(code)
    if not cfg:
        raise FetchError(f"未知 Oricon 榜单代码：{code}")
    max_pages = max_pages or cfg.get("pages", 3)
    first_html = _fetch_page(code, None, 1)
    header = parse_header(first_html, code)
    week_date = header.get("week_date")
    if not week_date:
        raise FetchError(f"Oricon {code} 页面未找到周日期")
    entries = parse_entries(first_html, code)
    # Discover pagination from the first page.
    pages_found = {int(x) for x in re.findall(rf"/rank/{re.escape(code)}/w/{re.escape(week_date)}/p/(\d+)/", first_html)}
    last_page = min(max(pages_found) if pages_found else 1, max_pages)
    page_errors: list[str] = []
    if last_page > 1:
        with concurrent.futures.ThreadPoolExecutor(max_workers=settings.oricon_workers) as pool:
            futures = {pool.submit(_fetch_page, code, week_date, p): p for p in range(2, last_page + 1)}
            for fut in concurrent.futures.as_completed(futures):
                p = futures[fut]
                try:
                    entries.extend(parse_entries(fut.result(), code))
                except Exception as exc:  # noqa: BLE001
                    page_errors.append(f"p{p}: {exc}")
    # De-duplicate by rank and sort.
    by_rank: dict[int, dict[str, Any]] = {}
    for e in entries:
        if e.get("rank") and e["rank"] not in by_rank:
            by_rank[e["rank"]] = e
    sorted_entries = [by_rank[k] for k in sorted(by_rank)]
    return {
        "source": "oricon",
        "code": code,
        "name": cfg["name"],
        "week_date": week_date,
        "period_text": header.get("period_text", ""),
        "published_at": week_date,
        "url": chart_url(code, week_date),
        "entries": sorted_entries,
        "page_errors": page_errors,
    }


def fetch_tail(code: str, page: int = 5) -> dict[str, Any]:
    """Fetch one late page on a fresh runner.

    The first page is requested only to discover the week date and whether
    the requested page exists.  The tail page itself is a separate request,
    so a tail job makes at most two requests and stays below Oricon's
    per-IP burst limit.
    """
    cfg = ORICON_CHARTS.get(code)
    if not cfg:
        raise FetchError(f"未知 Oricon 榜单代码：{code}")
    first_html = _fetch_page(code, None, 1)
    header = parse_header(first_html, code)
    week_date = header.get("week_date")
    if not week_date:
        raise FetchError(f"Oricon {code} 页面未找到周日期")
    pages_found = {int(x) for x in re.findall(rf"/rank/{re.escape(code)}/w/{re.escape(week_date)}/p/(\d+)/", first_html)}
    last_page = max(pages_found) if pages_found else 1
    entries: list[dict[str, Any]] = []
    page_errors: list[str] = []
    if page <= last_page:
        try:
            entries = parse_entries(_fetch_page(code, week_date, page), code)
        except Exception as exc:  # noqa: BLE001
            page_errors.append(f"p{page}: {exc}")
    return {
        "source": "oricon",
        "code": code,
        "name": cfg["name"],
        "week_date": week_date,
        "period_text": header.get("period_text", ""),
        "published_at": week_date,
        "url": chart_url(code, week_date),
        "entries": entries,
        "page_errors": page_errors,
        "partial": True,
        "page": page,
    }


def _is_sony(entry: dict[str, Any]) -> bool:
    return mentions_sony(
        f"{entry.get('label', '')} {entry.get('artist', '')} {entry.get('title', '')}",
        company=entry.get("label", "") or "",
        artists=[entry.get("artist", "")],
    )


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
    codes = codes or settings.oricon_charts
    results: list[dict[str, Any]] = []
    for code in codes:
        started = now_iso()
        try:
            snap = fetch_chart(code, settings.oricon_pages)
            upsert_snapshot(conn, snap)
            conn.commit()
            msg = f"week {snap['week_date']}"
            if snap.get("page_errors"):
                msg += "; 部分分页失败: " + "; ".join(snap["page_errors"])[:300]
            record_run(conn, f"oricon:{code}", started, "ok", len(snap["entries"]), msg)
            results.append(
                {
                    "source": f"oricon:{code}", "status": "ok", "items": len(snap["entries"]),
                    "week_date": snap["week_date"], "message": msg if snap.get("page_errors") else "",
                }
            )
        except Exception as exc:  # noqa: BLE001
            conn.rollback()
            hint = ""
            if "timed out" in str(exc).lower() or "getaddrinfo" in str(exc).lower():
                hint = "（本机无法直连 Oricon 时，请开启 VPN，或在 GitHub Actions 等海外网络运行）"
            record_run(conn, f"oricon:{code}", started, "error", 0, str(exc) + hint)
            results.append({"source": f"oricon:{code}", "status": "error", "items": 0, "message": str(exc) + hint})
        conn.commit()
        time.sleep(settings.oricon_chart_pause)
    return results
