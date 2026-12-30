"""Exercise collaboration on small synthetic boards. No account, devices or network required."""

import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

from server import backup
from server.assistant import project_issues
from server.collab import LIMIT, WRITES, Collab
from server.media import key
from server.remote import Grant, RemoteDenied
from tests.test_backup import FIRST, HIDDEN, PROJECT, SCOPE, SECOND, make_board, picture, rebuild, saved

RECT = dict(x=0.12, y=0.5, w=0.2, h=0.5)


class CollabTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.board = make_board(self.root / "source")
        self.one = picture(self.board, "navy")
        self.two = picture(self.board, "blue")
        self.phone = Grant(SCOPE.principal, "PRIVATE_DEVICE", "device", 1)
        remote = Mock()
        remote.info.return_value = dict(
            account=SCOPE.stamp,
            devices=[
                dict(id=self.phone.device, approved=True, name="PHONE_NAME", os="Demo"),
                dict(id="offline", approved=True, unavailable=True),
                dict(id="unknown", approved=False),
            ],
        )
        remote.approved_grant.return_value = self.phone
        remote.valid_grant.return_value = True
        self.app = SimpleNamespace(
            board=self.board, accounts=Mock(), remote=remote, stopping=threading.Event()
        )
        self.app.accounts.current.return_value = SCOPE
        self.collab = Collab(self.app, self.board.archive.path.parent)

    def request(self, op="status", *, grant=None, current=lambda: True, **data):
        scope = self.app.accounts.current()
        body = {} if op == "summary" else {"project": PROJECT}
        if op in WRITES:
            body["nonce"] = uuid4().hex
        return self.collab.act(op, body | data, scope, self.app.board.account(scope), grant, current)

    def enable(self):
        result = self.request("enable", device=self.phone.device, confirm=True, minutes=30)
        self.assertTrue(result["enabled"])
        self.assertEqual(result["remaining"], LIMIT)

    def write(self, **options):
        data = dict(image=self.one, task="", text="月面右移一点", rect=RECT)
        return self.request("note", **(data | options))

    def pick(self, image, kind="chosen", value=True, **options):
        return self.request("mark", image=image, kind=kind, value=value, **options)

    def test_local_close_checks_current_collaboration(self):
        self.enable()
        old = self.request()
        check = dict(expectedDevice=old["device"], expectedUntil=old["until"])
        for wrong in [dict(expectedDevice=old["device"]), check | dict(expectedDevice="other")]:
            with self.assertRaises(ValueError):
                self.request("disable", **wrong)
        self.assertTrue(self.request()["enabled"])
        with self.assertRaises(RemoteDenied):
            self.request("disable", grant=self.phone, **check)
        self.assertFalse(self.request("disable", **check)["enabled"])
        new = self.request("enable", device=self.phone.device, minutes=120, confirm=True)
        with self.assertRaises(ValueError):
            self.request("disable", **check)
        self.assertEqual(self.request()["until"], new["until"])

    def test_scoped_permissions_and_disconnection(self):
        self.assertEqual(len(self.request()["devices"]), 1)
        self.assertFalse(self.board.profiles.path.exists())
        with self.assertRaises(RemoteDenied):
            self.write(grant=self.phone)
        for device in ("offline", "unknown"):
            with self.assertRaises(RemoteDenied):
                self.request("enable", device=device, minutes=30, confirm=True)
        self.enable()
        with self.assertRaises(RemoteDenied):
            self.write(grant=replace(self.phone, device="other_device"))
        with self.assertRaises(RemoteDenied):
            self.request("disable", grant=self.phone)
        mobile = self.write(grant=self.phone)
        self.assertNotIn("PRIVATE_DEVICE", str(mobile))
        self.assertNotIn("PHONE_NAME", str(mobile))
        self.assertEqual(mobile["remaining"], LIMIT - 1)
        self.assertTrue(mobile["notes"][0]["mobile"])
        self.assertTrue(mobile["log"][0]["mobile"])
        self.assertEqual(mobile["notes"][0]["task"], FIRST)
        self.assertEqual(mobile["notes"][0]["rect"], RECT)
        self.assertEqual(self.request(known=mobile["rev"], grant=self.phone), {"same": True})
        self.assertEqual(self.request("summary", grant=self.phone)["projects"][0]["open"], 1)
        self.request("disable")
        readonly = self.request(grant=self.phone)
        self.assertFalse(readonly["notes"] or readonly["log"] or readonly["enabled"])
        self.assertEqual(self.request("summary", grant=self.phone)["projects"][0]["open"], 0)
        self.assertEqual(self.request()["notes"], mobile["notes"])

    def test_no_authorization_after_expiry_revocation_switch_or_restart(self):
        self.enable()
        self.collab.lease.deadline = 0
        with self.assertRaises(RemoteDenied):
            self.write(grant=self.phone)
        self.enable()
        self.app.remote.valid_grant.return_value = False
        self.collab.tick()
        self.app.remote.valid_grant.return_value = True
        self.assertFalse(self.request()["enabled"])
        self.enable()
        self.app.accounts.current.return_value = HIDDEN
        self.assertFalse(self.request("summary")["projects"])
        self.app.accounts.current.return_value = SCOPE
        self.assertFalse(self.request()["enabled"])
        self.enable()
        self.collab = Collab(self.app, self.board.archive.path.parent)
        self.assertFalse(self.request()["enabled"])
        self.enable()
        self.app.accounts.current.return_value = None
        self.collab.tick()
        self.assertIsNone(self.collab.lease)

    def test_storage_error_never_leaves_new_or_revoked_lease_active(self):
        with patch("server.collab._reader", side_effect=OSError), self.assertRaises(OSError):
            self.enable()
        self.assertIsNone(self.collab.lease)
        self.enable()
        with patch("server.collab._reader", side_effect=OSError), self.assertRaises(OSError):
            self.request("disable")
        self.assertIsNone(self.collab.lease)

    def test_duplicate_concurrent_delivery_and_last_permitted_retry(self):
        self.enable()
        self.collab.lease.remaining = 1
        nonce = str(uuid4())

        def submit(_):
            return self.write(grant=self.phone, nonce=nonce)

        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(submit, range(4)))
        self.assertEqual(len({r["rev"] for r in replies}), 1)
        self.assertEqual(replies[0]["remaining"], 0)
        self.assertEqual(len(replies[0]["notes"]), 1)
        self.assertEqual(len(replies[0]["log"]), 1)
        self.assertNotIn(nonce, str(replies))
        with self.assertRaises(ValueError):
            self.write(grant=self.phone, nonce=nonce, text="另一条意见")
        with self.assertRaises(ValueError):
            self.write(grant=self.phone)
        self.assertEqual(len(self.request()["notes"]), 1)

    def test_confirming_account_change_rolls_back_both_edit_and_log(self):
        self.enable()
        checks = iter([True, False])
        with self.assertRaises(RemoteDenied):
            self.write(grant=self.phone, current=lambda: next(checks))
        status = self.request()
        self.assertEqual(status["remaining"], LIMIT)
        self.assertFalse(status["notes"] or status["log"])
        self.assertEqual(len(self.write()["notes"]), 1)

    def test_validation_keeps_invalid_annotations_out_of_project(self):
        self.enable()
        for options in [
            dict(task=SECOND),
            dict(task=key("hidden")),
            dict(image=key("missing")),
            dict(rect=[]),
            dict(rect={**RECT, "x": True}),
            dict(rect={**RECT, "w": 0}),
            dict(rect={**RECT, "h": 0.6}),
            dict(rect={**RECT, "w": float("nan")}),
            dict(rect={**RECT, "extra": 0}),
            dict(image=""),
            dict(text=""),
            dict(text="界" * 801),
            dict(nonce="x"),
            dict(project=key("elsewhere")),
            dict(text="secret=example123"),
        ]:
            with self.subTest(options=options), self.assertRaises(ValueError):
                self.write(grant=self.phone, **options)
        self.assertEqual(self.request()["remaining"], LIMIT)
        self.assertEqual(self.request()["log"], [])
        self.assertEqual(len(self.write(image="", rect=None)["notes"]), 1)

    def test_mark_selected_version_exclusive_and_summary_has_no_notes(self):
        self.pick(self.one)
        self.pick(self.one, kind="liked")
        result = self.pick(self.two)
        self.assertCountEqual(
            result["marks"],
            [
                dict(image=self.one, liked=True, chosen=False),
                dict(image=self.two, liked=False, chosen=True),
            ],
        )
        self.write()
        summary = self.request("summary")
        self.assertEqual(result["marks"], summary["projects"][0]["marks"])
        self.assertNotIn("月面", str(summary))
        self.assertNotIn("PHONE_NAME", str(summary))
        self.assertEqual(len(self.pick(self.two, value=False)["marks"]), 1)
        self.board.archive.change(self.board.account(SCOPE), "remove", {"image": self.one})
        self.assertFalse(self.request()["marks"] or self.request()["notes"])
        self.assertEqual(self.request("summary")["projects"][0]["open"], 0)

    def test_issues_milestones_and_local_queue(self):
        self.enable()
        self.request("issue", task=FIRST, text="确认分辨率", grant=self.phone)
        (issue,) = project_issues(self.board.account(SCOPE), PROJECT)
        self.assertEqual(issue["text"], "确认分辨率")
        for resolved in (True, False):
            self.request("toggle", id=issue["id"], resolved=resolved, grant=self.phone)
            self.assertEqual(project_issues(self.board.account(SCOPE), PROJECT)[0]["resolved"], resolved)
        self.request("milestone", task=SECOND, note="初版", grant=self.phone)
        with self.assertRaises(ValueError):
            self.request("milestone", task=SECOND, note="替换", grant=self.phone)
        profile = self.board.account(SCOPE).manifest["projects"][0]["profile"]
        self.assertEqual(profile["milestones"][0]["note"], "初版")
        note = self.write(grant=self.phone, image="", rect=None)["notes"][0]
        with self.assertRaises(RemoteDenied):
            self.request("resolve", id=note["id"], done=True, grant=self.phone)
        for done in (True, False):
            result = self.request("resolve", id=note["id"], done=done)
            self.assertEqual(result["notes"][0]["done"], done)
            self.assertEqual(self.request("summary")["projects"][0]["open"], int(not done))

    def test_backup_merge_relinks_to_renumbered_images_without_access_or_receipts(self):
        self.enable()
        self.pick(self.two)
        self.pick(self.two, kind="liked")
        mobile = self.write(grant=self.phone, image=self.two)
        blob = BytesIO()
        result = backup.export(self.board, SCOPE, self.board.account(SCOPE), blob)
        self.assertEqual(result["version"], 2)
        self.assertEqual(result["counts"]["marks"], 1)
        self.assertEqual(result["counts"]["notes"], 1)
        for excluded in ("PHONE_NAME", "PRIVATE_DEVICE", mobile["log"][0]["id"]):
            self.assertNotIn(excluded.encode(), blob.getvalue())
        other = make_board(self.root / "dest")
        local = picture(other, "orange")
        picture(other, "green")
        self.app.board = other
        self.collab = Collab(self.app, other.archive.path.parent)
        self.pick(local)
        view = other.account(SCOPE)
        plan = backup.inspect(other, SCOPE, view, blob)
        backup.restore(other, SCOPE, view, blob, expected=plan)
        status = self.request()
        self.assertFalse(status["enabled"])
        self.assertEqual(len(status["log"]), 1)
        (note,) = status["notes"]
        self.assertNotEqual(note["image"], self.two)
        self.assertEqual(note["rect"], RECT)
        self.assertEqual(
            self.board.account(SCOPE).photos[self.two].full(),
            other.account(SCOPE).photos[note["image"]].full(),
        )
        self.assertCountEqual(
            status["marks"],
            [
                dict(image=local, liked=False, chosen=True),
                dict(image=note["image"], liked=True, chosen=False),
            ],
        )
        self.assertFalse(any(backup.inspect(other, SCOPE, other.account(SCOPE), blob)["added"].values()))
        self.assertEqual(len(saved(other)), 4)
        hidden = BytesIO()
        hidden_stats = backup.export(other, HIDDEN, other.account(HIDDEN), hidden)
        self.assertFalse(any(hidden_stats["counts"].values()))
        self.assertNotIn("月面右移一点".encode(), hidden.getvalue())

    def test_backup_rejects_mismatched_annotation_links_and_nonfinite_geometry(self):
        self.pick(self.one)
        self.write()
        blob = BytesIO()
        view = self.board.account(SCOPE)
        backup.export(self.board, SCOPE, view, blob)
        for mutate in (
            lambda d: d["notes"][0].update(image=key("hidden")),
            lambda d: d["notes"][0].update(task=SECOND),
            lambda d: d["notes"][0].update(rect={**RECT, "w": float("inf")}),
            lambda d: d["notes"][0].update(done=1),
            lambda d: d["marks"][0].update(image=key("hidden")),
            lambda d: d["marks"].append(dict(d["marks"][0], image=self.two)),
            lambda d: d.update(version=1),
        ):
            with self.assertRaises(backup.BackupError):
                backup.inspect(self.board, SCOPE, view, rebuild(blob, mutate=mutate))
