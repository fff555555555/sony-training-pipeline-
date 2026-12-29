"""Weekly synthesis report (Sunday integration)."""

from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from . import ai, library, outputs
from .config import settings
from .db import now_iso
from .events import events_with_sources
from .normalize import EVENT_TYPES, json_dumps, load_json, one_line
from .digest import deep_merge, digest_markdown
from .signals import signal_candidates


def week_range(d: date) -> tuple[date, date]:
    start = d - timedelta(days=d.weekday())
    return start, start + timedelta(days=6)


def build_weekly(
    conn: sqlite3.Connection,
    end_date: str | None = None,
    *,
    use_ai: bool = True,
) -> dict[str, Any]:
    today = date.fromisoformat(end_date) if end_date else settings.today()
    start, end = week_range(today)
    week_key = f"{start.isocalendar().year}-W{start.isocalendar().week:02d}"
    digests = []
    for r in conn.execute(
        "SELECT date, issue_no, title, payload_json FROM digests WHERE date BETWEEN ? AND ? ORDER BY date",
        (start.isoformat(), end.isoformat()),
    ):
        try:
            payload = json.loads(r["payload_json"] or "{}")
        except json.JSONDecodeError:
            payload = {}
        digests.append(
            {"date": r["date"], "issue_no": r["issue_no"], "title": r["title"], "payload": payload}
        )
    # signals / events
    signals = signal_candidates(conn)[:6]
    events = events_with_sources(conn, limit=1000)
    in_week = [e for e in events if e.get("event_date") and start.isoformat() <= e["event_date"] <= end.isoformat()
               or (e.get("event_date") and (today - date.fromisoformat(e["event_date"][:10])).days <= 7)]
    sony_moves = []
    for e in sorted([e for e in in_week if e.get("is_sony") and e.get("event_type") != "knowledge"], key=lambda x: -(x.get("score") or 0))[:8]:
        src = (e.get("sources") or [{}])[0]
        sony_moves.append(
            {
                "id": e["id"], "title": e["title"], "event_type": e["event_type"],
                "type_label": EVENT_TYPES.get(e["event_type"], e["event_type"]),
                "event_date": e["event_date"], "score": e["score"], "url": src.get("url", ""),
                "source_name": src.get("source", ""), "source_kind": src.get("source_kind", "media"),
                "summary": one_line(e.get("summary") or "")[:240],
            }
        )
    industry = []
    for e in sorted([e for e in in_week if not e.get("is_sony") and e.get("event_type") not in ("other", "knowledge")], key=lambda x: -(x.get("score") or 0))[:5]:
        src = (e.get("sources") or [{}])[0]
        industry.append(
            {
                "id": e["id"], "title": e["title"], "event_type": e["event_type"],
                "type_label": EVENT_TYPES.get(e["event_type"], e["event_type"]),
                "event_date": e["event_date"], "score": e["score"], "url": src.get("url", ""),
                "source_name": src.get("source", ""), "source_kind": src.get("source_kind", "media"),
                "summary": one_line(e.get("summary") or "")[:200],
            }
        )
    jp_cards, k_cards, review_qs = [], [], []
    for d in digests:
        p = d["payload"]
        jp = p.get("jp_card") or {}
        if jp.get("term") and not any(x.get("id") == jp.get("id") for x in jp_cards):
            jp_cards.append({"id": jp.get("id"), "term": jp.get("term"), "reading": jp.get("reading"), "meaning_zh": jp.get("meaning_zh"), "date": d["date"]})
        kc = p.get("knowledge_card") or {}
        if kc.get("id") and not any(x.get("id") == kc.get("id") for x in k_cards):
            k_cards.append({"id": kc.get("id"), "title": kc.get("title"), "layer_name": kc.get("layer_name"), "date": d["date"]})
        cs = p.get("chart_signal") or {}
        if cs.get("question"):
            review_qs.append({"date": d["date"], "question": cs["question"], "headline": cs.get("headline", "")})
    practice_rows = conn.execute(
        "SELECT date, kind, content, updated_at FROM practice_log WHERE date BETWEEN ? AND ?",
        (start.isoformat(), end.isoformat()),
    ).fetchall()
    practice_stats = {
        "total": len(practice_rows),
        "days_active": len({r["date"] for r in practice_rows}),
        "entries": [{"date": r["date"], "kind": r["kind"], "length": len(r["content"] or ""), "updated_at": r["updated_at"]} for r in practice_rows],
    }
    exercises = library.load_exercises()
    weekly_type = next((t for t in exercises[0] if t.get("id") == "weekly"), None)
    weekly_items = [i for i in exercises[1] if i.get("type") == "weekly"]
    integration_item = library.enrich_exercise(
        weekly_items[(today.isocalendar().week - 1) % len(weekly_items)] if weekly_items else {},
        today.isoformat(),
    )
    integration = {
        "id": integration_item.get("id"), "type": "weekly", "type_label": "周整合",
        "title": integration_item.get("title", "150 字索尼观察"),
        "brief": integration_item.get("brief", ""), "steps": integration_item.get("steps", []),
        "rubric": integration_item.get("rubric", []), "time_min": integration_item.get("time_min", 20),
        "align": weekly_type.get("align", "") if weekly_type else "",
        "date": today.isoformat(),
    }
    reverse_brief = outputs.build_reverse_brief(conn, today.isoformat(), week_key)
    material_jp: list[str] = []
    for d in digests:
        p = d.get("payload") or {}
        se = p.get("sony_event") or {}
        ind = p.get("industry_signal") or {}
        if se.get("title_jp"):
            material_jp.append(se["title_jp"][:110])
        if ind.get("title_jp"):
            material_jp.append(ind["title_jp"][:110])
        if len(material_jp) >= 3:
            break
    jp_scenario = outputs.build_jp_scenario(today.isoformat(), week_key, material_jp)
    weekly_reject = outputs.build_weekly_reject(today.isoformat(), week_key, (reverse_brief or {}).get("event") or {})
    top_sig = signals[0] if signals else None
    summary_rule = (
        f"本周（{start.strftime('%m/%d')}–{end.strftime('%m/%d')}）管道共收录 {len(digests)} 期日报、"
        f"{len(signals)} 个高优先级榜单信号与 {len(in_week)} 条近期事件。"
        + (f"最值得回看的信号是：{top_sig['headline']}。" if top_sig else "")
        + (f"索尼侧的核心案例围绕「{sony_moves[0]['title'][:34]}…」展开：" if sony_moves else "")
        + "把每个信号都当成一次『如果我在现场会怎么做』的练习题，而不是一条待消费的新闻。"
    )
    status = "final" if today >= end else "in_progress"
    payload: dict[str, Any] = {
        "week_key": week_key,
        "range_start": start.isoformat(),
        "range_end": end.isoformat(),
        "generated_at": now_iso(),
        "status": status,
        "title": f"{week_key} · 本周企划观察",
        "summary_zh": summary_rule,
        "next_week_focus": [
            "每天写下一个『值得追问』的问题，并在 7 天后回看",
            "在『我的判断』里至少留下 3 次对榜单信号的判断",
            "选一条索尼事件，用本周术语与框架完成 150 字观察",
        ],
        "generator": "rule",
        "top_signals": [
            {"headline": s["headline"], "kind": s["kind"], "question": s["question"], "score": s["score"],
             "artist": s.get("artist"), "title": s.get("title"), "source": s.get("source"), "code": s.get("code"),
             "week_date": s.get("week_date")}
            for s in signals
        ],
        "sony_moves": sony_moves,
        "industry_signals": industry,
        "digests": [{"date": d["date"], "issue_no": d["issue_no"], "title": d["title"]} for d in digests],
        "learned_jp": jp_cards,
        "learned_knowledge": k_cards,
        "review_questions": review_qs,
        "practice_stats": practice_stats,
        "integration": integration,
        "reverse_brief": reverse_brief,
        "jp_scenario": jp_scenario,
        "weekly_reject": weekly_reject,
        "stats": {
            "digests": len(digests), "signals": len(signals), "sony_moves": len(sony_moves),
            "industry": len(industry), "jp_cards": len(jp_cards), "knowledge_cards": len(k_cards),
        },
    }
    override = load_json(settings.content_dir / "editorial" / f"weekly_{week_key}.json", None)
    if isinstance(override, dict):
        payload = deep_merge(payload, override)
        payload["generator"] = "editorial"
    client = ai.AIClient()
    if use_ai and client.configured and not isinstance(override, dict):
        try:
            prompt = (
                "请基于下面的周报素材，写出 3–4 句中文周度总结（summary_zh），并给出 3 条下周焦点（next_week_focus）。"
                "只使用素材事实，不要编造。输出 JSON：{\"summary_zh\":\"...\",\"next_week_focus\":[\"...\",\"...\",\"...\"]}。\n"
                + json.dumps({k: payload[k] for k in ("week_key", "range_start", "range_end", "top_signals", "sony_moves", "industry_signals", "learned_jp", "learned_knowledge")}, ensure_ascii=False)[:12000]
            )
            data, res = client.chat_json(
                [{"role": "system", "content": ai.SYSTEM_PROMPT}, {"role": "user", "content": prompt}],
                temperature=0.4, max_tokens=900,
            )
            if isinstance(data.get("summary_zh"), str) and data["summary_zh"].strip():
                payload["summary_zh"] = data["summary_zh"].strip()
                payload["generator"] = "ai"
                payload["model"] = res.get("model")
            if isinstance(data.get("next_week_focus"), list) and data["next_week_focus"]:
                payload["next_week_focus"] = [str(x).strip() for x in data["next_week_focus"][:5] if str(x).strip()]
            conn.execute(
                "INSERT INTO ai_summaries(subject_type, subject_id, model, prompt_version, content, created_at) VALUES(?,?,?,?,?,?)",
                ("weekly", week_key, res.get("model") or "", "weekly-v1", json_dumps(data), now_iso()),
            )
        except Exception:
            pass
    payload["markdown"] = weekly_markdown(payload)
    conn.execute(
        "INSERT INTO weekly_reports(week_key, payload_json, markdown, generated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(week_key) DO UPDATE SET payload_json=excluded.payload_json, markdown=excluded.markdown, generated_at=excluded.generated_at",
        (week_key, json_dumps(payload), payload["markdown"], payload["generated_at"]),
    )
    conn.commit()
    settings.ensure_dirs()
    (settings.outbox_dir / f"weekly_{week_key}.md").write_text(payload["markdown"], encoding="utf-8")
    return payload


def weekly_markdown(p: dict[str, Any]) -> str:
    lines = [
        f"# {p.get('title', '本周企划观察')}",
        "",
        f"**{p.get('range_start')} – {p.get('range_end')}** · {'进行中' if p.get('status') == 'in_progress' else '已定稿'}",
        "",
        p.get("summary_zh", ""),
        "",
        "## 本周榜单信号 TOP",
        "",
    ]
    for s in p.get("top_signals", [])[:5]:
        lines.append(f"- **{s['headline']}** — {s['question']}")
    lines.append("")
    lines.append("## 本周索尼动作")
    lines.append("")
    for m in p.get("sony_moves", [])[:6]:
        lines.append(f"- {m['event_date']} · {m['type_label']} · {m['title']}")
    lines.append("")
    lines.append("## 本周学到的日语")
    lines.append("")
    for j in p.get("learned_jp", []):
        lines.append(f"- {j['term']}（{j.get('reading','')}）：{j.get('meaning_zh','')}")
    lines.append("")
    lines.append("## 本周知识卡")
    lines.append("")
    for k in p.get("learned_knowledge", []):
        lines.append(f"- {k['title']}（{k.get('layer_name','')}）")
    lines.append("")
    it = p.get("integration") or {}
    lines.append(f"## 周日整合 · {it.get('title', '')}")
    lines.append("")
    lines.append(it.get("brief", ""))
    lines.append("")
    for i, st in enumerate(it.get("steps", []), 1):
        lines.append(f"{i}. {st}")
    lines.append("")
    lines.append("## 下周焦点")
    lines.append("")
    for x in p.get("next_week_focus", []):
        lines.append(f"- {x}")
    rb = p.get("reverse_brief") or {}
    if rb.get("available") and rb.get("event"):
        lines += ["", "## 本周反向企划题 · 替代方案", "", f"**{rb['event'].get('title', '')}**（{rb['event'].get('event_date', '')}）", "", rb.get("prompt", ""), ""]
        for t in rb.get("template", []):
            lines.append(f"- {t.get('no', '')} {t.get('title', '')}：{t.get('hint', '')}")
    jp = p.get("jp_scenario") or {}
    if jp.get("available"):
        lines += ["", f"## 本周日语场景写作 · {jp.get('scene', '')}", "", f"**{jp.get('title', '')}**", "", jp.get("prompt", ""), ""]
        for x in jp.get("requirements", []):
            lines.append(f"- {x}")
        lines.append("")
        lines.append(f"替换练习：{jp.get('before', '')} → {jp.get('after', '')}")
    wr = p.get("weekly_reject") or {}
    if wr.get("available"):
        lines += ["", f"## {wr.get('title', '模拟 A&R 的拒绝')}", "", wr.get("prompt", ""), ""]
        for t in wr.get("template", []):
            lines.append(f"- {t.get('label', '')}：{t.get('hint', '')}")
        lines.append("")
        lines.append(wr.get("note", ""))
    return "\n".join(lines).strip() + "\n"


def latest_weekly(conn: sqlite3.Connection) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM weekly_reports ORDER BY week_key DESC LIMIT 1").fetchone()
    if not row:
        return None
    try:
        return json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        return None
