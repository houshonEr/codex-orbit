"""Cross-surface checks for deadline reminders with independent text and control grants."""

import unittest
from unittest.mock import patch

from tests import test_relay
from tests.relay_fixture import ANSWER, QUESTION, DemoDispatch


class ReminderHTTPTests(unittest.TestCase):
    base = test_relay.RelayHTTPTests
    request, ok, approve, login_phone = base.request, base.ok, base.approve, base.login_phone
    setUp, call, enable, preview, send, wait = (
        base.setUp,
        base.call,
        base.enable,
        base.preview,
        base.send,
        base.wait,
    )

    def control(self, endpoint="summary", *, mobile=True):
        status, data, _ = self.request(
            "/api/control/" + endpoint, data={}, headers=self.view, **(self.phone if mobile else {})
        )
        self.assertEqual(status, 200)
        return data

    def test_only_phone_text_authority_does_not_open_a_control_channel(self):
        self.enable()
        self.assertIsNone(self.control()["dialogue"])
        self.send(mobile=True, task=self.task["id"])
        active = self.wait("waiting", mobile=True)
        original = self.call("status", mobile=True)
        for endpoint in ("summary", "hub"):
            response = self.control(endpoint)
            self.assertEqual(response["projects"], [])
            attention = response["dialogue"]
            self.assertEqual(set(attention), {"id", "task", "project", "created", "until", "serverTime"})
            self.assertEqual(attention["project"], self.project)
            self.assertEqual(attention["task"], self.task["id"])
            self.assertEqual(attention["id"], original["attention"]["id"])
            self.assertEqual(attention["until"], active["answerUntil"])
            self.assertLess(attention["serverTime"], attention["until"])
            for private in [
                active["id"],
                active["request"],
                original["channel"],
                QUESTION,
                ANSWER,
                active["prompt"],
            ]:
                self.assertNotIn(private, str(response))
            self.assertNotEqual(attention["id"], self.control(endpoint, mobile=False)["dialogue"]["id"])
        self.assertEqual(self.control()["inbox"], dict(approve=0, answer=0, join=0))
        self.assertFalse(self.control("hub")["inbox"])
        self.assertEqual(self.call("status", mobile=True)["remaining"], 9)

    def test_reminder_cannot_answer_the_question_and_expires_on_real_response(self):
        self.enable()
        self.send(mobile=True)
        active = self.wait("waiting")
        reminder = self.control()["dialogue"]
        fields = dict(id=active["id"], request=reminder["id"], answer=ANSWER, confirm=True)
        self.call("answer", mobile=True, denied=True, **fields)
        self.assertEqual(self.control("hub")["dialogue"]["id"], reminder["id"])
        fields["request"] = active["request"]
        with patch.object(DemoDispatch, "duration", 10):
            self.call("answer", mobile=True, **fields)
            self.assertIsNone(self.control("hub")["dialogue"])
            self.assertIsNone(self.control(mobile=False)["dialogue"])
            self.call("answer", mobile=True, denied=True, **fields)

    def test_approved_phone_cannot_read_computer_only_question(self):
        self.enable()
        self.send(project=self.other["project"])
        for endpoint in ("summary", "hub"):
            self.assertIsNone(self.control(endpoint)["dialogue"])
            notice = self.control(endpoint, mobile=False)["dialogue"]
            self.assertEqual(notice["project"], self.other["project"])

    def test_no_more_question_after_grant_ends_and_no_read_via_shared_computer(self):
        self.enable()
        self.send(mobile=True)
        self.wait("waiting")
        self.assertTrue(self.control()["dialogue"])
        for path in ("/api/computer/control/summary", "/api/computer/control/hub"):
            status, _, _ = self.request(path, headers=self.view, data={})
            self.assertNotEqual(status, 200)
        self.call("disable")
        self.assertIsNone(self.control()["dialogue"])
        self.assertIsNone(self.control("hub")["dialogue"])
        self.enable()
        self.assertIsNone(self.control()["dialogue"])

    def test_view_change_between_controls_and_text_check_drops_the_response(self):
        self.enable()
        self.send(mobile=True)
        relay = self.app.relay
        actual = relay.attention

        def logout(scope, grant, view):
            result = actual(scope, grant, view)
            self.assertTrue(result)
            self.env.identity.projects = frozenset()
            self.env.identity.api.check()
            return result

        with patch.object(relay, "attention", side_effect=logout):
            code, data, _ = self.request("/api/control/hub", headers=self.view, data={}, **self.phone)
        self.assertEqual(code, 401)
        self.assertNotIn("dialogue", data)
