import unittest
from repopilot import Index, investigate, baseline
from repair_demo import EXAMPLES, diagnose


class RepairDemoTests(unittest.TestCase):
    def test_reject_unread_target(self):
        result = diagnose({"status": "inconclusive", "steps": [], "evidence": []})
        self.assertEqual(result["status"], "target_not_confirmed")

    def test_counterexample_and_tie_regression(self):
        report = investigate(Index(EXAMPLES / "snapshot"),
                             {"title": "event distance metric", "body": ""}, baseline)
        result = diagnose(report)
        self.assertEqual(result["original"]["first_failure"]["actual"], [1])
        self.assertEqual(result["original"]["control"], [9])
        first, second = result["attempts"]
        self.assertGreater(first["failures"], 0)
        self.assertEqual(second["failures"], 0)
        self.assertIn("b[j + 1] == b[j]", result["patch"])


class ExplanationTests(unittest.TestCase):
    def test_retry_and_reject_unobserved_claims(self):
        from unittest.mock import patch
        from ollama_model import explain_failure
        from repair_demo import worker

        source = Index(EXAMPLES / "snapshot").symbols[
            "sktime/performance_metrics/detection/utils/_closest.py:4"][2]
        observations = worker()
        wrong = {"explanation": "The documentation example failed."}
        with patch("ollama_model.request_json", return_value=wrong) as ask:
            result = explain_failure(source, observations)
            self.assertEqual(result["status"], "rejected")
            self.assertNotIn("rendered", result)
            self.assertEqual(len(result["history"][0]["missing"]), 9)
            self.assertEqual(result["history"][0]["incorrect"], [])
            original, tie = ask.call_args_list[:2]
            self.assertNotIn("first_edit_failure", original.args[1])
            self.assertNotIn("failure", tie.args[1])
            schema = original.kwargs["schema"]
            self.assertEqual(set(schema["required"]), set(schema["properties"]))
            self.assertEqual(schema["properties"]["advances"]["type"], "boolean")
            self.assertEqual(ask.call_count, 4)
            self.assertNotIn("3.1", original.args[1]["source"])
        correct = dict(query=9, reference=[1, 1, 9], returned=1, distances=[8, 8],
                       advances=False, control_result=9, tie_query=1,
                       tie_expected=0, tie_returned=2)
        with patch("ollama_model.request_json", side_effect=[dict(correct, advances=True), correct, correct]):
            result = explain_failure(source, observations)
            self.assertEqual(result["status"], "matched")
            self.assertEqual(result["attempts"], 2)
            self.assertEqual(result["history"][0]["incorrect"], ["advances"])
            self.assertEqual(result["history"][1]["predictions"], correct)

    def test_partial_retry_keeps_verified_predictions(self):
        from unittest.mock import patch
        from ollama_model import explain_failure
        from repair_demo import worker

        source = Index(EXAMPLES / "snapshot").symbols[
            "sktime/performance_metrics/detection/utils/_closest.py:4"][2]
        responses = [
            dict(query=9, reference=[1, 1, 9], returned=1, distances=[8, 0],
                 advances=False, control_result=9),
            dict(tie_query=2, tie_expected=0, tie_returned=2),
            dict(distances=[8, 8], returned=99),
            dict(tie_query=1),
        ]
        with patch("ollama_model.request_json", side_effect=responses) as ask:
            result = explain_failure(source, worker())
        self.assertEqual(result["status"], "matched")
        self.assertEqual(result["facts"]["returned"], 1)
        retry, tie = ask.call_args_list[2:]
        self.assertEqual(retry.kwargs["schema"]["required"], ["distances"])
        self.assertEqual(retry.kwargs["schema"]["properties"]["distances"]["type"], "array")
        self.assertEqual(tie.kwargs["schema"]["required"], ["tie_query"])
