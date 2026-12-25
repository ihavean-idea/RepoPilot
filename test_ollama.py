"""Exercise the local model transport and its error paths."""
import io
import json
import unittest
from unittest.mock import patch
from ollama_model import ollama_action


class OllamaTests(unittest.TestCase):
    @patch("ollama_model.HTTPConnection")
    def test_action_and_history(self, connect):
        conn = connect.return_value
        response = io.BytesIO(b'{"message":{"content":"{\\"action\\":\\"search\\",\\"query\\":\\"nearest\\"}"}}')
        response.status = 200
        conn.getresponse.return_value = response
        steps = [{"action": {"action": "search"}, "observation": []}]
        result = ollama_action({"title": "distance"}, steps)
        self.assertEqual(result, {"action": "search", "query": "nearest"})
        payload = json.loads(conn.request.call_args.kwargs["body"])
        self.assertEqual(json.loads(payload["messages"][1]["content"])["steps"], steps)
        connect.assert_called_once_with("127.0.0.1", 11434, timeout=180)
        conn.close.assert_called_once()

    @patch("ollama_model.HTTPConnection")
    def test_missing_weights(self, connect):
        connect.return_value.getresponse.return_value.status = 404
        with self.assertRaisesRegex(RuntimeError, "ollama pull"):
            ollama_action({}, [])
