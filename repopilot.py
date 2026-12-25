"""Evidence-based issue triage for local Python checkouts."""
import argparse
import ast
import json
from pathlib import Path
import re
import subprocess

from issue_input import load_issue
from ollama_model import ollama_action


def terms(text):
    identifiers = set(re.findall(r"[a-z_][a-z_0-9]*", text.lower()))
    parts = {part for name in identifiers for part in name.split("_") if part}
    singular = {part[:-1] for part in parts if len(part) > 3
                and part.endswith("s") and not part.endswith("ss")}
    return identifiers | parts | singular


class Index:
    def __init__(self, root):
        self.symbols = {}
        self.skipped = []
        for path in sorted(root.rglob("*.py")):
            relative = path.relative_to(root)
            if path.is_symlink() or any(p.startswith(".") for p in relative.parts):
                continue
            try:
                lines = path.read_text(encoding="utf-8").splitlines()
                tree = ast.parse("\n".join(lines))
            except (SyntaxError, UnicodeError, OSError):
                self.skipped.append(str(relative))
                continue
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    key = f"{relative}:{node.lineno}"
                    self.symbols[key] = (node.name, ast.get_docstring(node) or "", "\n".join(lines[node.lineno-1:node.end_lineno]))

    def search(self, query):
        words = terms(query)
        hits = []
        for key, (name, doc, _) in self.symbols.items():
            score = (12 * (name.lower() in words) + len(words & terms(key))
                     + len(words & terms(doc)))
            if score:
                hits.append((-score, key))
        return [key for _, key in sorted(hits)[:5]]


def model_action(issue, trace):
    helper = Path(__file__).resolve().with_name("local_model.swift")
    result = subprocess.run(
        ["swift", str(helper)], input=json.dumps({"issue": issue, "steps": trace}),
        capture_output=True, text=True, timeout=180,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "Local model failed")
    raw = result.stdout.strip()
    if raw.startswith("```") and raw.endswith("```"):
        raw = raw.partition("\n")[2].removesuffix("```").strip()
    try:
        action = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return action if isinstance(action, dict) else {}


def investigate(index, issue, policy):
    trace, seen = [], set()
    for step in range(8):
        action = policy(issue, trace)
        kind = action.get("action")
        if kind == "finish":
            keys = action.get("keys", [])
            if isinstance(keys, list) and keys and all(isinstance(k, str) and k in seen for k in keys):
                return dict(status="localized", evidence=keys, summary=action.get("summary"),
                            steps=trace)
            observation = "Read a symbol before citing it."
        elif kind == "search":
            observation = index.search(str(action.get("query", "")))
            if not observation and policy is not baseline:
                observation = index.search(issue["title"] + " " + issue["body"])
                trace.append(dict(action=action, observation=observation,
                                  fallback="full issue search"))
                continue
        elif kind == "read" and isinstance(action.get("key"), str) and action["key"] in index.symbols:
            key = action["key"]
            name, _, source = index.symbols[key]
            seen.add(key)
            observation = {"symbol": name, "source": source[:5000]}
        else:
            observation = "Unknown tool or symbol."
        trace.append(dict(action=action, observation=observation))
    return dict(status="inconclusive", evidence=sorted(seen), steps=trace)


def baseline(issue, trace):
    if not trace:
        return dict(action="search", query=issue["title"] + " " + issue["body"])
    if len(trace) == 1 and trace[0]["observation"]:
        return dict(action="read", key=trace[0]["observation"][0])
    keys = [s["action"]["key"] for s in trace if s["action"]["action"] == "read"]
    return dict(action="finish", keys=keys, summary="Highest-ranked lexical match.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("issue", help="Issue JSON file or public GitHub issue URL")
    parser.add_argument("--model", choices=["on-device", "ollama"], help="Use a local language model")
    args = parser.parse_args()
    policy = {None: baseline, "on-device": model_action, "ollama": ollama_action}[args.model]
    index = Index(args.root)
    try:
        result = investigate(index, load_issue(args.issue), policy)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
        parser.exit(1, f"Investigation failed: {exc}\n")
    print(json.dumps(dict(result, mode=args.model or "lexical baseline",
                          skipped=index.skipped), indent=2))
