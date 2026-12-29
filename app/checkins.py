"""Daily check-in ledger with streak and activity summaries."""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from .config import settings
from .db import now_iso

WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]


def _validate_date(date_str: str) -> str:
    try:
        date.fromisoformat(date_str)
    except (ValueError, TypeError):
        raise ValueError("date 必须为 YYYY-MM-DD")
    return date_str


def check_in(
    conn: sqlite3.Connection,
    date_str: str | None = None,
    note: str = "",
    source: str = "manual",
    now: datetime | None = None,
) -> dict[str, Any]:
    """Create or update one day's check-in. The first check-in time is preserved."""
    today = settings.today().isoformat()
    date_str = _validate_date(date_str or today)
    if date_str > today:
        raise ValueError("不能为未来日期打卡")
    note = str(note or "").strip()[:500]
    now = now or settings.now()
    existing = conn.execute("SELECT * FROM checkins WHERE date=?", (date_str,)).fetchone()
    if existing:
        conn.execute(
            "UPDATE checkins SET note=?, source=?, updated_at=? WHERE date=?",
            (note, source, now.isoformat(), date_str),
        )
    else:
        conn.execute(
            "INSERT INTO checkins(date, checked_at, note, source, updated_at) VALUES(?,?,?,?,?)",
            (date_str, now.isoformat(), note, source, now.isoformat()),
        )
    conn.commit()
    row = conn.execute("SELECT * FROM checkins WHERE date=?", (date_str,)).fetchone()
    return dict(row) if row else {}


def undo(conn: sqlite3.Connection, date_str: str | None = None) -> bool:
    today = settings.today().isoformat()
    date_str = _validate_date(date_str or today)
    if date_str > today:
        raise ValueError("未来日期不存在打卡记录")
    cur = conn.execute("DELETE FROM checkins WHERE date=?", (date_str,))
    conn.commit()
    return cur.rowcount > 0


def _summary(conn: sqlite3.Connection, date_str: str) -> dict[str, Any]:
    practice_rows = conn.execute(
        "SELECT kind, COUNT(*) n FROM practice_log WHERE date=? AND TRIM(COALESCE(content,'')) <> '' GROUP BY kind ORDER BY kind",
        (date_str,),
    ).fetchall()
    prediction_count = conn.execute(
        "SELECT COUNT(*) n FROM predictions WHERE created_date=?", (date_str,)
    ).fetchone()["n"]
    receipt_count = conn.execute(
        "SELECT COUNT(*) n FROM prediction_callbacks WHERE date=? AND (kind='resolution' OR kind LIKE 'horizon_resolution:%')",
        (date_str,),
    ).fetchone()["n"]
    horizon_count = conn.execute(
        "SELECT COUNT(*) n FROM prediction_callbacks WHERE date=? AND kind LIKE 'horizon_resolution:%'",
        (date_str,),
    ).fetchone()["n"]
    learned_count = conn.execute(
        "SELECT COUNT(*) n FROM card_progress WHERE substr(updated_at,1,10)=?", (date_str,)
    ).fetchone()["n"]
    practice_count = sum(r["n"] for r in practice_rows)
    return {
        "practice_count": practice_count,
        "practice_kinds": [{"kind": r["kind"], "count": r["n"]} for r in practice_rows],
        "prediction_count": prediction_count,
        "receipt_count": receipt_count,
        "horizon_count": horizon_count,
        "learned_count": learned_count,
        "activity_count": practice_count + prediction_count + receipt_count + learned_count,
    }


def _streak_stats(dates: set[str], today: str) -> tuple[int, int, bool]:
    today_d = date.fromisoformat(today)
    checked_today = today in dates
    # A streak remains "active" through the day after the last check-in.
    cursor = today_d if checked_today else today_d - timedelta(days=1)
    current = 0
    while cursor.isoformat() in dates:
        current += 1
        cursor -= timedelta(days=1)
    longest = 0
    run = 0
    prev: date | None = None
    for ds in sorted(dates):
        d = date.fromisoformat(ds)
        if prev and (d - prev).days == 1:
            run += 1
        else:
            run = 1
        longest = max(longest, run)
        prev = d
    return current, longest, checked_today


def ledger(conn: sqlite3.Connection, today: str | None = None) -> dict[str, Any]:
    today = today or settings.today().isoformat()
    rows = [dict(r) for r in conn.execute("SELECT * FROM checkins ORDER BY date DESC").fetchall()]
    checked = {r["date"] for r in rows}
    current, longest, checked_today = _streak_stats(checked, today)
    today_d = date.fromisoformat(today)
    for r in rows:
        r["summary"] = _summary(conn, r["date"])
        r["weekday"] = WEEKDAYS[date.fromisoformat(r["date"]).weekday()]
    last7 = []
    for offset in range(6, -1, -1):
        d = today_d - timedelta(days=offset)
        ds = d.isoformat()
        last7.append({
            "date": ds, "day": d.day, "weekday": WEEKDAYS[d.weekday()],
            "checked": ds in checked, "is_today": ds == today,
        })
    # 12-week heatmap: 12 columns of Monday→Sunday.
    monday = today_d - timedelta(days=today_d.weekday())
    start = monday - timedelta(weeks=11)
    calendar = []
    for i in range(84):
        d = start + timedelta(days=i)
        ds = d.isoformat()
        calendar.append({
            "date": ds, "day": d.day, "weekday": WEEKDAYS[d.weekday()],
            "checked": ds in checked, "is_today": ds == today, "future": ds > today,
        })
    months = sorted({r["date"][:7] for r in rows}, reverse=True)
    month_counts = {m: sum(1 for r in rows if r["date"][:7] == m) for m in months}
    today_row = next((r for r in rows if r["date"] == today), None)
    return {
        "available": True,
        "today": today,
        "checked_today": checked_today,
        "today_note": today_row["note"] if today_row else "",
        "today_checked_at": today_row["checked_at"] if today_row else "",
        "current_streak": current,
        "longest_streak": longest,
        "total": len(rows),
        "this_month": sum(1 for r in rows if r["date"][:7] == today[:7]),
        "month_key": today[:7],
        "days": rows,
        "last7": last7,
        "calendar": calendar,
        "months": months,
        "month_counts": month_counts,
        "today_summary": _summary(conn, today),
        "generated_at": now_iso(),
    }
