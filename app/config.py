"""Configuration and paths for the training pipeline.

Everything is configured through environment variables or a local ``.env``
file.  The project intentionally depends only on the Python standard library.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent


def load_dotenv(path: Path) -> None:
    """Load ``KEY=VALUE`` pairs from a .env file without overwriting real env."""
    if not path.exists():
        return
    try:
        content = path.read_text(encoding="utf-8-sig")
    except OSError:
        return
    for raw in content.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


def env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on", "y"}


def env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    try:
        return int(raw) if raw not in (None, "") else default
    except ValueError:
        return default


def env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    try:
        return float(raw) if raw not in (None, "") else default
    except ValueError:
        return default


def env_csv(name: str, default: str) -> tuple[str, ...]:
    raw = os.getenv(name)
    raw = default if raw is None else raw.strip()
    if raw.lower() in {"", "none", "off", "skip"}:
        return ()
    return tuple(part.strip() for part in raw.split(",") if part.strip())


@dataclass
class Settings:
    root: Path = field(default_factory=lambda: ROOT)
    tz_name: str = field(default_factory=lambda: os.getenv("APP_TZ", "Asia/Shanghai"))
    project_name: str = field(
        default_factory=lambda: os.getenv("PROJECT_NAME", "企划训练场 · A&R Field Notes")
    )
    start_date: str = field(default_factory=lambda: os.getenv("START_DATE", ""))

    # Network
    request_timeout: int = field(default_factory=lambda: env_int("REQUEST_TIMEOUT", 25))
    request_retries: int = field(default_factory=lambda: env_int("REQUEST_RETRIES", 2))
    request_delay: float = field(
        default_factory=lambda: float(os.getenv("REQUEST_DELAY", "0.3") or 0.3)
    )
    save_raw: bool = field(default_factory=lambda: env_bool("SAVE_RAW", True))
    oricon_pages: int = field(default_factory=lambda: env_int("ORICON_PAGES", 5))
    oricon_min_interval: float = field(default_factory=lambda: env_float("ORICON_MIN_INTERVAL", 1.0))
    oricon_workers: int = field(default_factory=lambda: max(1, env_int("ORICON_WORKERS", 2)))
    oricon_chart_pause: float = field(default_factory=lambda: env_float("ORICON_CHART_PAUSE", 1.5))
    oricon_retries: int = field(default_factory=lambda: max(1, env_int("ORICON_RETRIES", 4)))
    billboard_news_pages: int = field(default_factory=lambda: env_int("BILLBOARD_NEWS_PAGES", 2))
    lisani_pages: int = field(default_factory=lambda: env_int("LISANI_PAGES", 2))
    billboard_charts: tuple[str, ...] = ("hot100", "hot_albums")
    oricon_charts: tuple[str, ...] = field(
        default_factory=lambda: env_csv("ORICON_CHARTS", "js,ja,dis,st,cos,coa")
    )
    apify_token: str = field(default_factory=lambda: os.getenv("APIFY_TOKEN", ""))
    apify_oricon_actor: str = field(
        default_factory=lambda: os.getenv("APIFY_ORICON_ACTOR", "jpmarketdata/oricon-japan-chart-checker")
    )

    # AI (OpenAI-compatible endpoint; DeepSeek by default)
    ai_api_key: str = field(
        default_factory=lambda: os.getenv("LLM_API_KEY", "") or os.getenv("DEEPSEEK_API_KEY", "")
    )
    ai_base_url: str = field(
        default_factory=lambda: (os.getenv("LLM_BASE_URL", "") or os.getenv("DEEPSEEK_BASE_URL", "") or "https://api.deepseek.com").rstrip("/")
    )
    ai_model: str = field(
        default_factory=lambda: os.getenv("LLM_MODEL", "") or os.getenv("DEEPSEEK_MODEL", "") or "deepseek-chat"
    )
    ai_timeout: int = field(default_factory=lambda: env_int("LLM_TIMEOUT", 90))
    ai_enabled: bool = field(default_factory=lambda: env_bool("AI_ENABLED", True))
    # On-demand public web lookup for the mentor. Only the model-authored public
    # query leaves the server; search results are treated as untrusted reference.
    web_search_enabled: bool = field(default_factory=lambda: env_bool("WEB_SEARCH_ENABLED", True))
    web_search_timeout: int = field(default_factory=lambda: max(3, min(20, env_int("WEB_SEARCH_TIMEOUT", 8))))
    web_search_max_pages: int = field(default_factory=lambda: max(0, min(4, env_int("WEB_SEARCH_MAX_PAGES", 2))))

    # Telegram
    telegram_bot_token: str = field(default_factory=lambda: os.getenv("TELEGRAM_BOT_TOKEN", ""))
    telegram_chat_id: str = field(default_factory=lambda: os.getenv("TELEGRAM_CHAT_ID", ""))

    # Email (optional)
    smtp_host: str = field(default_factory=lambda: os.getenv("SMTP_HOST", ""))
    smtp_port: int = field(default_factory=lambda: env_int("SMTP_PORT", 465))
    smtp_user: str = field(default_factory=lambda: os.getenv("SMTP_USER", ""))
    smtp_password: str = field(default_factory=lambda: os.getenv("SMTP_PASSWORD", ""))
    smtp_from: str = field(default_factory=lambda: os.getenv("SMTP_FROM", ""))
    digest_to_email: str = field(default_factory=lambda: os.getenv("DIGEST_TO_EMAIL", ""))
    smtp_use_ssl: bool = field(default_factory=lambda: env_bool("SMTP_USE_SSL", True))

    # Web
    site_port: int = field(default_factory=lambda: env_int("SITE_PORT", 8765))
    public_site: bool = field(default_factory=lambda: env_bool("PUBLIC_SITE", False))

    def __post_init__(self) -> None:
        self.root = Path(self.root)
        self.data_dir = self.root / "data"
        self.raw_dir = self.data_dir / "raw"
        self.outbox_dir = self.data_dir / "outbox"
        self.db_path = Path(os.getenv("DB_PATH", str(self.data_dir / "sony_training.db")))
        self.content_dir = self.root / "content"
        self.web_dir = self.root / "web"
        self.template_dir = self.root / "templates"
        self.site_dir = self.root / "site"

    @property
    def tz(self):
        try:
            return ZoneInfo(self.tz_name)
        except Exception:
            # Windows may ship without the IANA database; fall back to a fixed offset.
            offsets = {
                "Asia/Shanghai": 8, "Asia/Tokyo": 9, "Asia/Hong_Kong": 8, "Asia/Taipei": 8,
                "Asia/Singapore": 8, "UTC": 0, "Etc/UTC": 0,
            }
            hours = offsets.get(self.tz_name, 8)
            return timezone(timedelta(hours=hours), self.tz_name)

    def now(self) -> datetime:
        return datetime.now(self.tz)

    def today(self) -> date:
        return self.now().date()

    def now_iso(self) -> str:
        return self.now().strftime("%Y-%m-%dT%H:%M:%S%z")

    def ensure_dirs(self) -> None:
        for path in (self.data_dir, self.raw_dir, self.outbox_dir, self.site_dir):
            path.mkdir(parents=True, exist_ok=True)

    def readiness(self) -> dict:
        """Non-secret configuration summary for the site / doctor."""
        return {
            "ai": bool(self.ai_enabled and self.ai_api_key),
            "ai_model": self.ai_model,
            "ai_base_url": self.ai_base_url,
            "telegram": bool(self.telegram_bot_token and self.telegram_chat_id),
            "email": bool(self.smtp_host and self.smtp_user and self.digest_to_email),
            "apify": bool(self.apify_token),
            "tz": self.tz_name,
            "oricon_pages": self.oricon_pages,
            "billboard_news_pages": self.billboard_news_pages,
            "lisani_pages": self.lisani_pages,
            "public_site": self.public_site,
        }


# Load the local .env before the singleton is created so every module that
# imports ``settings`` (CLI, scheduler, server, push, …) sees the same values.
load_dotenv(ROOT / ".env")
settings = Settings()


def get_settings() -> Settings:
    """Return a possibly refreshed settings object (after .env edits)."""
    load_dotenv(ROOT / ".env")
    fresh = Settings(root=ROOT)
    # Update the shared instance in place so modules holding a reference to
    # ``settings`` keep seeing the refreshed values.
    settings.__dict__.update(fresh.__dict__)
    return settings
