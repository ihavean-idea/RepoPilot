import unittest
from unittest.mock import patch

from repair_lab import TASKS, dashboard, repair, verify
from repair_sites import locate


class AutonomyTests(unittest.TestCase):
    def test_traceback_precedes_static_rank_and_edits_only_one_occurrence(self):
        source = "def cost(x):\n    if x > 0:\n        return x / (x - 1) + (x - 1)\n"
        self.assertEqual(locate(source).kind, "branch condition")
        site = locate(source, fault_line=3)
        self.assertEqual(site.kind, "divisor")
        self.assertEqual(site.replace(source, "1"), source.replace("x - 1", "(1)", 1))

    def test_unrecognized_site_fails_closed(self):
        with self.assertRaises(ValueError):
            locate("def f(x): return x + 1")

    def test_repair_without_model(self):
        for task in TASKS:
            with self.subTest(task=task):
                report = repair(task, None)
                self.assertIn(report["solved_by"], ("guard_search", "mutation_search"))
                self.assertEqual(report["attempts"][-1]["result"]["failures"], 0)
                self.assertIn("Selected ", dashboard([report], "offline"))

    def test_retry_context_and_rejection(self):
        calls = []
        def model(data):
            calls.append(data)
            return "delta"
        report = repair("150318", model)
        self.assertIn("weighted", calls[0]["allowed_variables"])
        self.assertNotIn("delta", calls[0]["allowed_variables"])
        self.assertNotEqual(calls[0]["strategy"], calls[1]["strategy"])
        self.assertIn("Unknown name 'delta'", calls[1]["attempts"][0]["result"]["error"])
        self.assertIn("Repeated rejected", calls[2]["attempts"][1]["result"]["error"])
        self.assertEqual(report["solved_by"], "mutation_search")

    def test_noop_skipped_and_failed_search_withholds_diff(self):
        with patch("repair_lab.alternatives", return_value=["1"]), \
             patch("repair_lab.verify", wraps=verify) as check:
            result = repair("26965", lambda data: data["replace"])
        self.assertEqual(check.call_count, 2)
        self.assertEqual(result["status"], "unresolved")
        self.assertNotIn("patch", result)
