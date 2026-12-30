"""Delivery channels: Telegram, email, and local outbox."""

from __future__ import annotations

import html
import smtplib
import sqlite3
import ssl
from email.header import Header
from email.mime.text import MIMEText
from email.utils import formatdate
from typing import Any

from .config import settings
from .db import now_iso
from .http import fetch


def _esc(s: Any) -> str:
    return html.escape(str(s or ""), quote=False)


def render_telegram_html(p: dict[str, Any]) -> str:
    """Condensed, readable Telegram HTML (no external links previews)."""
    lines: list[str] = []
    lines.append(f"<b>企划训练场 · {p.get('date')}（{p.get('weekday_label')}）· 第 {p.get('issue_no')} 期</b>")
    ed = p.get("editorial") or {}
    if ed.get("greeting"):
        lines.append(f"<i>{_esc(ed['greeting'])}</i>")
    cs = p.get("chart_signal") or {}
    lines.append("")
    lines.append(f"<b>01 榜单信号 · {_esc(cs.get('chart_name'))}</b>")
    lines.append(f"<b>{_esc(cs.get('headline'))}</b>")
    if cs.get("summary_zh"):
        lines.append(_esc(cs["summary_zh"]))
    if cs.get("question"):
        lines.append(f"<b>值得追问：</b>{_esc(cs['question'])}")
    if cs.get("source_url"):
        lines.append(f'<a href="{_esc(cs["source_url"])}">查看榜单来源</a>')
    se = p.get("sony_event") or {}
    lines.append("")
    lines.append(f"<b>02 索尼宣发事件 · {_esc(se.get('type_label'))}</b>")
    lines.append(f"<b>{_esc(se.get('title_jp'))}</b>")
    if se.get("title_zh") and se.get("title_zh") != se.get("title_jp"):
        lines.append(f"<i>{_esc(se['title_zh'])}</i>")
    if se.get("summary_zh"):
        lines.append(_esc(se["summary_zh"]))
    an = se.get("anatomy") or {}
    if an.get("mvu_zh"):
        lines.append(f"<b>最小复制单元：</b>{_esc(an['mvu_zh'])}")
    if se.get("url"):
        lines.append(f'<a href="{_esc(se["url"])}">阅读原文（{_esc(se.get("source_name"))}）</a>')
    ind = p.get("industry_signal") or {}
    lines.append("")
    lines.append("<b>03 行业信号</b>")
    lines.append(f"<b>{_esc(ind.get('title_jp'))}</b>")
    if ind.get("title_zh") and ind.get("title_zh") != ind.get("title_jp"):
        lines.append(f"<i>{_esc(ind['title_zh'])}</i>")
    if ind.get("summary_zh"):
        lines.append(_esc(ind["summary_zh"]))
    if ind.get("lesson_zh"):
        lines.append(f"<b>可迁移：</b>{_esc(ind['lesson_zh'])}")
    if ind.get("url"):
        lines.append(f'<a href="{_esc(ind["url"])}">阅读原文</a>')
    jp = p.get("jp_card") or {}
    kc = p.get("knowledge_card") or {}
    lines.append("")
    lines.append(f"<b>今日日语</b>　{_esc(jp.get('term'))}（{_esc(jp.get('reading'))}）")
    lines.append(_esc(jp.get("meaning_zh")))
    if jp.get("example_jp"):
        lines.append(_esc(jp["example_jp"]))
    lines.append("")
    lines.append(f"<b>今日知识卡 · {_esc(kc.get('layer_name'))}</b>")
    lines.append(f"<b>{_esc(kc.get('title'))}</b>")
    lines.append(_esc(kc.get("one_liner")))
    pr = p.get("practice") or {}
    lines.append("")
    lines.append(f"<b>今日练习 · {_esc(pr.get('type_label'))}</b>　{_esc(pr.get('title'))}")
    lines.append(_esc(pr.get("brief")))
    lines.append("")
    dbet = p.get("daily_bet") or {}
    if dbet.get("question"):
        lines.append("<b>10 秒判断 · 明日核对</b>")
        lines.append(_esc(dbet.get("question")))
        lines.append("用一句话直接回复这条消息（或打开本地站点写下），明天会把你的判断带回来。")
        lines.append("")
    yc = p.get("yesterday_check") or {}
    if yc.get("available"):
        lines.append(f"<b>昨日判断核对（{_esc(yc.get('prev_date'))}）</b>")
        if yc.get("has_answer"):
            lines.append("你当时写的是：" + _esc(yc.get("answer")))
        else:
            lines.append("昨天没有留下判断——今天补上。")
        if yc.get("followups"):
            for fu in yc["followups"][:2]:
                lines.append(f'后续：<a href="{_esc(fu.get("url", ""))}">{_esc(fu.get("title", ""))}</a>')
        elif yc.get("message"):
            lines.append(_esc(yc["message"]))
        lines.append("")
    rb = p.get("reverse_brief") or {}
    if rb.get("available") and rb.get("event"):
        lines.append("<b>本周反向企划题（周五）</b>")
        lines.append(_esc(rb["event"].get("title", "")))
        lines.append(_esc(rb.get("prompt", "")))
        lines.append("")
    ssp = p.get("daily_ssp") or {}
    subj = ssp.get("subject") or {}
    if subj.get("title"):
        lines.append("<b>今日功能性拆解 · Song / Story / Proof</b>")
        lines.append(f"{_esc(subj.get('artist'))}《{_esc(subj.get('title'))}》—— 不写『好不好听』，写清 Song / Story / Proof。")
        lines.append("")
    od = p.get("other_department") or {}
    if od.get("question"):
        lines.append(f"<b>如果我是{_esc(od.get('role'))}</b>")
        lines.append(_esc(od.get("question")))
        lines.append("")
    ts = (p.get("industry_signal") or {}).get("tieup_structure") or (p.get("sony_event") or {}).get("tieup_structure")
    if ts:
        lines.append(f"<b>{_esc(ts.get('title'))}</b>")
        lines.append(_esc(ts.get("question")))
        lines.append("")
    receipts = p.get("prediction_callbacks") or []
    resolved_today = [c for c in receipts if c.get("kind") == "resolution"]
    signals_today = [c for c in receipts if c.get("kind") == "signal"]
    horizon_resolved = [c for c in receipts if str(c.get("kind", "")).startswith("horizon_resolution:")]
    horizon_signals = [c for c in receipts if str(c.get("kind", "")).startswith("horizon_signal:")]
    pending_due = p.get("prediction_due") or []
    pending_horizon = p.get("prediction_horizon_due") or []
    if resolved_today:
        lines.append("<b>预测回执 · 带着事实回来对账</b>")
        for c in resolved_today[:3]:
            pred = c.get("prediction") or {}
            cb = c.get("payload") or {}
            lines.append(f"#{_esc(pred.get('prediction_id'))} {_esc(cb.get('status_label'))} · {_esc(pred.get('claim'))}")
            lines.append("实际：" + _esc(cb.get("outcome_summary")))
            if cb.get("difference"):
                lines.append("差异：" + _esc(cb.get("difference")))
            if cb.get("next_time"):
                lines.append("下次可改：" + _esc(cb.get("next_time")))
        lines.append("")
    if signals_today:
        lines.append("<b>相关信号（轻提醒，未判定）</b>")
        for s in signals_today[:3]:
            pred = s.get("prediction") or {}
            lines.append(f"#{_esc(pred.get('prediction_id'))} {_esc(pred.get('claim'))}")
        lines.append("")
    if horizon_resolved:
        lines.append("<b>多尺度追加回执</b>")
        for c in horizon_resolved[:4]:
            pred = c.get("prediction") or {}
            cb = c.get("payload") or {}
            lines.append(f"{_esc(cb.get('layer_label'))} · #{_esc(pred.get('prediction_id'))} {_esc(cb.get('status_label'))}")
            lines.append("这一层实际：" + _esc(cb.get("outcome_summary")))
            if cb.get("ja_reflection"):
                lines.append(_esc(cb.get("ja_reflection")))
        lines.append("")
    if horizon_signals:
        lines.append("<b>多尺度相关信号（轻提醒，未判定）</b>")
        for s in horizon_signals[:3]:
            pred = s.get("prediction") or {}
            cb = s.get("payload") or {}
            lines.append(f"{_esc(cb.get('layer_label'))} · #{_esc(pred.get('prediction_id'))} {_esc(pred.get('claim'))}")
        lines.append("")
    if pending_due:
        lines.append(f"<b>已到期、等待回执：{len(pending_due)} 条</b>")
        for pred in pending_due[:3]:
            lines.append(f"#{_esc(pred.get('prediction_id'))} {_esc(pred.get('claim'))}")
        lines.append("")
    if pending_horizon:
        lines.append(f"<b>多尺度层已到期、等待回执：{len(pending_horizon)} 层</b>")
        for h in pending_horizon[:3]:
            lines.append(f"{_esc(h.get('label'))} · #{_esc(h.get('prediction_id'))} {_esc(h.get('claim'))}")
        lines.append("")
    training = p.get("training_public") or p.get("training") or {}
    vf = training.get("verb_frequency") or {}
    if vf.get("line"):
        lines.append("")
        lines.append("<b>今日训练卡 · 动词词频</b>")
        lines.append(_esc(vf["line"]))
    intro = ((training.get("weekly") or {}).get("intro25") or {})
    if intro.get("questions"):
        lines.append("")
        lines.append("<b>本周 25 秒前奏小卡</b>")
        for q in intro["questions"]:
            lines.append("・" + _esc(q))
    checklist = ((training.get("weekly") or {}).get("checklist") or [])
    if checklist:
        lines.append("<b>宣发物料清单（8 项）</b>")
        lines.append(_esc(" / ".join(checklist)))
    lines.append("完整版（含跨榜数据、案例四问与练习输入框）：打开本地站点。")
    return "\n".join(lines)


def split_message(text: str, limit: int = 3800) -> list[str]:
    if len(text) <= limit:
        return [text]
    parts: list[str] = []
    cur = ""
    for line in text.split("\n"):
        if len(cur) + len(line) + 1 > limit and cur:
            parts.append(cur.strip())
            cur = ""
        if len(line) > limit:
            for i in range(0, len(line), limit):
                parts.append(line[i : i + limit])
            continue
        cur += line + "\n"
    if cur.strip():
        parts.append(cur.strip())
    return parts


def push_telegram(conn: sqlite3.Connection, payload: dict[str, Any], *, dry_run: bool = False) -> list[dict[str, Any]]:
    text = render_telegram_html(payload)
    date_str = payload.get("date", "")
    if dry_run or not (settings.telegram_bot_token and settings.telegram_chat_id):
        reason = "dry-run" if dry_run else "未配置 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID"
        conn.execute(
            "INSERT INTO push_log(date, channel, status, message, created_at) VALUES(?,?,?,?,?)",
            (date_str, "telegram", "skipped", reason, now_iso()),
        )
        conn.commit()
        return [{"channel": "telegram", "status": "skipped", "message": reason, "text": text}]
    results = []
    ok_all = True
    for chunk in split_message(text):
        try:
            resp = fetch(
                f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage",
                method="POST",
                json_body={
                    "chat_id": settings.telegram_chat_id, "text": chunk, "parse_mode": "HTML",
                    "disable_web_page_preview": True,
                },
                timeout=25, retries=2, accept_language="zh-CN,zh;q=0.9",
            )
            import json

            data = json.loads(resp.text)
            ok = bool(data.get("ok"))
            results.append({"channel": "telegram", "status": "ok" if ok else "error", "message": str(data.get("description", ""))[:200]})
            ok_all = ok_all and ok
        except Exception as exc:  # noqa: BLE001
            ok_all = False
            results.append({"channel": "telegram", "status": "error", "message": str(exc)[:300]})
    for r in results:
        conn.execute(
            "INSERT INTO push_log(date, channel, status, message, created_at) VALUES(?,?,?,?,?)",
            (date_str, "telegram", r["status"], r["message"], now_iso()),
        )
    if ok_all and date_str:
        conn.execute("UPDATE digests SET pushed_at=? WHERE date=?", (now_iso(), date_str))
    conn.commit()
    return results


def render_email_html(p: dict[str, Any]) -> str:
    parts = [
        '<div style="max-width:680px;margin:0 auto;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',sans-serif;color:#1d1a15;line-height:1.75">',
        f'<div style="padding:20px;background:#17140f;color:#f5efe2"><div style="font-size:12px;letter-spacing:2px;opacity:.7">A&R FIELD NOTES</div>'
        f'<div style="font-size:24px;font-weight:700;margin-top:6px">企划训练场 · 第 {p.get("issue_no")} 期</div>'
        f'<div style="opacity:.8;margin-top:4px">{p.get("date")}（{p.get("weekday_label")}）</div></div>',
        '<div style="padding:20px;background:#faf7f0">',
    ]
    ed = p.get("editorial") or {}
    if ed.get("greeting"):
        parts.append(f'<p style="font-size:17px;border-left:3px solid #c4442c;padding-left:12px">{_esc(ed["greeting"])}</p>')
    cs = p.get("chart_signal") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">01 榜单信号 · {_esc(cs.get("chart_name"))}</h2>')
    parts.append(f'<h3>{_esc(cs.get("headline"))}</h3><p>{_esc(cs.get("summary_zh"))}</p>')
    parts.append(f'<p><b>值得追问：</b>{_esc(cs.get("question"))}</p>')
    se = p.get("sony_event") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">02 索尼宣发事件 · {_esc(se.get("type_label"))}</h2>')
    parts.append(f'<h3>{_esc(se.get("title_jp"))}</h3>')
    if se.get("title_zh") and se.get("title_zh") != se.get("title_jp"):
        parts.append(f'<p style="color:#7d7568"><i>{_esc(se["title_zh"])}</i></p>')
    parts.append(f'<p>{_esc(se.get("summary_zh"))}</p><p><b>企划视角：</b>{_esc(se.get("significance_zh"))}</p>')
    an = se.get("anatomy") or {}
    parts.append("<ol>" + "".join(f"<li>{_esc(an.get(k))}</li>" for k in ("chain_zh", "constraint_zh", "transferable_zh", "mvu_zh")) + "</ol>")
    ind = p.get("industry_signal") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">03 行业信号</h2>')
    parts.append(f'<h3>{_esc(ind.get("title_jp"))}</h3><p>{_esc(ind.get("summary_zh"))}</p><p><b>可迁移：</b>{_esc(ind.get("lesson_zh"))}</p>')
    jp = p.get("jp_card") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">今日日语</h2>')
    parts.append(f'<p style="font-size:22px"><b>{_esc(jp.get("term"))}</b>（{_esc(jp.get("reading"))}）{_esc(jp.get("meaning_zh"))}</p>')
    if jp.get("example_jp"):
        parts.append(f'<p>{_esc(jp.get("example_jp"))}<br><span style="color:#7d7568">{_esc(jp.get("example_zh"))}</span></p>')
    kc = p.get("knowledge_card") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">今日知识卡 · {_esc(kc.get("layer_name"))}</h2>')
    parts.append(f'<h3>{_esc(kc.get("title"))}</h3><p>{_esc(kc.get("detail_zh"))}</p>')
    pr = p.get("practice") or {}
    parts.append(f'<h2 style="font-size:18px;border-bottom:1px solid #ddd;padding-bottom:6px">今日练习 · {_esc(pr.get("type_label"))}</h2>')
    parts.append(f'<h3>{_esc(pr.get("title"))}</h3><p>{_esc(pr.get("brief"))}</p><ol>')
    parts.append("".join(f"<li>{_esc(s)}</li>" for s in (pr.get("steps") or [])) + "</ol>")
    parts.append('<p style="margin-top:28px;color:#7d7568;font-size:12px">完整交互版（数据表、四问笔记、术语卡）请打开本地站点 · 企划训练场 A&amp;R Field Notes</p>')
    parts.append("</div></div>")
    return "".join(parts)


def send_email(payload: dict[str, Any]) -> dict[str, Any]:
    date_str = payload.get("date", "")
    if not (settings.smtp_host and settings.smtp_user and settings.digest_to_email):
        return {"channel": "email", "status": "skipped", "message": "未配置 SMTP_HOST / SMTP_USER / DIGEST_TO_EMAIL"}
    body = render_email_html(payload)
    msg = MIMEText(body, "html", "utf-8")
    msg["Subject"] = Header(f"企划训练场 · {date_str} · 第 {payload.get('issue_no')} 期", "utf-8")
    msg["From"] = settings.smtp_from or settings.smtp_user
    msg["To"] = settings.digest_to_email
    msg["Date"] = formatdate(localtime=True)
    try:
        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=30, context=ssl.create_default_context()) as server:
                server.login(settings.smtp_user, settings.smtp_password)
                server.sendmail(settings.smtp_from or settings.smtp_user, [settings.digest_to_email], msg.as_string())
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as server:
                server.starttls(context=ssl.create_default_context())
                server.login(settings.smtp_user, settings.smtp_password)
                server.sendmail(settings.smtp_from or settings.smtp_user, [settings.digest_to_email], msg.as_string())
        return {"channel": "email", "status": "ok", "message": f"sent to {settings.digest_to_email}"}
    except Exception as exc:  # noqa: BLE001
        return {"channel": "email", "status": "error", "message": str(exc)[:300]}


def push_digest(conn: sqlite3.Connection, payload: dict[str, Any], *, dry_run: bool = False) -> list[dict[str, Any]]:
    results = push_telegram(conn, payload, dry_run=dry_run)
    if not dry_run:
        email_result = send_email(payload)
        if email_result.get("status") != "skipped":
            conn.execute(
                "INSERT INTO push_log(date, channel, status, message, created_at) VALUES(?,?,?,?,?)",
                (payload.get("date", ""), "email", email_result["status"], email_result.get("message", ""), now_iso()),
            )
            conn.commit()
        results.append(email_result)
    return results
