"""Run standard unittest discovery in a disposable copy of a trusted project."""
import json
import os
from pathlib import Path
import sys
import unittest


class Observations(unittest.TestResult):
    def __init__(self, root):
        super().__init__()
        self.root = str(root) + os.sep
        self.coverage = {}
        self.lines = {}
        self.executed = []
        self.problems = {}

    def trace(self, frame, event, arg):
        if event == "call":
            code = frame.f_code
            path = code.co_filename
            if path.startswith(self.root) and not code.co_name.startswith("<"):
                self.calls.add(f"{path[len(self.root):]}:{code.co_firstlineno}")

                return self.record_line

    def record_line(self, frame, event, arg):
        if event == "line":
            self.visited.add((frame.f_code.co_filename, frame.f_lineno))
        return self.record_line

    def startTest(self, test):
        super().startTest(test)
        self.executed.append(test.id())
        self.calls = set()
        self.visited = set()
        if os.environ.get("REPOPILOT_TRACE"):
            sys.settrace(self.trace)

    def stopTest(self, test):
        sys.settrace(None)
        self.lines[test.id()] = sorted(f"{p[len(self.root):]}:{n}" for p, n in self.visited)
        self.coverage[test.id()] = sorted(self.calls)
        super().stopTest(test)

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self.problems[test.id()] = self.failures[-1][1][-1400:]

    def addError(self, test, err):
        super().addError(test, err)
        self.problems[test.id()] = self.errors[-1][1][-1400:]

    def addSubTest(self, test, subtest, err):
        super().addSubTest(test, subtest, err)
        if err:
            self.problems[test.id()] = self._exc_info_to_string(err, test)[-1400:]


if __name__ == "__main__":
    root = Path.cwd()
    sys.path.insert(0, str(root))
    if (root / "src").is_dir():
        sys.path.insert(0, str(root / "src"))
    start = root / "tests" if (root / "tests").is_dir() else root
    if start != root:
        sys.path.insert(0, str(start))
    loader = unittest.TestLoader()
    suite = (loader.loadTestsFromNames(sys.argv[2:]) if sys.argv[2:]
             else loader.discover(str(start)))
    result = Observations(root)
    suite.run(result)
    payload = dict(tests=sorted(result.executed), failures=result.problems,
                   skipped=sorted(t.id() for t, _ in result.skipped),
                   expected=sorted(t.id() for t, _ in result.expectedFailures),
                   ok=result.wasSuccessful(), coverage=result.coverage, lines=result.lines)
    Path(sys.argv[1]).write_text(json.dumps(payload), encoding="utf-8")
