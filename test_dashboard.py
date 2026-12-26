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
