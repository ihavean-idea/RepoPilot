import unittest
from repopilot import Index, investigate, baseline
from repair_demo import EXAMPLES, diagnose


class RepairDemoTests(unittest.TestCase):
    def test_reject_unread_target(self):
        result = diagnose({"status": "inconclusive", "steps": [], "evidence": []})
        self.assertEqual(result["status"], "target_not_confirmed")

    def test_counterexample_and_tie_regression(self):
        report = investigate(Index(EXAMPLES / "snapshot"),
                             {"title": "event distance metric", "body": ""}, baseline)
        result = diagnose(report)
        self.assertEqual(result["original"]["first_failure"]["actual"], [1])
        self.assertEqual(result["original"]["control"], [9])
        first, second = result["attempts"]
        self.assertGreater(first["failures"], 0)
        self.assertEqual(second["failures"], 0)
        self.assertIn("b[j + 1] == b[j]", result["patch"])
