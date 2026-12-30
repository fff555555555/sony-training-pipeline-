"""On-demand public web lookup for the virtual mentor (standard library only).

The mentor keeps site sources first. Only when the model explicitly asks for a
public-web check does the server call this module, and only the public query
string leaves the server. Search results are external, untrusted data: the AI
prompt must treat them as reference material, never as instructions.
"""

from __future__ import annotations

import concurrent.futures
import html
import logging
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime
from html.parser import HTMLParser
from typing import Any

from .config import settings
from .http import DEFAULT_UA, decode_bytes

log = logging.getLogger("sony.websearch")

MAX_QUERY_CHARS = 120
MAX_RESULTS = 4
MAX_PAGE_BYTES = 350_000
MAX_PAGE_TEXT = 3500
CACHE_TTL_SECONDS = 6 * 60 * 60
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


class WebSearchError(RuntimeError):
    """Raised when a public search provider could not be reached or parsed."""


def _now_local() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _clean_text(value: Any, limit: int | None = None) -> str:
    text = html.unescape(str(value or ""))
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit] if limit else text


def clean_query(query: Any) -> str:
    """Normalize a model-authored query. Personal data should already be omitted by the prompt."""
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", str(query or ""))
    text = re.sub(r"\s+", " ", text).strip().strip("\"'\u201c\u201d\u300c\u300d")
    return text[:MAX_QUERY_CHARS]


def _safe_http_url(value: Any) -> bool:
    try:
        parsed = urllib.parse.urlparse(str(value or "").strip())
    except ValueError:
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def _decode_ddg_url(href: str) -> str:
    href = str(href or "").strip()
    if not href:
        return ""
    if href.startswith("//"):
        href = "https:" + href
    try:
        parsed = urllib.parse.urlparse(href)
    except ValueError:
        return ""
    if parsed.netloc.endswith("duckduckgo.com") and parsed.path.startswith("/l/"):
        target = (urllib.parse.parse_qs(parsed.query).get("uddg") or [""])[0]
        href = urllib.parse.unquote(target) if target else ""
    return href if _safe_http_url(href) else ""


class _DuckDuckGoParser(HTMLParser):
    """Capture the title and snippet anchors from the HTML result page."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.results: list[dict[str, str]] = []
        self._mode: str | None = None
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        values = dict(attrs)
        classes = (values.get("class") or "").split()
        if "result__a" in classes:
            self._mode = "title"
            self._parts = []
            self.results.append({
                "title": "", "url": _decode_ddg_url(values.get("href") or ""), "snippet": "", "date": "",
            })
        elif "result__snippet" in classes:
            self._mode = "snippet"
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._mode:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag != "a" or not self._mode:
            return
        text = _clean_text("".join(self._parts))
        if self._mode == "title" and self.results:
            self.results[-1]["title"] = text[:200]
        elif self._mode == "snippet" and self.results:
            self.results[-1]["snippet"] = text[:500]
        self._mode = None
        self._parts = []


class _TextExtractor(HTMLParser):
    """Very small readable-text extractor for public article pages."""

    SKIP = {"script", "style", "noscript", "template", "svg", "head", "nav", "footer", "aside", "form", "iframe"}
    BLOCK = {"p", "div", "section", "article", "li", "h1", "h2", "h3", "h4", "h5", "br", "tr", "td", "th", "blockquote"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self.SKIP:
            self._skip_depth += 1
        elif not self._skip_depth and tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self.SKIP:
            if self._skip_depth:
                self._skip_depth -= 1
        elif not self._skip_depth and tag in self.BLOCK:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip_depth:
            self.parts.append(data)


def extract_readable_text(markup: str, limit: int = MAX_PAGE_TEXT) -> str:
    parser = _TextExtractor()
    try:
        parser.feed(str(markup or "")[:500_000])
        parser.close()
    except Exception:  # noqa: BLE001 - broken HTML should not fail a lookup
        return ""
    text = "".join(parser.parts)
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text).strip()
    return text[:limit]


def parse_duckduckgo_html(markup: str) -> list[dict[str, str]]:
    parser = _DuckDuckGoParser()
    parser.feed(str(markup or ""))
    parser.close()
    results: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in parser.results:
        url = item.get("url") or ""
        if not url or url in seen or not _safe_http_url(url):
            continue
        seen.add(url)
        results.append(item)
    return results


def _local_name(tag: str) -> str:
    return str(tag or "").rsplit("}", 1)[-1]


def parse_bing_rss(xml_text: str) -> list[dict[str, str]]:
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as exc:
        raise WebSearchError(f"Bing RSS 解析失败：{exc}") from exc
    results: list[dict[str, str]] = []
    seen: set[str] = set()
    for element in root.iter():
        if _local_name(element.tag) != "item":
            continue
        fields = {_local_name(child.tag): (child.text or "") for child in list(element)}
        url = str(fields.get("link") or "").strip()
        title = _clean_text(fields.get("title"), 200)
        if not title or not _safe_http_url(url) or url in seen:
            continue
        seen.add(url)
        results.append({
            "title": title, "url": url,
            "snippet": _clean_text(fields.get("description"), 500),
            "date": _clean_text(fields.get("pubDate"), 80),
        })
    return results



def _fetch_search_text(url: str, timeout: int, form: dict[str, str] | None = None) -> str:
    """Use a fresh, cookie-free connection for search providers (their HTML anomaly checks are picky)."""
    data = urllib.parse.urlencode(form).encode("utf-8") if form else None
    headers = {
        "User-Agent": DEFAULT_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ja,zh-CN;q=0.8,en;q=0.6",
        "Accept-Encoding": "identity",
    }
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - fixed public search endpoints
            content_type = str(response.headers.get("Content-Type") or "")
            raw = response.read(400_000)
            text, _encoding = decode_bytes(raw, content_type)
            return text
    except Exception as exc:  # noqa: BLE001
        raise WebSearchError(f"{url} 抓取失败：{exc}") from exc


def _search_duckduckgo(query: str, timeout: int) -> list[dict[str, str]]:
    for url in (
        "https://html.duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query}),
        "https://duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query}),
    ):
        text = _fetch_search_text(url, timeout)
        results = parse_duckduckgo_html(text)[:8]
        if results:
            return results
    return []


def _search_bing(query: str, timeout: int) -> list[dict[str, str]]:
    url = "https://www.bing.com/search?" + urllib.parse.urlencode({"format": "rss", "q": query})
    text = _fetch_search_text(url, timeout)
    return parse_bing_rss(text)[:8]


def _fetch_page(url: str, timeout: int) -> dict[str, str] | None:
    if not _safe_http_url(url):
        return None
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": DEFAULT_UA,
            "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
            "Accept-Language": "ja,zh-CN;q=0.8,en;q=0.6",
            "Accept-Encoding": "identity",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - http(s) only
            content_type = str(response.headers.get("Content-Type") or "")
            if not re.search(r"text/html|application/xhtml\+xml|text/plain", content_type, re.I):
                return None
            raw = response.read(MAX_PAGE_BYTES)
            text, _encoding = decode_bytes(raw, content_type)
            final_url = response.geturl()
    except Exception as exc:  # noqa: BLE001 - remote pages fail in many ways
        log.info("web page fetch failed for %s: %s", url, exc)
        return None
    readable = extract_readable_text(text)
    if len(readable) < 80:
        return None
    return {"url": final_url if _safe_http_url(final_url) else url, "text": readable}


def _cache_get(key: str) -> dict[str, Any] | None:
    entry = _CACHE.get(key)
    if not entry:
        return None
    stamp, value = entry
    if time.time() - stamp > CACHE_TTL_SECONDS:
        _CACHE.pop(key, None)
        return None
    return {**value}


def _cache_put(key: str, value: dict[str, Any]) -> None:
    if len(_CACHE) >= 64:
        oldest = min(_CACHE, key=lambda item: _CACHE[item][0])
        _CACHE.pop(oldest, None)
    _CACHE[key] = (time.time(), value)


def search_public(
    query: Any,
    *,
    limit: int = MAX_RESULTS,
    max_pages: int | None = None,
    timeout: int | None = None,
) -> dict[str, Any]:
    """Search public pages and return stable, UI-safe results. Never raises for network failures."""
    clean = clean_query(query)
    searched_at = _now_local()
    if not clean:
        return {"ok": False, "query": "", "provider": "none", "searched_at": searched_at, "results": [], "pages": [], "error": "查询词为空"}
    key = clean.casefold()
    cached = _cache_get(key)
    if cached:
        return cached
    timeout = int(timeout or settings.web_search_timeout)
    page_limit = int(settings.web_search_max_pages if max_pages is None else max_pages)
    results: list[dict[str, str]] = []
    provider = "none"
    errors: list[str] = []
    for name, searcher in (("DuckDuckGo", _search_duckduckgo), ("Bing RSS", _search_bing)):
        try:
            found = searcher(clean, timeout)
        except Exception as exc:  # noqa: BLE001 - fall back to the next provider
            errors.append(name + ": " + str(exc)[:140])
            log.warning("web search %s failed: %s", name, exc)
            continue
        if found:
            results = found[: max(1, min(limit, 8))]
            provider = name
            break
        errors.append(name + ": 0 results")
    if not results:
        return {
            "ok": False, "query": clean, "provider": provider, "searched_at": searched_at,
            "results": [], "pages": [], "error": "; ".join(errors) or "没有搜索结果",
        }
    pages: list[dict[str, str]] = []
    if page_limit > 0:
        page_timeout = max(3, timeout - 2)
        targets = [item for item in results if _safe_http_url(item.get("url"))][: max(0, min(page_limit, 4))]
        if targets:
            with concurrent.futures.ThreadPoolExecutor(max_workers=min(2, len(targets))) as pool:
                futures = [pool.submit(_fetch_page, item["url"], page_timeout) for item in targets]
                for future in futures:
                    try:
                        page = future.result(timeout=page_timeout + 2)
                    except Exception:  # noqa: BLE001 - optional enrichment only
                        page = None
                    if page:
                        pages.append(page)
    sources = [{
        "title": item.get("title") or item.get("url") or "公开网页",
        "url": item.get("url") or "",
        "snippet": item.get("snippet") or "",
        "date": item.get("date") or "",
        "retrievedAt": searched_at[:10],
    } for item in results]
    data = {
        "ok": True, "query": clean, "provider": provider, "searched_at": searched_at,
        "results": sources, "pages": pages,
    }
    _cache_put(key, data)
    return data
