import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

from app.config import settings
from app.db import connect, init_db
from app.server import Handler
from app.site_builder import build_site

ROOT = Path(__file__).resolve().parent.parent
LIVE_DB = ROOT / "data" / "sony_training.db"


@unittest.skipUnless(LIVE_DB.exists(), "需要先运行 python run.py daily 生成 data/sony_training.db")
class ServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.tmp_path = Path(self.tmp.name)
        self.db_path = self.tmp_path / "test.db"
        src = sqlite3.connect(str(LIVE_DB))
        dst = sqlite3.connect(str(self.db_path))
        src.backup(dst)
        dst.close()
        src.close()
        init_db(self.db_path)
        self._old_db, self._old_site = settings.db_path, settings.site_dir
        settings.db_path = self.db_path
        settings.site_dir = self.tmp_path / "site"
        conn = connect()
        build_site(conn)
        conn.close()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)
        settings.db_path = self._old_db
        settings.site_dir = self._old_site
        self.tmp.cleanup()

    def _url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def _post(self, path, payload):
        req = urllib.request.Request(
            self._url(path), data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read().decode("utf-8"))

    def test_static_and_health(self):
        with urllib.request.urlopen(self._url("/"), timeout=10) as r:
            self.assertEqual(r.status, 200)
            self.assertIn("企划训练场", r.read().decode("utf-8"))
        with urllib.request.urlopen(self._url("/assets/styles.css"), timeout=10) as r:
            self.assertEqual(r.status, 200)
            self.assertIn("--accent", r.read().decode("utf-8"))
        with urllib.request.urlopen(self._url("/api/health"), timeout=10) as r:
            data = json.loads(r.read().decode("utf-8"))
            self.assertTrue(data["ok"])
        with urllib.request.urlopen(self._url("/api/achievements"), timeout=10) as r:
            data = json.loads(r.read().decode("utf-8"))
            self.assertTrue(data["ok"])
            self.assertTrue(data["achievements"]["available"])
            self.assertEqual(data["achievements"]["summary"]["total_count"], 18)
        status, data = self._post("/api/study_time", {"seconds": 30})
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertIn("achievements", data)
        self.assertGreaterEqual(data["achievements"]["summary"]["total_study_seconds"], 30)

    def test_state_endpoint(self):
        with urllib.request.urlopen(self._url("/api/state"), timeout=15) as r:
            data = json.loads(r.read().decode("utf-8"))
        self.assertTrue(data["ok"])
        self.assertEqual(len(data["data"]["charts"]), 8)
        self.assertIn("achievements", data["data"])
        self.assertEqual(len(data["data"]["achievements"]["categories"]), 4)

    def test_planning_static_assets_are_built(self):
        with urllib.request.urlopen(self._url("/"), timeout=10) as r:
            html = r.read().decode("utf-8")
        self.assertIn("assets/planning.css", html)
        for name in ("planning.css", "planning.js", "planning-engine.js", "planning-sources.js"):
            with urllib.request.urlopen(self._url("/assets/" + name), timeout=10) as r:
                self.assertEqual(r.status, 200)
                self.assertGreater(len(r.read()), 1000)

    def test_practice_persistence(self):
        status, data = self._post("/api/practice", {"date": "2000-02-02", "kind": "test_note", "prompt": "p", "content": "我的判断", "meta": {"event_url": "https://example.com/x", "source": "test"}})
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        conn = connect()
        row = conn.execute("SELECT content, meta_json FROM practice_log WHERE date='2000-02-02' AND kind='test_note'").fetchone()
        conn.close()
        self.assertEqual(row["content"], "我的判断")
        self.assertEqual(json.loads(row["meta_json"])["event_url"], "https://example.com/x")
        # Bad payloads are rejected
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/api/practice", {"date": "not-a-date", "kind": "x", "content": "y"})
        self.assertEqual(ctx.exception.code, 400)
        ctx.exception.close()

    def test_grade_endpoint(self):
        status, data = self._post(
            "/api/grade",
            {
                "date": "2000-02-03",
                "kind": "chartlab_metric",
                "prompt": "口径题",
                "answer": "单曲榜是 776,006 枚，流媒体是 11,294,483 回；口径不同，不能直接相加。我不确定，需要验证。",
                "self_assessment": {
                    "checks": {"evidence": True, "logic": False, "decision": False, "calibration": True},
                    "focus": "logic",
                    "note": "证据够，但因果还没写完整。",
                },
                "use_ai": False,
            },
        )
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        review = data["review"]
        self.assertEqual(review["generator"], "rule")
        self.assertEqual(review["self_assessment"]["focus"], "logic")
        self.assertEqual(
            set(review["result"]["dimensions"]),
            {"evidence", "logic", "decision", "calibration"},
        )
        conn = connect()
        row = conn.execute(
            "SELECT answer, self_assessment_json FROM answer_reviews WHERE date=? AND kind=?",
            ("2000-02-03", "chartlab_metric"),
        ).fetchone()
        conn.close()
        self.assertIn("776,006", row["answer"])
        self.assertEqual(json.loads(row["self_assessment_json"])["focus"], "logic")
        status, fixed = self._post(
            "/api/review_fix",
            {
                "id": review["id"],
                "fix_note": "我原来把实体销量和流媒体播放当成同一口径；更准确的一句是：两者单位不同，不能直接相加。",
            },
        )
        self.assertEqual(status, 200)
        self.assertTrue(fixed["ok"])
        self.assertIn("不能直接相加", fixed["review"]["fix_note"])
        self.assertTrue(fixed["review"]["fixed_at"])
        status, checked = self._post(
            "/api/review_fix_check",
            {"id": review["id"], "use_ai": False},
        )
        self.assertEqual(status, 200)
        self.assertFalse(checked["review"]["fix_check"]["available"])
        self.assertIn("暂不可用", checked["review"]["fix_check"]["message"])
        conn = connect()
        row = conn.execute(
            "SELECT fix_note, answer, fix_check_json FROM answer_reviews WHERE id=?",
            (review["id"],),
        ).fetchone()
        conn.close()
        self.assertIn("不能直接相加", row["fix_note"])
        self.assertIn("776,006", row["answer"])
        self.assertFalse(json.loads(row["fix_check_json"])["available"])

    def test_progress_persistence(self):
        status, data = self._post("/api/progress", {"card_type": "jp", "card_id": "jp-ar", "status": "learned"})
        self.assertEqual(status, 200)
        conn = connect()
        row = conn.execute("SELECT status FROM card_progress WHERE card_type='jp' AND card_id='jp-ar'").fetchone()
        self.assertEqual(row["status"], "learned")
        conn.close()
        status, data = self._post("/api/progress", {"card_type": "jp", "card_id": "jp-ar", "status": "unlearned"})
        self.assertEqual(status, 200)
        conn = connect()
        row = conn.execute("SELECT status FROM card_progress WHERE card_type='jp' AND card_id='jp-ar'").fetchone()
        conn.close()
        self.assertIsNone(row)

    def test_prediction_api_create_receipt_and_ledger(self):
        conn = connect()
        conn.execute("DELETE FROM prediction_callbacks")
        conn.execute("DELETE FROM prediction_horizons")
        conn.execute("DELETE FROM predictions")
        conn.commit()
        conn.close()
        payload = {
            "category": "release_push", "target": "API《Test Song》", "claim": "首周进入流媒体前 50",
            "direction": "up", "threshold": "", "confidence": 0.6, "basis": "粉丝购买 / 实体 + 短视频",
            "basis_tags": ["粉丝购买/实体", "TikTok/短视频"],
            "falsifiable_if": "未进入前 50", "counter_argument": "反方：实体购买强不代表流媒体会上升。",
            "check_after": "2027-01-05", "sources": ["manual"],
        }
        status, created = self._post("/api/predictions", payload)
        self.assertEqual(status, 200)
        self.assertTrue(created["ok"])
        pid = created["prediction"]["prediction_id"]
        self.assertEqual(pid, settings.today().isoformat() + "-001")
        # A receipt without difference / next_time is rejected, not silently stored.
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/api/predictions/resolve", {
                "prediction_id": pid, "status": "partial", "outcome_summary": "实际进了前 70",
                "difference": "", "next_time": "",
            })
        self.assertEqual(ctx.exception.code, 400)
        ctx.exception.close()
        status, resolved = self._post("/api/predictions/resolve", {
            "prediction_id": pid, "status": "partial", "outcome_summary": "实际第 70 位，未进前 50",
            "difference": "把实体购买当成了流媒体播放的同步信号", "next_time": "下一次把实体与流媒体分开设条件",
            "evidence_text": "周榜第 70 位",
        })
        self.assertEqual(status, 200)
        self.assertEqual(resolved["prediction"]["status"], "partial")
        self.assertEqual(len(resolved["prediction"]["followups"]), 3)
        self.assertTrue(resolved["prediction"]["difference"])
        with urllib.request.urlopen(self._url("/api/state"), timeout=15) as r:
            data = json.loads(r.read().decode("utf-8"))["data"]
        ledger = data["prediction_ledger"]
        self.assertTrue(ledger["available"])
        self.assertEqual(ledger["items"][0]["prediction_id"], pid)
        self.assertEqual(ledger["callbacks"][0]["kind"], "resolution")
        self.assertEqual(ledger["stats"]["eligible"], 1)
        self.assertEqual(ledger["stats"]["partial"], 1)

    def test_prediction_shadow_and_horizon_api(self):
        conn = connect()
        conn.execute("DELETE FROM prediction_callbacks")
        conn.execute("DELETE FROM prediction_horizons")
        conn.execute("DELETE FROM predictions")
        conn.commit()
        conn.close()
        payload = {
            "category": "label_action", "target": "API Horizon Target", "claim": "半年内不会出现第二弹",
            "confidence": 0.7, "basis": "SNS 热度，无官方后续", "basis_tags": ["其他"],
            "falsifiable_if": "半年内出现第二弹", "counter_argument": "反方：第一弹可能只是单次企划，不一定续作。",
            "check_after": "2027-01-05", "sources": ["manual"],
            "stance": "reverse", "basis_grade": "D", "generate_shadow": False,
            "horizons": [{"layer": "monthly", "source": "manual", "check_after": "2027-02-05", "check_until": "2027-02-12"}],
        }
        status, created = self._post("/api/predictions", payload)
        self.assertEqual(status, 200)
        pid = created["prediction"]["prediction_id"]
        self.assertEqual([h["layer"] for h in created["prediction"]["horizons"]], ["monthly"])
        status, shadowed = self._post("/api/predictions/shadow", {"prediction_id": pid, "use_ai": False})
        self.assertEqual(status, 200)
        self.assertEqual(shadowed["prediction"]["shadow"]["generator"], "rule")
        self.assertIn("相反立场", shadowed["prediction"]["shadow"]["opposite_claim"])
        status, primary = self._post("/api/predictions/resolve", {
            "prediction_id": pid, "status": "miss", "outcome_summary": "第二弹出现",
            "difference": "把 SNS 热度当成官方证据", "next_time": "把官方公告设为必要条件",
            "evidence_grade": "A",
        })
        self.assertEqual(status, 200)
        status, horizon = self._post("/api/predictions/resolve-horizon", {
            "prediction_id": pid, "layer": "monthly", "status": "hit",
            "outcome_summary": "月度层面没有第二弹", "difference": "周榜判断与月度事实相反",
            "next_time": "下一注把月度层单独写清", "evidence_grade": "B",
        })
        self.assertEqual(status, 200)
        self.assertEqual(horizon["horizon"]["status"], "hit")
        with urllib.request.urlopen(self._url("/api/state"), timeout=15) as r:
            ledger = json.loads(r.read().decode("utf-8"))["data"]["prediction_ledger"]
        item = next(p for p in ledger["items"] if p["prediction_id"] == pid)
        self.assertEqual(item["status"], "miss")
        self.assertEqual({h["layer"]: h["status"] for h in item["horizons"]}, {"monthly": "hit"})
        kinds = {c["kind"] for c in ledger["callbacks"]}
        self.assertIn("horizon_resolution:monthly", kinds)
        cal = ledger["calibrations"]["all"]
        self.assertEqual(cal["stats"]["eligible"], 1)
        self.assertEqual(cal["by_stance"][0]["key"], "reverse")
        self.assertEqual(cal["shadow"]["n"], 1)
        self.assertEqual(cal["shadow"]["shadow_adjusted_hit_rate"], 1.0)

    def test_checkin_api_and_history_ledger(self):
        conn = connect()
        conn.execute("DELETE FROM checkins")
        conn.commit()
        conn.close()
        status, first = self._post("/api/checkins", {"note": "第一条打卡"})
        self.assertEqual(status, 200)
        self.assertTrue(first["ok"])
        self.assertTrue(first["ledger"]["checked_today"])
        self.assertEqual(first["ledger"]["current_streak"], 1)
        self.assertEqual(first["ledger"]["days"][0]["note"], "第一条打卡")
        checked_at = first["checkin"]["checked_at"]
        status, second = self._post("/api/checkins", {"note": "更新后的打卡备注"})
        self.assertEqual(status, 200)
        self.assertEqual(second["checkin"]["checked_at"], checked_at)
        self.assertEqual(second["ledger"]["days"][0]["note"], "更新后的打卡备注")
        self.assertEqual(second["ledger"]["total"], 1)
        with urllib.request.urlopen(self._url("/api/state"), timeout=15) as r:
            data = json.loads(r.read().decode("utf-8"))["data"]
        self.assertTrue(data["checkin_ledger"]["available"])
        self.assertEqual(data["checkin_ledger"]["days"][0]["note"], "更新后的打卡备注")
        self.assertEqual(len(data["checkin_ledger"]["calendar"]), 84)
        status, undone = self._post("/api/checkins/undo", {})
        self.assertEqual(status, 200)
        self.assertTrue(undone["ok"])
        self.assertFalse(undone["ledger"]["checked_today"])
        self.assertEqual(undone["ledger"]["total"], 0)

    def test_planning_state_and_chat_fallback(self):
        with urllib.request.urlopen(self._url("/api/planning"), timeout=10) as r:
            initial = json.loads(r.read().decode("utf-8"))
        self.assertTrue(initial["ok"])
        self.assertIn("ai_enabled", initial)
        state = {
            "meta": {"updatedAt": "2026-12-30T00:00:00.000Z", "revision": 1},
            "profile": {"directionId": "release", "roleId": "ar", "levelId": "starter", "weeklyHours": 5},
            "tasks": [{"id": "task-api-1", "title": "API 保存测试"}],
        }
        status, saved = self._post("/api/planning", {"state": state})
        self.assertEqual(status, 200)
        self.assertTrue(saved["ok"])
        with urllib.request.urlopen(self._url("/api/planning"), timeout=10) as r:
            loaded = json.loads(r.read().decode("utf-8"))
        self.assertEqual(loaded["state"]["tasks"][0]["title"], "API 保存测试")
        state["meta"]["revision"] = 2
        state["tasks"][0]["title"] = "第二次保存"
        self._post("/api/planning", {"state": state})
        with urllib.request.urlopen(self._url("/api/planning"), timeout=10) as r:
            loaded = json.loads(r.read().decode("utf-8"))
        self.assertEqual(loaded["state"]["meta"]["revision"], 2)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/api/planning", {"state": []})
        self.assertEqual(ctx.exception.code, 400)
        ctx.exception.close()
        old_enabled, old_key = settings.ai_enabled, settings.ai_api_key
        try:
            settings.ai_enabled = False
            status, chat = self._post("/api/planning/chat", {"message": "下一步做什么？", "context": {"profile": {}}})
            status_event, event = self._post(
                "/api/planning/chat",
                {"mode": "event", "draft": "【客户 · 佐藤】首版提前到 2027-01-06 21:00。", "context": {"profile": {}}},
            )
        finally:
            settings.ai_enabled, settings.ai_api_key = old_enabled, old_key
        self.assertEqual(status, 200)
        self.assertTrue(chat["ok"])
        self.assertFalse(chat["used_ai"])
        self.assertIsNone(chat["reply"])
        self.assertEqual(status_event, 200)
        self.assertTrue(event["ok"])
        self.assertFalse(event["used_ai"])
        self.assertIsNone(event["reply"])


if __name__ == "__main__":
    unittest.main()
