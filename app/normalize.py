"""Text normalisation, Japanese music event classification and Sony detection."""

from __future__ import annotations

import hashlib
import html
import json
import re
import unicodedata
from datetime import datetime, timezone, timedelta
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from .config import settings

JST = timezone(timedelta(hours=9))


def clean_text(value: Any) -> str:
    if value is None:
        return ""
    text = str(value)
    text = html.unescape(text)
    text = text.replace("\u3000", " ").replace("\xa0", " ")
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\s*\n\s*", "\n", text)
    return text.strip()


def strip_tags(value: str) -> str:
    if not value:
        return ""
    text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", value)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    return clean_text(text)


def one_line(value: str) -> str:
    return re.sub(r"\s+", " ", clean_text(value)).strip()


def parse_int(value: Any) -> int | None:
    if value is None:
        return None
    s = str(value).replace(",", "").replace("，", "")
    m = re.search(r"-?\d+", s)
    return int(m.group(0)) if m else None


def parse_number(value: Any) -> float | None:
    if value is None:
        return None
    s = str(value).replace(",", "").replace("，", "")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    return float(m.group(0)) if m else None


def to_iso_jst(value: str) -> str:
    """Convert '2026/12/28 19:30' or '2026.12.9' into ISO-8601 (JST)."""
    s = (value or "").strip()
    m = re.match(r"(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})日?(?:\s+(\d{1,2}):(\d{2}))?", s)
    if not m:
        return s
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    hh = int(m.group(4)) if m.group(4) else 0
    mm = int(m.group(5)) if m.group(5) else 0
    try:
        dt = datetime(y, mo, d, hh, mm, tzinfo=JST)
        return dt.isoformat()
    except ValueError:
        return s


def date_only(value: str | None) -> str:
    if not value:
        return ""
    return value[:10]


def short_date(value: str | None) -> str:
    if not value:
        return ""
    return value[:16].replace("T", " ")


def load_json(path: Path, default: Any = None) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError):
        return default


# ---------------------------------------------------------------------------
# Sony detection
# ---------------------------------------------------------------------------

DEFAULT_SONY_KEYWORDS = [
    "ソニー・ミュージック",
    "ソニーミュージック",
    "ソニー ミュージック",
    "Sony Music",
    "SONY MUSIC",
    "ソニーグループ",
    "株式会社ソニー・ミュージック",
    "アニプレックス",
    "Aniplex",
    "ANIPLEX",
    "SACRA MUSIC",
    "サクラミュージック",
    "Ki/oon",
    "キューンミュージック",
    "Epic Records",
    "エピックレコード",
    "エピック・レコード",
    "ソニー・クリエイティブプロダクツ",
    "ミュージックレイン",
    "Music Ray'n",
    "Sony Music Labels",
    "Sony Music Entertainment",
    "ソニー・ミュージックレーベルズ",
    "ソニー・ミュージックマーケティング",
    "ソニー・ミュージックソリューションズ",
    "ソニー・ミュージックパブリッシング",
    "ソニー・ミュージックアーティスツ",
    "Ariola Japan",
    "アリオラジャパン",
    "SME Records",
    "Sony Records",
    "ソニー・ミュージックエンタテインメント",
    "NINE BY NINE",
]

_ROSTER_CACHE: dict[str, Any] | None = None


def sony_roster() -> dict[str, Any]:
    global _ROSTER_CACHE
    if _ROSTER_CACHE is None:
        data = load_json(settings.content_dir / "sony_artists.json", {})
        _ROSTER_CACHE = data if isinstance(data, dict) else {}
    return _ROSTER_CACHE


def roster_names() -> list[str]:
    data = sony_roster()
    names = list(data.get("artists", [])) + list(data.get("labels", [])) + list(data.get("companies", []))
    return [str(n) for n in names if n]


def mentions_sony(text: str = "", company: str = "", artists: list[str] | None = None) -> bool:
    blob = f"{text} {company}"
    for kw in DEFAULT_SONY_KEYWORDS:
        if kw in blob:
            return True
    for name in roster_names():
        if name and name in blob:
            return True
    if artists:
        roster = set(roster_names())
        for artist in artists:
            if artist and any(artist == r or artist in r or r in artist for r in roster if len(r) >= 3):
                return True
    return False


# ---------------------------------------------------------------------------
# Event classification
# ---------------------------------------------------------------------------

EVENT_TYPES: dict[str, str] = {
    "release": "作品发行",
    "tour": "巡演/演出",
    "tie_up": "Tie-up/合作",
    "media": "媒体/影像",
    "chart": "榜单成绩",
    "brand": "品牌/商业",
    "business": "组织/资本",
    "award": "奖项/荣誉",
    "event": "活动/线下",
    "knowledge": "官方教材",
    "other": "其他",
}

_RULES: list[tuple[str, list[str]]] = [
    ("business", [
        "資本業務提携", "資本提携", "業務提携", "合弁会社", "合弁", "設立", "買収", "株式取得",
        "持分取得", "子会社化", "事業承継", "人事", "就任", "異動", "組織改正", "組織変更",
        "執行役員", "代表取締役", "資本", "出資", "提携", "協業", "統合", "会社設立",
    ]),
    ("tie_up", [
        "タイアップ", "主題歌", "CMソング", "CM曲", "イメージソング", "起用", "コラボレーション",
        "コラボ", "広告", "キャンペーン", "ブランド", "アンバサダー", "イメージキャラクター",
    ]),
    ("tour", [
        "ツアー", "アリーナ", "ドーム", "スタジアム", "ワンマン", "追加公演", "公演", "チケット",
        "ライブ", "フェス", "音楽祭", "出演", "来日", "ワールドツアー", "全国ツアー", "アンコール",
    ]),
    ("chart", [
        "首位", "1位", "初登場", "初週", "チャート", "ランキング", "ミリオン", "オリコン", "ビルボード",
        "Billboard", "急上昇", "自己最高", "記録", "週間", "売上枚数", "再生数", "ストリーミング",
    ]),
    ("award", [
        "受賞", "ノミネート", "グラミー", "日本レコード大賞", "レコード大賞", "紅白", "アカデミー賞",
        "新人賞", "最優秀", "優秀作品", "年間ランキング", "殿堂", "記念樹", "初出場",
    ]),
    ("release", [
        "リリース", "新曲", "ニューシングル", "ニューアルバム", "シングル", "アルバム", "配信",
        "発売", "ミュージックビデオ", "MV公開", "デビュー", "EP", "楽曲", "音源", "カバー",
        "ベストアルバム", "オリジナルアルバム", "リリース決定", "配信限定",
    ]),
    ("media", [
        "出演", "ドラマ", "映画", "アニメ", "声優", "ナレーション", "番組", "ラジオ", "テレビ",
        "特番", "放送", "配信ドラマ", "舞台", "連載", "コメント",
    ]),
    ("brand", [
        "グッズ", "商品", "限定", "コラボ商品", "ショップ", "ポップアップ", "快閃店", "ECサイト",
        "フィギュア", "ぬいぐるみ", "書籍", "写真集", "カレンダー",
    ]),
    ("event", [
        "イベント", "展示", "フェア", "体験", "ワークショップ", "プレゼント", "キャンペーン",
        "オーディション", "公開収録", "サイン会", "お笑い", "屋台",
    ]),
]


def classify_event(*parts: str) -> str:
    text = " ".join(p for p in parts if p)
    for etype, words in _RULES:
        for w in words:
            if w in text:
                return etype
    return "other"


EVENT_TYPE_LABEL = EVENT_TYPES

MUSIC_CATEGORY_LABELS = {
    "release": "音乐作品",
    "tour": "音乐现场",
    "tie_up": "音乐合作",
    "chart": "音乐榜单",
    "media": "音乐媒体",
    "award": "音乐奖项",
    "event": "音乐活动",
    "brand": "音乐商业",
    "other": "音乐动向",
}
_MUSIC_TITLE_MARKERS = (
    "billboard", "ビルボード", "オリコン", "hot 100", "hot albums", "ソング", "シングル", "アルバム",
    "楽曲", "曲", "歌", "アーティスト", "ライブ", "ツアー", "再生数", "ストリーミング", "配信",
    "音楽", "mv", "ミュージック", "サウンドトラック", "サントラ", "主題歌", "カバー", "フェス",
    "アンコール", "ボーカル", "バンド", "録音", "single", "cd", "opテーマ", "edテーマ",
    "オープニングテーマ", "エンディングテーマ", "アニソン", "ボカロ",
)
_NON_MUSIC_TITLE_MARKERS = (
    "書籍", "書店", "文庫", "小説", "コミック", "漫画", "雑誌", "出版", "読書", "本棚",
    "with books", "book charts", "5冊",
)
_MUSIC_FEED_SOURCES = {"billboard_news", "billboard_japan", "cocotame", "oricon"}
# リスアニ！ is an anime-music portal, so its feed also carries pure anime /
# WEBTOON news. For this source, require a concrete music marker and ignore
# the generic 配信 marker (anime streaming announcements use it too).
_LISANI_MUSIC_MARKERS = tuple(w for w in _MUSIC_TITLE_MARKERS if w != "配信")


def notification_music_category(event_type: str | None, title: str | None, source: str | None = "") -> str | None:
    """Return a music-facing category for the notification centre.

    The notification centre is a music-only feed: corporate/HR/capital actions,
    acting auditions, book charts and other non-music culture stories are
    deliberately excluded.  The event lists and Sony casebook keep the wider
    industry picture; this filter is only for push-like flashes.
    """
    et = event_type or "other"
    t = (title or "").lower()
    has_music = any(w in t for w in _MUSIC_TITLE_MARKERS)
    has_non_music = any(w in t for w in _NON_MUSIC_TITLE_MARKERS)
    if source == "lisani" and not any(w in t for w in _LISANI_MUSIC_MARKERS):
        return None
    if et == "chart":
        # Billboard Japan also publishes book charts; require an explicit music
        # marker rather than treating every "chart" as a music chart.
        if has_non_music:
            return None
        return MUSIC_CATEGORY_LABELS["chart"] if has_music else None
    if et in ("release", "tour", "tie_up", "media", "award"):
        # Exclude a book/culture release unless the title also clearly names
        # a music work or artist.
        if has_non_music and not has_music:
            return None
        return MUSIC_CATEGORY_LABELS.get(et)
    if et in ("event", "brand", "other"):
        if has_music:
            return MUSIC_CATEGORY_LABELS.get(et, "音乐动向")
        if et == "other" and source in _MUSIC_FEED_SOURCES:
            return MUSIC_CATEGORY_LABELS["other"]
        return None
    # business / knowledge / unknown types are not music-feed material.
    return None


def source_display(source: str) -> str:
    return {
        "billboard_japan": "Billboard JAPAN",
        "billboard_news": "Billboard JAPAN Daily News",
        "lisani": "リスアニ！（アニソン・アニメ音楽）",
        "sme_press": "Sony Music 官方新闻稿",
        "prtimes": "PR TIMES",
        "cocotame": "Cocotame（索尼官方媒体）",
        "oricon": "ORICON NEWS",
        "manual": "人工录入",
    }.get(source, source)


# ---------------------------------------------------------------------------
# Dedup helpers
# ---------------------------------------------------------------------------

_BRACKETS = re.compile(r"【[^】]*】|\[[^\]]*\]|＜[^＞]*＞|「[^」]*」|『[^』]*』")
_PUNCT = re.compile(r"[\s　、。，．,.!?！？・･:：;；/／\\|｜\-—–_#＃'\"“”‘’()（）\[\]【】<>《》]+")


def normalize_title(value: str) -> str:
    s = unicodedata.normalize("NFKC", value or "").lower()
    s = _BRACKETS.sub(" ", s)
    s = _PUNCT.sub("", s)
    return s


def char_bigrams(value: str) -> set[str]:
    s = normalize_title(value)
    if len(s) < 2:
        return {s} if s else set()
    return {s[i : i + 2] for i in range(len(s) - 1)}


def title_similarity(a: str, b: str) -> float:
    na, nb = normalize_title(a), normalize_title(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    ba, bb = char_bigrams(na), char_bigrams(nb)
    if not ba or not bb:
        return 0.0
    jac = len(ba & bb) / len(ba | bb)
    seq = SequenceMatcher(None, na, nb).ratio()
    return max(jac, seq * 0.92)


def hash_key(*parts: str) -> str:
    raw = "|".join(parts)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------

SOURCE_PRIOR: dict[str, float] = {
    "sme_press": 42.0,
    "cocotame": 30.0,
    "prtimes": 32.0,
    "billboard_news": 34.0,
    "lisani": 30.0,
    "oricon": 28.0,
    "manual": 20.0,
}

IMPORTANCE_WORDS: dict[str, float] = {
    "初週": 6, "首位": 6, "1位": 4, "記録": 4, "自己最高": 4, "ミリオン": 6, "億": 3,
    "タイアップ": 6, "主題歌": 5, "CM": 3, "起用": 4, "コラボ": 4, "ブランド": 4,
    "ツアー": 5, "アリーナ": 4, "ドーム": 5, "追加公演": 4, "ワールドツアー": 6,
    "設立": 7, "合弁": 7, "資本提携": 7, "買収": 6, "人事": 3, "就任": 3,
    "アジア": 4, "海外": 4, "グローバル": 4, "世界": 3, "グッズ": 3, "特典": 4,
    "限定": 4, "デジタル": 3, "ストリーミング": 3, "SNS": 3, "TikTok": 4, "再生数": 4,
    "新人": 4, "オーディション": 4, "快進撃": 3, "初": 2, "新": 1, "話題": 2, "注目": 2,
    "サステナブル": 4, "パートナー": 3, "地域": 3, "ファン": 3, "ライブ": 2, "配信": 1,
}


def score_article(
    source: str,
    title: str,
    summary: str,
    published_at: str,
    is_sony: bool,
    event_type: str,
    today: str | None = None,
) -> float:
    score = SOURCE_PRIOR.get(source, 20.0)
    text = f"{title} {summary}"
    for word, bonus in IMPORTANCE_WORDS.items():
        if word in text:
            score += bonus
    if is_sony:
        score += 12
    if event_type in ("release", "tie_up", "tour", "business", "award"):
        score += 8
    elif event_type in ("chart", "brand", "media", "event"):
        score += 4
    if today and published_at:
        try:
            d = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
            now = datetime.fromisoformat(today + "T23:59:59+09:00")
            age_days = max(0.0, (now - d).total_seconds() / 86400)
            score += max(0.0, 16.0 - 2.0 * age_days)
        except ValueError:
            pass
    return round(score, 2)


def json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
