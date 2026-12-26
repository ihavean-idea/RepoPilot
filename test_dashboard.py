"""Local dashboard integration tests, without a model or GitHub."""
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import time
import unittest

from dashboard import ASSETS, DEMO, Handler, SAMPLE, ThreadingHTTPServer, Workspace


class DashboardTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.workspace = Workspace(DEMO, "sktime/sktime", self.home)
        self.origin = "http://127.0.0.1:" + str(self.server.server_port)
        Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, path, data=None, **headers):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            if data is None:
                conn.request("GET", path, headers=headers)
            else:
                headers.setdefault("Origin", self.origin)
                headers["Content-Type"] = "application/json"
                conn.request("POST", path, json.dumps(data), headers)
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def test_boundaries(self):
        for asset in ASSETS:
            self.assertEqual(self.call(asset)[0], 200)
        self.assertEqual(self.call("/state", Host="example.net")[0], 403)
        self.assertEqual(self.call("/runs/../README.md")[0], 404)
        data = dict(url=SAMPLE, mode="offline")
        self.assertEqual(self.call("/run", data, Origin="https://example.net")[0], 403)
        for url in [SAMPLE+"1", SAMPLE.replace("sktime", "other"), "file:///tmp"]:
            self.assertEqual(self.call("/run", dict(data, url=url))[0], 400)
        self.assertIsNone(self.server.workspace.state()["job"])

    def test_repair_and_reload(self):
        code, body = self.call("/run", dict(url=SAMPLE, mode="offline"))
        self.assertEqual(code, 200)
        key = json.loads(body)["id"]
        deadline = time.monotonic()+30
        while (state := json.loads(self.call("/state")[1]))["job"]["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(.05)
        self.assertNotIn("error", state["job"])
        report = json.loads(self.call("/runs/"+key)[1])
        self.assertEqual(report["status"], "passed")
        self.assertIn("@@", report["patch"])
        self.assertIn("Baseline", [e["stage"] for e in report["events"]])
        history = Workspace(DEMO, "sktime/sktime", self.home).history
        self.assertEqual(history[0]["id"], key)

    def test_team_veto_of_independent_search_result(self):
        from unittest.mock import patch

        def reply(prompt, data, schema):
            if "choices" in data:
                choice = next(c for c in data["choices"]
                              if " == " in c["replacement"] and " or " in c["replacement"])
                return dict(choice=choice["id"], reason="Move past duplicates")
            if "diff" in data:
                return dict(approve=False, feedback="Check ties")
            return dict(site=1, diagnosis="Repeated positions", preserve="Ties")

        app = self.server.workspace
        app.job = dict(events=[])
        with patch("repair_team.request_json", side_effect=reply), patch(
                "dashboard.propose", return_value=dict(site=1, expression="import os")):
            app.run("trial", SAMPLE, "team")
        folder = self.home / "trial"
        result = json.loads((folder / "results.json").read_text())
        self.assertEqual(result["status"], "needs review")
        self.assertEqual(result["review_reason"], "Check ties")
        self.assertIn("@@", result["review_patch"])
        self.assertEqual([a["outcome"] for a in result["attempts"]],
                         ["rejected", "rejected", "failed", "needs review"])
        self.assertNotIn("solved_by", result)
        self.assertNotIn("patch", result)
        self.assertFalse((folder / "candidate.patch").exists())

class StdlibTests(unittest.TestCase):
    def run_case(self, target, assertion, body="", team=False):
        import sysconfig
        from unittest.mock import patch
        with TemporaryDirectory() as tmp:
            app = Workspace(Path(sysconfig.get_path("stdlib")), "python/cpython", Path(tmp), target)
            app.job = dict(events=[])
            with patch("dashboard.load_issue", return_value=dict(title="Example", body=body)):
                app.run("test", "https://github.com/python/cpython/issues/1",
                        "team" if team else "offline", assertion)
            self.assertNotIn("error", app.job)
            return json.loads((Path(tmp)/"test/results.json").read_text())

    def test_already_passing(self):
        r = self.run_case("textwrap.shorten", "", "assert shorten('hello', width=10) == 'hello'")
        self.assertEqual(r["status"], "generated checks already pass")
        self.assertNotIn("patch", r)

    def test_malformed_example_is_recorded(self):
        r = self.run_case("statistics.median", "assert median(range(10)) == 4")
        self.assertEqual(r["status"], "no usable example")
        self.assertFalse(r["attempts"])

    def test_known_positive_control(self):
        r = self.run_case("statistics.median", "assert median([1e308, 1e308]) == 1e308")
        if r["status"] == "generated checks already pass":
            self.skipTest("Installed Python already handles large medians")
        self.assertEqual(r["status"], "passed")
        self.assertTrue(r["additional_checks"]["passed"])
        self.assertEqual(r["generated"]["origin"], "user assertion")

    def test_extracted_expectation_is_unverified(self):
        r = self.run_case("statistics.median", "", "assert median([1e308,1e308]) == 1e308")
        if r["status"] == "generated checks already pass":
            self.skipTest("Installed Python already handles large medians")
        self.assertEqual(r["status"], "needs review")
        self.assertNotIn("patch", r)
        self.assertIn("review_patch", r)

    def test_fetch_error_saved(self):
        import sysconfig
        from unittest.mock import patch
        with TemporaryDirectory() as tmp:
            app = Workspace(Path(sysconfig.get_path("stdlib")), "python/cpython", Path(tmp), "textwrap.shorten")
            app.job = dict(events=[])
            with patch("dashboard.load_issue", side_effect=ValueError("Not an issue")):
                app.run("test", "https://github.com/python/cpython/issues/1", "offline")
            self.assertEqual(app.history[0]["status"], "investigation error")

    def test_unchanged_doctest(self):
        from dashboard import fitting_text_example
        body = "Text that fits is returned unchanged.\n>>> textwrap.shorten('ab', width=4)\n"
        self.assertEqual(fitting_text_example(body), "assert shorten('ab', width=4) == 'ab'")
        for bad in (body * 2, body.replace("4", "1"), body.replace("'ab'", "open('ab')"),
                    body.replace("unchanged", "differently"), body.replace("ab", " ab")):
            self.assertIsNone(fitting_text_example(bad))
        r = self.run_case("textwrap.shorten", "", body)
        self.assertEqual(r["generated"]["origin"], "documented fitting-text hypothesis")
        self.assertTrue(r["baseline"]["tests"])

    def test_single_line_guard_after_invalid_proposal(self):
        from unittest.mock import patch
        import sysconfig
        from repo_agent import apply
        import subprocess
        import sys
        body = "Fitting text is returned unchanged.\n>>> textwrap.shorten('ab', width=4)"
        plan = dict(site=0, diagnosis="Premature check", preserve="Reject invalid widths")
        bad = dict(site=0, expression="self.max_lines is None or self.max_lines == 1")
        with patch("repair_team.request_json", return_value=plan), patch(
                "dashboard.propose", return_value=bad) as coder:
            r = self.run_case("textwrap.shorten", "", body, team=True)
        if r["status"] == "generated checks already pass":
            self.skipTest("Installed Python already handles fitting text")
        self.assertEqual(r["status"], "needs review")
        self.assertEqual(r["candidate_origin"], "search")
        self.assertNotIn("patch", r)
        self.assertTrue(r["additional_checks"]["passed"])
        self.assertEqual(coder.call_count, 1)
        attempt = r["attempts"][-1]
        self.assertEqual(attempt["rule"], "single-line placeholder guard")
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = Path(sysconfig.get_path("stdlib")) / "textwrap.py"
            (root/"subject.py").write_bytes(source.read_bytes())
            site = r["sites"][attempt["site"]]
            with self.assertRaises(ValueError):
                apply(root, site, attempt["expression"] + " or self.width")
            _, candidate = apply(root, site, attempt["expression"])
            (root/"subject.py").write_bytes(candidate)
            subprocess.run([sys.executable, "-I", "-c", """
import sys
sys.path.insert(0, '.')
from subject import shorten
for width in range(1, 9):
    for size in range(10):
        for indent in ('', ' '):
            if not size and indent:
                continue
            text = 'x' * size
            try:
                result = shorten(text, width, initial_indent=indent, placeholder='!' * 12)
            except ValueError:
                assert size + len(indent) > width
            else:
                assert size + len(indent) <= width and result == indent + text
assert shorten(' a   b ', width=3) == 'a b'
assert shorten('one two three', width=9) == 'one [...]'
for width in (0, -1):
    try:
        shorten('ab', width)
    except ValueError:
        continue
    raise AssertionError('invalid width accepted')
"""], cwd=root, check=True, timeout=5)
