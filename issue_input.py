"""Load a local issue export or a public GitHub issue."""
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def load_issue(source):
    source = str(source)
    if "://" in source:
        match = re.fullmatch(
            r"https://github\.com/([\w.-]+)/([\w.-]+)/issues/([1-9][0-9]*)/?",
            source, flags=re.ASCII,
        )
        if not match or any(part in {".", ".."} for part in match.groups()[:2]):
            raise ValueError("Expected https://github.com/OWNER/REPO/issues/NUMBER")
        owner, repo, number = match.groups()
        request = Request(f"https://api.github.com/repos/{owner}/{repo}/issues/{number}",
                          headers={"Accept": "application/vnd.github+json",
                                   "User-Agent": "RepoPilot"})
        try:
            with urlopen(request, timeout=20) as response:
                data = json.load(response)
        except HTTPError as error:
            raise ValueError(f"GitHub issue request returned HTTP {error.code}") from error
        if isinstance(data, dict) and "pull_request" in data:
            raise ValueError("The issue number identifies a pull request")
    else:
        data = json.loads(Path(source).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("title"), str):
        raise ValueError("An issue needs a text title")
    body = data.get("body")
    if body is not None and not isinstance(body, str):
        raise ValueError("The issue body must be text")
    return {"title": data["title"], "body": body or ""}
