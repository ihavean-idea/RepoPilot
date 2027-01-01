"""Post-search review of the pinned QuixBugs trials. Run only trusted fixtures."""
import ast
from collections import Counter
import hashlib
import itertools as it
import json
from pathlib import Path
import sys

from v5_reference_shapes import differences

REPORT = Path(__file__).with_name("quixbugs-v52.json")
REPORT_SHA = "e09da466325e0c1e4c7719ef67a6446a36a3260cce77342bdd942cac2cddc3c2"


def reviewed_files(root, report):
    files = {}
    for row in report["results"]:
        name = row["name"]
        for directory in ["python_programs", "correct_python_programs"]:
            path = f"{directory}/{name}.py"
            files[path] = (root / path).read_bytes().decode("utf8")
        test = f"python_testcases/test_{name}.py"
        files[test] = (root / test).read_bytes().decode("utf8")
        if "load_json_testcases" in files[test]:
            rows = f"json_testcases/{name}.json"
            files[rows] = (root / rows).read_bytes().decode("utf8")
    for path in ["python_testcases/node.py", "LICENSE"]:
        files[path] = (root / path).read_bytes().decode("utf8")
    data = json.dumps(files, ensure_ascii=False, separators=(",", ":")).encode()
    if hashlib.sha256(data).hexdigest() != report["digest"]:
        raise ValueError("Checkout does not match the frozen sources")
    return files


def executable_tree(source):
    tree = ast.parse(source)
    # Upstream files contain different trailing descriptions and alternative
    # solutions as inert string literals. Retain every executable statement.
    tree.body = [s for s in tree.body if not (
        isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant)
        and isinstance(s.value.value, str))]
    return tree


def apply(source, edit):
    # The runner reports offsets in JavaScript UTF-16 code units.
    buf = source.encode("utf-16-le")
    left = buf[:2 * edit["start"]].decode("utf-16-le")
    right = buf[2 * edit["end"]:].decode("utf-16-le")
    return left + "(" + edit["expression"] + ")" + right


def probes(name):
    if name == "find_first_in_sorted":
        for length in range(9):
            for values in it.combinations_with_replacement(range(-2, 3), length):
                for key in range(-3, 4):
                    yield (list(values), key), values.index(key) if key in values else -1
    elif name == "knapsack":
        choices = list(it.product((1, 2, 4), (0, 1, 5)))
        for n in range(5):
            for items in it.combinations_with_replacement(choices, n):
                subsets = [(sum(w for w, _ in subset), sum(v for _, v in subset))
                           for k in range(n+1) for subset in it.combinations(items, k)]
                for capacity in range(9):
                    yield (capacity, list(items)), max(v for w, v in subsets if w <= capacity)
    elif name == "quicksort":
        for n in range(9):
            for values in it.product((-1, 0, 1), repeat=n):
                yield (list(values),), sorted(values)
    else:
        raise ValueError("No independent checks for " + name)


def review(row, files):
    name = row["name"]
    source = files[f"python_programs/{name}.py"]
    reference = files[f"correct_python_programs/{name}.py"]
    trial = row["v5.2"]["trials"][-1]
    candidate = apply(source, trial["edit"])
    namespace = {}
    exec(compile(candidate, "candidate.py", "exec"), namespace)
    repaired = namespace[name]
    # Check every upstream JSON input for these winners other than the two
    # default upstream skips. This includes the third knapsack row off-budget.
    rows = files[f"json_testcases/{name}.json"].splitlines()
    included = 0
    for index, line in enumerate(rows, 1):
        if index in row["skipped"]:
            continue
        args, expected = json.loads(line)
        if repaired(*args) != expected:
            raise AssertionError((name, index, "upstream input"))
        included += 1
    total = 0
    for args, expected in probes(name):
        actual = repaired(*args)
        if type(actual) is not type(expected) or actual != expected:
            raise AssertionError((name, args, actual, expected))
        total += 1
    return {"name": name, "additional": total, "upstream": included,
            "executableTreeMatch": ast.dump(executable_tree(candidate)) == ast.dump(executable_tree(reference))}


def missed_edits(rows, files):
    """Locate one-expression reference changes after scoring both versions."""
    counts = Counter()
    for row in rows:
        if row["v5.2"]["status"] != "unresolved":
            continue
        name = row["name"]
        source = files[f"python_programs/{name}.py"]
        reference = files[f"correct_python_programs/{name}.py"]
        before, after = executable_tree(source), executable_tree(reference)
        if differences(before, after, source) != 1:
            counts["otherReferenceShape"] += 1
            continue
        # With only one changed root, its subtrees may differ in size.
        # Compare AST positions until reaching that expression.
        def site(tree):
            for node in ast.walk(tree):
                if isinstance(node, (ast.If, ast.While, ast.Assert)):
                    yield node.test
                if isinstance(node, (ast.Return, ast.Assign, ast.AnnAssign, ast.AugAssign)):
                    if node.value is not None:
                        yield node.value
        old = next(a for a, b in zip(site(before), site(after)) if ast.dump(a) != ast.dump(b))
        lines = source.splitlines(keepends=True)

        def offset(line, column):
            prefix = "".join(lines[:line-1]) + lines[line-1].encode()[:column].decode()
            return len(prefix.encode("utf-16-le")) // 2

        span = (offset(old.lineno, old.col_offset), offset(old.end_lineno, old.end_col_offset))
        tried = {(t["edit"]["start"], t["edit"]["end"]) for t in row["v5.2"]["trials"]}
        counts["sameExpressionTried" if span in tried else "sameExpressionUntouched"] += 1
    return dict(counts)


def main():
    buf = REPORT.read_bytes()
    if hashlib.sha256(buf).hexdigest() != REPORT_SHA:
        raise ValueError("Report changed")
    data = json.loads(buf)
    files = reviewed_files(Path(sys.argv[1]), data)
    rows = data["results"]
    if len(rows) != 40 or any(r["v5.1"] != r["v5.2"] for r in rows):
        raise ValueError("Expected the paired historical runs")
    results = [r["v5.2"] for r in rows]
    trials = [t for r in results for t in r["trials"]]
    winners = [review(r, files) for r in rows if r["v5.2"]["status"] == "passed"]
    summary = {
        "programs": len(rows), "tests": sum(r["tests"] for r in rows),
        "upstreamSkips": sum(len(r["skipped"]) for r in rows),
        "referenceLimits": sum(len(r["referenceLimits"]) for r in rows),
        "reproduced": sum(r["failed"] > 0 for r in results),
        "baselineLimitHits": sum(len(r["limits"]) for r in results),
        "baselineProgramsWithLimitHits": [r["name"] for r in rows if r["v5.2"]["limits"]],
        "noTrial": [r["name"] for r in rows if not r["v5.2"]["trials"]],
        "trials": len(trials), "blockEdits": sum("block" in t["edit"] for t in trials),
        "trialsWithLimitHits": sum(bool(t["limits"]) for t in trials),
        "programsAtBudget": sum(len(r["trials"]) == 8 for r in results),
        "unresolved": missed_edits(rows, files),
        "additional": sum(r["additional"] for r in winners), "winners": winners
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
