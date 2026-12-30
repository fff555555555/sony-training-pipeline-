import tempfile
import unittest
from pathlib import Path

from app import achievements
from app.db import connect, init_db


class AchievementTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.tmp.name) / "test.db"
        init_db(self.db_path)
        self.conn = connect(self.db_path)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def test_study_time_accumulates_and_validates(self):
        today = "2026-12-29"
        self.assertEqual(achievements.add_study_time(self.conn, 30, date_str=today), 30)
        self.assertEqual(achievements.add_study_time(self.conn, 45, date_str=today), 75)
        self.assertEqual(achievements.add_study_time(self.conn, 300, date_str="2026-12-28"), 300)
        payload = achievements.build_achievements(self.conn, today=today)
        summary = payload["summary"]
        self.assertEqual(summary["total_study_seconds"], 375)
        self.assertEqual(summary["today_study_seconds"], 75)
        self.assertEqual(summary["study_days"], 2)
        for bad in (0, 301, -1, "abc", True):
            with self.assertRaises(ValueError):
                achievements.add_study_time(self.conn, bad, date_str=today)
        with self.assertRaises(ValueError):
            achievements.add_study_time(self.conn, 30, date_str="not-a-date")

    def test_achievements_follow_real_learning_records(self):
        today = "2026-12-29"
        for ds in ("2026-12-27", "2026-12-28", "2026-12-29"):
            self.conn.execute(
                "INSERT INTO checkins(date, checked_at, note, source, updated_at) VALUES(?,?,?,?,?)",
                (ds, f"{ds}T21:00:00+08:00", "", "manual", f"{ds}T21:00:00+08:00"),
            )
        for i in range(10):
            self.conn.execute(
                "INSERT INTO practice_log(date, kind, prompt, content, updated_at) VALUES(?,?,?,?,?)",
                (today, f"practice_{i}", "q", "一条练习回答", f"{today}T21:00:00+08:00"),
            )
        for i in range(5):
            self.conn.execute(
                "INSERT INTO answer_reviews(date, kind, prompt, answer, fix_note, created_at) VALUES(?,?,?,?,?,?)",
                (today, f"answer_{i}", "q", "原回答", "我原来把推测当成事实；更准确的一句是先核对来源。", f"{today}T21:00:00+08:00"),
            )
        for i in range(4):
            self.conn.execute(
                "INSERT INTO predictions(prediction_id, created_at, created_date, claim, status) VALUES(?,?,?,?,?)",
                (f"P{i}", f"{today}T10:00:00+08:00", today, f"判断 {i}", "hit" if i < 3 else "open"),
            )
        for i in range(10):
            self.conn.execute(
                "INSERT INTO card_progress(card_type, card_id, status, updated_at) VALUES(?,?,?,?)",
                ("jp", f"jp-{i}", "learned", f"{today}T21:00:00+08:00"),
            )
        self.conn.commit()
        for _ in range(6):
            achievements.add_study_time(self.conn, 300, date_str=today)
        for ds in ("2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"):
            achievements.add_study_time(self.conn, 60, date_str=ds)
        payload = achievements.build_achievements(self.conn, today=today)
        items = {item["id"]: item for group in payload["categories"] for item in group["items"]}
        unlocked = {k for k, item in items.items() if item["unlocked"]}
        self.assertEqual(payload["summary"]["unlocked_count"], 15)
        self.assertEqual(payload["summary"]["total_count"], 18)
        self.assertEqual(unlocked, {
            "first_checkin", "first_grade", "first_fix", "first_prediction", "first_learned",
            "practice_10", "grades_5", "fixes_5", "predictions_3", "receipts_3", "learned_10",
            "streak_3", "study_days_7", "study_30m", "study_day_25m",
        })
        self.assertEqual(items["study_30m"]["progress_label"], "36 分钟 / 30 分钟")
        self.assertEqual(payload["next_achievement"]["id"], "streak_7")
        self.assertEqual(payload["categories"][0]["label"], "开始行动")


if __name__ == "__main__":
    unittest.main()
