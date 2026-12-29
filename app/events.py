"""Aggregate article-level news into deduplicated promo events.

The original design principle: marketing coverage should be consumed as
*events*, not as dozens of near-identical articles.  This module clusters
articles describing the same release / tour / deal within a 7-day window.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from typing import Any

from .db import now_iso
from .normalize import (
    EVENT_TYPES,
    classify_event,
    hash_key,
    mentions_sony,
    normalize_title,
    title_similarity,
)


def _loads(value: str | None, default: Any) -> Any:
    try:
        return json.loads(value) if value else default
    except (json.JSONDecodeError, TypeError):
        return default


def _day(value: str | None) -> str:
    return (value or "")[:10]


def _days_between(a: str, b: str) -> int:
    try:
        return abs((datetime.fromisoformat(a[:10]) - datetime.fromisoformat(b[:10])).days)
    except ValueError:
        return 999


def _artist_match(a: list[str], b: list[str]) -> bool:
    if not a or not b:
        return False
    for x in a:
        nx = normalize_title(x)
        if not nx:
            continue
        for y in b:
            ny = normalize_title(y)
            if nx and ny and (nx == ny or nx in ny or ny in nx):
                return True
    return False


def article_rows(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM articles ORDER BY published_at DESC, id DESC").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["artists"] = _loads(d.get("artists_json"), [])
        d["tags"] = _loads(d.get("tags_json"), [])
        out.append(d)
    return out


def rebuild_events(conn: sqlite3.Connection) -> int:
    """Recompute event clusters from all stored articles."""
    articles = article_rows(conn)
    clusters: list[dict[str, Any]] = []
    for art in articles:
        if art.get("event_type") == "knowledge":
            continue
        title = art.get("title", "")
        if not title:
            continue
        etype = art.get("event_type") or classify_event(title, art.get("summary", ""))
        matched: dict[str, Any] | None = None
        best = 0.0
        for c in clusters:
            if _days_between(c["event_date"], _day(art.get("published_at"))) > 7:
                continue
            same_type = c["event_type"] == etype
            loose_type = "other" in (c["event_type"], etype)
            if not (same_type or loose_type):
                continue
            sim = title_similarity(c["title"], title)
            artist_hit = _artist_match(c["artists"], art.get("artists", []))
            if sim >= 0.55 or (artist_hit and sim >= 0.3):
                if sim + (0.15 if artist_hit else 0) > best:
                    best = sim + (0.15 if artist_hit else 0)
                    matched = c
        if matched is None:
            matched = {
                "event_type": etype,
                "title": title,
                "event_date": _day(art.get("published_at")),
                "artists": list(art.get("artists", [])),
                "members": [],
                "official": False,
                "is_sony": False,
                "score": 0.0,
                "tags": set(),
            }
            clusters.append(matched)
        members = matched["members"]
        members.append(art)
        if len(art.get("artists", [])) > len(matched["artists"]):
            matched["artists"] = list(art.get("artists", []))
        matched["official"] = matched["official"] or art.get("source_kind") == "official"
        matched["is_sony"] = matched["is_sony"] or bool(art.get("is_sony")) or mentions_sony(
            art.get("title", "") + " " + art.get("summary", ""), art.get("company", ""), art.get("artists", [])
        )
        matched["score"] = max(matched["score"], float(art.get("score") or 0))
        matched["event_date"] = max(matched["event_date"], _day(art.get("published_at")))
        for t in art.get("tags", []):
            if t and t not in ("Chart", "Japan"):
                matched["tags"].add(t)
        # Prefer an official / SME headline as the canonical title.
        if art.get("source") == "sme_press" and not any(m.get("source") == "sme_press" for m in members[:-1]):
            matched["title"] = title
            matched["event_type"] = etype

    conn.execute("DELETE FROM event_articles")
    conn.execute("DELETE FROM events")
    now = now_iso()
    used_keys: set[str] = set()
    for c in clusters:
        members = sorted(
            c["members"],
            key=lambda a: (
                0 if a.get("source") == "sme_press" else 1,
                0 if a.get("source_kind") == "official" else 1,
                -(len(a.get("summary") or "") + len(a.get("body") or "")),
            ),
        )
        primary = members[0]
        summary = ""
        for m in members:
            if m.get("summary"):
                summary = m["summary"]
                break
        if not summary:
            for m in members:
                if m.get("body"):
                    summary = m["body"][:400]
                    break
        score = c["score"] + min(8.0, max(0, len(members) - 1) * 2.5) + (5.0 if (c["official"] and c["is_sony"]) else 0.0)
        base_key = "evt_" + hash_key(c["event_type"], normalize_title(c["title"])[:48], _day(c["event_date"])[:7])
        event_key = base_key
        suffix = 2
        while event_key in used_keys:
            event_key = f"{base_key}-{suffix}"
            suffix += 1
        used_keys.add(event_key)
        cur = conn.execute(
            """
            INSERT INTO events(event_key, event_type, title, artist, event_date, is_sony, official, primary_url,
                summary, summary_zh, analysis_json, score, article_count, created_at, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                event_key, c["event_type"], c["title"], (c["artists"][0] if c["artists"] else ""),
                c["event_date"], 1 if c["is_sony"] else 0, 1 if c["official"] else 0,
                primary.get("url", ""), summary[:1500], None, None, round(score, 2), len(members), now, now,
            ),
        )
        event_id = cur.lastrowid
        for m in members:
            conn.execute(
                "INSERT OR IGNORE INTO event_articles(event_id, article_id) VALUES(?,?)", (event_id, m["id"])
            )
    return len(clusters)


def events_with_sources(conn: sqlite3.Connection, *, sony: bool | None = None, limit: int = 120) -> list[dict[str, Any]]:
    sql = "SELECT * FROM events"
    params: list[Any] = []
    if sony is not None:
        sql += " WHERE is_sony = ?"
        params.append(1 if sony else 0)
    sql += " ORDER BY score DESC, event_date DESC LIMIT ?"
    params.append(limit)
    events = [dict(r) for r in conn.execute(sql, params).fetchall()]
    for ev in events:
        rows = conn.execute(
            """
            SELECT a.id, a.source, a.source_kind, a.url, a.title, a.summary, a.body, a.published_at,
                   a.artists_json, a.tags_json, a.company, a.is_sony, a.event_type, a.score
            FROM event_articles ea JOIN articles a ON a.id = ea.article_id
            WHERE ea.event_id = ? ORDER BY a.published_at DESC
            """,
            (ev["id"],),
        ).fetchall()
        sources = []
        for r in rows:
            d = dict(r)
            d["artists"] = _loads(d.pop("artists_json", "[]"), [])
            d["tags"] = _loads(d.pop("tags_json", "[]"), [])
            sources.append(d)
        ev["sources"] = sources
        ev["type_label"] = EVENT_TYPES.get(ev["event_type"], ev["event_type"])
        try:
            ev["analysis"] = json.loads(ev["analysis_json"]) if ev.get("analysis_json") else None
        except json.JSONDecodeError:
            ev["analysis"] = None
    return events


def recent_events(conn: sqlite3.Connection, days: int = 7, today: str | None = None) -> list[dict[str, Any]]:
    from datetime import date, timedelta

    today = today or date.today().isoformat()
    cutoff = (date.fromisoformat(today) - timedelta(days=days)).isoformat()
    rows = conn.execute(
        "SELECT * FROM events WHERE event_date >= ? ORDER BY score DESC", (cutoff,)
    ).fetchall()
    return [dict(r) for r in rows]
