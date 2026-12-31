"""Daily "3+1 (+cards)" editorial engine.

Structure follows the original conversation:
  ① chart signal  ② Sony promo event  ③ industry signal  +1 review
  + 日语小卡 + 知识卡 + 今日练习 (+ Sunday weekly integration)

The engine is rule-first.  An LLM (DeepSeek by default) may polish the prose;
hand-written editorial overrides under content/editorial/{date}.json always
take precedence over the rule text.
"""

from __future__ import annotations

import copy
import json
import logging
import sqlite3
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from . import ai, library, outputs, predictions
from .config import settings
from .db import get_meta, next_issue_no, now_iso
from .events import events_with_sources
from .normalize import (
    EVENT_TYPES,
    clean_text,
    json_dumps,
    load_json,
    normalize_title,
    one_line,
    source_display,
)
from .signals import candidate_table, pick_chart_signal
from .sources.news import fetch_billboard_body

log = logging.getLogger("sony.digest")

WEEKDAY_LABELS = library.WEEKDAY_LABELS

CHART_SOURCE_NAME = {"oricon": "ORICON", "billboard_japan": "Billboard JAPAN"}
CHART_SHORT = {
    ("oricon", "js"): "Oricon 单曲",
    ("oricon", "ja"): "Oricon 专辑",
    ("oricon", "dis"): "Oricon 数字单曲",
    ("oricon", "st"): "Oricon 流媒体",
    ("oricon", "cos"): "Oricon 合算单曲",
    ("oricon", "coa"): "Oricon 合算专辑",
    ("billboard_japan", "hot100"): "Billboard Hot 100",
    ("billboard_japan", "hot_albums"): "Billboard Hot Albums",
}

KIND_WHY = {
    "physical_driven": "同一首歌在『购买榜』与『收听榜』的位置差，就是渠道结构的 X 光片：它同时暴露了核心粉丝的购买力，以及作品尚未触达的人群。",
    "streaming_driven": "流媒体已经跑在前面、实体却没跟上：这迫使企划回答『这首歌的下一种收入与体验形态是什么』。",
    "new_entry_top10": "新进入 TOP10 是观察『发行与宣发如何把作品推上去』的最佳样本，尤其要看首周之后靠什么留住位置。",
    "big_climber": "单周大幅上升往往意味着某个外部变量刚刚发生（tie-up、电视露出、短视频挑战、发行节点）。找到它，比记住排名更重要。",
    "big_drop": "下滑同样有信息量：是宣发周期结束后的自然回落，还是听众被分流？区分两者决定要不要继续投入。",
    "longevity": "长尾是最难复制的部分：它说明作品进入了某种日常使用场景，而不只是发行周的粉丝动员。",
    "counterintuitive": "排名上升、流媒体却没有同步上升，说明排名的驱动力可能来自发行、曝光或一次性动员，而不是持续收听；先别急着庆祝，先找出哪里不对劲。",
    "cross_chart_gap": "同一个作品在两个榜单差距越大，越说明它的成功高度依赖某一两个渠道——这是判断其可持续性的入口。",
    "sony_momentum": "索尼相关作品进入 TOP5：把作品、宣伝、営業三环这一周的动作放在一起看，是一次完整的案例切片。",
}

LEARNING_WORDS = [
    "なぜ", "理由", "背景", "戦略", "仕掛け", "舞台裏", "分析", "ヒット", "記録", "初", "海外", "アジア",
    "グローバル", "ブランド", "コラボ", "タイアップ", "ツアー", "追加公演", "完走", "成功", "挑戦", "変革",
    "ファン", "コミュニティ", "グッズ", "再生数", "旋風", "快進撃", "ブーム", "現象", "示唆", "新たな", "目指す",
]

ANATOMY_FALLBACK: dict[str, dict[str, str]] = {
    "business": {
        "chain_zh": "组织与资本层：通常由经营/事业开发主导，A&R 与各厂牌在之后承接具体业务落地。",
        "constraint_zh": "常见约束是资源互补与时间窗口——自建太慢、单干不划算，才会用合资、提携或取得股权来绑定长期利益。",
        "transferable_zh": "可迁移的不是『资本动作』本身，而是识别『我缺的资源能否用合作换进来』，以及能否把一次性合作变成长期结构。",
        "mvu_zh": "个人/校园最小版：找到一个互补的社团或创作者，共同做一次署名清晰的小项目，把分工、周期与产出写成文档。",
    },
    "release": {
        "chain_zh": "作品发行：A&R（制作）牵头，宣伝与営業在发行节点前后接力。",
        "constraint_zh": "常见约束是注意力窗口与发行节奏：物料、媒体露出、平台资源必须在同一时间点对齐。",
        "transferable_zh": "把『发布』看成一条时间线而不是一个瞬间：预告、MV、媒体露出、发行周与续推期各解决什么。",
        "mvu_zh": "给一首你喜欢的歌做一张『发行前 4 周—发行周—发行后 2 周』的宣发时间线复盘卡。",
    },
    "tie_up": {
        "chain_zh": "宣伝/合作：作品被外部内容或品牌采用，把歌曲直接带入新的受众场景。",
        "constraint_zh": "常见约束是双方受众与时间窗口的匹配：内容方要情绪与传播力，作品方要新听众与场景。",
        "transferable_zh": "拆清资源交换：歌曲方提供什么、对方提供什么，谁承担『被记住』的风险。",
        "mvu_zh": "选一个校园活动或社团内容，为它挑一首歌并写 100 字『为什么是这首歌』的提案。",
    },
    "tour": {
        "chain_zh": "现场与经纪：宣伝负责曝光，営業负责票务/周边，经纪负责艺人排期与体验设计。",
        "constraint_zh": "常见约束是场馆容量、档期与地域粉丝密度；追加公演与海外场次往往暴露需求的真实分布。",
        "transferable_zh": "把巡演当作一系列『触点』而非单场演出：城市选择、票务机制、周边与内容资产。",
        "mvu_zh": "为你喜欢的艺人在你的城市做一份『一场演出』的假设企划：场地、票价、合作方与一个可验证的预热指标。",
    },
    "chart": {
        "chain_zh": "结果层：它同时是作品力、宣伝、営業与粉丝行为的共同结果，也能反哺下一轮宣发。",
        "constraint_zh": "常见约束是首发窗口与渠道结构：实体靠粉丝动员与特典，流媒体靠长期使用场景与歌单/算法。",
        "transferable_zh": "把『成绩新闻』还原成渠道与行为的组合，而不是只记住名次。",
        "mvu_zh": "挑一条本周成绩新闻，去榜单原始页核对数字与口径，写三行『数据 → 行为 → 企划含义』。",
    },
    "media": {
        "chain_zh": "宣伝（メディア/デジタル）：内容露出与艺人形象管理。",
        "constraint_zh": "约束通常是内容调性、播出窗口与受众匹配。",
        "transferable_zh": "观察它选择了什么内容场景来讲这位艺人，以及那个场景带来了哪类新听众。",
        "mvu_zh": "为一位你喜欢的艺人设想一次『适合他/她、但没上过』的节目或栏目邀约，写出理由。",
    },
    "brand": {
        "chain_zh": "MD/営業：把作品与世界观转成可购买的物件或体验。",
        "constraint_zh": "约束是价格带、使用场景、生产周期与粉丝是否真的愿意带走它。",
        "transferable_zh": "判断它是『纪念品』还是『日常用品/身份表达』，后者才有更长的生命周期。",
        "mvu_zh": "设计一件 100 元以内、离开现场也会每天使用的周边，并写出它会出现在什么照片里。",
    },
    "award": {
        "chain_zh": "荣誉/行业认可：通常是作品与宣伝长期积累的结果，也会成为下一轮宣伝的素材。",
        "constraint_zh": "约束在评审口味、报名/提名窗口与作品发行时间。",
        "transferable_zh": "把奖项当作『信任背书』如何被二次使用的问题：获奖之后下一波内容怎么讲？",
        "mvu_zh": "为一位你喜欢的、尚未被广泛看见的艺人写一页『推荐给颁奖/榜单/媒体的理由卡』。",
    },
    "event": {
        "chain_zh": "线下/活动：宣伝、営業与 MD 的交叉地带。",
        "constraint_zh": "约束是场地、预算、参与动机与接待成本。",
        "transferable_zh": "观察它给了参与者什么『非来不可』的理由，以及活动结束后留下了什么内容。",
        "mvu_zh": "为校园社团设计一个 30 人以内、成本可忽略的小型音乐活动，并写清参与动机。",
    },
    "other": {
        "chain_zh": "先判断它发生在制作 / 宣伝 / 営業 / マネジメント的哪一环，再找证据。",
        "constraint_zh": "它想解决的约束是什么：预算、档期、注意力窗口、渠道结构，还是粉丝活跃度？",
        "transferable_zh": "如果拿掉『索尼的资源』，这个逻辑还成立吗？哪些是可迁移的方法，哪些只是资源优势？",
        "mvu_zh": "它的最小可复制单元是什么？本周你能做的 30 分钟小练习是什么？",
    },
}

GENERIC_QUESTIONS = [
    "它属于企划链的哪一环（制作 / 宣伝 / 営業 / マネジメント）？证据是什么？",
    "它想解决的约束是什么：预算、档期、注意力窗口、渠道结构，还是粉丝活跃度？",
    "如果拿掉『索尼的资源』，这个逻辑还成立吗？哪些是可迁移的方法，哪些只是资源优势？",
    "它的最小可复制单元是什么？本周你能做的 30 分钟小练习是什么？",
]

WEEKDAY_GREETINGS = {
    0: "新的一周，先从一个值得追问的变化开始。",
    1: "把注意力放到人身上：他们为什么听、为什么买、为什么愿意出发去现场。",
    2: "不要独自憋大招。企划的很多答案，藏在『谁能和你交换资源』里。",
    3: "今天适合回看：一周前的判断，现在还站得住吗？",
    4: "临近周末，用三句话把一首歌的上升讲清楚。",
    5: "周六不追热点，读一条行业的动作，想想它能否搬到你的处境里。",
    6: "周日，把这一周的三张卡片收拢成一段 150 字的企划观察。",
}


# ---------------------------------------------------------------------------
# Event helpers
# ---------------------------------------------------------------------------

def _source_links(ev: dict[str, Any]) -> list[dict[str, str]]:
    out = []
    for s in sorted(ev.get("sources", []), key=lambda x: (0 if x.get("source_kind") == "official" else 1, x.get("published_at") or "")):
        out.append(
            {
                "name": source_display(s.get("source", "")),
                "url": s.get("url", ""),
                "source": s.get("source", ""),
                "source_kind": s.get("source_kind", "media"),
                "published_at": s.get("published_at", ""),
                "title": s.get("title", ""),
            }
        )
    return out


def ensure_event_body(conn: sqlite3.Connection, ev: dict[str, Any], max_fetch: int = 2) -> None:
    """Lazily fetch the full text of Billboard JAPAN articles for the chosen event."""
    fetched = 0
    for s in ev.get("sources", []):
        if fetched >= max_fetch:
            break
        if s.get("source") == "billboard_news" and len(s.get("body") or "") < 80:
            try:
                body = fetch_billboard_body(s["url"])
                if body and len(body) > 80:
                    s["body"] = body
                    conn.execute("UPDATE articles SET body=? WHERE id=?", (body, s["id"]))
                    fetched += 1
            except Exception as exc:  # noqa: BLE001
                log.info("body fetch failed for %s: %s", s.get("url"), exc)
    conn.commit()


def _used_event_ids(conn: sqlite3.Connection, date_str: str, lookback: int = 8) -> set[int]:
    used: set[int] = set()
    rows = conn.execute(
        "SELECT payload_json FROM digests WHERE date < ? ORDER BY date DESC LIMIT ?", (date_str, lookback)
    ).fetchall()
    for r in rows:
        try:
            p = json.loads(r["payload_json"] or "{}")
        except json.JSONDecodeError:
            continue
        for key in ("sony_event", "industry_signal"):
            eid = (p.get(key) or {}).get("event_id")
            if eid:
                used.add(int(eid))
    return used


def _select_event(
    conn: sqlite3.Connection, date_str: str, *, sony: bool, used: set[int], exclude: set[int] | None = None
) -> dict[str, Any] | None:
    events = events_with_sources(conn, sony=sony, limit=300)
    today = date.fromisoformat(date_str)
    exclude = exclude or set()
    pool: list[tuple[dict[str, Any], int]] = []
    for ev in events:
        if ev.get("event_type") == "knowledge" or not ev.get("event_date"):
            continue
        if ev["id"] in exclude:
            continue
        if ev["event_type"] == "other" and sony is False:
            continue
        try:
            days_old = (today - date.fromisoformat(ev["event_date"][:10])).days
        except ValueError:
            continue
        if days_old < 0:
            continue
        pool.append((ev, days_old))
    if not pool:
        return None
    chosen_pool: list[tuple[dict[str, Any], int]] = []
    for window in (14, 45, 180, 3650):
        chosen_pool = [(ev, d) for ev, d in pool if d <= window]
        if chosen_pool:
            break
    if not chosen_pool:
        return None
    best, best_score = None, -1e9
    for ev, days_old in chosen_pool:
        score = float(ev.get("score") or 0)
        score += max(0, 12 - days_old) * 1.2
        if ev["id"] in used:
            score -= 45
        if not sony:
            text = ev.get("title", "") + " " + (ev.get("summary") or "")
            score += sum(3 for w in LEARNING_WORDS if w in text)
            if ev.get("event_type") in ("tie_up", "tour", "brand", "release", "chart", "award"):
                score += 6
            if ev.get("official"):
                score -= 3
        if score > best_score:
            best, best_score = ev, score
    return best


def _event_payload(ev: dict[str, Any], kind: str, eyebrow: str) -> dict[str, Any]:
    sources = ev.get("sources", [])
    primary = sources[0] if sources else {}
    ordered = sorted(sources, key=lambda s: (s.get("published_at") or ""))
    earliest = ordered[0] if ordered else {}
    followups: list[dict[str, Any]] = []
    seen_sources: set[tuple[str, str]] = set()
    for s in ordered[1:]:
        src = str(s.get("source") or "")
        url = str(s.get("url") or "")
        if src == str(earliest.get("source") or "") or (src, url) in seen_sources:
            continue
        seen_sources.add((src, url))
        followups.append({
            "source": src, "source_name": source_display(src),
            "published_at": s.get("published_at") or "", "url": url,
            "title": s.get("title") or "", "source_kind": s.get("source_kind") or "media",
        })
    official = next((s for s in ordered if s.get("source_kind") == "official"), None)
    media_source = next((s for s in ordered if s.get("source_kind") == "media"), None)
    bodies: list[str] = []
    for s in sources:
        body = (s.get("body") or "").strip()
        if body and body not in bodies:
            bodies.append(body)
    body = "\n\n".join(bodies)[:4500]
    original_summary = ev.get("summary") or next((s.get("summary") for s in sources if s.get("summary")), "") or ""
    if not original_summary and body:
        original_summary = body[:500]
    etype = ev.get("event_type") or "other"
    anatomy = ANATOMY_FALLBACK.get(etype, ANATOMY_FALLBACK["other"])
    if kind == "sony":
        summary_fallback = (
            "【原文摘录】" + one_line(original_summary[:500])
            if original_summary
            else "（该事件暂无摘要文本，请打开来源阅读原文。）"
        )
        significance = (
            "先不要急着评价『做得好不好』。把事实、约束与参与者分开：这条动作发生在企划链的哪一环，"
            "它替谁解决了什么问题，又有哪一部分是离开索尼的资源仍然成立的？"
        )
    else:
        summary_fallback = (
            "【原文摘录】" + one_line(original_summary[:450])
            if original_summary
            else "（该事件暂无摘要文本，请打开来源阅读原文。）"
        )
        significance = ANATOMY_FALLBACK.get(etype, ANATOMY_FALLBACK["other"])["transferable_zh"]
    payload = {
        "event_id": ev.get("id"),
        "eyebrow": eyebrow,
        "event_type": etype,
        "type_label": EVENT_TYPES.get(etype, etype),
        "title_jp": ev.get("title", ""),
        "title_zh": ev.get("title", ""),
        "artists": sorted({a for s in sources for a in (s.get("artists") or []) if a}),
        "tags": sorted({t for s in sources for t in (s.get("tags") or []) if t})[:6],
        "published_at": primary.get("published_at", "") or ev.get("event_date", ""),
        "event_date": ev.get("event_date", ""),
        "source_name": source_display(primary.get("source", "")),
        "source_kind": primary.get("source_kind", "media"),
        "source_count": len({s.get("source") for s in sources if s.get("source")}),
        "official": bool(ev.get("official")),
        "url": primary.get("url", ""),
        "first_seen_at": earliest.get("published_at") or ev.get("event_date") or "",
        "first_source": source_display(earliest.get("source", "")) if earliest else "",
        "first_url": earliest.get("url", "") if earliest else "",
        "followups": followups,
        "official_url": official.get("url", "") if official else "",
        "official_source": source_display(official.get("source", "")) if official else "",
        "official_summary": (official.get("summary", "") if official else "")[:700],
        "media_url": media_source.get("url", "") if media_source else "",
        "media_source": source_display(media_source.get("source", "")) if media_source else "",
        "media_summary": (media_source.get("summary", "") if media_source else "")[:700],
        "links": _source_links(ev),
        "original_summary": original_summary[:1500],
        "body": body,
        "summary_zh": summary_fallback,
        "significance_zh": significance,
        "anatomy": dict(anatomy),
        "questions": list(GENERIC_QUESTIONS),
        "map_position": outputs.industry_map(etype),
        "score": ev.get("score"),
    }
    tieup = outputs.build_tieup_structure(payload)
    if tieup:
        payload["tieup_structure"] = tieup
    return payload


# ---------------------------------------------------------------------------
# Chart helpers
# ---------------------------------------------------------------------------

def _song_presence(conn: sqlite3.Connection, title: str, artist: str) -> list[dict[str, Any]]:
    key = normalize_title(title) + "|" + normalize_title(artist)
    rows = conn.execute(
        """
        SELECT e.*, s.name AS chart_name, s.period_text, s.week_date AS snap_week
        FROM chart_entries e JOIN chart_snapshots s ON s.id = e.snapshot_id
        JOIN (SELECT source, code, MAX(week_date) AS wd FROM chart_snapshots GROUP BY source, code) m
          ON m.source = s.source AND m.code = s.code AND m.wd = s.week_date
        ORDER BY e.rank
        """
    ).fetchall()
    out = []
    for r in rows:
        if normalize_title(r["title"]) + "|" + normalize_title(r["artist"]) != key:
            continue
        out.append(
            {
                "source": r["source"], "code": r["code"],
                "chart_short": CHART_SHORT.get((r["source"], r["code"]), r["chart_name"]),
                "chart_name": r["chart_name"], "rank": r["rank"], "points": r["points"],
                "points_text": r["points_text"], "points_unit": r["points_unit"],
                "week_date": r["snap_week"], "period_text": r["period_text"], "is_sony": bool(r["is_sony"]),
            }
        )
    order = {("oricon", "js"): 0, ("billboard_japan", "hot100"): 1, ("oricon", "dis"): 2, ("oricon", "st"): 3,
             ("oricon", "cos"): 4, ("oricon", "ja"): 5, ("billboard_japan", "hot_albums"): 6, ("oricon", "coa"): 7}
    out.sort(key=lambda x: (order.get((x["source"], x["code"]), 99), x["rank"] or 999))
    return out


def _chart_signal_payload(conn: sqlite3.Connection, date_str: str, used_signals: set[tuple[str, str, str]]) -> dict[str, Any]:
    sig = pick_chart_signal(conn, date_str, exclude=used_signals)
    if not sig:
        return {
            "kind": "unavailable", "eyebrow": "榜单信号", "headline": "今日暂无榜单数据",
            "summary_zh": "最新榜单尚未采集成功。请检查网络或稍后重新运行采集；Oricon 在中国大陆网络通常需要开启 VPN，或通过 GitHub Actions 运行。",
            "why_it_matters": "", "question": "当数据源不可用时，你的备份方案是什么？", "detail": "",
            "artist": "", "title": "", "rank": None, "chart_name": "", "week_date": "", "period_text": "",
            "evidence": {}, "evidence_table": [], "presence": [], "source_name": "", "source_url": "",
        }
    ev = sig.get("evidence") or {}
    table = candidate_table(conn, sig)
    table = [
        {k: row.get(k) for k in ("rank", "title", "artist", "points", "points_text", "points_unit", "status", "is_sony")}
        for row in table
    ]
    presence = _song_presence(conn, sig["title"], sig["artist"])
    source = sig["source"]
    code = sig["code"]
    if source == "oricon":
        url = f"https://www.oricon.co.jp/rank/{code}/w/"
    else:
        url = f"https://www.billboard-japan.com/charts/detail?a={code}"
    kind = sig["kind"]
    return {
        "kind": kind,
        "eyebrow": "榜单信号",
        "source": source,
        "code": code,
        "chart_name": ev.get("chart_name") or CHART_SHORT.get((source, code), code),
        "week_date": sig.get("week_date", ""),
        "period_text": ev.get("period_text", ""),
        "artist": sig.get("artist", ""),
        "title": sig.get("title", ""),
        "rank": ev.get("rank"),
        "points": ev.get("points"),
        "points_text": ev.get("points_text", ""),
        "points_unit": ev.get("points_unit", ""),
        "headline": sig.get("headline", ""),
        "detail": sig.get("detail", ""),
        "summary_zh": sig.get("detail", ""),
        "why_it_matters": KIND_WHY.get(kind, "一个好的问题，比一个漂亮的结论更能训练企划的判断力。"),
        "question": sig.get("question", ""),
        "evidence": ev,
        "evidence_table": table,
        "presence": presence,
        "source_name": CHART_SOURCE_NAME.get(source, source),
        "source_url": url,
        "signal_id": sig.get("id"),
    }


def _sony_radar(conn: sqlite3.Connection, limit: int = 14) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT e.rank, e.title, e.artist, e.points, e.points_text, e.points_unit, e.status, e.source, e.code, e.week_date,
               e.label, e.weeks_on_chart, s.period_text
        FROM chart_entries e JOIN chart_snapshots s ON s.id = e.snapshot_id
        JOIN (SELECT source, code, MAX(week_date) AS wd FROM chart_snapshots GROUP BY source, code) m
          ON m.source = s.source AND m.code = s.code AND m.wd = s.week_date
        WHERE e.is_sony = 1 AND e.rank <= 25
        ORDER BY e.rank
        """
    ).fetchall()
    order = {("oricon", "js"): 0, ("billboard_japan", "hot100"): 1, ("oricon", "dis"): 2, ("oricon", "st"): 3,
             ("oricon", "cos"): 4, ("oricon", "ja"): 5, ("billboard_japan", "hot_albums"): 6, ("oricon", "coa"): 7}
    out = []
    for r in sorted(rows, key=lambda x: (order.get((x["source"], x["code"]), 99), x["rank"] or 999)):
        out.append(
            {
                "rank": r["rank"], "title": r["title"], "artist": r["artist"], "points": r["points"],
                "points_text": r["points_text"], "points_unit": r["points_unit"], "status": r["status"],
                "source": r["source"], "code": r["code"], "week_date": r["week_date"],
                "chart_short": CHART_SHORT.get((r["source"], r["code"]), r["code"]),
                "label": r["label"], "weeks_on_chart": r["weeks_on_chart"],
            }
        )
        if len(out) >= limit:
            break
    return out


# ---------------------------------------------------------------------------
# Merge / overrides / AI polish
# ---------------------------------------------------------------------------

def deep_merge(base: Any, override: Any) -> Any:
    if isinstance(base, dict) and isinstance(override, dict):
        out = dict(base)
        for k, v in override.items():
            out[k] = deep_merge(out.get(k), v) if k in out else copy.deepcopy(v)
        return out
    if isinstance(override, list):
        return copy.deepcopy(override)
    return copy.deepcopy(override) if override is not None else base


def _apply_ai(payload: dict[str, Any], data: dict[str, Any]) -> None:
    def set_if(d: dict[str, Any], key: str, value: Any, *, must_be: type | tuple[type, ...] = str, max_len: int = 0) -> None:
        if not isinstance(value, must_be):
            return
        if isinstance(value, str):
            value = value.strip()
            if not value:
                return
            if max_len and len(value) > max_len:
                value = value[:max_len]
        d[key] = value

    cs = data.get("chart_signal") or {}
    tgt = payload["chart_signal"]
    for k in ("headline", "summary_zh", "why_it_matters", "question"):
        set_if(tgt, k, cs.get(k), max_len=1200 if k != "headline" else 200)
    se = data.get("sony_event") or {}
    tgt = payload["sony_event"]
    for k in ("title_zh", "summary_zh", "significance_zh"):
        set_if(tgt, k, se.get(k), max_len=1400)
    an = se.get("anatomy") or {}
    if isinstance(an, dict):
        for k in ("chain_zh", "constraint_zh", "transferable_zh", "mvu_zh"):
            set_if(tgt["anatomy"], k, an.get(k), max_len=600)
    qs = se.get("questions")
    if isinstance(qs, list) and len(qs) >= 4 and all(isinstance(q, str) and q.strip() for q in qs[:4]):
        tgt["questions"] = [q.strip() for q in qs[:4]]
    ind = data.get("industry_signal") or {}
    tgt = payload["industry_signal"]
    for k in ("title_zh", "summary_zh", "lesson_zh", "question"):
        set_if(tgt, k, ind.get(k), max_len=1200 if k in ("summary_zh", "lesson_zh") else 200)
    jp = data.get("jp_card") or {}
    tgt = payload["jp_card"]
    for k in ("example_zh", "probe"):
        set_if(tgt, k, jp.get(k), max_len=400)
    kc = data.get("knowledge_card") or {}
    tgt = payload["knowledge_card"]
    set_if(tgt, "apply_hint", kc.get("apply_hint"), max_len=500)
    pr = data.get("practice") or {}
    tgt = payload["practice"]
    for k in ("title", "brief"):
        set_if(tgt, k, pr.get(k), max_len=600)
    if isinstance(pr.get("steps"), list) and pr["steps"]:
        tgt["steps"] = [str(x).strip() for x in pr["steps"][:6] if str(x).strip()]
    if isinstance(pr.get("rubric"), list) and pr["rubric"]:
        tgt["rubric"] = [str(x).strip() for x in pr["rubric"][:5] if str(x).strip()]
    ed = data.get("editorial") or {}
    for k in ("greeting", "focus"):
        set_if(payload["editorial"], k, ed.get(k), max_len=300)


def _review_payload(conn: sqlite3.Connection, date_str: str) -> dict[str, Any]:
    today = date.fromisoformat(date_str)
    for offset in (7, 14, 21):
        prev = (today - timedelta(days=offset)).isoformat()
        row = conn.execute("SELECT payload_json FROM digests WHERE date = ?", (prev,)).fetchone()
        if not row:
            continue
        try:
            p = json.loads(row["payload_json"] or "{}")
        except json.JSONDecodeError:
            continue
        q = (p.get("chart_signal") or {}).get("question") or ""
        if not q:
            continue
        logrow = conn.execute(
            "SELECT content FROM practice_log WHERE date = ? AND kind = 'guess'", (prev,)
        ).fetchone()
        return {
            "available": True, "prev_date": prev, "days_ago": offset,
            "question_prev": q, "headline_prev": (p.get("chart_signal") or {}).get("headline", ""),
            "user_guess": (logrow["content"] if logrow else ""),
            "prompt": f"{offset} 天前你看到这个问题：『{q}』现在回看，当时的直觉被验证、被推翻，还是仍无法判断？写下依据。",
        }
    return {
        "available": False,
        "prompt": "这是你的第一期训练。先写下你对今天榜单问题的第一反应；7 天后，系统会把它原样带回给你复盘。",
        "question_prev": "", "user_guess": "", "prev_date": "", "headline_prev": "",
    }


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------

def digest_markdown(p: dict[str, Any]) -> str:
    lines: list[str] = []
    lines.append(f"# 企划训练场 · A&R Field Notes")
    lines.append("")
    lines.append(f"**{p.get('date')}（{p.get('weekday_label')}）· 第 {p.get('issue_no')} 期**")
    lines.append("")
    ed = p.get("editorial") or {}
    if ed.get("greeting"):
        lines.append(f"> {ed['greeting']}")
        lines.append("")
    cs = p.get("chart_signal") or {}
    lines.append("---")
    lines.append("")
    lines.append(f"## 01 / 榜单信号 · {cs.get('chart_name', '')}")
    lines.append("")
    lines.append(f"**{cs.get('headline', '')}**")
    lines.append("")
    if cs.get("summary_zh"):
        lines.append(cs["summary_zh"])
        lines.append("")
    if cs.get("presence"):
        lines.append("**跨榜坐标**")
        for x in cs["presence"]:
            pts = ""
            if x.get("points") is not None:
                pts = f"，{x.get('points_text') or ''} {x['points']:,.0f} {x.get('points_unit') or ''}"
            lines.append(f"- {x['chart_short']}：第 {x['rank']} 位{pts}（{x['week_date']}）")
        lines.append("")
    if cs.get("question"):
        lines.append(f"**值得追问**：{cs['question']}")
        lines.append("")
    if cs.get("why_it_matters"):
        lines.append(f"为什么值得想：{cs['why_it_matters']}")
        lines.append("")
    if cs.get("source_url"):
        lines.append(f"来源：[{cs.get('source_name') or '榜单'}]({cs['source_url']})")
        lines.append("")
    se = p.get("sony_event") or {}
    lines.append("## 02 / 索尼宣发事件 · {}{}".format(se.get("type_label", ""), "（官方公告）" if se.get("source_kind") == "official" else "（媒体报道）"))
    lines.append("")
    lines.append(f"**{se.get('title_jp', '')}**")
    lines.append("")
    if se.get("title_zh") and se.get("title_zh") != se.get("title_jp"):
        lines.append(f"*{se['title_zh']}*")
        lines.append("")
    lines.append(se.get("summary_zh", ""))
    lines.append("")
    if se.get("significance_zh"):
        lines.append(f"**企划视角**：{se['significance_zh']}")
        lines.append("")
    an = se.get("anatomy") or {}
    lines.append("**案例解剖 · 四问**")
    lines.append(f"1. 哪一环：{an.get('chain_zh', '')}")
    lines.append(f"2. 什么约束：{an.get('constraint_zh', '')}")
    lines.append(f"3. 可迁移吗：{an.get('transferable_zh', '')}")
    lines.append(f"4. 最小复制单元：{an.get('mvu_zh', '')}")
    lines.append("")
    if se.get("url"):
        lines.append(f"来源：[{se.get('source_name', '原文')}]({se['url']})")
        lines.append("")
    dbet = p.get("daily_bet") or {}
    if dbet.get("question"):
        lines.append("## 10 秒判断 · 明日核对")
        lines.append("")
        lines.append(f"**{dbet['question']}**")
        lines.append("")
        lines.append(dbet.get("instruction", ""))
        lines.append("")
        yc = p.get("yesterday_check") or {}
        if yc.get("available"):
            lines.append(f"**昨日核对（{yc.get('prev_date', '')}）**：{yc.get('question', '')}")
            lines.append("")
            lines.append("你当时的判断：" + (yc.get("answer") or "（没有留下判断）"))
            lines.append("")
            if yc.get("followups"):
                for fu in yc["followups"]:
                    lines.append(f"- 后续报道：[{fu.get('title', '')}]({fu.get('url', '')})（{fu.get('source_name', '')}）")
            elif yc.get("message"):
                lines.append(yc["message"])
            lines.append("")
    ssp = p.get("daily_ssp") or {}
    subj = ssp.get("subject") or {}
    if subj.get("title"):
        lines.append("## 今日功能性拆解 · Song / Story / Proof")
        lines.append("")
        lines.append(f"**{subj.get('artist', '')}《{subj.get('title', '')}》**（{subj.get('context', '')}）")
        lines.append("")
        lines.append(ssp.get("instruction", ""))
        lines.append("")
        for col in ssp.get("columns", []):
            lines.append(f"- **{col.get('label', '')} · {col.get('title', '')}**：" + "；".join(col.get("hints", [])))
        lines.append("")
        lines.append(ssp.get("note", ""))
        lines.append("")
    od = p.get("other_department") or {}
    if od.get("question"):
        lines.append(f"**如果我是{od.get('role', '')}（{od.get('focus', '')}）**：{od.get('question', '')}")
        lines.append("")
    receipts = p.get("prediction_callbacks") or []
    resolved_today = [c for c in receipts if c.get("kind") == "resolution"]
    signals_today = [c for c in receipts if c.get("kind") == "signal"]
    horizon_resolved = [c for c in receipts if str(c.get("kind", "")).startswith("horizon_resolution:")]
    horizon_signals = [c for c in receipts if str(c.get("kind", "")).startswith("horizon_signal:")]
    pending_due = p.get("prediction_due") or []
    pending_horizon = p.get("prediction_horizon_due") or []
    if resolved_today or pending_due or signals_today or horizon_resolved or horizon_signals or pending_horizon:
        lines.append("## 预测回执 · 带着事实回来对账")
        lines.append("")
        for c in resolved_today:
            pred = c.get("prediction") or {}
            cb = c.get("payload") or {}
            lines.append(f"### 预测回执 #{pred.get('prediction_id', '')} · {cb.get('status_label', pred.get('status_label', ''))}")
            lines.append("")
            lines.append(f"**你当时判断**：{pred.get('claim', '')}")
            lines.append("")
            lines.append(f"置信度 {round(float(pred.get('confidence') or 0) * 100)}% · 依据：{pred.get('basis', '')}")
            lines.append("")
            lines.append(f"**实际**：{cb.get('outcome_summary', '')}")
            lines.append("")
            for ev in cb.get("evidence") or []:
                if ev.get("url"):
                    extra = f"（第 {ev.get('rank')} 位）" if ev.get("rank") else ""
                    lines.append(f"- 证据：[{ev.get('chart', '来源')}{extra}]({ev['url']})")
                elif ev.get("note"):
                    lines.append(f"- 证据：{ev['note']}")
            if cb.get("difference"):
                lines.append(f"**差异**：{cb['difference']}")
                lines.append("")
            if cb.get("next_time"):
                lines.append(f"**下次可改**：{cb['next_time']}")
                lines.append("")
            for fu in cb.get("followups") or []:
                lines.append(f"- {fu.get('label', '')}：{fu.get('question', '')}")
            lines.append("")
        for c in horizon_resolved:
            pred = c.get("prediction") or {}
            cb = c.get("payload") or {}
            lines.append(f"### 多尺度回执 · {cb.get('layer_label', '')} · 主判断 #{pred.get('prediction_id', '')} · {cb.get('status_label', '')}")
            lines.append("")
            lines.append(f"**主判断**：{pred.get('claim', '')}")
            lines.append("")
            lines.append(f"**这一层的实际**：{cb.get('outcome_summary', '')}")
            lines.append("")
            if cb.get("difference"):
                lines.append(f"**差异**：{cb['difference']}")
                lines.append("")
            if cb.get("ja_reflection"):
                lines.append(f"**日本語の振り返り**：{cb['ja_reflection']}")
                lines.append("")
        for s in signals_today:
            pred = s.get("prediction") or {}
            cb = s.get("payload") or {}
            lines.append(f"- **相关信号（轻提醒，未判定）** · {pred.get('prediction_id', '')}：{pred.get('claim', '')}")
            for a in cb.get("articles") or []:
                lines.append(f"  - [{a.get('title', '')}]({a.get('url', '')})（{a.get('source_name', '')}）")
            lines.append("")
        for s in horizon_signals:
            pred = s.get("prediction") or {}
            cb = s.get("payload") or {}
            lines.append(f"- **相关信号（{cb.get('layer_label', '')}，轻提醒，未判定）** · {pred.get('prediction_id', '')}：{pred.get('claim', '')}")
            for a in cb.get("articles") or []:
                lines.append(f"  - [{a.get('title', '')}]({a.get('url', '')})（{a.get('source_name', '')}）")
            lines.append("")
        for pred in pending_due:
            lines.append(f"- **待到期待回执** · {pred.get('prediction_id', '')}：{pred.get('claim', '')}")
            lines.append(f"  - 验证源：{' / '.join(pred.get('source_labels') or [])}；原因：事实尚未自动确认，请到「预测回执」页人工核对。")
        for h in pending_horizon:
            lines.append(f"- **待到期待回执 · {h.get('label', '')} · {h.get('prediction_id', '')}**：{h.get('claim', '')}")
            lines.append("  - 这一层的验证日已到，请在「预测回执」页的人工回执入口核对。")
        if resolved_today or pending_due or signals_today or horizon_resolved or horizon_signals or pending_horizon:
            lines.append("")
    ind = p.get("industry_signal") or {}
    lines.append("## 03 / 行业信号")
    lines.append("")
    lines.append(f"**{ind.get('title_jp', '')}**")
    lines.append("")
    if ind.get("title_zh") and ind.get("title_zh") != ind.get("title_jp"):
        lines.append(f"*{ind['title_zh']}*")
        lines.append("")
    lines.append(ind.get("summary_zh", ""))
    lines.append("")
    if ind.get("lesson_zh"):
        lines.append(f"**可迁移的一点**：{ind['lesson_zh']}")
        lines.append("")
    if ind.get("question"):
        lines.append(f"**想一想**：{ind['question']}")
        lines.append("")
    if ind.get("url"):
        lines.append(f"来源：[{ind.get('source_name', '原文')}]({ind['url']})")
        lines.append("")
    ts = ind.get("tieup_structure") or se.get("tieup_structure")
    if ts:
        lines.append(f"**{ts.get('title', '')}**")
        lines.append("")
        lines.append(ts.get("explanation", ""))
        lines.append("")
        lines.append(f"追问：{ts.get('question', '')}")
        lines.append("")
    rv = p.get("review") or {}
    lines.append("## +1 / 判断复盘")
    lines.append("")
    lines.append(rv.get("prompt", ""))
    lines.append("")
    jp = p.get("jp_card") or {}
    lines.append("## 今日日语 · 5 分钟")
    lines.append("")
    lines.append(f"**{jp.get('term', '')}**（{jp.get('reading', '')}）— {jp.get('meaning_zh', '')}")
    lines.append("")
    if jp.get("example_jp"):
        lines.append(f"例：{jp['example_jp']}  ")
        lines.append(f"　　{jp.get('example_zh', '')}")
        lines.append("")
    if jp.get("probe"):
        lines.append(f"追问：{jp['probe']}")
        lines.append("")
    kc = p.get("knowledge_card") or {}
    lines.append("## 今日知识卡")
    lines.append("")
    lines.append(f"**{kc.get('title', '')}** · {kc.get('layer_name', '')}")
    lines.append("")
    lines.append(kc.get("detail_zh", ""))
    lines.append("")
    if kc.get("apply_prompt"):
        lines.append(f"今天试着填一格：{kc['apply_prompt']}")
        lines.append("")
    pr = p.get("practice") or {}
    lines.append(f"## 今日练习 · {pr.get('type_label', '')}：{pr.get('title', '')}")
    lines.append("")
    lines.append(pr.get("brief", ""))
    lines.append("")
    for i, step in enumerate(pr.get("steps", []), 1):
        lines.append(f"{i}. {step}")
    lines.append("")
    if pr.get("rubric"):
        lines.append("自检：" + "；".join(pr["rubric"]))
        lines.append("")
    rb = p.get("reverse_brief") or {}
    if rb.get("available") and rb.get("event"):
        lines.append("## 本周反向企划题（周五）")
        lines.append("")
        lines.append(f"**{rb['event'].get('title', '')}**（{rb['event'].get('event_date', '')}）")
        lines.append("")
        lines.append(rb.get("prompt", ""))
        lines.append("")
        for tmp in rb.get("template", []):
            lines.append(f"- {tmp.get('no', '')} {tmp.get('title', '')}：{tmp.get('hint', '')}")
        lines.append("")
    lines.append("---")
    lines.append("")
    lines.append("打开本地站点完成今日练习与保存判断；每天 10–15 分钟，让信息消费变成企划产出。")
    return "\n".join(lines).strip() + "\n"


# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

def build_digest(
    conn: sqlite3.Connection,
    date_str: str | None = None,
    *,
    use_ai: bool = True,
    fetch_bodies: bool = True,
) -> dict[str, Any]:
    """Compose, persist and return the daily digest payload for ``date_str``."""
    date_str = date_str or settings.today().isoformat()
    dt = date.fromisoformat(date_str)
    weekday = dt.weekday()
    weekday_label = WEEKDAY_LABELS[weekday]
    issue_no = next_issue_no(conn, date_str)
    conn.commit()

    override_path = settings.content_dir / "editorial" / f"{date_str}.json"
    override = load_json(override_path, None)
    if not isinstance(override, dict):
        override = {}
    else:
        override = copy.deepcopy(override)
    picks = override.pop("_picks", {}) if isinstance(override.get("_picks"), dict) else {}

    used_ids = _used_event_ids(conn, date_str)
    # --- used signals (so consecutive days rotate insights) ---
    used_signals: set[tuple[str, str, str]] = set()
    for r in conn.execute("SELECT payload_json FROM digests WHERE date < ? ORDER BY date DESC LIMIT 3", (date_str,)):
        try:
            p = json.loads(r["payload_json"] or "{}")
            cs = p.get("chart_signal") or {}
            if cs.get("source") and cs.get("title"):
                used_signals.add((cs["source"], cs.get("code", ""), cs["title"]))
        except json.JSONDecodeError:
            pass

    chart_signal = _chart_signal_payload(conn, date_str, used_signals)

    # --- select events ---
    all_events_for_pick: list[dict[str, Any]] | None = None

    def _by_pick(kind_key: str) -> dict[str, Any] | None:
        nonlocal all_events_for_pick
        if all_events_for_pick is None:
            all_events_for_pick = events_with_sources(conn, limit=2000)
        eid = picks.get(kind_key + "_id")
        if eid is not None:
            try:
                eid_int = int(eid)
                found = next((e for e in all_events_for_pick if e.get("id") == eid_int), None)
                if found:
                    return found
            except (TypeError, ValueError):
                pass
        url_frag = str(picks.get(kind_key + "_url") or "").strip()
        if url_frag:
            found = next(
                (e for e in all_events_for_pick if any(url_frag in (s.get("url") or "") for s in e.get("sources", []))),
                None,
            )
            if found:
                return found
        title_frag = str(picks.get(kind_key + "_title") or "").strip()
        if title_frag:
            found = next((e for e in all_events_for_pick if title_frag in (e.get("title") or "")), None)
            if found:
                return found
        return None

    sony_ev = _by_pick("sony_event") or _select_event(conn, date_str, sony=True, used=used_ids)
    if sony_ev and fetch_bodies:
        ensure_event_body(conn, sony_ev)
    sony_payload = (
        _event_payload(sony_ev, "sony", "索尼宣发事件")
        if sony_ev
        else {
            "event_id": None, "eyebrow": "索尼宣发事件", "event_type": "other", "type_label": "暂无",
            "title_jp": "今天没有新的索尼相关事件", "title_zh": "今天没有新的索尼相关事件",
            "summary_zh": "各数据源暂时没有可用的索尼相关新闻，或网络未连通。你可以直接阅读『官方教材』，或稍后重新运行采集。",
            "significance_zh": "", "anatomy": ANATOMY_FALLBACK["other"], "questions": GENERIC_QUESTIONS,
            "links": [], "url": "", "source_name": "", "source_kind": "media", "published_at": "",
            "original_summary": "", "body": "", "artists": [], "tags": [], "source_count": 0, "official": False, "score": 0,
        }
    )
    exclude_ids = {sony_ev["id"]} if sony_ev else set()
    ind_ev = _by_pick("industry_event") or _select_event(conn, date_str, sony=False, used=used_ids, exclude=exclude_ids)
    if ind_ev and fetch_bodies:
        ensure_event_body(conn, ind_ev)
    ind_payload = (
        _event_payload(ind_ev, "industry", "行业信号")
        if ind_ev
        else {
            "event_id": None, "eyebrow": "行业信号", "event_type": "other", "type_label": "暂无",
            "title_jp": "今天没有可用的行业事件", "title_zh": "今天没有可用的行业事件",
            "summary_zh": "非索尼的行业信号暂时缺失，可能是新闻源未连通。", "significance_zh": "",
            "anatomy": ANATOMY_FALLBACK["other"], "questions": GENERIC_QUESTIONS, "links": [], "url": "",
            "source_name": "", "source_kind": "media", "published_at": "", "original_summary": "", "body": "",
            "artists": [], "tags": [], "source_count": 0, "official": False, "score": 0,
        }
    )
    # industry payload: rename lesson fields for the UI
    ind_payload["lesson_zh"] = ind_payload.get("significance_zh", "")
    ind_payload["question"] = "这条动作里，有什么是可以搬进你自己的处境里的？如果要做最小版本，第一步是什么？"
    daily_bet = outputs.build_daily_bet(date_str, sony_payload)
    yesterday_check = outputs.build_yesterday_check(conn, date_str)
    reverse_brief = outputs.build_reverse_brief(conn, date_str) if weekday == 4 else None
    daily_ssp = outputs.build_ssp(date_str, chart_signal, sony_payload)
    other_department = outputs.build_other_department(date_str, sony_payload)
    weekly_reject = (
        outputs.build_weekly_reject(date_str, None, (reverse_brief or {}).get("event") or {})
        if weekday == 4 and reverse_brief else None
    )

    # --- learning cards ---
    material_parts = [
        chart_signal.get("headline", ""), chart_signal.get("summary_zh", ""), chart_signal.get("artist", ""),
        sony_payload.get("title_jp", ""), sony_payload.get("original_summary", ""), sony_payload.get("summary_zh", ""),
        ind_payload.get("title_jp", ""), ind_payload.get("original_summary", ""),
        " ".join(t for e in (sony_ev, ind_ev) if e for t in e.get("tags", []) if t),
    ]
    material_text = " ".join(material_parts)
    jp_card = library.pick_jp_card(conn, date_str, material_text)
    knowledge_card = library.pick_knowledge_card(conn, date_str)
    practice = library.pick_exercise(conn, date_str)

    review = _review_payload(conn, date_str)

    # --- prediction ledger: due scan + evidence callbacks ---
    # Runs after today's charts/articles have been collected and before the
    # payload is composed, so today's receipts can be delivered in this issue.
    prediction_callbacks = predictions.scan_predictions(conn, date_str)
    prediction_due = predictions.open_due(conn, date_str)
    prediction_horizon_due = predictions.open_horizon_due(conn, date_str)

    # --- sony radar ---
    radar = _sony_radar(conn)

    # --- editorial default + override ---
    editorial = {"greeting": WEEKDAY_GREETINGS.get(weekday, ""), "focus": "读 10 分钟，写 3 句话。"}
    payload: dict[str, Any] = {
        "date": date_str,
        "weekday_label": weekday_label,
        "weekday_index": weekday,
        "issue_no": issue_no,
        "title": f"第 {issue_no} 期 · {weekday_label}的企划练习",
        "reading_minutes": 10,
        "generated_at": now_iso(),
        "generator": "rule",
        "model": "",
        "editorial": editorial,
        "chart_signal": chart_signal,
        "sony_event": sony_payload,
        "daily_bet": daily_bet,
        "yesterday_check": yesterday_check,
        "reverse_brief": reverse_brief,
        "daily_ssp": daily_ssp,
        "other_department": other_department,
        "weekly_reject": weekly_reject,
        "prediction_callbacks": prediction_callbacks,
        "prediction_due": prediction_due,
        "prediction_horizon_due": prediction_horizon_due,
        "industry_signal": ind_payload,
        "review": review,
        "jp_card": jp_card or {},
        "knowledge_card": knowledge_card or {},
        "practice": practice or {},
        "sony_radar": radar,
        "weekly_note": "今天是周日：完成下方练习后，去『周复盘』写 150 字索尼观察。" if weekday == 6 else "",
        "editorial_used": False,
        "stats": _stats(conn),
    }
    if isinstance(override, dict) and override:
        payload = deep_merge(payload, override)
        payload["editorial_used"] = True
        payload["generator"] = "editorial"
        # allow editorial to pick a specific term / knowledge card by id
        jp_over = override.get("jp_card") if isinstance(override.get("jp_card"), dict) else {}
        if jp_over.get("id"):
            term = library.find_term(jp_over["id"])
            if term:
                merged_jp = deep_merge(jp_over, term)
                merged_jp = deep_merge(merged_jp, jp_over)
                if jp_card:
                    merged_jp.setdefault("source_note", jp_card.get("source_note", ""))
                    merged_jp.setdefault("in_today", jp_card.get("in_today", True))
                payload["jp_card"] = merged_jp
        kc_over = override.get("knowledge_card") if isinstance(override.get("knowledge_card"), dict) else {}
        if kc_over.get("id"):
            card = library.find_knowledge(kc_over["id"])
            if card:
                payload["knowledge_card"] = deep_merge(deep_merge(kc_over, card), kc_over)
        ex_over = override.get("practice") if isinstance(override.get("practice"), dict) else {}
        if ex_over.get("id"):
            item = library.find_exercise(ex_over["id"])
            if item:
                item = library.enrich_exercise(item, date_str)
                payload["practice"] = deep_merge(deep_merge(ex_over, item), ex_over)

    # --- AI polish ---
    if use_ai and settings.ai_enabled and settings.ai_api_key and not payload.get("editorial_used"):
        refined = ai.refine_digest(payload)
        if refined:
            meta = refined.pop("_meta", {})
            _apply_ai(payload, refined)
            payload["generator"] = "ai"
            payload["model"] = meta.get("model") or settings.ai_model
            conn.execute(
                "INSERT INTO ai_summaries(subject_type, subject_id, model, prompt_version, content, created_at) VALUES(?,?,?,?,?,?)",
                ("digest", date_str, payload["model"], "daily-v1", json_dumps(refined), now_iso()),
            )
    elif use_ai and settings.ai_enabled and settings.ai_api_key and payload.get("editorial_used"):
        # Editorial issues can still be AI-polished on non-overridden fields if desired;
        # keep human curation intact by default.
        pass

    try:
        from .training import build_training

        # Public-safe training slots for push / outbox. Personal interview tags
        # are intentionally excluded; the site builds its own richer copy.
        payload["training_public"] = build_training(conn, payload, include_personal=False)
    except Exception:
        payload["training_public"] = {}
    payload["markdown"] = digest_markdown(payload)
    # persist
    conn.execute(
        """
        INSERT INTO digests(date, issue_no, title, payload_json, markdown, model, status, generated_at)
        VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(date) DO UPDATE SET issue_no=excluded.issue_no, title=excluded.title, payload_json=excluded.payload_json,
            markdown=excluded.markdown, model=excluded.model, status=excluded.status, generated_at=excluded.generated_at
        """,
        (
            date_str, payload["issue_no"], payload["title"], json_dumps(payload), payload["markdown"],
            payload.get("model", ""), "generated", payload["generated_at"],
        ),
    )
    conn.commit()
    settings.ensure_dirs()
    (settings.outbox_dir / f"{date_str}.md").write_text(payload["markdown"], encoding="utf-8")
    return payload


def retract_digest(
    conn: sqlite3.Connection,
    date_str: str,
    *,
    outbox_dir: Path | str | None = None,
) -> dict[str, Any]:
    """Remove one edition and its Markdown export; used for manual maintenance."""
    date_str = str(date_str or "").strip()
    try:
        date.fromisoformat(date_str)
    except ValueError as exc:
        raise ValueError("date 必须为 YYYY-MM-DD") from exc
    row = conn.execute("SELECT title FROM digests WHERE date=?", (date_str,)).fetchone()
    cur = conn.execute("DELETE FROM digests WHERE date=?", (date_str,))
    conn.commit()
    outbox_removed = False
    if outbox_dir is not None:
        outbox = Path(outbox_dir) / f"{date_str}.md"
        if outbox.exists():
            outbox.unlink()
            outbox_removed = True
    return {
        "date": date_str,
        "deleted": cur.rowcount > 0,
        "title": (row["title"] if row else ""),
        "outbox_removed": outbox_removed,
    }


def relabel_digest(
    conn: sqlite3.Connection,
    old_date: str,
    new_date: str,
    *,
    outbox_dir: Path | str | None = None,
) -> dict[str, Any]:
    """Change only an edition's visible date/weekday, keeping its content."""
    old_date = str(old_date or "").strip()
    new_date = str(new_date or "").strip()
    try:
        old_d = date.fromisoformat(old_date)
        new_d = date.fromisoformat(new_date)
    except ValueError as exc:
        raise ValueError("日期必须为 YYYY-MM-DD") from exc
    if old_date == new_date:
        raise ValueError("新旧日期相同，无需改期")
    row = conn.execute("SELECT * FROM digests WHERE date=?", (old_date,)).fetchone()
    if not row:
        raise ValueError(f"没有找到 {old_date} 的日报")
    if conn.execute("SELECT 1 FROM digests WHERE date=?", (new_date,)).fetchone():
        raise ValueError(f"{new_date} 已有日报，无法覆盖")
    payload = json.loads(row["payload_json"] or "{}")
    old_label = str(payload.get("weekday_label") or "")
    new_weekday = new_d.weekday()
    new_label = WEEKDAY_LABELS[new_weekday]
    issue_no = payload.get("issue_no") or row["issue_no"] or 1
    old_header = f"**{old_date}（{old_label}）· 第 {issue_no} 期**"
    new_header = f"**{new_date}（{new_label}）· 第 {issue_no} 期**"
    markdown = row["markdown"] or payload.get("markdown") or ""
    if old_header in markdown:
        markdown = markdown.replace(old_header, new_header, 1)
    payload["date"] = new_date
    payload["weekday_label"] = new_label
    payload["weekday_index"] = new_weekday
    payload["markdown"] = markdown
    conn.execute(
        "UPDATE digests SET date=?, payload_json=?, markdown=? WHERE date=?",
        (new_date, json.dumps(payload, ensure_ascii=False), markdown, old_date),
    )
    conn.commit()
    outbox_renamed = False
    if outbox_dir is not None:
        old_path = Path(outbox_dir) / f"{old_date}.md"
        new_path = Path(outbox_dir) / f"{new_date}.md"
        if old_path.exists():
            text = old_path.read_text(encoding="utf-8")
            if old_header in text:
                text = text.replace(old_header, new_header, 1)
            new_path.write_text(text, encoding="utf-8")
            old_path.unlink()
            outbox_renamed = True
    return {
        "from_date": old_date,
        "to_date": new_date,
        "issue_no": issue_no,
        "weekday_label": new_label,
        "outbox_renamed": outbox_renamed,
    }


def _stats(conn: sqlite3.Connection) -> dict[str, Any]:
    charts = conn.execute(
        """
        SELECT COALESCE(SUM(s.entry_count),0) AS n FROM chart_snapshots s
        JOIN (SELECT source, code, MAX(week_date) wd FROM chart_snapshots GROUP BY source, code) m
          ON m.source=s.source AND m.code=s.code AND m.wd=s.week_date
        """
    ).fetchone()["n"]
    return {
        "chart_entries": charts,
        "chart_count": conn.execute(
            "SELECT COUNT(*) n FROM (SELECT source, code FROM chart_snapshots GROUP BY source, code)"
        ).fetchone()["n"],
        "articles": conn.execute("SELECT COUNT(*) n FROM articles").fetchone()["n"],
        "events": conn.execute("SELECT COUNT(*) n FROM events").fetchone()["n"],
        "sony_events": conn.execute("SELECT COUNT(*) n FROM events WHERE is_sony=1").fetchone()["n"],
        "signals": conn.execute("SELECT COUNT(*) n FROM signals").fetchone()["n"],
        "sony_chart_entries": conn.execute(
            "SELECT COUNT(*) n FROM chart_entries e JOIN chart_snapshots s ON s.id=e.snapshot_id "
            "JOIN (SELECT source,code,MAX(week_date) wd FROM chart_snapshots GROUP BY source,code) m "
            "ON m.source=s.source AND m.code=s.code AND m.wd=s.week_date WHERE e.is_sony=1"
        ).fetchone()["n"],
    }
