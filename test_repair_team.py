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

    @patch("repair_team.request_json")
    def test_compiled_choice_is_reviewed_and_attributed(self, request):
        from benchmark import model_trials
        def reply(prompt, data, schema):
            if "choices" in data:
                self.assertIn("error", data["previous"])
                pick = next(c for c in data["choices"] if c["replacement"] == "age >= minimum")
                return dict(choice=pick["id"], reason="Include equality", expression="import os")
            if "diff" in data:
                self.assertIn("age >= minimum", data["diff"])
                return APPROVE
            return PLAN
        request.side_effect = reply
        report = self.team(model=lambda _: dict(site=0, expression="import os"), retries=2)
        self.assertEqual(report["solved_by"], "guided_search")
        self.assertEqual(report["model_calls"], 4)
        trials = model_trials(report)
        self.assertEqual(trials[0]["phase"], "validation")
        self.assertTrue(trials[0]["error"])
        self.assertEqual(trials[1]["origin"], "guided_search")
        self.assertEqual(trials[1]["phase"], "regression")

    @patch("repair_team.request_json", side_effect=[PLAN, dict(choice=-1, reason="None")])
    def test_abstention_does_not_claim_search_success(self, request):
        report = self.team(model=lambda _: dict(site=0, expression="import os"), retries=2)
        self.assertEqual(report["solved_by"], "search")
        self.assertEqual(report["attempts"][1]["phase"], "selection")

    @patch("repair_team.request_json", side_effect=[PLAN, dict(choice=False, reason="Invalid")])
    def test_bad_choice_cannot_select_an_edit(self, request):
        report = self.team(model=lambda _: dict(site=0, expression="import os"), retries=2)
        self.assertIn("Invalid replacement choice", report["model_error"])
        self.assertEqual(report["solved_by"], "search")

    def test_bare_return_math_uses_the_same_validator(self):
        from repo_agent import apply, sites
        site = sites(self.base, [{"key": "policy.py:1"}])[0]
        self.assertEqual(apply(self.base, site, "age / 2"), apply(self.base, site, "return age / 2"))
        with self.assertRaises(ValueError):
            apply(self.base, site, "age.__class__")

    def test_planner_only_gets_sites_reached_by_failing_tests(self):
        (self.base / "policy.py").write_text(
            "def ok(age, minimum):\n"
            "    if isinstance(age, str):\n        return age\n"
            "    if age < minimum:\n        return age > minimum\n"
            "    return age - minimum\n")
        report = self.team(retries=0, budget=1)
        self.assertEqual([s["line"] for s in report["sites"]], [4, 6])

    def probe_trial(self, assertion, expression="age >= minimum"):
        from regression import install
        generated = install(self.base, {"body": "assert ok(18, 18) == True"}, "policy.ok")
        with patch("repair_team.request_json", side_effect=[PLAN, dict(REJECT, regression=assertion)]):
            result = self.team(model=lambda _: dict(site=0, expression=expression),
                               generated=generated, budget=1)
        self.assertEqual((self.base / generated["file"]).read_text(), generated["source"])
        return result

    def test_false_objection_still_requires_full_verification(self):
        report = self.probe_trial("assert ok(17, 18) == False")
        self.assertEqual(report["attempts"][0]["objection_test"]["status"], "not_reproduced")
        self.assertEqual(report["attempts"][0]["phase"], "regression")
        self.assertEqual(report["solved_by"], "ollama")
        self.assertEqual(report["model_calls"], 3)

    def test_valid_objection_blocks_edit(self):
        report = self.probe_trial("assert ok(19, 18) == True", "age == minimum")
        self.assertEqual(report["attempts"][0]["objection_test"]["status"], "confirmed")
        self.assertNotIn("patch", report)

    def test_bad_reference_is_not_regression_evidence(self):
        report = self.probe_trial("assert ok(17, 18) == True")
        self.assertEqual(report["attempts"][0]["objection_test"]["status"], "invalid_baseline")
        self.assertNotIn("patch", report)

    def test_no_other_functions_in_probe(self):
        report = self.probe_trial("assert open('other') == 1")
        self.assertEqual(report["attempts"][0]["objection_test"]["status"], "inconclusive")
        self.assertNotIn("patch", report)

    def test_false_objection_cannot_force_bad_patch(self):
        report = self.probe_trial("assert ok(19, 18) == True", "age > minimum + 1 - 1")
        self.assertEqual(report["attempts"][0]["phase"], "focused")
        self.assertNotIn("patch", report)
