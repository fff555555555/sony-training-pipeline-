"""Daily/weekly/monthly training cards derived from live data.

All cards are deterministic and inspectable.  Number and chart facts come
directly from snapshots or the current digest; subjective exercises ask the
user to fill the judgment rather than pretending to have a model answer.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import date
from typing import Any

from .config import settings
from .events import events_with_sources
from .normalize import load_json
from .signals import _key, _prev_snapshot, latest_snapshots, snapshot_entries

SONY_VERBS = ("発表", "決定", "解禁", "予告", "公開", "投じる")
CHECKLIST = [
    "封面 / 主视觉",
    "艺人照 / 宣传照",
    "店头 / EC 特典",
    "短视频（TikTok / Reels / Shorts）",
    "短影片 / 音频片段",
    "电台追加",
    "TikTok 挑战 / 二创企划",
    "线下快闪 / 活动",
]
TAG_RULES: dict[str, tuple[str, ...]] = {
    "判断力": ("判断", "我认为", "假设", "验证", "反证", "校准", "预测", "依据", "取舍"),
    "失败": ("失败", "未命中", "miss", "错误", "推翻", "打脸", "未发生", "没做到", "误判"),
    "团队": ("团队", "协作", "跨部门", "制作", "宣伝", "営業", "合作", "协调", "共同"),
    "国际视角": ("海外", "国际", "global", "韩国", "美国", "Billboard", "世界", "英语", "亚洲"),
    "主体性": ("我主动", "我发起", "自己", "主导", "提案", "先做", "行动", "尝试", "下一步"),
}


def _style() -> dict[str, Any]:
    return load_json(settings.content_dir / "jp_style.json", {}) or {}


def _clean(text: Any, limit: int = 300) -> str:
    return " ".join(str(text or "").split())[:limit]


def _sentences(text: Any) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=。)", str(text or "")) if s.strip()]


def _event_text(digest: dict[str, Any]) -> str:
    se = digest.get("sony_event") or {}
    ind = digest.get("industry_signal") or {}
    parts = [
        se.get("title_jp"), se.get("title_zh"), se.get("original_summary"), se.get("body"),
        ind.get("title_jp"), ind.get("original_summary"), ind.get("body"),
    ]
    return " ".join(str(x) for x in parts if x)


def _fmt_number(value: Any, unit: str) -> dict[str, Any] | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number < 0:
        return None
    if unit == "回":
        man = number / 10000
        oku = number / 100000000
        converted = f"约 {man:,.1f} 万回" + (f"（约 {oku:,.2f} 億回）" if number >= 100000000 else "")
        reference = "1 億回 = 100,000,000 次播放；1 万回 = 10,000 次"
    elif unit == "枚":
        converted = f"约 {number / 10000:,.1f} 万枚"
        reference = "1 万枚 = 10,000 张；1 億枚 = 100,000,000 张"
    elif unit == "DL":
        converted = f"约 {number / 10000:,.1f} 万 DL"
        reference = "1 万 DL = 10,000 次下载"
    elif unit == "PT":
        converted = f"约 {number / 10000:,.1f} 万 PT"
        reference = "1 万 PT = 10,000 点；不同榜单的 PT 不能直接比较"
    else:
        converted = f"{number:,.0f} {unit}".strip()
        reference = "先确认单位和统计口径，再换算"
    return {
        "value": f"{number:,.0f} {unit}".strip(),
        "converted": converted,
        "reference": reference,
        "question": f"这个数字在当周榜里大概是什么量级？和上一周相比，改变的是『量』还是『结构』？",
    }


def number_sense(digest: dict[str, Any]) -> dict[str, Any]:
    cs = digest.get("chart_signal") or {}
    items: list[dict[str, Any]] = []
    seen: set[str] = set()

    def add(entry: dict[str, Any], label: str) -> None:
        if entry.get("points") is None:
            return
        unit = entry.get("points_unit") or entry.get("points_text") or ""
        formatted = _fmt_number(entry.get("points"), unit)
        if not formatted:
            return
        key = f"{entry.get('title')}|{entry.get('points')}|{unit}"
        if key in seen:
            return
        seen.add(key)
        formatted.update({"label": label, "unit": unit})
        items.append(formatted)

    if cs:
        add(cs, f"{cs.get('artist', '')}《{cs.get('title', '')}》")
        for row in (cs.get("evidence_table") or [])[:3]:
            add(row, f"{row.get('artist', '')}《{row.get('title', '')}》")
    return {"items": items[:4], "question": "不要只说『很多』：把数字换成万 / 億，并说出它在周榜中的位置。"} if items else {
        "items": [], "question": "今天没有可换算的销量 / 播放数字；先判断你需要的数字是否公开可得。"
    }


def verb_frequency(conn: sqlite3.Connection, digest: dict[str, Any], date_str: str) -> dict[str, Any]:
    events = events_with_sources(conn, sony=True, limit=300)
    events.sort(key=lambda e: e.get("event_date") or "", reverse=True)
    titles = [str(e.get("title") or "") for e in events if e.get("event_date") and e.get("event_date") <= date_str][:5]
    if not titles:
        se = digest.get("sony_event") or {}
        if se.get("title_jp"):
            titles = [se["title_jp"]]
    counts = {verb: sum(title.count(verb) for title in titles) for verb in SONY_VERBS}
    max_count = max(counts.values()) if counts else 0
    top_words = [k for k, v in counts.items() if v == max_count and v > 0] if max_count else []
    top = top_words[0] if len(top_words) == 1 else ""
    if top == "解禁":
        line = "「解禁」偏多：宣发更像在制造期待、逐步释放内容。"
    elif top == "発表":
        line = "「発表」偏多：今天更偏正式告知，而不是过程性预热。"
    elif top == "決定":
        line = "「決定」偏多：强调事项已经拍板。"
    elif top == "公開":
        line = "「公開」偏多：重点在内容物上线。"
    elif top == "予告":
        line = "「予告」偏多：宣发在预热，事实还没完全展开。"
    elif top == "投じる":
        line = "「投じる」偏多：资源投入 / 下注的表述更突出。"
    elif len(top_words) > 1:
        line = "多个动词并列（" + "、".join(f"{k}×{counts[k]}" for k in top_words) + "）；今天没有单一主导措辞，别硬贴一个宣发阶段。"
    else:
        line = "今天标题里没有出现这 6 个动词；先看动作类型，不要硬套宣发阶段。"
    return {"counts": counts, "sample_titles": titles, "line": line, "available": bool(titles)}


def tone_gradient(digest: dict[str, Any]) -> dict[str, Any]:
    style = _style()
    tones = style.get("tones") or []
    se = digest.get("sony_event") or {}
    raw = se.get("body") or se.get("original_summary") or ""
    picked = ""
    level = "参考句型"
    for sentence in _sentences(raw):
        if len(sentence) < 12 or len(sentence) > 240:
            continue
        if re.search(r"と報じられ|と伝えられ", sentence):
            picked, level = sentence, "传闻"
        elif re.search(r"発表しました|発表した|決定しました|決定した|解禁しました|公開しました", sentence):
            picked, level = sentence, "官方发表"
        elif re.search(r"見込み|見通し", sentence):
            picked, level = sentence, "断定 / 预测"
        elif re.search(r"可能性|おそれ", sentence):
            picked, level = sentence, "可能"
        if picked:
            break
    return {"sentence": picked, "level": level, "source": "今日索尼事件原文" if picked else "参考句型", "patterns": tones}


def verb_collocation(digest: dict[str, Any], date_str: str) -> dict[str, Any]:
    style = _style()
    verbs = style.get("verbs") or []
    if not verbs:
        return {}
    text = _event_text(digest)
    chosen = next((v for v in verbs if v.get("stem") and v["stem"] in text), None)
    source_type = "来自今日素材"
    sentence = ""
    if chosen:
        stem = chosen.get("stem") or ""
        for candidate in _sentences(text):
            if stem and stem in candidate and len(candidate) <= 220:
                sentence = candidate
                break
        if not sentence:
            sentence = chosen.get("example_jp", "")
            source_type = "学习例句（非今日原文）"
    if not chosen:
        chosen = verbs[date.fromisoformat(date_str).toordinal() % len(verbs)]
        sentence = chosen.get("example_jp", "")
        source_type = "学习例句（非今日原文）"
    return {
        "verb": chosen.get("verb", ""),
        "example_jp": sentence,
        "example_zh": chosen.get("example_zh", "") if source_type != "来自今日素材" else "（今日原文；未附翻译，请自行核对上下文）",
        "source_type": source_type,
        "source_note": "从今日素材抽取的句子请回到原文核对上下文。" if source_type == "来自今日素材" else "这是学习例句，不冒充索尼新闻原句。",
    }


def term_watch(digest: dict[str, Any]) -> list[dict[str, Any]]:
    style = _style()
    text = _event_text(digest) + " " + " ".join(
        str(x) for x in [(digest.get("chart_signal") or {}).get("summary_zh", ""), (digest.get("chart_signal") or {}).get("question", "")]
    )
    out = []
    for group in style.get("terms") or []:
        hits = [w for w in group.get("words", []) if w and w in text]
        out.append({"label": group.get("label", ""), "explanation": group.get("explanation", ""), "matched": hits, "in_today": bool(hits)})
    return out


def counterintuitive(conn: sqlite3.Connection) -> dict[str, Any]:
    """rank_delta > 0 and stream_delta <= 0, using two real consecutive weeks."""

    snaps = latest_snapshots(conn)
    by = {(s["source"], s["code"]): s for s in snaps}
    current_entries = {(s["source"], s["code"]): snapshot_entries(conn, s["id"]) for s in snaps}
    stream_key = ("oricon", "st")
    stream_cur = {_key(e["title"], e["artist"]): e for e in current_entries.get(stream_key, [])}
    stream_snap = by.get(stream_key)
    stream_prev = _prev_snapshot(conn, "oricon", "st", stream_snap["week_date"]) if stream_snap else None
    stream_prev_map = {_key(e["title"], e["artist"]): e for e in snapshot_entries(conn, stream_prev["id"])} if stream_prev else {}
    pairs = [(("oricon", "js"), "Oricon 单曲"), (("billboard_japan", "hot100"), "Billboard Hot 100")]
    items: list[dict[str, Any]] = []
    for chart_key, label in pairs:
        snap = by.get(chart_key)
        if not snap:
            continue
        prev_snap = _prev_snapshot(conn, chart_key[0], chart_key[1], snap["week_date"])
        if not prev_snap:
            continue
        prev_map = {_key(e["title"], e["artist"]): e for e in snapshot_entries(conn, prev_snap["id"])}
        for e in current_entries.get(chart_key, []):
            key = _key(e["title"], e["artist"])
            pe = prev_map.get(key)
            if not pe:
                continue
            prev_rank = e.get("last_rank") if e.get("last_rank") is not None else pe.get("rank")
            if prev_rank is None or e.get("rank") is None:
                continue
            rank_delta = int(prev_rank) - int(e["rank"])
            if rank_delta <= 0:
                continue
            se = stream_cur.get(key)
            spe = stream_prev_map.get(key)
            if not se:
                continue
            if se.get("points") is not None and spe and spe.get("points") is not None:
                stream_delta = float(se["points"]) - float(spe["points"])
                stream_prev_value, stream_now_value, stream_metric = float(spe["points"]), float(se["points"]), "再生数"
            else:
                prev_st_rank = se.get("last_rank") if se.get("last_rank") is not None else (spe.get("rank") if spe else None)
                if prev_st_rank is None:
                    continue
                stream_delta = int(prev_st_rank) - int(se["rank"])
                stream_prev_value, stream_now_value, stream_metric = int(prev_st_rank), int(se["rank"]), "流媒体名次"
            if stream_delta > 0:
                continue
            items.append({
                "title": e["title"], "artist": e["artist"], "chart": label, "rank_prev": int(prev_rank),
                "rank_now": int(e["rank"]), "rank_delta": rank_delta, "stream_prev": stream_prev_value,
                "stream_now": stream_now_value, "stream_delta": stream_delta, "stream_metric": stream_metric,
                "week_date": snap["week_date"],
                "question": f"《{e['title']}》在{label}上升 {rank_delta} 位，但{stream_metric}没有同步上升：这是发行/曝光带来的短期排名，还是渠道结构的问题？下一步你会补哪一个数据？",
            })
    items.sort(key=lambda x: -x["rank_delta"])
    return {"available": bool(items), "items": items[:4], "note": "规则：排名上升（rank_delta > 0）且流媒体不升（stream_delta <= 0）；需要连续两周快照。没有上一周对照时不会硬造信号。"}


def _tag_text(text: str) -> list[str]:
    hits = []
    for tag, words in TAG_RULES.items():
        if any(w.lower() in text.lower() for w in words):
            hits.append(tag)
    return hits[:2]


def interview_tags(conn: sqlite3.Connection, date_str: str, include_personal: bool = True) -> dict[str, Any]:
    if not include_personal:
        return {"available": False, "month": date_str[:7], "counts": [], "samples": []}
    month = date_str[:7]
    materials: list[tuple[str, str, str]] = []
    for r in conn.execute("SELECT date, kind, content FROM practice_log WHERE substr(date,1,7)=? ORDER BY date DESC", (month,)):
        text = _clean(r["content"], 1500)
        if text:
            materials.append((r["date"], r["kind"], text))
    for r in conn.execute("SELECT created_date, claim, basis, outcome_summary, difference FROM predictions WHERE substr(created_date,1,7)=?", (month,)):
        text = " ".join(str(r[k] or "") for k in ("claim", "basis", "outcome_summary", "difference"))
        if text.strip():
            materials.append((r["created_date"], "prediction", text))
    counts: dict[str, int] = {}
    samples: list[dict[str, str]] = []
    for date_str_item, kind, text in materials:
        for tag in _tag_text(text):
            counts[tag] = counts.get(tag, 0) + 1
            if len([s for s in samples if s["tag"] == tag]) < 2:
                samples.append({"tag": tag, "date": date_str_item, "kind": kind, "excerpt": text[:120]})
    return {
        "available": bool(materials),
        "month": month,
        "counts": [{"tag": k, "count": v} for k, v in sorted(counts.items(), key=lambda kv: -kv[1])],
        "samples": samples,
        "note": "规则按关键词给出的候选标签，不是最终面试分类；请按真实经历自行调整。",
    }


def org_tracking(conn: sqlite3.Connection, date_str: str) -> list[dict[str, Any]]:
    month = date_str[:7]
    events = events_with_sources(conn, sony=True, limit=500)
    out = []
    for e in events:
        if not (e.get("event_date") or "").startswith(month):
            continue
        title = str(e.get("title") or "")
        if e.get("event_type") == "business" or any(w in title for w in ("人事", "設立", "合弁", "組織")):
            out.append({"title": title, "event_date": e.get("event_date"), "event_type": e.get("event_type"), "is_sony": bool(e.get("is_sony"))})
    return out[:8]


def build_training(conn: sqlite3.Connection, digest: dict[str, Any], weekly: dict[str, Any] | None = None, *, include_personal: bool = True) -> dict[str, Any]:
    date_str = str(digest.get("date") or settings.today().isoformat())
    style = _style()
    intro_subject = ""
    if weekly:
        sig = (weekly.get("top_signals") or [{}])[0]
        if sig.get("artist") and sig.get("title"):
            intro_subject = f"{sig.get('artist')}《{sig.get('title')}》"
    return {
        "date": date_str,
        "counterintuitive": counterintuitive(conn),
        "verb_frequency": verb_frequency(conn, digest, date_str),
        "number_sense": number_sense(digest),
        "tone_gradient": tone_gradient(digest),
        "verb_collocation": verb_collocation(digest, date_str),
        "term_watch": term_watch(digest),
        "weekly": {
            "intro25": {
                "subject": intro_subject,
                "questions": [
                    "前 25 秒有没有出现身份识别点（声音、旋律、节奏或艺人特征）？",
                    "hook 在第几秒出现？",
                    "如果我是 A&R，会不会因为前奏太长而要求重编？为什么？",
                ],
            },
            "checklist": CHECKLIST,
            "observation": {
                "prompts": [
                    "我看到了什么（只记一个让你停下来的瞬间）？",
                    "为什么停住（它触动了什么）？",
                    "如果只改一处，我会改什么？",
                ],
            },
            "org_tracking": org_tracking(conn, date_str),
        },
        "interview_tags": interview_tags(conn, date_str, include_personal=include_personal),
        "style": style,
    }
