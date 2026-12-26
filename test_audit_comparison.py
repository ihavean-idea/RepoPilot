import unittest
from audit_comparison import audit, CASES, metrics, MODES


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.runs = {}
        for mode in MODES:
            rows = [dict(number=c[0], reproduced=True, repaired=False,
                         seconds=1, model_calls=0) for c in CASES]
            self.runs[mode] = dict(rows=rows, metrics=metrics(rows))

    def test_counts(self):
        trials = [dict(phase="validation", outcome="rejected", error="Unsupported call", site=0),
                  dict(phase="focused", outcome="failed", site=0)]
        run = self.runs["ai"]
        run["rows"][0].update(model_trials=trials, model_calls=2)
        run["metrics"] = metrics(run["rows"])
        result = audit(dict(runs=self.runs))["ai"]
        self.assertEqual(result["reached_executor"], 1)
        self.assertEqual(result["rejected_at_validation"], 1)
        self.assertEqual(result["same_site_retries"], 1)

    def test_mismatched_sources(self):
        self.runs["ai"]["rows"][0]["sha256"] = "changed"
        with self.assertRaises(ValueError):
            audit(dict(runs=self.runs))

    def test_bad_total(self):
        self.runs["search"]["metrics"]["passed"] = 20
        with self.assertRaises(ValueError):
            audit(dict(runs=self.runs))

    def test_missing_case(self):
        self.runs["hybrid"]["rows"].pop()
        with self.assertRaises(ValueError):
            audit(dict(runs=self.runs))
