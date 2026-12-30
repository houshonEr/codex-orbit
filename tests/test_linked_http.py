"""Integration tests against real HTTP sockets and three independent kinds of access."""

import http.client
import json
import tempfile
import unittest
from pathlib import Path

from tests.linked_fixture import Linked
from tests.test_delta import apply


class LinkedAccessTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.env = Linked(Path(folder.name))
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]

    def request(self, path, *, data=None, phone=False, token=None, headers=None):
        server = self.app.outside if phone else self.app.local
        self.assertIsNotNone(server)
        host, port = server.server_address
        c = http.client.HTTPConnection(host, port, timeout=6)
        body = json.dumps(data) if data is not None else None
        h = {"Content-Type": "application/json", "X-Orbit": "1"}
        if token is not None:
            h["Cookie"] = token.split(";")[0]
        h.update(headers or {})
        c.request("GET" if body is None else "POST", path, body, headers=h)
        r = c.getresponse()
        b = r.read()
        headers = dict(r.headers)
        c.close()
        value = json.loads(b) if b and "application/json" in headers.get("Content-Type", "") else b
        return r.status, value, headers

    def ok(self, path, **params):
        code, value, _ = self.request(path, **params)
        self.assertEqual(
            code, 200, (path, code, value if isinstance(value, dict) and "error" in value else "")
        )
        return value

    def approve(self, mode="device"):
        info = self.ok("/api/remote/info")
        self.assertEqual(info["state"], "ready")
        self.assertFalse(info.get("url"))
        result = self.ok(
            "/api/remote/approve", data={"account": info["account"], "mode": mode, "device": self.peer.id}
        )
        self.assertIn("127.0.0.1", result["url"])
        self.assertTrue(result["qr"].startswith("data:image/png;base64,"))
        self.assertNotIn("#", result["url"])
        self.assertEqual(result["approved"], 1)
        self.assertTrue(self.app.outside.tailnet)
        self.assertNotEqual(self.app.outside.server_port, self.app.local.server_port)

    def login_phone(self):
        self.approve()
        code, data, headers = self.request("/api/remote/connect", phone=True, data={"method": "device"})
        self.assertEqual(code, 200)
        self.assertEqual(data["state"], "ready")
        return headers["Set-Cookie"]

    def test_external_access_minutes_belong_to_one_browser_only(self):
        first = dict(phone=True, token=self.login_phone())
        self.assertNotIn("sessionMinutes", self.ok("/api/info"))
        self.assertNotIn("sessionMinutes", self.ok("/api/info", phone=True))
        self.assertEqual(self.ok("/api/info", **first)["sessionMinutes"], 480)
        # Move only the disposable fixture's deadline. Do not change the system clock.
        sample = next(iter(self.app.remote._sessions.values()))
        sample.deadline -= (480 - 8) * 60
        before = sample.deadline
        code, _, headers = self.request("/api/remote/connect", phone=True, data={"method": "device"})
        self.assertEqual(code, 200)
        second = dict(phone=True, token=headers["Set-Cookie"])
        self.assertEqual(self.ok("/api/info", **second)["sessionMinutes"], 480)
        self.assertEqual(self.ok("/api/info", **first)["sessionMinutes"], 8)
        self.assertEqual(sample.deadline, before)
        sample.deadline -= 7 * 60
        self.assertEqual(self.ok("/api/info", **first)["sessionMinutes"], 1)
        sample.deadline = 0
        end = self.ok("/api/info", **first)
        self.assertEqual(end["role"], "guest")
        self.assertNotIn("sessionMinutes", end)
        self.assertEqual(self.ok("/api/info", **second)["sessionMinutes"], 480)
        self.ok("/api/logout", data={}, **second)
        self.assertNotIn("sessionMinutes", self.ok("/api/info", **second))

    def test_power_controls(self):
        self.assertEqual(self.request("/api/awake", data={"hours": True})[0], 400)
        self.assertTrue(self.ok("/api/awake", data={"hours": 4})["until"])
        self.assertTrue(self.ok("/api/info")["awake"]["until"])
        self.assertFalse(self.ok("/api/awake", data={"hours": 0})["until"])

    def test_local_private_link_is_scoped_and_grants_nothing(self):
        board = self.ok("/api/board")
        task = board["tasks"][0]
        path = "/api/mobile-link/" + task["id"]
        view = {"X-Orbit-View": board["view"]}
        self.assertEqual(self.request(path, headers=view)[0], 409)
        token = self.login_phone()
        target = self.ok("/api/remote/info")["url"] + "#task=" + task["id"]
        status, body, headers = self.request(path, headers=view)
        self.assertEqual(status, 200)
        self.assertEqual(body["url"], target)
        self.assertTrue(body["qr"].startswith("data:image/png;base64,"))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("Set-Cookie", headers)
        self.assertEqual(self.request(path, headers=view, phone=True, token=token)[0], 404)
        self.assertEqual(self.request(path)[0], 404)
        self.assertEqual(self.request(path, headers={"X-Orbit-View": "unrelated"})[0], 409)
        self.assertEqual(self.request("/api/computer" + path[4:], headers=view)[0], 404)
        self.assertEqual(self.request("/api/task/" + task["id"], phone=True)[0], 401)
        owner = {t["id"] for t in board["tasks"]}
        hidden = next(t["id"] for t in self.ok("/api/computer/board")["tasks"] if t["id"] not in owner)
        self.assertEqual(self.request("/api/mobile-link/" + hidden, headers=view)[0], 404)
        self.ok("/api/remote/revoke", data={"device": self.peer.id})
        self.assertEqual(self.request(path, headers=view)[0], 409)

    def test_mobile_delta_requires_a_current_matching_view_and_browser(self):
        token = self.login_phone()
        mobile = {"phone": True, "token": token}
        status, original, headers = self.request("/api/board", **mobile)
        self.assertEqual(status, 200)
        tag = headers["ETag"]
        view = original["view"]
        self.env.change("update")
        self.app.board.checked = -100
        known = {"If-None-Match": tag, "X-Orbit-Delta": "1", "X-Orbit-View": view}
        status, patch, reply = self.request("/api/board", headers=known, **mobile)
        self.assertEqual(status, 200)
        self.assertEqual(reply.get("X-Orbit-Delta"), "1")
        self.assertEqual(reply["Cache-Control"], "no-store")
        self.assertEqual(patch["base"], tag)
        self.assertNotIn("DO_NOT_EXPORT", str(patch))
        self.assertEqual(apply(original, patch), self.ok("/api/board", **mobile))
        for condition in (
            {"If-None-Match": tag},
            {"If-None-Match": tag, "X-Orbit-Delta": "1"},
            {**known, "If-None-Match": "unrelated"},
        ):
            code, data, result = self.request("/api/board", headers=condition, **mobile)
            self.assertEqual(code, 200)
            self.assertNotIn("X-Orbit-Delta", result)
            self.assertEqual(data, apply(original, patch))
        fresh = {**known, "If-None-Match": reply["ETag"]}
        self.assertEqual(self.request("/api/board", headers=fresh, **mobile)[0], 304)
        self.assertEqual(self.request("/api/board", headers=known, phone=True)[0], 401)
        self.env.change("bob")
        self.assertEqual(self.request("/api/board", headers=known)[0], 409)
        other = self.ok("/api/board", headers={"If-None-Match": tag, "X-Orbit-Delta": "1"})
        self.assertNotEqual(other["view"], view)
        self.assertNotIn("pieces", other)

    def test_desktop_account_and_all_history(self):
        self.assertIsNone(self.app.outside)
        info = self.ok("/api/info")
        self.assertEqual(info["account"]["state"], "ready")
        full = self.ok("/api/computer/board")
        board = self.ok("/api/board")
        self.assertEqual(len(full["tasks"]), 5)
        self.assertEqual(len(board["tasks"]), 2)
        self.assertEqual(board["view"], info["account"]["stamp"])
        self.assertEqual(self.request("/api/board", headers={"X-Orbit-View": "previous"})[0], 409)
        self.assertEqual(len(self.ok("/api/computer/search", data={"q": "雪松坐标"})), 1)
        self.assertEqual(self.request("/api/account/login", data={})[0], 409)
        self.assertEqual(self.request("/api/account/detach", data={})[0], 400)
        self.ok("/api/account/detach", data={"confirm": True})
        self.assertEqual(self.ok("/api/info")["account"]["state"], "unlinked")
        self.assertEqual(self.request("/api/board")[0], 401)
        self.assertEqual(len(self.ok("/api/computer/board")["tasks"]), 5)
        self.ok("/api/account/attach", data={})
        self.env.identity.api.check()
        self.assertEqual(len(self.ok("/api/board")["tasks"]), 2)
        self.env.change("bob")
        b = self.ok("/api/board")
        self.assertNotEqual(board["view"], b["view"])
        self.assertEqual(len(b["tasks"]), 3)
        self.assertEqual(self.ok("/api/search", data={"q": "雪松坐标"}), [])
        picture = next(t for t in board["tasks"] if t["cover"])
        self.assertEqual(self.request("/api/task/" + picture["id"])[0], 404)
        self.assertEqual(self.request("/api/image/" + picture["cover"]["id"])[0], 404)
        self.assertEqual(self.request("/api/computer/image/" + picture["cover"]["id"])[0], 200)
        self.assertEqual(self.request("/api/board", headers={"X-Orbit-View": board["view"]})[0], 409)

    def test_sso_start_cancel_success_no_credentials_in_status(self):
        self.env.change("logout")
        self.assertEqual(self.request("/api/board")[0], 401)
        self.assertEqual(self.request("/api/account/login", data={"mode": "token"})[0], 400)
        start = self.ok("/api/account/login", data={"mode": "device"})
        info = self.ok("/api/info")
        self.assertNotIn(start["code"], str(info))
        self.assertEqual(info["account"]["state"], "login")
        self.ok("/api/account/cancel", data={})
        self.env.identity.api.check()
        self.assertEqual(self.ok("/api/info")["account"]["state"], "signedOut")
        new = self.ok("/api/account/login", data={"mode": "browser"})
        self.assertTrue(new["url"].startswith("https://auth.openai.com/"))
        self.assertNotIn(new["url"], str(self.ok("/api/info")))
        self.env.change("success")
        self.assertEqual(self.ok("/api/info")["account"]["state"], "ready")
        self.assertEqual(len(self.ok("/api/board")["tasks"]), 2)

    def test_guest_requires_a_grant_and_own_browser_session(self):
        self.approve()
        self.assertEqual(self.request("/", phone=True)[0], 200)
        info = self.ok("/api/info", phone=True)
        self.assertEqual(info["role"], "guest")
        self.assertEqual(info["transport"], "tailnet")
        for k in ("account", "share", "addresses", "view"):
            self.assertNotIn(k, info)
        self.assertEqual(self.request("/api/board", phone=True)[0], 401)
        self.assertEqual(self.request("/api/computer/board", phone=True)[0], 401)
        self.assertEqual(self.request("/api/image/" + "a" * 24, phone=True)[0], 401)
        self.assertEqual(self.request("/api/pair", phone=True, data={"code": "111111"})[0], 401)
        self.assertEqual(self.request("/api/remote/connect", data={"method": "device"})[0], 404)
        self.assertEqual(
            self.request(
                "/api/remote/connect",
                phone=True,
                data={"method": "device"},
                headers={"Origin": "https://foreign.invalid"},
            )[0],
            403,
        )
        self.env.change("untrusted")
        self.assertEqual(self.request("/", phone=True)[0], 403)
        self.assertEqual(
            self.request("/api/info", phone=True, headers={"X-Forwarded-For": self.peer.ip})[0], 403
        )

    def test_verified_device_read_only_every_route(self):
        token = self.login_phone()
        m = {"phone": True, "token": token}
        info = self.ok("/api/info", **m)
        self.assertEqual(info["role"], "mobile")
        self.assertNotIn("account", info)
        self.assertNotIn("awake", info)
        tasks = self.ok("/api/board", **m)["tasks"]
        self.assertEqual(len(tasks), 2)
        task = next(t for t in tasks if t["cover"])
        detail = self.ok("/api/task/" + task["id"], **m)
        self.assertEqual(detail["id"], task["id"])
        self.assertTrue(
            self.ok("/api/image/" + task["cover"]["id"] + "?large=1", **m).startswith(b"\xff\xd8")
        )
        self.assertEqual(self.ok("/api/search", data={"q": "雪松坐标"}, **m), [task["id"]])
        for action in (
            "account/detach",
            "account/login",
            "stop",
            "awake",
            "share",
            "share/end",
            "remote/disable",
            "remote/approve",
            "remote/revoke",
            "computer/search",
        ):
            with self.subTest(action=action):
                self.assertEqual(self.request("/api/" + action, data={"confirm": True}, **m)[0], 404)
        for route in (
            "location/" + detail["artifacts"][0]["id"],
            "remote/info",
            "computer/board",
            "computer/task/" + task["id"],
        ):
            self.assertEqual(self.request("/api/" + route, **m)[0], 404)
        self.ok("/api/logout", data={}, **m)
        self.assertEqual(self.request("/api/board", **m)[0], 401)
        self.assertEqual(self.ok("/api/info", **m)["role"], "guest")
        self.ok("/api/remote/revoke", data={"device": self.peer.id})
        self.assertIsNone(self.app.outside)

    def test_strong_proof_cannot_be_bypassed(self):
        self.approve("chatgpt")
        self.assertEqual(self.request("/api/remote/connect", phone=True, data={"method": "device"})[0], 403)
        code, res, headers = self.request("/api/remote/connect", phone=True, data={"method": "chatgpt"})
        self.assertEqual((code, res["state"]), (200, "starting"))
        old = headers["Set-Cookie"]
        self.assertEqual(self.request("/api/board", phone=True, token=old)[0], 401)
        self.assertEqual(self.ok("/api/remote/poll", phone=True, data={})["state"], "expired")
        private = self.ok("/api/remote/poll", phone=True, data={}, token=old)
        self.assertEqual(private["state"], "waiting")
        self.assertNotIn(private["code"], str(self.ok("/api/remote/info")))
        resume = self.ok("/api/info", phone=True, token=old)
        self.assertTrue(resume["resumeVerification"])
        self.assertNotIn(private["code"], str(resume))
        self.assertNotIn("resumeVerification", self.ok("/api/info", phone=True))
        self.env.change("verified")
        _, data, headers = self.request("/api/remote/poll", phone=True, data={}, token=old)
        self.assertEqual(data["state"], "ready")
        self.assertEqual(self.request("/api/board", phone=True, token=old)[0], 401)
        valid = headers["Set-Cookie"]
        self.assertEqual(self.request("/api/board", phone=True, token=valid)[0], 200)
        self.assertNotIn("resumeVerification", self.ok("/api/info", phone=True, token=valid))
        for token, state in [(old, "expired"), (valid, "ready")]:
            _, result, extra = self.request("/api/remote/poll", phone=True, data={}, token=token)
            self.assertEqual(state, result["state"])
            self.assertNotIn("Set-Cookie", extra)
        self.env.change("logout")
        self.app.sync_remote()
        self.assertIsNone(self.app.outside)
        self.assertFalse(self.app.remote.enabled())

    def test_account_switch_and_immediate_remote_revocation(self):
        token = self.login_phone()
        self.assertEqual(self.request("/api/board", phone=True, token=token)[0], 200)
        self.env.change("bob")
        if self.app.outside:
            self.assertEqual(self.request("/api/board", phone=True, token=token)[0], 403)
        self.app.sync_remote()
        self.assertIsNone(self.app.outside)
        self.assertFalse(self.ok("/api/remote/info")["approved"])
        self.env.change("alice")
        self.app.sync_remote()
        self.assertIsNone(self.app.outside)
