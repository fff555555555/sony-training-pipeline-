"""Output-side training features: 10-second bets, reverse briefs, industry map, JP scenarios."""
from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from .config import settings
from .normalize import load_json, source_display, title_similarity

SUPPLY_CHAIN: list[dict[str, str]] = [
    {"id": "creator", "label": "作词作曲家・艺人", "zh": "创作端"},
    {"id": "production", "label": "制作公司 / 制作团队", "zh": "制作"},
    {"id": "label", "label": "唱片公司 / 厂牌（A&R）", "zh": "厂牌"},
    {"id": "publishing", "label": "音乐出版社", "zh": "出版"},
    {"id": "promoter", "label": "Promoter / 现场", "zh": "现场"},
    {"id": "dsp", "label": "DSP / 流媒体", "zh": "数字平台"},
    {"id": "ugc", "label": "UGC / 短视频・SNS", "zh": "用户内容"},
    {"id": "fan", "label": "听众 / 粉丝", "zh": "消费端"},
]

_MAP_QUESTION = "这条动作发生在哪个节点？它调动了哪条边上的资源？顺着图看：它接下来会传导到哪一环？"

_MAP_RULES: dict[str, dict[str, Any]] = {
    "business": {
        "node_label": "经营 / 资本 × 提携方・集团公司",
        "active_nodes": ["label", "publishing", "promoter"],
        "edges": ["資本業務提携先 / 合弁パートナーとの契約", "グループ内の制作・出版・IP資産の横断"],
        "downstream": ["A&R（新規プロジェクトの立ち上げ）", "宣伝（新事業・フェスの告知）", "営業（新規事業の収益化）"],
        "internal": ["A&R", "宣伝", "営業", "マネジメント"],
    },
    "release": {
        "node_label": "A&R（音楽企画制作）× 制作公司 / 作家",
        "active_nodes": ["creator", "production", "label"],
        "edges": ["制作会社・作家への発注", "レーベル内の制作・宣伝・営業の調整"],
        "downstream": ["宣伝（MV・メディア露出）", "営業（流通・特典）", "DSP / UGC（配信・拡散）"],
        "internal": ["A&R", "宣伝", "営業"],
    },
    "tie_up": {
        "node_label": "A&R × タイアップ先（制作委員会・広告主）",
        "active_nodes": ["creator", "production", "label", "publishing", "ugc"],
        "edges": ["タイアップ先との契約と（原盤・詞曲の）許諾", "制作委員会・広告主への楽曲提供"],
        "downstream": ["宣伝（メディアプロモーション）", "営業（店頭・配信キャンペーン）", "UGC / SNS での二次拡散"],
        "internal": ["A&R", "宣伝", "営業"],
    },
    "tour": {
        "node_label": "Promoter / 現場 × マネジメント",
        "active_nodes": ["promoter", "fan", "label", "ugc"],
        "edges": ["会場・Promoter とのブッキング", "チケット・物販・ファンコミュニティとの接点"],
        "downstream": ["営業（MD / グッズ）", "宣伝（ライブレポ・映像）", "DSP（ライブ後の復習再生）"],
        "internal": ["マネジメント", "宣伝", "営業"],
    },
    "chart": {
        "node_label": "DSP / 店頭・流通（結果指標）",
        "active_nodes": ["dsp", "ugc", "fan", "label"],
        "edges": ["ファンの購買・再生", "プレイリスト・UGC・メディア露出"],
        "downstream": ["次の宣伝・リリース判断", "営業（追加プロモーション）", "A&R（次の一手）"],
        "internal": ["宣伝", "営業", "A&R"],
    },
    "media": {
        "node_label": "宣伝（メディア / デジタル）",
        "active_nodes": ["label", "ugc", "dsp", "fan"],
        "edges": ["テレビ・ラジオ・雑誌 / SNS・動画との接続", "媒体・出演先との調整"],
        "downstream": ["営業（露出を接客・販促へ）", "DSP（視聴から聴取への転換）", "UGC（二次拡散）"],
        "internal": ["宣伝", "営業"],
    },
    "brand": {
        "node_label": "MD / 営業 × 小売・ブランド",
        "active_nodes": ["label", "promoter", "fan", "ugc"],
        "edges": ["小売・EC・会場物販のチャネル", "ブランド / IP とのライセンス・共同企画"],
        "downstream": ["宣伝（購入者の UGC）", "DSP（作品への回遊）", "マネジメント（ファン接点）"],
        "internal": ["営業", "宣伝", "マネジメント"],
    },
    "award": {
        "node_label": "業界・メディア（評価）",
        "active_nodes": ["label", "creator", "fan", "ugc"],
        "edges": ["審査・メディアによる評価", "ファンの支持・投票"],
        "downstream": ["宣伝（受賞を追加素材に）", "営業（受賞記念キャンペーン）", "A&R（次作への期待値）"],
        "internal": ["宣伝", "A&R", "営業"],
    },
    "event": {
        "node_label": "会場・コミュニティ × 宣伝 / 営業",
        "active_nodes": ["label", "promoter", "fan", "ugc"],
        "edges": ["会場・参加者・コミュニティとの接点", "企画会社・ブランドとの共同開催"],
        "downstream": ["宣伝（レポート・UGC）", "営業（物販・次回告知）", "マネジメント（ファン接点）"],
        "internal": ["宣伝", "営業", "マネジメント"],
    },
    "other": {
        "node_label": "产业链上的某个节点",
        "active_nodes": ["label"],
        "edges": ["社内外の関係者との調整"],
        "downstream": ["宣伝 / 営業 / A&R への波及"],
        "internal": ["A&R", "宣伝", "営業"],
    },
}

_BET_QUESTIONS: dict[str, str] = {
    "tie_up": "用一句话判断：这支 tie-up 瞄准的是『新规听众』还是『既存粉丝的深度化』？明天回来看后续。",
    "release": "用一句话预测：这张作品首周最大的推力，来自核心粉丝的购买，还是流媒体 / 短视频的扩散？",
    "tour": "用一句话预测：这次演出 / 巡演最该被放大的价值，是票房、周边，还是作品的长尾回流？",
    "business": "用一句话判断：这个组织 / 资本动作，首先解决的是内容产能、渠道，还是海外 / 新业务的速度？",
    "chart": "用一句话判断：这首歌的热度更像『核心粉丝驱动』还是『大众场景扩散』？",
    "media": "用一句话预测：这次媒体露出最先改变的是新听众数量，还是既存粉丝的活跃度？",
    "brand": "用一句话判断：这次商品 / 品牌合作，卖的是纪念感，还是日常使用场景？",
    "award": "用一句话预测：这次荣誉会被怎样用到下一波宣发里？",
    "event": "用一句话预测：这场活动结束后，最能留下来的资产是什么？",
    "other": "用一句话写下你对这条动作的预测；明天回来核对它是否成立。",
}

_CONSTRAINT_HINTS: dict[str, list[str]] = {
    "release": ["预算：录音、MV、宣发各能分到多少？", "档期：艺人何时能进录音室？物料与特典何时必须定稿？", "窗口：首发周的流媒体、店头、媒体资源如何排？"],
    "tie_up": ["权利：原盘、词曲、出演权分别归谁、需要谁点头？", "窗口：内容播出 / 上映与发行日如何对齐？", "对方：制作委员会或广告主的 KPI 是什么？"],
    "tour": ["场馆容量与地域粉丝密度", "艺人档期与制作 / 差旅成本", "票务、周边、宣发如何分摊，追加公演的条件是什么？"],
    "business": ["为什么自建太慢、单干不划算？", "双方交换的资源、时间窗口与回收周期", "内部由谁承接落地、如何衡量成功？"],
    "brand": ["价格带与生产周期", "使用场景：粉丝为什么会把它带离现场？", "授权与分成的边界"],
    "media": ["内容调性是否匹配艺人当前阶段？", "播出 / 上线窗口与发行节奏", "这次露出要换来的下一步动作是什么？"],
    "chart": ["首发窗口：实体动员 vs 流媒体长尾", "渠道结构：核心粉丝、短视频、歌单、媒体各占多少？", "下一波预算应补哪一环？"],
    "award": ["评审 / 提名窗口与作品发行时间", "奖项对哪类受众最有说服力？", "获奖后如何二次使用？"],
    "event": ["场地、预算、参与动机", "安全 / 接待与运营成本", "活动结束后留下什么内容资产？"],
    "other": ["预算、档期、注意力窗口、渠道结构、粉丝活跃度——哪个是真正的硬约束？"],
}


def industry_map(event_type: str | None) -> dict[str, Any]:
    etype = event_type or "other"
    rule = _MAP_RULES.get(etype, _MAP_RULES["other"])
    return {
        "event_type": etype,
        "node_label": rule["node_label"],
        "active_nodes": list(rule["active_nodes"]),
        "edges": list(rule["edges"]),
        "downstream": list(rule["downstream"]),
        "internal": list(rule["internal"]),
        "question": _MAP_QUESTION,
        "supply_chain": SUPPLY_CHAIN,
    }


def build_daily_bet(date_str: str, sony_event: dict[str, Any]) -> dict[str, Any]:
    etype = sony_event.get("event_type") or "other"
    return {
        "date": date_str,
        "question": _BET_QUESTIONS.get(etype, _BET_QUESTIONS["other"]),
        "instruction": "10 秒、一句话即可。明天同一时间回来，看你的判断和后续报道是否对得上。",
        "event_id": sony_event.get("event_id"),
        "event_title": sony_event.get("title_zh") or sony_event.get("title_jp") or "",
        "event_title_jp": sony_event.get("title_jp") or "",
        "event_url": sony_event.get("url") or "",
        "event_type": etype,
    }


def _article_ts(value: str | None) -> float:
    if not value:
        return 0.0
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def build_yesterday_check(conn: sqlite3.Connection, date_str: str) -> dict[str, Any]:
    prev = (date.fromisoformat(date_str) - timedelta(days=1)).isoformat()
    row = conn.execute("SELECT payload_json FROM digests WHERE date = ?", (prev,)).fetchone()
    if not row:
        return {"available": False, "prev_date": prev, "message": "昨天没有日报记录，今天就是开始。写下今天的一句话，明天它会被带回来。"}
    try:
        p = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        p = {}
    se = p.get("sony_event") or {}
    dbet = p.get("daily_bet") or {}
    log = conn.execute("SELECT content, updated_at FROM practice_log WHERE date = ? AND kind = 'bet'", (prev,)).fetchone()
    answer = (log["content"] if log else "") or ""
    question = dbet.get("question") or f"关于「{se.get('title_zh') or se.get('title_jp') or ''}」，你当时的判断是什么？"
    since = _article_ts(log["updated_at"] if log else (prev + "T23:59:59+09:00"))
    prev_title = se.get("title_jp") or se.get("title_zh") or ""
    prev_urls = {se.get("url") or ""} | {x.get("url") or "" for x in (se.get("links") or [])}
    prev_artists = [a for a in (se.get("artists") or []) if a]
    followups: list[dict[str, Any]] = []
    if prev_title:
        rows = conn.execute(
            "SELECT url, title, summary, published_at, source, source_kind, artists_json FROM articles "
            "WHERE substr(published_at,1,10) >= ? ORDER BY published_at DESC LIMIT 500",
            (prev,),
        ).fetchall()
        for r in rows:
            if (r["url"] or "") in prev_urls:
                continue
            if _article_ts(r["published_at"]) <= since:
                continue
            sim = title_similarity(prev_title, r["title"] or "")
            try:
                artists = json.loads(r["artists_json"] or "[]")
            except (json.JSONDecodeError, TypeError):
                artists = []
            artist_hit = any(a and (a in (r["title"] or "") or a in (r["summary"] or "") or a in artists) for a in prev_artists)
            if sim >= 0.34 or (artist_hit and sim >= 0.16):
                followups.append(
                    {
                        "title": r["title"], "url": r["url"], "source": r["source"],
                        "source_name": source_display(r["source"] or ""), "source_kind": r["source_kind"] or "media",
                        "published_at": r["published_at"],
                    }
                )
            if len(followups) >= 2:
                break
    message = "" if followups else "截至本期生成时，还没有检索到新的后续报道。你的判断继续挂起，明天再核对。"
    return {
        "available": True, "prev_date": prev, "question": question, "answer": answer,
        "has_answer": bool(answer.strip()), "followups": followups, "message": message,
        "event_title": se.get("title_zh") or se.get("title_jp") or "", "event_url": se.get("url") or "",
    }


def _week_key(d: date) -> str:
    iso = d.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def build_reverse_brief(conn: sqlite3.Connection, date_str: str, week_key: str | None = None) -> dict[str, Any]:
    from .events import events_with_sources

    d = date.fromisoformat(date_str)
    start = d - timedelta(days=d.weekday())
    end = start + timedelta(days=6)
    week_key = week_key or _week_key(start)
    events = events_with_sources(conn, sony=True, limit=600)
    priority = ["release", "tie_up", "brand", "business", "tour", "event", "media", "chart", "award"]
    in_week = [e for e in events if e.get("event_date") and start.isoformat() <= e["event_date"] <= end.isoformat()]
    pool = [e for e in in_week if e.get("event_type") in priority]
    if not pool:
        pool = [e for e in events if e.get("event_type") in priority and e.get("event_date") and e["event_date"] <= end.isoformat()]
    if not pool:
        pool = [e for e in events if e.get("event_type") in priority]
    if not pool:
        return {
            "week_key": week_key, "date": date_str, "available": False,
            "message": "本周还没有可用于反向企划题的索尼事件，等下一次采集后再来。",
            "template": [], "constraint_hints": [], "rubric": [],
        }
    pool.sort(key=lambda e: (priority.index(e["event_type"]) if e["event_type"] in priority else 99, -(e.get("score") or 0)))
    ev = pool[0]
    src = (ev.get("sources") or [{}])[0]
    etype = ev.get("event_type") or "other"
    return {
        "week_key": week_key, "date": date_str, "available": True,
        "event": {
            "event_id": ev.get("id"), "title": ev.get("title", ""), "event_date": ev.get("event_date", ""),
            "event_type": etype, "type_label": ev.get("type_label") or "",
            "artist": ev.get("artist") or "", "url": src.get("url") or ev.get("primary_url") or "",
            "source_name": source_display(src.get("source") or ""), "summary": (ev.get("summary") or "")[:400],
            "is_sony": bool(ev.get("is_sony")),
        },
        "prompt": "还原当时的约束，然后在『预算砍半』或『拿掉一个关键资源』的假设下，写一个 150–200 字的替代企划方案。",
        "constraint_hints": _CONSTRAINT_HINTS.get(etype, _CONSTRAINT_HINTS["other"]),
        "template": [
            {"no": "01", "title": "还原约束", "hint": "当时有哪些限制？预算量级、艺人档期、流媒体窗口、实体特典惯性、粉丝社群状态……"},
            {"no": "02", "title": "替代方案", "hint": "如果预算砍半，或者去掉一个关键资源（例如没有 tie-up 可用），你会怎么改？写 150–200 字。"},
            {"no": "03", "title": "我的取舍", "hint": "你放弃了什么、保住了什么、为什么？"},
            {"no": "04", "title": "验证指标", "hint": "30 天内看哪一个数字或信号，判断这个替代方案是否有效？"},
        ],
        "rubric": ["约束写得具体（不是『预算有限』四个字）", "替代方案明确做了取舍", "有一个可验证的指标或下一步动作"],
    }


def load_jp_scenarios() -> list[dict[str, Any]]:
    data = load_json(settings.content_dir / "communication_scenarios.json", {}) or {}
    return data.get("scenarios", [])


def build_jp_scenario(date_str: str, week_key: str | None = None, material_jp: list[str] | None = None) -> dict[str, Any]:
    d = date.fromisoformat(date_str)
    start = d - timedelta(days=d.weekday())
    week_key = week_key or _week_key(start)
    scenarios = load_jp_scenarios()
    if not scenarios:
        return {"available": False, "message": "没有找到日语场景题库。"}
    scen = scenarios[(start.isocalendar().week - 1) % len(scenarios)]
    out = dict(scen)
    out.update(
        {
            "available": True, "date": date_str, "week_key": week_key,
            "material_jp": [x for x in (material_jp or []) if x][:3],
            "note": "写完对照本周推送里出现的真实日文表达，替换掉一个『中文思维直译』的词。",
        }
    )
    return out
