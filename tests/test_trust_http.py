"""Remembered desktop-only access on a loopback server with simulated devices and Codex."""

import json
import tempfile
import threading
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from server.accounts import Accounts
from server.power import Awake
from server.remote import Remote
from server.settings import MAX_TRUST, DesktopTrust, Settings
from tests import test_locked_http as locked
from tests.accounts_fixture import FakeCodex
from tests.fixture import STATIC
from tests.linked_fixture import TestApp
from tests.tail_fixture import DemoVerification
from tests.test_control_http import BASE
from tests.test_power import PowerFixture

DAY = 86_400_000


class TrustHTTPTests(unittest.TestCase):
    setUp = locked.LockedHTTPTests.setUp
    request = locked.LockedHTTPTests.request
    ok = locked.LockedHTTPTests.ok
    login_phone = locked.LockedHTTPTests.login_phone
    approve = locked.LockedHTTPTests.approve
    call = locked.LockedHTTPTests.call
    enable = locked.LockedHTTPTests.enable
    poll = locked.LockedHTTPTests.poll
    denied = locked.LockedHTTPTests.denied
    binding = locked.LockedHTTPTests.binding
    selection = locked.LockedHTTPTests.selection
    action = locked.LockedHTTPTests.action
    wait = locked.LockedHTTPTests.wait
    receipt = locked.LockedHTTPTests.receipt
    access = locked.LockedHTTPTests.access
    change = locked.LockedHTTPTests.change

    def another_project(self):
        return next(p["id"] for p in self.view.manifest["projects"] if p["id"] != self.project)

    def save_fields(self, days=30):
        return dict(device=self.peer.id, until=self.call()["until"], days=days, confirm=True)

    def save(self, days=30):
        self.enable()
        self.access()
        self.call("desktop/allow", **self.selection())
        return self.call("trust/save", **self.save_fields(days))["trust"]

    def expire(self):
        with self.app.control.lock:
            self.app.control.lease.deadline = 0
        self.assertFalse(self.call()["enabled"])

    def resume(self, rule, *, denied=False, mobile=True, **extra):
        # Renewing a lease deliberately has no active channel to authenticate against.
        fields = dict(project=self.project, id=rule["id"], nonce=uuid4().hex, confirm=True)
        code, data, _ = self.request(
            BASE + "trust/resume", data=fields | extra, headers=self.headers, **(self.phone if mobile else {})
        )
        if denied:
            self.assertIn(code, (400, 401, 403, 409))
            return
        self.assertEqual(code, 200, data.get("error"))
        self.channel = data["channel"]
        self.assertTrue(self.channel)
        self.assertTrue(data["enabled"] and data["resumed"])
        self.assertNotEqual(rule["id"], data["trust"]["id"])
        return data

    def connect(self):
        self.call("desktop/connect", mobile=True, **(self.binding() | dict(device="")))
        return self.wait(lambda row: row["state"] == "ready" and row["lockReady"])

    def reconnect(self):
        code, _, headers = self.request("/api/remote/connect", phone=True, data={"method": "device"})
        self.assertEqual(code, 200)
        self.phone["token"] = headers["Set-Cookie"]

    def restart(self):
        # Recreate both listeners, settings and the simulated account against the same temp files.
        self.env.close()
        identity = self.env.identity
        home = self.env.fixture.home
        identity.settings = Settings(identity.settings.path)
        identity.api = Accounts(home, identity.settings, factory=lambda: FakeCodex(identity))
        identity.api.check()
        self.scope = identity.api.current()
        self.headers = {"X-Orbit-View": self.scope.stamp}
        self.env.remote = Remote(identity.api, self.env.net, DemoVerification)
        self.app = self.env.app = TestApp(
            home,
            STATIC,
            0,
            accounts=identity.api,
            remote=self.env.remote,
            archive_dir=home.parent / "archive",
        )
        self.app.awake = Awake(PowerFixture())
        self.app.control.desktop.supported = True
        self.env.worker = threading.Thread(target=self.app.run, daemon=True)
        self.env.worker.start()
        self.assertEqual(self.ok("/api/remote/info")["approved"], 1)
        self.pc = self.call()["channel"]
        self.assertEqual(self.request("/api/board", **self.phone)[0], 401)
        self.reconnect()

    def test_pc_can_revoke_while_project_drive_is_offline(self):
        rule = self.save()
        self.expire()
        with patch.dict(self.view.roots, {self.project: None}):
            self.assertIsNone(self.call(mobile=True)["trust"])
            self.resume(rule, denied=True)
            self.assertEqual(self.call()["trust"], rule)
            self.call("trust/forget", id=rule["id"], confirm=True)
        self.assertIsNone(self.call()["trust"])

    def test_damaged_trust_does_not_expand_rights_or_remove_device_verification(self):
        self.save()
        prefs = self.app.remote.settings.path
        body = json.loads(prefs.read_text("utf8"))
        item = body["desktopTrust"][self.project]
        for invalid in (
            dict(extra=True),
            dict(id=""),
            dict(device="0" * 24),
            dict(mode="unknown"),
            dict(root=None),
            dict(rights=["execute", "new"]),
            dict(rights=["approve"]),
            dict(rights=["execute", "execute"]),
            dict(rights="execute"),
            dict(created=False),
            dict(until=item["created"] + 91 * DAY),
        ):
            with self.subTest(changes=invalid):
                body["desktopTrust"][self.project] = item | invalid
                prefs.write_text(json.dumps(body), "utf8")
                read = Settings(prefs)
                self.assertEqual(read.trusted(self.scope.principal), {})
                self.assertEqual(read.devices(self.scope.principal), body["devices"])

    def test_only_pc_can_save_exact_lease_with_both_desktop_permissions(self):
        self.assertIsNone(self.call()["trust"])
        self.denied("trust/save", mobile=False, **self.save_fields())
        self.enable()
        fields = self.save_fields()
        self.denied("trust/save", mobile=False, **fields)
        self.access()
        self.denied("trust/save", mobile=False, **fields)
        self.access(False)
        self.call("desktop/allow", **self.selection())
        self.denied("trust/save", mobile=False, **fields)
        self.access()
        self.denied("trust/save", **fields)
        for bad in (
            dict(device=""),
            dict(until=fields["until"] + 1),
            dict(project=self.another_project()),
            dict(days=1),
            dict(days=31),
            dict(days=True),
            dict(days="30"),
            dict(days=90.0),
            dict(confirm=1),
            dict(confirm=False),
            dict(rights=["execute"]),
            dict(channel=""),
        ):
            with self.subTest(bad=bad):
                self.denied("trust/save", mobile=False, **(fields | bad))
        self.assertIsNone(self.call(mobile=True)["trust"])
        saved = self.call("trust/save", **fields)
        rule = saved["trust"]
        self.assertEqual(set(rule), {"id", "project", "device", "rights", "until"})
        self.assertEqual((rule["project"], rule["device"]), (self.project, self.peer.id))
        self.assertEqual(rule["rights"], sorted(self.grant["rights"]))
        self.assertFalse(saved["resumed"])
        self.assertEqual(saved["until"], fields["until"])
        self.assertEqual(self.call(mobile=True)["trust"], rule | dict(device=""))
        self.denied("trust/save", mobile=False, **(fields | dict(days=90)))
        self.assertEqual(self.call()["trust"], rule)
        self.adapter.assert_not_called()

    def test_restart_keeps_only_an_inactive_policy_and_requires_fresh_phone_verification(self):
        rule = self.save(90)
        channel = self.channel
        persisted = json.loads(self.env.identity.settings.path.read_text(encoding="utf8"))
        item = persisted["desktopTrust"][self.project]
        self.assertEqual(set(item), {"id", "root", "device", "mode", "rights", "created", "until"})
        self.assertEqual(item["until"] - item["created"], 90 * DAY)
        self.assertEqual(item["until"], rule["until"])
        self.assertRegex(item["root"], "^[a-f0-9]{24}$")
        self.restart()
        phone = self.call(mobile=True)
        self.assertEqual(phone["trust"], rule | dict(device=""))
        self.assertFalse(phone["enabled"] or phone["resumed"] or phone["channel"])
        self.assertFalse(phone["desktop"]["lockAccess"] or phone["desktop"]["selectable"])
        self.denied("desktop/connect", **(self.binding() | dict(device="", channel=channel)))
        active = self.resume(rule)
        self.assertNotEqual(active["channel"], channel)
        self.assertTrue(active["desktop"]["lockAccess"] and active["desktop"]["selectable"])
        self.assertEqual(active["desktop"]["state"], "off")
        self.assertEqual(active["rights"], rule["rights"])
        self.assertEqual(active["trust"]["until"], rule["until"])
        self.assertLessEqual(active["until"] - active["serverTime"], 8 * 3600_000)
        self.assertGreater(active["until"], active["serverTime"])
        self.assertTrue(self.call()["resumed"])
        self.adapter.assert_not_called()

    def test_resume_is_scoped_to_device_project_and_single_active_lease(self):
        first = self.project
        rule = self.save()
        self.resume(rule, denied=True)
        self.denied("trust/end", id=rule["id"], confirm=True)
        self.expire()
        self.resume(rule, mobile=False, denied=True)
        for bad in (
            dict(id=""),
            dict(nonce=""),
            dict(project=self.another_project()),
            dict(confirm=False),
            dict(channel=self.channel),
            dict(rights=["execute"]),
            dict(minutes=480),
        ):
            with self.subTest(bad=bad):
                self.resume(rule, denied=True, **bad)
        self.project = self.another_project()
        self.assertIsNone(self.call(mobile=True)["trust"])
        other = self.save()
        self.resume(rule, denied=True, project=first)
        self.expire()
        self.resume(rule, project=first)
        self.resume(other, denied=True)
        self.assertEqual(self.call()["trust"], other)
        self.assertEqual(self.call()["other"], first)
        self.denied("trust/end", mobile=False, id=other["id"], confirm=True)
        self.call("trust/forget", id=other["id"], confirm=True)
        self.assertTrue(self.call(project=first)["resumed"])
        self.adapter.assert_not_called()

    def test_pc_can_end_a_manual_or_resumed_lease_without_erasing_trust(self):
        rule = self.save()
        end = dict(id=rule["id"], confirm=True)
        self.denied("trust/end", **end)
        self.denied("trust/end", mobile=False, id=rule["id"], confirm=False)
        self.denied("trust/end", mobile=False, **end, channel=self.channel)
        ended = self.call("trust/end", **end)
        self.assertFalse(ended["enabled"])
        self.assertEqual(ended["trust"], rule)
        self.denied("trust/end", mobile=False, **end)
        code, _, _ = self.request(
            BASE + "enable", data=self.grant | dict(project=self.project), headers=self.headers
        )
        self.assertIn(code, (400, 403, 409))
        renewed = self.resume(rule)["trust"]
        self.denied("trust/end", mobile=False, **end)
        self.call("trust/end", id=renewed["id"], confirm=True)
        phone = self.call(mobile=True)
        self.assertEqual(phone["trust"], renewed)
        self.assertFalse(phone["enabled"] or phone["resumed"])
        self.call("trust/forget", id=renewed["id"], confirm=True)
        self.enable()
        self.assertIsNone(self.call()["trust"])

    def test_end_retains_policy_but_stale_ids_channels_and_desktop_actions_stay_invalid(self):
        original = self.save()
        self.expire()
        active = self.resume(original)
        current = active["trust"]
        row = self.connect()
        end = dict(id=current["id"], confirm=True)
        self.denied("trust/end", id=original["id"], confirm=True)
        self.denied("trust/end", id=current["id"], confirm=False)
        self.denied("trust/forget", **end)
        ended = self.call("trust/end", mobile=True, **end)
        self.assertFalse(ended["enabled"] or ended["resumed"] or ended["channel"])
        self.assertEqual(ended["trust"], current)
        self.resume(original, denied=True)
        next_active = self.resume(current)
        self.assertNotEqual(self.channel, active["channel"])
        self.denied("trust/end", **end)
        self.denied("trust/end", channel=active["channel"], id=next_active["trust"]["id"], confirm=True)
        self.denied("trust/forget", mobile=False, **end)
        self.connect()
        self.denied("desktop/steer", **self.action(row, text="旧接管"))
        self.call("trust/forget", id=next_active["trust"]["id"], confirm=True)
        state = self.call(mobile=True)
        self.assertFalse(state["enabled"] or state["resumed"])
        self.assertIsNone(state["trust"])
        self.resume(next_active["trust"], denied=True)
        self.assertEqual(self.window.actions, [])

    def test_resumed_access_controls_only_the_original_desktop_conversation(self):
        rule = self.save()
        self.call("native/allow", **self.selection())
        self.expire()
        self.assertFalse(self.resume(rule)["live"]["nativeAllowed"])
        summary = self.call("summary", mobile=True)["projects"]
        self.assertEqual(len(summary), 1)
        self.assertTrue(summary[0]["trusted"] and summary[0]["enabled"])
        self.assertFalse(summary[0]["canExecute"])
        for mode, task in (("new", ""), ("resume", self.image["task"]), ("fork", self.image["task"])):
            body = self.fields | dict(mode=mode, task=task, project=self.project, channel=self.channel)
            code, _, _ = self.request(BASE + "preview", data=body, headers=self.headers, **self.phone)
            self.assertIn(code, (400, 401, 403, 409))
        self.denied("pause", paused=True)
        self.denied("native/add", task=self.task, text="临时留言", confirm=True)
        self.denied("attach", task=self.task, confirm=True)
        row = self.connect()
        self.assertFalse({"message", "probe", "join", "handoff", "branch"}.intersection(row["capabilities"]))
        for op, fields in (
            ("message", dict(text="留言")),
            ("probe", {}),
            ("join", {}),
            ("handoff", dict(text="交接", write=False)),
            ("branch", dict(text="分支", write=False)),
        ):
            self.denied("desktop/" + op, **self.action(row, **fields))
        self.call("desktop/steer", mobile=True, **self.action(row, text="核对当前进度"))
        row = self.receipt("confirmed")
        self.assertEqual(self.window.actions, [("steer", "核对当前进度")])
        self.call("desktop/disconnect", mobile=True, task=row["task"], confirm=True)
        state = self.call()
        self.assertFalse(state["jobs"] or state["paused"])
        self.assertTrue(state["resumed"])

    def test_saved_rights_cannot_expand_on_resume(self):
        self.grant["rights"] = ["execute"]
        rule = self.save()
        self.expire()
        self.assertEqual(self.resume(rule)["rights"], ["execute"])
        row = self.connect()
        self.assertIn("steer", row["capabilities"])
        self.denied("desktop/suspend", **self.action(row))
        self.change(**(self.window.selected | dict(approval="示例审批", request="one", steer=False)))
        changed = self.wait(lambda d: d["token"] != row["token"])
        self.denied("desktop/decide", **self.action(changed, request=changed["token"], decision="accept"))
        self.assertEqual(self.window.actions, [])

    def test_disabling_either_grant_or_phone_control_forgets_saved_policy(self):
        for op in ("desktop/locked", "desktop/allow", "disable"):
            with self.subTest(op=op):
                rule = self.save()
                self.call(op, **({} if op == "disable" else self.selection() | dict(allowed=False)))
                self.assertIsNone(self.call()["trust"])
                if self.call()["enabled"]:
                    self.expire()
                self.resume(rule, denied=True)

    def test_other_approved_device_cannot_see_or_resume_saved_policy(self):
        rule = self.save()
        self.expire()
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        self.assertIsNone(self.call(mobile=True)["trust"])
        self.assertFalse(self.call("summary", mobile=True)["projects"])
        self.resume(rule, denied=True)
        self.assertEqual(self.call()["trust"], rule)
        self.adapter.assert_not_called()

    def test_reapproving_or_revoking_device_forgets_its_project_bindings(self):
        for op in ("approve", "revoke"):
            with self.subTest(op=op):
                rule = self.save()
                self.expire()
                if op == "revoke":
                    self.ok("/api/remote/revoke", data={"device": self.peer.id})
                    self.assertIsNone(self.call()["trust"])
                self.ok(
                    "/api/remote/approve",
                    data=dict(account=self.scope.stamp, mode="device", device=self.peer.id),
                )
                self.reconnect()
                self.assertIsNone(self.call()["trust"])
                self.resume(rule, denied=True)

    def test_policy_expiry_caps_renewed_lease_and_blocks_further_renewal(self):
        rule = self.save()
        self.expire()
        with patch("time.time", return_value=rule["until"] / 1000 - 300):
            active = self.resume(rule)
            self.assertLessEqual(active["until"], rule["until"])
        with patch("time.time", return_value=rule["until"] / 1000 + 1):
            phone = self.call(mobile=True)
            self.assertFalse(phone["enabled"] or phone["resumed"])
            self.assertIsNone(phone["trust"])
            self.resume(active["trust"], denied=True)
        self.adapter.assert_not_called()

    def test_wrong_directory_identity_invalidates_only_this_project(self):
        rule = self.save()
        self.expire()
        # Simulate a saved checkout with the same project name but a different directory identity.
        settings = self.env.identity.settings
        owner = self.scope.principal
        actual = settings.trusted(owner)[self.project]
        settings.change_trust(owner, self.project, actual, replace(actual, root="0" * 24))
        self.resume(rule, denied=True)
        self.assertIsNone(self.call()["trust"])
        self.assertNotIn(self.project, settings.trusted(owner))
        self.assertEqual(settings.devices(owner), {self.peer.id: "device"})
        self.adapter.assert_not_called()

    def test_withdrawing_access_from_a_renewed_lease_stops_pending_reveal(self):
        rule = self.save()
        self.expire()
        renewed = self.resume(rule)["trust"]
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        self.call("desktop/connect", mobile=True, **(self.binding() | dict(device="")))
        row = self.wait(lambda d: "reveal" in d["capabilities"])
        self.window.release.clear()
        self.call("desktop/reveal", mobile=True, **self.action(row))
        self.assertTrue(self.window.invoked.wait(3))
        self.access(False)
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        state = self.call(mobile=True)
        self.assertFalse(state["enabled"] or state["resumed"])
        self.assertIsNone(state["trust"])
        self.resume(renewed, denied=True)
        self.assertEqual(self.window.actions, [])


class TrustSettingsTests(unittest.TestCase):
    def test_full_batch_survives_restart_and_one_project_can_be_revoked(self):
        with tempfile.TemporaryDirectory() as folder, patch("time.time", return_value=2):
            path = Path(folder) / "prefs.json"
            settings = Settings(path)
            owner, device = "a" * 24, "b" * 24
            settings.grant(owner, device, "device")
            rules = {
                f"{i:024x}": DesktopTrust(
                    f"{i:024x}",
                    device,
                    "device",
                    f"{i + 1:024x}",
                    ("execute", "approve", "interrupt"),
                    1,
                    1 + 90 * DAY,
                    automatic=True,
                    pin="c" * 24,
                )
                for i in range(MAX_TRUST)
            }
            settings.add_trust(owner, {}, rules)
            reopened = Settings(path)
            self.assertEqual(reopened.trusted(owner), rules)
            first = next(iter(rules))
            reopened.change_trust(owner, first, rules.pop(first))
            self.assertEqual(settings.trusted(owner), rules)
            self.assertEqual(settings.devices(owner), {device: "device"})

    def test_reject_unsupported_policy_data_and_enforce_limit(self):
        settings = Settings()
        owner, device = "1" * 24, "2" * 24
        settings.grant(owner, device, "device")
        data = dict(
            id="3" * 24,
            root="4" * 24,
            device=device,
            mode="device",
            rights=["execute"],
            created=1,
            until=1 + 30 * DAY,
        )
        devices = settings.devices(owner)
        for invalid in (
            dict(mode="chatgpt"),
            dict(rights=["approve"]),
            dict(rights=["execute", "execute"]),
            dict(rights=["execute", "unknown"]),
            dict(root="directory"),
            dict(until=1 + 31 * DAY),
            dict(channel="must not be stored"),
            dict(id=""),
        ):
            with self.subTest(invalid=invalid):
                self.assertIsNone(DesktopTrust.load(data | invalid, devices))
        rule = DesktopTrust.load(data, devices)
        self.assertIsNotNone(rule)
        with patch("time.time", return_value=2):
            for i in range(MAX_TRUST):
                settings.change_trust(owner, f"{i:024x}", None, replace(rule, id=f"{i:024x}"))
            with self.assertRaises(ValueError):
                settings.change_trust(owner, "f" * 24, None, rule)
            self.assertEqual(len(settings.trusted(owner)), MAX_TRUST)
            self.assertFalse(settings.trusted("e" * 24))
            settings.switch_owner("e" * 24)
            self.assertFalse(settings.trusted(owner))
