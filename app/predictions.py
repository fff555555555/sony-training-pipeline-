"""Prediction ledger with callback/resolution, multi-horizon receipts and calibration.

Closed loop: register a falsifiable prediction -> due/keyword scan -> evidence
receipt -> calibration statistics -> next-round follow-up questions.  On top of
the primary receipt, a prediction can carry instant / weekly / monthly /
quarterly layers, a shadow (opposite) judgment, evidence grades, an AI-free
Japanese reflection and a mechanical baseline.
"""
from __future__ import annotations

import json
import logging
import re
import sqlite3
from datetime import date, datetime
from typing import Any

from . import ai
from .config import settings
from .db import now_iso
from .normalize import normalize_title, source_display

log = logging.getLogger("sony.predictions")

CHART_KEYS = [
    "billboard_japan:hot100", "billboard_japan:hot_albums",
    "oricon:js", "oricon:ja", "oricon:dis", "oricon:st", "oricon:cos", "oricon:coa",
]
CHART_LABELS = {
    "billboard_japan:hot100": "Billboard Japan Hot 100",
    "billboard_japan:hot_albums": "Billboard Japan Hot Albums",
    "oricon:js": "Oricon 周间单曲榜", "oricon:ja": "Oricon 周间专辑榜",
    "oricon:dis": "Oricon 周间数字单曲榜", "oricon:st": "Oricon 周间流媒体榜",
    "oricon:cos": "Oricon 周间合算单曲榜", "oricon:coa": "Oricon 周间合算专辑榜",
}
CATEGORIES = {
    "chart_rank": "榜单排名", "tie_up_effect": "tie-up 效果", "release_push": "新曲宣发",
    "label_action": "厂牌动作", "tour_live": "现场/巡演", "other": "其他",
}
STATUS_LABELS = {
    "open": "进行中", "hit": "命中", "partial": "部分命中", "miss": "未命中",
    "expected_not_happened": "预期未发生", "unverifiable": "无法验证", "expired": "已过期",
}
BASIS_TAGS = ["TikTok/短视频", "电台", "电视/媒体", "流媒体/歌单", "粉丝购买/实体", "tie-up/IP", "现场/巡演", "其他"]
LAYERS = {"instant": "即时信号", "weekly": "周榜", "monthly": "月度", "quarterly": "季度"}
STANCES = {"forward": "正向 · 会发生 / 会成立", "reverse": "反向 · 不会发生 / 会失败"}
EVIDENCE_GRADES = {
    "A": "官方数据", "B": "榜单或销售数据", "C": "媒体报道", "D": "传闻 / SNS 热度",
}
BASELINE_RULE = "机械基准：登记日已在阈值内 → 命中；否则未命中（只看当时榜单位置，不用其他信号）"
CALIBRATION_MIN_N = 10
JP_TAGS = {
    "TikTok/短视频": "TikTokの伸び", "电台": "ラジオ追加", "电视/媒体": "テレビ・メディアの露出",
    "流媒体/歌单": "ストリーミングの伸び", "粉丝购买/实体": "実体の売上", "tie-up/IP": "タイアップの影響",
    "现场/巡演": "ライブの動員", "其他": "その他の手がかり",
}


def _loads(value: str | None, default: Any) -> Any:
    try:
        return json.loads(value) if value else default
    except (json.JSONDecodeError, TypeError):
        return default


def _row_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    d["basis_tags"] = _loads(d.get("basis_tags_json"), [])
    d["sources"] = _loads(d.get("sources_json"), [])
    d["evidence"] = _loads(d.get("evidence_json"), [])
    d["followups"] = _loads(d.get("followups_json"), [])
    d["shadow"] = _loads(d.get("shadow_json"), {})
    d["status_label"] = STATUS_LABELS.get(d.get("status") or "open", d.get("status") or "")
    d["category_label"] = CATEGORIES.get(d.get("category") or "other", d.get("category") or "")
    d["stance_label"] = STANCES.get(d.get("stance") or "forward", d.get("stance") or "")
    d["basis_grade_label"] = EVIDENCE_GRADES.get(d.get("basis_grade") or "C", d.get("basis_grade") or "")
    d["source_labels"] = [CHART_LABELS.get(x, "新闻关键词" if x == "news" else "人工回执") for x in d["sources"]]
    return d


def _horizon_dict(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    d = dict(row)
    d["evidence"] = _loads(d.get("evidence_json"), [])
    d["status_label"] = STATUS_LABELS.get(d.get("status") or "open", d.get("status") or "")
    d["label"] = d.get("label") or LAYERS.get(d.get("layer") or "", d.get("layer") or "")
    d["source_labels"] = [CHART_LABELS.get(d.get("source"), "新闻关键词" if d.get("source") == "news" else "人工回执")]
    return d


def _horizons_for(conn: sqlite3.Connection, prediction_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM prediction_horizons WHERE prediction_id=? ORDER BY CASE layer WHEN 'instant' THEN 1 WHEN 'weekly' THEN 2 WHEN 'monthly' THEN 3 WHEN 'quarterly' THEN 4 ELSE 9 END, id",
        (prediction_id,),
    ).fetchall()
    return [_horizon_dict(r) for r in rows]


def _attach_horizons(conn: sqlite3.Connection, pred: dict[str, Any]) -> dict[str, Any]:
    pred["horizons"] = _horizons_for(conn, pred["prediction_id"])
    return pred


def _get_prediction(conn: sqlite3.Connection, prediction_id: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (prediction_id,)).fetchone()
    return _attach_horizons(conn, _row_dict(row)) if row else None


def _parse_threshold(text: str | None) -> tuple[str, int] | None:
    if not text:
        return None
    s = str(text).replace("≤", "<=").replace("≥", ">=").replace("＝", "=").replace("ランク", "rank")
    m = re.search(r"(rank\s*)?(<=|>=|<|>|==|=)\s*(\d+)", s, re.I)
    if m:
        op = m.group(2)
        if op == "=":
            op = "=="
        return op, int(m.group(3))
    m = re.search(r"(?:前|top\s*|TOP\s*|上位)\s*(\d+)", s, re.I)
    if m:
        return "<=", int(m.group(1))
    m = re.search(r"(\d+)\s*(?:位以内|名以内|位以下)", s)
    if m:
        return "<=", int(m.group(1))
    return None


def _compare(rank: int, op: str, n: int) -> bool:
    if op == "<=":
        return rank <= n
    if op == "<":
        return rank < n
    if op == ">=":
        return rank >= n
    if op == ">":
        return rank > n
    if op == "==":
        return rank == n
    return False


def _split_target(target: str | None) -> tuple[str, str] | None:
    """Parse the quick-entry convention ``Artist《Song》`` (also 「」『』)."""
    s = str(target or "").strip()
    m = re.match(r"^(.*?)[《「『]([^》」』]+)[》」』]", s)
    if not m:
        return None
    return m.group(1).strip(), m.group(2).strip()


def _match_entry(entries: list[dict[str, Any]], artist: str, title: str, target: str) -> dict[str, Any] | None:
    if not artist and not title:
        parsed = _split_target(target)
        if parsed:
            artist, title = parsed
    nt, na, ntarget = normalize_title(title), normalize_title(artist), normalize_title(target)
    for strict_artist in ([True, False] if na else [True]):
        for e in entries:
            et, ea = normalize_title(e.get("title", "")), normalize_title(e.get("artist", ""))
            title_hit = bool(nt) and (nt == et or nt in et or et in nt)
            artist_hit = bool(na) and (na == ea or na in ea or ea in na or na in et)
            if nt:
                if not title_hit:
                    continue
                if strict_artist and na and not artist_hit:
                    continue
            elif na:
                if not artist_hit:
                    continue
            else:
                if not (ntarget and (ntarget == et or ntarget in et or et in ntarget or ntarget in ea or ea in ntarget)):
                    continue
            return e
    return None


def _chart_snapshot(conn: sqlite3.Connection, key: str) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    if ":" not in key:
        return None
    source, code = key.split(":", 1)
    row = conn.execute(
        "SELECT * FROM chart_snapshots WHERE source=? AND code=? ORDER BY week_date DESC LIMIT 1", (source, code)
    ).fetchone()
    if not row:
        return None
    snap = dict(row)
    entries = [dict(r) for r in conn.execute("SELECT * FROM chart_entries WHERE snapshot_id=? ORDER BY rank", (row["id"],))]
    return snap, entries


def _baseline_for(conn: sqlite3.Connection, sources: list[str], target: str, threshold: str) -> tuple[str, str | None]:
    chart_key = next((s for s in sources if s in CHART_KEYS), None)
    parsed = _parse_threshold(threshold)
    if not chart_key or not parsed:
        return "", None
    snap = _chart_snapshot(conn, chart_key)
    if not snap:
        return BASELINE_RULE, None
    entry = _match_entry(snap[1], "", "", target)
    if not entry:
        return BASELINE_RULE, None
    op, n = parsed
    return BASELINE_RULE, ("hit" if _compare(int(entry["rank"]), op, n) else "miss")


def _next_prediction_id(conn: sqlite3.Connection, date_str: str) -> str:
    n = conn.execute("SELECT COUNT(*) n FROM predictions WHERE created_date = ?", (date_str,)).fetchone()["n"]
    return f"{date_str}-{n + 1:03d}"


def _validate_sources(raw: Any) -> list[str]:
    if isinstance(raw, str):
        raw = [raw]
    if raw is None:
        raw = []
    if not isinstance(raw, list):
        raise ValueError("sources 必须是列表")
    sources = [str(s) for s in raw if str(s) in CHART_KEYS or str(s) in ("news", "manual")]
    if len(sources) != len(raw):
        raise ValueError("sources 只能包含榜单键、news 或 manual")
    if not sources:
        sources = ["manual"] if not raw else []
    if not sources:
        raise ValueError("至少选择一个验证源")
    if len([s for s in sources if s in CHART_KEYS]) > 1:
        raise ValueError("一次预测只指定一个主要榜单验证源；其他信号可放进 basis")
    return sources


def _normalize_horizons(conn: sqlite3.Connection, raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("horizons 必须是列表")
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("每个 horizon 必须是对象")
        layer = str(item.get("layer") or "").strip()
        if layer not in LAYERS:
            raise ValueError("horizon.layer 只能是 instant / weekly / monthly / quarterly")
        if layer in seen:
            raise ValueError("同一时间尺度不能重复")
        seen.add(layer)
        source = str(item.get("source") or "manual").strip()
        sources = _validate_sources([source] if source else [])
        source = sources[0]
        threshold = str(item.get("threshold") or "").strip()
        if source in CHART_KEYS and not _parse_threshold(threshold):
            raise ValueError("每个榜单 horizon 都需要可比较的 threshold（例如 rank <= 20）")
        ca = str(item.get("check_after") or "").strip()
        try:
            date.fromisoformat(ca)
        except ValueError:
            raise ValueError("horizon.check_after 必须是 YYYY-MM-DD")
        cu = str(item.get("check_until") or "").strip() or None
        if cu:
            try:
                date.fromisoformat(cu)
            except ValueError:
                raise ValueError("horizon.check_until 必须是 YYYY-MM-DD")
            if cu < ca:
                raise ValueError("horizon.check_until 不能早于 check_after")
        baseline = None
        if source in CHART_KEYS:
            snap = _chart_snapshot(conn, source)
            if snap:
                baseline = snap[0]["week_date"]
        out.append({
            "layer": layer, "label": LAYERS[layer], "source": source, "threshold": threshold,
            "check_after": ca, "check_until": cu, "baseline_week_date": baseline,
        })
    return out


def create_prediction(conn: sqlite3.Connection, data: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    now = now or settings.now()
    date_str = now.date().isoformat()
    created_at = now.isoformat()
    category = str(data.get("category") or "other")
    if category not in CATEGORIES:
        category = "other"
    artist = str(data.get("artist") or "").strip()
    title = str(data.get("title") or "").strip()
    target = str(data.get("target") or "").strip() or (
        f"{artist}《{title}》" if artist and title else (title or artist or str(data.get("claim") or "")[:60])
    )
    claim = str(data.get("claim") or "").strip()
    if not claim:
        raise ValueError("claim（一句话判断）不能为空")
    if not target:
        raise ValueError("target（预测对象）不能为空")
    if not artist and not title and not str(data.get("target") or "").strip():
        raise ValueError("至少要填写 target，或 artist / title 中的一项")
    stance = str(data.get("stance") or "forward")
    if stance not in STANCES:
        raise ValueError("stance 只能是 forward 或 reverse")
    basis_grade = str(data.get("basis_grade") or "C").upper()
    if basis_grade not in EVIDENCE_GRADES:
        raise ValueError("basis_grade 只能是 A / B / C / D")
    try:
        confidence = float(data.get("confidence"))
    except (TypeError, ValueError):
        raise ValueError("confidence 必须是 0–1 之间的数字")
    if not (0.0 <= confidence <= 1.0):
        raise ValueError("confidence 必须在 0–1 之间")
    check_after = str(data.get("check_after") or "").strip()
    try:
        date.fromisoformat(check_after)
    except ValueError:
        raise ValueError("check_after（验证日期）必须是 YYYY-MM-DD")
    check_until = str(data.get("check_until") or "").strip() or None
    if check_until:
        try:
            date.fromisoformat(check_until)
        except ValueError:
            raise ValueError("check_until 必须是 YYYY-MM-DD")
        if check_until < check_after:
            raise ValueError("check_until（最晚验证日）不能早于 check_after（验证日期）")
    sources = _validate_sources(data.get("sources") or [])
    chart_key = next((s for s in sources if s in CHART_KEYS), None)
    threshold = str(data.get("threshold") or "").strip()
    if chart_key and not _parse_threshold(threshold):
        raise ValueError("榜单预测的 threshold 必须可比较，例如 rank <= 20")
    falsifiable_if = str(data.get("falsifiable_if") or "").strip()
    if not falsifiable_if:
        raise ValueError("falsifiable_if（什么情况下算错）不能为空：没有它就无法回执")
    basis = str(data.get("basis") or "").strip()
    if not basis:
        raise ValueError("basis（当时的依据）不能为空")
    counter_argument = str(data.get("counter_argument") or "").strip()
    if not counter_argument:
        raise ValueError("counter_argument（反方一句）不能为空：每条预测都要写下它可能错在哪里")
    raw_tags = data.get("basis_tags") or []
    if isinstance(raw_tags, str):
        raw_tags = [raw_tags]
    tags = [str(t) for t in raw_tags if str(t) in BASIS_TAGS]
    if len(tags) != len(raw_tags):
        raise ValueError("basis_tags 含有未定义的依据标签")
    horizons = _normalize_horizons(conn, data.get("horizons"))
    baseline_week_date = None
    if chart_key:
        snap = _chart_snapshot(conn, chart_key)
        if snap:
            baseline_week_date = snap[0]["week_date"]
    baseline_rule, baseline_prediction = _baseline_for(conn, sources, target, threshold)
    time_window = str(data.get("time_window") or "").strip() or (
        f"{check_after} 之后 · " + " / ".join(CHART_LABELS.get(s, "新闻关键词" if s == "news" else "人工回执") for s in sources)
    )
    pid = _next_prediction_id(conn, date_str)
    conn.execute(
        """
        INSERT INTO predictions(prediction_id, created_at, created_date, category, target, artist, title, claim, direction,
            threshold, time_window, check_after, check_until, confidence, basis, basis_tags_json, falsifiable_if, counter_argument,
            sources_json, status, baseline_week_date, stance, basis_grade, baseline_rule, baseline_prediction,
            shadow_json, updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            pid, created_at, date_str, category, target, artist, title, claim, str(data.get("direction") or ""),
            threshold, time_window, check_after, check_until, confidence, basis,
            json.dumps(tags, ensure_ascii=False), falsifiable_if, counter_argument,
            json.dumps(sources, ensure_ascii=False), "open", baseline_week_date, stance, basis_grade,
            baseline_rule, baseline_prediction or "", "{}", now_iso(),
        ),
    )
    for h in horizons:
        conn.execute(
            "INSERT INTO prediction_horizons(prediction_id, layer, label, source, threshold, check_after, check_until, status, baseline_week_date, evidence_json, created_at, updated_at) "
            "VALUES(?,?,?,?,?,?,?,'open',?,'[]',?,?)",
            (pid, h["layer"], h["label"], h["source"], h["threshold"], h["check_after"], h["check_until"], h["baseline_week_date"], now_iso(), now_iso()),
        )
    conn.commit()
    created = _get_prediction(conn, pid)
    if data.get("generate_shadow"):
        created = generate_shadow(conn, pid, use_ai=bool(data.get("shadow_use_ai", True)))
    return created or {}


def _followups(pred: dict[str, Any], status: str) -> list[dict[str, str]]:
    label = STATUS_LABELS.get(status, status)
    conf = int(round(float(pred.get("confidence") or 0) * 100))
    return [
        {"kind": "attribution", "label": "归因追问", "question": f"这次{label}，最关键的单一信号是什么？它在你当时的依据里出现过吗？"},
        {"kind": "counterfactual", "label": "反事实追问", "question": "如果去掉那个信号，或把它反转，结果会怎样？"},
        {"kind": "next_bet", "label": "下一注追问", "question": f"基于这次校准，下一次同类判断你愿意把置信度调到多少（这次是 {conf}%），为什么？"},
    ]


def _ja_reflection(pred: dict[str, Any], status: str) -> str:
    """Deterministic Japanese reflection so the loop never depends on an API key."""
    tags = [JP_TAGS.get(t) for t in (pred.get("basis_tags") or []) if JP_TAGS.get(t)]
    basis = "と".join(tags) if tags else "当時の根拠"
    grade = pred.get("basis_grade") or "C"
    if status == "hit":
        return f"今回の予測は当たりました。{basis}が効いたと考えています。次回も同じ条件が揃うか確認してから、確信度を上げたいと思います。"
    if status == "partial":
        return f"今回の予測は一部当たりました。{basis}は有効でしたが、条件を厳しく見る必要があります。次回は確信度を調整してから判断します。"
    if status == "miss":
        return f"今回の予測は外れました。{basis}だけでは不十分で、追加の根拠を確認できていなかったことが原因だと考えています。次回は確信度を下げてから判断します。"
    if status == "expected_not_happened":
        return "今回の予測は実現しませんでした。期待していた出来事が起こらなかった理由を、予算・日程・戦略のどこかに分けて考え直したいと思います。"
    if status == "expired":
        return "今回の予測は期限内に検証できませんでした。次回は検証可能なデータと期限を先に決めてから判断したいと思います。"
    return f"今回の予測は検証できませんでした。次回は証拠の種類と確認先を先に決めてから判断したいと思います。根拠の等級は{grade}でした。"


def _add_callback(conn: sqlite3.Connection, pid: str, date_str: str, kind: str, payload: dict[str, Any]) -> None:
    conn.execute(
        "INSERT OR IGNORE INTO prediction_callbacks(prediction_id, date, kind, created_at, payload_json) VALUES(?,?,?,?,?)",
        (pid, date_str, kind, now_iso(), json.dumps(payload, ensure_ascii=False)),
    )


def _finalize(conn: sqlite3.Connection, pred: dict[str, Any], *, status: str, outcome_summary: str,
              difference: str, next_time: str, evidence: list[dict[str, Any]], resolved_by: str,
              date_str: str, grade_reflection: str = "", one_change: str = "") -> dict[str, Any]:
    resolved_at = now_iso()
    one_change = str(one_change or "").strip() or next_time
    followups = _followups(pred, status)
    ja = _ja_reflection(pred, status)
    conn.execute(
        """
        UPDATE predictions SET status=?, resolved_at=?, outcome_summary=?, difference=?, next_time=?, one_change=?,
            evidence_json=?, followups_json=?, resolved_by=?, updated_at=? WHERE prediction_id=?
        """,
        (status, resolved_at, outcome_summary, difference, next_time, one_change, json.dumps(evidence, ensure_ascii=False),
         json.dumps(followups, ensure_ascii=False), resolved_by, now_iso(), pred["prediction_id"]),
    )
    payload = {
        "status": status, "status_label": STATUS_LABELS.get(status, status), "outcome_summary": outcome_summary,
        "difference": difference, "next_time": next_time, "evidence": evidence, "followups": followups,
        "ja_reflection": ja, "grade_reflection": grade_reflection, "one_change": one_change,
        "resolved_by": resolved_by, "resolved_at": resolved_at,
    }
    _add_callback(conn, pred["prediction_id"], date_str, "resolution", payload)
    return _get_prediction(conn, pred["prediction_id"]) or {}


def _finalize_horizon(conn: sqlite3.Connection, pred: dict[str, Any], h: dict[str, Any], *, status: str,
                      outcome_summary: str, difference: str, next_time: str,
                      evidence: list[dict[str, Any]], resolved_by: str, date_str: str,
                      grade_reflection: str = "", one_change: str = "") -> dict[str, Any]:
    resolved_at = now_iso()
    one_change = str(one_change or "").strip() or next_time
    ja = _ja_reflection(pred, status)
    conn.execute(
        "UPDATE prediction_horizons SET status=?, resolved_at=?, outcome_summary=?, difference=?, next_time=?, evidence_json=?, resolved_by=?, updated_at=? "
        "WHERE prediction_id=? AND layer=?",
        (status, resolved_at, outcome_summary, difference, next_time, json.dumps(evidence, ensure_ascii=False),
         resolved_by, now_iso(), pred["prediction_id"], h["layer"]),
    )
    payload = {
        "layer": h["layer"], "layer_label": h.get("label") or LAYERS.get(h["layer"], h["layer"]),
        "status": status, "status_label": STATUS_LABELS.get(status, status), "outcome_summary": outcome_summary,
        "difference": difference, "next_time": next_time, "evidence": evidence, "ja_reflection": ja,
        "grade_reflection": grade_reflection, "one_change": one_change,
        "resolved_by": resolved_by, "resolved_at": resolved_at,
    }
    _add_callback(conn, pred["prediction_id"], date_str, f"horizon_resolution:{h['layer']}", payload)
    row = conn.execute("SELECT * FROM prediction_horizons WHERE prediction_id=? AND layer=?", (pred["prediction_id"], h["layer"])).fetchone()
    return _horizon_dict(row) if row else {}


def _related_articles(conn: sqlite3.Connection, pred: dict[str, Any], limit: int = 2) -> list[dict[str, Any]]:
    na, nt = normalize_title(pred.get("artist") or ""), normalize_title(pred.get("title") or "")
    if not na and not nt:
        parsed = _split_target(pred.get("target") or "")
        if parsed:
            na, nt = normalize_title(parsed[0]), normalize_title(parsed[1])
    ntarget = normalize_title(pred.get("target") or "")
    if not na and not nt and not ntarget:
        return []
    rows = conn.execute(
        "SELECT url, title, summary, published_at, source, source_kind FROM articles ORDER BY published_at DESC LIMIT 600"
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        if (r["published_at"] or "")[:10] < (pred.get("created_date") or ""):
            continue
        text = f"{r['title'] or ''} {r['summary'] or ''}"
        ntext = normalize_title(text)
        hit = False
        if nt and len(nt) >= 2 and nt in ntext:
            hit = True
        elif na and len(na) >= 2 and na in ntext:
            hit = True
        elif not nt and not na and ntarget and len(ntarget) >= 2 and ntarget in ntext:
            hit = True
        if hit:
            out.append(
                {"title": r["title"], "url": r["url"], "source": r["source"],
                 "source_name": source_display(r["source"] or ""), "published_at": r["published_at"], "grade": "C"}
            )
            if len(out) >= limit:
                break
    return out


def _evaluate_chart_condition(conn: sqlite3.Connection, source: str, target: str, threshold: str,
                              baseline_week_date: str | None) -> dict[str, Any]:
    """Return a receipt-like result for a chart condition, or ``{"wait": True}``."""
    snap = _chart_snapshot(conn, source)
    if not snap:
        return {
            "status": "unverifiable", "outcome_summary": "数据源里还没有可用的榜单快照。",
            "difference": "无法对比：验证源没有数据。",
            "next_time": "确认验证源是否抓取中；下次同类预测先检查数据源可用性。",
            "evidence": [{"type": "data_unavailable", "note": f"no snapshot for {source}", "grade": "B"}],
        }
    snap_row, entries = snap
    if baseline_week_date and snap_row["week_date"] <= baseline_week_date:
        return {"wait": True}
    parsed = _parse_threshold(threshold)
    if not parsed:
        return {
            "status": "unverifiable", "outcome_summary": "阈值无法解析为可自动比较的排名条件。",
            "difference": "需要人工回执：请把 threshold 写成如 `rank <= 20` 的形式。",
            "next_time": "下次用明确的阈值格式（例：rank <= 20）。",
            "evidence": [{"type": "threshold_parse_error", "note": str(threshold or "")}],
        }
    op, n = parsed
    entry = _match_entry(entries, "", "", target)
    coverage = max((e.get("rank") or 0) for e in entries) if entries else 0
    chart_label = CHART_LABELS.get(source, source)
    evidence: list[dict[str, Any]] = []
    if entry:
        rank = int(entry["rank"])
        hit = _compare(rank, op, n)
        status = "hit" if hit else "miss"
        outcome = f"{snap_row['week_date']} 的 {chart_label}：{entry.get('artist','')}《{entry.get('title','')}》第 {rank} 位（{entry.get('points_text') or '数据'} {entry.get('points') or ''} {entry.get('points_unit') or ''}）。阈值 {op} {n}。"
        gap = abs(rank - n)
        difference = (f"命中：实际第 {rank} 位，落在阈值 {op} {n} 内。" if hit else f"未命中：实际第 {rank} 位，与阈值 {op} {n} 相差 {gap} 位。")
        next_time = ("保留本次依据中真正起作用的信号；下一次同类判断可保持或小幅上调置信度。" if hit
                     else "下次把『依据标签』里的关键信号设为必要条件，再决定是否提高置信度；或把时间窗拉长一档。")
        evidence.append({
            "type": "chart", "chart": chart_label, "chart_key": source, "week_date": snap_row["week_date"],
            "rank": rank, "title": entry.get("title"), "artist": entry.get("artist"),
            "points": entry.get("points"), "points_text": entry.get("points_text"), "points_unit": entry.get("points_unit"),
            "url": snap_row.get("url") or "", "grade": "B",
        })
    else:
        if op in ("<=", "<", "=="):
            if n <= coverage:
                status, outcome, difference = "miss", f"未进入 {snap_row['week_date']} 的 {chart_label} 前 {coverage} 名。阈值 {op} {n}。", f"未命中：目标未出现在已抓取的前 {coverage} 名内，而阈值要求 {op} {n}。"
            else:
                status, outcome, difference = "unverifiable", f"目标未出现在已抓取的前 {coverage} 名内，无法确认是否达到第 {n} 名。", "无法验证：当前抓取范围不足以覆盖你预测的阈值。"
        elif op in (">=", ">"):
            if coverage >= n:
                status, outcome, difference = "hit", f"目标未出现在前 {coverage} 名内，即排名 > {n}。阈值 {op} {n}。", f"命中：目标不在抓取范围内，满足 {op} {n}。"
            else:
                status, outcome, difference = "unverifiable", f"目标未出现在前 {coverage} 名内，数据范围不足以验证 {op} {n}。", "无法验证：抓取范围不足。"
        else:
            status, outcome, difference = "unverifiable", "无法自动验证该阈值。", "需要人工确认。"
        next_time = "下次把阈值写成明确的排名区间，并确认验证源的抓取覆盖范围。" if status == "unverifiable" else "把置信度与依据中的关键信号重新校准。"
        evidence.append({
            "type": "chart_absence", "chart": chart_label, "chart_key": source, "week_date": snap_row["week_date"],
            "coverage": coverage, "matched": False, "url": snap_row.get("url") or "", "grade": "B",
        })
    return {"status": status, "outcome_summary": outcome, "difference": difference, "next_time": next_time, "evidence": evidence}


def scan_predictions(conn: sqlite3.Connection, date_str: str | None = None) -> list[dict[str, Any]]:
    date_str = date_str or settings.today().isoformat()
    rows = [dict(r) for r in conn.execute("SELECT * FROM predictions WHERE status='open' ORDER BY id").fetchall()]
    for row in rows:
        pred = _attach_horizons(conn, _row_dict(row))
        # 1) deadline expiry for the primary receipt
        if pred.get("check_until") and date_str > pred["check_until"] and (pred.get("check_after") or "") <= date_str:
            _finalize(
                conn, pred, status="expired", outcome_summary="已超过最晚验证日，事实仍未完成确认。",
                difference="时间窗已经关闭：这条预测没有在可验证窗口内得到结论。",
                next_time="下一次把时间窗写得更具体，并提前写下最早/最晚验证日期。",
                evidence=[{"type": "deadline", "note": f"check_until={pred['check_until']}"}],
                resolved_by="auto", date_str=date_str,
            )
        else:
            # 2) keyword light-signal scan (all open predictions)
            if "news" in pred["sources"] or not any(s in CHART_KEYS for s in pred["sources"]):
                articles = _related_articles(conn, pred)
                if articles:
                    _add_callback(conn, pred["prediction_id"], date_str, "signal",
                                  {"articles": articles, "grade": "C",
                                   "note": "出现相关信号（轻提醒）；尚未判定命中 / 未命中。"})
            # 3) due scan for chart predictions
            due = (pred.get("check_after") or "") <= date_str
            chart_key = next((s for s in pred["sources"] if s in CHART_KEYS), None)
            if due and chart_key:
                result = _evaluate_chart_condition(conn, chart_key, pred.get("target") or "", pred.get("threshold") or "", pred.get("baseline_week_date"))
                if not result.get("wait"):
                    _finalize(
                        conn, pred, status=result["status"], outcome_summary=result["outcome_summary"],
                        difference=result["difference"], next_time=result["next_time"],
                        evidence=result["evidence"], resolved_by="auto", date_str=date_str,
                    )
    # 4) independent multi-horizon layers. They keep updating after the primary
    # receipt is resolved, so this loop must cover horizons of *all* predictions.
    horizon_rows = conn.execute("SELECT * FROM prediction_horizons WHERE status='open' ORDER BY check_after, id").fetchall()
    for hrow in horizon_rows:
        h = _horizon_dict(hrow)
        pred = _get_prediction(conn, h["prediction_id"])
        if not pred:
            continue
        if h.get("check_until") and date_str > h["check_until"] and (h.get("check_after") or "") <= date_str:
            _finalize_horizon(
                conn, pred, h, status="expired", outcome_summary="这一层已超过最晚验证日，事实仍未确认。",
                difference="这一层的时间窗已经关闭；不能再用它替整体判断背书。",
                next_time="下一注为这一层写清验证日与可观察证据。",
                evidence=[{"type": "deadline", "note": f"check_until={h['check_until']}"}],
                resolved_by="auto", date_str=date_str,
            )
            continue
        if h.get("source") == "news" or not (h.get("source") in CHART_KEYS):
            articles = _related_articles(conn, pred)
            if articles:
                _add_callback(conn, pred["prediction_id"], date_str, f"horizon_signal:{h['layer']}",
                              {"layer": h["layer"], "layer_label": h.get("label"), "articles": articles, "grade": "C",
                               "note": "这一层出现相关信号（轻提醒）；尚未判定。"})
        if not ((h.get("check_after") or "") <= date_str):
            continue
        if h.get("source") in CHART_KEYS:
            result = _evaluate_chart_condition(conn, h["source"], pred.get("target") or "", h.get("threshold") or "", h.get("baseline_week_date"))
            if not result.get("wait"):
                _finalize_horizon(
                    conn, pred, h, status=result["status"], outcome_summary=result["outcome_summary"],
                    difference=result["difference"], next_time=result["next_time"],
                    evidence=result["evidence"], resolved_by="auto", date_str=date_str,
                )
    conn.commit()
    return enriched_callbacks(conn, date_str)


def resolve_prediction_manual(
    conn: sqlite3.Connection, prediction_id: str, data: dict[str, Any], today: str | None = None
) -> dict[str, Any]:
    pred = _get_prediction(conn, prediction_id)
    if not pred:
        raise ValueError("找不到这条预测")
    if pred["status"] != "open":
        raise ValueError("这条预测已经回执，不能重复判定")
    status = str(data.get("status") or "")
    if status not in ("hit", "partial", "miss", "expected_not_happened", "unverifiable", "expired"):
        raise ValueError("status 只能是 hit / partial / miss / expected_not_happened / unverifiable / expired")
    if not str(data.get("outcome_summary") or "").strip():
        raise ValueError("outcome_summary（后来实际发生了什么）不能为空：回执要写事实，而不是只选一个状态")
    if not str(data.get("difference") or "").strip():
        raise ValueError("difference（差异 / 归因）不能为空：回执的核心是解释判断与事实的差距")
    if not str(data.get("next_time") or "").strip():
        raise ValueError("next_time（下次可改）不能为空：回执要能进入下一轮判断")
    grade = str(data.get("evidence_grade") or pred.get("basis_grade") or "C").upper()
    if grade not in EVIDENCE_GRADES:
        raise ValueError("evidence_grade 只能是 A / B / C / D")
    evidence_text = str(data.get("evidence_text") or "").strip()
    evidence = [{"type": "manual", "note": evidence_text or "人工回执，无补充证据文本。", "grade": grade, "recorded_at": now_iso()}]
    today = today or settings.today().isoformat()
    resolved = _finalize(
        conn, pred, status=status, outcome_summary=str(data.get("outcome_summary") or "").strip(),
        difference=str(data.get("difference") or "").strip(), next_time=str(data.get("next_time") or "").strip(),
        evidence=evidence, resolved_by="manual", date_str=today,
        grade_reflection=str(data.get("grade_reflection") or "").strip(),
        one_change=str(data.get("one_change") or "").strip(),
    )
    conn.commit()
    return resolved


def resolve_horizon_manual(
    conn: sqlite3.Connection, prediction_id: str, layer: str, data: dict[str, Any], today: str | None = None
) -> dict[str, Any]:
    pred = _get_prediction(conn, prediction_id)
    if not pred:
        raise ValueError("找不到这条预测")
    h = next((x for x in pred["horizons"] if x["layer"] == layer), None)
    if not h:
        raise ValueError("找不到这一层回执")
    if h["status"] != "open":
        raise ValueError("这一层已经回执，不能重复判定")
    status = str(data.get("status") or "")
    if status not in ("hit", "partial", "miss", "expected_not_happened", "unverifiable", "expired"):
        raise ValueError("status 只能是 hit / partial / miss / expected_not_happened / unverifiable / expired")
    if not str(data.get("outcome_summary") or "").strip():
        raise ValueError("outcome_summary（这一层的实际事实）不能为空")
    if not str(data.get("difference") or "").strip():
        raise ValueError("difference（这一层与主判断的差异 / 归因）不能为空")
    if not str(data.get("next_time") or "").strip():
        raise ValueError("next_time（这一层下次可改）不能为空")
    grade = str(data.get("evidence_grade") or pred.get("basis_grade") or "C").upper()
    if grade not in EVIDENCE_GRADES:
        raise ValueError("evidence_grade 只能是 A / B / C / D")
    evidence_text = str(data.get("evidence_text") or "").strip()
    evidence = [{"type": "manual", "note": evidence_text or "人工回执，无补充证据文本。", "grade": grade, "recorded_at": now_iso()}]
    resolved = _finalize_horizon(
        conn, pred, h, status=status, outcome_summary=str(data.get("outcome_summary") or "").strip(),
        difference=str(data.get("difference") or "").strip(), next_time=str(data.get("next_time") or "").strip(),
        evidence=evidence, resolved_by="manual", date_str=today or settings.today().isoformat(),
        grade_reflection=str(data.get("grade_reflection") or "").strip(),
        one_change=str(data.get("one_change") or "").strip(),
    )
    conn.commit()
    return resolved


def generate_shadow(conn: sqlite3.Connection, prediction_id: str, use_ai: bool = True) -> dict[str, Any]:
    pred = _get_prediction(conn, prediction_id)
    if not pred:
        raise ValueError("找不到这条预测")
    conf = float(pred.get("confidence") or 0)
    shadow: dict[str, Any] = {
        "opposite_claim": "", "reason": "", "confidence": round(max(0.0, min(1.0, 1.0 - conf)), 2),
        "generator": "rule", "model": "", "generated_at": now_iso(),
    }
    generated = False
    if use_ai:
        try:
            client = ai.AIClient()
            if client.configured:
                prompt = (
                    "请针对下面这条用户预测，生成一个有理有据的相反立场（反方判断）。"
                    "不是唱反调，而是指出一个可以被后续事实检验的相反可能。不得编造数据或引语，只基于给出的信息。"
                    "同时给出一个 0–1 的反方置信度。只输出 JSON："
                    '{"opposite_claim":"一句中文相反判断","reason":"2–3 句中文理由","confidence":0.4}。\n\n'
                    + json.dumps({
                        "对象": pred.get("target"), "用户的判断": pred.get("claim"), "立场": pred.get("stance_label"),
                        "阈值": pred.get("threshold"), "时间窗": pred.get("time_window"), "置信度": pred.get("confidence"),
                        "依据": pred.get("basis"), "依据标签": pred.get("basis_tags"), "证据等级": pred.get("basis_grade_label"),
                        "什么算错": pred.get("falsifiable_if"),
                    }, ensure_ascii=False)
                )
                data, res = client.chat_json(
                    [{"role": "system", "content": "你是严格的 A&R 反方审稿人。只输出合法 JSON。"}, {"role": "user", "content": prompt}],
                    temperature=0.35, max_tokens=500,
                )
                opposite = str(data.get("opposite_claim") or data.get("counter_claim") or "").strip()
                reason = str(data.get("reason") or data.get("rationale") or "").strip()
                if opposite and reason:
                    try:
                        sconf = float(data.get("confidence", shadow["confidence"]))
                    except (TypeError, ValueError):
                        sconf = shadow["confidence"]
                    shadow.update({
                        "opposite_claim": opposite, "reason": reason,
                        "confidence": round(max(0.0, min(1.0, sconf)), 2),
                        "generator": "ai", "model": res.get("model") or "",
                    })
                    generated = True
        except Exception as exc:  # noqa: BLE001
            log.warning("shadow generation failed, using rule fallback: %s", exc)
    if not generated:
        if pred.get("stance") == "reverse":
            opposite = f"相反立场：我认为「{pred.get('claim')}」并不成立，{pred.get('target') or '这个对象'}可能出现相反的结果。"
        else:
            opposite = f"相反立场：我认为「{pred.get('claim')}」未必会成立，{pred.get('target') or '这个对象'}可能给出相反的结果。"
        tags = "、".join(pred.get("basis_tags") or []) or "当前依据"
        shadow.update({
            "opposite_claim": opposite,
            "reason": f"反方会质疑：{tags}可能只捕捉了短期信号，证据等级为 {pred.get('basis_grade') or 'C'}，不足以支撑 {round(conf * 100)}% 的置信度。",
        })
    conn.execute("UPDATE predictions SET shadow_json=?, updated_at=? WHERE prediction_id=?", (json.dumps(shadow, ensure_ascii=False), now_iso(), prediction_id))
    conn.commit()
    return _get_prediction(conn, prediction_id) or {}


def enriched_callbacks(conn: sqlite3.Connection, date_str: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    if date_str:
        rows = conn.execute("SELECT * FROM prediction_callbacks WHERE date=? ORDER BY id DESC LIMIT ?", (date_str, limit)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM prediction_callbacks ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        payload = _loads(d.get("payload_json"), {})
        prow = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (d["prediction_id"],)).fetchone()
        pred = _attach_horizons(conn, _row_dict(prow)) if prow else None
        out.append({"id": d["id"], "prediction_id": d["prediction_id"], "date": d["date"], "kind": d["kind"],
                    "created_at": d["created_at"], "payload": payload, "prediction": pred})
    return out


def _rate(items: list[dict[str, Any]]) -> dict[str, Any]:
    eligible = [p for p in items if p["status"] in ("hit", "partial", "miss", "expected_not_happened")]
    n = len(eligible)
    hit = sum(1 for p in eligible if p["status"] == "hit")
    partial = sum(1 for p in eligible if p["status"] == "partial")
    miss = sum(1 for p in eligible if p["status"] in ("miss", "expected_not_happened"))
    avg_conf = round(sum(float(p.get("confidence") or 0) for p in eligible) / n, 3) if n else None
    adjusted = round((hit + 0.5 * partial) / n, 3) if n else None
    return {"total": len(items), "eligible": n, "hit": hit, "partial": partial, "miss": miss,
            "strict_hit_rate": round(hit / n, 3) if n else None,
            "adjusted_hit_rate": adjusted, "avg_confidence": avg_conf,
            "overconfidence": round(avg_conf - adjusted, 3) if (n and avg_conf is not None and adjusted is not None) else None}


def _shadow_status(status: str) -> str | None:
    if status == "hit":
        return "miss"
    if status == "miss":
        return "hit"
    if status == "partial":
        return "partial"
    return None


def _horizon_stats(items: list[dict[str, Any]]) -> dict[str, Any]:
    eligible = [x for x in items if x["status"] in ("hit", "partial", "miss", "expected_not_happened")]
    n = len(eligible)
    hit = sum(1 for x in eligible if x["status"] == "hit")
    partial = sum(1 for x in eligible if x["status"] == "partial")
    miss = sum(1 for x in eligible if x["status"] in ("miss", "expected_not_happened"))
    return {"total": len(items), "eligible": n, "hit": hit, "partial": partial, "miss": miss,
            "strict_hit_rate": round(hit / n, 3) if n else None,
            "adjusted_hit_rate": round((hit + 0.5 * partial) / n, 3) if n else None,
            "open": sum(1 for x in items if x["status"] == "open"),
            "unverifiable": sum(1 for x in items if x["status"] == "unverifiable"),
            "expired": sum(1 for x in items if x["status"] == "expired")}


def calibration_report(conn: sqlite3.Connection, month: str | None = None) -> dict[str, Any]:
    rows = [_row_dict(r) for r in conn.execute("SELECT * FROM predictions ORDER BY created_date, id").fetchall()]
    if month and month != "all":
        rows = [p for p in rows if (p.get("created_date") or "")[:7] == month]
    stats = {"total": len(rows)}
    for st in ("open", "hit", "partial", "miss", "expected_not_happened", "unverifiable", "expired"):
        stats[st] = sum(1 for p in rows if p["status"] == st)
    base = _rate(rows)
    stats.update({k: v for k, v in base.items() if k not in stats})
    by_category = []
    for key, label in CATEGORIES.items():
        group = [p for p in rows if (p.get("category") or "other") == key]
        if not group:
            continue
        r = _rate(group)
        r.update({"key": key, "label": label})
        by_category.append(r)
    buckets = [(0.0, 0.5, "0–50%"), (0.5, 0.7, "50–70%"), (0.7, 0.85, "70–85%"), (0.85, 1.0001, "85–100%")]
    by_confidence = []
    for lo, hi, label in buckets:
        group = [p for p in rows if lo <= float(p.get("confidence") or 0) < hi]
        if not group:
            continue
        r = _rate(group)
        r["label"] = label
        by_confidence.append(r)
    tag_counts: dict[str, list[dict[str, Any]]] = {}
    for p in rows:
        tags = list(p.get("basis_tags") or [])
        if not tags:
            text = p.get("basis") or ""
            tags = [t for t in BASIS_TAGS if t != "其他" and (t.split("/")[0] in text or t in text)]
        for t in set(tags):
            tag_counts.setdefault(t, []).append(p)
    by_basis = []
    for tag, group in sorted(tag_counts.items(), key=lambda kv: -len(kv[1])):
        r = _rate(group)
        r["label"] = tag
        by_basis.append(r)
    windows = [("0–7 天", 0, 7), ("8–14 天", 8, 14), ("15–30 天", 15, 30), ("31 天以上", 31, 99999)]
    by_window = []
    for label, lo, hi in windows:
        group = []
        for p in rows:
            try:
                days = (date.fromisoformat(p["check_after"]) - date.fromisoformat(p["created_date"])).days
            except (ValueError, TypeError, KeyError):
                continue
            if lo <= days <= hi:
                group.append(p)
        if not group:
            continue
        r = _rate(group)
        r["label"] = label
        by_window.append(r)
    # Stance and evidence-grade cuts.
    by_stance = []
    for key, label in STANCES.items():
        group = [p for p in rows if (p.get("stance") or "forward") == key]
        if not group:
            continue
        r = _rate(group)
        r.update({"key": key, "label": label})
        by_stance.append(r)
    by_evidence_grade = []
    for key, label in EVIDENCE_GRADES.items():
        group = [p for p in rows if (p.get("basis_grade") or "C") == key]
        if not group:
            continue
        r = _rate(group)
        r.update({"key": key, "label": f"{key} · {label}"})
        by_evidence_grade.append(r)
    # Shadow opposite judgment: it is the complement of the primary outcome.
    shadow_group = [p for p in rows if p.get("shadow") and p["status"] in ("hit", "partial", "miss")]
    shadow_items = [dict(p, status=_shadow_status(p["status"])) for p in shadow_group]
    shadow_user = _rate(shadow_group)
    shadow_bot = _rate(shadow_items)
    shadow_by_category = []
    for key, label in CATEGORIES.items():
        group = [p for p in shadow_group if (p.get("category") or "other") == key]
        if not group:
            continue
        u = _rate(group)
        s = _rate([dict(p, status=_shadow_status(p["status"])) for p in group])
        shadow_by_category.append({
            "key": key, "label": label, "n": u["eligible"],
            "user_adjusted_hit_rate": u["adjusted_hit_rate"], "shadow_adjusted_hit_rate": s["adjusted_hit_rate"],
            "user_strict_hit_rate": u["strict_hit_rate"], "shadow_strict_hit_rate": s["strict_hit_rate"],
        })
    shadow = {
        "n": shadow_user["eligible"], "user": shadow_user, "shadow": shadow_bot,
        "user_adjusted_hit_rate": shadow_user["adjusted_hit_rate"],
        "shadow_adjusted_hit_rate": shadow_bot["adjusted_hit_rate"],
        "ai_generated": sum(1 for p in shadow_group if (p.get("shadow") or {}).get("generator") == "ai"),
        "rule_generated": sum(1 for p in shadow_group if (p.get("shadow") or {}).get("generator") != "ai"),
        "by_category": shadow_by_category,
    }
    # Mechanical baseline: only chart predictions whose target was present at registration.
    base_group = [p for p in rows if p.get("baseline_prediction") in ("hit", "miss") and p["status"] in ("hit", "miss")]
    nb = len(base_group)
    baseline = {
        "n": nb, "rule": (base_group[0].get("baseline_rule") if base_group else BASELINE_RULE),
        "user_hits": sum(1 for p in base_group if p["status"] == "hit"),
        "baseline_hits": sum(1 for p in base_group if p["baseline_prediction"] == "hit"),
    }
    baseline["user_hit_rate"] = round(baseline["user_hits"] / nb, 3) if nb else None
    baseline["baseline_hit_rate"] = round(baseline["baseline_hits"] / nb, 3) if nb else None
    baseline["delta"] = round((baseline["user_hit_rate"] or 0) - (baseline["baseline_hit_rate"] or 0), 3) if nb else None
    # Horizon layers for this prediction set.
    by_horizon = []
    ids = [p["prediction_id"] for p in rows]
    if ids:
        marks = ",".join("?" for _ in ids)
        hrows = [_horizon_dict(r) for r in conn.execute(f"SELECT * FROM prediction_horizons WHERE prediction_id IN ({marks})", ids).fetchall()]
    else:
        hrows = []
    for key, label in LAYERS.items():
        group = [h for h in hrows if h.get("layer") == key]
        if not group:
            continue
        r = _horizon_stats(group)
        r.update({"key": key, "label": label})
        by_horizon.append(r)
    narrative: list[str] = []
    if stats["eligible"] == 0:
        narrative.append("目前还没有已回执的预测（hit / partial / miss），先积累几条，校准报告才有意义。")
    elif stats["eligible"] < CALIBRATION_MIN_N:
        narrative.append(f"当前可校准样本 {stats['eligible']} 条，少于 {CALIBRATION_MIN_N} 条。先不下命中率或过度自信的结论；继续积累，并优先检查每条预测是否可证伪、阈值是否清楚。")
    else:
        if stats["adjusted_hit_rate"] is not None:
            narrative.append(f"当前可校准样本 {stats['eligible']} 条，实际命中率（partial 按一半计）为 {round((stats['adjusted_hit_rate'] or 0) * 100)}%，平均置信度 {round((stats['avg_confidence'] or 0) * 100)}%。")
        if stats.get("overconfidence") is not None and stats["overconfidence"] > 0.08:
            narrative.append(f"整体置信度比实际命中率高 {round(stats['overconfidence'] * 100)} 个百分点，存在过度自信倾向。")
        elif stats.get("overconfidence") is not None and stats["overconfidence"] < -0.08:
            narrative.append(f"实际命中率比你的平均置信度高 {round(-stats['overconfidence'] * 100)} 个百分点——你可能偏保守。")
        cats = [c for c in by_category if c["eligible"] >= CALIBRATION_MIN_N]
        if len(cats) >= 2:
            best = max(cats, key=lambda c: c["adjusted_hit_rate"] or 0)
            worst = min(cats, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按类型看：『{best['label']}』当前更稳（{round((best['adjusted_hit_rate'] or 0) * 100)}%，n={best['eligible']}），『{worst['label']}』更需要校准（{round((worst['adjusted_hit_rate'] or 0) * 100)}%，n={worst['eligible']}）。样本小，只作下一步假设。")
        bases = [b for b in by_basis if b["eligible"] >= CALIBRATION_MIN_N]
        if bases:
            top = max(bases, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按依据看：带『{top['label']}』标签的预测当前表现最高（{round((top['adjusted_hit_rate'] or 0) * 100)}%，n={top['eligible']}）——下一轮可以把它当作必要条件来检验。")
        windows = [w for w in by_window if w["eligible"] >= CALIBRATION_MIN_N]
        if windows:
            bestw = max(windows, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按时间窗看：目前『{bestw['label']}』窗口内的预测更准（{round((bestw['adjusted_hit_rate'] or 0) * 100)}%，n={bestw['eligible']}）。留意自己是否系统性高估或低估传导速度。")
    if shadow["n"] >= CALIBRATION_MIN_N:
        narrative.append(f"影子反方：在 {shadow['n']} 条可对比预测里，你的调整命中率是 {round((shadow['user_adjusted_hit_rate'] or 0) * 100)}%，反方是 {round((shadow['shadow_adjusted_hit_rate'] or 0) * 100)}%。反方立场是原判断的补集，重点看你在哪类判断上低于 50%。")
    if baseline["n"] >= CALIBRATION_MIN_N:
        narrative.append(f"机械基准：在 {baseline['n']} 条可对比的榜单预测里，你的严格命中率 {round((baseline['user_hit_rate'] or 0) * 100)}%，简单规则 {round((baseline['baseline_hit_rate'] or 0) * 100)}%。只有明显超过机械规则，才说明你用了额外信号。")
    return {
        "month": month or "all", "stats": stats, "by_category": by_category, "by_confidence": by_confidence,
        "by_basis": by_basis, "by_window": by_window, "by_stance": by_stance,
        "by_evidence_grade": by_evidence_grade, "by_horizon": by_horizon, "shadow": shadow,
        "baseline": baseline, "narrative": narrative,
    }


def open_due(conn: sqlite3.Connection, today: str | None = None) -> list[dict[str, Any]]:
    today = today or settings.today().isoformat()
    rows = [_row_dict(r) for r in conn.execute("SELECT * FROM predictions WHERE status='open' ORDER BY check_after ASC, id ASC").fetchall()]
    return [p for p in rows if (p.get("check_after") or "") <= today]


def open_horizon_due(conn: sqlite3.Connection, today: str | None = None) -> list[dict[str, Any]]:
    today = today or settings.today().isoformat()
    rows = conn.execute(
        "SELECT h.*, p.target AS pred_target, p.claim AS pred_claim, p.category AS pred_category FROM prediction_horizons h "
        "JOIN predictions p ON p.prediction_id=h.prediction_id WHERE h.status='open' AND h.check_after <= ? "
        "ORDER BY h.check_after ASC, h.id ASC",
        (today,),
    ).fetchall()
    out = []
    for r in rows:
        d = _horizon_dict(r)
        d.update({
            "prediction_id": r["prediction_id"], "target": r["pred_target"], "claim": r["pred_claim"],
            "category": r["pred_category"],
        })
        out.append(d)
    return out


def _iso_week(date_str: str) -> str:
    try:
        d = date.fromisoformat(date_str)
    except (TypeError, ValueError):
        return ""
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"


def site_ledger(conn: sqlite3.Connection, today: str | None = None) -> dict[str, Any]:
    today = today or settings.today().isoformat()
    items = [_attach_horizons(conn, _row_dict(r)) for r in conn.execute("SELECT * FROM predictions ORDER BY created_at DESC, id DESC").fetchall()]
    for p in items:
        p["is_due"] = p["status"] == "open" and (p.get("check_after") or "") <= today
        for h in p.get("horizons") or []:
            h["is_due"] = h["status"] == "open" and (h.get("check_after") or "") <= today
    months = sorted({(p.get("created_date") or "")[:7] for p in items if p.get("created_date")}, reverse=True)
    calibrations = {"all": calibration_report(conn, "all")}
    for m in months:
        calibrations[m] = calibration_report(conn, m)
    due = open_due(conn, today)
    h_due = [{"prediction_id": p["prediction_id"], "target": p.get("target"), "claim": p.get("claim")} | h
             for p in items for h in (p.get("horizons") or [])
             if h["status"] == "open" and (h.get("check_after") or "") <= today]
    week_key = _iso_week(today)
    reverse_this_week = sum(1 for p in items if (p.get("stance") or "forward") == "reverse" and _iso_week(p.get("created_date") or "") == week_key)
    return {
        "available": True,
        "calibration_min_n": CALIBRATION_MIN_N,
        "items": items,
        "callbacks": enriched_callbacks(conn, None, 100),
        "due": due,
        "horizon_due": h_due,
        "stats": calibrations["all"]["stats"],
        "calibrations": calibrations,
        "months": months,
        "categories": CATEGORIES,
        "status_labels": STATUS_LABELS,
        "basis_tags": BASIS_TAGS,
        "chart_keys": CHART_KEYS,
        "chart_labels": CHART_LABELS,
        "layers": LAYERS,
        "stances": STANCES,
        "evidence_grades": EVIDENCE_GRADES,
        "baseline_rule": BASELINE_RULE,
        "week_key": week_key,
        "reverse_this_week": reverse_this_week,
        "reverse_total": sum(1 for p in items if (p.get("stance") or "forward") == "reverse"),
        "generated_at": now_iso(),
    }
