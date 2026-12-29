"""LLM layer — OpenAI-compatible, DeepSeek by default (stdlib urllib only)."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from .config import Settings, settings
from .http import fetch

log = logging.getLogger("sony.ai")

SYSTEM_PROMPT = (
    "你是一位在日本音乐厂牌工作多年的资深企划（A&R / 宣伝）导师，正在训练一名目标是索尼音乐企划部的中国大学生。"
    "你的文字专业、克制、具体，擅长把新闻事实翻译成企划判断。"
    "硬性规则：只使用用户提供的素材与数据，不得编造事实、数字、日期、人物或引语；"
    "无法确认的原因必须写成假设或问题，而不是结论；保留日文原名与关键数字；"
    "区分官方公告与媒体报道；输出简体中文（日文原文、术语与例句除外）。"
)


class AIError(RuntimeError):
    pass


class AIClient:
    def __init__(self, cfg: Settings | None = None) -> None:
        self.cfg = cfg or settings

    @property
    def configured(self) -> bool:
        return bool(self.cfg.ai_enabled and self.cfg.ai_api_key)

    def chat(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float = 0.35,
        max_tokens: int = 2400,
        json_mode: bool = True,
    ) -> dict[str, Any]:
        if not self.configured:
            raise AIError("未配置 LLM_API_KEY / DEEPSEEK_API_KEY")
        base = self.cfg.ai_base_url.rstrip("/")
        url = base + "/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.cfg.ai_api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        body: dict[str, Any] = {
            "model": self.cfg.ai_model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        try:
            resp = fetch(url, method="POST", json_body=body, headers=headers, timeout=self.cfg.ai_timeout, retries=2, accept_language="zh-CN,zh;q=0.9")
        except Exception as exc:  # noqa: BLE001
            raise AIError(str(exc)) from exc
        try:
            data = json.loads(resp.text)
            content = data["choices"][0]["message"]["content"]
        except Exception as exc:  # noqa: BLE001
            raise AIError(f"LLM 响应格式异常：{resp.text[:200]}") from exc
        return {
            "text": content,
            "model": data.get("model") or self.cfg.ai_model,
            "usage": data.get("usage") or {},
        }

    def chat_json(self, messages: list[dict[str, str]], **kwargs: Any) -> tuple[dict[str, Any], dict[str, Any]]:
        try:
            result = self.chat(messages, json_mode=True, **kwargs)
        except AIError as first_err:
            # Some OpenAI-compatible providers do not support response_format.
            try:
                result = self.chat(messages, json_mode=False, **kwargs)
            except AIError:
                raise first_err
        raw = result["text"]
        parsed = extract_json(raw)
        if parsed is None:
            raise AIError("LLM 没有返回合法 JSON")
        return parsed, result


def extract_json(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.S)
    try:
        data = json.loads(s)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        pass
    start = s.find("{")
    end = s.rfind("}")
    if start >= 0 and end > start:
        try:
            data = json.loads(s[start : end + 1])
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def refine_digest(draft: dict[str, Any], *, cfg: Settings | None = None) -> dict[str, Any] | None:
    """Ask the LLM to polish a rule-built digest draft. Returns parsed JSON or None."""
    client = AIClient(cfg)
    if not client.configured:
        return None
    slim = _prompt_payload(draft)
    user = (
        "请基于下面的 JSON 素材，润色并补全一份中文每日训练日报。\n"
        "要求：\n"
        "1) 只改写给定字段，不新增事实；日文标题原样保留；关键数字必须与素材一致。\n"
        "2) sony_event 的 summary_zh 用 2–3 句讲清事实 + 为什么值得企划人关注；significance_zh 用 1–2 句点出可迁移的企划逻辑。\n"
        "3) anatomy 四问（chain_zh / constraint_zh / transferable_zh / mvu_zh）写成引导性判断，不要虚构内部信息。\n"
        "4) jp_card 只润色 example_zh 与 probe，不得改动 term / reading / meaning_zh。\n"
        "5) practice 是针对今天素材的具体化练习（标题、说明、3–4 步、3 条自检标准），要能在 10 分钟内完成。\n"
        "6) 语气像编辑部前辈，不要空话、不要 emoji、不要 markdown。\n"
        "严格输出一个 JSON 对象，结构如下：\n"
        '{"chart_signal":{"headline":"","summary_zh":"","why_it_matters":"","question":""},'
        '"sony_event":{"title_zh":"","summary_zh":"","significance_zh":"","anatomy":{"chain_zh":"","constraint_zh":"","transferable_zh":"","mvu_zh":""},"questions":["","","",""]},'
        '"industry_signal":{"title_zh":"","summary_zh":"","lesson_zh":"","question":""},'
        '"jp_card":{"example_zh":"","probe":""},'
        '"knowledge_card":{"apply_hint":""},'
        '"practice":{"title":"","brief":"","steps":["","",""],"rubric":["","",""]},'
        '"editorial":{"greeting":"","focus":""}}\n\n'
        "素材 JSON：\n" + json.dumps(slim, ensure_ascii=False)
    )
    try:
        data, result = client.chat_json(
            [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}],
            temperature=0.45,
            max_tokens=2600,
        )
        data["_meta"] = {"model": result.get("model"), "usage": result.get("usage")}
        return data
    except Exception as exc:  # noqa: BLE001
        log.warning("AI refine failed: %s", exc)
        return None


def _prompt_payload(draft: dict[str, Any]) -> dict[str, Any]:
    """Compact, factual slice of the draft for prompting."""
    def pick(d: dict[str, Any], keys: list[str]) -> dict[str, Any]:
        return {k: d.get(k) for k in keys if k in d}

    cs = draft.get("chart_signal") or {}
    se = draft.get("sony_event") or {}
    ind = draft.get("industry_signal") or {}
    jp = draft.get("jp_card") or {}
    kc = draft.get("knowledge_card") or {}
    pr = draft.get("practice") or {}
    out = {
        "date": draft.get("date"),
        "weekday": draft.get("weekday_label"),
        "issue_no": draft.get("issue_no"),
        "chart_signal": {
            "headline": cs.get("headline"), "detail_facts": cs.get("detail"),
            "question": cs.get("question"), "kind": cs.get("kind"),
            "chart_name": cs.get("chart_name"), "week_date": cs.get("week_date"),
            "presence": cs.get("presence"),
        },
        "sony_event": {
            "title": se.get("title_jp"), "event_type": se.get("event_type"),
            "type_label": se.get("type_label"), "published_at": se.get("published_at"),
            "source_name": se.get("source_name"), "source_kind": se.get("source_kind"),
            "original_summary": (se.get("original_summary") or "")[:1800],
            "original_body": (se.get("body") or "")[:3500],
            "official_or_media": "官方公告" if se.get("source_kind") == "official" else "媒体报道",
        },
        "industry_signal": {
            "title": ind.get("title_jp"), "event_type": ind.get("event_type"),
            "published_at": ind.get("published_at"), "source_name": ind.get("source_name"),
            "original_summary": (ind.get("original_summary") or "")[:1400],
            "original_body": (ind.get("body") or "")[:2500],
        },
        "jp_card": pick(jp, ["term", "reading", "meaning_zh", "category", "example_jp", "probe", "source_note"]),
        "knowledge_card": pick(kc, ["title", "layer_name", "one_liner", "detail_zh", "apply_prompt"]),
        "practice": pick(pr, ["type_label", "title", "brief", "steps", "rubric"]),
        "editorial_hint": draft.get("editorial"),
    }
    return out

