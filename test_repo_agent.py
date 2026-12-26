import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from repo_agent import publish, snapshot, solve


class ProjectTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.root = self.folder / "project"
        self.root.mkdir()
        self.memory = self.folder / "history"
        self.issue = dict(title="Discount starts at the threshold", body="<script>test</script>")
        self.code = self.root / "pricing.py"
        self.original = "def qualifies(amount, minimum):\n    return amount > minimum\n"
        self.code.write_text(self.original)
        (self.root / "noise.py").write_text("def discount(): return 0")
        self.tests = self.root / "test_prices.py"
        self.tests.write_text("""import unittest
from pricing import qualifies
class Prices(unittest.TestCase):
    def test_boundary(self):
        self.assertTrue(qualifies(5, 5))
    def test_below(self):
        self.assertFalse(qualifies(4, 5))
    def test_above(self):
        self.assertTrue(qualifies(6, 5))
""")

    def test_model_revises_after_regression(self):
        def model(data):
            self.assertEqual(data["sites"][0]["path"], "pricing.py")
            if not data["attempts"]:
                return dict(site=0, expression="1")
            self.assertEqual(data["attempts"][0]["phase"], "regression")
            return dict(site=0, expression="amount >= minimum")
        report = solve(self.root, self.issue, self.memory, model)
        self.assertEqual(report["solved_by"], "ollama")
        self.assertEqual(self.code.read_text(), self.original)
        out = self.folder / "output"
        publish(dict(report, seconds=1), out)
        self.assertNotIn("<script>", (out / "index.html").read_text())
        subprocess.run(["git", "apply", "--check", str(out / "candidate.patch")],
                       cwd=self.root, check=True)

    def test_failed_patch_memory_and_budget(self):
        def wrong(data):
            return dict(site=0, expression="1")
        for outcome in ("failed", "skipped"):
            report = solve(self.root, self.issue, self.memory, wrong, budget=1)
            self.assertEqual(report["attempts"][0]["outcome"], outcome)
            self.assertNotIn("patch", report)
        self.code.write_text(self.original + "\n")
        self.assertEqual(solve(self.root, self.issue, self.memory, wrong,
                               budget=1)["attempts"][0]["outcome"], "failed")

    def test_model_cannot_select_test_or_inject_statements(self):
        for action in (dict(site=-1, expression="1"),
                       dict(site=0, expression="__import__('os')")):
            report = solve(self.root, self.issue, self.memory, lambda _: action, budget=1)
            self.assertEqual(report["attempts"][0]["outcome"], "rejected")
            self.assertNotIn("patch", report)

    def test_clean_and_empty_baseline(self):
        self.code.write_text(self.original.replace(">", ">="))
        for _ in range(2):
            report = solve(self.root, self.issue, self.memory, None)
            self.assertEqual(report["status"], "no reproducible failure")
            self.tests.write_text("")

    def test_model_outage_uses_search(self):
        def unavailable(data):
            raise RuntimeError("Ollama offline")
        report = solve(self.root, self.issue, self.memory, unavailable)
        self.assertEqual(report["solved_by"], "search")
        self.assertIn("model_error", report)

    def test_snapshot_and_real_example(self):
        example = Path(__file__).parent / "examples"
        checkout = self.folder / "checkout"
        snapshot(example / "snapshot", checkout)
        issue = json.loads((example / "symptoms.json").read_text())
        result = solve(checkout, issue, self.memory, None)
        self.assertEqual(result["solved_by"], "search")
        self.assertIn("_closest.py", result["patch"])
        self.assertEqual(result["attempts"][-1]["tests"], 3)

    def test_timeout_does_not_leave_a_patch(self):
        self.tests.write_text("import time\ntime.sleep(10)\n")
        with self.assertRaises(subprocess.TimeoutExpired):
            solve(self.root, self.issue, self.memory, None, timeout=1)
        self.assertEqual(self.code.read_text(), self.original)

    def test_malformed_suite_stops_before_inference(self):
        self.tests.write_text("import missing_repopilot_dependency\n")
        report = solve(self.root, self.issue, self.memory, lambda _: self.fail())
        self.assertEqual(report["status"], "test setup failed")
        self.assertNotIn("patch", report)
