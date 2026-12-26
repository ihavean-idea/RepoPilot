import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import benchmark
import compare
from comparison_cases import CASES, VISIBLE, CHECKS, normalized
from repo_agent import solve


class ComparisonTests(unittest.TestCase):
    def test_manifest(self):
        numbers = {case[0] for case in CASES}
        self.assertEqual(len(numbers), 20)
        self.assertFalse(numbers.intersection({case[0] for case in benchmark.CASES}))
        for case in CASES:
            self.assertIn(case[1], {**CHECKS, **benchmark.CONTROLS})
            self.assertIn(case[3], VISIBLE)
            self.assertEqual(normalized(case)[3].split("(")[0], case[3])

    def test_model_error_does_not_use_search_in_ai_mode(self):
        def unavailable(_):
            raise RuntimeError("unavailable")
        with TemporaryDirectory() as tmp:
            base = Path(tmp)/"src"
            base.mkdir()
            (base/"policy.py").write_text("def ok(x, y): return x > y\n")
            (base/"test_policy.py").write_text(
                "from policy import ok\nimport unittest\nclass T(unittest.TestCase):\n"
                "    def test_equal(self): self.assertTrue(ok(5,5))\n")
            issue = dict(title="Include equality", body="")
            with patch("repo_agent.search", side_effect=AssertionError):
                ai = solve(base, issue, Path(tmp)/"ai", unavailable, allow_search=False)
            self.assertEqual(ai["model_error"], "unavailable")
            self.assertEqual(ai["attempts"], [])
            hybrid = solve(base, issue, Path(tmp)/"hybrid", unavailable)
            self.assertEqual(hybrid["solved_by"], "search")

    def test_resume_and_counting(self):
        with TemporaryDirectory() as tmp, patch.object(compare, "CASES", [CASES[0]]), \
                patch.object(compare, "check_model", return_value="local"), \
                patch.object(compare, "propose", return_value=dict(site=-1, expression="1")) as fake, \
                patch.dict(benchmark.CONTROLS), patch("sys.argv", ["compare.py", "--out", tmp]):
            compare.main()
            first = fake.call_count
            compare.main()
            self.assertEqual(fake.call_count, first)
            runs = json.loads((Path(tmp)/"comparison.json").read_text())["runs"]
            self.assertEqual(set(runs), set(compare.MODES))
            self.assertEqual(sum(r["metrics"]["model_calls"] for r in runs.values()), first)
            self.assertEqual(runs["search"]["metrics"]["model_calls"], 0)
            self.assertEqual(runs["ai"]["rows"][0]["attempts"], runs["ai"]["metrics"]["model_calls"])
            with patch.object(compare, "config", return_value={"python": "changed"}), \
                    patch("sys.stderr"):
                with self.assertRaises(SystemExit):
                    compare.main()
