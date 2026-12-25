"""Reproduce and test candidate edits for the bundled sktime #12377 snapshot."""
import argparse
import difflib
import hashlib
from itertools import combinations_with_replacement
import json
from pathlib import Path
import subprocess
import sys


EXAMPLES = Path(__file__).resolve().parent / "examples"
TARGET = "sktime/performance_metrics/detection/utils/_closest.py"
KEY = TARGET + ":4"
DIGEST = "c0a19ee4549f4b95103090a0fb5d1060a6c2127bfe512064a5bd1362dc0aab35"
CONDITION = "abs(b[j + 1] - a[i]) < abs(b[j] - a[i])"
EDITS = {
    "advance on equal distances": CONDITION.replace(" < ", " <= "),
    "skip repeated values": "(\n            b[j + 1] == b[j] or " + CONDITION + "\n        )",
}


def cases():
    """Include exact matches, ties, duplicates and repeated queries."""
    yield [9], [1, 1, 9]
    yield [9], [1, 9]
    for size in range(1, 6):
        for reference in combinations_with_replacement(range(5), size):
            for query in combinations_with_replacement(range(5), 2):
                yield list(query), list(reference)


def evaluate(source):
    """Only called with the pinned snapshot and built-in literal substitutions."""
    namespace = {}
    exec(compile(source, TARGET, "exec"), namespace)
    closest = namespace["_find_closest_elements"]
    failures = 0
    first = None
    for count, (queries, reference) in enumerate(cases(), 1):
        expected = [min(reference, key=lambda value: abs(value - q)) for q in queries]
        actual = closest(queries, reference)
        if actual != expected:
            failures += 1
            if first is None:
                first = dict(queries=queries, reference=reference,
                             expected=expected, actual=actual)
    return dict(total=count, failures=failures, first_failure=first,
                control=closest([9], [1, 9]))


def worker():
    source = (EXAMPLES / "snapshot" / TARGET).read_text(encoding="utf-8")
    if hashlib.sha256(source.encode()).hexdigest() != DIGEST:
        raise ValueError("Snapshot differs from the reviewed version")
    original = evaluate(source)
    results = {"original": original, "attempts": []}
    for edit, replacement in EDITS.items():
        candidate = source.replace(CONDITION, replacement)
        outcome = evaluate(candidate)
        results["attempts"].append(dict(edit=edit, **outcome))
        if original["failures"] and not outcome["failures"]:
            results["patch"] = "".join(difflib.unified_diff(
                source.splitlines(True), candidate.splitlines(True),
                fromfile="a/" + TARGET, tofile="b/" + TARGET))
            break
    return results


def diagnose(report):
    from repopilot import Index
    reads = [step for step in report["steps"]
             if step["action"].get("action") == "read"
             and step["action"].get("key") == KEY]
    if (report["status"] != "localized" or KEY not in report["evidence"]
            or not reads or reads[-1]["observation"] != {
                "symbol": "_find_closest_elements",
                "source": Index(EXAMPLES / "snapshot").symbols[KEY][2]}):
        return {"status": "target_not_confirmed"}
    run = subprocess.run([sys.executable, "-I", str(Path(__file__).resolve()), "--worker"],
                         capture_output=True, text=True, timeout=15, check=True)
    results = json.loads(run.stdout)
    results["status"] = "candidate_passed" if "patch" in results else "unresolved"
    failure = results["original"]["first_failure"]
    if failure and results["original"]["control"] == failure["expected"]:
        target = failure["queries"][0]
        distance = abs(target - failure["actual"][0])
        results["diagnosis"] = (
            f"Both initial values are {failure['reference'][0]}, each at distance "
            f"{distance} from {target}. The loop requires a strictly smaller distance. "
            f"{distance} < {distance} is false, so the pointer stops before {target}. "
            "Skipping duplicate values preserves the first match for distinct ties."
        )
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trace", type=Path, help="Replay a saved localization JSON")
    parser.add_argument("--explain", action="store_true",
                        help="Ask Ollama for a fresh explanation during replay")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        print(json.dumps(worker()))
    else:
        from repopilot import Index, investigate, load_issue, ollama_action
        try:
            if args.trace:
                saved = json.loads(args.trace.read_text())
                report = saved.get("localization", saved)
            else:
                report = investigate(Index(EXAMPLES / "snapshot"),
                                     load_issue(EXAMPLES / "symptoms.json"), ollama_action)
            verification = diagnose(report)
            if (not args.trace or args.explain) and "original" in verification:
                from ollama_model import explain_failure
                source = Index(EXAMPLES / "snapshot").symbols[KEY][2]
                observations = {k: verification[k] for k in ("original", "attempts")}
                try:
                    verification["model_explanation"] = explain_failure(source, observations)
                except (OSError, ValueError, RuntimeError) as exc:
                    verification["model_error"] = str(exc)
            print(json.dumps({"mode": "replay" if args.trace else "ollama",
                              "localization": report, "verification": verification}, indent=2))
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
            parser.exit(1, f"Demo failed: {exc}\n")
