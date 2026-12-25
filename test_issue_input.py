import io
import unittest
from unittest.mock import patch
from issue_input import load_issue


class PublicIssueTests(unittest.TestCase):
    @patch("issue_input.urlopen")
    def test_public_issue_without_body(self, fetch):
        fetch.return_value = io.BytesIO(b'{"title":"example","body":null}')
        result = load_issue("https://github.com/sktime/sktime/issues/12377")
        self.assertEqual(result, {"title":"example","body":""})
        self.assertEqual(fetch.call_args.args[0].full_url,
                         "https://api.github.com/repos/sktime/sktime/issues/12377")

    @patch("issue_input.urlopen")
    def test_unrelated_url_is_rejected_before_request(self, fetch):
        with self.assertRaises(ValueError):
            load_issue("https://example.com/user/repo/issues/9")
        fetch.assert_not_called()

    @patch("issue_input.urlopen")
    def test_pull_request_number(self, fetch):
        fetch.return_value = io.BytesIO(b'{"title":"change","pull_request":{}}')
        with self.assertRaisesRegex(ValueError, "pull request"):
            load_issue("https://github.com/sktime/sktime/issues/123")
