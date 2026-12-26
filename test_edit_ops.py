import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import benchmark
from comparison_cases import CASES, CHECKS, normalized
from edit_ops import JOIN_BOUNDARY, menu, operations
from repo_agent import apply, propose, sites


class EditTests(unittest.TestCase):
    def test_retry_switches_site(self):
        options = [dict(id=i, target=code, key="module.py:1") for i, code in
                   enumerate(["a or b", "a == b"])]
        choices = menu(options, [dict(site=0, expression="a")])
        self.assertEqual([c["site"] for c in choices], [1])
        self.assertFalse(operations(dict(target="f() or b")))
        self.assertEqual(operations(dict(target="a, b", block=True)), ["(b, a)"])

    def test_structured_model_request_rejects_out_of_range_id(self):
        with patch("repo_agent.request_json", return_value=dict(choice=True)):
            with self.assertRaises(ValueError):
                propose(dict(sites=[dict(id=0, target="a or b", key="p:1")],
                             issue={}, strategy="", failures={}, attempts=[]))

    def test_source_derived_edit(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "demo.py"
            path.write_text("def keep(items):\n    items[1:-1] = filter(None, items[1:-1])\n    return items\n")
            site = sites(root, [dict(key="demo.py:1")])[0]
            self.assertNotIn(JOIN_BOUNDARY, operations(site))
            with self.assertRaises(ValueError):
                apply(root, site, "print(items)")
            _, modified = apply(root, site, operations(site)[0])
            self.assertNotIn(b"filter", modified)

    def test_structured_route_without_fallback(self):
        def scripted(prompt, payload, schema):
            pick = next(c for c in payload["choices"] if c["after"] == JOIN_BOUNDARY)
            self.assertIn(pick["id"], schema["properties"]["choice"]["enum"])
            return dict(choice=pick["id"], expression="unauthorized()", reason="Preserve empty entries")
        case = next(c for c in CASES if c[0] == 84774)
        with TemporaryDirectory() as tmp, patch.dict(benchmark.CONTROLS, CHECKS), patch(
                "repo_agent.request_json", side_effect=scripted), patch(
                "repo_agent.search", side_effect=AssertionError):
            row = benchmark.evaluate(normalized(case), Path(tmp), propose, allow_search=False)
            if row["status"] == "generated checks already pass":
                self.skipTest("Installed Python already preserves repeated slashes")
            self.assertEqual(row.get("origin"), "guided_search", row)
            report = json.loads((Path(tmp)/"84774/results.json").read_text())
            self.assertTrue(report["additional_checks"]["passed"])
            self.assertNotIn("unauthorized", report["patch"])
