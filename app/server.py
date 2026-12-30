"""Local web server: serves the built site and persists training logs."""

from __future__ import annotations

import json
import mimetypes
import threading
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from . import achievements, checkins, coaching, planning, predictions
from .config import settings
from .db import connect, init_db, now_iso
from .site_builder import build_site, collect_site_data

MAX_BODY = 2_500_000


class Handler(BaseHTTPRequestHandler):
    server_version = "AurFieldNotes/1.0"

    def log_message(self, fmt: str, *args) -> None:  # quieter console
        pass

    # ---------- helpers ----------
    def _send_bytes(self, data: bytes, content_type: str, status: int = 200, cache: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-cache" if not cache else "public, max-age=300")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, obj: object, status: int = 200) -> None:
        self._send_bytes(json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            raise ValueError("请求体为空或过大")
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return data

    # ---------- GET ----------
    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path == "/api/health":
            self._send_json({"ok": True, "time": now_iso()})
            return
        if path == "/api/achievements":
            conn = connect()
            try:
                self._send_json({"ok": True, "achievements": achievements.build_achievements(conn)})
            finally:
                conn.close()
            return
        if path == "/api/state":
            conn = connect()
            try:
                self._send_json({"ok": True, "data": collect_site_data(conn)})
            finally:
                conn.close()
            return
        if path == "/api/planning":
            conn = connect()
            try:
                self._send_json({
                    "ok": True,
                    "state": planning.load_state(conn),
                    "ai_enabled": planning.ai_available(),
                })
            finally:
                conn.close()
            return
        site = settings.site_dir
        if path in ("/", "/index.html"):
            rel = Path("index.html")
        else:
            rel = Path(path.lstrip("/"))
        try:
            target = (site / rel).resolve()
            if not str(target).startswith(str(site.resolve())) or not target.is_file():
                self._send_bytes(b"Not Found", "text/plain; charset=utf-8", 404)
                return
            ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            if target.suffix == ".js":
                ctype = "application/javascript; charset=utf-8"
            elif target.suffix in (".html", ".css", ".json", ".txt"):
                ctype = ctype.split(";")[0] + "; charset=utf-8"
            self._send_bytes(target.read_bytes(), ctype, 200)
        except Exception:
            self._send_bytes(b"Not Found", "text/plain; charset=utf-8", 404)

    # ---------- POST ----------
    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            data = self._read_json()
        except Exception as exc:  # noqa: BLE001
            self._send_json({"ok": False, "error": f"无效请求：{exc}"}, 400)
            return
        conn = connect()
        try:
            if path == "/api/planning":
                saved = planning.save_state(conn, data.get("state"))
                self._send_json({"ok": True, **saved, "ai_enabled": planning.ai_available()})
                return
            if path == "/api/planning/chat":
                if data.get("mode") == "event":
                    result = planning.naturalize_event(str(data.get("draft") or ""), data.get("context"))
                else:
                    result = planning.mentor_reply(str(data.get("message") or ""), data.get("context"))
                self._send_json({"ok": True, **result})
                return
            if path == "/api/practice":
                date_str = str(data.get("date") or settings.today().isoformat())
                kind = str(data.get("kind") or "").strip()[:80]
                content = str(data.get("content") or "")
                prompt = str(data.get("prompt") or "")[:1000]
                meta_raw = data.get("meta")
                meta_json = json.dumps(meta_raw, ensure_ascii=False) if isinstance(meta_raw, dict) else "{}"
                if not kind or len(content) > 30000:
                    raise ValueError("kind 为空或内容过长")
                try:
                    date.fromisoformat(date_str)
                except ValueError as exc:
                    raise ValueError("date 必须为 YYYY-MM-DD") from exc
                now = now_iso()
                conn.execute(
                    """
                    INSERT INTO practice_log(date, kind, prompt, content, meta_json, created_at, updated_at)
                    VALUES(?,?,?,?,?,?,?)
                    ON CONFLICT(date, kind) DO UPDATE SET prompt=excluded.prompt, content=excluded.content, meta_json=excluded.meta_json, updated_at=excluded.updated_at
                    """,
                    (date_str, kind, prompt, content, meta_json, now, now),
                )
                conn.commit()
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "date": date_str, "kind": kind, "saved_at": now})
                return
            if path == "/api/grade":
                review = coaching.grade_answer(
                    conn,
                    date=str(data.get("date") or settings.today().isoformat()),
                    kind=str(data.get("kind") or ""),
                    prompt=str(data.get("prompt") or ""),
                    answer=str(data.get("answer") or ""),
                    context=data.get("context") if isinstance(data.get("context"), dict) else {},
                    self_assessment=data.get("self_assessment") if isinstance(data.get("self_assessment"), dict) else None,
                    use_ai=bool(data.get("use_ai", True)),
                )
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "review": review})
                return
            if path == "/api/review_fix":
                review = coaching.save_fix(
                    conn,
                    review_id=data.get("id"),
                    fix_note=str(data.get("fix_note") or ""),
                )
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "review": review})
                return
            if path == "/api/review_fix_check":
                review = coaching.check_fix(
                    conn,
                    review_id=data.get("id"),
                    use_ai=bool(data.get("use_ai", True)),
                )
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "review": review})
                return
            if path == "/api/study_time":
                today_seconds = achievements.add_study_time(conn, data.get("seconds"))
                self._send_json({
                    "ok": True,
                    "today_seconds": today_seconds,
                    "achievements": achievements.build_achievements(conn),
                })
                return
            if path == "/api/progress":
                card_type = str(data.get("card_type") or "")
                card_id = str(data.get("card_id") or "")[:120]
                status = str(data.get("status") or "")
                if card_type not in ("jp", "knowledge", "exercise") or not card_id or status not in ("learned", "unlearned"):
                    raise ValueError("参数不合法")
                if status == "unlearned":
                    conn.execute("DELETE FROM card_progress WHERE card_type=? AND card_id=?", (card_type, card_id))
                else:
                    conn.execute(
                        "INSERT INTO card_progress(card_type, card_id, status, updated_at) VALUES(?,?,?,?) "
                        "ON CONFLICT(card_type, card_id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at",
                        (card_type, card_id, status, now_iso()),
                    )
                conn.commit()
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "card_type": card_type, "card_id": card_id, "status": status})
                return
            if path == "/api/predictions":
                created = predictions.create_prediction(conn, data)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "prediction": created})
                return
            if path == "/api/predictions/resolve":
                prediction_id = str(data.get("prediction_id") or "").strip()
                if not prediction_id:
                    raise ValueError("prediction_id 不能为空")
                resolved = predictions.resolve_prediction_manual(conn, prediction_id, data)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "prediction": resolved})
                return
            if path == "/api/predictions/scan":
                today = settings.today().isoformat()
                callbacks = predictions.scan_predictions(conn, today)
                due = predictions.open_due(conn, today)
                horizon_due = predictions.open_horizon_due(conn, today)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "date": today, "callbacks": len(callbacks), "due": len(due), "horizon_due": len(horizon_due)})
                return
            if path == "/api/predictions/resolve-horizon":
                prediction_id = str(data.get("prediction_id") or "").strip()
                layer = str(data.get("layer") or "").strip()
                if not prediction_id or not layer:
                    raise ValueError("prediction_id 与 layer 不能为空")
                resolved_h = predictions.resolve_horizon_manual(conn, prediction_id, layer, data)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "horizon": resolved_h})
                return
            if path == "/api/predictions/shadow":
                prediction_id = str(data.get("prediction_id") or "").strip()
                if not prediction_id:
                    raise ValueError("prediction_id 不能为空")
                use_ai = bool(data.get("use_ai", True))
                updated = predictions.generate_shadow(conn, prediction_id, use_ai=use_ai)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "prediction": updated})
                return
            if path == "/api/checkins":
                record = checkins.check_in(conn, None, str(data.get("note") or ""), source="manual")
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "checkin": record, "ledger": checkins.ledger(conn)})
                return
            if path == "/api/checkins/undo":
                removed = checkins.undo(conn, None)
                try:
                    build_site(conn)
                except Exception:
                    pass
                self._send_json({"ok": True, "removed": removed, "ledger": checkins.ledger(conn)})
                return
            self._send_json({"ok": False, "error": "Not Found"}, 404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, 400)
        except Exception as exc:  # noqa: BLE001
            self._send_json({"ok": False, "error": f"服务器错误：{exc}"}, 500)
        finally:
            conn.close()


def serve(port: int | None = None, host: str = "127.0.0.1", open_browser: bool = False) -> None:
    settings.ensure_dirs()
    init_db()
    conn = connect()
    try:
        build_site(conn)
    finally:
        conn.close()
    port = port or settings.site_port
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    url = f"http://{'127.0.0.1' if host in ('0.0.0.0', '::') else host}:{port}/"
    print("=" * 62)
    print("  企划训练场 · A&R Field Notes")
    print(f"  本地站点：{url}")
    print("  练习与『已掌握』进度会保存到 data/sony_training.db")
    print("  按 Ctrl+C 停止服务")
    print("=" * 62)
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止本地站点。")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    serve(open_browser=False)
