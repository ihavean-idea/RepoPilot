"""Run pytest discovery in a disposable copy of a trusted project.

Emits the exact same JSON result schema as repo_worker.py so repo_agent.py
can localize, trace, and verify patches on pytest-based repositories.
"""
import json
import os
from pathlib import Path
import sys

import pytest


class PytestObservations:
    def __init__(self, root):
        self.root = str(root) + os.sep
        self.coverage = {}
        self.lines = {}
        self.executed = []
        self.problems = {}
        self.skipped = []
        self.expected = []
        self.calls = set()
        self.visited = set()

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

    def pytest_runtest_setup(self, item):
        self.calls = set()
        self.visited = set()
        if os.environ.get("REPOPILOT_TRACE"):
            sys.settrace(self.trace)

    def pytest_runtest_call(self, item):
        if os.environ.get("REPOPILOT_TRACE"):
            sys.settrace(self.trace)

    def pytest_runtest_logreport(self, report):
        nodeid = report.nodeid
        if report.when == "call":
            self.executed.append(nodeid)
            if report.failed:
                self.problems[nodeid] = str(report.longrepr)[-1400:]
            elif report.skipped:
                if hasattr(report, "wasxfail"):
                    self.expected.append(nodeid)
                else:
                    self.skipped.append(nodeid)
        elif report.when == "setup":
            if report.failed:
                self.executed.append(nodeid)
                self.problems[nodeid] = str(report.longrepr)[-1400:]
            elif report.skipped:
                self.executed.append(nodeid)
                self.skipped.append(nodeid)

    def pytest_runtest_teardown(self, item):
        sys.settrace(None)
        nodeid = item.nodeid
        self.lines[nodeid] = sorted(
            f"{p[len(self.root):]}:{n}" for p, n in self.visited
        )
        self.coverage[nodeid] = sorted(self.calls)


if __name__ == "__main__":
    root = Path.cwd()
    sys.path.insert(0, str(root))
    if (root / "src").is_dir():
        sys.path.insert(0, str(root / "src"))
    plugin = PytestObservations(root)
    targets = sys.argv[2:]
    args = ["-q", "--no-header", "--tb=short", "-o", "addopts=", *targets]
    code = pytest.main(args, plugins=[plugin])
    # Exit codes: 0 = all passed, 1 = tests failed, 5 = no tests collected.
    ok = code == 0 and not plugin.problems
    payload = dict(
        tests=sorted(set(plugin.executed)),
        failures=plugin.problems,
        skipped=sorted(set(plugin.skipped)),
        expected=sorted(set(plugin.expected)),
        ok=ok,
        coverage=plugin.coverage,
        lines=plugin.lines,
    )
    Path(sys.argv[1]).write_text(json.dumps(payload), encoding="utf-8")
