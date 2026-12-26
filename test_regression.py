import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from benchmark import CASES
from regression import install
from repo_agent import solve, publish


class GenerationTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)
        self.base = self.out / "project"
        self.base.mkdir()
        (self.base / "policy.py").write_text("def eligible(age, minimum=18):\n    return age > minimum\n")

    def run_issue(self, body, infer=None):
        issue = dict(title="Threshold should be inclusive", body=body)
        generated = install(self.base, issue, "policy.eligible", infer)
        return solve(self.base, issue, self.out / "memory", None, generated=generated)

    def test_no_preexisting_tests(self):
        result = self.run_issue("eligible(18) should return True\neligible(17) -> False\nassert eligible(19) == True")
        self.assertEqual(result["status"], "passed")
        self.assertEqual(len(result["baseline"]["tests"]), 3)
        self.assertIn("age >= minimum", result["patch"])
        publish(dict(result, seconds=0), self.out / "report")
        self.assertTrue((self.out / "report/test_repopilot_generated.py").exists())

    def test_structured_model_hypothesis(self):
        report = self.run_issue("Eighteen qualifies.", lambda *_: "assert eligible(18) == True")
        self.assertEqual(report["generated"]["origin"], "ollama hypothesis")

    def test_refuse_nonliteral_examples(self):
        for text in ["assert eligible(open('file')) == False", "assert other(1) == True",
                     "assert eligible() == True", "assert eligible(1) == 1; print(2)",
                     "assert eligible(1) == float('nan')", "assert eligible(1) == 1e400"]:
            with self.subTest(text=text), self.assertRaises((ValueError, TypeError, SyntaxError)):
                self.run_issue(text)

    def test_already_passing_example_withholds_patch(self):
        report = self.run_issue("assert eligible(21) == True")
        self.assertEqual(report["status"], "generated checks already pass")
        self.assertNotIn("patch", report)

    def test_reject_unreachable_test(self):
        (self.base / "policy.py").write_text("raise RuntimeError('missing project setup')\ndef eligible(age): return True")
        result = self.run_issue("assert eligible(18) == True")
        self.assertEqual(result["status"], "generated test did not reach target")

    def test_preserve_users_tests(self):
        path = self.base / "test_repopilot_generated.py"
        path.write_text("original")
        with self.assertRaises(FileExistsError):
            self.run_issue("assert eligible(18) == True")
        self.assertEqual(path.read_text(), "original")

    def test_benchmark_ids(self):
        self.assertEqual(len(CASES), 20)
        self.assertEqual(len({row[0] for row in CASES}), 20)

    def test_independent_controls_reject_a_regression(self):
        from benchmark import validate_candidate
        (self.base / "subject.py").write_text(
            "def wrap(text, width):\n    if len(text) <= width:\n        return [text]\n    return text.split()\n"
            "def shorten(text,width): return 'one [...]'\n"
            "def dedent(text): return text.lstrip()\n")
        report = dict(status="passed", solved_by="search", patch="trial",
                      attempts=[dict(site=0, expression="1")],
                      sites=[dict(path="subject.py", target="len(text) <= width", names=["text","width"],
                                  line=2, start=7, end=25)])
        validate_candidate(self.base, "textwrap", report)
        self.assertIn("withheld", report["status"])
        self.assertIn("test_extra.Controls.test_0", report["additional_checks"]["failures"])
        self.assertNotIn("patch", report)

    def test_root_separator_regression(self):
        from benchmark import validate_candidate
        (self.base / "subject.py").write_text(
            "from posixpath import commonpath, normpath\n"
            "def realpath(name):\n"
            "    sep = b'/' if isinstance(name, bytes) else '/'\n"
            "    path = sep\n"
            "    if normpath(name) == sep: return sep\n"
            "    if path == sep:\n"
            "        return normpath(name)\n"
            "    return sep + normpath(name)\n")
        report = dict(status="passed", solved_by="search", patch="trial",
                      attempts=[dict(site=0, expression="path < sep")],
                      sites=[dict(path="subject.py", target="path == sep", names=["path", "sep"],
                                  line=6, start=7, end=18)])
        validate_candidate(self.base, "posixpath", report)
        self.assertIn("withheld", report["status"])
        self.assertEqual(len(report["additional_checks"]["failures"]), 5)
        self.assertNotIn("patch", report)

class InferredTests(unittest.TestCase):
    def test_fenced_and_bare_comparisons(self):
        from regression import normalize_inferred
        expected = "assert eligible(18) == True"
        for value in (expected, "eligible(18) == True", "```python\n" + expected + "\n```"):
            self.assertEqual(normalize_inferred(value, "eligible"), expected)

    def test_reject_extra_statements(self):
        from regression import normalize_inferred
        for text in ("eligible(18)", "assert eligible(18) == True; print(1)"):
            with self.assertRaises(ValueError):
                normalize_inferred(text, "eligible")
