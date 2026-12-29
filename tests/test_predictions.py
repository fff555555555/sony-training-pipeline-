"""Tests for the prediction ledger / callback / calibration loop."""
import sqlite3
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from app import predictions
from app.config import settings
from app.db import connect, init_db

NOW = datetime(2026, 12, 29, 21, 0, 0)


def _payload(**overrides):
    data = {
        "category": "chart_rank",
        "target": "Artist《Song》",
        "claim": "下一期 Billboard Japan Hot 100 进入前 10",
        "direction": "up",
        "threshold": "rank <= 10",
        "time_window": "2027-01-05 周榜",
        "check_after": "2027-01-05",
        "check_until": "2027-01-12",
        "confidence": 0.65,
        "basis": "TikTok 使用量上升 + 电台追加",
        "basis_tags": ["TikTok/短视频", "电台"],
        "falsifiable_if": "未进前 10，或流媒体未同步上升",
        "sources": ["billboard_japan:hot100"],
    }
    data.update(overrides)
    return data


class PredictionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.tmp.name) / "test.db"
        init_db(self.db_path)
        self.conn = connect(self.db_path)
        self._seed_chart("2026-12-22", [("Song", "Artist", 12), ("Other", "Someone", 3)])

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def _seed_chart(self, week_date, entries, source="billboard_japan", code="hot100"):
        cur = self.conn.execute(
            "INSERT INTO chart_snapshots(source, code, name, week_date, period_text, entry_count, url, fetched_at) VALUES(?,?,?,?,?,?,?,?)",
            (source, code, "Hot 100", week_date, week_date, len(entries), "https://example.test/chart", "now"),
        )
        sid = cur.lastrowid
        for title, artist, rank in entries:
            self.conn.execute(
                "INSERT INTO chart_entries(snapshot_id, source, code, week_date, rank, title, artist, points, points_text, points_unit, is_sony) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (sid, source, code, week_date, rank, title, artist, 1000.0, "POINTS", "pt", 0),
            )
        self.conn.commit()

    def _create_all(self):
        p1 = predictions.create_prediction(self.conn, _payload(), now=NOW)
        p2 = predictions.create_prediction(self.conn, _payload(confidence=0.7, check_after="2027-01-12", check_until="2027-01-19"), now=NOW)
        p3 = predictions.create_prediction(self.conn, _payload(threshold="rank <= 10", target="NoData《NoRank》", sources=["oricon:js"], check_until="2027-01-10"), now=NOW)
        expired = predictions.create_prediction(self.conn, _payload(
            category="other", target="ExpiredTarget", claim="这件事会在时间窗内发生", threshold="",
            sources=["news"], basis_tags=["其他"], check_after="2027-01-03", check_until="2027-01-05",
        ), now=NOW)
        keyword = predictions.create_prediction(self.conn, _payload(
            category="tie_up_effect", target="KeywordTarget", claim="KeywordTarget 会出现新的 tie-up 报道",
            threshold="", sources=["news"], basis="电台追加", basis_tags=["电台"],
            check_after="2027-01-10", check_until="2027-01-20",
        ), now=NOW)
        manual = predictions.create_prediction(self.conn, _payload(
            category="release_push", target="ManualTarget", claim="新曲的实体初动会高于上一作", threshold="",
            sources=["manual"], confidence=0.6, basis="粉丝购买 / 实体", basis_tags=["粉丝购买/实体"],
            check_after="2027-01-10", check_until="2027-01-20",
        ), now=NOW)
        future = predictions.create_prediction(self.conn, _payload(
            category="label_action", target="FutureTarget", claim="下个月会宣布新的厂牌动作", threshold="",
            sources=["news"], basis="其他", basis_tags=["其他"], check_after="2027-02-01", check_until="2027-02-10",
        ), now=NOW)
        return p1, p2, p3, expired, keyword, manual, future

    def test_unverifiable_and_waiting_are_not_forced_to_hit_or_miss(self):
        p1, p2, p3, expired, keyword, manual, future = self._create_all()
        self._seed_chart("2027-01-05", [("Song", "Artist", 8), ("Other", "Someone", 3)])
        callbacks = predictions.scan_predictions(self.conn, "2027-01-05")
        by_pred = {c["prediction_id"]: c for c in callbacks}
        p1_now = predictions._row_dict(self.conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (p1["prediction_id"],)).fetchone())
        p3_now = predictions._row_dict(self.conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (p3["prediction_id"],)).fetchone())
        self.assertEqual(p1_now["status"], "hit")
        self.assertEqual(p3_now["status"], "unverifiable")
        self.assertEqual(by_pred[p1["prediction_id"]]["kind"], "resolution")
        self.assertEqual(by_pred[p3["prediction_id"]]["payload"]["status"], "unverifiable")
        self.assertEqual(len(by_pred[p1["prediction_id"]]["payload"]["followups"]), 3)
        self.assertTrue(by_pred[p1["prediction_id"]]["payload"]["difference"])
        self.assertEqual(p1_now["evidence"][0]["rank"], 8)
        # Scanning the same date twice must be idempotent (UNIQUE callback).
        predictions.scan_predictions(self.conn, "2027-01-05")
        n = self.conn.execute("SELECT COUNT(*) n FROM prediction_callbacks WHERE prediction_id=? AND kind='resolution'", (p1["prediction_id"],)).fetchone()["n"]
        self.assertEqual(n, 1)
        # p2 is not due on 2027-01-05.
        p2_now = self.conn.execute("SELECT status FROM predictions WHERE prediction_id=?", (p2["prediction_id"],)).fetchone()
        self.assertEqual(p2_now["status"], "open")
        # p4 has a closed window and no confirmable fact -> expired.
        predictions.scan_predictions(self.conn, "2027-01-06")
        expired_now = predictions._row_dict(self.conn.execute("SELECT * FROM predictions WHERE prediction_id=?", (expired["prediction_id"],)).fetchone())
        self.assertEqual(expired_now["status"], "expired")
        self.assertIn("时间窗", expired_now["difference"])
        self.assertEqual(expired_now["evidence"][0]["type"], "deadline")

    def test_keyword_signal_is_light_notification_only(self):
        _, _, _, _, keyword, manual, _ = self._create_all()
        self.conn.execute(
            "INSERT INTO articles(source, source_kind, url, title, summary, published_at, is_sony) VALUES(?,?,?,?,?,?,?)",
            ("billboard_japan", "media", "https://example.test/news", "KeywordTarget signs new tie-up", "详情", "2027-01-06T10:00:00+0900", 1),
        )
        self.conn.commit()
        callbacks = predictions.scan_predictions(self.conn, "2027-01-06")
        signals = [c for c in callbacks if c["kind"] == "signal" and c["prediction_id"] == keyword["prediction_id"]]
        self.assertEqual(len(signals), 1)
        self.assertFalse(signals[0]["payload"].get("status"))
        self.assertIn("轻提醒", signals[0]["payload"]["note"])
        self.assertEqual(signals[0]["payload"]["articles"][0]["url"], "https://example.test/news")
        row = self.conn.execute("SELECT status FROM predictions WHERE prediction_id=?", (keyword["prediction_id"],)).fetchone()
        self.assertEqual(row["status"], "open")  # a signal never resolves a prediction
        # Manual predictions without artist/title cannot be auto-matched by keywords.
        self.assertFalse(any(c["prediction_id"] == manual["prediction_id"] for c in callbacks))

    def test_miss_and_manual_partial_feed_calibration(self):
        p1, p2, p3, expired, keyword, manual, future = self._create_all()
        self._seed_chart("2027-01-05", [("Song", "Artist", 8), ("Other", "Someone", 3)])
        predictions.scan_predictions(self.conn, "2027-01-05")
        self._seed_chart("2027-01-12", [("Song", "Artist", 30), ("Other", "Someone", 3)])
        predictions.scan_predictions(self.conn, "2027-01-12")
        p2_now = self.conn.execute("SELECT status FROM predictions WHERE prediction_id=?", (p2["prediction_id"],)).fetchone()
        self.assertEqual(p2_now["status"], "miss")
        with self.assertRaises(ValueError):
            predictions.resolve_prediction_manual(self.conn, manual["prediction_id"], {
                "status": "partial", "outcome_summary": "实际高一些", "difference": "", "next_time": "下次更保守",
            }, today="2027-01-08")
        # The failed validation must not have written a receipt.
        cb = self.conn.execute("SELECT COUNT(*) n FROM prediction_callbacks WHERE prediction_id=? AND kind='resolution'", (manual["prediction_id"],)).fetchone()["n"]
        self.assertEqual(cb, 0)
        resolved = predictions.resolve_prediction_manual(self.conn, manual["prediction_id"], {
            "status": "partial", "outcome_summary": "初动略高，但未达到高置信情景",
            "difference": "高估了实体购买与流媒体的联动", "next_time": "把粉丝购买与流媒体同时设为必要条件",
            "evidence_text": "Oricon 周榜与首周销量报道",
        }, today="2027-01-08")
        self.assertEqual(resolved["status"], "partial")
        self.assertEqual(resolved["resolved_by"], "manual")
        self.assertTrue(all(resolved["followups"]))
        self.assertEqual(len(resolved["followups"]), 3)
        # Calibration: hit=1, miss=1, partial=1, plus unverifiable/expired/open.
        cal = predictions.calibration_report(self.conn, "all")
        stats = cal["stats"]
        self.assertEqual(stats["total"], 7)
        self.assertEqual(stats["eligible"], 3)
        self.assertEqual(stats["hit"], 1)
        self.assertEqual(stats["partial"], 1)
        self.assertEqual(stats["miss"], 1)
        self.assertEqual(stats["unverifiable"], 1)
        self.assertEqual(stats["expired"], 1)
        self.assertEqual(stats["open"], 2)
        self.assertAlmostEqual(stats["strict_hit_rate"], 0.333, places=3)
        self.assertAlmostEqual(stats["adjusted_hit_rate"], 0.5, places=3)
        self.assertAlmostEqual(stats["avg_confidence"], (0.65 + 0.7 + 0.6) / 3, places=3)
        self.assertAlmostEqual(stats["overconfidence"], (0.65 + 0.7 + 0.6) / 3 - 0.5, places=3)
        self.assertTrue(cal["by_category"])
        self.assertTrue(cal["by_confidence"])
        self.assertTrue(cal["by_basis"])
        self.assertTrue(cal["by_window"])
        self.assertTrue(any("过度自信" in x for x in cal["narrative"]) or any("校准" in x for x in cal["narrative"]))
        dec = predictions.calibration_report(self.conn, "2026-12")
        self.assertEqual(cal["stats"], dec["stats"])
        self.assertEqual(cal["by_basis"], dec["by_basis"])
        empty = predictions.calibration_report(self.conn, "2027-01")
        self.assertEqual(empty["stats"]["total"], 0)
        # The ledger exposes due items and current, evidence-backed callbacks.
        ledger = predictions.site_ledger(self.conn, "2027-01-12")
        self.assertTrue(ledger["available"])
        self.assertIn("2026-12", ledger["months"])
        self.assertTrue(any(c["kind"] == "resolution" for c in ledger["callbacks"]))
        due_ids = {p["prediction_id"] for p in ledger["due"]}
        self.assertIn(keyword["prediction_id"], due_ids)  # news prediction is due, awaiting human receipt
        self.assertNotIn(future["prediction_id"], due_ids)
        self.assertNotIn(manual["prediction_id"], due_ids)

    def test_validation_and_source_matching(self):
        # Missing falsifiability / basis must fail loudly: otherwise the record cannot be receipted.
        for patch in (
            {"falsifiable_if": ""},
            {"basis": ""},
            {"threshold": "很好听"},
            {"confidence": 1.5},
            {"check_after": "2027-01-10", "check_until": "2027-01-01"},
            {"sources": ["unknown"]},
        ):
            with self.assertRaises(ValueError):
                predictions.create_prediction(self.conn, _payload(**patch), now=NOW)
        manual = predictions.create_prediction(self.conn, _payload(
            category="other", target="Anything", claim="人工可回执", threshold="", sources=["manual"],
        ), now=NOW)
        self.assertEqual(manual["status"], "open")
        self.assertEqual(manual["prediction_id"], "2026-12-29-001")
        self.assertIsNone(manual["baseline_week_date"])
        self.assertEqual(manual["source_labels"], ["人工回执"])
        # A second prediction gets the next sequence id, and an absent target on a chart is a miss only when within coverage.
        miss = predictions.create_prediction(self.conn, _payload(
            target="Absent《NotInChart》", check_after="2026-12-29", sources=["billboard_japan:hot100"],
        ), now=NOW)
        predictions.scan_predictions(self.conn, "2026-12-30")
        # No newer snapshot than baseline yet, so it waits rather than declaring a miss.
        row = self.conn.execute("SELECT status FROM predictions WHERE prediction_id=?", (miss["prediction_id"],)).fetchone()
        self.assertEqual(row["status"], "open")
        self.assertEqual(miss["prediction_id"], "2026-12-29-002")


if __name__ == "__main__":
    unittest.main()
