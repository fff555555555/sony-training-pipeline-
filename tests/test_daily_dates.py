import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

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


if __name__ == "__main__":
    unittest.main()
