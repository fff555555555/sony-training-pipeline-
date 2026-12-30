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
        "counter_argument": "反方：TikTok 热度可能只是短期挑战，不一定传导到周榜。",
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
        self.assertTrue(cal["by_evidence_grade"])
        self.assertTrue(cal["by_stance"])
        self.assertTrue(cal["by_window"])
        self.assertEqual(cal["baseline"]["n"], 2)
        self.assertEqual(cal["baseline"]["user_hit_rate"], 0.5)
        self.assertEqual(cal["baseline"]["baseline_hit_rate"], 0.0)
        # Three resolved predictions are shown as counts, but are too few for
        # calibration claims such as "overconfident".
        self.assertTrue(any("少于 10 条" in x for x in cal["narrative"]))
        self.assertFalse(any("过度自信倾向" in x for x in cal["narrative"]))
        dec = predictions.calibration_report(self.conn, "2026-12")
        self.assertEqual(cal["stats"], dec["stats"])
        self.assertEqual(cal["by_basis"], dec["by_basis"])
        empty = predictions.calibration_report(self.conn, "2027-01")
        self.assertEqual(empty["stats"]["total"], 0)
        # The ledger exposes due items and current, evidence-backed callbacks.
        ledger = predictions.site_ledger(self.conn, "2027-01-12")
        self.assertTrue(ledger["available"])
        self.assertEqual(ledger["calibration_min_n"], 10)
        self.assertIn("2026-12", ledger["months"])
        self.assertTrue(any(c["kind"] == "resolution" for c in ledger["callbacks"]))
        manual_cb = next(c for c in ledger["callbacks"] if c["prediction_id"] == manual["prediction_id"] and c["kind"] == "resolution")
        self.assertIn("今回の予測", manual_cb["payload"]["ja_reflection"])
        self.assertEqual(manual_cb["payload"]["evidence"][0]["grade"], "C")
        due_ids = {p["prediction_id"] for p in ledger["due"]}
        self.assertIn(keyword["prediction_id"], due_ids)  # news prediction is due, awaiting human receipt
        self.assertNotIn(future["prediction_id"], due_ids)
        self.assertNotIn(manual["prediction_id"], due_ids)

    def test_validation_and_source_matching(self):
        # Missing falsifiability / basis must fail loudly: otherwise the record cannot be receipted.
        for patch in (
            {"falsifiable_if": ""},
            {"counter_argument": ""},
            {"basis": ""},
            {"threshold": "很好听"},
            {"confidence": 1.5},
            {"check_after": "2027-01-10", "check_until": "2027-01-01"},
            {"sources": ["unknown"]},
            {"stance": "sideways"},
            {"basis_grade": "E"},
            {"horizons": [{"layer": "monthly"}]},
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

    def test_expected_not_happened_and_one_change(self):
        pred = predictions.create_prediction(self.conn, _payload(), now=NOW)
        self.assertIn("反方", pred["counter_argument"])
        resolved = predictions.resolve_prediction_manual(
            self.conn,
            pred["prediction_id"],
            {
                "status": "expected_not_happened",
                "outcome_summary": "到了验证日，追加公演仍然没有公布。",
                "difference": "把粉丝需求当成了预算和档期已经确定的证据。",
                "next_time": "下次先核对场馆档期与主办方预算。",
                "one_change": "我会把场馆档期权重从 0.2 调到 0.5。",
                "evidence_text": "官方无追加公演公告",
            },
        )
        self.assertEqual(resolved["status"], "expected_not_happened")
        self.assertEqual(resolved["status_label"], "预期未发生")
        self.assertEqual(resolved["one_change"], "我会把场馆档期权重从 0.2 调到 0.5。")
        callbacks = [c for c in predictions.enriched_callbacks(self.conn) if c["kind"] == "resolution"]
        self.assertEqual(callbacks[0]["payload"]["one_change"], resolved["one_change"])

    def test_multi_horizon_layers_continue_after_primary_resolution(self):
        pred = predictions.create_prediction(self.conn, _payload(
            check_after="2027-01-05", check_until="2027-01-12",
            horizons=[
                {"layer": "monthly", "source": "manual", "check_after": "2027-01-20", "check_until": "2027-01-27"},
                {"layer": "quarterly", "source": "billboard_japan:hot100", "threshold": "rank <= 5", "check_after": "2027-02-01", "check_until": "2027-02-08"},
            ],
        ), now=NOW)
        self.assertEqual([h["layer"] for h in pred["horizons"]], ["monthly", "quarterly"])
        self._seed_chart("2027-01-05", [("Song", "Artist", 23), ("Other", "Someone", 3)])
        predictions.scan_predictions(self.conn, "2027-01-05")
        primary = predictions._get_prediction(self.conn, pred["prediction_id"])
        self.assertEqual(primary["status"], "miss")
        self.assertEqual([h["status"] for h in primary["horizons"]], ["open", "open"])
        ledger_mid = predictions.site_ledger(self.conn, "2027-01-20")
        self.assertEqual([(x["prediction_id"], x["layer"]) for x in ledger_mid["horizon_due"]], [(pred["prediction_id"], "monthly")])
        # Monthly can be hit manually even though the weekly primary already missed.
        resolved_month = predictions.resolve_horizon_manual(self.conn, pred["prediction_id"], "monthly", {
            "status": "hit", "outcome_summary": "一个月后的流媒体累计进入前 20",
            "difference": "周榜先 miss，但流媒体长尾在月度层兑现",
            "next_time": "下一注把周榜与月度的验证日分开写",
            "evidence_text": "月度累计数据（测试）", "evidence_grade": "B",
        }, today="2027-01-20")
        self.assertEqual(resolved_month["status"], "hit")
        self.assertEqual(resolved_month["label"], "月度")
        # Quarterly chart layer must still be scanned after the primary is closed.
        self._seed_chart("2027-02-01", [("Song", "Artist", 3), ("Other", "Someone", 8)])
        predictions.scan_predictions(self.conn, "2027-02-01")
        final = predictions._get_prediction(self.conn, pred["prediction_id"])
        self.assertEqual(final["status"], "miss")
        self.assertEqual({h["layer"]: h["status"] for h in final["horizons"]}, {"monthly": "hit", "quarterly": "hit"})
        cb = predictions.enriched_callbacks(self.conn, "2027-02-01")
        horizon_cb = [c for c in cb if c["prediction_id"] == pred["prediction_id"] and c["kind"] == "horizon_resolution:quarterly"]
        self.assertEqual(len(horizon_cb), 1)
        self.assertEqual(horizon_cb[0]["payload"]["status"], "hit")
        self.assertIn("今回の予測", horizon_cb[0]["payload"]["ja_reflection"])
        ledger = predictions.site_ledger(self.conn, "2027-02-01")
        item = next(p for p in ledger["items"] if p["prediction_id"] == pred["prediction_id"])
        self.assertEqual([h["status"] for h in item["horizons"]], ["hit", "hit"])
        cal = predictions.calibration_report(self.conn, "all")
        self.assertEqual({h["key"]: h["hit"] for h in cal["by_horizon"]}, {"monthly": 1, "quarterly": 1})
        # An idempotent rescan must not create a duplicate layer callback.
        predictions.scan_predictions(self.conn, "2027-02-01")
        n = self.conn.execute("SELECT COUNT(*) n FROM prediction_callbacks WHERE prediction_id=? AND kind='horizon_resolution:quarterly'", (pred["prediction_id"],)).fetchone()["n"]
        self.assertEqual(n, 1)

    def test_reverse_stance_shadow_evidence_grade_and_ja_reflection(self):
        pred = predictions.create_prediction(self.conn, _payload(
            category="label_action", target="NoSecondWave", claim="这个厂牌动作半年内不会出现第二弹",
            stance="reverse", basis_grade="D", threshold="", sources=["manual"], confidence=0.7,
            basis="SNS 热度很高，但没有官方后续公告", basis_tags=["其他"],
            falsifiable_if="半年内出现第二弹", check_after="2027-01-05", check_until="2027-01-31",
        ), now=NOW)
        self.assertEqual(pred["stance"], "reverse")
        self.assertEqual(pred["basis_grade"], "D")
        self.assertEqual(pred["source_labels"], ["人工回执"])
        with_shadow = predictions.generate_shadow(self.conn, pred["prediction_id"], use_ai=False)
        self.assertEqual(with_shadow["shadow"]["generator"], "rule")
        self.assertIn("相反立场", with_shadow["shadow"]["opposite_claim"])
        self.assertTrue(with_shadow["shadow"]["reason"])
        self.assertEqual(with_shadow["shadow"]["confidence"], 0.3)
        resolved = predictions.resolve_prediction_manual(self.conn, pred["prediction_id"], {
            "status": "miss", "outcome_summary": "三个月后厂牌宣布第二弹",
            "difference": "把 SNS 热度当成了官方推进的替代证据，忽略了时间差",
            "next_time": "下次把官方公告与招聘 / 商标等 A 级证据设为必要条件",
            "evidence_text": "官方新闻稿（测试 D → A 级纠错）", "evidence_grade": "A",
            "grade_reflection": "当时把 D 级 SNS 热度当成了 A 级依据",
        }, today="2027-01-08")
        self.assertEqual(resolved["evidence"][0]["grade"], "A")
        callbacks = predictions.enriched_callbacks(self.conn, "2027-01-08")
        receipt_cb = next(c for c in callbacks if c["prediction_id"] == pred["prediction_id"])
        self.assertIn("今回の予測は外れました", receipt_cb["payload"]["ja_reflection"])
        self.assertIn("D 级", receipt_cb["payload"]["grade_reflection"])
        ledger = predictions.site_ledger(self.conn, "2026-12-29")
        self.assertEqual(ledger["week_key"], "2026-W53")
        self.assertGreaterEqual(ledger["reverse_this_week"], 1)
        self.assertEqual(ledger["reverse_total"], 1)
        cal = predictions.calibration_report(self.conn, "all")
        rev = next(x for x in cal["by_stance"] if x["key"] == "reverse")
        self.assertEqual(rev["eligible"], 1)
        self.assertEqual(rev["miss"], 1)
        grade_d = next(x for x in cal["by_evidence_grade"] if x["key"] == "D")
        self.assertEqual(grade_d["eligible"], 1)
        self.assertEqual(cal["shadow"]["n"], 1)
        self.assertEqual(cal["shadow"]["user_adjusted_hit_rate"], 0.0)
        self.assertEqual(cal["shadow"]["shadow_adjusted_hit_rate"], 1.0)
        self.assertEqual(cal["shadow"]["rule_generated"], 1)
        self.assertEqual(cal["by_category"][0]["label"], "厂牌动作")


if __name__ == "__main__":
    unittest.main()
