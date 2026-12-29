"""Prediction ledger with callback/resolution and calibration reports.

Closed loop: register a falsifiable prediction -> due/keyword scan -> evidence
receipt -> calibration statistics -> next-round follow-up questions.
"""
from __future__ import annotations

import json
import re
import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from .config import settings
from .db import now_iso
from .normalize import normalize_title, source_display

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
    "unverifiable": "无法验证", "expired": "已过期",
}
BASIS_TAGS = ["TikTok/短视频", "电台", "电视/媒体", "流媒体/歌单", "粉丝购买/实体", "tie-up/IP", "现场/巡演", "其他"]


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
    d["status_label"] = STATUS_LABELS.get(d.get("status") or "open", d.get("status") or "")
    d["category_label"] = CATEGORIES.get(d.get("category") or "other", d.get("category") or "")
    d["source_labels"] = [CHART_LABELS.get(x, "新闻关键词" if x == "news" else "人工回执") for x in d["sources"]]
    return d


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


def _next_prediction_id(conn: sqlite3.Connection, date_str: str) -> str:
    n = conn.execute("SELECT COUNT(*) n FROM predictions WHERE created_date = ?", (date_str,)).fetchone()["n"]
    return f"{date_str}-{n + 1:03d}"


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
    if not target:
        raise ValueError("target（预测对象）不能为空")
    claim = str(data.get("claim") or "").strip()
    if not claim:
        raise ValueError("claim（一句话判断）不能为空")
    if not artist and not title and not str(data.get("target") or "").strip():
        raise ValueError("至少要填写 target，或 artist / title 中的一项")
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
    raw_sources = data.get("sources") or []
    if isinstance(raw_sources, str):
        raw_sources = [raw_sources]
    sources = [str(s) for s in raw_sources if str(s) in CHART_KEYS or str(s) in ("news", "manual")]
    if len(sources) != len(raw_sources):
        raise ValueError("sources 只能包含榜单键、news 或 manual")
    if not sources:
        sources = ["manual"] if not raw_sources else []
    if not sources:
        raise ValueError("至少选择一个验证源")
    chart_sources = [s for s in sources if s in CHART_KEYS]
    if len(chart_sources) > 1:
        raise ValueError("一次预测只指定一个主要榜单验证源；其他信号可放进 basis")
    threshold = str(data.get("threshold") or "").strip()
    if chart_sources and not _parse_threshold(threshold):
        raise ValueError("榜单预测的 threshold 必须可比较，例如 rank <= 20")
    falsifiable_if = str(data.get("falsifiable_if") or "").strip()
    if not falsifiable_if:
        raise ValueError("falsifiable_if（什么情况下算错）不能为空：没有它就无法回执")
    basis = str(data.get("basis") or "").strip()
    if not basis:
        raise ValueError("basis（当时的依据）不能为空")
    raw_tags = data.get("basis_tags") or []
    if isinstance(raw_tags, str):
        raw_tags = [raw_tags]
    tags = [str(t) for t in raw_tags if str(t) in BASIS_TAGS]
    if len(tags) != len(raw_tags):
        raise ValueError("basis_tags 含有未定义的依据标签")
    baseline_week_date = None
    for src in sources:
        if src in CHART_KEYS:
            snap = _chart_snapshot(conn, src)
            if snap:
                baseline_week_date = snap[0]["week_date"]
            break
    time_window = str(data.get("time_window") or "").strip() or (
        f"{check_after} 之后 · " + " / ".join(CHART_LABELS.get(s, "新闻关键词" if s == "news" else "人工回执") for s in sources)
    )
    pid = _next_prediction_id(conn, date_str)
    conn.execute(
        """
        INSERT INTO predictions(prediction_id, created_at, created_date, category, target, artist, title, claim, direction,
            threshold, time_window, check_after, check_until, confidence, basis, basis_tags_json, falsifiable_if,
            sources_json, status, baseline_week_date, updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            pid, created_at, date_str, category, target, artist, title, claim, str(data.get("direction") or ""),
            threshold, time_window, check_after, check_until, confidence, basis,
            json.dumps(tags, ensure_ascii=False), falsifiable_if,
            json.dumps(sources, ensure_ascii=False), "open", baseline_week_date, now_iso(),
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (pid,)).fetchone()
    return _row_dict(row)


def _followups(pred: dict[str, Any], status: str) -> list[dict[str, str]]:
    label = STATUS_LABELS.get(status, status)
    conf = int(round(float(pred.get("confidence") or 0) * 100))
    return [
        {"kind": "attribution", "label": "归因追问", "question": f"这次{label}，最关键的单一信号是什么？它在你当时的依据里出现过吗？"},
        {"kind": "counterfactual", "label": "反事实追问", "question": "如果去掉那个信号，或把它反转，结果会怎样？"},
        {"kind": "next_bet", "label": "下一注追问", "question": f"基于这次校准，下一次同类判断你愿意把置信度调到多少（这次是 {conf}%），为什么？"},
    ]


def _add_callback(conn: sqlite3.Connection, pid: str, date_str: str, kind: str, payload: dict[str, Any]) -> None:
    conn.execute(
        "INSERT OR IGNORE INTO prediction_callbacks(prediction_id, date, kind, created_at, payload_json) VALUES(?,?,?,?,?)",
        (pid, date_str, kind, now_iso(), json.dumps(payload, ensure_ascii=False)),
    )


def _finalize(conn: sqlite3.Connection, pred: dict[str, Any], *, status: str, outcome_summary: str,
              difference: str, next_time: str, evidence: list[dict[str, Any]], resolved_by: str,
              date_str: str) -> dict[str, Any]:
    resolved_at = now_iso()
    followups = _followups(pred, status)
    conn.execute(
        """
        UPDATE predictions SET status=?, resolved_at=?, outcome_summary=?, difference=?, next_time=?,
            evidence_json=?, followups_json=?, resolved_by=?, updated_at=? WHERE prediction_id=?
        """,
        (status, resolved_at, outcome_summary, difference, next_time, json.dumps(evidence, ensure_ascii=False),
         json.dumps(followups, ensure_ascii=False), resolved_by, now_iso(), pred["prediction_id"]),
    )
    payload = {
        "status": status, "status_label": STATUS_LABELS.get(status, status), "outcome_summary": outcome_summary,
        "difference": difference, "next_time": next_time, "evidence": evidence, "followups": followups,
        "resolved_by": resolved_by, "resolved_at": resolved_at,
    }
    _add_callback(conn, pred["prediction_id"], date_str, "resolution", payload)
    row = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (pred["prediction_id"],)).fetchone()
    return _row_dict(row)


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
            # Target-only predictions (the common quick-entry form) still get
            # a light keyword signal. This never resolves the prediction.
            hit = True
        if hit:
            out.append(
                {"title": r["title"], "url": r["url"], "source": r["source"],
                 "source_name": source_display(r["source"] or ""), "published_at": r["published_at"]}
            )
            if len(out) >= limit:
                break
    return out


def scan_predictions(conn: sqlite3.Connection, date_str: str | None = None) -> list[dict[str, Any]]:
    date_str = date_str or settings.today().isoformat()
    rows = [dict(r) for r in conn.execute("SELECT * FROM predictions WHERE status='open' ORDER BY id").fetchall()]
    for row in rows:
        pred = _row_dict(row)
        # 1) deadline expiry
        if pred.get("check_until") and date_str > pred["check_until"] and (pred.get("check_after") or "") <= date_str:
            _finalize(
                conn, pred, status="expired", outcome_summary="已超过最晚验证日，事实仍未完成确认。",
                difference="时间窗已经关闭：这条预测没有在可验证窗口内得到结论。",
                next_time="下一次把时间窗写得更具体，并提前写下最早/最晚验证日期。",
                evidence=[{"type": "deadline", "note": f"check_until={pred['check_until']}"}],
                resolved_by="auto", date_str=date_str,
            )
            continue
        # 2) keyword light-signal scan (all open predictions)
        if "news" in pred["sources"] or not any(s in CHART_KEYS for s in pred["sources"]):
            articles = _related_articles(conn, pred)
            if articles:
                _add_callback(conn, pred["prediction_id"], date_str, "signal",
                              {"articles": articles, "note": "出现相关信号（轻提醒）；尚未判定命中 / 未命中。"})
        # 3) due scan for chart predictions
        if not (pred.get("check_after") or "") <= date_str:
            continue
        chart_key = next((s for s in pred["sources"] if s in CHART_KEYS), None)
        if not chart_key:
            continue
        snap = _chart_snapshot(conn, chart_key)
        if not snap:
            _finalize(
                conn, pred, status="unverifiable", outcome_summary="数据源里还没有可用的榜单快照。",
                difference="无法对比：验证源没有数据。",
                next_time="确认验证源是否抓取中；下次同类预测先检查数据源可用性。",
                evidence=[{"type": "data_unavailable", "note": f"no snapshot for {chart_key}"}],
                resolved_by="auto", date_str=date_str,
            )
            continue
        snap_row, entries = snap
        baseline = pred.get("baseline_week_date")
        if baseline and snap_row["week_date"] <= baseline:
            continue  # waiting for a newer chart snapshot
        parsed = _parse_threshold(pred.get("threshold"))
        if not parsed:
            _finalize(
                conn, pred, status="unverifiable", outcome_summary="阈值无法解析为可自动比较的排名条件。",
                difference="需要人工回执：请把 threshold 写成如 `rank <= 20` 的形式。",
                next_time="下次用明确的阈值格式（例：rank <= 20）。",
                evidence=[{"type": "threshold_parse_error", "note": str(pred.get("threshold") or "")}],
                resolved_by="auto", date_str=date_str,
            )
            continue
        op, n = parsed
        entry = _match_entry(entries, pred.get("artist") or "", pred.get("title") or "", pred.get("target") or "")
        coverage = max((e.get("rank") or 0) for e in entries) if entries else 0
        chart_label = CHART_LABELS.get(chart_key, chart_key)
        ev: list[dict[str, Any]] = []
        if entry:
            rank = entry["rank"]
            hit = _compare(rank, op, n)
            status = "hit" if hit else "miss"
            outcome = f"{snap_row['week_date']} 的 {chart_label}：{entry.get('artist','')}《{entry.get('title','')}》第 {rank} 位（{entry.get('points_text') or '数据'} {entry.get('points') or ''} {entry.get('points_unit') or ''}）。阈值 {op} {n}。"
            gap = abs(rank - n)
            difference = (f"命中：实际第 {rank} 位，落在阈值 {op} {n} 内。" if hit else f"未命中：实际第 {rank} 位，与阈值 {op} {n} 相差 {gap} 位。")
            next_time = ("保留本次依据中真正起作用的信号；下一次同类判断可保持或小幅上调置信度。" if hit
                         else "下次把『依据标签』里的关键信号设为必要条件，再决定是否提高置信度；或把时间窗拉长一档。")
            ev.append({"type": "chart", "chart": chart_label, "chart_key": chart_key, "week_date": snap_row["week_date"],
                       "rank": rank, "title": entry.get("title"), "artist": entry.get("artist"),
                       "points": entry.get("points"), "points_text": entry.get("points_text"), "points_unit": entry.get("points_unit"),
                       "url": snap_row.get("url") or ""})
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
            ev.append({"type": "chart_absence", "chart": chart_label, "chart_key": chart_key, "week_date": snap_row["week_date"],
                       "coverage": coverage, "matched": False, "url": snap_row.get("url") or ""})
        _finalize(conn, pred, status=status, outcome_summary=outcome, difference=difference, next_time=next_time,
                  evidence=ev, resolved_by="auto", date_str=date_str)
    conn.commit()
    return enriched_callbacks(conn, date_str)


def resolve_prediction_manual(
    conn: sqlite3.Connection, prediction_id: str, data: dict[str, Any], today: str | None = None
) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (prediction_id,)).fetchone()
    if not row:
        raise ValueError("找不到这条预测")
    pred = _row_dict(row)
    if pred["status"] != "open":
        raise ValueError("这条预测已经回执，不能重复判定")
    status = str(data.get("status") or "")
    if status not in ("hit", "partial", "miss", "unverifiable", "expired"):
        raise ValueError("status 只能是 hit / partial / miss / unverifiable / expired")
    evidence_text = str(data.get("evidence_text") or "").strip()
    evidence = [{"type": "manual", "note": evidence_text, "recorded_at": now_iso()}] if evidence_text else [{"type": "manual", "note": "人工回执，无补充证据文本。"}]
    today = today or settings.today().isoformat()
    if str(data.get("outcome_summary") or "").strip() == "":
        raise ValueError("outcome_summary（后来实际发生了什么）不能为空：回执要写事实，而不是只选一个状态")
    if str(data.get("difference") or "").strip() == "":
        raise ValueError("difference（差异 / 归因）不能为空：回执的核心是解释判断与事实的差距")
    if str(data.get("next_time") or "").strip() == "":
        raise ValueError("next_time（下次可改）不能为空：回执要能进入下一轮判断")
    resolved = _finalize(
        conn, pred, status=status, outcome_summary=str(data.get("outcome_summary") or "").strip() or "人工回执",
        difference=str(data.get("difference") or "").strip(), next_time=str(data.get("next_time") or "").strip(),
        evidence=evidence, resolved_by="manual", date_str=today,
    )
    conn.commit()
    return resolved


def enriched_callbacks(conn: sqlite3.Connection, date_str: str | None = None, limit: int = 40) -> list[dict[str, Any]]:
    if date_str:
        rows = conn.execute("SELECT * FROM prediction_callbacks WHERE date=? ORDER BY id DESC LIMIT ?", (date_str, limit)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM prediction_callbacks ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        payload = _loads(d.get("payload_json"), {})
        prow = conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (d["prediction_id"],)).fetchone()
        out.append({"id": d["id"], "prediction_id": d["prediction_id"], "date": d["date"], "kind": d["kind"],
                    "created_at": d["created_at"], "payload": payload, "prediction": _row_dict(prow) if prow else None})
    return out


def _rate(items: list[dict[str, Any]]) -> dict[str, Any]:
    eligible = [p for p in items if p["status"] in ("hit", "partial", "miss")]
    n = len(eligible)
    hit = sum(1 for p in eligible if p["status"] == "hit")
    partial = sum(1 for p in eligible if p["status"] == "partial")
    miss = sum(1 for p in eligible if p["status"] == "miss")
    avg_conf = round(sum(float(p.get("confidence") or 0) for p in eligible) / n, 3) if n else None
    adjusted = round((hit + 0.5 * partial) / n, 3) if n else None
    return {"total": len(items), "eligible": n, "hit": hit, "partial": partial, "miss": miss,
            "strict_hit_rate": round(hit / n, 3) if n else None,
            "adjusted_hit_rate": adjusted, "avg_confidence": avg_conf,
            "overconfidence": round(avg_conf - adjusted, 3) if (n and avg_conf is not None and adjusted is not None) else None}


def calibration_report(conn: sqlite3.Connection, month: str | None = None) -> dict[str, Any]:
    rows = [_row_dict(r) for r in conn.execute("SELECT * FROM predictions ORDER BY created_date, id").fetchall()]
    if month and month != "all":
        rows = [p for p in rows if (p.get("created_date") or "")[:7] == month]
    stats = {"total": len(rows)}
    for st in ("open", "hit", "partial", "miss", "unverifiable", "expired"):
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
    narrative: list[str] = []
    if stats["eligible"] == 0:
        narrative.append("目前还没有已回执的预测（hit / partial / miss），先积累几条，校准报告才有意义。")
    else:
        if stats["adjusted_hit_rate"] is not None:
            narrative.append(f"当前可校准样本 {stats['eligible']} 条，实际命中率（partial 按一半计）为 {round((stats['adjusted_hit_rate'] or 0) * 100)}%，平均置信度 {round((stats['avg_confidence'] or 0) * 100)}%。")
        if stats.get("overconfidence") is not None and stats["overconfidence"] > 0.08:
            narrative.append(f"整体置信度比实际命中率高 {round(stats['overconfidence'] * 100)} 个百分点，存在过度自信倾向。")
        elif stats.get("overconfidence") is not None and stats["overconfidence"] < -0.08:
            narrative.append(f"实际命中率比你的平均置信度高 {round(-stats['overconfidence'] * 100)} 个百分点——你可能偏保守。")
        cats = [c for c in by_category if c["eligible"] >= 2]
        if len(cats) >= 2:
            best = max(cats, key=lambda c: c["adjusted_hit_rate"] or 0)
            worst = min(cats, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按类型看：『{best['label']}』当前更稳（{round((best['adjusted_hit_rate'] or 0) * 100)}%，n={best['eligible']}），『{worst['label']}』更需要校准（{round((worst['adjusted_hit_rate'] or 0) * 100)}%，n={worst['eligible']}）。样本小，只作下一步假设。")
        bases = [b for b in by_basis if b["eligible"] >= 2]
        if bases:
            top = max(bases, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按依据看：带『{top['label']}』标签的预测当前表现最高（{round((top['adjusted_hit_rate'] or 0) * 100)}%，n={top['eligible']}）——下一轮可以把它当作必要条件来检验。")
        if by_window:
            bestw = max(by_window, key=lambda c: c["adjusted_hit_rate"] or 0)
            narrative.append(f"按时间窗看：目前『{bestw['label']}』窗口内的预测更准（{round((bestw['adjusted_hit_rate'] or 0) * 100)}%，n={bestw['eligible']}）。留意自己是否系统性高估或低估传导速度。")
    return {
        "month": month or "all", "stats": stats, "by_category": by_category, "by_confidence": by_confidence,
        "by_basis": by_basis, "by_window": by_window, "narrative": narrative,
    }


def open_due(conn: sqlite3.Connection, today: str | None = None) -> list[dict[str, Any]]:
    today = today or settings.today().isoformat()
    rows = [_row_dict(r) for r in conn.execute("SELECT * FROM predictions WHERE status='open' ORDER BY check_after ASC, id ASC").fetchall()]
    return [p for p in rows if (p.get("check_after") or "") <= today]


def site_ledger(conn: sqlite3.Connection, today: str | None = None) -> dict[str, Any]:
    today = today or settings.today().isoformat()
    items = [_row_dict(r) for r in conn.execute("SELECT * FROM predictions ORDER BY created_at DESC, id DESC").fetchall()]
    for p in items:
        p["is_due"] = p["status"] == "open" and (p.get("check_after") or "") <= today
    months = sorted({(p.get("created_date") or "")[:7] for p in items if p.get("created_date")}, reverse=True)
    calibrations = {"all": calibration_report(conn, "all")}
    for m in months:
        calibrations[m] = calibration_report(conn, m)
    return {
        "available": True,
        "items": items,
        "callbacks": enriched_callbacks(conn, None, 60),
        "due": open_due(conn, today),
        "stats": calibrations["all"]["stats"],
        "calibrations": calibrations,
        "months": months,
        "categories": CATEGORIES,
        "status_labels": STATUS_LABELS,
        "basis_tags": BASIS_TAGS,
        "chart_keys": CHART_KEYS,
        "chart_labels": CHART_LABELS,
        "generated_at": now_iso(),
    }
