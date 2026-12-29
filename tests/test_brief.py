"""Extractive summaries and plan progress over disposable public events."""

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from server.board import Board
from server.source import from_log
from server.tasks import Turn
from tests.accounts_fixture import BOB, MockAccount
from tests.fixture import Fixture, uid

THREAD = {"id": "thread", "name": "", "project": "p", "label": "demo", "cwd": ""}


def project(turn, now=60):
    return turn.project(THREAD, None, 1, True, now, {}, {})


def request(turn, text, stamp=10):
    turn.take({"type": "userMessage", "content": [{"type": "text", "text": text}]}, stamp, "")


def answer(turn, text):
    turn.take({"type": "agentMessage", "phase": "final_answer", "text": text}, 50, "")


class BriefTests(unittest.TestCase):
    def test_extracts_separate_quoted_evidence(self):
        turn = Turn("sample", "completed", 10, 55)
        request(turn, "请更新缩放控件。之后检查交互。")
        answer(
            turn,
            "已完成。\n### 核心改动\n"
            "- 修复手机无法缩放的问题。\n- 双击恢复原始比例。\n- 双击恢复原始比例。\n"
            "**验证通过**，12 项用例全部通过。\n**待确认**，实机触控手势。\n"
            "![图片](https://example.invalid/example.png)",
        )
        card, detail = project(turn)
        self.assertEqual(card["brief"], detail["brief"])
        self.assertEqual(card["brief"]["focus"], "修复手机无法缩放的问题")
        self.assertNotIn("digest", card)
        self.assertEqual(
            detail["digest"],
            {
                "goal": "请更新缩放控件",
                "changes": ["修复手机无法缩放的问题", "双击恢复原始比例"],
                "verification": ["验证通过，12 项用例全部通过"],
                "pending": ["待确认，实机触控手势"],
            },
        )

    def test_preserves_english_negations_and_does_not_claim_planned_tests(self):
        turn = Turn("sample", "completed", 10, 55)
        answer(
            turn,
            "Done. Fixed failed uploads. 32 tests passed, 0 failed. Browser tests were not run.\n"
            "If everything passed, I would release.\n我会等验收通过再发布。\n下一步，复查手机布局。",
        )
        card, detail = project(turn)
        self.assertEqual(card["brief"]["focus"], "Fixed failed uploads")
        self.assertEqual(detail["digest"]["verification"], ["32 tests passed, 0 failed"])
        self.assertEqual(detail["digest"]["pending"], ["Browser tests were not run", "下一步，复查手机布局"])
        self.assertEqual(card["brief"]["total"], 0)

    def test_no_invented_progress_from_elapsed_time_or_commands(self):
        turn = Turn("sample", "inProgress", 10, 0)
        turn.take({"type": "commandExecution", "aggregatedOutput": "100 tests passed"}, 30, "")
        turn.take({"type": "agentMessage", "phase": "analysis", "text": "All tests passed"}, 31, "")
        card, detail = project(turn)
        self.assertEqual(card["brief"], {"focus": "", "completed": 0, "total": 0, "stage": ""})
        self.assertEqual(detail["digest"], {"goal": "", "changes": [], "pending": [], "verification": []})
        turn.take({"type": "fileChange", "changes": [{"path": "one.md", "diff": "+已验证通过"}]}, 40, "")
        card, detail = project(turn)
        self.assertEqual(card["brief"]["focus"], "补丁记录涉及 1 个文件")
        self.assertFalse(detail["digest"]["verification"])

    def test_latest_structured_plan_only_including_long_plans(self):
        turn = Turn("sample", "inProgress", 10, 0)
        turn.take({"type": "plan", "plan": [{"step": "old", "status": "in_progress"}]}, 12, "")
        before, _ = project(turn)
        self.assertEqual(before["brief"]["stage"], "old")
        new = [{"step": f"step {i}", "status": "completed"} for i in range(42)]
        new += [{"step": "active", "status": "inProgress"}, {"step": "next", "status": "pending"}]
        turn.take({"type": "planUpdate", "plan": [None, {}, {"step": " "}, *new]}, 20, "")
        turn.take({"type": "plan", "text": "text without structured completion data"}, 25, "")
        current, detail = project(turn)
        self.assertNotEqual(before["rev"], current["rev"])
        self.assertEqual(
            current["brief"], {"focus": "active", "completed": 42, "total": 44, "stage": "active"}
        )
        self.assertEqual(len(detail["plan"]), 44)
        self.assertIn("next", detail["digest"]["pending"][0])
        stale, _ = project(turn, now=6_000_000)
        self.assertEqual(stale["state"], "unknown")
        self.assertFalse(stale["brief"]["stage"])
        turn.state = "completed"
        done, detail = project(turn)
        self.assertEqual(done["brief"]["completed"], 42)
        self.assertFalse(done["brief"]["stage"])
        self.assertFalse(detail["digest"]["pending"])

    def test_latest_question_clears_after_followup_or_final(self):
        turn = Turn("sample", "inProgress", 10, 0)
        request(turn, "生成观测报告")
        turn.take({"type": "agentMessage", "text": "是否包含图表？", "questions": [{}]}, 20, "")
        card, detail = project(turn)
        self.assertEqual(card["brief"]["focus"], "是否包含图表？")
        self.assertEqual(detail["digest"]["pending"], ["是否包含图表？"])
        request(turn, "包含图表", 30)
        card, detail = project(turn)
        self.assertNotIn("是否", card["brief"]["focus"])
        self.assertFalse(detail["digest"]["pending"])
        answer(turn, "已生成报告。")
        self.assertEqual(project(turn)[0]["brief"]["focus"], "已生成报告")

    def test_structured_question_uses_only_public_wording(self):
        turn = Turn("sample", "inProgress", 10, 0)
        turn.take(
            {
                "type": "agentMessage",
                "questions": [{"id": "internal-id", "question": "需要附上清单吗？"}],
                "phase": "final_answer",
                "delivery": "async",
            },
            15,
            "",
            final=True,
        )
        turn.take({"type": "plan", "plan": [{"step": "发布", "status": {"id": "internal-id"}}]}, 20, "")
        card, detail = project(turn)
        self.assertEqual(card["brief"]["focus"], "需要附上清单吗？")
        self.assertEqual(card["news"]["kind"], "question")
        self.assertFalse(card["hasResult"])
        self.assertNotIn("internal-id", str(detail))

    def test_separate_clauses_and_conditional_instructions(self):
        turn = Turn("sample", "completed", 10, 55)
        answer(
            turn,
            "**核心改动**\n修复预览加载失败的问题；16 项测试通过；尚未验证网络中断后的恢复。\n"
            "如果验证失败，请再次启动。",
        )
        _, detail = project(turn)
        self.assertEqual(detail["digest"]["changes"], ["修复预览加载失败的问题"])
        self.assertEqual(detail["digest"]["verification"], ["16 项测试通过"])
        self.assertEqual(detail["digest"]["pending"], ["尚未验证网络中断后的恢复"])

    def test_skips_code_quotes_and_addresses(self):
        turn = Turn("sample", "inProgress", 10, 0)
        request(turn, "更新 [报告](https://example.invalid/hidden) 并通知 demo@example.invalid")
        turn.take(
            {"type": "plan", "plan": [{"step": "验证 C:/private/demo.png", "status": "in_progress"}]},
            15,
            "",
        )
        answer(
            turn,
            "已更新 secret=do_not_show 和文件 C:/private/demo.png。\n"
            "> 32 tests passed.\n```\n新增 do_not_show\n```\n~~~\n验证通过\n~~~\n"
            "测试失败，尚未解决。",
        )
        card, detail = project(turn)
        summary = str([card["brief"], detail["digest"]])
        for marker in ("do_not_show", "private", "example.invalid"):
            self.assertNotIn(marker, summary)
        self.assertFalse(detail["digest"]["verification"])
        self.assertEqual(detail["digest"]["pending"], ["测试失败，尚未解决"])

    def test_public_plan_events_in_legacy_log(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "example.jsonl"
            payloads = [
                {"type": "task_started", "turn_id": "demo"},
                {"type": "turn_plan_updated", "plan": [{"step": "first", "status": "completed"}]},
                {"type": "item_completed", "item": {"type": "planUpdated", "plan": [{"step": "last"}]}},
            ]
            path.write_text(
                "".join(json.dumps({"type": "event_msg", "payload": row}) + "\n" for row in payloads),
                encoding="utf-8",
            )
            (turn,) = from_log(path, "")
            self.assertEqual(turn.steps, [{"text": "last", "status": "pending"}])

    def test_authorized_delta_and_search_follow_plan_revisions(self):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Fixture(tmp, 12)
            mock = MockAccount(fixture, path=Path(tmp) / "prefs" / "settings.json")
            self.addCleanup(mock.api.close)
            board = Board(fixture.home)
            before = board.account(mock.api.current())
            with closing(sqlite3.connect(fixture.history)) as db:
                fixture._item(
                    db,
                    fixture.segment,
                    fixture.running,
                    fixture.clock,
                    "planUpdate",
                    plan=[{"step": "核实唯一计划项", "status": "in_progress"}],
                )
                db.execute(
                    "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?",
                    (uid(), fixture.segment),
                )
                db.commit()
            board.checked = -100
            after = board.account(mock.api.current())
            self.assertNotEqual(before.etag, after.etag)
            self.assertEqual(len(after.search("唯一计划项")), 1)
            self.assertEqual(after.manifest["tasks"][0]["brief"]["stage"], "核实唯一计划项")
            self.assertIsNotNone(after.patch)
            changes = [row for row in json.loads(after.patch.encoded)["pieces"] if isinstance(row, dict)]
            self.assertEqual(changes, [after.manifest["tasks"][0]])
            mock.who = BOB
            mock.api.check()
            other = board.account(mock.api.current())
            self.assertIsNone(other.patch)
            self.assertEqual(other.search("唯一计划项"), [])
            self.assertNotIn("唯一计划项", str([other.manifest, other.details]))
