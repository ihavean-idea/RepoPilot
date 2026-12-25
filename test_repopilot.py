import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from repopilot import Index, baseline, investigate


class TriageTests(unittest.TestCase):
    def setUp(self):
        folder = Path(__file__).parent / "examples"
        self.index = Index(folder / "snapshot")
        self.issue = json.loads((folder / "issue.json").read_text())

    def test_public_issue(self):
        report = investigate(self.index, self.issue, baseline)
        self.assertEqual(report["evidence"], ["sktime/performance_metrics/detection/utils/_closest.py:4"])

    def test_query_matches_singular_component_of_package_name(self):
        hits = self.index.search("event distance metric")
        self.assertIn("sktime/performance_metrics/detection/utils/_closest.py:4", hits)

    def test_unsupported_citation(self):
        report = investigate(self.index, self.issue, lambda *_: dict(action="finish", keys=["missing"]))
        self.assertEqual(report["status"], "inconclusive")
        self.assertEqual(len(report["steps"]), 8)

    def test_missing_symbol_then_recovery(self):
        def policy(issue, trace):
            if not trace:
                return dict(action="read", key="missing")
            return baseline(issue, trace[1:])
        self.assertEqual(investigate(self.index, self.issue, policy)["status"], "localized")

    def test_broken_source_does_not_hide_valid_source(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "broken.py").write_text("def")
            (root / "valid.py").write_text("async def example(): pass")
            index = Index(root)
            self.assertEqual(index.skipped, ["broken.py"])
            self.assertEqual(index.search("example"), ["valid.py:1"])

    def test_empty_agent_query_retries_with_issue(self):
        folder = Path(__file__).parent / "examples"
        issue = json.loads((folder / "symptoms.json").read_text())

        def policy(issue, trace):
            if not trace:
                return dict(action="search", query="event distance calculation")
            return baseline(issue, trace)

        report = investigate(self.index, issue, policy)
        self.assertEqual(report["steps"][0]["fallback"], "full issue search")
        self.assertTrue(report["evidence"][0].endswith("/_closest.py:4"))
