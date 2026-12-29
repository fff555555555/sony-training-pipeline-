"""Small resilient HTTP helper built on urllib (standard library only)."""

from __future__ import annotations

import gzip
import hashlib
import http.cookiejar
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import settings

DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_COOKIE_JAR = http.cookiejar.CookieJar()
_OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(_COOKIE_JAR))


class FetchError(RuntimeError):
    """Raised when a remote resource could not be fetched."""


@dataclass
class Response:
    url: str
    status: int
    data: bytes
    text: str
    encoding: str
    content_type: str
    headers: dict[str, str] = field(default_factory=dict)


def _detect_encoding(data: bytes, content_type: str) -> str:
    m = re.search(r"charset\s*=\s*[\"']?([\w\-]+)", content_type or "", re.I)
    if m:
        enc = m.group(1).lower()
        if enc in ("shift_jis", "shift-jis", "sjis", "x-sjis", "ms932", "windows-31j"):
            return "cp932"
        if enc in ("euc-jp", "euc_jp"):
            return "euc_jp"
        return enc
    head = data[:4096]
    m = re.search(rb"<meta[^>]+charset\s*=\s*[\"']?\s*([\w\-]+)", head, re.I)
    if m:
        enc = m.group(1).decode("ascii", "ignore").lower()
        if enc in ("shift_jis", "shift-jis", "sjis", "x-sjis", "ms932", "windows-31j"):
            return "cp932"
        return enc
    try:
        data.decode("utf-8")
        return "utf-8"
    except UnicodeDecodeError:
        return "cp932"


def decode_bytes(data: bytes, content_type: str = "") -> tuple[str, str]:
    enc = _detect_encoding(data, content_type)
    try:
        return data.decode(enc, "replace"), enc
    except LookupError:
        return data.decode("utf-8", "replace"), "utf-8"


def fetch(
    url: str,
    *,
    timeout: int | None = None,
    retries: int | None = None,
    headers: dict[str, str] | None = None,
    method: str = "GET",
    json_body: Any = None,
    form_body: dict[str, str] | None = None,
    accept_language: str = "ja,zh-CN;q=0.8,en;q=0.6",
) -> Response:
    """Fetch a URL with a browser UA, retries and friendly error messages."""
    timeout = timeout or settings.request_timeout
    retries = settings.request_retries if retries is None else retries
    hdrs = {
        "User-Agent": DEFAULT_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": accept_language,
        "Accept-Encoding": "gzip, deflate",
    }
    if headers:
        hdrs.update(headers)
    body: bytes | None = None
    if json_body is not None:
        body = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    elif form_body is not None:
        body = urllib.parse.urlencode(form_body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/x-www-form-urlencoded")

    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=body, headers=hdrs, method=method)
            with _OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read()
                encoding_hdr = resp.headers.get("Content-Encoding", "")
                if "gzip" in encoding_hdr:
                    raw = gzip.decompress(raw)
                elif "deflate" in encoding_hdr:
                    try:
                        raw = zlib.decompress(raw)
                    except zlib.error:
                        raw = zlib.decompress(raw, -zlib.MAX_WBITS)
                content_type = resp.headers.get("Content-Type", "")
                text, enc = decode_bytes(raw, content_type)
                return Response(
                    url=resp.geturl(),
                    status=getattr(resp, "status", 200),
                    data=raw,
                    text=text,
                    encoding=enc,
                    content_type=content_type,
                    headers={k: v for k, v in resp.headers.items()},
                )
        except urllib.error.HTTPError as exc:  # type: ignore[attr-defined]
            last_error = exc
            status = getattr(exc, "code", 0)
            if status == 429 or status == 503:
                if attempt >= retries:
                    break
                retry_after = 0
                try:
                    retry_after = int(exc.headers.get("Retry-After", "0") or 0)
                except (TypeError, ValueError):
                    retry_after = 0
                time.sleep(min(20, max(retry_after, 3 * (attempt + 1))))
                continue
            if status in (400, 401, 403, 404) or attempt >= retries:
                break
            time.sleep(0.8 * (attempt + 1))
        except Exception as exc:  # noqa: BLE001 - network errors are varied
            last_error = exc
            if attempt >= retries:
                break
            time.sleep(0.8 * (attempt + 1))
    raise FetchError(f"{url} 抓取失败：{last_error}") from last_error


def fetch_json(url: str, **kwargs: Any) -> Any:
    resp = fetch(url, **kwargs)
    return json.loads(resp.text)


def save_raw(source: str, data: bytes, *, suffix: str = "html") -> Path | None:
    """Persist a raw response so parsers can be fixed and re-run later."""
    if not settings.save_raw:
        return None
    folder = settings.raw_dir / source
    folder.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1(data).hexdigest()[:12]
    stamp = datetime.now().strftime("%Y%m%d")
    path = folder / f"{stamp}_{digest}.{suffix}"
    if not path.exists():
        path.write_bytes(data)
    return path
