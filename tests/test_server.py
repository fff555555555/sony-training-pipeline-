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

    def test_state_endpoint(self):
        with urllib.request.urlopen(self._url("/api/state"), timeout=15) as r:
            data = json.loads(r.read().decode("utf-8"))
        self.assertTrue(data["ok"])
        self.assertEqual(len(data["data"]["charts"]), 8)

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


if __name__ == "__main__":
    unittest.main()
