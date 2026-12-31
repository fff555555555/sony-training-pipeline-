"""News / press-release collectors: Billboard JAPAN, リスアニ！, SME, PR TIMES, Cocotame."""

from __future__ import annotations

import re
import sqlite3
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any

from ..config import settings
from ..db import now_iso, record_run
from ..http import FetchError, fetch, save_raw
from ..normalize import (
    classify_event,
    clean_text,
    mentions_sony,
    one_line,
    score_article,
    strip_tags,
    to_iso_jst,
)

BILLBOARD_BASE = "https://www.billboard-japan.com"
SME_BASE = "https://www.sme.co.jp"
LISANI_BASE = "https://www.lisani.jp"
RSS_NS = {
    "content": "http://purl.org/rss/1.0/modules/content/",
    "dc": "http://purl.org/dc/elements/1.1/",
}
JST = timezone(timedelta(hours=9))


def _attr_text(inner: str) -> list[str]:
    return [clean_text(strip_tags(x)) for x in re.findall(r"<li[^>]*>(.*?)</li>", inner, re.S)]


# ---------------------------------------------------------------------------
# Billboard JAPAN Daily News
# ---------------------------------------------------------------------------

def parse_billboard_news_list(html_text: str) -> list[dict[str, Any]]:
    articles: list[dict[str, Any]] = []
    blocks = re.findall(
        r'<div class="d_news__box cf[^"]*">(.*?)<!-- / \.d_news__box -->', html_text, re.S
    )
    for block in blocks:
        day_m = re.search(r'<span class="day">(.*?)</span>', block, re.S)
        title_m = re.search(r'<h3>\s*<a href="([^"]+)"[^>]*>(.*?)</a>\s*</h3>', block, re.S)
        if not title_m:
            continue
        detail_m = re.search(r'<p class="detail">(.*?)</p>', block, re.S)
        artists = []
        am = re.search(r'<ul class="artists">(.*?)</ul>', block, re.S)
        if am:
            artists = _attr_text(am.group(1))
        tags = []
        tm = re.search(r'<ul class="tags">(.*?)</ul>', block, re.S)
        if tm:
            tags = _attr_text(tm.group(1))
        href = title_m.group(1)
        url = href if href.startswith("http") else BILLBOARD_BASE + href
        articles.append(
            {
                "source": "billboard_news",
                "source_kind": "media",
                "url": url,
                "title": one_line(strip_tags(title_m.group(2))),
                "summary": one_line(strip_tags(detail_m.group(1))) if detail_m else "",
                "body": "",
                "published_at": to_iso_jst(clean_text(day_m.group(1))) if day_m else "",
                "artists": [a for a in artists if a],
                "tags": [t for t in tags if t],
                "company": "",
            }
        )
    return articles


def collect_billboard_news(max_pages: int | None = None) -> list[dict[str, Any]]:
    max_pages = max_pages or settings.billboard_news_pages
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for page in range(1, max_pages + 1):
        url = f"{BILLBOARD_BASE}/d_news/" if page == 1 else f"{BILLBOARD_BASE}/d_news/all?page={page}"
        resp = fetch(url, timeout=30)
        save_raw("billboard_news", resp.data)
        for a in parse_billboard_news_list(resp.text):
            if a["url"] not in seen:
                seen.add(a["url"])
                out.append(a)
    return out


def parse_billboard_article_body(html_text: str) -> str:
    """Extract the main text from a Billboard JAPAN article page (full page /2)."""
    m = re.search(r'<div class="newsArticle__main">(.*?)(?:<div class="newsRelation">|<div class="snsArea|</article>|<footer)', html_text, re.S)
    block = m.group(1) if m else ""
    if not block:
        m = re.search(r'<div class="newsArticle__main">(.*)', html_text, re.S)
        block = m.group(1)[:40000] if m else ""
    paragraphs: list[str] = []
    for pm in re.finditer(r"<p[^>]*>(.*?)</p>", block, re.S):
        txt = one_line(strip_tags(pm.group(1)))
        if txt and txt not in paragraphs:
            paragraphs.append(txt)
    return "\n".join(paragraphs)[:8000]


def fetch_billboard_body(url: str) -> str:
    """Fetch the full-text page of a Billboard JAPAN news article."""
    full_url = url.rstrip("/") + "/2"
    resp = fetch(full_url, timeout=30)
    save_raw("billboard_news_detail", resp.data)
    return parse_billboard_article_body(resp.text)


# ---------------------------------------------------------------------------
# リスアニ！ (Lisani!) — anime music portal, RSS with full article HTML
# ---------------------------------------------------------------------------

def _lisani_pubdate(value: str) -> str:
    """Convert the RSS RFC-822 pubDate to ISO-8601 in JST."""
    try:
        dt = parsedate_to_datetime(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(JST).isoformat()
    except (TypeError, ValueError):
        return to_iso_jst(value)


def _lisani_body(html_text: str) -> str:
    """Keep paragraph-level text from content:encoded instead of one long line."""
    cleaned = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html_text or "")
    paragraphs: list[str] = []
    for pm in re.finditer(r"<(p|h[1-6]|li)[^>]*>(.*?)</\1>", cleaned, re.S):
        txt = one_line(strip_tags(pm.group(2)))
        if txt and txt not in paragraphs:
            paragraphs.append(txt)
    if not paragraphs:
        txt = one_line(strip_tags(cleaned))
        if txt:
            paragraphs.append(txt)
    return "\n".join(paragraphs)[:8000]


def parse_lisani_feed(rss_text: str) -> list[dict[str, Any]]:
    """Parse the RSS 2.0 feed at /feed/ (including /feed/?paged=N)."""
    if not (rss_text or "").strip():
        return []
    try:
        root = ET.fromstring(rss_text)
    except ET.ParseError:
        return []
    channel = root.find("channel")
    items = channel.findall("item") if channel is not None else root.findall(".//item")
    out: list[dict[str, Any]] = []
    for item in items:
        title = one_line(item.findtext("title") or "")
        link = one_line(item.findtext("link") or "")
        if not link:
            guid = one_line(item.findtext("guid") or "")
            link = guid if guid.startswith("http") else ""
        if not title or not link:
            continue
        if not link.startswith("http"):
            link = LISANI_BASE + ("/" if not link.startswith("/") else "") + link
        description = one_line(strip_tags(item.findtext("description") or ""))
        content_html = item.findtext("content:encoded", namespaces=RSS_NS) or ""
        body = _lisani_body(content_html)
        summary = description or (body[:600] if body else "")
        creator = one_line(item.findtext("dc:creator", namespaces=RSS_NS) or "")
        tags: list[str] = []
        for cat in item.findall("category"):
            tag = one_line(cat.text or "")
            if tag and tag not in tags:
                tags.append(tag)
        for tag in (creator, "リスアニ！"):
            if tag and tag not in tags:
                tags.append(tag)
        out.append(
            {
                "source": "lisani",
                "source_kind": "media",
                "url": link,
                "title": title,
                "summary": summary[:600],
                "body": body,
                "published_at": _lisani_pubdate(item.findtext("pubDate") or ""),
                "artists": [],
                "tags": tags,
                "company": "",
            }
        )
    return out


def collect_lisani(max_pages: int | None = None) -> list[dict[str, Any]]:
    max_pages = max(1, int(max_pages or settings.lisani_pages))
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for page in range(1, max_pages + 1):
        url = f"{LISANI_BASE}/feed/" if page == 1 else f"{LISANI_BASE}/feed/?paged={page}"
        resp = fetch(url, timeout=30)
        save_raw("lisani", resp.data, suffix="xml")
        for article in parse_lisani_feed(resp.text):
            if article["url"] not in seen:
                seen.add(article["url"])
                out.append(article)
    out.sort(key=lambda a: a.get("published_at", ""), reverse=True)
    return out[:60]


# ---------------------------------------------------------------------------
# Sony Music Entertainment (SME) official press releases
# ---------------------------------------------------------------------------

def parse_sme_press_list(html_text: str, kind: str = "news") -> list[dict[str, Any]]:
    articles: list[dict[str, Any]] = []
    seen: set[str] = set()
    pattern = re.compile(
        rf'<a[^>]+href="(/pressrelease/{kind}/detail/[A-Za-z0-9_\-]+\.html)"[^>]*>(.*?)</a>', re.S
    )
    for m in pattern.finditer(html_text):
        href, inner = m.group(1), m.group(2)
        text = one_line(strip_tags(inner))
        if not text or href in seen:
            continue
        seen.add(href)
        date_m = re.match(r"(\d{4})\.(\d{1,2})\.(\d{1,2})\s*(.*)", text)
        date_str = ""
        rest = text
        if date_m:
            date_str = f"{int(date_m.group(1)):04d}-{int(date_m.group(2)):02d}-{int(date_m.group(3)):02d}"
            rest = date_m.group(4).strip()
        # Company name is the first token; the rest is the headline.
        parts = rest.split(" ", 1)
        company = parts[0] if len(parts) > 1 else ""
        title = parts[1] if len(parts) > 1 else rest
        company = company if ("株式会社" in company or "ソニー" in company or "アニプレックス" in company or "ミュージックレイン" in company) else ""
        if company:
            title = rest[len(company):].strip()
        else:
            title = rest
        articles.append(
            {
                "source": "sme_press",
                "source_kind": "official",
                "url": SME_BASE + href,
                "title": title,
                "summary": "",
                "body": "",
                "published_at": to_iso_jst(date_str) if date_str else "",
                "artists": [],
                "tags": ["官方新闻稿", "人事・組織" if kind == "information" else "ニュース"],
                "company": company,
                "event_type": "business" if kind == "information" else None,
            }
        )
    if kind == "information":
        # 人事・組織のお知らせは PDF 直リンク + noticeList 構造。
        for m in re.finditer(
            r'<dt class="noticeList__date">(.*?)</dt>\s*<dd class="noticeList__content">(.*?)</dd>',
            html_text, re.S,
        ):
            date_txt = clean_text(strip_tags(m.group(1)))
            body = m.group(2)
            comp_m = re.search(r'<p class="noticeList__companyName">(.*?)</p>', body, re.S)
            link_m = re.search(r'<a[^>]+href="([^"]+\.pdf)"[^>]*>(.*?)</a>', body, re.S)
            if not link_m:
                continue
            href = link_m.group(1)
            if href in seen:
                continue
            seen.add(href)
            company = one_line(strip_tags(comp_m.group(1))) if comp_m else ""
            title = one_line(strip_tags(link_m.group(2)))
            if not title:
                continue
            if company:
                title = f"{title}（{company}）"
            url = href if href.startswith("http") else SME_BASE + href
            articles.append(
                {
                    "source": "sme_press",
                    "source_kind": "official",
                    "url": url,
                    "title": title,
                    "summary": "人事・組織に関するお知らせ（PDF）",
                    "body": "",
                    "published_at": to_iso_jst(date_txt),
                    "artists": [],
                    "tags": ["官方新闻稿", "人事・組織"],
                    "company": company,
                    "event_type": "business",
                }
            )
    return articles


def parse_sme_detail(html_text: str) -> dict[str, str]:
    result: dict[str, str] = {"title": "", "subtitle": "", "body": "", "date": "", "company": ""}
    h1 = re.search(r'<h1 class="m-newsHdg">(.*?)</h1>', html_text, re.S)
    if h1:
        h = h1.group(1)
        hm = re.search(r'class="newsHdg__hdg"[^>]*>(.*?)</span>', h, re.S)
        sm = re.search(r'class="newsHdg__text"[^>]*>(.*?)</span>', h, re.S)
        result["title"] = one_line(strip_tags(hm.group(1))) if hm else ""
        result["subtitle"] = one_line(strip_tags(sm.group(1))) if sm else ""
    main = re.search(r"<main[^>]*>(.*?)</main>", html_text, re.S)
    body_html = main.group(1) if main else html_text
    right = re.search(r'<p class="is-right">(.*?)</p>', body_html, re.S)
    if right:
        rt = one_line(strip_tags(right.group(1)))
        dm = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", rt)
        if dm:
            result["date"] = f"{int(dm.group(1)):04d}-{int(dm.group(2)):02d}-{int(dm.group(3)):02d}"
        cm = re.search(r"(株式会社[^\s]+|ソニー・ミュージック[^\s]+|株式会社アニプレックス)", rt)
        if cm:
            result["company"] = cm.group(1)
    # Remove social share blocks, breadcrumb and lead heading navigation.
    cleaned = re.sub(r'<div class="m-snsListLink">.*?</div>\s*</div>', " ", body_html, flags=re.S)
    cleaned = re.sub(r'<ul class="snsListLink__list">.*?</ul>', " ", cleaned, flags=re.S)
    cleaned = re.sub(r'<div class="l-breadCrumb">.*?</div>\s*</div>', " ", cleaned, flags=re.S)
    paragraphs: list[str] = []
    for pm in re.finditer(r"<(p|h2|h3)[^>]*>(.*?)</\1>", cleaned, re.S):
        txt = one_line(strip_tags(pm.group(2)))
        if not txt:
            continue
        if re.search(r"^(PDFダウンロード|Facebook|X|LINE|シェア|印刷|このページ|一覧へ|前の記事|次の記事)", txt):
            continue
        if txt in paragraphs:
            continue
        paragraphs.append(txt)
    result["body"] = "\n".join(paragraphs)[:6000]
    return result


def collect_sme_press(detail_limit: int = 8) -> list[dict[str, Any]]:
    articles: list[dict[str, Any]] = []
    seen: set[str] = set()
    for kind in ("news", "information"):
        url = f"{SME_BASE}/pressrelease/{kind}/" if kind != "information" else f"{SME_BASE}/pressrelease/information/"
        try:
            resp = fetch(url, timeout=30)
            save_raw("sme_press", resp.data)
            items = parse_sme_press_list(resp.text, kind)
        except Exception as exc:  # noqa: BLE001
            raise FetchError(str(exc)) from exc
        for it in items:
            if it["url"] not in seen:
                seen.add(it["url"])
                articles.append(it)
    articles.sort(key=lambda a: a.get("published_at", ""), reverse=True)
    # Enrich the most recent items with the full press release body.
    for it in articles[:detail_limit]:
        if it.get("url", "").lower().endswith(".pdf"):
            continue
        try:
            resp = fetch(it["url"], timeout=30)
            save_raw("sme_press_detail", resp.data)
            detail = parse_sme_detail(resp.text)
            if detail.get("title") and len(detail["title"]) > 2:
                it["title"] = it["title"] or detail["title"]
            if detail.get("subtitle"):
                it["summary"] = detail["subtitle"]
            if detail.get("body"):
                it["body"] = detail["body"]
            if detail.get("company"):
                it["company"] = detail["company"]
            if detail.get("date") and not it.get("published_at"):
                it["published_at"] = to_iso_jst(detail["date"])
        except Exception as exc:  # noqa: BLE001
            it["body"] = it.get("body") or ""
    return articles


# ---------------------------------------------------------------------------
# PR TIMES general RDF, filtered to Sony group releases
# ---------------------------------------------------------------------------

def parse_prtimes_rdf(rdf_text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in re.finditer(r"<item[^>]*>(.*?)</item>", rdf_text, re.S):
        block = m.group(1)
        tm = re.search(r"<title>(.*?)</title>", block, re.S)
        lm = re.search(r"<link>(.*?)</link>", block, re.S)
        dm = re.search(r"<description>(.*?)</description>", block, re.S)
        cm = re.search(r"<dc:corp>(.*?)</dc:corp>", block, re.S)
        datem = re.search(r"<dc:date>(.*?)</dc:date>", block, re.S)
        if not tm or not lm:
            continue
        title = clean_text(strip_tags(tm.group(1)))
        desc = clean_text(strip_tags(dm.group(1)))[:600] if dm else ""
        company = clean_text(strip_tags(cm.group(1))) if cm else ""
        link = clean_text(lm.group(1))
        out.append(
            {
                "source": "prtimes",
                "source_kind": "official",
                "url": link,
                "title": title,
                "summary": desc,
                "body": "",
                "published_at": clean_text(datem.group(1)) if datem else "",
                "artists": [],
                "tags": ["PR TIMES"],
                "company": company,
            }
        )
    return out


def collect_prtimes() -> list[dict[str, Any]]:
    resp = fetch("https://prtimes.jp/index.rdf", timeout=30)
    save_raw("prtimes", resp.data, suffix="xml")
    items = parse_prtimes_rdf(resp.text)
    sony_items = []
    for it in items:
        blob = f"{it['title']} {it['summary']} {it['company']}"
        if mentions_sony(blob, company=it["company"]):
            sony_items.append(it)
    return sony_items[:30]


# ---------------------------------------------------------------------------
# Cocotame — Sony Music's own editorial site ("official textbook")
# ---------------------------------------------------------------------------

COCOTAME_KEYWORDS = (
    "お仕事紹介", "ヒット", "音楽", "企画", "宣伝", "営業", "マーケティング", "A&R", "プロデューサー",
    "ブランド", "グッズ", "ライブ", "ファン", "デジタル", "クリエイティブ", "レーベル", "アーティスト",
)


def parse_cocotame_list(html_text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for m in re.finditer(r'<a[^>]+href="(https://cocotame\.jp/series/(\d+)/)"[^>]*>(.*?)</a>', html_text, re.S):
        url, sid, inner = m.group(1), m.group(2), m.group(3)
        if url in seen:
            continue
        text = one_line(strip_tags(inner))
        if len(text) < 8:
            continue
        seen.add(url)
        date_m = re.search(r"(20\d{2})\.(\d{1,2})\.(\d{1,2})", text)
        published = ""
        if date_m:
            published = to_iso_jst(f"{date_m.group(1)}-{int(date_m.group(2)):02d}-{int(date_m.group(3)):02d}")
            text = clean_text(text.replace(date_m.group(0), ""))
        title = re.sub(r"^(連載|特集|インタビュー|コラム)\s*", "", text).strip()
        # Drop leading series/category labels like "エンタメ業界のお仕事紹介".
        title = re.sub(r"^(エンタメ業界のお仕事紹介|エンタメビジネスのタネ|ヒットの活かし方)\s*", "", title).strip()
        title = re.sub(r"\s*記事を読む\s*$", "", title).strip()
        if not title:
            continue
        out.append(
            {
                "source": "cocotame",
                "source_kind": "official",
                "url": url,
                "title": title,
                "summary": "索尼音乐官方媒体 Cocotame 的系列文章，适合作为企划学习的官方教材。",
                "body": "",
                "published_at": published,
                "artists": [],
                "tags": ["官方教材", "Cocotame"],
                "company": "ソニー・ミュージックエンタテインメント",
                "event_type": "knowledge",
                "_id": sid,
            }
        )
    return out


def collect_cocotame(max_items: int = 40) -> list[dict[str, Any]]:
    resp = fetch("https://cocotame.jp/", timeout=30)
    save_raw("cocotame", resp.data)
    items = [a for a in parse_cocotame_list(resp.text) if any(k in a["title"] for k in COCOTAME_KEYWORDS)]
    items.sort(key=lambda a: a.get("published_at", ""), reverse=True)
    return items[:max_items]


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------

def _finalize_article(a: dict[str, Any], today: str) -> dict[str, Any]:
    artists = a.get("artists") or []
    blob = f"{a.get('title','')} {a.get('summary','')} {a.get('body','')[:2000]}"
    is_sony = a.get("is_sony")
    if is_sony is None:
        is_sony = a.get("source") in ("sme_press", "cocotame") or mentions_sony(
            blob, company=a.get("company", ""), artists=artists
        )
    a["is_sony"] = bool(is_sony)
    if not a.get("event_type"):
        if a.get("source") == "cocotame":
            a["event_type"] = "knowledge"
        else:
            a["event_type"] = classify_event(a.get("title", ""), a.get("summary", ""))
    a["score"] = score_article(
        a.get("source", ""), a.get("title", ""), a.get("summary", "") + " " + a.get("body", "")[:500],
        a.get("published_at", ""), bool(a["is_sony"]), a.get("event_type", "other"), today,
    )
    return a


def save_articles(conn: sqlite3.Connection, articles: list[dict[str, Any]]) -> int:
    today = settings.today().isoformat()
    saved = 0
    for a in articles:
        a = _finalize_article(a, today)
        if not a.get("url") or not a.get("title"):
            continue
        import json

        conn.execute(
            """
            INSERT INTO articles(source, source_kind, url, title, summary, body, published_at, artists_json, tags_json,
                company, is_sony, event_type, score, fetched_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(url) DO UPDATE SET
                title=excluded.title, summary=excluded.summary, body=CASE WHEN length(excluded.body) > length(articles.body) THEN excluded.body ELSE articles.body END,
                published_at=excluded.published_at, artists_json=excluded.artists_json, tags_json=excluded.tags_json,
                company=excluded.company, is_sony=excluded.is_sony, event_type=excluded.event_type,
                score=excluded.score, fetched_at=excluded.fetched_at, source_kind=excluded.source_kind
            """,
            (
                a["source"], a.get("source_kind", "media"), a["url"], a["title"], a.get("summary", ""),
                a.get("body", ""), a.get("published_at", ""), json.dumps(a.get("artists", []), ensure_ascii=False),
                json.dumps(a.get("tags", []), ensure_ascii=False), a.get("company", ""), 1 if a["is_sony"] else 0,
                a.get("event_type", "other"), a.get("score", 0), now_iso(),
            ),
        )
        saved += 1
    return saved


def collect_all_news(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    jobs = [
        ("billboard_news", collect_billboard_news),
        ("lisani", collect_lisani),
        ("sme_press", collect_sme_press),
        ("prtimes", collect_prtimes),
        ("cocotame", collect_cocotame),
    ]
    for name, fn in jobs:
        started = now_iso()
        try:
            articles = fn()
            n = save_articles(conn, articles)
            conn.commit()
            record_run(conn, name, started, "ok", n, f"{len(articles)} parsed")
            results.append({"source": name, "status": "ok", "items": n})
        except Exception as exc:  # noqa: BLE001
            conn.rollback()
            record_run(conn, name, started, "error", 0, str(exc))
            results.append({"source": name, "status": "error", "items": 0, "message": str(exc)})
        conn.commit()
    return results
