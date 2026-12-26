import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from repo_agent import solve, publish

PLAN = dict(site=0, diagnosis="Off by one", preserve="Reject underage inputs")
APPROVE = dict(approve=True, feedback="Check the boundary")
REJECT = dict(approve=False, feedback="What happens below the minimum?")
GOOD = dict(site=0, expression="age >= minimum", reason="Include equality")


class TeamTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.base = self.root / "checkout"
        self.base.mkdir()
        (self.base / "policy.py").write_text("def ok(age, minimum):\n    return age > minimum\n")
        (self.base / "test_policy.py").write_text("""import unittest
from policy import ok
class Policy(unittest.TestCase):
    def test_boundary(self):
        self.assertTrue(ok(18, 18))
    def test_below(self):
        self.assertFalse(ok(17, 18))
""")
        self.issue = dict(title="Boundary", body="Include exact minimum")

    def team(self, **kwargs):
        return solve(self.base, self.issue, self.root / "memory", team=True, **kwargs)

    @patch("ollama_model.HTTPConnection")
    def test_revision_round_trip(self, connection):
        # Exercise actual prompts, JSON schemas and local transport with scripted replies.
        replies = iter([PLAN, dict(site=0, expression="1", reason="bad shortcut"), REJECT,
                        GOOD, APPROVE])
        messages = []
        client = connection.return_value
        def send(method, path, body, headers):
            payload = json.loads(body)
            self.assertEqual(path, "/api/chat")
            self.assertFalse(payload["stream"])
            self.assertEqual(payload["format"]["type"], "object")
            messages.append(json.loads(payload["messages"][1]["content"]))
            client.getresponse.return_value.read.return_value = json.dumps(
                dict(message=dict(content=json.dumps(next(replies))))).encode()
        client.request.side_effect = send
        client.getresponse.return_value.status = 200
        report = self.team(retries=2)
        self.assertEqual(report["solved_by"], "ollama")
        self.assertEqual(report["model_calls"], 5)
        self.assertEqual([e["role"] for e in report["workflow"]],
                         ["planner","coder","reviewer","coder","reviewer","executor"])
        self.assertEqual(messages[1]["plan"], PLAN)
        self.assertNotIn("bad shortcut", str(messages[2]))
        self.assertIn("below the minimum", str(messages[3]))
        self.assertIn("+    return (age >= minimum)", messages[4]["diff"])
        publish(dict(report, seconds=1), self.root / "report")
        self.assertIn("Reviewer", (self.root / "report/index.html").read_text())

    @patch("repair_team.request_json", side_effect=[PLAN, APPROVE])
    def test_approval_cannot_overrule_tests(self, request):
        result = self.team(model=lambda _: dict(site=0, expression="1"), budget=1)
        self.assertNotIn("patch", result)
        self.assertEqual(result["attempts"][0]["phase"], "regression")

    @patch("repair_team.request_json", side_effect=[PLAN, REJECT])
    def test_rejection_blocks_identical_search_edit(self, request):
        result = self.team(model=lambda _: GOOD, retries=1, budget=3)
        self.assertEqual(result["attempts"][0]["phase"], "review")
        self.assertEqual(result["attempts"][2]["outcome"], "skipped")
        self.assertNotIn("patch", result)

    @patch("repair_team.request_json", side_effect=[PLAN, dict(approve="yes", feedback="ok")])
    def test_invalid_decision_fails_closed(self, request):
        result = self.team(model=lambda _: GOOD, budget=1)
        self.assertIn("boolean", result["model_error"])
        self.assertNotIn("patch", result)

    @patch("repair_team.request_json", side_effect=RuntimeError("offline"))
    def test_no_model_fallback_attribution(self, request):
        result = self.team()
        self.assertEqual(result["model_calls"], 1)
        self.assertEqual(result["solved_by"], "search")
        self.assertEqual(result["model_error"], "offline")

    @patch("repair_team.request_json", side_effect=[PLAN])
    def test_no_review_for_invalid_code(self, request):
        result = self.team(model=lambda _: dict(site=0, expression="import os"), budget=1)
        self.assertEqual(result["model_calls"], 2)
        self.assertNotIn("patch", result)
