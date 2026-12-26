"""Audit a completed RepoPilot comparison locally without making model calls."""
import argparse
from collections import Counter
import json
from pathlib import Path

from compare import MODES, metrics
from comparison_cases import CASES


def reason(error):
    text = error or ""
    if text.startswith("Unsupported call"):
        return "Unsupported function call"
    if text.startswith("Use comparisons"):
        return "Outside expression grammar"
    if text.startswith("invalid syntax"):
        return "Invalid Python syntax"
    if text.startswith("Unknown name"):
        return "Unavailable name"
    if text.startswith("Unsupported syntax: Tuple"):
        return "Unsupported tuple"
    return "Other"


def audit(data):
    result = {}
    expected = {c[0] for c in CASES}
    reference = None
    for mode in MODES:
        run = data["runs"][mode]
        rows = run["rows"]
        if len(rows) != len(expected) or {r["number"] for r in rows} != expected:
            raise ValueError(f"{mode} has missing, unknown or duplicate cases")
        if metrics(rows) != run["metrics"]:
            raise ValueError(f"{mode} totals differ from individual rows")
        baselines = {r["number"]: (r.get("sha256"), r["reproduced"]) for r in rows}
        if reference is not None and reference != baselines:
            raise ValueError(f"{mode} sources or reproduced cases differ across modes")
        reference = baselines
        counts = Counter()
        retries = same = tested = total = 0
        for row in rows:
            trials = row.get("model_trials", [])
            total += len(trials)
            for trial in trials:
                if trial["phase"] == "validation" and trial["outcome"] == "rejected":
                    counts[reason(trial.get("error"))] += 1
                if trial["phase"] in {"execution", "focused", "regression", "additional"}:
                    tested += 1
            for first, second in zip(trials, trials[1:]):
                retries += 1
                if first.get("site") is not None and first["site"] == second.get("site"):
                    same += 1
        result[mode] = dict(**run["metrics"], model_proposals=total,
                            rejected_at_validation=sum(counts.values()),
                            rejection_reasons=dict(sorted(counts.items())),
                            reached_executor=tested, retries=retries, same_site_retries=same,
                            timeouts=sum(r.get("timeouts", 0) for r in rows),
                            reproduced_ids=sorted(n for n, (_, failed) in baselines.items() if failed))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(audit(json.loads(args.report.read_text())), indent=2))
    except (ValueError, KeyError, OSError, TypeError) as error:
        parser.error(str(error))
