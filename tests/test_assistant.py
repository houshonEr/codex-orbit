"""Phase summaries and issue state. All task and identity sources here are synthetic."""

import io
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server.assistant import Phase, assistant, change_issue
from server.board import Snapshot
from server.profiles import Profiles
from server.reports import Report
from tests import test_linked_http
from tests.linked_fixture import Linked
from tests.showcase import SKY, populate

DAY = 86400000
NOW = 1900000000000


def project_view():
    def turn(tid, age, state="done", project="p"):
        return dict(
            project=project,
            id=tid,
            title=f"星图 {tid}",
            state=state,
            updated=NOW - age,
            changes=[{"name": "map.svg"}],
            added=2,
            removed=0,
            digest=dict(changes=["已绘制亮星", f"已添加说明 {tid}"], verification=["校验通过"], pending=[]),
        )

    tasks = [
        turn("current", 0, "running"),
        turn("day", DAY),
        turn("prev", 2 * DAY),
        turn("failed", 2 * DAY + 1, "failed"),
        turn("pause", 7 * DAY, "interrupted"),
        turn("other", 9, "failed", "q"),
    ]
    tasks[0].update(
        news=dict(kind="question"),
        notes=[dict(text="要保留短线吗？", time=NOW - 5000)],
        brief=dict(stage="绘制刻度"),
        plan=[dict(text="对比照片", status="pending")],
    )
    tasks[0]["digest"]["pending"] = ["要保留短线吗？"]
    tasks[1]["digest"]["pending"] = ["仍需核对比例尺"]
    tasks[2]["digest"]["pending"] = ["背景颜色待定"]
    tasks[2]["changes"] = [{"name": "a.svg"}, {"name": "b.svg"}]
    items = [
        dict(project="p", task="day", role="result"),
        dict(project="p", task="prev", role="input"),
        dict(project="p", task="prev", role="result"),
        dict(project="p", task="failed", role="result"),
    ]
    for i, item in enumerate(items):
        item["id"] = str(i)
    projects = [dict(id="p", name="星图"), dict(id="q", name="其它")]
    manifest = dict(projects=projects, tasks=tasks, archive=dict(items=items))
    return Snapshot(manifest, {task["id"]: task for task in tasks}, {}, {})


class PhaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "sample.sqlite"
        self.store = Profiles(self.path)
        self.view = project_view()
        now = patch("server.assistant.time.time", return_value=NOW / 1000)
        now.start()
        self.addCleanup(now.stop)

    def test_rolling_intervals_do_not_overlap(self):
        summary = assistant(self.view, "p", "1")
        self.assertEqual(
            summary["stats"],
            dict(
                total=2,
                done=1,
                running=1,
                files=1,
                versions=1,
                marks=0,
                failed=0,
                interrupted=0,
            ),
        )
        self.assertEqual(
            summary["previous"],
            dict(
                total=1,
                done=1,
                running=0,
                files=2,
                versions=1,
                marks=0,
                failed=0,
                interrupted=0,
            ),
        )
        self.assertIn("绘制刻度", summary["summary"])
        self.assertEqual(len(summary["verification"]), 1)
        self.assertEqual({item["task"] for item in summary["changes"]}, {"current", "day"})
        self.assertEqual(
            [i["kind"] for i in summary["issues"]],
            ["question", "failed", "interrupted", "pending", "pending"],
        )
        self.assertEqual(
            [p["text"] for p in summary["next"]],
            ["待答复 · 要保留短线吗？", "计划待办 · 对比照片", "仍需核对比例尺"],
        )
        self.assertEqual(assistant(self.view, "p", "7")["stats"]["total"], 5)
        self.assertIsNone(assistant(self.view, "p", "all")["previous"])
        self.assertEqual(assistant(self.view, "p", "milestones")["stats"]["total"], 0)
        report = Report(self.view, "p", "1", files=False, images=False)
        self.assertEqual(phase_ids := set(report.tasks), {"current", "day"})
        self.assertTrue(all(i["task"] in phase_ids for i in report.phase.selected_issues))
        self.assertNotIn("背景颜色待定", report.html())
        with self.assertRaises(ValueError):
            Phase(self.view, "p", "0")

    def test_automatic_decision_uses_stable_reference_not_task_text(self):
        original = assistant(self.view, "p", "all")["issues"][0]
        change_issue(self.store, self.view, dict(project="p", op="resolve", id=original["id"]))
        self.assertNotIn(original["text"].encode(), self.store.path.read_bytes())
        saved = Profiles(self.path).project(self.view)
        self.assertTrue(assistant(saved, "p", "all")["issues"][-1]["resolved"])
        self.assertNotIn(original["text"], str(assistant(saved, "p", "all")["next"]))
        self.view.details["current"]["notes"][0]["time"] = NOW
        new = assistant(saved, "p", "all")["issues"][0]
        self.assertNotEqual(original["id"], new["id"])
        self.assertFalse(new["resolved"])
        with self.assertRaises(ValueError):
            change_issue(self.store, saved, dict(project="p", op="reopen", id=original["id"]))

    def test_migration_does_not_reveal_hidden_annotations(self):
        self.store.path.parent.mkdir()
        with closing(sqlite3.connect(self.store.path)) as db, db:
            db.execute(
                "CREATE TABLE milestones(project TEXT, task TEXT, note TEXT, created INTEGER, PRIMARY KEY(project,task))"
            )
            db.execute("INSERT INTO milestones VALUES ('p','day','阶段一',1)")
        change_issue(self.store, self.view, dict(project="p", op="add", text="保留草图", task="day"))
        saved = self.store.project(self.view)
        self.assertEqual(Phase(saved, "p", "milestones").marks, {"day": "阶段一"})
        self.assertIn("保留草图", str(assistant(saved, "p", "all")))
        self.assertNotIn("保留草图", saved.encoded.decode())
        limited = project_view()
        del limited.details["day"]
        limited.manifest["tasks"] = [t for t in limited.manifest["tasks"] if t["id"] != "day"]
        restricted = self.store.project(limited)
        self.assertNotIn("保留草图", str(assistant(restricted, "p", "all")))
        self.assertNotIn("issueRev", restricted.manifest["projects"][0])
        separate = Profiles(self.path.with_name("second.sqlite")).project(self.view)
        self.assertNotIn("保留草图", str(assistant(separate, "p", "all")))


class AssistantHTTPTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.env = Linked(root, archive_dir=root / "archive", prepare=populate)
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        board = self.ok("/api/board")
        self.pid = next(project["id"] for project in board["projects"] if project["name"] == SKY)
        self.tid = next(task["id"] for task in board["tasks"] if task["project"] == self.pid)
        self.other = next(task for task in board["tasks"] if task["project"] != self.pid)
        self.header = {"X-Orbit-View": board["view"]}
        self.url = "/api/project/" + self.pid
        self.summary = self.url + "/assistant?range=7"

    def post(self, op, **kwargs):
        return self.request(
            "/api/project/issue",
            headers=self.header,
            data=dict(project=self.pid, op=op, **kwargs),
        )[0]

    def report(self, period, fmt, issues):
        return self.ok(
            self.url
            + "/report?view="
            + self.header["X-Orbit-View"]
            + f"&format={fmt}&range={period}&images=0&files=0&issues={issues}"
        )

    def test_actual_digests_and_sources(self):
        result = self.ok(self.summary)
        self.assertEqual(result["stats"]["total"], 6)
        self.assertEqual(result["stats"]["running"], 1)
        self.assertIn("手机", str(result["issues"]))
        self.assertIn("星图", str(result["changes"]))
        self.assertIn("测试", str(result["verification"]))
        self.assertNotIn(self.other["title"], str(result))
        self.assertNotIn(str(self.env.fixture.home), str(result))
        self.assertEqual(self.request(self.url + "/assistant?range=wrong")[0], 400)
        self.assertEqual(self.request(self.url + "/assistant?range=7&range=1")[0], 400)
        self.assertEqual(self.request("/api/project/" + "f" * 24 + "/assistant")[0], 404)

    def test_manual_issue_lifecycle_and_restart(self):
        self.assertEqual(self.post("add", text="测量间距", task=self.tid), 200)
        rev = self.ok("/api/board")
        self.assertNotIn("测量间距", str(rev))
        self.assertIn("issueRev", str(rev))
        self.app.board.forget_account()
        item = self.ok(self.summary)["issues"][0]
        self.assertEqual(item["text"], "测量间距")
        ident = item["id"]
        self.assertEqual(self.post("resolve", id=ident), 200)
        self.assertEqual(self.post("edit", id=ident, text="复核间距", task=""), 200)
        edited = self.ok(self.summary)["issues"][-1]
        self.assertTrue(edited["resolved"])
        self.assertEqual(edited["task"], "")
        self.assertEqual(edited["text"], "复核间距")
        self.assertEqual(self.post("reopen", id=ident), 200)
        self.assertFalse(self.ok(self.summary)["issues"][0]["resolved"])
        self.assertEqual(self.post("remove", id=ident), 200)
        self.assertNotIn("复核间距", str(self.ok(self.summary)))
        self.assertEqual(self.post("remove", id=ident), 400)

    def test_no_foreign_sources_or_invalid_mutations(self):
        for text in ("", "\n  ", "a" * 201, ["invalid"]):
            self.assertEqual(self.post("add", text=text, task=""), 400)
        self.assertEqual(self.post("add", text="跨项目", task=self.other["id"]), 400)
        self.assertEqual(self.post("add", text="非法字段", task="", resolved=False), 400)
        ident = self.ok(self.summary)["issues"][0]["id"]
        self.assertEqual(self.post("edit", id=ident, text="替换", task=""), 400)
        self.assertEqual(self.post("remove", id=ident), 400)
        self.assertEqual(self.post("resolve", id=ident), 200)
        self.assertTrue(self.ok(self.summary)["issues"][-1]["resolved"])
        self.assertEqual(self.post("reopen", id=ident), 200)
        self.assertFalse(any(i["resolved"] for i in self.ok(self.summary)["issues"]))

    def test_approved_phone_reads_only_current_account(self):
        phone = dict(phone=True, token=self.login_phone())
        record = dict(project=self.pid, op="add", text="追踪私有资料", task="")
        endpoint = "/api/project/issue"
        self.assertEqual(self.request(endpoint, data=record)[0], 409)
        self.assertEqual(self.request(endpoint, data=record, headers=self.header, **phone)[0], 404)
        self.ok(endpoint, data=record, headers=self.header)
        self.assertIn("追踪私有资料", str(self.ok(self.summary, **phone)))
        computer = self.summary.replace("/api/", "/api/computer/")
        self.assertNotIn("追踪私有资料", str(self.ok(computer)))
        self.env.change("bob")
        self.assertNotEqual(self.request(self.summary, **phone)[0], 200)
        self.assertNotEqual(self.request(endpoint, data=record, headers=self.header)[0], 200)

    def test_export_scope_formats_and_opt_out(self):
        self.ok(
            "/api/project/edit",
            headers=self.header,
            data=dict(project=self.pid, patch=dict(milestone=dict(task=self.tid, note="标记"))),
        )
        self.assertEqual(self.post("add", text="独立手记", task=""), 200)
        self.assertEqual(self.post("add", text="<i>仅关联里程碑</i>", task=self.tid), 200)
        html = self.report("milestones", "html", 1).decode()
        self.assertIn("问题追踪", html)
        self.assertIn("&lt;i&gt;仅关联里程碑", html)
        self.assertNotIn("独立手记", html)
        self.assertNotIn(self.tid, html)
        self.assertIn("独立手记", self.report("1", "md", 1).decode())
        self.assertNotIn("独立手记", self.report("1", "md", 0).decode())
        with zipfile.ZipFile(io.BytesIO(self.report("7", "zip", 0))) as z:
            for path in ("report.md", "report.html"):
                text = z.read(path).decode()
                self.assertIn("验证摘录", text)
                self.assertNotIn("仅关联里程碑", text)
                self.assertNotIn("问题追踪", text)
