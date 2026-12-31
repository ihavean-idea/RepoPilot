"""Small independent examples for the generator and its command-line interface."""
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

from generate_regressions import generate, inputs

SOURCE = "def eligible(n): return n > 10"
GOOD = "def eligible(n): return n >= 10"
SEEDS = "import subject as shop\nshop.eligible(9)\nshop.eligible(11)"


def execute(tests, code):
    subject = types.ModuleType("subject")
    exec(code, vars(subject))
    suite = types.ModuleType("test_generated")
    with patch.dict(sys.modules, {"subject": subject}):
        exec(tests, vars(suite))
        cases = unittest.defaultTestLoader.loadTestsFromModule(suite)
        return unittest.TextTestRunner(stream=io.StringIO()).run(cases)


class GeneratorTests(unittest.TestCase):
    def test_reference_detects_a_boundary_and_preserves_types(self):
        result = generate(SOURCE, SEEDS, ["eligible"], reference=GOOD)
        self.assertIn("s.eligible(10)", result["calls"])
        self.assertTrue(execute(result["tests"], GOOD).wasSuccessful())
        self.assertEqual(len(execute(result["tests"], SOURCE).failures), 1)
        wrong_type = "def eligible(n): return int(n >= 10)"
        self.assertFalse(execute(result["tests"], wrong_type).wasSuccessful())

    def test_baseline_can_flag_a_correct_repair(self):
        tests = generate(SOURCE, SEEDS, ["eligible"])["tests"]
        self.assertIn("baseline behavior", tests)
        self.assertTrue(execute(tests, SOURCE).wasSuccessful())
        self.assertFalse(execute(tests, GOOD).wasSuccessful())

    def test_limit_deduplication_and_excluded_seeds(self):
        args = (SOURCE, SEEDS + "\nshop.eligible(9)", ["eligible"])
        calls = inputs(*args)
        self.assertEqual(len(set(calls)), len(calls))
        self.assertEqual(inputs(*args, limit=2), calls[:2])
        self.assertNotIn("s.eligible(9)", calls)
        self.assertNotIn("s.eligible(11)", calls)
        for limit in (0, 257):
            with self.assertRaises(ValueError):
                inputs(*args, limit=limit)

    def test_unsupported_arguments_do_not_run_the_test_file(self):
        tests = """import subject
raise RuntimeError("must not import")
subject.eligible(compute())
subject.eligible(n=8)
subject.eligible(*args)
subject.different(8)
other.eligible(8)
"""
        self.assertEqual(generate(SOURCE, tests, ["eligible"]), {"tests": "", "calls": []})
        with self.assertRaises(ValueError):
            generate(SOURCE, tests, ["different"])

    def test_factories_need_opt_in(self):
        source = SOURCE + "\ndef parse(x): return int(x)"
        seeds = "import subject as s\ns.eligible(s.parse('9'))"
        self.assertEqual(generate(source, seeds, ["eligible"])["calls"], [])
        result = generate(source, seeds, ["eligible"], ["parse"])
        self.assertTrue(result["calls"])
        self.assertTrue(execute(result["tests"], source).wasSuccessful())

    def test_exception_class_and_offset(self):
        source = """from json import JSONDecodeError
def load(text):
    raise JSONDecodeError('bad input', text, 0)
"""
        seeds = "import subject\nself.assertRaises(ValueError, subject.load, 'abc')"
        tests = generate(source, seeds, ["load"])["tests"]
        self.assertTrue(execute(tests, source).wasSuccessful())
        for change in (source.replace(", 0)", ", 1)"), "def load(text): raise ValueError()"):
            self.assertTrue(execute(tests, change).failures)

    def test_cli_runs_standalone_and_refuses_overwrite(self):
        script = Path(__file__).with_name("generate_regressions.py").resolve()
        with tempfile.TemporaryDirectory() as tmp:
            def run(*args):
                return subprocess.run([sys.executable, *args], cwd=tmp, text=True,
                                      capture_output=True, timeout=15)

            root = Path(tmp)
            (root / "subject.py").write_text(SOURCE)
            (root / "oracle.py").write_text(GOOD)
            (root / "seeds.py").write_text(SEEDS)
            args = (script, "subject.py", "seeds.py", "--function", "eligible",
                    "--output", "test_generated.py")
            self.assertNotEqual(run(*args).returncode, 0)
            first = run(*args, "--reference", "oracle.py")
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertIn("already exists", run(*args, "--baseline").stderr)
            self.assertIn("failures=1", run("-m", "unittest", "test_generated").stderr)
            (root / "subject.py").write_text(GOOD)
            check = run("-m", "unittest", "test_generated")
            self.assertEqual(check.returncode, 0, check.stderr)


if __name__ == "__main__":
    unittest.main()
