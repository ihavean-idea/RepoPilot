"""Exercise the model CLI on the bundled public issue."""
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch


ROOT = Path(__file__).resolve().parent
KEY = "sktime/performance_metrics/detection/utils/_closest.py:4"


def cli_args(model):
    examples = ROOT / "examples"
    return [str(ROOT / "repopilot.py"), str(examples / "snapshot"),
            str(examples / "issue.json"), "--model", model]


class ModelCliTests(unittest.TestCase):
    def test_model_uses_observations_to_read_and_cite_source(self):
        def respond(command, *, input, **kwargs):
            self.assertEqual(command, ["swift", str(ROOT / "local_model.swift")])
            payload = json.loads(input)
            issue, steps = payload["issue"], payload["steps"]
            self.assertIn("DirectedHausdorff", issue["title"])
            if not steps:
                action = {"action": "search", "query": "_find_closest_elements"}
            elif len(steps) == 1:
                key = steps[-1]["observation"][0]
                self.assertEqual(key, KEY)
                action = {"action": "read", "key": key}
            else:
                self.assertIn("def _find_closest_elements", steps[-1]["observation"]["source"])
                action = {"action": "finish", "keys": [steps[-1]["action"]["key"]]}
            return subprocess.CompletedProcess(command, 0, stdout=json.dumps(action), stderr="")

        output = io.StringIO()
        with patch.object(sys, "argv", cli_args("on-device")), \
             patch("subprocess.run", side_effect=respond) as transport, \
             redirect_stdout(output):
            runpy.run_path(str(ROOT / "repopilot.py"), run_name="__main__")
        report = json.loads(output.getvalue())
        self.assertEqual(transport.call_count, 3)
        self.assertEqual(report["status"], "localized")
        self.assertEqual(report["evidence"], [KEY])

    @unittest.skipUnless(os.getenv("REPOPILOT_TEST_ON_DEVICE") == "1",
                         "Set REPOPILOT_TEST_ON_DEVICE=1 for local inference")
    def test_live_model_localizes_public_issue(self):
        model = "on-device"
        result = subprocess.run([sys.executable, *cli_args(model)], capture_output=True,
                                text=True, check=True, timeout=1500)
        report = json.loads(result.stdout)
        self.assertEqual(report["status"], "localized")
        self.assertIn(KEY, report["evidence"])
