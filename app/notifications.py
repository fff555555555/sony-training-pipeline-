"""Music notification feed: one-sentence summaries and deep-dive marks.

Summaries are generated in a daily batch and cached, so opening the site never
triggers repeated LLM calls.  Classification and fallback text are deterministic.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime
from typing import Any

from . import ai
from .config import settings
from .db import now_iso
from .events import events_with_sources
from .normalize import EVENT_TYPES, notification_music_category, source_display

log = logging.getLogger("sony.notifications")

DEEP_KEYWORDS = (
    "聴かれ方", "インタビュー", "特集", "分析", "考察", "検証", "解剖", "レポート",
    "年鑑", "振り返", "データで", "データから", "読み解", "対談", "座談会", "コラム",
    "なぜ", "背景", "構造", "徹底", "深掘", "連載", "シリーズ", "ヒットの", "チャート分析",
)
DEEP_SOURCES = {"cocotame"}
DEEP_BRACKET_RE = re.compile(r"[＜<][^＞>]{0,60}(聴かれ方|特集|インタビュー|コラム|分析|レポート|連載)[^＞>]{0,60}[＞>]")

SUMMARY_SYSTEM = (
    "你是日本音乐媒体的中文编辑，擅长把日文音乐新闻压缩成一句可扫读的中文摘要。"
    "只依据给定的标题与摘要，不得编造事实、数字、日期、人物或作品名；保留艺人、作品名与关键动作；"
    "每条摘要控制在 25–45 个汉字，不使用「据悉」「据报道」「本文」等空话，不把推测写成事实。"
    "如果摘要里没有足够信息，就只写标题中能确认的动作。只输出 JSON。"
)


def _clean(text: Any, limit: int = 300) -> str:
    return " ".join(str(text or "").split())[:limit]


def _first_sentence(text: Any, limit: int = 90) -> str:
    value = " ".join(str(text or "").split())
    if not value:
        return ""
    # Only split on the Japanese full stop: '!' / '?' can appear inside names
    # such as "M!LK" or "盛れ！ミ・アモーレ".
    parts = re.split(r"(?<=。)\s*", value, maxsplit=1)
    sentence = parts[0] if parts and parts[0] else value
    if len(sentence) > limit:
        sentence = sentence[:limit].rstrip() + "…"
    return sentence


def _fallback_one_line(item: dict[str, Any]) -> str:
    text = _first_sentence(item.get("summary") or "", 100)
    return text or _clean(item.get("title"), 100)


def classify_deep(title: Any, summary: Any, source: Any = "", event_type: Any = "") -> tuple[bool, str]:
    """Rule-based, explainable deep-dive / analysis detection."""

    # Use the title for keyword rules.  Summaries can contain incidental words
    # like "振り返る" in an otherwise ordinary announcement.
    text = str(title or "")
    reasons: list[str] = []
    if str(source or "") in DEEP_SOURCES:
        reasons.append("官方媒体/专栏")
    bracket = DEEP_BRACKET_RE.search(text)
    if bracket:
        reasons.append(f"专题：{bracket.group(1)}")
    matched = [kw for kw in DEEP_KEYWORDS if kw in text]
    if matched:
        reasons.append("关键词：" + "、".join(matched[:3]))
    unique: list[str] = []
    for reason in reasons:
        if reason not in unique:
            unique.append(reason)
    return bool(unique), "；".join(unique)[:120]


def _cache_key(title: Any, summary: Any, source: Any) -> str:
    raw = f"{title or ''}\n{summary or ''}\n{source or ''}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:20]


def _collect_items(conn: Any, limit: int = 400) -> list[dict[str, Any]]:
    events = events_with_sources(conn, limit=limit)
    items: list[dict[str, Any]] = []
    for ev in events:
        if ev.get("event_type") == "knowledge":
            continue
        sources = ev.get("sources") or []
        pub = ""
        for src in sources:
            p = src.get("published_at") or ""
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
                "summary": summary[:500],
                "url": primary.get("url") or ev.get("primary_url") or "",
                "source": source,
                "source_name": source_display(source),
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
        except (ValueError, TypeError):
            return 0.0

    items.sort(key=lambda x: (-_ts(x), -(x.get("score") or 0)))
    return items


def _cached(conn: Any, key: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM notification_cache WHERE cache_key=?", (key,)).fetchone()
    return dict(row) if row else None


def _attach_summary(item: dict[str, Any], row: dict[str, Any] | None) -> dict[str, Any]:
    if row and row.get("one_line"):
        item["one_line"] = row["one_line"]
        item["summary_generator"] = row.get("generator") or "rule"
        item["summary_model"] = row.get("model") or ""
    else:
        item["one_line"] = _fallback_one_line(item)
        item["summary_generator"] = "rule"
        item["summary_model"] = ""
    return item


def build_notifications(conn: Any, limit: int = 12) -> list[dict[str, Any]]:
    """Read-only feed for the site builder: uses cache, never calls an LLM."""

    items = _collect_items(conn, limit=400)[:limit]
    for item in items:
        key = _cache_key(item["title"], item.get("summary"), item.get("source"))
        deep, reason = classify_deep(item["title"], item.get("summary"), item.get("source"), item.get("event_type"))
        item["is_deep"] = deep
        item["deep_reason"] = reason
        _attach_summary(item, _cached(conn, key))
    return items


def _ai_summaries(items: list[dict[str, Any]]) -> dict[str, tuple[str, str]]:
    client = ai.AIClient()
    if not client.configured or not items:
        return {}
    payload = [
        {
            "id": str(idx),
            "title": _clean(item.get("title"), 280),
            "summary": _clean(item.get("summary"), 420),
            "source": item.get("source_name") or item.get("source") or "",
            "type": item.get("music_category") or item.get("type_label") or "",
        }
        for idx, item in enumerate(items, 1)
    ]
    user = (
        "请把下面每条音乐通知压缩成一句中文摘要。每条 25–45 个汉字，保留实体/作品/动作与关键数字；"
        "不要重复日文标题，不要编造。只输出 JSON："
        '{"items":[{"id":"1","one_line":"…"}]}\n\n'
        + json.dumps(payload, ensure_ascii=False)
    )
    try:
        data, meta = client.chat_json(
            [{"role": "system", "content": SUMMARY_SYSTEM}, {"role": "user", "content": user}],
            temperature=0.2,
            max_tokens=1600,
        )
    except Exception as exc:  # noqa: BLE001
        log.warning("notification summary batch failed: %s", exc)
        return {}
    rows = data.get("items") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return {}
    model = str(meta.get("model") or settings.ai_model)
    out: dict[str, tuple[str, str]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        idx = str(row.get("id") or "")
        text = _clean(row.get("one_line"), 100)
        if idx and text:
            out[idx] = (text, model)
    return out


def refresh_notifications(conn: Any, limit: int = 12, use_ai: bool = True) -> list[dict[str, Any]]:
    """Refresh summaries for the current top notifications; called by daily/collect."""

    items = _collect_items(conn, limit=400)[:limit]
    pending: list[dict[str, Any]] = []
    for item in items:
        key = _cache_key(item["title"], item.get("summary"), item.get("source"))
        item["_cache_key"] = key
        deep, reason = classify_deep(item["title"], item.get("summary"), item.get("source"), item.get("event_type"))
        item["is_deep"] = deep
        item["deep_reason"] = reason
        row = _cached(conn, key)
        if row and row.get("one_line") and (row.get("generator") == "ai" or not use_ai):
            _attach_summary(item, row)
        else:
            pending.append(item)

    client = ai.AIClient() if use_ai else None
    generated: dict[str, tuple[str, str]] = {}
    if pending and client is not None and client.configured:
        generated = _ai_summaries(pending)
    for idx, item in enumerate(pending, 1):
        key = item.pop("_cache_key", "")
        one_line, model = generated.get(str(idx), ("", ""))
        if not one_line:
            one_line = _fallback_one_line(item)
            model = ""
            generator = "rule"
        else:
            generator = "ai"
        conn.execute(
            "INSERT INTO notification_cache(cache_key, title, one_line, is_deep, deep_reason, generator, model, updated_at) "
            "VALUES(?,?,?,?,?,?,?,?) "
            "ON CONFLICT(cache_key) DO UPDATE SET title=excluded.title, one_line=excluded.one_line, "
            "is_deep=excluded.is_deep, deep_reason=excluded.deep_reason, generator=excluded.generator, "
            "model=excluded.model, updated_at=excluded.updated_at",
            (
                key, item.get("title", ""), one_line, 1 if item.get("is_deep") else 0,
                item.get("deep_reason", ""), generator, model or "", now_iso(),
            ),
        )
        item["one_line"] = one_line
        item["summary_generator"] = generator
        item["summary_model"] = model or ""
    conn.commit()
    for item in items:
        item.pop("_cache_key", None)
    return items
