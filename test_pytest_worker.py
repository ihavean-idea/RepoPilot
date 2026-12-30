"""Tests for pytest worker support and auto runner detection."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import repo_agent


class RunnerSelectionTest(unittest.TestCase):
    def test_explicit_runners(self):
        with TemporaryDirectory() as folder:
            self.assertEqual(repo_agent.choose_runner(folder, "unittest"), "unittest")
            self.assertEqual(repo_agent.choose_runner(folder, "pytest"), "pytest")

    def test_auto_detects_pytest_and_unittest(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "test_math.py").write_text("def test_ok():\n    assert 1 + 1 == 2\n")
            self.assertEqual(repo_agent.choose_runner(root, "auto"), "pytest")

        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "test_math.py").write_text(
                "import unittest\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertEqual(1, 1)\n"
            )
            self.assertEqual(repo_agent.choose_runner(root, "auto"), "unittest")

    @unittest.skipUnless(importlib.util.find_spec("pytest"), "pytest not installed")
    def test_pytest_worker_traces_and_reports_failures(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "calc.py").write_text(
                "def eligible(age):\n    return age > 18\n"
            )
            (root / "test_calc.py").write_text(
                "import pytest\n"
                "from calc import eligible\n\n"
                "def test_pass():\n    assert eligible(20) is True\n\n"
                "def test_boundary():\n    assert eligible(18) is True\n\n"
                "@pytest.mark.skip(reason='demo')\n"
                "def test_skipped():\n    assert False\n"
            )
            result = repo_agent.run_suite(root, timeout=15, trace=True, runner="pytest")
            self.assertFalse(result["ok"])
            self.assertEqual(len(result["tests"]), 3)
            self.assertIn("test_calc.py::test_boundary", result["failures"])
            self.assertIn("test_calc.py::test_skipped", result["skipped"])
            self.assertTrue(
                any(k.startswith("calc.py:") for k in result["coverage"]["test_calc.py::test_boundary"])
            )

            fixed = b"def eligible(age):\n    return age >= 18\n"
            rerun = repo_agent.run_suite(
                root,
                timeout=15,
                change=("calc.py", fixed),
                tests=("test_calc.py::test_boundary",),
                runner="pytest",
            )
            self.assertTrue(rerun["ok"])
            self.assertEqual(rerun["tests"], ["test_calc.py::test_boundary"])


if __name__ == "__main__":
    unittest.main()
