"""The hub's work index is a projection, never a separate command surface."""

import unittest
from dataclasses import replace
from types import SimpleNamespace

from server.codex import Identity, Scope
from server.control import Job, Lease
from server.desktop_pick import Picker
from server.media import key
from server.remote import Grant
from server.work import work_rows
from tests import test_inbox_http, test_preserved_http

OWNER, PHONE, A, B, THREAD, TASK = map(key, ("owner", "phone", "A", "B", "thread", "turn"))


class WorkRowsTests(unittest.TestCase):
    def setUp(self):
        self.grant = Grant(OWNER, PHONE, "device", 1)
        self.lease = Lease(self.grant, A, (), frozenset({"approve"}), float("inf"), 2**53)
        self.c = SimpleNamespace(
            owner=OWNER,
            channel="private-channel",
            temporary=self.lease,
            focus=replace(self.lease, project=B, trust=object()),
            active={},
            queue=[],
            paused=set(),
        )
        self.scope = Scope(Identity(OWNER, "test", "", ""), frozenset({THREAD}), frozenset({A, B}))
        turn = dict(id=TASK, thread=THREAD, project=A, state="running", number=2, updated=100)
        self.view = SimpleNamespace(
            manifest=dict(view=self.scope.stamp, tasks=[turn]), details={TASK: turn.copy()}
        )

    def job(self, project=A, mobile=False, **changes):
        spec = dict(principal=OWNER, project=project, latest=key("parent"))
        item = dict(
            mode="resume",
            state="waiting",
            created=100,
            updated=120,
            mobile=mobile,
            thread=THREAD,
            point=TASK,
            task=spec["latest"],
            id="private-handle",
            question={"id": "private-request"},
            text="private-text",
            prompt="private-prompt",
            title="private-title",
        )
        return Job(spec, self.lease if mobile else None, item | changes, self.c.channel)

    def read(self, mobile=True):
        return work_rows(
            self.c,
            self.scope,
            self.view,
            self.grant if mobile else None,
            set(self.scope.projects),
            Picker.latest(self.scope, self.view),
        )

    def test_only_minimal_fields_and_per_project_order_survive(self):
        self.c.active[A] = self.job()
        self.c.paused.update({A, B})
        self.c.queue = [
            self.job(mobile=True, state="queued", mode="fork", created=50),
            self.job(B, state="queued"),
            self.job(state="queued", mode="private-data", created=True),
            self.job(state="cancelled"),
        ]
        (row,) = self.read()
        self.assertEqual(
            row,
            dict(
                project=A,
                paused=True,
                active=dict(
                    mode="resume",
                    origin="control",
                    task=TASK,
                    updated=120,
                    created=100,
                    mobile=False,
                    state="waiting",
                ),
                queue=[dict(mode="fork", mobile=True, created=50), dict(mode="new", mobile=False, created=0)],
            ),
        )
        rows = {r["project"]: r for r in self.read(False)}
        self.assertEqual(
            rows,
            {
                A: row,
                B: dict(
                    project=B,
                    paused=True,
                    active=None,
                    queue=[dict(mode="resume", mobile=False, created=100)],
                ),
            },
        )
        self.c.queue[0].item.update(mode="new")
        self.assertEqual(row["queue"][0]["mode"], "fork")

    def test_link_needs_matching_current_and_visible_original_turn(self):
        job = self.c.active[A] = self.job()

        def task():
            return self.read()[0]["active"]["task"]

        self.assertEqual(task(), TASK)
        for turn in (self.view.details[TASK], self.view.manifest["tasks"][0]):
            original = turn.copy()
            for changes in (
                dict(id=key("other")),
                dict(archived=True),
                dict(state="done"),
                dict(project=B),
                dict(thread=key("another")),
            ):
                turn.update(changes)
                self.assertEqual(task(), "", changes)
                turn.clear()
                turn.update(original)
        self.view.manifest["tasks"].append(
            dict(self.view.details[TASK], number=3, id=key("later"), state="done")
        )
        self.assertEqual(task(), "")
        self.view.manifest["tasks"].pop()
        self.scope = replace(self.scope, threads=frozenset())
        self.assertEqual(task(), "")
        self.scope = replace(self.scope, threads=frozenset({THREAD}))
        job.item.update(point="", task=TASK)
        self.assertEqual(task(), "")
        job.item.update(point=TASK, mode="fork")
        self.assertEqual(task(), "")
        job.item.update(task="")
        job.spec.update(latest=TASK)
        self.assertEqual(task(), "")
        job.item.update(mode="attach", task=TASK)
        job.spec.update(task=key("different"))
        self.assertEqual(task(), "")
        job.spec.update(task=TASK)
        self.assertEqual(task(), TASK)
        self.view.details.clear()
        self.assertEqual(task(), "")

    def test_only_live_states_with_safe_timestamps_are_projected(self):
        job = self.c.active[A] = self.job(updated="private", created=-1)
        for state in ("starting", "running", "waiting", "stopping"):
            job.item.update(state=state)
            active = self.read()[0]["active"]
            self.assertEqual((active["state"], active["updated"], active["created"]), (state, 0, 0))
        for state in ("queued", "done", "interrupted", "failed", "private"):
            job.item.update(state=state)
            self.assertEqual(self.read(), [])

    def test_session_scope_and_job_ownership_are_bound(self):
        for job in (
            replace(self.job(), session="old"),
            replace(self.job(), revoked=True),
            replace(self.job(mobile=True), lease=None),
            replace(self.job(), lease=replace(self.lease)),
            replace(self.job(), attached_by=replace(self.lease)),
            replace(self.job(), lease=self.c.focus),
            replace(self.job(), spec=dict(project=A, principal=key("other-account"))),
        ):
            self.c.active[A] = job
            self.c.queue = [replace(job, item=dict(job.item, state="queued"))]
            self.assertEqual(self.read(False), [])
            self.assertEqual(self.read(), [])
        self.c.paused.add(A)
        self.scope = replace(self.scope, projects=frozenset({B}))
        self.assertEqual(self.read(False), [])
        self.scope = replace(self.scope, projects=frozenset({A}))
        self.view.manifest["warning"] = "stale"
        self.assertEqual(self.read(), [])
        self.view.manifest.update(warning="", view="old")
        self.assertEqual(self.read(False), [])

    def test_no_work_for_stale_other_or_trust_only_grants(self):
        self.c.paused.update({A, B})
        self.c.active[A] = self.job()
        for changes in (dict(device="tablet"), dict(version=2), dict(principal="other"), dict(mode="code")):
            self.grant = replace(self.lease.grant, **changes)
            self.assertEqual(self.read(), [])
        self.grant = self.lease.grant
        for lease in (
            None,
            replace(self.lease, trust=object()),
            replace(self.lease, rights=frozenset()),
            replace(self.lease, rights=frozenset({"unknown"})),
            replace(self.lease, until=0),
            replace(self.lease, deadline=0),
        ):
            self.c.temporary = lease
            self.assertEqual(self.read(), [])
            self.assertEqual(len(self.read(False)), 2)

    def test_one_queue_pass_and_one_board_pass_for_many_projects(self):
        class Once(list):
            def __iter__(self):
                if getattr(self, "seen", False):
                    raise AssertionError("Repeated scan")
                self.seen = True
                return super().__iter__()

        self.scope = replace(self.scope, projects=frozenset(key(str(i)) for i in range(2000)) | {A})
        self.c.paused.update(self.scope.projects)
        self.view.manifest["tasks"] = Once(self.view.manifest["tasks"])
        self.c.active[A] = self.job()
        self.c.queue = Once(self.job(pid, state="queued") for pid in sorted(self.scope.projects)[:36])
        rows = self.read(False)
        self.assertEqual(len(rows), 2001)
        self.assertEqual(sum(len(row["queue"]) for row in rows), 36)


class WorkHubHTTPTests(unittest.TestCase):
    """Synthetic Codex workers, local HTTP and a simulated second device."""

    def fixture(self, suite=test_preserved_http.PreservedHTTPTests):
        case = suite()
        self.addCleanup(case.doCleanups)
        case.setUp()
        return case

    def test_live_queue_changes_during_another_desktop_focus(self):
        c = self.fixture()
        c.prepare(desk=False)
        c.submit("private prompt")
        job = c.wait_for("waiting")
        c.call("pause", mobile=True, paused=True)
        pc = c.submit("private desktop prompt", queue=True, mobile=False)
        phone = c.submit("private phone prompt", queue=True)
        c.visit()
        hub = c.hub()
        self.assertEqual(hub["activeProject"], c.destination)
        (row,) = hub["work"]
        self.assertEqual(row["project"], c.source)
        self.assertTrue(row["paused"])
        self.assertEqual(
            row["active"],
            dict(
                mode="new",
                mobile=True,
                state="waiting",
                origin="control",
                task="",
                created=job["created"],
                updated=job["updated"],
            ),
        )
        self.assertEqual([j["mobile"] for j in row["queue"]], [False, True])
        self.assertEqual([i["action"] for i in hub["inbox"]], ["approve"])
        self.assertEqual(c.hub(False)["work"], [row])
        c.call("move", mobile=True, id=phone, direction="up")
        self.assertEqual(c.hub()["work"][0]["queue"], row["queue"][::-1])
        c.call(
            "respond", mobile=True, id=job["id"], request=job["question"]["id"], decision="decline", answer=""
        )
        c.wait_for("queued")
        self.assertIsNone(c.hub()["work"][0]["active"])
        for handle in (phone, pc):
            c.call("cancel", mobile=True, id=handle)
        self.assertEqual(c.hub()["work"], [dict(project=c.source, paused=True, active=None, queue=[])])
        c.call("pause", mobile=True, paused=False)
        self.assertEqual(c.hub()["work"], [])
        self.assertFalse(c.window.actions or c.away.actions)

    def test_trusted_project_and_expired_lease_never_show_local_jobs_to_phone(self):
        c = self.fixture()
        c.prepare(desk=False)
        for pid in (c.source, c.destination):
            c.call("pause", project=pid, paused=True)
            c.submit("private desktop prompt", project=pid, queue=True, mobile=False)
        self.assertEqual([row["project"] for row in c.hub()["work"]], [c.source])
        self.assertEqual(len(c.hub(False)["work"]), 2)
        with c.app.control.lock:
            c.app.control.temporary.deadline = 0
        self.assertEqual(c.hub()["work"], [])
        self.assertEqual(len(c.hub(False)["work"]), 2)

    def test_other_paired_device_cannot_observe_temporary_project(self):
        c = self.fixture()
        c.prepare(desk=False)
        c.call("pause", mobile=True, paused=True)
        self.assertTrue(c.hub()["work"])
        net = c.env.net.network
        tablet = net.peers[1]
        c.ok("/api/remote/approve", data=dict(account=c.scope.stamp, mode="device", device=tablet.id))
        c.env.net.network = replace(net, peers=(replace(c.peer, ip=tablet.ip), replace(tablet, ip=c.peer.ip)))
        c.reconnect()
        self.assertEqual(c.hub()["work"], [])
        self.assertTrue(c.hub(False)["work"])

    def test_terminal_and_background_are_not_jobs_until_explicitly_joined(self):
        for kind in ("terminal", "background"):
            with self.subTest(kind=kind):
                c = self.fixture(test_inbox_http.InboxHTTPTests)
                c.enable()
                if kind == "terminal":
                    c.terminal()
                    self.assertEqual(c.hub()["work"], [])
                    c.call("attach", mobile=True, task=c.task, confirm=True)
                else:
                    row, _ = c.background()
                    self.assertEqual(c.hub()["work"], [])
                    c.call("desktop/join", mobile=True, **c.action(row))
                c.wait_for("waiting")
                active = c.hub()["work"][0]["active"]
                self.assertEqual((active["origin"], active["mode"], active["task"]), (kind, "attach", c.task))
