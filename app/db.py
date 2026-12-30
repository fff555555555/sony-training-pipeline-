"""SQLite storage layer.

Three design rules from the original conversation are honoured here:
1. Charts and promo events live in separate tables.
2. Raw responses are kept on disk so parsing can be replayed.
3. Summaries are versioned by model / prompt version in ``ai_summaries``.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterable, Iterator

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS source_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    status TEXT,
    items INTEGER DEFAULT 0,
    message TEXT
);

CREATE TABLE IF NOT EXISTS chart_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT,
    week_date TEXT NOT NULL,
    period_text TEXT,
    published_at TEXT,
    entry_count INTEGER,
    url TEXT,
    fetched_at TEXT,
    UNIQUE(source, code, week_date)
);

CREATE TABLE IF NOT EXISTS chart_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL REFERENCES chart_snapshots(id) ON DELETE CASCADE,
    source TEXT,
    code TEXT,
    week_date TEXT,
    rank INTEGER,
    title TEXT,
    artist TEXT,
    last_rank INTEGER,
    peak_rank INTEGER,
    weeks_on_chart INTEGER,
    points REAL,
    points_text TEXT,
    points_unit TEXT,
    release_date TEXT,
    label TEXT,
    status TEXT,
    is_sony INTEGER DEFAULT 0,
    raw_json TEXT,
    UNIQUE(snapshot_id, rank)
);
CREATE INDEX IF NOT EXISTS idx_entries_lookup ON chart_entries(source, code, week_date);

CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_kind TEXT,
    url TEXT UNIQUE,
    title TEXT,
    summary TEXT,
    body TEXT,
    published_at TEXT,
    artists_json TEXT,
    tags_json TEXT,
    company TEXT,
    is_sony INTEGER DEFAULT 0,
    event_type TEXT,
    score REAL DEFAULT 0,
    fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_articles_published ON articles(published_at);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT UNIQUE,
    event_type TEXT,
    title TEXT,
    artist TEXT,
    event_date TEXT,
    is_sony INTEGER DEFAULT 0,
    official INTEGER DEFAULT 0,
    primary_url TEXT,
    summary TEXT,
    summary_zh TEXT,
    analysis_json TEXT,
    score REAL,
    article_count INTEGER DEFAULT 1,
    created_at TEXT,
    updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date);

CREATE TABLE IF NOT EXISTS event_articles (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    PRIMARY KEY(event_id, article_id)
);

CREATE TABLE IF NOT EXISTS signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_date TEXT,
    kind TEXT,
    source TEXT,
    code TEXT,
    title TEXT,
    artist TEXT,
    headline TEXT,
    detail TEXT,
    question TEXT,
    evidence_json TEXT,
    score REAL,
    created_at TEXT,
    UNIQUE(week_date, kind, source, code, title, artist)
);

CREATE TABLE IF NOT EXISTS digests (
    date TEXT PRIMARY KEY,
    issue_no INTEGER,
    title TEXT,
    payload_json TEXT,
    markdown TEXT,
    model TEXT,
    status TEXT,
    generated_at TEXT,
    pushed_at TEXT
);

CREATE TABLE IF NOT EXISTS practice_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    prompt TEXT,
    content TEXT,
    meta_json TEXT DEFAULT '',
    created_at TEXT,
    updated_at TEXT,
    UNIQUE(date, kind)
);

CREATE TABLE IF NOT EXISTS answer_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    prompt TEXT,
    answer TEXT,
    result_json TEXT,
    model TEXT,
    generator TEXT,
    created_at TEXT,
    fix_note TEXT DEFAULT '',
    fixed_at TEXT DEFAULT '',
    self_assessment_json TEXT DEFAULT '{}',
    fix_check_json TEXT DEFAULT '{}',
    fix_checked_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_answer_reviews_lookup ON answer_reviews(date, kind, id);

CREATE TABLE IF NOT EXISTS notification_cache (
    cache_key TEXT PRIMARY KEY,
    title TEXT,
    one_line TEXT,
    is_deep INTEGER DEFAULT 0,
    deep_reason TEXT,
    generator TEXT,
    model TEXT,
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS card_progress (
    card_type TEXT NOT NULL,
    card_id TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at TEXT,
    PRIMARY KEY(card_type, card_id)
);

CREATE TABLE IF NOT EXISTS push_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    channel TEXT,
    status TEXT,
    message TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS weekly_reports (
    week_key TEXT PRIMARY KEY,
    payload_json TEXT,
    markdown TEXT,
    generated_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_type TEXT,
    subject_id TEXT,
    model TEXT,
    prompt_version TEXT,
    content TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL,
    created_date TEXT NOT NULL,
    category TEXT DEFAULT 'other',
    target TEXT,
    artist TEXT,
    title TEXT,
    claim TEXT NOT NULL,
    direction TEXT,
    threshold TEXT,
    time_window TEXT,
    check_after TEXT,
    check_until TEXT,
    confidence REAL,
    basis TEXT,
    basis_tags_json TEXT DEFAULT '[]',
    counter_argument TEXT DEFAULT '',
    stance TEXT DEFAULT 'forward',
    basis_grade TEXT DEFAULT 'C',
    falsifiable_if TEXT,
    sources_json TEXT DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open',
    baseline_week_date TEXT,
    resolved_at TEXT,
    outcome_summary TEXT,
    difference TEXT,
    next_time TEXT,
    one_change TEXT DEFAULT '',
    evidence_json TEXT DEFAULT '[]',
    followups_json TEXT DEFAULT '[]',
    resolved_by TEXT,
    baseline_rule TEXT DEFAULT '',
    baseline_prediction TEXT DEFAULT '',
    shadow_json TEXT DEFAULT '{}',
    updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_predictions_status ON predictions(status, check_after);

CREATE TABLE IF NOT EXISTS prediction_callbacks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id TEXT NOT NULL,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at TEXT,
    payload_json TEXT,
    UNIQUE(prediction_id, date, kind)
);

CREATE TABLE IF NOT EXISTS prediction_horizons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id TEXT NOT NULL,
    layer TEXT NOT NULL,
    label TEXT,
    source TEXT,
    threshold TEXT,
    check_after TEXT,
    check_until TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    baseline_week_date TEXT,
    resolved_at TEXT,
    outcome_summary TEXT,
    difference TEXT,
    next_time TEXT,
    evidence_json TEXT DEFAULT '[]',
    resolved_by TEXT,
    created_at TEXT,
    updated_at TEXT,
    UNIQUE(prediction_id, layer)
);
CREATE INDEX IF NOT EXISTS idx_prediction_horizons_due ON prediction_horizons(status, check_after);

CREATE TABLE IF NOT EXISTS checkins (
    date TEXT PRIMARY KEY,
    checked_at TEXT,
    note TEXT DEFAULT '',
    source TEXT DEFAULT 'manual',
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS study_time (
    date TEXT PRIMARY KEY,
    seconds INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS planning_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def connect(db_path: Path | str | None = None) -> sqlite3.Connection:
    path = Path(db_path) if db_path else settings.db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_db(db_path: Path | str | None = None) -> None:
    conn = connect(db_path)
    try:
        conn.executescript(SCHEMA)
        # Lightweight migration for databases created before meta_json existed.
        cols = {row[1] for row in conn.execute("PRAGMA table_info(practice_log)")}
        if "meta_json" not in cols:
            conn.execute("ALTER TABLE practice_log ADD COLUMN meta_json TEXT DEFAULT ''")
        pcols = {row[1] for row in conn.execute("PRAGMA table_info(predictions)")}
        for name, ddl in (
            ("stance", "TEXT DEFAULT 'forward'"),
            ("basis_grade", "TEXT DEFAULT 'C'"),
            ("counter_argument", "TEXT DEFAULT ''"),
            ("one_change", "TEXT DEFAULT ''"),
            ("baseline_rule", "TEXT DEFAULT ''"),
            ("baseline_prediction", "TEXT DEFAULT ''"),
            ("shadow_json", "TEXT DEFAULT '{}'"),
        ):
            if name not in pcols:
                conn.execute(f"ALTER TABLE predictions ADD COLUMN {name} {ddl}")
        review_cols = {row[1] for row in conn.execute("PRAGMA table_info(answer_reviews)")}
        for name, ddl in (
            ("fix_note", "TEXT DEFAULT ''"),
            ("fixed_at", "TEXT DEFAULT ''"),
            ("self_assessment_json", "TEXT DEFAULT '{}'"),
            ("fix_check_json", "TEXT DEFAULT '{}'"),
            ("fix_checked_at", "TEXT DEFAULT ''"),
        ):
            if name not in review_cols:
                conn.execute(f"ALTER TABLE answer_reviews ADD COLUMN {name} {ddl}")
        conn.commit()
    finally:
        conn.close()


@contextmanager
def session(db_path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    conn = connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def now_iso() -> str:
    return datetime.now().astimezone().strftime("%Y-%m-%dT%H:%M:%S%z")


def rows_to_dicts(rows: Iterable[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]


def get_meta(conn: sqlite3.Connection, key: str, default: str | None = None) -> str | None:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_meta(conn: sqlite3.Connection, key: str, value: Any) -> None:
    conn.execute(
        "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


def record_run(
    conn: sqlite3.Connection,
    source: str,
    started_at: str,
    status: str,
    items: int = 0,
    message: str = "",
) -> None:
    conn.execute(
        "INSERT INTO source_runs(source, started_at, finished_at, status, items, message) VALUES(?,?,?,?,?,?)",
        (source, started_at, now_iso(), status, items, message[:1000]),
    )


def latest_digest(conn: sqlite3.Connection, on_or_before: str | None = None) -> dict[str, Any] | None:
    if on_or_before:
        row = conn.execute(
            "SELECT * FROM digests WHERE date <= ? ORDER BY date DESC LIMIT 1", (on_or_before,)
        ).fetchone()
    else:
        row = conn.execute("SELECT * FROM digests ORDER BY date DESC LIMIT 1").fetchone()
    if not row:
        return None
    d = dict(row)
    try:
        d["payload"] = json.loads(d.pop("payload_json") or "{}")
    except json.JSONDecodeError:
        d["payload"] = {}
    return d


def next_issue_no(conn: sqlite3.Connection, date_str: str) -> int:
    # Issue numbers follow publication order. The old date-difference formula
    # left a visible gap (第 1 期 → 第 3 期) after one edition was retracted.
    # start_date stays untouched because other modules use it for their own
    # "days since launch" logic.
    existing = conn.execute("SELECT issue_no FROM digests WHERE date=?", (date_str,)).fetchone()
    if existing and existing["issue_no"]:
        return int(existing["issue_no"])
    row = conn.execute("SELECT COALESCE(MAX(issue_no), 0) AS n FROM digests").fetchone()
    return int(row["n"] or 0) + 1
