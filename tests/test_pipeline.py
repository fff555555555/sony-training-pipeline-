import json
import shutil
import sqlite3
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from app import checkins, coaching, digest, predictions, push, weekly
from app.config import settings
from app.db import connect, init_db
from app.site_builder import build_site, collect_site_data

ROOT = Path(__file__).resolve().parent.parent
LIVE_DB = ROOT / "data" / "sony_training.db"


def _copy_db(dst: Path) -> bool:
    if not LIVE_DB.exists():
        return False
    src = sqlite3.connect(str(LIVE_DB))
    out = sqlite3.connect(str(dst))
    src.backup(out)
    out.close()
    src.close()
    return True


@unittest.skipUnless(LIVE_DB.exists(), "需要先运行 python run.py daily 生成 data/sony_training.db")
class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.tmp_path = Path(self.tmp.name)
        self.db_path = self.tmp_path / "test.db"
        self.assertTrue(_copy_db(self.db_path))
        init_db(self.db_path)
        self.conn = connect(self.db_path)
        # Redirect all outputs into the temporary directory.
        self._old_outbox = settings.outbox_dir
        self._old_site = settings.site_dir
        settings.outbox_dir = self.tmp_path / "outbox"
        settings.outbox_dir.mkdir(parents=True, exist_ok=True)
        settings.site_dir = self.tmp_path / "site"
        settings.save_raw = False

    def tearDown(self):
        settings.outbox_dir = self._old_outbox
        settings.site_dir = self._old_site
        settings.save_raw = True
        self.conn.close()
        self.tmp.cleanup()

    def test_chart_data_complete(self):
        rows = self.conn.execute(
            "SELECT s.source AS source, s.code AS code, COUNT(*) n FROM chart_snapshots s JOIN chart_entries e ON e.snapshot_id=s.id "
            "GROUP BY s.source, s.code ORDER BY s.source, s.code"
        ).fetchall()
        keys = {(r["source"], r["code"]) for r in rows}
        for code in ("hot100", "hot_albums"):
            self.assertIn(("billboard_japan", code), keys)
        for code in ("js", "ja", "dis", "st", "cos", "coa"):
            self.assertIn(("oricon", code), keys)
        self.assertGreater(sum(r["n"] for r in rows), 300)
        top = self.conn.execute(
            "SELECT e.title, e.points, s.code FROM chart_entries e JOIN chart_snapshots s ON s.id=e.snapshot_id "
            "WHERE s.source='oricon' AND s.code='js' AND e.rank=1"
        ).fetchone()
        self.assertEqual(top["title"], "エトランス・フィーバー")
        self.assertEqual(top["points"], 776006.0)

    def test_events_dedup_and_sony(self):
        from app.events import rebuild_events, events_with_sources

        before = self.conn.execute("SELECT COUNT(*) n FROM events").fetchone()["n"]
        self.conn.execute("DELETE FROM event_articles")
        self.conn.execute("DELETE FROM events")
        n = rebuild_events(self.conn)
        self.conn.commit()
        self.assertGreaterEqual(n, 20)
        events = events_with_sources(self.conn, limit=500)
        self.assertEqual(len(events), n)
        sony = [e for e in events if e["is_sony"]]
        self.assertGreaterEqual(len(sony), 5)
        self.assertTrue(any("NINE BY NINE" in e["title"] for e in sony))
        self.assertTrue(all(e["sources"] for e in events))

    def test_signals_detected(self):
        from app.signals import rebuild_signals, signal_candidates

        rebuild_signals(self.conn)
        self.conn.commit()
        cands = signal_candidates(self.conn)
        self.assertGreater(len(cands), 10)
        kinds = {c["kind"] for c in cands}
        self.assertIn("physical_driven", kinds)
        self.assertIn("new_entry_top10", kinds)
        self.assertTrue(all(c["question"] for c in cands))

    def test_digest_editorial(self):
        max_issue = self.conn.execute("SELECT COALESCE(MAX(issue_no), 0) AS n FROM digests").fetchone()["n"]
        existing = self.conn.execute("SELECT issue_no FROM digests WHERE date='2026-12-29'").fetchone()
        expected_issue = int(existing["issue_no"]) if existing else int(max_issue) + 1
        p = digest.build_digest(self.conn, "2026-12-29", use_ai=False, fetch_bodies=False)
        self.assertEqual(p["generator"], "editorial")
        # Issue numbers now follow publication order, so the live DB may
        # already contain earlier issues (and a deleted/relabelled edition
        # must not leave a gap). The fixture checks the assigned number, not a
        # hard-coded "first ever issue" assumption.
        self.assertEqual(p["issue_no"], expected_issue)
        self.assertIn("エトランス", p["chart_signal"]["headline"])
        self.assertEqual(p["chart_signal"]["rank"], 1)
        self.assertTrue(any("合算单曲" in x["chart_short"] for x in p["chart_signal"]["presence"]))
        self.assertIn("=LOVE", p["sony_event"]["title_zh"])
        self.assertIn("Ado", p["industry_signal"]["title_zh"])
        self.assertEqual(p["jp_card"]["term"], "再生数")
        self.assertEqual(p["knowledge_card"]["id"], "k-l1-value-chain")
        self.assertEqual(p["practice"]["type"], "audience")
        self.assertGreaterEqual(len(p["sony_radar"]), 5)
        self.assertGreater(len(p["markdown"]), 2500)
        self.assertIn("## 01 / 榜单信号", p["markdown"])
        self.assertIn("daily_bet", p)
        self.assertTrue(p["daily_bet"]["question"])
        self.assertIn("daily_ssp", p)
        self.assertEqual([c["label"] for c in p["daily_ssp"]["columns"]], ["Song", "Story", "Proof"])
        self.assertIn("other_department", p)
        self.assertTrue(p["other_department"]["role"])
        self.assertTrue(p["other_department"]["question"])
        self.assertIn("map_position", p["sony_event"])
        self.assertTrue(p["sony_event"]["map_position"]["node_label"])
        self.assertTrue(p["industry_signal"].get("tieup_structure"))
        self.assertIn("yesterday_check", p)
        self.assertIn("reverse_brief", p)
        # Next-day: seed a one-sentence bet on the first day and verify it comes back.
        self.conn.execute(
            "INSERT INTO practice_log(date, kind, prompt, content, meta_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?) "
            "ON CONFLICT(date, kind) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at",
            ("2026-12-29", "bet", "q", "更可能是新曲承接", "{}", "2026-12-29T21:30:00+0800", "2026-12-29T21:30:00+0800"),
        )
        self.conn.commit()
        p2 = digest.build_digest(self.conn, "2026-12-30", use_ai=False, fetch_bodies=False)
        self.assertTrue(p2["yesterday_check"]["available"])
        self.assertTrue(p2["yesterday_check"]["has_answer"])
        self.assertIn("新曲承接", p2["yesterday_check"]["answer"])
        self.assertIn("question", p2["yesterday_check"])
        self.assertTrue((settings.outbox_dir / "2026-12-29.md").exists())
        row = self.conn.execute("SELECT date, payload_json FROM digests WHERE date='2026-12-29'").fetchone()
        self.assertEqual(json.loads(row["payload_json"])["title"], p["title"])

    def test_site_data_and_build(self):
        data = collect_site_data(self.conn)
        self.assertEqual(len(data["charts"]), 8)
        for chart in data["charts"]:
            self.assertGreater(len(chart["entries"]), 30)
            self.assertTrue(chart["key"])
            self.assertTrue(all(e["title"] for e in chart["entries"]))
        self.assertTrue(data["chart_training"]["available"])
        self.assertGreaterEqual(len(data["chart_training"]["cases"]), 4)
        for case in data["chart_training"]["cases"]:
            self.assertTrue(case["id"] and case["question"] and case["facts"] and case["rubric"])
            self.assertTrue(case["kind"].startswith("chartlab_"))
        guide = data["metric_guide"]
        items = {item["id"]: item for item in guide["items"]}
        self.assertGreaterEqual(len(items), 8)
        for item_id in ("completion_rate", "ticketing", "streaming", "sales", "live_attendance"):
            self.assertIn(item_id, items)
            item = items[item_id]
            self.assertTrue(item["summary"] and item["answer_template"] and item["public_sources"])
        self.assertEqual(items["completion_rate"]["status"], "gated")
        self.assertEqual(items["ticketing"]["status"], "partial")
        self.assertIn("完播", items["completion_rate"]["avoid"])
        self.assertIn("完売", items["ticketing"]["answer_template"])
        training = data["training"]
        for key in ("counterintuitive", "verb_frequency", "number_sense", "tone_gradient",
                    "verb_collocation", "term_watch", "weekly", "interview_tags"):
            self.assertIn(key, training)
        self.assertEqual(len(training["weekly"]["checklist"]), 8)
        self.assertEqual(len(training["weekly"]["intro25"]["questions"]), 3)
        self.assertEqual(len(training["weekly"]["observation"]["prompts"]), 3)
        self.assertTrue(training["number_sense"]["items"])
        self.assertTrue(training["tone_gradient"]["patterns"])
        self.assertTrue(training["verb_collocation"]["verb"])
        self.assertEqual(len(training["term_watch"]), 3)
        self.assertTrue(data["achievements"]["available"])
        self.assertEqual(data["achievements"]["summary"]["total_count"], 18)
        self.assertEqual(len(data["achievements"]["categories"]), 4)
        self.assertIn("学习时长", [c["label"] for c in data["achievements"]["categories"]])
        self.assertEqual(len(data["library"]["jp_terms"]), 70)
        self.assertEqual(len(data["library"]["knowledge_cards"]), 24)
        self.assertEqual(len(data["library"]["exercises"]), 15)
        self.assertGreaterEqual(len(data["library"]["references"]), 10)
        self.assertTrue(data["digest"])
        self.assertTrue(data["weekly"])
        self.assertTrue(data["prediction_ledger"]["available"])
        self.assertEqual(set(data["prediction_ledger"]) >= {"items", "callbacks", "due", "calibrations", "months"}, True)
        self.assertTrue(data["checkin_ledger"]["available"])
        self.assertEqual(len(data["checkin_ledger"]["last7"]), 7)
        self.assertEqual(len(data["checkin_ledger"]["calendar"]), 84)
        self.assertEqual(len(data["library"]["supply_chain"]), 8)
        self.assertTrue(any("map_position" in e for e in data["events"]))
        self.assertTrue(all(s["status"] == "ok" for s in data["sources"]))
        notifications = data["notifications"]
        self.assertGreaterEqual(len(notifications), 5)
        self.assertLessEqual(len(notifications), 12)
        self.assertTrue(all(n["title"] and n["url"] and n["published_at"] for n in notifications))
        self.assertTrue(all(n.get("music") and n.get("music_category") for n in notifications))
        self.assertTrue(all(n.get("one_line") for n in notifications))
        self.assertTrue(all(n.get("summary_generator") in ("ai", "rule") for n in notifications))
        self.assertFalse(any("WITH BOOKS" in n["title"] or "書籍チャート" in n["title"] or "5冊" in n["title"] for n in notifications))
        self.assertEqual([n["published_at"] for n in notifications], sorted([n["published_at"] for n in notifications], reverse=True))
        self.assertTrue(any(n["is_sony"] for n in notifications))
        site = build_site(self.conn)
        self.assertTrue((site / "index.html").exists())
        self.assertTrue((site / "assets" / "app.js").exists())
        self.assertTrue((site / "assets" / "styles.css").exists())
        self.assertTrue((site / "assets" / "data.js").read_text(encoding="utf-8").startswith("window.__SITE_DATA__ = "))
        parsed = json.loads((site / "data.json").read_text(encoding="utf-8"))
        self.assertEqual(len(parsed["charts"]), 8)
        self.assertIn("meta", parsed)
        self.assertEqual(parsed["meta"]["issue_no"], data["meta"]["issue_no"])
        self.assertGreaterEqual(parsed["meta"]["issue_no"], 1)

    def test_public_mode_strips_personal_data(self):
        # Seed personal data into the temporary database only.
        self.conn.execute(
            "INSERT INTO practice_log(date, kind, prompt, content, created_at, updated_at) VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(date, kind) DO UPDATE SET content=excluded.content",
            ("2026-12-29", "guess", "q", "SECRET_NOTE", "now", "now"),
        )
        self.conn.execute(
            "INSERT OR REPLACE INTO card_progress(card_type, card_id, status, updated_at) VALUES('jp','jp-ar','learned','now')"
        )
        secret_pred = predictions.create_prediction(self.conn, {
            "category": "other", "target": "SECRET_TARGET", "claim": "SECRET_PREDICTION",
            "confidence": 0.5, "basis": "SECRET_BASIS", "falsifiable_if": "SECRET_FALSIFIER",
            "counter_argument": "SECRET_COUNTER",
            "check_after": "2026-12-29", "sources": ["manual"],
            "horizons": [{"layer": "monthly", "source": "manual", "check_after": "2026-12-29"}],
        }, now=datetime(2026, 12, 29, 21, 0))
        checkins.check_in(self.conn, "2026-12-29", "SECRET_CHECKIN")
        coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="chartlab_metric",
            prompt="q",
            answer="SECRET_GRADE_ANSWER",
            use_ai=False,
        )
        self.conn.commit()
        built = digest.build_digest(self.conn, "2026-12-29", use_ai=False, fetch_bodies=False)
        self.assertTrue(any(x["claim"] == "SECRET_PREDICTION" for x in built["prediction_due"]))
        self.assertTrue(any(x["prediction_id"] == secret_pred["prediction_id"] for x in built["prediction_horizon_due"]))
        old_public = settings.public_site
        settings.public_site = True
        try:
            data = collect_site_data(self.conn)
            self.assertTrue(data["meta"]["public_mode"])
            self.assertEqual(data["practice_log"], [])
            self.assertEqual(data["answer_reviews"], [])
            self.assertTrue(data["metric_guide"]["items"])
            self.assertFalse(data["training"]["interview_tags"]["available"])
            self.assertFalse(data["achievements"]["available"])
            self.assertFalse(data["prediction_ledger"]["available"])
            self.assertEqual(data["prediction_ledger"]["items"], [])
            self.assertEqual(data["prediction_ledger"]["callbacks"], [])
            self.assertEqual(data["prediction_ledger"]["due"], [])
            self.assertFalse(data["checkin_ledger"]["available"])
            self.assertEqual(data["checkin_ledger"]["days"], [])
            self.assertEqual(data["digest"]["prediction_due"], [])
            self.assertEqual(data["digest"]["prediction_callbacks"], [])
            self.assertEqual(data["digest"]["prediction_horizon_due"], [])
            self.assertTrue(all(d["payload"].get("prediction_due") == [] for d in data["digests"]))
            self.assertEqual(data["progress"], {"jp": {}, "knowledge": {}})
            self.assertTrue(all(not t.get("learned") for t in data["library"]["jp_terms"]))
            self.assertTrue(all(not c.get("learned") for c in data["library"]["knowledge_cards"]))
            self.assertEqual(data["weekly"]["practice_stats"]["total"], 0)
            site = build_site(self.conn)
            blob = (site / "data.json").read_text(encoding="utf-8")
            self.assertNotIn("SECRET_NOTE", blob)
            self.assertNotIn("SECRET_PREDICTION", blob)
            self.assertNotIn("SECRET_TARGET", blob)
            self.assertNotIn("SECRET_CHECKIN", blob)
            self.assertNotIn("SECRET_GRADE_ANSWER", blob)
            self.assertIn('"public_mode":true', blob)
        finally:
            settings.public_site = old_public

    def test_weekly(self):
        w = weekly.build_weekly(self.conn, "2026-12-29", use_ai=False)
        self.assertEqual(w["week_key"], "2026-W53")
        self.assertIn("summary_zh", w)
        self.assertTrue(w["top_signals"])
        self.assertTrue(w["sony_moves"])
        self.assertIn("integration", w)
        self.assertIn("周", w["markdown"])
        self.assertIn("创刊周", w["summary_zh"])
        self.assertTrue(w["reverse_brief"]["available"])
        self.assertTrue(w["reverse_brief"]["event"]["title"])
        self.assertTrue(w["reverse_brief"]["template"])
        self.assertTrue(w["jp_scenario"]["available"])
        self.assertTrue(w["jp_scenario"]["title"])
        self.assertTrue(w["weekly_reject"]["available"])
        self.assertTrue(w["weekly_reject"]["title"])
        self.assertTrue((settings.outbox_dir / "weekly_2026-W53.md").exists())

    def test_push_render_and_dry_run(self):
        p = digest.build_digest(self.conn, "2026-12-29", use_ai=False, fetch_bodies=False)
        text = push.render_telegram_html(p)
        self.assertIn("企划训练场", text)
        self.assertIn("&lt;", push.render_telegram_html({"date": "x", "editorial": {"greeting": "<script>alert(1)</script>"}}))
        chunks = push.split_message("line\n" * 2000, limit=3800)
        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(len(c) <= 3800 for c in chunks))
        res = push.push_telegram(self.conn, p, dry_run=True)
        self.assertEqual(res[0]["status"], "skipped")
        n = self.conn.execute("SELECT COUNT(*) n FROM push_log WHERE channel='telegram'").fetchone()["n"]
        self.assertGreaterEqual(n, 1)

    def test_digest_prediction_due_and_receipt(self):
        due_pred = predictions.create_prediction(self.conn, {
            "category": "tie_up_effect", "target": "NoSignalDueTarget", "claim": "会有一条新的 tie-up 报道",
            "confidence": 0.55, "basis": "电台追加", "basis_tags": ["电台"],
            "falsifiable_if": "时间窗内没有任何 tie-up 报道", "counter_argument": "可能没有 tie-up，只是常规发售。",
            "check_after": "2026-12-29",
            "check_until": "2027-01-05", "sources": ["news"],
        }, now=datetime(2026, 12, 29, 21, 0))
        resolved_pred = predictions.create_prediction(self.conn, {
            "category": "release_push", "target": "ReceiptApiTarget", "claim": "新曲初动会高于上一作",
            "confidence": 0.6, "basis": "粉丝购买 / 实体", "basis_tags": ["粉丝购买/实体"],
            "falsifiable_if": "初动低于上一作", "counter_argument": "反方：首周粉丝购买可能提前透支后续热度。",
            "check_after": "2027-01-05", "sources": ["manual"],
        }, now=datetime(2026, 12, 29, 21, 0))
        predictions.resolve_prediction_manual(self.conn, resolved_pred["prediction_id"], {
            "status": "partial", "outcome_summary": "初动持平，但流媒体高于上一作",
            "difference": "高估了实体粉丝的追加购买", "next_time": "下一次把实体购买设为必要条件",
            "evidence_text": "周榜初动与发行方公告",
        }, today="2026-12-29")
        multi = predictions.create_prediction(self.conn, {
            "category": "chart_rank", "target": "MultiHorizon《Song》", "claim": "周榜前 20，月度流媒体继续向上",
            "confidence": 0.6, "basis": "电台追加", "basis_tags": ["电台"], "threshold": "rank <= 20",
            "falsifiable_if": "周榜未进前 20", "counter_argument": "反方：周榜可能被实体购买托住，但流媒体不持续。",
            "check_after": "2026-12-29", "sources": ["manual"],
            "horizons": [{"layer": "monthly", "source": "manual", "check_after": "2027-01-05"}],
        }, now=datetime(2026, 12, 29, 21, 0))
        predictions.resolve_prediction_manual(self.conn, multi["prediction_id"], {
            "status": "hit", "outcome_summary": "周榜进入前 20",
            "difference": "TikTok 与电台同时出现", "next_time": "继续观察月度层",
        }, today="2026-12-29")
        predictions.resolve_horizon_manual(self.conn, multi["prediction_id"], "monthly", {
            "status": "miss", "outcome_summary": "月度流媒体没有继续上升",
            "difference": "周榜先对、月度后错", "next_time": "下一注把月度层单独写清",
        }, today="2026-12-29")
        p = digest.build_digest(self.conn, "2026-12-29", use_ai=False, fetch_bodies=False)
        self.assertTrue(any(x["prediction_id"] == due_pred["prediction_id"] for x in p["prediction_due"]))
        self.assertTrue(any(c["prediction_id"] == resolved_pred["prediction_id"] and c["kind"] == "resolution" for c in p["prediction_callbacks"]))
        self.assertIn("预测回执", p["markdown"])
        self.assertIn("差异", p["markdown"])
        self.assertIn("下次可改", p["markdown"])
        self.assertIn("待到期待回执", p["markdown"])
        self.assertIn("#" + resolved_pred["prediction_id"], p["markdown"])
        self.assertTrue(any(str(c["kind"]).startswith("horizon_resolution:") for c in p["prediction_callbacks"]))
        self.assertIn("多尺度回执", p["markdown"])
        text = push.render_telegram_html(p)
        self.assertIn("预测回执", text)
        self.assertIn("多尺度追加回执", text)
        self.assertIn("已到期、等待回执", text)


if __name__ == "__main__":
    unittest.main()
