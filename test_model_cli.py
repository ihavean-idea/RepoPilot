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
        def respond(request, timeout):
            payload = json.loads(request.data)
            self.assertEqual(payload["model"], "scripted")
            self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
            issue, steps = json.loads(payload["messages"][-1]["content"])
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
            message = {"content": json.dumps(action)}
            return io.BytesIO(json.dumps({"choices": [{"message": message}]}).encode())

        output = io.StringIO()
        with patch.dict(os.environ, OPENAI_API_KEY="test-key"), \
             patch.object(sys, "argv", cli_args("scripted")), \
             patch("urllib.request.urlopen", side_effect=respond) as transport, \
             redirect_stdout(output):
            runpy.run_path(str(ROOT / "repopilot.py"), run_name="__main__")
        report = json.loads(output.getvalue())
        self.assertEqual(transport.call_count, 3)
        self.assertEqual(report["status"], "localized")
        self.assertEqual(report["evidence"], [KEY])

    @unittest.skipUnless(os.getenv("REPOPILOT_LIVE_MODEL") and os.getenv("OPENAI_API_KEY"),
                         "Set REPOPILOT_LIVE_MODEL and OPENAI_API_KEY for the live smoke test")
    def test_live_model_localizes_public_issue(self):
        model = os.environ["REPOPILOT_LIVE_MODEL"]
        result = subprocess.run([sys.executable, *cli_args(model)], capture_output=True,
                                text=True, check=True, timeout=320)
        report = json.loads(result.stdout)
        self.assertEqual(report["status"], "localized")
        self.assertIn(KEY, report["evidence"])
