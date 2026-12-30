"""Achievement rules and real study-time tracking."""
from __future__ import annotations

import sqlite3
from datetime import date as date_cls, timedelta
from typing import Any

from .config import settings
from .db import now_iso

CATEGORIES = [
    ("start", "开始行动"),
    ("volume", "持续积累"),
    ("streak", "连续坚持"),
    ("time", "学习时长"),
]

ACHIEVEMENTS: list[dict[str, Any]] = [
    {"id": "first_checkin", "category": "start", "title": "第一次打卡", "description": "完成第一次每日打卡。", "metric": "checkins_total", "target": 1, "unit": "天", "icon": "勤"},
    {"id": "first_grade", "category": "start", "title": "第一次批改", "description": "完成第一次「批改 · 校准」。", "metric": "graded_total", "target": 1, "unit": "次", "icon": "批"},
    {"id": "first_fix", "category": "start", "title": "第一句改错", "description": "在批改反馈后写下第一句追加作答 / 改错。", "metric": "fixes_total", "target": 1, "unit": "条", "icon": "改"},
    {"id": "first_prediction", "category": "start", "title": "第一条预测", "description": "登记第一条可证伪预测。", "metric": "predictions_total", "target": 1, "unit": "条", "icon": "押"},
    {"id": "first_learned", "category": "start", "title": "第一张卡片", "description": "把第一张术语或知识卡标为已掌握。", "metric": "learned_total", "target": 1, "unit": "个", "icon": "知"},
    {"id": "practice_10", "category": "volume", "title": "练习留痕 10 条", "description": "累计保存 10 条非空练习或回答。", "metric": "practice_total", "target": 10, "unit": "条", "icon": "练"},
    {"id": "grades_5", "category": "volume", "title": "批改 5 次", "description": "累计完成 5 次批改。", "metric": "graded_total", "target": 5, "unit": "次", "icon": "评"},
    {"id": "fixes_5", "category": "volume", "title": "改错 5 句", "description": "累计写下 5 句追加作答 / 改错。", "metric": "fixes_total", "target": 5, "unit": "条", "icon": "修"},
    {"id": "predictions_3", "category": "volume", "title": "预测 3 条", "description": "累计登记 3 条可证伪预测。", "metric": "predictions_total", "target": 3, "unit": "条", "icon": "策"},
    {"id": "receipts_3", "category": "volume", "title": "回执 3 次", "description": "给 3 条预测写回事实回执。", "metric": "receipts_total", "target": 3, "unit": "次", "icon": "账"},
    {"id": "learned_10", "category": "volume", "title": "掌握 10 张", "description": "掌握 10 个术语或知识卡。", "metric": "learned_total", "target": 10, "unit": "个", "icon": "库"},
    {"id": "streak_3", "category": "streak", "title": "连续 3 天", "description": "连续 3 天完成每日打卡。", "metric": "longest_streak", "target": 3, "unit": "天", "icon": "续"},
    {"id": "streak_7", "category": "streak", "title": "连续 7 天", "description": "连续 7 天完成每日打卡。", "metric": "longest_streak", "target": 7, "unit": "天", "icon": "恒"},
    {"id": "study_days_7", "category": "streak", "title": "学习 7 天", "description": "在 7 个不同日期留下学习时长记录。", "metric": "study_days", "target": 7, "unit": "天", "icon": "日"},
    {"id": "study_30m", "category": "time", "title": "学习 30 分钟", "description": "累计真实学习 30 分钟。", "metric": "study_seconds", "target": 1800, "unit": "seconds", "icon": "时"},
    {"id": "study_day_25m", "category": "time", "title": "单日专注 25 分钟", "description": "任意一天累计学习达到 25 分钟。", "metric": "study_best_day_seconds", "target": 1500, "unit": "seconds", "icon": "专"},
    {"id": "study_3h", "category": "time", "title": "学习 3 小时", "description": "累计真实学习 3 小时。", "metric": "study_seconds", "target": 10800, "unit": "seconds", "icon": "刻"},
    {"id": "study_10h", "category": "time", "title": "学习 10 小时", "description": "累计真实学习 10 小时。", "metric": "study_seconds", "target": 36000, "unit": "seconds", "icon": "深"},
]


def _streak_stats(dates: set[str], today: str) -> tuple[int, int]:
    today_d = date_cls.fromisoformat(today)
    cursor = today_d if today in dates else today_d - timedelta(days=1)
    current = 0
    while cursor.isoformat() in dates:
        current += 1
        cursor -= timedelta(days=1)
    longest = 0
    run = 0
    prev: date_cls | None = None
    for ds in sorted(dates):
        d = date_cls.fromisoformat(ds)
        run = run + 1 if prev and (d - prev).days == 1 else 1
        longest = max(longest, run)
        prev = d
    return current, longest


def _duration_text(seconds: int) -> str:
    seconds = max(0, int(seconds or 0))
    if seconds <= 0:
        return "0 分钟"
    if seconds < 60:
        return f"{seconds} 秒"
    minutes = seconds // 60
    if minutes < 60:
        return f"{minutes} 分钟"
    hours, rem = divmod(minutes, 60)
    return f"{hours} 小时" if rem == 0 else f"{hours} 小时 {rem} 分钟"


def _progress_text(unit: str, value: int, target: int) -> str:
    if unit == "seconds":
        return f"{_duration_text(value)} / {_duration_text(target)}"
    return f"{value} / {target} {unit}"


def add_study_time(
    conn: sqlite3.Connection,
    seconds: Any,
    *,
    date_str: str | None = None,
    now: Any = None,
) -> int:
    """Add active study seconds for one day and return that day's total."""
    if isinstance(seconds, bool):
        raise ValueError("seconds 必须是 1–300 的整数")
    try:
        secs = int(seconds)
    except (TypeError, ValueError) as exc:
        raise ValueError("seconds 必须是 1–300 的整数") from exc
    if secs < 1 or secs > 300:
        raise ValueError("seconds 必须是 1–300 的整数")
    day = date_str or settings.today().isoformat()
    try:
        date_cls.fromisoformat(day)
    except ValueError as exc:
        raise ValueError("date 必须为 YYYY-MM-DD") from exc
    stamp = (now or settings.now()).isoformat()
    conn.execute(
        "INSERT INTO study_time(date, seconds, updated_at) VALUES(?,?,?) "
        "ON CONFLICT(date) DO UPDATE SET seconds=study_time.seconds+excluded.seconds, updated_at=excluded.updated_at",
        (day, secs, stamp),
    )
    conn.commit()
    row = conn.execute("SELECT seconds FROM study_time WHERE date=?", (day,)).fetchone()
    return int(row["seconds"] or 0) if row else 0


def build_achievements(conn: sqlite3.Connection, today: str | None = None) -> dict[str, Any]:
    """Compute all achievement progress from actual learning records."""
    today = today or settings.today().isoformat()
    checkin_dates = {r["date"] for r in conn.execute("SELECT date FROM checkins").fetchall()}
    current_streak, longest_streak = _streak_stats(checkin_dates, today)
    practice_total = int(conn.execute(
        "SELECT COUNT(*) n FROM practice_log WHERE TRIM(COALESCE(content,'')) <> ''"
    ).fetchone()["n"])
    graded_total = int(conn.execute(
        "SELECT COUNT(*) n FROM (SELECT MAX(id) AS id FROM answer_reviews GROUP BY date, kind)"
    ).fetchone()["n"])
    fixes_total = int(conn.execute(
        "SELECT COUNT(*) n FROM answer_reviews WHERE TRIM(COALESCE(fix_note,'')) <> ''"
    ).fetchone()["n"])
    predictions_total = int(conn.execute("SELECT COUNT(*) n FROM predictions").fetchone()["n"])
    receipts_total = int(conn.execute(
        "SELECT COUNT(*) n FROM predictions WHERE status <> 'open'"
    ).fetchone()["n"])
    learned_total = int(conn.execute(
        "SELECT COUNT(*) n FROM card_progress WHERE status='learned'"
    ).fetchone()["n"])
    study_by_day = {
        r["date"]: max(0, int(r["seconds"] or 0))
        for r in conn.execute("SELECT date, seconds FROM study_time").fetchall()
    }
    study_seconds = sum(study_by_day.values())
    study_days = sum(1 for seconds in study_by_day.values() if seconds > 0)
    study_best_day_seconds = max(study_by_day.values(), default=0)
    today_study_seconds = study_by_day.get(today, 0)
    metrics = {
        "checkins_total": len(checkin_dates),
        "current_streak": current_streak,
        "longest_streak": longest_streak,
        "practice_total": practice_total,
        "graded_total": graded_total,
        "fixes_total": fixes_total,
        "predictions_total": predictions_total,
        "receipts_total": receipts_total,
        "learned_total": learned_total,
        "study_days": study_days,
        "study_seconds": study_seconds,
        "study_best_day_seconds": study_best_day_seconds,
    }
    items: list[dict[str, Any]] = []
    for spec in ACHIEVEMENTS:
        value = int(metrics.get(spec["metric"], 0) or 0)
        target = int(spec["target"])
        unlocked = value >= target
        percent = 100 if unlocked else (min(99, int(value * 100 / target)) if target else 0)
        items.append({
            **spec,
            "value": value,
            "unlocked": unlocked,
            "percent": percent,
            "progress_label": _progress_text(spec["unit"], value, target),
        })
    categories = []
    for cid, label in CATEGORIES:
        cat_items = [x for x in items if x["category"] == cid]
        categories.append({
            "id": cid, "label": label, "items": cat_items,
            "unlocked": sum(1 for x in cat_items if x["unlocked"]),
            "total": len(cat_items),
        })
    unlocked_count = sum(1 for x in items if x["unlocked"])
    locked = [x for x in items if not x["unlocked"]]
    # Nearest locked achievement by progress percentage.
    next_achievement = max(locked, key=lambda x: x["percent"]) if locked else None
    total_count = len(items)
    summary = {
        "unlocked_count": unlocked_count,
        "total_count": total_count,
        "percent": int(unlocked_count * 100 / total_count) if total_count else 0,
        "total_study_seconds": study_seconds,
        "today_study_seconds": today_study_seconds,
        "study_days": study_days,
        "current_streak": current_streak,
        "longest_streak": longest_streak,
        "graded_total": graded_total,
        "fixes_total": fixes_total,
        "practice_total": practice_total,
        "predictions_total": predictions_total,
        "receipts_total": receipts_total,
        "learned_total": learned_total,
    }
    return {
        "available": True,
        "today": today,
        "generated_at": now_iso(),
        "summary": summary,
        "categories": categories,
        "next_achievement": next_achievement,
        "note": "学习时长只在站点页面前台、且 2 分钟内有点击 / 滚动 / 键盘 / 指针操作时累计，每 30 秒保存；从本版本上线后开始真实记录，不倒推过去的时间。",
    }
