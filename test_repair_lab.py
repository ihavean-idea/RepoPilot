import unittest
from repair_lab import CONDITION, build, dashboard, repair, verify


class RepairLabTests(unittest.TestCase):
    def test_feedback_and_preservation_of_bounds(self):
        def propose(data):
            if not data["attempts"]:
                return CONDITION.replace("<", "<=")
            self.assertEqual(data["attempts"][0]["result"]["failures"], 565)
            return "b[j] == b[j+1] or " + CONDITION

        result = repair("12377", propose)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["baseline"]["failures"], 1422)
        self.assertIn("j + 1 < m and (", result["patch"])

    def test_scalar_divisor(self):
        result = repair("12416", lambda data: "max(n - 1, 1)")
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["baseline"]["failures"], 1)
        self.assertEqual(result["baseline"]["total"], 136)
        self.assertIn("scalar_rmsle.py", result["patch"])

    def test_rejected_syntax_and_budget(self):
        result = repair("12416", lambda data: "<script>")
        proposals = [a for a in result["attempts"] if a["origin"] == "ollama"]
        self.assertEqual(len(proposals), 3)
        self.assertTrue(all("error" in a["result"] for a in proposals))
        self.assertEqual(result["solved_by"], "mutation_search")
        self.assertNotIn("<script>", result["patch"])
        self.assertNotIn("<script>", dashboard([result], "test"))

    def test_reject_non_arithmetic_edits(self):
        for edit in ("open('file')", "n.__class__", "2 ** 100", "b + b", "a[j:]"):
            with self.assertRaises(ValueError):
                build("12377", edit)
        self.assertIn("error", verify("12377", "b[j+1+1]"))

    def test_duplicate_candidate_gets_feedback_without_reexecution(self):
        from unittest.mock import patch

        candidate = ("abs(b[j + 1] - a[i]) <= abs(b[j] - a[i]) and "
                     "(j == 0 or abs(b[j + 1] - a[i]) < abs(b[j - 1] - a[i]))")
        edits = iter([candidate, f"({candidate})", "b[j] == b[j + 1] or " + CONDITION])
        with patch("repair_lab.verify", wraps=verify) as check:
            report = repair("12377", lambda data: next(edits))
        self.assertEqual(check.call_count, 3)
        first, duplicate, last = report["attempts"]
        self.assertEqual(first["result"]["failures"], 779)
        self.assertIn("Repeated edit", duplicate["result"]["error"])
        self.assertEqual(last["result"]["failures"], 0)

    def test_stalled_model_invokes_labeled_guard_search(self):
        from repair_lab import guard_edits
        self.assertIn("x[k] == x[k + 1] or (x[k] < x[k+1])",
                      list(guard_edits("x[k] < x[k+1]")))
        report = repair("12377", lambda data: CONDITION)
        self.assertEqual(report["solved_by"], "guard_search")
        self.assertEqual(report["attempts"][-1]["result"]["failures"], 0)
        self.assertIn("guard_search", dashboard([report], "test"))

    def test_reduced_cases_and_report(self):
        f1 = repair("26965", lambda _: "tp + tp + fp + fn == 0")
        quantile = repair("150318", lambda _: "left if left == right else weighted")
        self.assertEqual(f1["baseline"]["total"], 512)
        self.assertEqual(quantile["baseline"]["total"], 950)
        for result in (f1, quantile):
            self.assertEqual(result["status"], "passed")
        page = dashboard([f1, quantile], "test")
        self.assertIn("python/cpython/issues/150318", page)
        self.assertIn("Ollama · 2", page)
