"""Curated learning content: Japanese terms, knowledge cards, exercises."""

from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any

from .config import settings
from .db import get_meta
from .normalize import load_json

WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
WEEKDAY_TYPES = ["trend", "audience", "resource", "review", "trend", "audience", "weekly"]


def load_terms() -> list[dict[str, Any]]:
    data = load_json(settings.content_dir / "japanese_terms.json", {}) or {}
    return data.get("terms", [])


def load_knowledge() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    data = load_json(settings.content_dir / "knowledge_cards.json", {}) or {}
    return data.get("layers", []), data.get("cards", [])


def load_exercises() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    data = load_json(settings.content_dir / "exercises.json", {}) or {}
    return data.get("types", []), data.get("items", [])


def load_references() -> list[dict[str, Any]]:
    data = load_json(settings.content_dir / "reference_sources.json", {}) or {}
    return data.get("sources", [])


def load_metric_guide() -> dict[str, Any]:
    """Practical lookup guide for hard-to-find metrics (completion, tickets...)."""

    return load_json(settings.content_dir / "metric_guide.json", {}) or {}


def day_index(conn: sqlite3.Connection, date_str: str) -> int:
    start = get_meta(conn, "start_date") or date_str
    try:
        return max(0, (date.fromisoformat(date_str) - date.fromisoformat(start)).days)
    except ValueError:
        return 0


def progress_map(conn: sqlite3.Connection) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {"jp": {}, "knowledge": {}}
    for r in conn.execute("SELECT card_type, card_id, status FROM card_progress"):
        out.setdefault(r["card_type"], {})[r["card_id"]] = r["status"]
    return out


def pick_jp_card(conn: sqlite3.Connection, date_str: str, material_text: str) -> dict[str, Any] | None:
    terms = load_terms()
    if not terms:
        return None
    prog = progress_map(conn).get("jp", {})
    idx = day_index(conn, date_str)
    matched: list[tuple[float, dict[str, Any], str]] = []
    for i, t in enumerate(terms):
        best = 0.0
        hit = ""
        tokens = [t.get("term", "")] + list(t.get("aliases", []))
        for token in tokens:
            if token and len(token) >= 2 and token in material_text:
                score = 6.0 if token == t.get("term") else 4.0
                if prog.get(t.get("id")) == "learned":
                    score -= 1.0
                if score > best:
                    best, hit = score, token
        if best > 0:
            # tiny deterministic tie-breaker
            matched.append((best - i * 0.0001, t, hit))
    if matched:
        matched.sort(key=lambda x: -x[0])
        top = matched[: min(4, len(matched))]
        _, t, hit = top[idx % len(top)]
        card = dict(t)
        card["in_today"] = True
        card["hit_token"] = hit
        card["source_note"] = f"今日素材中出现了「{hit}」"
        return card
    unlearned = [t for i, t in enumerate(terms) if prog.get(t.get("id")) != "learned"] or terms
    card = dict(unlearned[idx % len(unlearned)])
    card["in_today"] = False
    card["hit_token"] = ""
    card["source_note"] = ""
    return card


def pick_knowledge_card(conn: sqlite3.Connection, date_str: str) -> dict[str, Any] | None:
    layers, cards = load_knowledge()
    if not cards:
        return None
    prog = progress_map(conn).get("knowledge", {})
    idx = day_index(conn, date_str)
    unlearned = [c for c in cards if prog.get(c.get("id")) != "learned"]
    pool = unlearned or cards
    card = dict(pool[idx % len(pool)])
    layer = next((l for l in layers if l.get("id") == card.get("layer")), None)
    card["layer_name"] = layer.get("name", f"第 {card.get('layer')} 层") if layer else f"第 {card.get('layer')} 层"
    card["layer_subtitle"] = layer.get("subtitle", "") if layer else ""
    card["learned"] = prog.get(card.get("id")) == "learned"
    return card


def pick_exercise(conn: sqlite3.Connection, date_str: str) -> dict[str, Any] | None:
    types, items = load_exercises()
    if not items:
        return None
    try:
        weekday = date.fromisoformat(date_str).weekday()
    except ValueError:
        weekday = 0
    type_id = WEEKDAY_TYPES[weekday]
    candidates = [i for i in items if i.get("type") == type_id] or items
    idx = day_index(conn, date_str)
    item = dict(candidates[(idx // 7 + weekday) % len(candidates)])
    tmeta = next((t for t in types if t.get("id") == item.get("type")), None)
    item["type_label"] = tmeta.get("label", item.get("type")) if tmeta else item.get("type")
    item["type_align"] = tmeta.get("align", "") if tmeta else ""
    item["weekday_label"] = WEEKDAY_LABELS[weekday]
    return item


def enrich_exercise(item: dict[str, Any], date_str: str) -> dict[str, Any]:
    """Attach type metadata / weekday label to an exercise loaded by id."""
    types, _ = load_exercises()
    out = dict(item)
    tmeta = next((t for t in types if t.get("id") == out.get("type")), None)
    out["type_label"] = tmeta.get("label", out.get("type")) if tmeta else out.get("type", "")
    out["type_align"] = tmeta.get("align", "") if tmeta else ""
    try:
        out["weekday_label"] = WEEKDAY_LABELS[date.fromisoformat(date_str).weekday()]
    except ValueError:
        out["weekday_label"] = ""
    return out


def find_term(term_id: str) -> dict[str, Any] | None:
    return next((t for t in load_terms() if t.get("id") == term_id), None)


def find_knowledge(card_id: str) -> dict[str, Any] | None:
    _, cards = load_knowledge()
    return next((c for c in cards if c.get("id") == card_id), None)


def find_exercise(ex_id: str) -> dict[str, Any] | None:
    _, items = load_exercises()
    return next((c for c in items if c.get("id") == ex_id), None)
