import gzip
import http.client
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from server.board import Board
from server.httpd import App
from server.media import Photo, safe_root
from server.pairing import Pairing, addresses
from server.source import connect, from_log
from server.text import clean, highlights, public_prompt
from tests.fixture import STATIC, Fixture, uid


class SourceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.f = Fixture(self.temp, count=1)
        self.board = Board(self.f.home)

    def test_actual_file_is_read_only(self):
        con = connect(self.f.db)
        with self.assertRaises(sqlite3.OperationalError):
            con.execute("DELETE FROM threads")
        con.close()
        before = self.f.db.read_bytes(), self.f.history.read_bytes()
        self.board.get()
        self.assertEqual(before, (self.f.db.read_bytes(), self.f.history.read_bytes()))

    def test_no_private_content_or_child_threads(self):
        snapshot = self.board.get()
        self.assertEqual(len(snapshot.manifest["tasks"]), 3)
        self.assertEqual(snapshot.manifest["threads"], 2)
        self.assertEqual(len(snapshot.manifest["projects"]), 2)
        public = json.dumps([snapshot.manifest, snapshot.details, snapshot.index])
        self.assertNotIn("DO_NOT_EXPORT", public)
        self.assertEqual(snapshot.manifest["mode"], "sqlite")
        self.assertNotIn("rollout", public)
        old = snapshot.search("雪松坐标")
        self.assertEqual(len(old), 1)
        self.assertEqual(snapshot.details[old[0]]["number"], 1)
        self.assertEqual(len(snapshot.search("星图工作室 chart.ts")), 1)
        self.assertEqual(snapshot.search("DO_NOT_EXPORT"), [])

    def test_activity_and_restarted_conversation(self):
        s = self.board.get()
        task = s.manifest["tasks"][0]
        self.assertEqual(task["state"], "running")
        self.assertEqual(task["number"], 2)
        self.assertEqual(task["thread"], s.manifest["tasks"][1]["thread"])
        self.assertEqual(task["messages"], 3)
        self.assertEqual(sum(task["activity"]), 5)
        tracks = s.details[task["id"]]["tracks"]
        self.assertEqual({k: sum(v) for k, v in tracks.items()}, {"notes": 3, "commands": 1, "patches": 1})
        self.assertEqual([sum(x) for x in zip(*tracks.values(), strict=True)], task["activity"])
        self.assertEqual(s.details[task["id"]]["result"], "")
        self.assertEqual(s.details[task["id"]]["notes"][1]["kind"], "question")
        self.f.update()
        self.board.checked = -100
        s2 = self.board.get()
        self.assertNotEqual(s2.etag, s.etag)
        self.assertIn("新进展已到达", s2.manifest["tasks"][0]["summary"])
        self.f.update(True)
        self.board.checked = -100
        s3 = self.board.get()
        self.assertNotEqual(s3.etag, s2.etag)
        self.assertEqual(s3.details[task["id"]]["state"], "done")
        self.assertIn("验证完成", s3.details[task["id"]]["result"])

    def test_status_changes_even_without_item_write(self):
        s = self.board.get()
        h = sqlite3.connect(self.f.history)
        h.execute("UPDATE thread_turns SET status='interrupted' WHERE turn_id=?", (self.f.running,))
        h.commit()
        h.close()
        self.board.checked = -100
        s2 = self.board.get()
        self.assertNotEqual(s.etag, s2.etag)
        self.assertEqual(s2.manifest["tasks"][0]["state"], "interrupted")

    def test_patch_stats(self):
        s = self.board.get()
        t = next(d for d in s.details.values() if "chart.ts" in str(d))
        self.assertEqual(t["files"], 1)
        self.assertEqual(t["added"], 4)
        self.assertEqual(t["removed"], 1)
        self.assertEqual(t["changes"][0]["kind"], "add")
        self.assertEqual(t["changes"][0]["edits"], 2)
        self.assertTrue(any("时间轴" in line for line in t["highlights"]))
        self.assertEqual([a["relative"] for a in t["artifacts"]], ["验收清单.md"])

    def test_legacy_project_assignment(self):
        g = {
            "thread-project-assignments": {self.f.main: {"projectId": "old-b"}},
            "app-server-project-id-by-legacy-project-id-by-host": {"local:test": {"old-b": "b"}},
        }
        (self.f.home / ".codex-global-state.json").write_text(json.dumps(g), encoding="utf-8")
        s = self.board.get()
        self.assertEqual(s.manifest["tasks"][0]["project"], s.manifest["projects"][1]["id"])

    def test_photo_whitelist_recode_and_invalidation(self):
        s = self.board.get()
        t = next(d for d in s.details.values() if d["images"])
        self.assertEqual(len(s.photos), 5)
        self.assertEqual(t["cover"]["role"], "result")
        p = s.photos[t["cover"]["id"]]
        for large in (False, True):
            self.assertTrue(p.read(large).startswith(b"\xff\xd8"))
        self.assertIsNone(Photo.find(str(self.f.extra / "external.webp"), self.f.work))
        self.assertIsNone(Photo.find("../星图-副本/external.webp", self.f.work))
        self.assertIsNone(Photo.find("https://invalid.invalid/test.png", self.f.work))
        self.assertIsNone(Photo.find("file://server/share/secret.jpg", self.f.work))
        self.assertIsNone(safe_root("//server/share"))
        self.assertIsNone(Photo.find(str(self.f.home / "auth.json"), self.f.work))
        hidden = self.f.work / ".git"
        hidden.mkdir()
        (hidden / "secret.png").write_bytes(b"bad")
        self.assertIsNone(Photo.find(str(hidden / "secret.png"), self.f.work))
        (self.f.work / "bad.jpg").write_bytes(b"<html>fake</html>")
        self.assertIsNone(Photo.find("bad.jpg", self.f.work).read(False))
        p.path.unlink()
        self.assertIsNone(p.read(False))

    def test_empty_data_busy_and_recovery(self):
        self.assertEqual(Board(self.temp / "absent").get().manifest["mode"], "missing")
        s = self.board.get()
        with patch.object(self.board.reader, "load", side_effect=sqlite3.OperationalError("busy")):
            self.board.checked = -100
            again = self.board.get()
            self.assertEqual(again.manifest["warning"], "busy")
            self.assertEqual(s.details, again.details)
        self.board.checked = -100
        self.assertNotIn("warning", self.board.get().manifest)

    def test_jsonl_fallback_and_partial_line(self):
        no_db = self.temp / "jsonl-home"
        (no_db / "sessions").mkdir(parents=True)
        sid = uid()
        f = no_db / "sessions" / f"rollout-2026-11-25T00-00-00-{sid}.jsonl"
        events = [{"type": "session_meta", "payload": {"id": sid, "source": "cli", "cwd": str(self.f.work)}}]
        for p in [
            {"type": "task_started", "turn_id": "t", "started_at": self.f.first},
            {"type": "user_message", "message": "部署本地界面"},
            {"type": "agent_message", "phase": "commentary", "message": "准备启动"},
            {"type": "exec_command_end", "aggregated_output": "DO_NOT_EXPORT"},
            {"type": "view_image_tool_call", "path": "terminal.webp"},
            {
                "type": "patch_apply_end",
                "success": True,
                "changes": {"test.txt": {"type": "add", "content": "hello"}},
            },
            {"type": "task_complete", "last_agent_message": "已经完成。", "completed_at": self.f.last},
        ]:
            events.append({"type": "event_msg", "payload": p})
        f.write_text(
            "\n".join(json.dumps(e) for e in events) + '\n{"type":"event_msg","payload":', encoding="utf8"
        )
        s = Board(no_db).get()
        self.assertEqual(s.manifest["mode"], "jsonl")
        task = s.manifest["tasks"][0]
        self.assertEqual(task["state"], "done")
        self.assertEqual(task["files"], 1)
        self.assertEqual(task["imageCount"], 1)
        self.assertNotIn("DO_NOT_EXPORT", str(s.details))
        self.assertEqual(s.details[task["id"]]["result"], "已经完成。")

    def test_paginated_jsonl_compatibility(self):
        events = [
            {"type": "task_started", "turn_id": "a", "started_at": self.f.first},
            {
                "type": "item_completed",
                "turn_id": "a",
                "item": {"type": "UserMessage", "content": [{"type": "text", "text": "测试"}]},
            },
            {
                "type": "item_completed",
                "turn_id": "a",
                "item": {
                    "type": "AgentMessage",
                    "phase": "final_answer",
                    "content": [{"type": "text", "text": "完成"}],
                },
            },
            {"type": "task_complete", "turn_id": "a", "completed_at": self.f.last},
        ]
        f = self.f.rollout
        f.write_text(
            "\n".join(json.dumps({"type": "event_msg", "payload": p}) for p in events), encoding="utf8"
        )
        result = from_log(f, str(self.f.work))[0]
        self.assertEqual(result.result, "完成")
        self.assertEqual(result.requests[0]["text"], "测试")

    def test_redaction_and_summary(self):
        for value in [
            "api_key=abcdefghijklmnop",
            "password: abcdefghijklmnop",
            "ghp_abcdefghijklmnop",
            "sk-proj-abcdefghijklmnop",
            "Bearer abcdefghijklmnop",
        ]:
            self.assertNotIn("abcdefghijklmnop", clean(value))
        self.assertNotIn("browser-complete", clean('::browser-complete{title="X"}'))
        points = highlights(
            "请查看以下文件。\n- [打开程序](D:/some.exe)\n- **导出**：修复图片无法导出的问题。\n42 项测试全部通过。"
        )
        self.assertNotIn("打开程序", str(points))
        self.assertIn("修复图片", str(points))
        self.assertEqual(
            highlights("你先看看效果是否满意。\n下一步我可以继续改进。\n已修复粘贴时丢失图片的问题。"),
            ["已修复粘贴时丢失图片的问题"],
        )

    def test_question_replies_and_attachment_header(self):
        text = "# Files mentioned by the user:\n## old.txt: C:/temp\n## My request:\n整理文件内容"
        self.assertEqual(public_prompt(text), "整理文件内容")
        text = '<send_user_message_question_reply>[{"questionItemId":"hidden","question":"选择格式？","answer":"图文"}]</send_user_message_question_reply>'
        self.assertEqual(public_prompt(text), "「选择格式？」\n图文")
        self.assertNotIn("hidden", public_prompt(text))


class AccessTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.f = Fixture(temp.name, 1)
        self.app = App(self.f.home, STATIC, 0)
        self.runner = threading.Thread(target=self.app.run, daemon=True)
        self.runner.start()

    def tearDown(self):
        self.app.stop()
        self.runner.join(5)

    def request(self, path, post=None, headers=None, lan=False, client=True):
        ip, port = (self.app.lan if lan else self.app.local).server_address
        conn = http.client.HTTPConnection(ip, port, timeout=6)
        body = json.dumps(post) if post is not None else None
        h = {"Content-Type": "application/json"}
        if client:
            h["X-Orbit"] = "1"
        conn.request("POST" if body is not None else "GET", path, body, {**h, **(headers or {})})
        response = conn.getresponse()
        data = response.read()
        conn.close()
        return response.status, data, dict(response.headers)

    def test_request_boundaries(self):
        self.assertIsNone(self.app.lan)
        for path in [
            "/../orbit.py",
            "/..%2f..%2fauth.json",
            "/auth.json",
            "/api/image/unknown",
            "/api/task/%00",
            "/api/location",
            "/api/stop",
        ]:
            self.assertEqual(self.request(path)[0], 404)
        self.assertEqual(self.request("/api/board", headers={"Host": "untrusted.invalid"})[0], 403)
        self.assertEqual(self.request("/api/board", headers={"Origin": "https://untrusted.invalid"})[0], 403)
        self.assertEqual(self.request("/api/share", {"ip": "0.0.0.0"})[0], 409)
        self.assertEqual(self.request("/api/stop", {}, client=False)[0], 403)
        status, raw, headers = self.request("/api/board")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
        self.assertEqual(self.request("/api/board", headers={"If-None-Match": headers["ETag"]})[0], 304)
        board = json.loads(raw)
        tid = board["tasks"][0]["id"]
        self.assertEqual(self.request("/api/task/" + tid)[0], 200)
        self.assertEqual(self.request("/api/task/" + "f" * 24)[0], 404)
        aid = next(iter(self.app.board.get().locations))
        _, raw, _ = self.request("/api/location/" + aid)
        self.assertEqual(Path(json.loads(raw)["path"]), (self.f.work / "验收清单.md").resolve())
        (self.f.work / "验收清单.md").unlink()
        self.assertEqual(self.request("/api/location/" + aid)[0], 404)

    def test_small_screen_transfers_preserve_the_access_boundary(self):
        zipped = {"Accept-Encoding": "br, gzip"}
        status, raw, headers = self.request("/api/board", headers=zipped)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(headers["Cache-Control"], "no-store")
        board = json.loads(gzip.decompress(raw))
        status, raw, headers = self.request("/api/board", headers={"Accept-Encoding": "gzip;q=0, br"})
        self.assertNotIn("Content-Encoding", headers)
        self.assertEqual(json.loads(raw), board)
        item = next(t for t in board["tasks"] if t["cover"])
        path = "/api/task/" + item["id"]
        _, raw, headers = self.request(path, headers=zipped)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(gzip.decompress(raw), self.request(path)[1])
        for variant, max_edge in (("tile", 272), ("cover", 740)):
            request = "/api/image/" + item["cover"]["id"] + "?" + variant + "=1"
            status, raw, headers = self.request(request)
            self.assertEqual(status, 200)
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(headers["Content-Type"], "image/webp")
            with Image.open(BytesIO(raw)) as photo:
                self.assertLessEqual(max(photo.size), max_edge)
                self.assertFalse(photo.getexif())

    def test_public_asset_variants_and_gzip(self):
        builds = list((STATIC / "assets").glob("*.js"))
        if not builds:
            self.skipTest("requires npm run build")
        script = max(builds, key=lambda path: path.stat().st_size)
        path = "/assets/" + script.name
        status, raw, headers = self.request(path, headers={"Accept-Encoding": "gzip"})
        self.assertEqual(status, 200)
        self.assertEqual(gzip.decompress(raw), script.read_bytes())
        self.assertIn("immutable", headers["Cache-Control"])
        self.assertEqual(
            self.request(path, headers={"Accept-Encoding": "gzip", "If-None-Match": headers["ETag"]})[0],
            304,
        )
        self.assertEqual(self.request(path, headers={"If-None-Match": headers["ETag"]})[0], 200)
        self.assertLess(len(self.request("/orbit.webp?compact=1")[1]), len(self.request("/orbit.webp")[1]))
        self.assertEqual(self.request("/")[2]["Cache-Control"], "no-cache")

    def test_one_time_expiry_and_attempt_limit(self):
        q = Pairing()
        s = q.begin("192.168.0.100", 43127)
        self.assertTrue(s["qr"].startswith("data:image/png;base64,"))
        self.assertIsNotNone(q.grant(q.secret))
        self.assertIsNone(q.grant(s["pin"]))
        s = q.begin("192.168.0.100", 43127)
        for _ in range(6):
            q.grant("notvalid")
        self.assertIsNone(q.grant(s["pin"]))
        s = q.begin("192.168.0.100", 43127)
        with patch("server.pairing.time.time", return_value=time.time() + 301):
            self.assertIsNone(q.grant(s["pin"]))
        with patch("server.pairing.time.time", return_value=time.time() + 28801):
            self.assertEqual(q.info()["paired"], 0)

    def test_private_interface_pairing(self):
        if not addresses():
            self.skipTest("No private interface")
        ip = addresses()[0]
        _, raw, _ = self.request("/api/share", {"ip": ip})
        share = json.loads(raw)
        self.assertEqual(self.request("/api/board", lan=True)[0], 401)
        self.assertEqual(self.request("/api/image/" + "0" * 24, lan=True)[0], 401)
        self.assertNotIn("pin", self.request("/api/info", lan=True)[1].decode())
        status, _, headers = self.request("/api/pair", {"code": share["pin"]}, lan=True)
        self.assertEqual(status, 200)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        self.assertEqual(self.request("/api/pair", {"code": share["pin"]}, lan=True)[0], 401)
        h = {"Cookie": headers["Set-Cookie"].split(";")[0]}
        self.assertEqual(self.request("/api/board", headers=h, lan=True)[0], 200)
        aid = next(iter(self.app.board.get().locations))
        self.assertEqual(self.request("/api/location/" + aid, headers=h, lan=True)[0], 404)
        self.assertEqual(self.request("/api/stop", {}, headers=h, lan=True)[0], 404)
        self.assertEqual(self.request("/api/share", {}, headers=h, lan=True)[0], 404)
        self.assertEqual(self.request("/api/logout", {}, headers=h, lan=True)[0], 200)
        self.assertEqual(self.request("/api/board", headers=h, lan=True)[0], 401)
        self.assertEqual(self.request("/api/share/end", {})[0], 200)
        self.assertIsNone(self.app.lan)


if __name__ == "__main__":
    unittest.main()
