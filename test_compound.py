"""Synthetic development checks for one-comparison edits inside compound guards."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from repo_agent import solve


CASES = [
    ("window", "lo <= x and x < hi", lambda x, lo, hi, enabled: lo <= x and x <= hi),
    ("outside", "x < lo or x >= hi", lambda x, lo, hi, enabled: x < lo or x > hi),
    ("admission", "enabled and x > lo", lambda x, lo, hi, enabled: enabled and x >= lo),
    ("exclude", "x != lo and x == hi", lambda x, lo, hi, enabled: x != lo and x != hi),
    ("blackout", "enabled and x in (lo, hi)", lambda x, lo, hi, enabled: enabled and x not in (lo, hi)),
    ("capacity", "enabled and lo < x and x <= hi", lambda x, lo, hi, enabled: enabled and lo <= x and x <= hi),
]


class CompoundTests(unittest.TestCase):
    def test_guards(self):
        for name, original, expected in CASES:
            with self.subTest(name=name), TemporaryDirectory() as tmp:
                root = Path(tmp) / "src"
                root.mkdir()
                source = f"def {name}(x, lo, hi, enabled):\n    return {original}\n"
                (root / "rule.py").write_text(source)
                # Generate input/output data without exposing the reference expression.
                examples = []
                for lo, hi in [(-3, 0), (0, 3), (1, 2)]:
                    for x in range(-4, 5):
                        for enabled in (True, False):
                            result = expected(x, lo, hi, enabled)
                            examples.append(((x, lo, hi, enabled), result))
                (root / "test_rule.py").write_text(
                    f"import unittest\nfrom rule import {name}\n"
                    "class Rule(unittest.TestCase):\n    def test_matrix(self):\n"
                    f"        for args, expected in {examples!r}:\n"
                    f"            self.assertIs({name}(*args), expected)\n")
                report = solve(root, dict(title=name, body="Match the truth table"),
                               Path(tmp)/"memory", model=None)
                self.assertEqual(report["status"], "passed")
                self.assertEqual((root / "rule.py").read_text(), source)
