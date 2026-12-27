"""Readable updates should correspond to a real progress entry, question, step or return."""

import tempfile
import unittest
from pathlib import Path

from PIL import Image

from server.media import Photo, prioritize_cover
from server.tasks import Turn
from server.text import title_for


class Activity(unittest.TestCase):
    def test_running_update_ignores_internal_churn(self):
        turn = Turn("demo", "inProgress", 10, 0)
        turn.take({"type": "userMessage", "content": [{"type": "text", "text": "整理报告"}]}, 10, "")
        first = turn.news("running", None, 10)
        self.assertEqual(first["kind"], "started")
        turn.take({"type": "commandExecution"}, 11, "")
        self.assertEqual(first, turn.news("running", None, 11))
        turn.take({"type": "agentMessage", "text": "正在整理参考资料。"}, 21, "")
        next_entry = turn.news("running", None, 21)
        self.assertEqual(next_entry["kind"], "progress")
        self.assertNotEqual(first["rev"], next_entry["rev"])
        turn.take({"type": "plan", "plan": [{"step": "排版", "status": "inProgress"}]}, 25, "")
        current = turn.news("running", "排版", 25)
        self.assertNotEqual(next_entry["rev"], current["rev"])
        self.assertEqual(current["time"], 25)

    def test_question_interim_and_answer_are_distinct(self):
        turn = Turn("demo", "inProgress", 10, 0)
        turn.take({"type": "agentMessage", "questions": [{}], "text": "是否包含插图？"}, 20, "")
        question = turn.news("running", None, 20)
        self.assertEqual(question["kind"], "question")
        turn.take({"type": "agentMessage", "text": "已经导出。", "phase": "final_answer"}, 50, "")
        turn.end = 52
        result = turn.news("done", None, 53)
        self.assertEqual(result["kind"], "done")
        self.assertEqual(result["time"], 52)
        self.assertNotEqual(result["rev"], question["rev"])
        self.assertNotIn("已经", str(result))
        self.assertNotEqual(result["rev"], turn.news("failed", None, 52)["rev"])

    def test_only_user_visible_messages_are_used(self):
        turn = Turn("demo", "inProgress", 10, 0)
        for phase in ("analysis", "reasoning", "hidden"):
            turn.take({"type": "agentMessage", "phase": phase, "text": "not public"}, 20, "", True)
        turn.take({"type": "agentMessage", "channel": "analysis", "text": "not public"}, 21, "")
        self.assertEqual(turn.notes, [])
        self.assertFalse(turn.result)
        self.assertFalse(turn.candidates)

    def test_cover_prefers_recent_full_preview_and_keeps_results_first(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            photos, items = {}, []
            for i, size in enumerate(((64, 64), (390, 850), (980, 640), (1200, 600))):
                path = root / f"photo-{i}.png"
                Image.new("RGB", size).save(path)
                photo = Photo.find(str(path), root)
                photos[photo.token] = photo
                items.append({"id": photo.token, "role": "review", "n": i})
            prioritize_cover(items, photos)
            self.assertEqual([i["n"] for i in items], [2, 0, 1, 3])
            items.sort(key=lambda i: i["n"])
            items[1]["role"] = "result"
            items[0]["role"] = "result"
            prioritize_cover(items, photos)
            self.assertEqual(items[0]["n"], 1)
            self.assertEqual(len(items), 4)

    def test_login_heading_uses_request_and_original_short_names(self):
        self.assertEqual(
            title_for("请支持 GitLab 登录，并同步历史记录，出门后用手机访问。", "", "", False),
            "GitLab 账号同步与远程访问",
        )
        self.assertEqual(title_for("同步所有数据", "", "我的看板", True), "我的看板")


if __name__ == "__main__":
    unittest.main()
