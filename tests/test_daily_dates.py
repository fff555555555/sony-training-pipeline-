import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import json

from app import digest
from app.cli import daily_dates
from app.db import connect, init_db, next_issue_no


class DailyDateTests(unittest.TestCase):
    def test_scheduled_2359_produces_next_day_edition(self):
        edition, weekly = daily_dates(datetime(2026, 12, 30, 23, 59), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-31")
        self.assertEqual(weekly.isoformat(), "2026-12-30")

    def test_scheduled_run_after_midnight_keeps_same_next_day_edition(self):
        # GitHub/Task Scheduler may start a 23:59 run a little late.
        edition, weekly = daily_dates(datetime(2026, 12, 31, 0, 5), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-31")
        self.assertEqual(weekly.isoformat(), "2026-12-30")

    def test_scheduled_sunday_weekly_anchor_is_the_sunday(self):
        edition, weekly = daily_dates(datetime(2026, 12, 27, 23, 59), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-28")
        self.assertEqual(weekly.isoformat(), "2026-12-27")
        self.assertEqual(weekly.weekday(), 6)

    def test_manual_default_and_explicit_date(self):
        edition, weekly = daily_dates(datetime(2026, 12, 30, 23, 59))
        self.assertEqual(edition.isoformat(), "2026-12-30")
        self.assertEqual(weekly.isoformat(), "2026-12-30")
        explicit_edition, explicit_weekly = daily_dates(
            datetime(2026, 12, 30, 23, 59), explicit_date="2027-01-02", scheduled=True
        )
        self.assertEqual(explicit_edition.isoformat(), "2027-01-02")
        self.assertEqual(explicit_weekly.isoformat(), "2027-01-02")

    def test_retract_removes_only_the_requested_edition(self):
        with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            db_path = Path(tmp) / "test.db"
            outbox = Path(tmp) / "outbox"
            outbox.mkdir()
            init_db(db_path)
            conn = connect(db_path)
            try:
                for ds, title in (("2026-12-29", "创刊号"), ("2026-12-30", "旧刊")):
                    conn.execute(
                        "INSERT INTO digests(date, issue_no, title, payload_json, markdown, status, generated_at) VALUES(?,?,?,?,?,?,?)",
                        (ds, 1, title, "{}", "md", "generated", "now"),
                    )
                    (outbox / f"{ds}.md").write_text("md", encoding="utf-8")
                conn.commit()
                result = digest.retract_digest(conn, "2026-12-30", outbox_dir=outbox)
                self.assertTrue(result["deleted"])
                self.assertTrue(result["outbox_removed"])
                rows = [row["date"] for row in conn.execute("SELECT date FROM digests ORDER BY date")]
                self.assertEqual(rows, ["2026-12-29"])
                self.assertFalse((outbox / "2026-12-30.md").exists())
                self.assertTrue((outbox / "2026-12-29.md").exists())
                with self.assertRaises(ValueError):
                    digest.retract_digest(conn, "bad-date")
            finally:
                conn.close()

    def test_issue_numbers_are_continuous_after_a_deleted_edition(self):
        with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            db_path = Path(tmp) / "test.db"
            init_db(db_path)
            conn = connect(db_path)
            try:
                conn.execute(
                    "INSERT INTO digests(date, issue_no, title, payload_json, markdown, status, generated_at) VALUES(?,?,?,?,?,?,?)",
                    ("2026-12-29", 1, "第 1 期", "{}", "md", "generated", "now"),
                )
                conn.commit()
                self.assertEqual(next_issue_no(conn, "2026-12-31"), 2)
                conn.execute(
                    "INSERT INTO digests(date, issue_no, title, payload_json, markdown, status, generated_at) VALUES(?,?,?,?,?,?,?)",
                    ("2026-12-31", 2, "第 2 期", "{}", "md", "generated", "now"),
                )
                conn.commit()
                self.assertEqual(next_issue_no(conn, "2026-12-31"), 2)
                self.assertEqual(next_issue_no(conn, "2027-01-01"), 3)
            finally:
                conn.close()

    def test_relabel_changes_only_visible_date_and_keeps_content(self):
        with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            db_path = Path(tmp) / "test.db"
            outbox = Path(tmp) / "outbox"
            outbox.mkdir()
            init_db(db_path)
            conn = connect(db_path)
            try:
                payload = {
                    "date": "2026-12-29", "weekday_label": "周二", "weekday_index": 1,
                    "issue_no": 1, "title": "第 1 期 · 测试", "daily_bet": {"date": "2026-12-29"},
                    "markdown": "",
                }
                payload["markdown"] = "# 标题\n\n**2026-12-29（周二）· 第 1 期**\n\n正文内容不变"
                conn.execute(
                    "INSERT INTO digests(date, issue_no, title, payload_json, markdown, status, generated_at) VALUES(?,?,?,?,?,?,?)",
                    ("2026-12-29", 1, "第 1 期 · 测试", json.dumps(payload, ensure_ascii=False),
                     payload["markdown"], "generated", "keep-me"),
                )
                conn.commit()
                (outbox / "2026-12-29.md").write_text(payload["markdown"], encoding="utf-8")
                result = digest.relabel_digest(conn, "2026-12-29", "2026-12-30", outbox_dir=outbox)
                self.assertEqual(result["issue_no"], 1)
                self.assertEqual(result["weekday_label"], "周三")
                row = conn.execute("SELECT * FROM digests").fetchone()
                self.assertEqual(row["date"], "2026-12-30")
                self.assertEqual(row["generated_at"], "keep-me")
                moved = json.loads(row["payload_json"])
                self.assertEqual(moved["date"], "2026-12-30")
                self.assertEqual(moved["weekday_label"], "周三")
                self.assertEqual(moved["weekday_index"], 2)
                self.assertEqual(moved["daily_bet"]["date"], "2026-12-29")
                self.assertIn("**2026-12-30（周三）· 第 1 期**", row["markdown"])
                self.assertIn("正文内容不变", row["markdown"])
                self.assertFalse((outbox / "2026-12-29.md").exists())
                self.assertTrue((outbox / "2026-12-30.md").exists())
            finally:
                conn.close()


if __name__ == "__main__":
    unittest.main()
