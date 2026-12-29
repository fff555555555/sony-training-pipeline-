"""Build the fully static, offline-capable web magazine into ``site/``."""

from __future__ import annotations

import json
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

from . import __version__, checkins, coaching, library, predictions
from .chart_training import build_chart_training
from .config import settings
from .db import now_iso
from .digest import ANATOMY_FALLBACK, CHART_SHORT, GENERIC_QUESTIONS, KIND_WHY, _sony_radar
from .events import events_with_sources
from .normalize import EVENT_TYPES, normalize_title, notification_music_category, source_display
from .signals import signal_candidates
from .weekly import latest_weekly
from .outputs import SUPPLY_CHAIN, industry_map, load_output_templates

CHART_ORDER = [
    ("billboard_japan", "hot100"), ("billboard_japan", "hot_albums"),
    ("oricon", "js"), ("oricon", "ja"), ("oricon", "dis"), ("oricon", "st"),
    ("oricon", "cos"), ("oricon", "coa"),
]
SOURCE_LABELS = {
    "billboard_japan": "Billboard JAPAN 榜单",
    "oricon": "ORICON 周榜",
    "billboard_news": "Billboard JAPAN Daily News",
    "sme_press": "Sony Music 官方新闻稿",
    "prtimes": "PR TIMES（索尼过滤）",
    "cocotame": "Cocotame 官方媒体",
}


def _rows(conn: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


def _charts(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    snaps = _rows(
        conn,
        """
        SELECT s.* FROM chart_snapshots s
        JOIN (SELECT source, code, MAX(week_date) wd FROM chart_snapshots GROUP BY source, code) m
          ON m.source=s.source AND m.code=s.code AND m.wd=s.week_date
        """,
    )
    by_key = {(s["source"], s["code"]): s for s in snaps}
    out = []
    for key in CHART_ORDER:
        if key not in by_key:
            continue
        s = by_key[key]
        entries = _rows(conn, "SELECT * FROM chart_entries WHERE snapshot_id=? ORDER BY rank", (s["id"],))
        prev = conn.execute(
            "SELECT * FROM chart_snapshots WHERE source=? AND code=? AND week_date < ? ORDER BY week_date DESC LIMIT 1",
            (s["source"], s["code"], s["week_date"]),
        ).fetchone()
        prev_map: dict[str, dict[str, Any]] = {}
        if prev:
            for e in _rows(conn, "SELECT * FROM chart_entries WHERE snapshot_id=? ", (prev["id"],)):
                prev_map[normalize_title(e["title"]) + "|" + normalize_title(e["artist"])] = e
        out_entries = []
        for e in entries:
            p = prev_map.get(normalize_title(e["title"]) + "|" + normalize_title(e["artist"]))
            prev_rank = e.get("last_rank")
            if prev_rank is None and p:
                prev_rank = p.get("rank")
            delta = (prev_rank - e["rank"]) if (prev_rank is not None and e.get("rank") is not None) else None
            status = e.get("status") or ""
            if status == "NEW" or (p is None and e.get("weeks_on_chart") == 1):
                movement = "new"
            elif status == "RE":
                movement = "re"
            elif delta is not None and delta > 0:
                movement = "up"
            elif delta is not None and delta < 0:
                movement = "down"
            elif delta == 0:
                movement = "stay"
            else:
                movement = status.lower() if status else ""
            out_entries.append(
                {
                    "rank": e["rank"], "title": e["title"], "artist": e["artist"],
                    "points": e["points"], "points_text": e.get("points_text") or "",
                    "points_unit": e.get("points_unit") or "", "last_rank": prev_rank, "delta": delta,
                    "peak_rank": e.get("peak_rank"), "weeks_on_chart": e.get("weeks_on_chart"),
                    "release_date": e.get("release_date"), "label": e.get("label"),
                    "status": status, "movement": movement, "is_sony": bool(e.get("is_sony")),
                }
            )
        out.append(
            {
                "key": f"{s['source']}:{s['code']}", "source": s["source"], "code": s["code"],
                "name": s["name"], "short": CHART_SHORT.get(key, s["name"]),
                "week_date": s["week_date"], "period_text": s.get("period_text") or "",
                "published_at": s.get("published_at") or "", "entry_count": len(out_entries),
                "url": s.get("url") or "", "entries": out_entries,
            }
        )
    return out


def _events(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    events = events_with_sources(conn, limit=140)
    out = []
    for ev in events:
        etype = ev.get("event_type") or "other"
        sources = []
        for s in ev.get("sources", []):
            sources.append(
                {
                    "source": s.get("source"), "name": source_display(s.get("source", "")),
                    "source_kind": s.get("source_kind", "media"), "url": s.get("url", ""),
                    "title": s.get("title", ""), "published_at": s.get("published_at", ""),
                    "summary": (s.get("summary") or "")[:400],
                }
            )
        out.append(
            {
                "id": ev["id"], "event_type": etype, "type_label": EVENT_TYPES.get(etype, etype),
                "title": ev["title"], "artist": ev.get("artist") or "", "event_date": ev.get("event_date") or "",
                "is_sony": bool(ev.get("is_sony")), "official": bool(ev.get("official")),
                "score": ev.get("score"), "article_count": ev.get("article_count", 1),
                "summary": (ev.get("summary") or "")[:600], "url": ev.get("primary_url") or "",
                "sources": sources,
                "anatomy": ANATOMY_FALLBACK.get(etype, ANATOMY_FALLBACK["other"]),
                "questions": GENERIC_QUESTIONS,
                "map_position": industry_map(etype),
            }
        )
    return out


def _notifications(conn: sqlite3.Connection, limit: int = 12) -> list[dict[str, Any]]:
    """Short, freshly-published flashes for the site notification centre."""
    events = events_with_sources(conn, limit=400)
    items: list[dict[str, Any]] = []
    for ev in events:
        if ev.get("event_type") == "knowledge":
            continue
        sources = ev.get("sources") or []
        pub = ""
        for s in sources:
            p = s.get("published_at") or ""
            if p and p > pub:
                pub = p
        if not pub:
            pub = (ev.get("event_date") or "") + "T00:00:00+09:00"
        if not pub or pub.startswith("T"):
            continue
        primary = next((s for s in sources if (s.get("published_at") or "") == pub), sources[0] if sources else {})
        summary = " ".join((ev.get("summary") or primary.get("summary") or "").split())
        source = primary.get("source", "")
        music_category = notification_music_category(ev.get("event_type"), ev.get("title") or "", source)
        if not music_category:
            continue
        items.append(
            {
                "id": f"ev-{ev.get('id')}",
                "title": ev.get("title", ""),
                "summary": summary[:90],
                "url": primary.get("url") or ev.get("primary_url") or "",
                "source": source,
                "source_name": source_display(primary.get("source", "")),
                "source_kind": primary.get("source_kind", "media"),
                "published_at": pub,
                "event_type": ev.get("event_type", "other"),
                "type_label": EVENT_TYPES.get(ev.get("event_type"), ev.get("event_type")),
                "music": True,
                "music_category": music_category,
                "is_sony": bool(ev.get("is_sony")),
                "score": ev.get("score") or 0,
            }
        )

    def _ts(item: dict[str, Any]) -> float:
        try:
            return datetime.fromisoformat(item["published_at"]).timestamp()
        except ValueError:
            return 0.0

    items.sort(key=lambda x: (-_ts(x), -(x.get("score") or 0)))
    return items[:limit]


def _sources(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = _rows(
        conn,
        """
        SELECT r.* FROM source_runs r
        JOIN (SELECT source, MAX(id) mid FROM source_runs GROUP BY source) m ON m.mid = r.id
        ORDER BY r.source
        """,
    )
    out = []
    for r in rows:
        src = r["source"]
        base = src.split(":")[0]
        label = SOURCE_LABELS.get(base, base) + (f" · {src.split(':', 1)[1]}" if ":" in src else "")
        out.append(
            {
                "source": src, "label": label, "status": r["status"], "items": r["items"],
                "finished_at": r["finished_at"], "message": r.get("message") or "",
            }
        )
    return out


def _latest_digests(conn: sqlite3.Connection, limit: int = 31) -> list[dict[str, Any]]:
    out = []
    for r in conn.execute("SELECT date, issue_no, title, payload_json, markdown, generated_at, pushed_at FROM digests ORDER BY date DESC LIMIT ?", (limit,)):
        try:
            payload = json.loads(r["payload_json"] or "{}")
        except json.JSONDecodeError:
            payload = {}
        out.append(
            {
                "date": r["date"], "issue_no": r["issue_no"], "title": r["title"],
                "payload": payload, "markdown": r["markdown"] or "",
                "generated_at": r["generated_at"] or "", "pushed_at": r["pushed_at"] or "",
            }
        )
    return out


def collect_site_data(conn: sqlite3.Connection) -> dict[str, Any]:
    digests = _latest_digests(conn, limit=31)
    latest = digests[0] if digests else None
    payload = latest["payload"] if latest else {}
    charts = _charts(conn)
    reviews = coaching.latest_reviews(conn)
    metric_guide = library.load_metric_guide()
    output_templates = load_output_templates()
    layers, kcards = library.load_knowledge()
    ex_types, ex_items = library.load_exercises()
    terms = library.load_terms()
    progress = library.progress_map(conn)
    for t in terms:
        t["learned"] = progress.get("jp", {}).get(t.get("id")) == "learned"
    layer_map = {l.get("id"): l.get("name") for l in layers}
    for c in kcards:
        c["layer_name"] = layer_map.get(c.get("layer"), f"第 {c.get('layer')} 层")
        c["learned"] = progress.get("knowledge", {}).get(c.get("id")) == "learned"
    for it in ex_items:
        tm = next((t for t in ex_types if t.get("id") == it.get("type")), None)
        it["type_label"] = tm.get("label", it.get("type")) if tm else it.get("type", "")
        it["type_align"] = tm.get("align", "") if tm else ""
    logs = []
    for r in conn.execute("SELECT date, kind, prompt, content, meta_json, updated_at FROM practice_log ORDER BY date DESC, kind"):
        try:
            meta = json.loads(r["meta_json"] or "{}")
        except (json.JSONDecodeError, TypeError):
            meta = {}
        logs.append({"date": r["date"], "kind": r["kind"], "prompt": r["prompt"], "content": r["content"], "meta": meta, "updated_at": r["updated_at"]})
    signals = signal_candidates(conn)[:20]
    for s in signals:
        s["why_it_matters"] = KIND_WHY.get(s.get("kind"), "")
    weekly = latest_weekly(conn)
    ledger = predictions.site_ledger(conn, settings.today().isoformat())
    checkin_ledger = checkins.ledger(conn, settings.today().isoformat())
    public_mode = bool(settings.public_site)
    if public_mode:
        # Never publish personal training logs / guesses in a hosted (public) build.
        progress = {"jp": {}, "knowledge": {}}
        logs = []
        reviews = []
        # The prediction ledger is a personal judgment record. In a hosted
        # public build, publish only the structure labels needed by the UI.
        ledger = {
            "available": False,
            "items": [], "callbacks": [], "due": [], "horizon_due": [],
            "months": [], "calibrations": {}, "stats": {},
            "categories": predictions.CATEGORIES, "status_labels": predictions.STATUS_LABELS,
            "basis_tags": predictions.BASIS_TAGS, "chart_keys": predictions.CHART_KEYS,
            "chart_labels": predictions.CHART_LABELS,
            "layers": predictions.LAYERS, "stances": predictions.STANCES,
            "evidence_grades": predictions.EVIDENCE_GRADES,
            "generated_at": now_iso(),
        }
        checkin_ledger = {"available": False, "days": [], "last7": [], "calendar": [], "months": [], "month_counts": {}}
        for t in terms:
            t["learned"] = False
        for c in kcards:
            c["learned"] = False
        for d in digests:
            p = d.get("payload") or {}
            rv = p.get("review")
            if isinstance(rv, dict):
                rv["user_guess"] = ""
            # Prediction receipts and due lists are personal judgment records;
            # never ship them in a hosted public build.
            p["prediction_callbacks"] = []
            p["prediction_due"] = []
            p["prediction_horizon_due"] = []
            # The pre-rendered Markdown embeds the same personal answers and
            # receipts; the public site renders from structured fields instead.
            p["markdown"] = ""
            yc = p.get("yesterday_check")
            if isinstance(yc, dict):
                yc["answer"] = ""
                yc["has_answer"] = False
            # keep the latest digest payload consistent with the sanitised list
        if latest is not None:
            payload = latest["payload"]
        if isinstance(weekly, dict):
            weekly = json.loads(json.dumps(weekly, ensure_ascii=False))
            weekly["practice_stats"] = {"total": 0, "days_active": 0, "entries": []}
            weekly["markdown"] = ""
            for key in ("learned_jp", "learned_knowledge"):
                # these are curriculum selections, not personal data; keep
                pass
    readiness = settings.readiness()
    meta = {
        "app_name": "企划训练场",
        "app_name_jp": "企画訓練場",
        "app_name_en": "A&R FIELD NOTES",
        "tagline": "以索尼音乐企划部为目标的每日训练管道",
        "version": __version__,
        "generated_at": now_iso(),
        "today": settings.today().isoformat(),
        "latest_date": latest["date"] if latest else settings.today().isoformat(),
        "issue_no": latest.get("issue_no") if latest else 0,
        "generator": payload.get("generator", ""),
        "model": payload.get("model", ""),
        "readiness": readiness,
        "public_mode": public_mode,
        "disclaimer": "独立个人学习项目，与索尼音乐娱乐（Sony Music Entertainment）无隶属关系。所有新闻、榜单与商标归原权利人；站内摘要与训练内容仅供个人学习。",
    }
    return {
        "meta": meta,
        "digest": payload,
        "digests": [
            {
                "date": d["date"], "issue_no": d["issue_no"], "title": d["title"],
                "chart_headline": (d["payload"].get("chart_signal") or {}).get("headline", ""),
                "sony_title": (d["payload"].get("sony_event") or {}).get("title_zh") or (d["payload"].get("sony_event") or {}).get("title_jp", ""),
                "payload": d["payload"],
            }
            for d in digests
        ],
        "charts": charts,
        "chart_training": build_chart_training(charts),
        "metric_guide": metric_guide,
        "output_templates": output_templates,
        "events": _events(conn),
        "signals": signals,
        "notifications": _notifications(conn),
        "library": {
            "jp_terms": terms, "knowledge_cards": kcards, "knowledge_layers": layers,
            "exercises": ex_items, "exercise_types": ex_types, "references": library.load_references(),
            "supply_chain": SUPPLY_CHAIN,
        },
        "progress": progress,
        "practice_log": logs,
        "answer_reviews": reviews,
        "weekly": weekly,
        "prediction_ledger": ledger,
        "checkin_ledger": checkin_ledger,
        "sources": _sources(conn),
        "sony_radar": payload.get("sony_radar") or _sony_radar(conn),
        "stats": payload.get("stats") or {},
    }


def build_site(conn: sqlite3.Connection) -> Path:
    settings.ensure_dirs()
    site = settings.site_dir
    assets = site / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    data = collect_site_data(conn)
    data_json = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (site / "data.json").write_text(data_json, encoding="utf-8")
    # Escape closing script tags for the JS embed.
    (assets / "data.js").write_text("window.__SITE_DATA__ = " + data_json.replace("</", "<\\/") + ";\n", encoding="utf-8")
    # Copy template & web assets
    template = settings.template_dir / "index.html"
    if template.exists():
        shutil.copyfile(template, site / "index.html")
    else:
        (site / "index.html").write_text("<!doctype html><meta charset='utf-8'><title>企划训练场</title><div id='app'>缺少模板</div><script src='assets/data.js'></script>", encoding="utf-8")
    for name in ("styles.css", "app.js"):
        src = settings.web_dir / name
        if src.exists():
            shutil.copyfile(src, assets / name)
    # Static extras for hosting convenience
    (site / ".nojekyll").write_text("", encoding="utf-8")
    (site / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")
    return site


if __name__ == "__main__":
    from .db import connect

    c = connect()
    try:
        print(build_site(c))
    finally:
        c.close()
