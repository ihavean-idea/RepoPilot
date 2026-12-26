from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from block_edits import normalize_block
from repo_agent import apply, sites, solve


class BlockTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name) / "src"
        self.base.mkdir()
        self.memory = self.base.parent / "cache"
        self.path = self.base / "price.py"
        self.source = b"def eligible(age, minimum):\r\n    return age > minimum  # rule\r\n"
        self.path.write_bytes(self.source)
        self.site = sites(self.base, [{"key": "price.py:1"}])[0]
        (self.base / "test_price.py").write_text("""import unittest
from price import eligible
class Checks(unittest.TestCase):
    def test_boundary(self):
        self.assertTrue(eligible(18, 18))
    def test_above(self):
        self.assertTrue(eligible(19, 18))
""")

    def test_block_formatting(self):
        edit = "rp_diff = age - minimum\nreturn rp_diff >= 0"
        before, after = apply(self.base, self.site, edit)
        self.assertEqual(before, self.source)
        self.assertIn(b"    rp_diff = age - minimum\r\n    return rp_diff >= 0  # rule\r\n", after)
        self.assertEqual(self.path.read_bytes(), self.source)

    def test_reject_unsupported_statements_and_calls(self):
        for edit in ("rp_x = open(age)\nreturn rp_x", "age = 1\nreturn age",
                     "rp_x = minimum.__class__\nreturn rp_x", "return age ** minimum",
                     "if age:\n    import os\nreturn age", "return age\nprint(1)",
                     "rp_x = rp_x\nreturn rp_x", "return math.isinf(age)",
                     "return True if age else missing", "return age[0:1]"):
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                normalize_block(edit, self.site)
        with self.assertRaises(ValueError):
            normalize_block("rp_tmp = age\nreturn rp_tmp", dict(self.site, reserved=["rp_tmp"]))

    def test_additional_failure_changes_retry_and_hides_tests(self):
        def model(data):
            if not data["attempts"]:
                return dict(site=0, expression="return 1")
            self.assertEqual(data["attempts"][0]["phase"], "additional")
            self.assertIn("Preserve", data["strategy"])
            self.assertNotIn("hidden_test", str(data))
            return dict(site=0, expression="if age == minimum:\n    return 1\nreturn age > minimum")

        def verify(base, report, attempt):
            if len(report["attempts"]) == 1:
                return {"failures": {"hidden_test": "failure"}}
            return {"passed": True}

        result = solve(self.base, dict(title="Boundary", body=""), self.memory,
                       model, extra_check=verify)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(len(result["attempts"]), 2)
        self.assertIn("+    if age == minimum:", result["patch"])
        self.assertEqual(self.path.read_bytes(), self.source)

    def test_no_patch_if_additional_checks_fail(self):
        report = solve(self.base, dict(title="Boundary", body=""), self.memory,
                       None, extra_check=lambda *args: {"passed": False})
        self.assertNotIn("patch", report)
        self.assertIn("additional", [a.get("phase") for a in report["attempts"]])

    def test_no_statement_injection_into_inline_return(self):
        self.path.write_text("def eligible(age, minimum): return age > minimum\n")
        site = sites(self.base, [{"key": "price.py:1"}])[0]
        self.assertFalse(site["block"])
        with self.assertRaises(SyntaxError):
            apply(self.base, site, "return 1")

    def test_midpoint_search_on_unrelated_function(self):
        self.path.write_text("import math\ndef center(low, high):\n    return (low + high) / 2\n")
        (self.base / "test_price.py").write_text("""import unittest
from price import center
class Checks(unittest.TestCase):
    def test_extreme(self):
        self.assertEqual(center(-1e308, -1e308), -1e308)
    def test_small(self):
        self.assertEqual(center(5e-324, 5e-324), 5e-324)
""")
        report = solve(self.base, dict(title="Center", body=""), self.memory, None)
        self.assertEqual(report["solved_by"], "search")
        self.assertIn("math.isinf", report["patch"])

    def test_midpoint_against_exact_arithmetic(self):
        from fractions import Fraction
        from itertools import combinations_with_replacement
        from block_edits import midpoint
        self.path.write_text("import math\ndef center(x, y):\n    return (x + y) / 2\n")
        site = sites(self.base, [{"key": "price.py:2"}])[0]
        _, code = apply(self.base, site, next(midpoint(site)))
        namespace = {}
        exec(compile(code, "price.py", "exec"), namespace)
        values = [0.0, 5e-324, 1e-300, 0.5, 1.0, 2e307, 9e307, 1e308, 1.79e308]
        values += [-x for x in values[1:]]
        for x, y in combinations_with_replacement(values, 2):
            expected = float((Fraction(x) + Fraction(y)) / 2)
            self.assertEqual(namespace["center"](x, y), expected, (x, y))
