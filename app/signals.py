"""Rule-based chart signal detection ("值得追问的变化")."""

from __future__ import annotations

import json
import sqlite3
from datetime import date
from typing import Any

from .config import settings
from .db import get_meta, now_iso
from .normalize import EVENT_TYPES, mentions_sony, normalize_title

CHART_SHORT = {
    ("oricon", "js"): "Oricon 单曲",
    ("oricon", "ja"): "Oricon 专辑",
    ("oricon", "dis"): "Oricon 数字单曲",
    ("oricon", "st"): "Oricon 流媒体",
    ("oricon", "cos"): "Oricon 合算单曲",
    ("oricon", "coa"): "Oricon 合算专辑",
    ("billboard_japan", "hot100"): "Billboard Japan Hot 100",
    ("billboard_japan", "hot_albums"): "Billboard Japan Hot Albums",
}


def _key(title: str, artist: str) -> str:
    return normalize_title(title) + "|" + normalize_title(artist)


def refresh_chart_sony_flags(conn: sqlite3.Connection) -> None:
    """Re-evaluate the 'Sony-related' flag on stored chart rows using current roster/labels."""
    rows = conn.execute("SELECT id, artist, title, label, is_sony FROM chart_entries").fetchall()
    for r in rows:
        flag = 1 if mentions_sony(
            f"{r['label'] or ''} {r['artist'] or ''} {r['title'] or ''}",
            company=r["label"] or "", artists=[r["artist"] or ""],
        ) else 0
        if flag != (r["is_sony"] or 0):
            conn.execute("UPDATE chart_entries SET is_sony=? WHERE id=?", (flag, r["id"]))


def _num(v: Any) -> str:
    if v is None:
        return ""
    try:
        return f"{float(v):,.0f}"
    except (TypeError, ValueError):
        return str(v)


def latest_snapshots(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT s.* FROM chart_snapshots s
        JOIN (SELECT source, code, MAX(week_date) AS wd FROM chart_snapshots GROUP BY source, code) m
          ON m.source = s.source AND m.code = s.code AND m.wd = s.week_date
        ORDER BY s.source, s.code
        """
    ).fetchall()
    return [dict(r) for r in rows]


def snapshot_entries(conn: sqlite3.Connection, snapshot_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM chart_entries WHERE snapshot_id = ? ORDER BY rank", (snapshot_id,)
    ).fetchall()
    return [dict(r) for r in rows]


def _prev_snapshot(conn: sqlite3.Connection, source: str, code: str, week_date: str) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT * FROM chart_snapshots WHERE source=? AND code=? AND week_date < ? ORDER BY week_date DESC LIMIT 1",
        (source, code, week_date),
    ).fetchone()
    return dict(row) if row else None


def _history_weeks(conn: sqlite3.Connection, source: str, code: str, title: str, artist: str) -> int:
    rows = conn.execute(
        "SELECT week_date, title, artist FROM chart_entries WHERE source=? AND code=? ORDER BY week_date",
        (source, code),
    ).fetchall()
    key = _key(title, artist)
    seen = {r["week_date"] for r in rows if _key(r["title"], r["artist"]) == key}
    return len(seen)


def _signal(
    week_date: str, kind: str, source: str, code: str, title: str, artist: str,
    headline: str, detail: str, question: str, evidence: dict[str, Any], score: float,
) -> dict[str, Any]:
    return {
        "week_date": week_date, "kind": kind, "source": source, "code": code, "title": title,
        "artist": artist, "headline": headline, "detail": detail, "question": question,
        "evidence_json": json.dumps(evidence, ensure_ascii=False), "score": round(score, 2),
    }


def rebuild_signals(conn: sqlite3.Connection) -> int:
    refresh_chart_sony_flags(conn)
    conn.commit()
    snaps = latest_snapshots(conn)
    total = 0
    by_chart: dict[tuple[str, str], dict[str, Any]] = {}
    latest_entries: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for s in snaps:
        entries = snapshot_entries(conn, s["id"])
        latest_entries[(s["source"], s["code"])] = entries
        by_chart[(s["source"], s["code"])] = s
    for s in snaps:
        source, code, week_date = s["source"], s["code"], s["week_date"]
        entries = latest_entries[(source, code)]
        prev = _prev_snapshot(conn, source, code, week_date)
        prev_entries = snapshot_entries(conn, prev["id"]) if prev else []
        prev_map = {_key(e["title"], e["artist"]): e for e in prev_entries}
        chart_name = CHART_SHORT.get((source, code), s.get("name") or code)
        conn.execute(
            "DELETE FROM signals WHERE source=? AND code=? AND week_date=?", (source, code, week_date)
        )
        new_signals: list[dict[str, Any]] = []
        # ---- per-entry movement / new entry / longevity ----
        for e in entries:
            key = _key(e["title"], e["artist"])
            prev_e = prev_map.get(key)
            prev_rank = e.get("last_rank")
            if prev_rank is None and prev_e:
                prev_rank = prev_e["rank"]
            status = e.get("status") or ""
            if prev_e is None and prev and not status:
                status = "NEW"
            delta = (prev_rank - e["rank"]) if (prev_rank is not None and e["rank"] is not None) else None
            weeks = e.get("weeks_on_chart") or _history_weeks(conn, source, code, e["title"], e["artist"])
            rank = e["rank"] or 0
            points_txt = f"{_num(e.get('points'))} {e.get('points_unit') or ''}".strip()
            base_ev = {
                "chart_name": chart_name, "chart_code": code, "week_date": week_date,
                "period_text": s.get("period_text") or "", "rank": rank, "prev_rank": prev_rank,
                "delta": delta, "points": e.get("points"), "points_text": e.get("points_text"),
                "points_unit": e.get("points_unit"), "release_date": e.get("release_date"),
                "label": e.get("label"), "weeks_on_chart": weeks, "status": status, "url": s.get("url"),
            }
            if rank <= 10 and (status == "NEW" or (prev is not None and prev_e is None and prev_rank is None)):
                sc = 30 + (11 - rank) * 2.2 + (4 if rank == 1 else 0) + (2 if source == "oricon" else 0)
                if rank == 1:
                    headline = f"{e['artist']}《{e['title']}》登顶{chart_name}"
                    detail = f"本期第 1 位。{('推定销量 ' + points_txt) if points_txt else ''}。"
                    question = (
                        "首发即登顶：托住它的是核心粉丝的集中购买、强势 tie-up 带来的大众曝光，"
                        "还是流媒体与电台的长尾？如果拿掉其中一项，它还能站上这个位置吗？"
                    )
                else:
                    headline = f"{e['artist']}《{e['title']}》新进入{chart_name}第 {rank} 位"
                    detail = f"空降/重返 TOP10 第 {rank} 位。{('本期数据 ' + points_txt) if points_txt else ''}。"
                    question = "它为什么能在这个位置出现？是艺人的既有基本盘、作品本身的传播力，还是渠道与特典设计？"
                new_signals.append(_signal(week_date, "new_entry_top10", source, code, e["title"], e["artist"], headline, detail, question, base_ev, sc))
            if delta is not None and delta >= 10:
                sc = 22 + min(delta, 40) * 0.5 + (4 if rank <= 10 else 0)
                headline = f"《{e['title']}》上升 {delta} 位至第 {rank} 位（{e['artist']}）"
                detail = f"从第 {prev_rank} 位升至第 {rank} 位。{('本期 ' + e.get('points_text', '') + ' ' + points_txt) if points_txt else ''}"
                question = "这一周发生了什么变化？新 tie-up、电视/电台露出、短视频挑战，还是发行/宣传节奏的切换？去来源里找一条可以验证的原因。"
                new_signals.append(_signal(week_date, "big_climber", source, code, e["title"], e["artist"], headline, detail, question, base_ev, sc))
            if delta is not None and delta <= -15:
                sc = 18 + min(-delta, 40) * 0.35
                headline = f"《{e['title']}》下滑 {-delta} 位至第 {rank} 位（{e['artist']}）"
                detail = f"从第 {prev_rank} 位降至第 {rank} 位。"
                question = "下滑是发行/曝光周期结束后的自然回落，还是被新作/强敌分流？流媒体与实体是否同步下滑？"
                new_signals.append(_signal(week_date, "big_drop", source, code, e["title"], e["artist"], headline, detail, question, base_ev, sc))
            if rank <= 10 and weeks and weeks >= 12:
                sc = 24 + min(weeks, 60) * 0.25
                headline = f"上榜第 {weeks} 周仍居第 {rank} 位（{e['artist']}《{e['title']}》）"
                detail = f"长尾表现：{weeks} 周后仍在 TOP10。"
                question = "它靠什么维持长尾——TikTok/短视频二创、KTV 点唱、剧集/广告持续露出，还是粉丝的周期性复购？这对“续推期”的企划有什么启发？"
                new_signals.append(_signal(week_date, "longevity", source, code, e["title"], e["artist"], headline, detail, question, base_ev, sc))
            if e.get("is_sony") and rank <= 5 and kind_ok(source, code):
                sc = 26 + (6 - rank) * 1.5
                headline = f"索尼相关作品进入{chart_name} TOP5：{e['artist']}《{e['title']}》第 {rank} 位"
                detail = f"发行元/艺人标记为索尼系。{('数据 ' + points_txt) if points_txt else ''}"
                question = "把这条当作案例：作品、宣伝、営業三环在这一周各自做了什么？哪一环是你可以直接观察到的？"
                new_signals.append(_signal(week_date, "sony_momentum", source, code, e["title"], e["artist"], headline, detail, question, base_ev, sc))
        # ---- Oricon physical vs streaming / cross-chart ----
        if source == "oricon" and code == "js":
            st_map = {_key(e["title"], e["artist"]): e for e in latest_entries.get(("oricon", "st"), [])}
            ds_map = {_key(e["title"], e["artist"]): e for e in latest_entries.get(("oricon", "dis"), [])}
            co_map = {_key(e["title"], e["artist"]): e for e in latest_entries.get(("oricon", "cos"), [])}
            st_avail = len(latest_entries.get(("oricon", "st"), []))
            for e in entries[:10]:
                key = _key(e["title"], e["artist"])
                st = st_map.get(key)
                ds = ds_map.get(key)
                co = co_map.get(key)
                st_rank = st["rank"] if st else None
                sales = e.get("points")
                if sales and e["rank"] <= 5 and (st_rank is None or st_rank > max(25, st_avail - 10)):
                    st_text = f"第 {st_rank} 位" if st_rank else f"未进前 {st_avail}（本次抓取范围）"
                    sc = 42 + (6 - e["rank"]) * 2.5 + (6 if sales >= 100000 else 0)
                    headline = f"实体第 {e['rank']}、流媒体{st_text}：{e['artist']}《{e['title']}》的两种热度"
                    detail = (
                        f"Oricon 周间单曲第 {e['rank']} 位，推定销量 {_num(sales)} 枚；"
                        f"同曲在 Oricon 周间流媒体榜{st_text}。"
                        + (f" 合算榜第 {co['rank']} 位。" if co else "")
                    )
                    question = (
                        f"一张单曲可以靠实体买到 {_num(sales)} 枚，但流媒体榜{st_text}："
                        "这更像是核心粉丝的集中购买，还是作品尚未破圈？如果由你负责下一阶段宣发，你会先补哪一个环节？"
                    )
                    ev = {
                        "chart_name": chart_name, "chart_code": code, "week_date": week_date,
                        "period_text": s.get("period_text") or "", "rank": e["rank"], "prev_rank": None,
                        "delta": None, "points": sales, "points_text": e.get("points_text"),
                        "points_unit": e.get("points_unit"), "release_date": e.get("release_date"),
                        "label": e.get("label"), "weeks_on_chart": None, "status": e.get("status"),
                        "url": s.get("url"), "sales": sales, "streaming_rank": st_rank,
                        "digital_rank": ds["rank"] if ds else None,
                        "combined_rank": co["rank"] if co else None,
                        "stream_points": st.get("points") if st else None,
                    }
                    new_signals.append(_signal(week_date, "physical_driven", source, code, e["title"], e["artist"], headline, detail, question, ev, sc))
                if st and st["rank"] <= 3 and (e["rank"] > 20 or key not in {_key(x["title"], x["artist"]) for x in entries[:20]}):
                    sc = 36
                    headline = f"流媒体第 {st['rank']} 位，实体单曲榜却在 20 名开外：{st['artist']}《{st['title']}》"
                    detail = f"Oricon 流媒体第 {st['rank']} 位（再生数 {_num(st.get('points'))} 回）；单曲榜第 {e['rank']} 位或未进前 20。"
                    question = "流媒体热度没有转化为实体购买：这是否说明它的受众更偏向“听歌不买碟”？对这类作品，实体 SKU 是否还应该是重点？"
                    ev = {
                        "chart_name": "Oricon 流媒体", "chart_code": "st", "week_date": week_date,
                        "period_text": s.get("period_text") or "", "rank": st["rank"], "points": st.get("points"),
                        "points_text": st.get("points_text"), "points_unit": "回", "url": s.get("url"),
                        "sales_rank": e["rank"],
                    }
                    new_signals.append(_signal(week_date, "streaming_driven", source, "st", st["title"], st["artist"], headline, detail, question, ev, sc))
        # cross-chart Hot100 vs Oricon combined (only if weeks close)
        if source == "billboard_japan" and code == "hot100":
            co_snap = by_chart.get(("oricon", "cos"))
            if co_snap:
                try:
                    d1 = date.fromisoformat(week_date)
                    d2 = date.fromisoformat(co_snap["week_date"])
                except ValueError:
                    d1 = d2 = None
                co_entries = latest_entries.get(("oricon", "cos"), [])
                co_top = co_entries[:20]
                if d1 and d2 and abs((d1 - d2).days) <= 10:
                    co_map = {_key(x["title"], x["artist"]): x for x in co_top}
                    for e in entries[:20]:
                        ce = co_map.get(_key(e["title"], e["artist"]))
                        if ce and abs((e["rank"] or 0) - (ce["rank"] or 0)) >= 10:
                            diff = abs(e["rank"] - ce["rank"])
                            sc = 28 + min(diff, 30) * 0.35
                            headline = f"同一首歌，两个榜差距 {diff} 位：{e['artist']}《{e['title']}》"
                            detail = (
                                f"Billboard Japan Hot 100 第 {e['rank']} 位（{week_date} 公开）；"
                                f"Oricon 周间合算单曲第 {ce['rank']} 位（对象周 {co_snap.get('period_text') or co_snap['week_date']}）。"
                            )
                            question = (
                                "Hot 100 综合了实体、下载、流媒体、广播与视频播放等指标；Oricon 合算则按实体+下载+流媒体换算。"
                                "这个差距提示它的强项更可能在哪个渠道？如果换一个榜单口径，你的“成功”叙事会怎么变？"
                            )
                            ev = {
                                "chart_name": "Billboard Japan Hot 100", "chart_code": "hot100",
                                "week_date": week_date, "rank": e["rank"], "points": e.get("points"),
                                "points_text": e.get("points_text"), "points_unit": "PT", "url": s.get("url"),
                                "oricon_combined_rank": ce["rank"], "oricon_week": co_snap["week_date"],
                                "oricon_points": ce.get("points"), "oricon_period": co_snap.get("period_text"),
                            }
                            new_signals.append(_signal(week_date, "cross_chart_gap", source, code, e["title"], e["artist"], headline, detail, question, ev, sc))
        # ---- insert (dedupe identical) ----
        seen: set[tuple[str, str, str]] = set()
        for sig in sorted(new_signals, key=lambda x: -x["score"]):
            k = (sig["kind"], sig["title"], sig["artist"])
            if k in seen:
                continue
            seen.add(k)
            conn.execute(
                """
                INSERT OR IGNORE INTO signals(week_date, kind, source, code, title, artist, headline, detail, question,
                    evidence_json, score, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    sig["week_date"], sig["kind"], sig["source"], sig["code"], sig["title"], sig["artist"],
                    sig["headline"], sig["detail"], sig["question"], sig["evidence_json"], sig["score"], now_iso(),
                ),
            )
            total += 1
    # Cross-chart counterintuitive rule: rank up while streaming does not rise.
    # Kept lazy to avoid a circular import at module load time.
    try:
        from .training import counterintuitive

        for item in (counterintuitive(conn).get("items") or [])[:2]:
            week = item.get("week_date") or ""
            if not week:
                continue
            detail = (
                f"{item['chart']} 第 {item['rank_prev']} → {item['rank_now']}（上升 {item['rank_delta']}）；"
                f"{item['stream_metric']} {item['stream_prev']} → {item['stream_now']}（变化 {item['stream_delta']}）。"
            )
            headline = f"反常识：{item['artist']}《{item['title']}》排名上升，{item['stream_metric']}却没升"
            sig = _signal(
                week, "counterintuitive", "oricon", "js", item["title"], item["artist"],
                headline, detail, item["question"],
                {"chart": item["chart"], "rank_prev": item["rank_prev"], "rank_now": item["rank_now"],
                 "stream_metric": item["stream_metric"], "stream_prev": item["stream_prev"], "stream_now": item["stream_now"]},
                58,
            )
            conn.execute(
                "INSERT OR IGNORE INTO signals(week_date, kind, source, code, title, artist, headline, detail, question, "
                "evidence_json, score, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (sig["week_date"], sig["kind"], sig["source"], sig["code"], sig["title"], sig["artist"],
                 sig["headline"], sig["detail"], sig["question"], sig["evidence_json"], sig["score"], now_iso()),
            )
            total += 1
    except Exception:
        pass
    return total


def kind_ok(source: str, code: str) -> bool:
    return True


def signal_candidates(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Signals belonging to the latest snapshot of each chart, best first."""
    rows = conn.execute(
        """
        SELECT s.* FROM signals s
        JOIN (
            SELECT source, code, MAX(week_date) AS wd FROM chart_snapshots GROUP BY source, code
        ) m ON m.source = s.source AND m.code = s.code AND m.wd = s.week_date
        ORDER BY s.score DESC, s.id ASC
        """
    ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["evidence"] = json.loads(d.get("evidence_json") or "{}")
        except json.JSONDecodeError:
            d["evidence"] = {}
        out.append(d)
    return out


def pick_chart_signal(conn: sqlite3.Connection, on_date: str, exclude: set[tuple[str, str, str]] | None = None) -> dict[str, Any] | None:
    cands = signal_candidates(conn)
    if not cands:
        return None
    if exclude:
        filtered = [c for c in cands if (c["source"], c["code"], c["title"]) not in exclude]
        cands = filtered or cands
    start = get_meta(conn, "start_date") or on_date
    try:
        day_index = (date.fromisoformat(on_date) - date.fromisoformat(start)).days
    except ValueError:
        day_index = 0
    # Rotate across the strongest handful so consecutive days feel fresh,
    # while day one always gets the single strongest signal.
    pool = cands[: min(6, len(cands))]
    return pool[max(0, day_index) % len(pool)]


def candidate_table(conn: sqlite3.Connection, sig: dict[str, Any]) -> list[dict[str, Any]]:
    """Rows for the evidence mini-table of a selected signal."""
    ev = sig.get("evidence") or {}
    source, code, week_date = sig["source"], sig["code"], sig["week_date"]
    rows = conn.execute(
        """
        SELECT e.rank, e.title, e.artist, e.points, e.points_text, e.points_unit, e.status, e.is_sony
        FROM chart_entries e JOIN chart_snapshots s ON s.id = e.snapshot_id
        WHERE s.source=? AND s.code=? AND s.week_date=? ORDER BY e.rank LIMIT 10
        """,
        (source, code, week_date),
    ).fetchall()
    out = [dict(r) for r in rows]
    return out
