"""Tests for daily check-ins, streaks and activity summaries."""
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from app import checkins
from app.db import connect, init_db


class CheckinTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.tmp.name) / "test.db"
        init_db(self.db_path)
        self.conn = connect(self.db_path)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def _check(self, date_str, note="", now=None):
        return checkins.check_in(self.conn, date_str, note, now=now or datetime.fromisoformat(date_str + "T21:00:00"))

    def test_streak_checked_today_active_yesterday_duplicate_and_undo(self):
        self._check("2026-12-27", "day 1", now=datetime(2026, 12, 27, 21, 0))
        self._check("2026-12-28", "day 2")
        self._check("2026-12-29", "day 3")
        led = checkins.ledger(self.conn, "2026-12-29")
        self.assertTrue(led["checked_today"])
        self.assertEqual(led["current_streak"], 3)
        self.assertEqual(led["longest_streak"], 3)
        self.assertEqual(led["this_month"], 3)
        self.assertEqual(len(led["last7"]), 7)
        self.assertTrue(led["last7"][-1]["checked"])
        self.assertTrue(led["last7"][-1]["is_today"])
        self.assertEqual(len(led["calendar"]), 84)
        self.assertEqual(led["calendar"][0]["weekday"], "周一")
        # Not checked yet today: the streak is still active through yesterday.
        idle = checkins.ledger(self.conn, "2026-12-30")
        self.assertFalse(idle["checked_today"])
        self.assertEqual(idle["current_streak"], 3)
        self.assertEqual(idle["longest_streak"], 3)
        # A duplicate check-in updates the note, preserves the first timestamp, and does not add a day.
        before = self.conn.execute("SELECT checked_at FROM checkins WHERE date='2026-12-29'").fetchone()["checked_at"]
        self._check("2026-12-29", "updated note", now=datetime(2026, 12, 29, 22, 30))
        row = self.conn.execute("SELECT checked_at, note FROM checkins WHERE date='2026-12-29'").fetchone()
        self.assertEqual(row["checked_at"], before)
        self.assertEqual(row["note"], "updated note")
        self.assertEqual(checkins.ledger(self.conn, "2026-12-29")["total"], 3)
        # Adding an isolated day updates longest only when it forms a longer run.
        self._check("2026-12-20")
        self._check("2026-12-21")
        dec = checkins.ledger(self.conn, "2026-12-21")
        self.assertEqual(dec["current_streak"], 2)
        self.assertEqual(dec["longest_streak"], 3)
        self.assertTrue(checkins.undo(self.conn, "2026-12-21"))
        self.assertEqual(checkins.ledger(self.conn, "2026-12-22")["current_streak"], 0)
        self.assertFalse(checkins.undo(self.conn, "2026-12-21"))
        with self.assertRaises(ValueError):
            self._check("2099-01-01")
        with self.assertRaises(ValueError):
            checkins.check_in(self.conn, "not-a-date")

    def test_activity_summary_snapshots_practice_predictions_receipts_and_progress(self):
        self._check("2026-12-29", "打卡备注")
        self.conn.execute(
            "INSERT INTO practice_log(date, kind, prompt, content, created_at, updated_at) VALUES(?,?,?,?,?,?)",
            ("2026-12-29", "bet", "q", "我的判断", "now", "now"),
        )
        self.conn.execute(
            "INSERT INTO practice_log(date, kind, prompt, content, created_at, updated_at) VALUES(?,?,?,?,?,?)",
            ("2026-12-29", "weekly", "q", "周整合", "now", "now"),
        )
        self.conn.execute(
            "INSERT INTO practice_log(date, kind, prompt, content, created_at, updated_at) VALUES(?,?,?,?,?,?)",
            ("2026-12-29", "empty", "q", "   ", "now", "now"),
        )
        self.conn.execute(
            "INSERT INTO predictions(prediction_id, created_at, created_date, category, claim, confidence, status) VALUES(?,?,?,?,?,?,?)",
            ("2026-12-29-001", "2026-12-29T21:00:00+0800", "2026-12-29", "chart_rank", "一个判断", 0.6, "open"),
        )
        self.conn.execute(
            "INSERT INTO prediction_callbacks(prediction_id, date, kind, created_at, payload_json) VALUES(?,?,?,?,?)",
            ("2026-12-29-001", "2026-12-29", "resolution", "now", "{}"),
        )
        self.conn.execute(
            "INSERT INTO card_progress(card_type, card_id, status, updated_at) VALUES(?,?,?,?)",
            ("jp", "jp-ar", "learned", "2026-12-29T21:10:00+0800"),
        )
        self.conn.commit()
        led = checkins.ledger(self.conn, "2026-12-30")
        day = led["days"][0]
        self.assertEqual(day["date"], "2026-12-29")
        self.assertEqual(day["weekday"], "周二")
        self.assertEqual(day["note"], "打卡备注")
        s = day["summary"]
        self.assertEqual(s["practice_count"], 2)
        self.assertEqual(s["prediction_count"], 1)
        self.assertEqual(s["receipt_count"], 1)
        self.assertEqual(s["learned_count"], 1)
        self.assertEqual(s["activity_count"], 5)
        self.assertEqual(sum(x["count"] for x in s["practice_kinds"]), 2)
        today = led["today_summary"]
        self.assertEqual(today["activity_count"], 0)
        self.assertFalse(led["checked_today"])
        self.assertEqual(led["current_streak"], 1)


if __name__ == "__main__":
    unittest.main()
